"""Docling: layout analysis, reading order, table structure, figures and OCR."""

import io
import os
import re
import threading
from functools import lru_cache

from docling.datamodel.accelerator_options import AcceleratorOptions
from docling.datamodel.base_models import DocumentStream, InputFormat
from docling.datamodel.pipeline_options import PdfPipelineOptions, TesseractCliOcrOptions
from docling.document_converter import DocumentConverter, PdfFormatOption
from docling_core.types.doc import (
    DocItemLabel,
    DoclingDocument,
    ListItem,
    PictureItem,
    SectionHeaderItem,
    TableItem,
    TextItem,
)

from .models import Element, normalise_bbox
from .render import clean_labels, encode_figure, text_layer

# Icons, rules and logos would crowd out real figures in search.
MIN_FIGURE_SIDE = 0.06  # of the page's width and height
MIN_FIGURE_AREA = 0.01

HEADINGS = {DocItemLabel.TITLE, DocItemLabel.SECTION_HEADER}
SKIPPED = {DocItemLabel.PAGE_HEADER, DocItemLabel.PAGE_FOOTER, DocItemLabel.DOCUMENT_INDEX}

CAPTION = re.compile(r"^(figure|fig\.?|table|diagram|chart|graph|exhibit)\s*[\dIVX]", re.IGNORECASE)
MAX_CAPTION_GAP = 0.06  # of the page's height

_convert_lock = threading.Lock()


@lru_cache(maxsize=1)
def converter() -> DocumentConverter:
    options = PdfPipelineOptions()
    options.do_ocr = os.getenv("PARSER_OCR", "true").lower() == "true"
    # Tesseract language codes, for example "eng+hin". Each needs its language pack in the Dockerfile.
    options.ocr_options = TesseractCliOcrOptions(lang=os.getenv("PARSER_OCR_LANGUAGES", "eng").split("+"))
    options.accelerator_options = AcceleratorOptions(num_threads=os.cpu_count() or 4)
    options.do_table_structure = True
    options.generate_picture_images = True
    options.images_scale = 2.0
    return DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)})


def warm_up() -> None:
    """Loads the models now, so that the first PDF does not wait for them."""
    with _convert_lock:
        converter().initialize_pipeline(InputFormat.PDF)


def parse(data: bytes, first: int, last: int) -> list[Element]:
    # One conversion at a time: the models already use every core.
    with _convert_lock:
        result = converter().convert(
            DocumentStream(name="document.pdf", stream=io.BytesIO(data)), page_range=(first, last)
        )
    return document_to_elements(result.document, data)


def document_to_elements(document: DoclingDocument, data: bytes | None = None) -> list[Element]:
    # Captions are read with the figure or table they belong to, so skip them in the text flow.
    captions = {
        ref.cref for item in [*document.pictures, *document.tables] for ref in item.captions
    }
    elements: list[Element] = []
    items = [item for item, _level in document.iterate_items()]
    for index, item in enumerate(items):
        if getattr(item, "label", None) in SKIPPED or not getattr(item, "prov", None):
            continue
        page_number = item.prov[0].page_no
        size = document.pages[page_number].size
        box = item.prov[0].bbox.to_top_left_origin(size.height)
        bbox = normalise_bbox(box.l, box.t, box.r, box.b, size.width, size.height)
        base = {"page": page_number, "bbox": bbox}

        if isinstance(item, PictureItem):
            caption = item.caption_text(document).strip()
            if caption:
                # The caption is ordinary page text, so the text-only baseline must see it too.
                elements.append(Element(type="text", text=caption, **base))
            # Words that the PDF stores as text are text to any reader, so the text-only baseline gets them.
            # Words that only OCR can see belong to the figure alone.
            printed = text_layer(data, page_number, bbox) if data else ""
            if printed:
                elements.append(Element(type="text", text=printed, **base))
            image = item.get_image(document)
            if image is not None and is_large_enough(bbox):
                elements.append(
                    Element(type="figure", text=printed or ocr_labels(item, document), caption=caption, image_base64=encode_figure(image), **base)
                )
        elif isinstance(item, TableItem):
            # The export puts the caption above the table. It has its own field here.
            lines = item.export_to_markdown(doc=document).splitlines()
            markdown = "\n".join(line for line in lines if line.startswith("|"))
            if markdown:
                elements.append(
                    Element(type="table", text=markdown, caption=item.caption_text(document).strip(), **base)
                )
        elif isinstance(item, TextItem):
            text = item.text.strip()
            if not text or item.self_ref in captions:
                continue
            is_heading = isinstance(item, SectionHeaderItem) or item.label in HEADINGS or is_lone_number(items, index)
            if isinstance(item, ListItem) and item.enumerated and item.marker:
                text = f"{item.marker} {text}"
            elements.append(Element(type="heading" if is_heading else "text", text=text, **base))
    attach_nearby_captions(elements)
    return elements


def ocr_labels(picture: PictureItem, document: DoclingDocument) -> str:
    children = [ref.resolve(document) for ref in picture.children]
    return clean_labels([word for child in children if isinstance(child, TextItem) for word in child.text.split()])


def is_lone_number(items: list, index: int) -> bool:
    """Docling can read a heading such as "3. Adders" as a numbered list with one entry."""
    item = items[index]
    if not (isinstance(item, ListItem) and item.enumerated and len(item.text) < 80):
        return False
    neighbours = [*items[max(index - 1, 0) : index], *items[index + 1 : index + 2]]
    return not any(isinstance(neighbour, ListItem) for neighbour in neighbours)


def attach_nearby_captions(elements: list[Element]) -> None:
    """Docling often leaves a caption as loose text. Give it to the closest figure or table without one."""
    owned = {e.caption for e in elements if e.caption}
    loose = [e for e in elements if e.type == "text" and CAPTION.match(e.text) and e.text not in owned]
    pairs = sorted(
        (gap, i, j)
        for i, target in enumerate(elements)
        if target.type in ("figure", "table") and not target.caption
        for j, caption in enumerate(loose)
        if caption.page == target.page and (gap := vertical_gap(target, caption)) <= MAX_CAPTION_GAP
    )
    used: set[int] = set()
    for _gap, i, j in pairs:
        if not elements[i].caption and j not in used:
            elements[i].caption = loose[j].text
            used.add(j)


def vertical_gap(a: Element, b: Element) -> float:
    return max(a.bbox[1] - b.bbox[3], b.bbox[1] - a.bbox[3], 0.0)


def is_large_enough(bbox: tuple[float, float, float, float]) -> bool:
    width, height = bbox[2] - bbox[0], bbox[3] - bbox[1]
    return min(width, height) >= MIN_FIGURE_SIDE and width * height >= MIN_FIGURE_AREA
