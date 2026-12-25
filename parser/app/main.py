import logging
import os
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, File, HTTPException, Query, UploadFile

from . import light_engine
from .models import Element, ParseResult
from .render import UnreadablePdf, page_count, render_pages

ENGINE = os.getenv("PARSER_ENGINE", "docling")
if ENGINE == "docling":
    from . import docling_engine as engine
elif ENGINE == "light":
    engine = light_engine
else:
    raise RuntimeError(f"PARSER_ENGINE must be 'docling' or 'light', not {ENGINE!r}")

log = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    threading.Thread(target=engine.warm_up, daemon=True).start()
    yield


app = FastAPI(title="Study assistant parser", lifespan=lifespan)


@app.get("/health")
def health() -> dict:
    return {"ok": True, "engine": ENGINE}


@app.post("/info")
def info(file: UploadFile = File()) -> dict:
    try:
        return {"page_count": page_count(file.file.read())}
    except UnreadablePdf as error:
        raise HTTPException(422, str(error)) from error


def read(data: bytes, first: int, last: int) -> list[Element]:
    """One odd page should not cost the student the whole document, so the simple engine steps in for it."""
    try:
        return engine.parse(data, first, last)
    except Exception:
        if engine is light_engine:
            raise
        log.exception("Docling failed on pages %s-%s", first, last)
    if first == last:
        return light_engine.parse(data, first, last)
    return [element for page in range(first, last + 1) for element in read(data, page, page)]


@app.post("/parse")
def parse(file: UploadFile = File(), first: int = Query(ge=1), last: int = Query(ge=1)) -> ParseResult:
    """Parse pages first..last. Callers send small ranges, so progress shows and no request runs for long."""
    data = file.file.read()
    try:
        total = page_count(data)
        if not first <= last <= total:
            raise HTTPException(422, f"Pages {first}-{last} are outside this {total}-page PDF.")
        return ParseResult(engine=ENGINE, pages=render_pages(data, first, last), elements=read(data, first, last))
    except UnreadablePdf as error:
        raise HTTPException(422, str(error)) from error
    except HTTPException:
        raise
    except Exception as error:
        log.exception("Parsing pages %s-%s failed", first, last)
        raise HTTPException(500, f"Pages {first}-{last} could not be parsed: {type(error).__name__}") from error
