"""Checks how a Docling document is turned into elements. The models themselves are not run."""

import pytest

pytest.importorskip("docling")

from docling_core.types.doc import (
    BoundingBox,
    DocItemLabel,
    DoclingDocument,
    ImageRef,
    ProvenanceItem,
    Size,
    TableCell,
    TableData,
)
from PIL import Image

from app.docling_engine import document_to_elements


def prov(page, left=50, top=700, right=550, bottom=500):
    # Docling measures PDF boxes from the bottom left.
    return ProvenanceItem(page_no=page, bbox=BoundingBox(l=left, t=top, r=right, b=bottom, coord_origin="BOTTOMLEFT"), charspan=(0, 1))


@pytest.fixture
def document():
    doc = DoclingDocument(name="notes")
    for number in (1, 2):
        doc.add_page(page_no=number, size=Size(width=600, height=800))
    doc.add_heading("2. Resistor networks", prov=prov(1))
    doc.add_text(DocItemLabel.PAGE_HEADER, "Lecture 4", prov=prov(1))
    doc.add_text(DocItemLabel.TEXT, "Resistances in series add.", prov=prov(1))
    caption = doc.add_text(DocItemLabel.CAPTION, "Figure 1: A circuit.", prov=prov(1))
    image = ImageRef.from_pil(Image.new("RGB", (500, 200), "white"), dpi=144)
    doc.add_picture(image=image, caption=caption, prov=prov(1))
    doc.add_picture(image=image, prov=prov(1, right=60, bottom=690))  # an icon
    cells = [
        TableCell(text=text, start_row_offset_idx=r, end_row_offset_idx=r + 1, start_col_offset_idx=c, end_col_offset_idx=c + 1, column_header=r == 0)
        for r, row in enumerate([["Type", "Setup"], ["B", "12"]])
        for c, text in enumerate(row)
    ]
    doc.add_table(TableData(table_cells=cells, num_rows=2, num_cols=2), prov=prov(2))
    return doc


def test_elements(document):
    elements = document_to_elements(document)
    assert [(e.type, e.page) for e in elements] == [
        ("heading", 1), ("text", 1), ("text", 1), ("figure", 1), ("table", 2),
    ]
    assert [e.text for e in elements if e.text == "Figure 1: A circuit."] == ["Figure 1: A circuit."]
    figure = elements[3]
    assert figure.caption == "Figure 1: A circuit." and figure.image_base64
    assert figure.bbox == pytest.approx((50 / 600, 100 / 800, 550 / 600, 300 / 800), abs=1e-4)
    assert "12" in elements[4].text and elements[4].text.startswith("|")


def test_table_text_leaves_the_caption_out():
    doc = DoclingDocument(name="notes")
    doc.add_page(page_no=1, size=Size(width=600, height=800))
    caption = doc.add_text(DocItemLabel.CAPTION, "Table 1: Timing.", prov=prov(1))
    cell = TableCell(text="Type", start_row_offset_idx=0, end_row_offset_idx=1, start_col_offset_idx=0, end_col_offset_idx=1, column_header=True)
    doc.add_table(TableData(table_cells=[cell], num_rows=1, num_cols=1), caption=caption, prov=prov(1))
    [table] = document_to_elements(doc)
    assert table.caption == "Table 1: Timing." and "Timing" not in table.text


def test_loose_caption_goes_to_the_closest_figure():
    doc = DoclingDocument(name="notes")
    doc.add_page(page_no=1, size=Size(width=600, height=800))
    image = ImageRef.from_pil(Image.new("RGB", (500, 200), "white"), dpi=144)
    doc.add_picture(image=image, prov=prov(1, top=700, bottom=550))
    doc.add_text(DocItemLabel.TEXT, "Figure 1: First.", prov=prov(1, top=540, bottom=530))
    doc.add_picture(image=image, prov=prov(1, top=500, bottom=350))
    doc.add_text(DocItemLabel.TEXT, "Figure 2: Second.", prov=prov(1, top=340, bottom=330))
    elements = document_to_elements(doc)
    assert [e.caption for e in elements if e.type == "figure"] == ["Figure 1: First.", "Figure 2: Second."]
    assert [e.text for e in elements if e.type == "text"] == ["Figure 1: First.", "Figure 2: Second."]


def test_words_seen_only_by_ocr_stay_with_the_figure():
    doc = DoclingDocument(name="notes")
    doc.add_page(page_no=1, size=Size(width=600, height=800))
    image = ImageRef.from_pil(Image.new("RGB", (500, 200), "white"), dpi=144)
    picture = doc.add_picture(image=image, prov=prov(1))
    for word in ["Final", "—", "punctuation", "|", "0.9"]:
        doc.add_text(DocItemLabel.TEXT, word, parent=picture, prov=prov(1))
    [figure] = document_to_elements(doc)
    assert (figure.type, figure.text) == ("figure", "Final punctuation 0.9")


def test_numbered_heading_is_not_mistaken_for_a_list():
    doc = DoclingDocument(name="notes")
    doc.add_page(page_no=1, size=Size(width=600, height=800))

    def numbered(*texts):
        group = doc.add_list_group()
        for i, text in enumerate(texts, 1):
            doc.add_list_item(text, enumerated=True, marker=f"{i}.", parent=group, prov=prov(1))

    numbered("Adders")
    doc.add_text(DocItemLabel.TEXT, "A half adder takes two bits.", prov=prov(1))
    numbered("Invert", "Add one")
    assert [(e.type, e.text) for e in document_to_elements(doc)] == [
        ("heading", "1. Adders"), ("text", "A half adder takes two bits."), ("text", "1. Invert"), ("text", "2. Add one"),
    ]
