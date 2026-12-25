/** Slides that build up step by step must not push the one useful figure out of the answer. */
import pgvector from "pgvector";
import { afterAll, beforeAll, expect, test } from "vitest";
import { ai } from "../src/ai.ts";
import { migrate, pool, query } from "../src/db.ts";
import { findSources, search } from "../src/search.ts";

const QUESTION = "alpha beta gamma delta epsilon zeta eta theta iota kappa"; // each extra word lowers the score a little

async function add(documentId: string, kind: string, page: number, content: string, meaning: string) {
  const [vector] = await ai.embedItems([{ title: "", text: meaning }]);
  await query(
    "INSERT INTO chunks (document_id, kind, page, position, content, embedding) VALUES ($1, $2, $3, $3, $4, $5)",
    [documentId, kind, page, content, pgvector.toSql(vector!)],
  );
}

beforeAll(async () => {
  await migrate();
  await query("TRUNCATE documents, conversations CASCADE");
  const [row] = await query<{ id: string }>(
    "INSERT INTO documents (name, status, embedding_model) VALUES ('slides.pdf', 'ready', $1) RETURNING id",
    [ai.embeddingModel],
  );
  for (let page = 1; page <= 9; page++) await add(row!.id, "text", page, "Alpha, beta: gamma!", `${QUESTION} best`);
  for (let page = 10; page <= 30; page++) await add(row!.id, "text", page, `text ${page}`, `${QUESTION} other word${page}`);
  for (let page = 31; page <= 33; page++) await add(row!.id, "figure", page, "", `${QUESTION} one small picture`);
  await add(row!.id, "figure", 34, "", `${QUESTION} one small drawing`);
  await add(row!.id, "figure", 35, "", "alpha logo");
});
afterAll(() => pool.end());

test("repeated slides become one source that lists the other pages", async () => {
  const [first, second] = await search(QUESTION);
  expect(first).toMatchObject({ page: 1, otherPages: [2, 3, 4, 5, 6, 7, 8, 9] });
  expect(second!.content).toBe("text 10");
});

test("a slide that adds to an earlier one takes its place, and a different number keeps slides apart", async () => {
  const [row] = await query<{ id: string }>(
    "INSERT INTO documents (name, status, embedding_model) VALUES ('steps.pdf', 'ready', $1) RETURNING id",
    [ai.embeddingModel],
  );
  await add(row!.id, "text", 1, "first the input", "steps slide");
  await add(row!.id, "text", 2, "first the input then the output", "steps slide builds");
  await add(row!.id, "text", 3, "rate 0.1", "steps slide value one");
  await add(row!.id, "text", 4, "rate 0.12", "steps slide value two");
  const found = await search("steps slide", { documentIds: [row!.id] });
  expect(found.map((s) => [s.page, s.otherPages])).toEqual([[2, [1]], [3, []], [4, []]]);
});

test("an answer gets the related figures but no unrelated one, and both modes get the same number of sources", async () => {
  const both = await findSources(QUESTION);
  expect(both).toHaveLength(12);
  expect(both[0]!.page).toBe(1);
  expect(both.filter((s) => s.kind === "figure").map((s) => [s.page, s.otherPages])).toEqual([[31, [32, 33]], [34, []]]);
  const text = await findSources(QUESTION, { mode: "text" });
  expect(text).toHaveLength(12);
  expect(text.every((s) => s.kind === "text")).toBe(true);
});
