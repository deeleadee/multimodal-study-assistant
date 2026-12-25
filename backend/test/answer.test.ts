import { expect, test } from "vitest";
import { finish } from "../src/answer.ts";
import { Stalled, toAIError } from "../src/ai-errors.ts";
import { median, report, summarise, toCsv, type Result } from "../src/metrics.ts";

test("citations that match no source are removed", () => {
  expect(finish("It is 470 ohms [2]. Also [9].", 3)).toEqual({ outcome: "answered", answer: "It is 470 ohms [2]. Also.", cited: [2] });
});

test("grouped citations are separated", () => {
  expect(finish("Both [1, 3].", 3)).toMatchObject({ answer: "Both [1][3].", cited: [1, 3] });
});

test("an answer with no usable citation is flagged", () => {
  expect(finish("Paris.", 3).outcome).toBe("uncited");
  expect(finish("Paris [7].", 3).outcome).toBe("uncited");
});

test("the marker or an empty reply means not found", () => {
  for (const reply of ["NOT_IN_MATERIAL", " NOT_IN_MATERIAL.\n", ""]) {
    expect(finish(reply, 3)).toEqual({ outcome: "not_found", answer: "", cited: [] });
  }
});

test.each([
  [Object.assign(new Error("Quota exceeded for quotaId GenerateRequestsPerDayPerProjectPerModel-FreeTier"), { status: 429 }), "daily"],
  [Object.assign(new Error("Too many requests"), { status: 429 }), "rate"],
  [Object.assign(new Error("API error occurred"), { status: 503 }), "busy"],
  [Object.assign(new Error("API key not valid. Please pass a valid API key."), { status: 400 }), "key"],
  [Object.assign(new Error("User location is not supported for the API use."), { status: 400 }), "region"],
  [Object.assign(new Error("not found"), { status: 404 }), "model"],
  [new Error('{"message":"Experiencing high demand.","code":"service_unavailable"}'), "busy"],
  [new Error('{"message":"Deadline expired before operation could complete.","code":"gateway_timeout"}'), "timeout"],
  [new Stalled("quiet"), "timeout"],
  [new TypeError("fetch failed"), "network"],
  [new Error('{"message":"Unsupported value."}'), "other"],
])("%s is recognised as %s", (error, kind) => {
  expect(toAIError(error).kind).toBe(kind);
});

test("an unknown failure shows Google's own reason", () => {
  expect(toAIError(new Error('{"message":"Unsupported value."}')).message).toBe("Gemini could not answer: Unsupported value.");
});

test("the wait Google asks for is read from the error", () => {
  expect(toAIError(new Error('{"retryDelay":"31s"} rate_limit')).retryAfterMs).toBe(31_500);
  expect(toAIError(new Error("rate_limit")).retryAfterMs).toBeUndefined();
});

const result = (extra: Partial<Result>): Result => ({
  id: "q1", kind: "text", mode: "text", question: "Q", expectedAnswer: "A", document: "a.pdf", pages: [1], answer: "A [1]", outcome: "answered",
  topPages: [], hit: true, correct: true, citations: 1, supportedCitations: 1, seconds: 2, judgeReason: "", ...extra,
});

test("scores follow the definitions in the project brief", () => {
  const summary = summarise([
    result({ citations: 3, supportedCitations: 1 }),
    result({ hit: false, correct: false, seconds: 4 }),
    result({ kind: "unanswerable", hit: null, citations: 0, supportedCitations: 0, seconds: 9 }),
  ]);
  expect(summary).toEqual({ questions: 3, hitRate: 0.5, correctness: 2 / 3, citationAccuracy: 0.5, medianSeconds: 4 });
  expect(median([1, 3])).toBe(2);
});

test("the report names the questions where the modes disagree", () => {
  const text = report([result({ correct: false }), result({ mode: "multimodal" })], { provider: "gemini" });
  expect(text).toContain("Correct only with multimodal: q1");
  expect(text).toContain("Correct only with text: none");
});

test("CSV cells are quoted and cannot start a formula", () => {
  expect(toCsv([result({ answer: '=HYPERLINK("x")' })])).toContain(`"'=HYPERLINK(""x"")"`);
});
