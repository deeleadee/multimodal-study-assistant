import { setTimeout as sleep } from "node:timers/promises";
import { GoogleGenAI } from "@google/genai";
import { EMBEDDING_DIMENSIONS, INDEX_VERSION, type AI, type EmbeddableItem, type GenerateRequest, type StreamPiece } from "./ai-types.ts";
import { Stalled, toAIError, type FailureKind } from "./ai-errors.ts";
import { config } from "./config.ts";
import { imageType } from "./storage.ts";

const TEXTS_PER_REQUEST = 20;
const FIGURES_PER_REQUEST = 4; // the API takes at most 6 images in one request

/** How long a model that failed is only asked after the others. */
const REST_MS: Partial<Record<FailureKind, number>> = { busy: 120_000, timeout: 120_000, rate: 60_000, daily: 1_800_000, model: 1_800_000 };

export class GeminiAI implements AI {
  readonly embeddingModel = `${config.embeddingModel}@${EMBEDDING_DIMENSIONS}#${INDEX_VERSION}`;
  readonly problem = config.geminiApiKey
    ? null
    : "No Gemini API key is set. Add GEMINI_API_KEY to the .env file and restart the backend.";
  waitedMs = 0;
  patient = false;
  #client: GoogleGenAI | undefined;
  #restingUntil = new Map<string, number>();

  get #api(): GoogleGenAI {
    if (this.problem) throw new Error(this.problem);
    return (this.#client ??= new GoogleGenAI({ apiKey: config.geminiApiKey }));
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.#embed([[{ text: `task: question answering | query: ${text}` }]], this.patient);
    return vector!;
  }

  async embedItems(items: EmbeddableItem[]): Promise<number[][]> {
    const vectors: number[][] = new Array(items.length);
    const requests: Promise<void>[] = [];
    for (const withImage of [false, true]) {
      const indexes = items.flatMap((item, index) => (Boolean(item.image) === withImage ? [index] : []));
      const size = withImage ? FIGURES_PER_REQUEST : TEXTS_PER_REQUEST;
      for (let start = 0; start < indexes.length; start += size) {
        const batch = indexes.slice(start, start + size);
        const request = this.#embed(batch.map((index) => toParts(items[index]!)), true);
        requests.push(request.then((result) => batch.forEach((index, i) => (vectors[index] = result[i]!))));
      }
    }
    await Promise.all(requests); // a batch of pages needs only a few
    return vectors;
  }

