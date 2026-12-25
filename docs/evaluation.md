# Evaluation

Each question is asked twice, once with text-only search and once with multimodal search. Everything else stays the same.

```bash
docker compose exec backend npm run evaluate
```

`evaluation/results/sample/` then holds `report.md` with the four measures and `results.csv` with every answer. A run makes about 120 requests. Results are saved after each answer, so if you reach Gemini's daily limit, run the same command the next day and it carries on.

## The text-only baseline

The baseline is the same system with figures left out of both search and the answer. It also gets 12 sources. Captions stay in, and so do words that the PDF stores as text inside a figure, because any text search could read them. Words that only OCR can find belong to the figure.

## Your own questions

The sample set is small: 12 pages in total, so the right page is nearly always in the top 5. For results that mean something, add your own PDFs in the app and write questions in this form:

```json
{ "id": "q01", "kind": "figure", "question": "…", "expectedAnswer": "…", "document": "lecture-3.pdf", "pages": [12] }
```

`kind` is `text`, `table`, `figure` or `unanswerable`. Pages count from the first page of the PDF. For an unanswerable question, use `null` for the answer and document and `[]` for the pages.

```bash
docker compose exec backend npm run evaluate -- --questions /evaluation/my-questions.json --out /evaluation/results/mine
```

Add `--check` to look for missing documents and count the requests without using any quota. After you edit a question, only that one is asked again.

## Reading the results

- **Hit rate favours the baseline.** A figure's page usually has text about it too, so text search can find the page without being able to read the figure. Correctness on the figure questions is the better comparison.
- **The model grades its own answers.** Check the `correct` and `supportedCitations` columns by hand before you quote them.
- **The set is small.** With 30 questions, one answer moves a score by about 3 points.
- **Response time** leaves out time spent waiting for rate limits.

## Tuning

`ANSWER_SOURCES` and `MIN_FIGURES` in `.env` set how many sources an answer gets and how many of them are figures at least. `FIGURE_BOOST` is added to every figure's score; try 0.03 to 0.05 if good figures rank below loosely related text. Tune on different questions from the ones you report.
