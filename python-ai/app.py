import hmac
from io import BytesIO
import logging
import os
import tempfile
import time
from pathlib import Path

import fitz
from PIL import Image, ImageOps

import pytesseract
from flask import Flask, jsonify, request
from ocr import (
    extract_text,
    extract_with_gemini,
    extract_bank_transactions_with_gemini,
    parse_bank_statement_fallback,
)

app = Flask(__name__)

MAX_FILE_SIZE = 15 * 1024 * 1024
app.config["MAX_CONTENT_LENGTH"] = MAX_FILE_SIZE

OCR_API_SECRET = os.environ.get("OCR_API_SECRET", "").strip()
OCR_LANG = os.environ.get("OCR_LANG", "eng").strip() or "eng"

ALLOWED_EXTENSIONS = {
    ".jpg",
    ".jpeg",
    ".png",
    ".webp",
    ".bmp",
    ".tiff",
    ".tif",
}

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"))
logger = logging.getLogger("office-management-ocr")


def is_authorized():
    supplied_secret = request.headers.get("X-OCR-SECRET", "")
    return bool(OCR_API_SECRET) and hmac.compare_digest(
        supplied_secret,
        OCR_API_SECRET,
    )


def configured_languages():
    return [
        language.strip()
        for language in OCR_LANG.split("+")
        if language.strip()
    ]


@app.route("/", methods=["GET"])
def home():
    return jsonify({
        "status": "ok",
        "service": "Office Management OCR API",
        "engine": "Gemini Vision + Tesseract fallback" if os.environ.get("GEMINI_API_KEY") else "Tesseract",
        "health": "/health",
    })


@app.route("/health", methods=["GET"])
def health():
    try:
        version = str(pytesseract.get_tesseract_version())
        installed_languages = set(pytesseract.get_languages(config=""))
        requested_languages = configured_languages()
        missing_languages = [
            language
            for language in requested_languages
            if language not in installed_languages
        ]

        if not OCR_API_SECRET:
            return jsonify({
                "status": "not_ready",
                "engine": "Gemini Vision + Tesseract fallback" if os.environ.get("GEMINI_API_KEY") else "Tesseract",
                "message": "OCR_API_SECRET is not configured on the Python OCR service.",
            }), 503

        if missing_languages:
            return jsonify({
                "status": "not_ready",
                "engine": "Gemini Vision + Tesseract fallback" if os.environ.get("GEMINI_API_KEY") else "Tesseract",
                "version": version,
                "languages": sorted(installed_languages),
                "missingLanguages": missing_languages,
            }), 503

        return jsonify({
            "status": "healthy",
            "engine": "Gemini Vision + Tesseract fallback" if os.environ.get("GEMINI_API_KEY") else "Tesseract",
            "version": version,
            "languages": requested_languages,
            "securityConfigured": True,
        }), 200
    except Exception:
        logger.exception("OCR health check failed")
        return jsonify({
            "status": "not_ready",
            "engine": "Tesseract",
            "message": "Tesseract is not ready. Check the OCR service installation and logs.",
        }), 503


@app.route("/ocr", methods=["POST"])
def ocr():
    if not is_authorized():
        return jsonify({
            "success": False,
            "error": "OCR service authentication failed. Check OCR_API_SECRET on both services.",
        }), 401

    if "file" not in request.files:
        return jsonify({
            "success": False,
            "error": "No file uploaded. Use the 'file' upload field.",
        }), 400

    uploaded_file = request.files["file"]
    if not uploaded_file or not uploaded_file.filename:
        return jsonify({
            "success": False,
            "error": "No file selected.",
        }), 400

    extension = Path(uploaded_file.filename).suffix.lower()
    if extension not in ALLOWED_EXTENSIONS:
        return jsonify({
            "success": False,
            "error": "Unsupported image format. Upload JPG, PNG, WEBP, BMP or TIFF.",
        }), 400

    temp_path = None
    started_at = time.monotonic()
    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            delete=False,
            suffix=extension,
        ) as temp_file:
            uploaded_file.save(temp_file)
            temp_path = temp_file.name

        engine = "Tesseract"
        ai_warning = ""
        try:
            result = extract_with_gemini(temp_path)
            if result is not None:
                engine = "Gemini Vision"
            else:
                result = extract_text(temp_path, lang=OCR_LANG)
        except Exception as ai_error:
            # Keep the voucher scanner usable even if the optional AI provider
            # is rate-limited, unavailable, or temporarily misconfigured.
            logger.warning("Gemini OCR unavailable; using Tesseract fallback: %s", ai_error)
            ai_warning = "AI reading was unavailable; local OCR was used instead."
            result = extract_text(temp_path, lang=OCR_LANG)
            engine = "Tesseract fallback"

        elapsed_seconds = time.monotonic() - started_at
        logger.info("OCR completed in %.2fs; file=%s; engine=%s", elapsed_seconds, extension, engine)

        return jsonify({
            "success": True,
            "text": str(result.get("text", ""))[:20000],
            "lines": result.get("lines", [])[:500],
            "confidence": result.get("confidence"),
            "fields": result.get("fields", {}),
            "engine": result.get("engine") or engine,
            "warning": ai_warning,
        }), 200

    except RuntimeError as error:
        elapsed = time.monotonic() - started_at
        if "timeout" in str(error).lower():
            logger.warning("Tesseract timed out after %.2fs; file=%s", elapsed, extension)
            return jsonify({
                "success": False,
                "code": "OCR_TESSERACT_TIMEOUT",
                "error": "Tesseract could not finish this image within the processing limit. Try a smaller JPG or PNG.",
            }), 504
        logger.exception("OCR image processing failed after %.2fs", elapsed)
        return jsonify({
            "success": False,
            "error": "OCR processing failed. Check that the uploaded image is readable and that Tesseract is healthy.",
        }), 500
    except Exception:
        logger.exception("OCR image processing failed after %.2fs", time.monotonic() - started_at)
        return jsonify({
            "success": False,
            "error": "OCR processing failed. Check that the uploaded image is readable and that Tesseract is healthy.",
        }), 500

    finally:
        if temp_path and os.path.exists(temp_path):
            try:
                os.remove(temp_path)
            except OSError:
                logger.warning("Could not remove temporary OCR image file")