  async #embed(contents: GeminiPart[][], patient: boolean): Promise<number[][]> {
    const response = await this.#retry(patient, () =>
      this.#api.models.embedContent({
        model: config.embeddingModel,
        // Each input needs its own Content. Loose parts would be merged into a single vector.
        contents: contents.map((parts) => ({ role: "user", parts })),
        config: { outputDimensionality: EMBEDDING_DIMENSIONS, httpOptions: { timeout: patient ? 120_000 : 20_000 } },
      }),
    );
    const vectors = (response.embeddings ?? []).map((embedding) => embedding.values ?? []);
    if (vectors.length !== contents.length || vectors.some((vector) => vector.length !== EMBEDDING_DIMENSIONS)) {
      throw new Error(`Gemini returned ${vectors.length} embeddings for ${contents.length} inputs.`);
    }
    return vectors;
  }

  async generate(request: GenerateRequest): Promise<string> {
    let text = "";
    for await (const piece of this.stream(request)) if ("text" in piece) text += piece.text;
    return text;
  }

  async *stream(request: GenerateRequest): AsyncIterable<StreamPiece> {
    if (this.patient) {
      yield { text: await this.#retry(true, () => collect(this.#attempt(config.evaluationModel, request, config.stallMs))) };
      return;
    }
    const rest = (model: string) => (Date.now() < (this.#restingUntil.get(model) ?? 0) ? 1 : 0);
    const order = config.answerModels.toSorted((a, b) => rest(a) - rest(b));
    const models = request.limitMs ? order.slice(0, 1) : order;
    for (const [index, model] of models.entries()) {
      const next = models[index + 1];
      const silenceMs = request.limitMs ?? (next ? Math.min(config.switchMs, config.stallMs) : config.stallMs);
      let started = false;
      try {
        for await (const text of this.#attempt(model, request, silenceMs)) {
          started = true;
          yield { text };
        }
        return;
      } catch (error) {
        const failure = toAIError(error);
        console.warn(`${model} failed (${failure.kind}):`, (error as Error).message);
        const restMs = REST_MS[failure.kind];
        // Running out of the short limit of a helping step says little about the model.
        if (restMs && !(request.limitMs && failure.kind === "timeout")) this.#restingUntil.set(model, Date.now() + restMs);
        // Half an answer cannot be continued by another model, and a bad key fails everywhere.
        if (started || !next || ["key", "region", "network"].includes(failure.kind)) throw failure;
        yield { delayed: true };
      }
    }
  }

  /** One request to one model. It is given up when nothing arrives for a while. */
  async *#attempt(model: string, request: GenerateRequest, silenceMs: number): AsyncIterable<string> {
    const controller = new AbortController();
    let received = false;
    let finished = false;
    try {
      const events = await inTime(
        this.#api.interactions.create(
          { ...toInteraction(model, request), stream: true },
          // The library would otherwise repeat a failed request four times, and each one counts against the quota.
          { signal: controller.signal, retries: { strategy: "none" } },
        ),
        silenceMs,
      );
      const iterator = events[Symbol.asyncIterator]();
      for (;;) {
        const { done, value: event } = await inTime(iterator.next(), silenceMs);
        if (done) break;
        if (event.event_type === "step.delta" && event.delta.type === "text") {
          received = true;
          yield event.delta.text;
        }
        if (event.event_type === "error") throw new Error(JSON.stringify(event.error ?? { message: "Gemini stopped mid-answer." }));
        if (event.event_type === "interaction.completed") finished = true;
      }
      if (!received) throw new Error("Gemini sent an empty answer.");
      if (!finished) console.warn(`${model} ended its answer without the usual closing event.`);
    } finally {
      controller.abort(); // also stops Gemini when the student leaves
    }
  }

  /** Waits and tries again. Patient calls sit out per-minute limits; others give up after a few seconds. */
  async #retry<T>(patient: boolean, call: () => Promise<T>): Promise<T> {
    const attempts = patient ? 7 : 3;
    for (let attempt = 1; ; attempt++) {
      const started = performance.now();
      try {
        return await call();
      } catch (error) {
        const failure = toAIError(error);
        if (attempt === attempts || !["rate", "busy", "timeout", "network"].includes(failure.kind)) throw failure;
        const delay = failure.retryAfterMs ?? Math.min(2 ** attempt * 1000, 60_000);
        if (!patient && delay > 5000) throw failure;
        await sleep(delay);
        this.waitedMs += performance.now() - started; // the failed try and the wait after it
      }
    }
  }
}

/**
 * Fails when Gemini stays silent too long. Aborting the request is not enough, because the library
 * sometimes loses the abort signal and then waits forever.
 */
async function inTime<T>(reply: Promise<T>, limitMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const silence = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Stalled(`No reply for ${limitMs / 1000} seconds`)), limitMs);
  });
  try {
    return await Promise.race([reply, silence]);
  } finally {
    clearTimeout(timer);
  }
}

async function collect(pieces: AsyncIterable<string>): Promise<string> {
  let text = "";
  for await (const piece of pieces) text += piece;
  return text;
}

type GeminiPart = { text: string } | { inlineData: { data: string; mimeType: string } };

function toParts(item: EmbeddableItem): GeminiPart[] {
  const parts: GeminiPart[] = [{ text: `title: ${item.title || "none"} | text: ${item.text}` }];
  if (item.image) parts.push({ inlineData: { data: item.image.toString("base64"), mimeType: imageType(item.image) } });
  return parts;
}

function toInteraction(model: string, request: GenerateRequest) {
  return {
    model,
    system_instruction: request.system,
    input: request.parts.map((part) =>
      "text" in part
        ? { type: "text" as const, text: part.text }
        : { type: "image" as const, data: part.image.toString("base64"), mime_type: part.mimeType },
    ),
    generation_config: { thinking_level: "low" as const },
    // Do not keep a student's material on Google's servers as conversation history.
    store: false,
    ...(request.schema && {
      response_format: { type: "text" as const, mime_type: "application/json" as const, schema: request.schema },
    }),
  };
}
