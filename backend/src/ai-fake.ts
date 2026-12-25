import { EMBEDDING_DIMENSIONS, INDEX_VERSION, type AI, type EmbeddableItem, type GenerateRequest, type StreamPiece } from "./ai-types.ts";
import { NOT_FOUND } from "./prompts.ts";

const COMMON = new Set("a an and are at be by does for from how in is it its of on or that the this to was what when which who why with you".split(" "));

const words = (text: string) => (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((word) => !COMMON.has(word));

/**
 * Stands in for Gemini in automated tests and offline work on the interface. It matches
 * shared words, ignores images, and quotes the best source instead of writing an answer.
 * Its evaluation numbers mean nothing.
 */
export class FakeAI implements AI {
  readonly embeddingModel = `fake#${INDEX_VERSION}`;
  readonly problem = null;
  readonly waitedMs = 0;
  patient = false;

  async embedQuery(text: string): Promise<number[]> {
    return this.#vector(text);
  }

  async embedItems(items: EmbeddableItem[]): Promise<number[][]> {
    return items.map((item) => this.#vector(`${item.title} ${item.text}`));
  }

  #vector(text: string): number[] {
    const vector: number[] = new Array(EMBEDDING_DIMENSIONS).fill(0);
    vector[0] = 0.01; // cosine distance is undefined for an all-zero vector
    for (const word of words(text)) {
      let hash = 7;
      for (const letter of word.replace(/s$/, "")) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
      vector[1 + (hash % (EMBEDDING_DIMENSIONS - 1))]! += 1;
    }
    const length = Math.hypot(...vector);
    return vector.map((value) => value / length);
  }

  async generate(request: GenerateRequest): Promise<string> {
    if (request.schema) return JSON.stringify({ correct: false, supported: [], reason: "fake provider" });
    const last = request.parts.at(-1);
    return last && "text" in last ? last.text.replace(/^.*\n/s, "") : "";
  }

  async *stream(request: GenerateRequest): AsyncIterable<StreamPiece> {
    const texts = request.parts.flatMap((part) => ("text" in part ? [part.text] : []));
    const question = new Set(words(texts.at(-1) ?? ""));
    const first = texts.find((text) => text.startsWith("[1]")) ?? "";
    const overlap = words(first).filter((word) => question.has(word)).length;
    const reply = overlap < 2 ? NOT_FOUND : `${first.split("\n").slice(1).join(" ").trim() || "See this figure."} [1]`;
    for (const piece of reply.match(/.{1,12}/gs) ?? []) yield { text: piece };
  }
}
