# Architecture

Four services run under Docker Compose: a Next.js frontend, an Express backend, a Python parser and PostgreSQL with pgvector. Only the backend talks to the database, the parser and Gemini.

## Reading a PDF

`backend/src/ingest.ts` sends the PDF to the parser five pages at a time. While one batch is being embedded, the parser already reads the next, because the two steps wait for different machines. Progress is saved after every batch, so a restart carries on from the last finished page.

`parser/app/docling_engine.py` uses Docling for layout, reading order, table structure and OCR. A few corrections follow:

- Icons, rules and logos are dropped, since they would crowd out real figures in search.
- A caption that Docling leaves as loose text is given to the nearest figure or table without one.
- Words that the PDF stores as text inside a figure are also kept as ordinary text. This keeps the text-only baseline fair.

If Docling fails on a page, a simpler reader takes over for that page and the rest of the document is unaffected.

## Cutting it into passages

A passage never crosses a page. Longer passages would hold more context, but a citation has to name one page. Long tables are split by row and the header is repeated, so each piece can be read alone.

## Search

All passages, tables and figures are embedded with the same model into 1536 dimensions. A figure's vector is made from its image, caption and printed words.

- **Exact search.** A student's library has thousands of rows, not millions. Scanning all of them takes milliseconds and cannot miss a match the way an approximate index can.
- **Repeats are merged.** Slides often build up one line at a time. Copies are joined into a single source that lists the other pages.
- **Room for figures.** Text about a topic tends to outrank its diagram. At least four of the 12 sources are therefore figures, provided that they score within 0.1 of the best match.

## Answering

The model gets the numbered sources, with images for the figures. It has to cite each statement or reply with a fixed marker meaning that the material does not hold the answer. The backend then checks the text:

1. Citations to sources that do not exist are removed.
2. The marker becomes the "not in your material" message.
3. An answer left with no citation is shown with a warning.

A follow-up question is first rewritten to stand alone, because "and the second one?" finds nothing by itself. That step may take six seconds at most, after which a simpler fallback is used.

## When Gemini is busy

`backend/src/ai-gemini.ts` asks the models in `GEMINI_ANSWER_MODELS` in order. If one is overloaded, out of quota or silent for 15 seconds, the next takes over and the first is asked last for a while. An answer that has already started is never continued by another model. The chat shows the actual reason if every model fails.

## Data

| Table | Holds |
| --- | --- |
| `documents` | Name, status, progress, file fingerprint and embedding model version |
| `chunks` | Passage, table or figure, with page, section, position on the page and vector |
| `conversations`, `messages` | Saved chats with their sources |

The embedding model and index version are stored with each document. Changing either makes the app read the document again, since vectors from different models cannot be compared.
