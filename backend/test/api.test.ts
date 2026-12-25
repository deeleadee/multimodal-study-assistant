/** The whole path from upload to cited answer, on a real PostgreSQL, with the fake AI and a stand-in parser. */
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

let parsedFrom: number[] = [];
let parser: Server;
let backend: Server;
let api: string;
let pool: typeof import("../src/db.ts").pool;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

beforeAll(async () => {
  parser = createServer((req, res) => {
    req.resume().on("end", () => {
      const element = { bbox: [0, 0, 1, 1], text: "", caption: "", image_base64: null };
      const url = new URL(req.url!, "http://x");
      const page = Number(url.searchParams.get("first"));
      if (page) parsedFrom.push(page);
      const text = "Resistors in series share the same current.";
      const body = url.pathname === "/info"
        ? { page_count: 6 }
        : {
            pages: [{ page, image_base64: PNG }],
            elements: page === 1
              ? [{ ...element, type: "heading", page: 1, text: "Networks" }, { ...element, type: "text", page: 1, text }]
              : [{ ...element, type: "figure", page: 6, caption: "Figure 1: Half adder gates", image_base64: PNG }],
          };
      res.setHeader("Content-Type", "application/json").end(JSON.stringify(body));
    });
  }).listen(0);
  await once(parser, "listening");
  vi.stubEnv("PARSER_URL", `http://127.0.0.1:${(parser.address() as AddressInfo).port}`);

  const db = await import("../src/db.ts");
  pool = db.pool;
  await db.migrate();
  await db.query("TRUNCATE documents, conversations CASCADE");
  const { app } = await import("../src/app.ts");
  backend = app.listen(0);
  await once(backend, "listening");
  api = `http://127.0.0.1:${(backend.address() as AddressInfo).port}/api`;
});

afterAll(async () => {
  backend.close();
  parser.close();
  await pool.end();
});

const post = (path: string, body: object) =>
  fetch(api + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function upload(name: string, content = "%PDF-1.7") {
  const form = new FormData();
  form.set("file", new Blob([content]), name);
  return fetch(`${api}/documents`, { method: "POST", body: form });
}

async function chat(body: object) {
  const lines = (await (await post("/chat", body)).text()).trim().split("\n");
  return lines.map((line) => JSON.parse(line));
}

let documentId: string;

test("a PDF is uploaded and processed in batches", async () => {
  const response = await upload("Schaltkreise für Anfänger.pdf");
  expect(response.status).toBe(202);
  documentId = (await response.json()).id;
  await vi.waitFor(async () => {
    const [document] = await (await fetch(`${api}/documents`)).json();
    expect(document).toMatchObject({
      name: "Schaltkreise für Anfänger.pdf", status: "ready", pageCount: 6, pagesDone: 6, figureCount: 1, needsReprocessing: false,
    });
  }, 5000);
});

test("the same file is not added twice", async () => {
  const response = await upload("copy.pdf");
  expect([response.status, await response.json()]).toEqual([200, { id: documentId, duplicate: true }]);
  expect(await (await fetch(`${api}/documents`)).json()).toHaveLength(1);
});

test("processing carries on after the last finished page", async () => {
  const { query } = await import("../src/db.ts");
  const ids = async () => (await query<{ id: string }>("SELECT id FROM chunks ORDER BY position")).map((row) => row.id);
  const [first, second] = await ids();
  await query("UPDATE documents SET status = 'failed', pages_done = 5");
  parsedFrom = [];
  expect((await fetch(`${api}/documents/${documentId}/reprocess`, { method: "POST" })).status).toBe(202);
  await vi.waitFor(async () => expect((await (await fetch(`${api}/documents`)).json())[0].status).toBe("ready"), 5000);
  const now = await ids();
  expect(parsedFrom).toEqual([6]);
  expect(now).toHaveLength(2);
  expect(now[0]).toBe(first);
  expect(now[1]).not.toBe(second);
});

test("other files are turned away", async () => {
  const response = await upload("notes.pdf", "hello");
  expect(response.status).toBe(400);
  expect((await response.json()).error).toBe("Only PDF files can be uploaded.");
});

test("search finds text and figures, and their images load", async () => {
  const [figure] = await (await post("/search", { query: "half adder gates" })).json();
  expect(figure).toMatchObject({ kind: "figure", page: 6, section: "Networks" });
  expect((await fetch(`${api}/chunks/${figure.id}/image`)).headers.get("content-type")).toBe("image/png");
  expect((await fetch(`${api}/documents/${documentId}/pages/1`)).headers.get("content-type")).toBe("image/jpeg");
  expect((await fetch(`${api}/documents/${documentId}/pages/99`)).status).toBe(404);
  const onlyText = await (await post("/search", { query: "half adder gates", kind: "text" })).json();
  expect(onlyText.map((s: { kind: string }) => s.kind)).toEqual(["text"]);
});

test("the text-only baseline never sees a figure", async () => {
  const { search } = await import("../src/search.ts");
  expect((await search("half adder gates", { mode: "text" })).map((s) => s.kind)).toEqual(["text"]);
  expect((await search("half adder gates"))[0]!.kind).toBe("figure");
});

test("an answer cites its source and is saved", async () => {
  const events = await chat({ question: "Do resistors in series share the same current?" });
  expect(events[0]).toMatchObject({ type: "sources", sources: [{ page: 1, kind: "text" }, {}] });
  const done = events.at(-1);
  expect(done).toMatchObject({ type: "done", outcome: "answered", cited: [1] });
  expect(events.filter((e) => e.type === "text").map((e) => e.text).join("")).toBe(done.answer);
  const saved = await (await fetch(`${api}/conversations/${done.conversationId}`)).json();
  expect(saved).toMatchObject([{ outcome: "answered", answer: done.answer }]);
  await chat({ question: "Do resistors in series share current?", conversationId: done.conversationId });
  expect(await (await fetch(`${api}/conversations/${done.conversationId}`)).json()).toHaveLength(2);
});

test("a question outside the material is refused, and the marker never reaches the student", async () => {
  const events = await chat({ question: "Who painted the Mona Lisa?" });
  expect(events.at(-1)).toMatchObject({ outcome: "not_found", answer: "" });
  expect(events.some((event) => event.type === "text")).toBe(false);
});

test("only the chosen documents are searched", async () => {
  expect(await (await post("/search", { query: "resistors", documentIds: [crypto.randomUUID()] })).json()).toEqual([]);
  expect(await (await post("/search", { query: "resistors", documentIds: [] })).json()).toEqual([]);
});

test("bad input gets a clear error", async () => {
  const response = await post("/chat", { question: "  " });
  expect([response.status, await response.json()]).toEqual([400, { error: "Type a question first." }]);
  expect((await fetch(`${api}/documents/nope`, { method: "DELETE" })).status).toBe(404);
});

test("deleting a document removes its pieces and files", async () => {
  expect((await fetch(`${api}/documents/${documentId}`, { method: "DELETE" })).status).toBe(204);
  expect(await (await post("/search", { query: "resistors" })).json()).toEqual([]);
  expect((await fetch(`${api}/documents/${documentId}/pages/1`)).status).toBe(404);
});
