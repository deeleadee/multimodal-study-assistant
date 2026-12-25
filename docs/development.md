# Development

You need Node 22, Python 3.12 and PostgreSQL with pgvector. `docker compose up db` starts the database.

```bash
cd parser   && python -m venv .venv && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/uvicorn app.main:app --port 8000
cd backend  && npm install && npm run dev
cd frontend && npm install && npm run dev
```

## Settings that help

| Setting | Effect |
| --- | --- |
| `AI_PROVIDER=fake` | Runs without a key, using plain word matching. For work on the interface only. |
| `PARSER_ENGINE=light` | Starts at once and needs no models. No OCR, simple layouts only. |
| `GEMINI_ANSWER_MODELS` | Models that answer, in order. The next takes over when one is busy or out of quota. |

Free quotas change, so check [your own limits](https://aistudio.google.com/rate-limit). `docker compose logs backend` shows why a request failed.

## Tests

```bash
createdb -h localhost -U study study_test     # once, password "study"
cd backend && npm run typecheck && npm test
cd frontend && npm run typecheck && npm run build
cd parser && .venv/bin/python -m pytest
```

GitHub Actions runs the backend tests, the frontend build and the parser's light engine tests on every push. The Docling tests need its full set of models and libraries, so run those locally.

## Sample PDFs

`evaluation/make_sample.py` draws both sample PDFs from scratch. The facts asked for in the figure questions appear only inside the drawings, which is what lets the evaluation tell the two kinds of search apart.
