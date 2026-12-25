# Study Assistant

Ask questions about your own study PDFs and get answers that point to the exact page, table or figure they came from. If your material does not cover the question, the app tells you that instead of guessing.

[![Tests](https://github.com/deeleadee/multimodal-study-assistant/actions/workflows/tests.yml/badge.svg)](https://github.com/deeleadee/multimodal-study-assistant/actions/workflows/tests.yml)

[![Preview of the demo: a question about a state diagram is answered with the figure beside it](docs/media/demo.gif)](docs/media/demo.mp4)

**[Watch the full demo video](docs/media/demo.mp4)** (2 minutes, no sound)

## The problem

Much of what a lecture says is in its circuits, graphs, flowcharts and tables. Text search cannot look inside those pictures. Ask it for the shortest path in a drawn graph and it may find the right page yet still miss the answer, because the edge weights exist only in the drawing.

This project indexes figures next to the text, so one question can reach both. The figure itself is then given to the language model along with the passages, and the page is shown beside the answer for you to check.

## What it does

- **Reads PDFs properly.** Headings, paragraphs, tables and figures are pulled out with their page numbers. Scanned text goes through OCR.
- **Searches text and figures together.** Words and images share one embedding space, so "diagram with states and arrows" finds a state machine.
- **Cites every answer.** Each number opens the source page. Citations that match no source are removed before you see them.
- **Admits gaps.** Questions outside your material get "This is not in your material."
- **Handles follow-ups.** "And which one was the slowest?" is understood from the conversation so far.
- **Measures itself.** A built-in evaluation runs the same questions with text-only and multimodal search and compares them.

## Screenshots

These were taken from the running app, with live answers from Gemini and the two sample PDFs in this repository. In the video, only the wait while the PDFs are read is sped up, and it is labelled.

| A question that only the figure can answer | Reading a value from a chart |
| --- | --- |
| ![The input pattern 1, 0, 1 is read from the arrows of a state diagram](docs/media/03-figure.png) | ![The lowest waiting time is read from a bar chart](docs/media/04-chart.png) |

| Comparing rows of a table | A question the notes do not cover |
| --- | --- |
| ![Setup and hold times of three flip-flops, compared with a citation](docs/media/06-table.png) | ![The app says that the question is not in the material](docs/media/07-refusal.png) |

| Searching for a figure by describing it | Light theme |
| --- | --- |
| ![Figure search results for a diagram with states and arrows](docs/media/08-search.png) | ![An answer and its source in the light theme](docs/media/09-light.png) |

| A follow-up question | On a phone |
| --- | --- |
| ![The slowest scheduler is found without naming schedulers again](docs/media/05-follow-up.png) | <img src="docs/media/10-phone.png" alt="An answer with its source on a phone-sized screen" width="240"> |

## How it works

```mermaid
flowchart LR
  PDF([PDF]) --> P[Parser<br/>Python, Docling]
  P -->|text, tables, figures, page images| B[Backend<br/>Node.js, Express]
  B <-->|vectors| D[(PostgreSQL<br/>pgvector)]
  B <-->|embeddings, answers| G[Gemini API]
  U([Student]) <--> F[Frontend<br/>Next.js] <--> B
```

1. **Read.** The parser works through the PDF five pages at a time and returns text, tables, cropped figures and a picture of each page.
2. **Index.** Text is cut into passages that never cross a page, so every citation names a single page. A figure is embedded from its image, its caption and the words printed in it.
3. **Search.** The question is compared with every passage, table and figure. The best 12 are kept, with room held for up to four figures that match nearly as well.
4. **Answer.** The model receives those 12 sources, figure images included, and must cite each statement or say the answer is missing.

[docs/architecture.md](docs/architecture.md) explains the design decisions behind each step.

## Run it

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) and a free [Gemini API key](https://aistudio.google.com/apikey).

```bash
git clone https://github.com/deeleadee/multimodal-study-assistant.git
cd multimodal-study-assistant
cp .env.example .env          # then paste your key after GEMINI_API_KEY=
docker compose up --build
```

Open http://localhost:3000 and add a PDF. There are two to try in [`evaluation/sample/`](evaluation/sample). The first build downloads the document models, so it takes a while; later starts are quick.

> **Privacy.** The text and figures of your PDFs are sent to Gemini. Google may use free-tier content to improve its products, so read its terms before you add anything confidential. The app has no user accounts and only accepts connections from your own computer.

## Evaluation

The question behind the project is whether searching figures helps, compared with searching text alone. The evaluation asks each question both ways and reports:

| Measure | What it shows |
| --- | --- |
| Retrieval hit rate | How often a correct page is in the top 5 results |
| Answer correctness | How often the answer matches the known one |
| Citation accuracy | How many citations support the claim they are attached to |
| Response time | Seconds from the question to the finished answer |

```bash
docker compose exec backend npm run evaluate
```

The repository has 30 sample questions with known answers and pages. Twelve of them can only be answered from a figure and three have no answer in the notes. **The full run has not been completed yet, so no scores are claimed here.** They will be added once they are measured and checked by hand. See [docs/evaluation.md](docs/evaluation.md) for the method and its limits.

## Built with

| Part | Technology |
| --- | --- |
| Interface | Next.js, React, TypeScript |
| Backend | Node.js 22, Express, TypeScript |
| Search | PostgreSQL 16 with pgvector |
| PDF reading | Python 3.12, FastAPI, Docling, Tesseract |
| Models | Gemini Embedding 2 for search, Gemini Flash-Lite for answers |

| Folder | Contents |
| --- | --- |
| [`frontend/`](frontend) | Library, chat, search and source viewer |
| [`backend/`](backend) | Indexing, search, answers, evaluation and tests |
| [`parser/`](parser) | PDF reading service and tests |
| [`evaluation/`](evaluation) | Sample PDFs and questions |
| [`docs/`](docs) | Architecture, evaluation, development, media |

To change the code or run the tests, start with [docs/development.md](docs/development.md).

## Limits and next steps

- It answers from PDFs only. Handwritten notes, questions asked with a photo, keyword search, highlighted passages and lecture videos are planned.
- Free Gemini quotas are small. When one model is busy or used up, the app moves to a second one.
- Models can misread a dense figure, which is why the source always sits next to the answer.
- Page numbers count from the first page of the PDF and can differ from the number printed on a slide.

## Credits

PDF layout analysis is done by [Docling](https://github.com/docling-project/docling), vector search by [pgvector](https://github.com/pgvector/pgvector), OCR by [Tesseract](https://github.com/tesseract-ocr/tesseract), and embeddings and answers by the [Gemini API](https://ai.google.dev/). Two open source projects were useful references: [haiku.rag](https://github.com/ggozad/haiku.rag) for document parsing and evaluation, and Vercel's [semantic-image-search](https://github.com/vercel-labs/semantic-image-search) for pgvector queries. No code from either is included.

Built by [Disha Deb](https://github.com/deeleadee).