@app.route("/bank-statement", methods=["POST"])
def bank_statement():
    if not is_authorized():
        return jsonify({"success": False, "error": "OCR service authentication failed."}), 401

    if "file" not in request.files:
        return jsonify({"success": False, "error": "No bank statement file uploaded."}), 400

    uploaded_file = request.files["file"]
    if not uploaded_file or not uploaded_file.filename:
        return jsonify({"success": False, "error": "No file selected."}), 400

    extension = Path(uploaded_file.filename).suffix.lower()
    allowed = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tiff", ".tif", ".pdf"}
    if extension not in allowed:
        return jsonify({"success": False, "error": "Upload PDF, JPG, PNG, WEBP, BMP or TIFF."}), 400

    try:
        raw_bytes = uploaded_file.read()
        if not raw_bytes:
            return jsonify({"success": False, "error": "The uploaded file is empty."}), 400

        document_text = ""
        images = []
        is_ledger = False
        if extension == ".pdf":
            document = fitz.open(stream=raw_bytes, filetype="pdf")
            if document.page_count > 20:
                return jsonify({"success": False, "error": "PDF contains more than 20 pages. Please upload a smaller date range."}), 400
            page_texts = []
            for page_index, page in enumerate(document):
                page_text = page.get_text("text", sort=True).strip()
                if page_text:
                    page_texts.append(page_text)
                else:
                    pixmap = page.get_pixmap(matrix=fitz.Matrix(1.8, 1.8), alpha=False)
                    image = Image.open(BytesIO(pixmap.tobytes("png"))).convert("RGB")
                    images.append(image)
            document.close()
            document_text = "\n\n".join(page_texts)
        else:
            image = Image.open(BytesIO(raw_bytes))
            image = ImageOps.exif_transpose(image).convert("RGB")
            images.append(image)

        is_ledger = "ledger account" in document_text.lower()
        ai_result = None
        ai_warning = ""
        try:
            ai_result = extract_bank_transactions_with_gemini(document_text, images)
        except Exception as ai_error:
            logger.warning("Gemini statement reading unavailable; using text OCR/parser: %s", ai_error)
            ai_warning = "AI statement reading was unavailable; local text extraction was used. Please verify every row."

        if ai_result and isinstance(ai_result.get("transactions"), list):
            transactions = ai_result["transactions"]
            engine = ai_result.get("engine") or "Gemini"
            raw_text = ai_result.get("text") or document_text
        else:
            if images:
                text_blocks = []
                for image in images:
                    try:
                        ocr_image = image.copy()
                        # Enlarge thin statement rows/screenshots before local OCR.
                        min_side = min(ocr_image.size)
                        if min_side < 260:
                            scale_up = min(4.0, 260 / max(min_side, 1))
                            ocr_image = ocr_image.resize((max(1, round(ocr_image.width * scale_up)), max(1, round(ocr_image.height * scale_up))), Image.Resampling.LANCZOS)
                        text_blocks.append(pytesseract.image_to_string(ocr_image, lang=OCR_LANG, config="--oem 1 --psm 6"))
                    except Exception:
                        text_blocks.append("")
                extracted_image_text = "\n".join(text_blocks).strip()
                if extracted_image_text:
                    document_text = (document_text + "\n\n" + extracted_image_text).strip()
            transactions = parse_bank_statement_fallback(document_text)
            engine = "PDF text extraction / Tesseract fallback"
            raw_text = document_text

        # Do not turn party ledger sales/invoice rows into outgoing bank payments.
        if is_ledger:
            for row in transactions:
                voucher_type = str(row.get("voucherType") or "").lower()
                if voucher_type in ("sales", "purchase", "credit note", "debit note"):
                    row["kind"] = "ledger_entry"
                elif voucher_type == "receipt":
                    row["kind"] = "receipt"
                    row["direction"] = "credit"

        return jsonify({
            "success": True,
            "transactions": transactions[:1500],
            "text": str(raw_text or "")[:50000],
            "engine": engine,
            "warning": ai_warning,
            "documentType": "ledger" if is_ledger else "bank_statement_or_transaction_image",
        }), 200
    except Exception as error:
        logger.exception("Bank statement import failed")
        return jsonify({"success": False, "error": "Unable to read this file. Try a clearer PDF, JPG or PNG."}), 500


@app.errorhandler(413)
def file_too_large(error):
    return jsonify({
        "success": False,
        "error": "File too large. Maximum size is 10 MB.",
    }), 413


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "10000"))
    app.run(host="0.0.0.0", port=port)
