"""A small parser with no model downloads, for weak machines and quick tests.

It reads the PDF's own text layer, ruled tables, embedded pictures and clusters of
vector drawing. It has no OCR, and its layout rules are simple, so Docling is the
engine to use for real material.
"""

import io
import re
from statistics import median

import pdfplumber

from .models import Element, normalise_bbox
from .render import crop, encode_figure, text_layer

CAPTION = re.compile(r"^(figure|fig\.?|table|diagram|chart)\s*\d+", re.IGNORECASE)
MIN_SIDE = 40  # points
Box = tuple[float, float, float, float]


def warm_up() -> None:
    """Nothing to load."""


def parse(data: bytes, first: int, last: int) -> list[Element]:
    elements: list[Element] = []
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for number in range(first, last + 1):
            elements.extend(_parse_page(pdf.pages[number - 1], number, data))
    return elements


def _parse_page(page, number: int, data: bytes) -> list[Element]:
    def scaled(box: Box) -> Box:
        return normalise_bbox(*box, page.width, page.height)

    tables = [
        (table.bbox, rows)
        for table in page.find_tables()
        if len(rows := table.extract()) > 1 and len(rows[0]) > 1
    ]
    figures = [box for box in _figure_boxes(page) if not any(_overlaps(box, t) for t, _ in tables)]
    taken = [box for box, _ in tables] + figures

    lines = [
        line
        for line in page.extract_text_lines(return_chars=True)
        if not any(_inside(line, box) for box in taken)
    ]
    body_size = median([_size(line) for line in lines]) if lines else 0
    paragraphs = _paragraphs(lines, body_size)
    captions = [p for p in paragraphs if CAPTION.match(p["text"])]

    found: list[tuple[float, Element]] = []
    for paragraph in paragraphs:
        kind = "heading" if paragraph["size"] > body_size * 1.15 and len(paragraph["text"]) < 120 else "text"
        found.append(
            (paragraph["box"][1], Element(type=kind, page=number, bbox=scaled(paragraph["box"]), text=paragraph["text"]))
        )
    for box, rows in tables:
        found.append(
            (box[1], Element(type="table", page=number, bbox=scaled(box), text=_markdown(rows), caption=_nearest(box, captions)))
        )
    for box in figures:
        bbox = scaled(box)
        printed = text_layer(data, number, bbox)
        if printed:
            found.append((box[1], Element(type="text", page=number, bbox=bbox, text=printed)))
        found.append(
            (
                box[1],
                Element(
                    type="figure",
                    page=number,
                    bbox=bbox,
                    text=printed,
                    caption=_nearest(box, captions),
                    image_base64=encode_figure(crop(data, number, bbox)),
                ),
            )
        )
    return [element for _, element in sorted(found, key=lambda pair: pair[0])]


def _figure_boxes(page) -> list[Box]:
    shapes = [*page.images, *page.curves, *page.rects, *page.lines]
    boxes = [(s["x0"], s["top"], s["x1"], s["bottom"]) for s in shapes]
    # A box covering the whole page is a background, not a figure.
    boxes = [b for b in boxes if (b[2] - b[0]) * (b[3] - b[1]) < 0.9 * page.width * page.height]
    merged: list[Box] = []
    for box in boxes:
        while (hit := next((m for m in merged if _overlaps(m, box, gap=12)), None)) is not None:
            merged.remove(hit)
            box = (min(hit[0], box[0]), min(hit[1], box[1]), max(hit[2], box[2]), max(hit[3], box[3]))
        merged.append(box)
    return [b for b in merged if b[2] - b[0] >= MIN_SIDE and b[3] - b[1] >= MIN_SIDE]


def _overlaps(a: Box, b: Box, gap: float = 0) -> bool:
    return a[0] - gap < b[2] and b[0] - gap < a[2] and a[1] - gap < b[3] and b[1] - gap < a[3]


def _inside(line, box: Box) -> bool:
    x, y = (line["x0"] + line["x1"]) / 2, (line["top"] + line["bottom"]) / 2
    return box[0] <= x <= box[2] and box[1] <= y <= box[3]


def _size(line) -> float:
    return median([char["size"] for char in line["chars"]])


def _paragraphs(lines, body_size: float) -> list[dict]:
    paragraphs: list[dict] = []
    for line in lines:
        text, size = line["text"].strip(), _size(line)
        if not text:
            continue
        box = (line["x0"], line["top"], line["x1"], line["bottom"])
        previous = paragraphs[-1] if paragraphs else None
        continues = (
            previous is not None
            and abs(previous["size"] - size) < 0.6
            and 0 <= box[1] - previous["box"][3] < 0.75 * max(size, body_size)
            and not CAPTION.match(text)
        )
        if continues:
            old = previous["box"]
            previous["text"] += " " + text
            previous["box"] = (min(old[0], box[0]), old[1], max(old[2], box[2]), box[3])
        else:
            paragraphs.append({"text": text, "size": size, "box": box})
    return paragraphs


def _nearest(box: Box, captions: list[dict]) -> str:
    def distance(caption: dict) -> float:
        top, bottom = caption["box"][1], caption["box"][3]
        return min(abs(top - box[3]), abs(box[1] - bottom))

    best = min(captions, key=distance, default=None)
    return best["text"] if best and distance(best) < 40 else ""


def _markdown(rows: list[list[str | None]]) -> str:
    cleaned = [[(cell or "").replace("\n", " ").replace("|", "\\|").strip() for cell in row] for row in rows]
    header, *body = cleaned
    return "\n".join(
        "| " + " | ".join(row) + " |" for row in [header, ["---"] * len(header), *body]
    )
