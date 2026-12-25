"""Page images, rendered with PDFium for both engines."""

import base64
import io
import threading

import pypdfium2 as pdfium
from PIL import Image

from .models import Page

MAX_FIGURE_SIDE = 1400  # pixels
MAX_LABELS = 1500  # characters of text kept for one figure
PAGE_SCALE = 1.6  # about 115 dpi: readable on screen, roughly 100-200 KB a page

# PDFium is not thread-safe, and FastAPI runs plain handlers in a thread pool.
PDFIUM_LOCK = threading.Lock()


class UnreadablePdf(ValueError):
    pass


def open_pdf(data: bytes) -> pdfium.PdfDocument:
    try:
        return pdfium.PdfDocument(data)
    except pdfium.PdfiumError as error:
        if "password" in str(error).lower():
            raise UnreadablePdf("This PDF is password protected. Remove the password and try again.") from error
        raise UnreadablePdf("This file could not be opened as a PDF.") from error


def page_count(data: bytes) -> int:
    with PDFIUM_LOCK:
        pdf = open_pdf(data)
        try:
            return len(pdf)
        finally:
            pdf.close()


def encode_page(image: Image.Image) -> str:
    return base64.b64encode(_encoded(image.convert("RGB"), "JPEG", quality=82)).decode("ascii")


def encode_figure(image: Image.Image) -> str:
    """PNG suits line drawings and JPEG suits photos. The smaller one is sent, as Gemini gets it with every answer."""
    image = image.convert("RGB")
    image.thumbnail((MAX_FIGURE_SIDE, MAX_FIGURE_SIDE), Image.Resampling.LANCZOS)
    png, jpeg = _encoded(image, "PNG", optimize=True), _encoded(image, "JPEG", quality=88)
    return base64.b64encode(min(png, jpeg, key=len)).decode("ascii")


def _encoded(image: Image.Image, kind: str, **options) -> bytes:
    buffer = io.BytesIO()
    image.save(buffer, kind, **options)
    return buffer.getvalue()


def render_pages(data: bytes, first: int, last: int) -> list[Page]:
    with PDFIUM_LOCK:
        pdf = open_pdf(data)
        try:
            pages = []
            for number in range(first, last + 1):
                page = pdf[number - 1]
                width, height = page.get_size()
                image = page.render(scale=PAGE_SCALE).to_pil()
                pages.append(
                    Page(page=number, width=width, height=height, image_base64=encode_page(image))
                )
            return pages
        finally:
            pdf.close()


def text_layer(data: bytes, page_number: int, bbox: tuple[float, float, float, float]) -> str:
    """The PDF's own text inside a normalised box. Empty for scans and for pictures of text."""
    with PDFIUM_LOCK:
        pdf = open_pdf(data)
        try:
            page = pdf[page_number - 1]
            width, height = page.get_size()
            left, top, right, bottom = bbox
            text = page.get_textpage().get_text_bounded(
                left * width, (1 - bottom) * height, right * width, (1 - top) * height
            )
        finally:
            pdf.close()
    return clean_labels(text.split())


def clean_labels(words: list[str]) -> str:
    """Joins the words of a figure, without the stray marks that OCR makes out of lines and arrows."""
    kept = [word for word in words if any(char.isdigit() for char in word) or sum(map(str.isalnum, word)) > 1]
    return " ".join(kept)[:MAX_LABELS]


def crop(data: bytes, page_number: int, bbox: tuple[float, float, float, float], scale: float = 2.0) -> Image.Image:
    """Cut a normalised box out of a page, so vector drawings come out as pictures too."""
    with PDFIUM_LOCK:
        pdf = open_pdf(data)
        try:
            image = pdf[page_number - 1].render(scale=scale).to_pil()
        finally:
            pdf.close()
    width, height = image.size
    left, top, right, bottom = bbox
    return image.crop((int(left * width), int(top * height), int(right * width) + 1, int(bottom * height) + 1))
