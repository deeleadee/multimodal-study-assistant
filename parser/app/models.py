"""The shape of what the parser returns, whichever engine did the work."""

from typing import Literal

from pydantic import BaseModel

ElementType = Literal["heading", "text", "table", "figure"]


class Element(BaseModel):
    type: ElementType
    page: int  # 1-based, as a PDF viewer shows it
    # Left, top, right, bottom as fractions of the page, origin at the top left.
    bbox: tuple[float, float, float, float] | None = None
    # heading/text: the text. table: Markdown. figure: the words printed in it, by OCR if need be.
    text: str = ""
    caption: str = ""
    image_base64: str | None = None  # PNG or JPEG, figures only


class Page(BaseModel):
    page: int
    width: float
    height: float
    image_base64: str  # JPEG


class ParseResult(BaseModel):
    engine: str
    pages: list[Page]
    elements: list[Element]


def normalise_bbox(
    left: float, top: float, right: float, bottom: float, width: float, height: float
) -> tuple[float, float, float, float]:
    def clamp(value: float) -> float:
        return round(min(max(value, 0.0), 1.0), 5)

    return clamp(left / width), clamp(top / height), clamp(right / width), clamp(bottom / height)
