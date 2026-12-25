export const EMBEDDING_DIMENSIONS = 1536;

/** Raise this when parsing or chunking changes. Documents read by an older version are then read again. */
export const INDEX_VERSION = 2;

export type Part = { text: string } | { image: Buffer; mimeType: "image/png" | "image/jpeg" };

export interface EmbeddableItem {
  title: string;
  text: string;
  image?: Buffer;
}

export interface GenerateRequest {
  system: string;
  parts: Part[];
  /** Makes the model return JSON in this shape. */
  schema?: Record<string, unknown>;
  /** For a small helping step: ask one model only, and give up after this long. */
  limitMs?: number;
}

/** A piece of the answer, or a sign that it is taking longer because another model has taken over. */
export type StreamPiece = { text: string } | { delayed: true };

export interface AI {
  /** Stored with each document, so that vectors made in different ways are never compared. */
  readonly embeddingModel: string;
  /** Why the provider cannot be used, or null when it can. */
  readonly problem: string | null;
  /** Milliseconds spent waiting out rate limits so far. The evaluation leaves these out of response time. */
  readonly waitedMs: number;
  /**
   * Off for a student at the screen: fail within seconds or move to another model.
   * On for the evaluation: stay with one model and wait limits out.
   */
  patient: boolean;
  embedQuery(text: string): Promise<number[]>;
  embedItems(items: EmbeddableItem[]): Promise<number[][]>;
  generate(request: GenerateRequest): Promise<string>;
  stream(request: GenerateRequest): AsyncIterable<StreamPiece>;
}
