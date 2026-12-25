/** Checks what is sent to Gemini and how replies are read, against a local stand-in for the API. */
import { once } from "node:events";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { AI } from "../src/ai-types.ts";

let server: Server;
let gemini: AI;
let newGemini: () => AI;
let requests: { url: string; body: any }[] = [];
let respond: (res: ServerResponse, body: any) => void;

beforeAll(async () => {
  server = createServer(async (req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    requests.push({ url: req.url!, body });
    res.setHeader("Content-Type", "application/json");
    respond(res, body);
  }).listen(0);
  await once(server, "listening");
  vi.stubEnv("GOOGLE_GEMINI_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  vi.stubEnv("GEMINI_ANSWER_MODELS", "first,second");
  vi.stubEnv("GEMINI_STALL_SECONDS", "0.3");
  const { GeminiAI } = await import("../src/ai-gemini.ts");
  newGemini = () => new GeminiAI();
});
afterAll(() => server.close());
beforeEach(() => { gemini = newGemini(); }); // a model that failed would otherwise be asked last in the next test

const embeddings = (res: ServerResponse, body: any) =>
  res.end(JSON.stringify({ embeddings: body.requests.map((_: unknown, i: number) => ({ values: new Array(1536).fill(i) })) }));

test("every item gets its own embedding, and results keep their order", async () => {
  requests = [];
  respond = embeddings;
  const vectors = await gemini.embedItems([
    { title: "Notes", text: "Figure 1", image: Buffer.from("png") },
    { title: "", text: "first text" },
    { title: "", text: "second text" },
  ]);
  expect(vectors.map((vector) => vector[0])).toEqual([0, 0, 1]);
  const [texts, figures] = requests.map((request) => request.body.requests);
  expect(texts).toHaveLength(2);
  expect(texts[1].content.parts).toEqual([{ text: "title: none | text: second text" }]);
  expect(figures[0].content.parts).toMatchObject([{ text: "title: Notes | text: Figure 1" }, { inlineData: { mimeType: "image/png" } }]);
  expect(JSON.stringify(figures[0])).toContain("1536");
});

test("a rate limit is waited out and counted", async () => {
  let calls = 0;
  respond = (res, body) => {
    if (++calls > 1) return embeddings(res, body);
    res.statusCode = 429;
    res.end(JSON.stringify({ error: { code: 429, message: "Quota", status: "RESOURCE_EXHAUSTED", details: [{ retryDelay: "0.1s" }] } }));
  };
  const before = gemini.waitedMs;
  expect(await gemini.embedQuery("x")).toHaveLength(1536);
  expect(gemini.waitedMs - before).toBeGreaterThanOrEqual(600);
});

const sse = (res: ServerResponse, ...events: object[]) => {
  res.setHeader("Content-Type", "text/event-stream");
  for (const event of events as { event_type: string }[]) res.write(`event: ${event.event_type}\ndata: ${JSON.stringify(event)}\n\n`);
};
const text = (value: string) => ({ event_type: "step.delta", index: 0, delta: { type: "text", text: value } });
const completed = { event_type: "interaction.completed", interaction: { id: "x", status: "completed" } };
const answer = (res: ServerResponse) => {
  sse(res, text("It is "), text("470 ohms [1]."), completed);
  res.end();
};
const overloaded = { event_type: "error", error: { code: "service_unavailable", message: "High demand" } };

async function ask() {
  requests = [];
  const pieces = [];
  for await (const piece of gemini.stream({ system: "Rules", parts: [{ text: "Q" }, { image: Buffer.from("png"), mimeType: "image/png" }] })) {
    pieces.push(piece);
  }
  return { answer: pieces.map((p) => ("text" in p ? p.text : "")).join(""), delays: pieces.filter((p) => "delayed" in p).length };
}
const models = () => requests.map((request) => request.body.model);

test("answers are streamed and nothing is stored on Google's side", async () => {
  respond = answer;
  expect(await ask()).toEqual({ answer: "It is 470 ohms [1].", delays: 0 });
  expect(requests[0]!.body).toMatchObject({
    model: "first", store: false, stream: true, system_instruction: "Rules",
    input: [{ type: "text", text: "Q" }, { type: "image", mime_type: "image/png" }],
  });
});

const failures: [string, (res: ServerResponse) => void][] = [
  ["is overloaded", (res) => { res.statusCode = 503; res.end('{"error":{"code":503,"message":"overloaded"}}'); }],
  ["is out of quota", (res) => { res.statusCode = 429; res.end('{"error":{"code":429,"message":"quota"}}'); }],
  ["reports an error inside the stream", (res) => { sse(res, overloaded); res.end(); }],
  ["never replies", () => {}],
  ["opens the stream and goes quiet", (res) => { sse(res, { event_type: "interaction.created", interaction: { id: "x", status: "in_progress" } }); }],
];

test.each(failures)("when the first model %s, the second answers after one try each", async (_, fail) => {
  respond = (res, body) => (body.model === "first" ? fail(res) : answer(res));
  expect(await ask()).toEqual({ answer: "It is 470 ohms [1].", delays: 1 });
  expect(models()).toEqual(["first", "second"]);
});

test("a model that just failed is asked last for a while", async () => {
  respond = (res, body) => (body.model === "first" ? failures[0]![1](res) : answer(res));
  await ask();
  expect(await ask()).toMatchObject({ delays: 0 });
  expect(models()).toEqual(["second"]);
});

test("a small helping step asks one model and is cut short", async () => {
  requests = [];
  respond = () => {};
  const started = performance.now();
  await expect(gemini.generate({ system: "", parts: [{ text: "Hi" }], limitMs: 100 })).rejects.toMatchObject({ kind: "timeout" });
  expect(performance.now() - started).toBeLessThan(280);
  expect(models()).toEqual(["first"]);
});

test("when every model fails, the student gets a reason and not a hang", async () => {
  respond = () => {};
  const started = performance.now();
  await expect(ask()).rejects.toMatchObject({ kind: "timeout", message: expect.stringContaining("did not answer in time") });
  expect(performance.now() - started).toBeLessThan(2000);
});

test("a silent model is given up even when the library loses the abort signal", async () => {
  const any = vi.spyOn(AbortSignal, "any").mockImplementation(() => new AbortController().signal);
  respond = () => {};
  await expect(gemini.generate({ system: "", parts: [{ text: "Hi" }] })).rejects.toMatchObject({ kind: "timeout" });
  any.mockRestore();
}, 3000);

test("a bad key is reported at once", async () => {
  respond = (res) => { res.statusCode = 400; res.end('{"error":{"code":400,"message":"API key not valid."}}'); };
  await expect(ask()).rejects.toMatchObject({ kind: "key" });
  expect(models()).toEqual(["first"]);
});

test("a failure after the answer has begun is not patched with another model", async () => {
  respond = (res) => { sse(res, text("It is "), overloaded); res.end(); };
  await expect(ask()).rejects.toMatchObject({ kind: "busy" });
  expect(models()).toEqual(["first"]);
});

test("the evaluation keeps to its own model", async () => {
  respond = answer;
  requests = [];
  gemini.patient = true;
  await gemini.generate({ system: "", parts: [{ text: "Q" }] });
  gemini.patient = false;
  expect(models()).toEqual(["gemini-3.5-flash-lite"]);
});
