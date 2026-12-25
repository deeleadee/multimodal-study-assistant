import pgvector from "pgvector";
import { ai } from "./ai.ts";
import { config } from "./config.ts";
import { query } from "./db.ts";

/** "text" leaves figures out completely. It is the baseline that the evaluation compares against. */
export type Mode = "multimodal" | "text";

export interface Source {
  id: string;
  documentId: string;
  documentName: string;
  kind: "text" | "table" | "figure";
  page: number;
  section: string;
  caption: string;
  content: string;
  score: number;
  /** Other pages of the same document with the same content, such as slides that build up step by step. */
  otherPages: number[];
}

export interface SearchOptions {
  mode?: Mode;
  /** Only search these documents. Leave out to search everything. */
  documentIds?: string[];
  kind?: Source["kind"];
  limit?: number;
}

/** Slides that build up repeat one text many times, so look well past the number of results wanted. */
const CANDIDATES = 500;
/** Two figures this alike are the same picture for a reader. */
const SAME_FIGURE = 0.99;
/** A figure this far below the best match is about something else, so no place is kept for it. */
const FIGURE_MARGIN = 0.1;

/**
 * Exact nearest-neighbour search. A student's library holds thousands of rows, not millions,
 * so scanning them takes milliseconds and never misses a match the way an approximate index can.
 */
export async function search(question: string, options: SearchOptions = {}): Promise<Source[]> {
  return (await rank(question, options)).slice(0, options.limit ?? config.answerSources);
}

/**
 * The sources for an answer: the best matches, with a few places kept for figures. Both modes get the
 * same number of sources, so the comparison between them is fair. They come best match first,
 * and figures that needed a kept place come last.
 */
export async function findSources(question: string, options: SearchOptions = {}): Promise<Source[]> {
  const ranked = await rank(question, options);
  const total = options.limit ?? config.answerSources;
  const related = (source: Source) => source.kind === "figure" && source.score >= ranked[0]!.score - FIGURE_MARGIN;
  const best = ranked.slice(0, total);
  const missing = config.minFigures - best.filter((source) => source.kind === "figure").length;
  const extra = missing > 0 ? ranked.slice(total).filter(related).slice(0, missing) : [];
  let surplus = best.length + extra.length - total;
  const kept = best.toReversed().filter((source) => source.kind === "figure" || surplus-- <= 0).toReversed();
  return [...kept, ...extra];
}

type Candidate = Omit<Source, "otherPages"> & { embedding: string | null };

async function rank(question: string, options: SearchOptions): Promise<Source[]> {
  const vector = await ai.embedQuery(question);
  const rows = await query<Candidate>(
    `SELECT c.id, c.document_id AS "documentId", d.name AS "documentName", c.kind, c.page, c.section, c.caption, c.content,
            CASE WHEN c.kind = 'figure' THEN c.embedding END AS embedding,
            1 - (c.embedding <=> $1::vector) + CASE WHEN c.kind = 'figure' THEN $2::float8 ELSE 0 END AS score
       FROM chunks c JOIN documents d ON d.id = c.document_id
      WHERE d.status = 'ready' AND d.embedding_model = $3
        AND ($4::uuid[] IS NULL OR c.document_id = ANY ($4))
        AND ($5::text IS NULL OR c.kind = $5)
        AND ($6::boolean OR c.kind <> 'figure')
      ORDER BY score DESC, c.document_id, c.position
      LIMIT $7`,
    [
      pgvector.toSql(vector),
      config.figureBoost,
      ai.embeddingModel,
      options.documentIds ?? null,
      options.kind ?? null,
      (options.mode ?? "multimodal") === "multimodal",
      CANDIDATES,
    ],
  );
  return mergeRepeats(rows);
}

/**
 * Joins repeats into one source that notes the other pages. A text that holds everything another one
 * says takes its place, as the last of a run of slides that build up step by step does.
 */
function mergeRepeats(rows: Candidate[]): Source[] {
  const kept: { source: Source; words: Set<string>; vector: number[] }[] = [];
  for (const { embedding, ...row } of rows) {
    const words = wordsOf(`${row.caption} ${row.content}`);
    const vector = embedding ? (pgvector.fromSql(embedding) as number[]) : [];
    const twin = kept.find(({ source, ...other }) => {
      if (source.documentId !== row.documentId || source.kind !== row.kind) return false;
      return row.kind === "figure" ? dot(other.vector, vector) >= SAME_FIGURE : extend(words, other.words) || extend(other.words, words);
    });
    if (!twin) {
      kept.push({ source: { ...row, otherPages: [] }, words, vector });
      continue;
    }
    const { score, page, otherPages } = twin.source;
    const fuller = row.kind !== "figure" && words.size > twin.words.size;
    if (fuller) Object.assign(twin, { source: { ...row, score, otherPages }, words });
    twin.source.otherPages = [...new Set([...otherPages, page, row.page])].filter((other) => other !== twin.source.page);
  }
  for (const { source } of kept) source.otherPages.sort((a, b) => a - b);
  return kept.map(({ source }) => source);
}

/** Whole words and numbers, so that 0.1 and 0.12 stay different. */
const wordsOf = (text: string) => new Set(text.toLowerCase().split(/[\s|]+/).map((word) => word.replace(/^[^\p{L}\p{N}-]+|[^\p{L}\p{N}]+$/gu, "")).filter(Boolean));

/** True when the longer text says all that the shorter one does, and the shorter one is a good part of it. */
const extend = (longer: Set<string>, shorter: Set<string>) =>
  shorter.size > 0 && shorter.size <= longer.size && shorter.size * 2 >= longer.size && [...shorter].every((word) => longer.has(word));

/** Cosine similarity, because every stored vector has length one. */
const dot = (a: number[], b: number[]) => a.reduce((sum, value, i) => sum + value * b[i]!, 0);
