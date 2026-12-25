import base64
import io
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app import light_engine

SAMPLES = Path(__file__).parents[2] / "evaluation" / "sample"
CIRCUITS = (SAMPLES / "digital-circuits-notes.pdf").read_bytes()
ALGORITHMS = (SAMPLES / "algorithms-and-os-notes.pdf").read_bytes()


def test_headings_text_and_page_numbers():
    elements = light_engine.parse(CIRCUITS, 1, 2)
    assert [e.text for e in elements if e.type == "heading"] == ["1. Number systems", "2. Resistor networks"]
    assert {e.page for e in elements} == {1, 2}
    assert any("invert every bit" in e.text for e in elements if e.page == 1)


def test_figure_has_image_caption_and_box():
    [figure] = [e for e in light_engine.parse(CIRCUITS, 2, 2) if e.type == "figure"]
    assert figure.caption.startswith("Figure 1: A source driving")
    assert figure.bbox and 0 < figure.bbox[0] < figure.bbox[2] < 1
    image = Image.open(io.BytesIO(base64.b64decode(figure.image_base64)))
    assert min(image.size) > 200


def test_table_becomes_markdown_and_is_not_a_figure():
    elements = light_engine.parse(CIRCUITS, 4, 4)
    [table] = [e for e in elements if e.type == "table"]
    assert "| Type B | 12 | 3 |" in table.text
    assert table.caption.startswith("Table 1")
    assert not [e for e in elements if e.type == "figure"]


@pytest.mark.parametrize(("data", "expected"), [(CIRCUITS, [2, 3, 5, 6]), (ALGORITHMS, [2, 3, 4, 5, 6])])
def test_every_sample_figure_is_found(data, expected):
    assert [e.page for e in light_engine.parse(data, 1, 6) if e.type == "figure"] == expected


def test_figure_answers_are_absent_from_the_page_text():
    """If these leaked into the text, the text-only baseline could answer figure questions."""
    text = " ".join(e.text + e.caption for d in (CIRCUITS, ALGORITHMS) for e in light_engine.parse(d, 1, 6))
    for secret in ["470", "12 V", "AND gate", "3.1 V", "S2", "62", "Time-out", "time-out", "return -1"]:
        assert secret not in text


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("PARSER_ENGINE", "light")
    from app.main import app

    return TestClient(app)


def test_api(client):
    files = {"file": ("notes.pdf", CIRCUITS)}
    assert client.post("/info", files=files).json() == {"page_count": 6}
    body = client.post("/parse?first=2&last=3", files=files).json()
    assert [p["page"] for p in body["pages"]] == [2, 3]
    assert client.post("/parse?first=2&last=9", files=files).status_code == 422
    broken = client.post("/info", files={"file": ("x.pdf", b"not a pdf")})
    assert broken.status_code == 422 and "could not be opened" in broken.json()["detail"]


def test_text_stored_inside_a_drawing_is_kept_as_text():
    from reportlab.pdfgen.canvas import Canvas

    buffer = io.BytesIO()
    canvas = Canvas(buffer, pagesize=(600, 800))
    canvas.drawString(50, 750, "A page about networks.")
    canvas.rect(100, 300, 300, 200)
    canvas.drawString(150, 400, "Hidden layer")
    canvas.save()
    elements = light_engine.parse(buffer.getvalue(), 1, 1)
    assert [(e.type, e.text) for e in elements] == [
        ("text", "A page about networks."), ("text", "Hidden layer"), ("figure", "Hidden layer"),
    ]


def test_a_page_that_breaks_docling_does_not_cost_the_document(monkeypatch):
    from app import main

    class Fragile:
        @staticmethod
        def parse(data, first, last):
            if first <= 2 <= last:
                raise RuntimeError("odd page")
            return light_engine.parse(data, first, last)

    monkeypatch.setattr(main, "engine", Fragile)
    assert main.read(CIRCUITS, 1, 3) == light_engine.parse(CIRCUITS, 1, 3)
