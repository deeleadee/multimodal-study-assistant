import { ai, type Part } from "./ai.ts";
import { query } from "./db.ts";
import { ANSWER_SYSTEM, NOT_FOUND, REWRITE_SYSTEM } from "./prompts.ts";
import { findSources, type SearchOptions, type Source } from "./search.ts";
import { imageType, readDocumentFile } from "./storage.ts";

export type Outcome = "answered" | "not_found" | "uncited";

export type AnswerEvent =
  | { type: "sources"; sources: Source[] }
  | { type: "text"; text: string }
  /** The first model could not answer and another one has taken over. */
  | { type: "delayed" }
  | { type: "done"; outcome: Outcome; answer: string; cited: number[] };

export interface Turn {
  question: string;
  answer: string;
}

/** Finds sources, then streams an answer built from them and nothing else. */
export async function* answerQuestion(
  question: string,
  options: SearchOptions = {},
  history: Turn[] = [],
): AsyncGenerator<AnswerEvent> {
  const standalone = history.length ? await rewrite(question, history) : question;
  const sources = await findSources(standalone, options);
  yield { type: "sources", sources };
  if (sources.length === 0) {
    yield { type: "done", outcome: "not_found", answer: "", cited: [] };
    return;
  }

  let answer = "";
  let shown = 0;
  for await (const piece of ai.stream({ system: ANSWER_SYSTEM, parts: await answerParts(standalone, sources) })) {
    if ("delayed" in piece) {
      yield { type: "delayed" };
      continue;
    }
    answer += piece.text;
    // Hold text back while it could still turn out to be the "not in the material" marker.
    if (NOT_FOUND.startsWith(answer.trim()) || answer.trimStart().startsWith(NOT_FOUND)) continue;
    yield { type: "text", text: answer.slice(shown) };
    shown = answer.length;
  }
  yield { type: "done", ...finish(answer, sources.length) };
}

/** Checks the finished text: only citations that point at a real source are kept. */
export function finish(raw: string, sourceCount: number): { outcome: Outcome; answer: string; cited: number[] } {
  const answer = splitGroups(raw).replace(/\s?\[(\d+)\]/g, (match, n) => (Number(n) >= 1 && Number(n) <= sourceCount ? match : ""));
  if (!answer.trim() || answer.trimStart().startsWith(NOT_FOUND)) return { outcome: "not_found", answer: "", cited: [] };
  const cited = [...new Set([...answer.matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1])))];
  return { outcome: cited.length ? "answered" : "uncited", answer: answer.trim(), cited };
}

/** Models sometimes write [1, 3] where [1][3] was asked for. */
const splitGroups = (text: string) =>
  text.replace(/\[(\d+(?:\s*,\s*\d+)+)\]/g, (_, list: string) => list.split(",").map((n) => `[${n.trim()}]`).join(""));

export async function sourceParts(source: Source, number: number): Promise<Part[]> {
  const where = [source.documentName, `page ${source.page}`, source.section].filter(Boolean).join(", ");
  const content = source.kind === "figure" && source.content ? `Words in the figure: ${source.content}` : source.content;
  const text = [`[${number}] ${source.kind} from ${where}`, source.caption, content].filter(Boolean).join("\n");
  const parts: Part[] = [{ text }];
  if (source.kind === "figure") {
    const [row] = await query<{ image_file: string }>("SELECT image_file FROM chunks WHERE id = $1", [source.id]);
    if (row) {
      const image = await readDocumentFile(source.documentId, row.image_file);
      parts.push({ image, mimeType: imageType(image) });
    }
  }
  return parts;
}

async function answerParts(question: string, sources: Source[]): Promise<Part[]> {
  const parts = await Promise.all(sources.map((source, i) => sourceParts(source, i + 1)));
  return [{ text: "Sources:" }, ...parts.flat(), { text: `Question: ${question}` }];
}

/** Rewording only helps the search, so it must not hold up the answer for long. */
const REWRITE_LIMIT_MS = 6000;

async function rewrite(question: string, history: Turn[]): Promise<string> {
  const conversation = history
    .slice(-3)
    .map((turn) => `Student: ${turn.question}\nAssistant: ${turn.answer || "This is not in the material."}`)
    .join("\n");
  const fallback = `${question} (asked after: ${history.at(-1)!.question})`;
  try {
    const result = await ai.generate({
      system: REWRITE_SYSTEM,
      limitMs: REWRITE_LIMIT_MS,
      parts: [{ text: `Conversation:\n${conversation}` }, { text: `Last question:\n${question}` }],
    });
    return result.trim() || fallback;
  } catch (error) {
    console.warn("Rewording the question failed, so the last question is put in front of it:", (error as Error).message);
    return fallback;
  }
}
