import pgvector from "pgvector";
import { ReadableError } from "./ai-errors.ts";
import { ai } from "./ai.ts";
import { chunkElements } from "./chunk.ts";
import { config } from "./config.ts";
import { query } from "./db.ts";
import { countPages, ParserError, parsePages } from "./parser.ts";
import { contentHash, deleteDocumentFiles, imageType, readDocumentFile, saveFile } from "./storage.ts";

let queue: Promise<void> = Promise.resolve();

/** Documents are processed one at a time: parsing is heavy and the AI limits are per minute. */
export function enqueue(documentId: string): Promise<void> {
  queue = queue.then(() => ingest(documentId));
  return queue;
}

/** Picks up documents that were waiting or half done when the backend stopped. */
export async function resumeUnfinished(): Promise<void> {
  const outdated = await query(
    "UPDATE documents SET status = 'queued' WHERE status = 'ready' AND embedding_model <> $1 RETURNING id",
    [ai.embeddingModel],
  );
  if (outdated.length) console.log(`Reading ${outdated.length} documents again, because the way they are read has changed.`);
  const rows = await query<{ id: string }>(
    "SELECT id FROM documents WHERE status IN ('queued', 'processing') ORDER BY created_at",
  );
  for (const row of rows) void enqueue(row.id);
}

/** Documents from before duplicates were recognised have no fingerprint yet. */
export async function addMissingHashes(): Promise<void> {
  for (const { id } of await query<{ id: string }>("SELECT id FROM documents WHERE content_hash IS NULL")) {
    const pdf = await readDocumentFile(id, "source.pdf").catch(() => null);
    if (pdf) await query("UPDATE documents SET content_hash = $2 WHERE id = $1", [id, contentHash(pdf)]);
  }
}

async function ingest(id: string): Promise<void> {
  try {
    const [document] = await query<{ name: string; embedding_model: string; pages_done: number }>(
      "SELECT name, embedding_model, pages_done FROM documents WHERE id = $1",
      [id],
    );
    if (!document) return; // deleted while it was waiting
    const pdf = await readDocumentFile(id, "source.pdf");
    const pageCount = await countPages(pdf);
    // Pages that were finished before a stop or a failure are kept, unless they were read in an older way.
    const resume = document.embedding_model === ai.embeddingModel && document.pages_done < pageCount;
    const done = resume ? document.pages_done : 0;
    await query("DELETE FROM chunks WHERE document_id = $1 AND page > $2", [id, done]);
    await query(
      "UPDATE documents SET status = 'processing', error = NULL, page_count = $2, pages_done = $3, embedding_model = $4 WHERE id = $1",
      [id, pageCount, done, ai.embeddingModel],
    );
    const [last] = await query<{ position: number; section: string }>(
      "SELECT position, section FROM chunks WHERE document_id = $1 ORDER BY position DESC LIMIT 1",
      [id],
    );

    const title = document.name.replace(/\.pdf$/i, "");
    let section = last?.section ?? "";
    let position = last ? last.position + 1 : 0;
    // The next pages are read while these are indexed, because the two steps wait for different machines.
    let ahead = parseBatch(pdf, done + 1, pageCount);
    while (ahead) {
      const batch = await ahead;
      ahead = parseBatch(pdf, batch.last + 1, pageCount);
      const result = chunkElements(batch.elements, section);
      section = result.section;

      const images = result.chunks.map((chunk) => (chunk.imageBase64 ? Buffer.from(chunk.imageBase64, "base64") : undefined));
      const vectors = await ai.embedItems(
        result.chunks.map((chunk, i) => ({
          title: [title, chunk.section].filter(Boolean).join(" - "),
          text: [chunk.caption, chunk.content].filter(Boolean).join("\n"),
          image: images[i],
        })),
      );

      // Deleting a document while it is processed removes its row; stop instead of writing orphans.
      const [alive] = await query("SELECT 1 FROM documents WHERE id = $1", [id]);
      if (!alive) return;

      await Promise.all(batch.pages.map((page) => saveFile(id, `page-${page.page}.jpg`, Buffer.from(page.image_base64, "base64"))));
      for (const [i, chunk] of result.chunks.entries()) {
        const image = images[i];
        const imageFile = image ? `figure-${position}.${imageType(image) === "image/jpeg" ? "jpg" : "png"}` : null;
        if (imageFile) await saveFile(id, imageFile, image!);
        await query(
          `INSERT INTO chunks (document_id, kind, page, position, section, caption, content, bbox, image_file, embedding)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [id, chunk.kind, chunk.page, position, chunk.section, chunk.caption, chunk.content, chunk.bbox, imageFile, pgvector.toSql(vectors[i]!)],
        );
        position++;
      }
      await query("UPDATE documents SET pages_done = $2 WHERE id = $1", [id, batch.last]);
    }

    if (position === 0) {
      throw new ParserError("No text or figures were found. If this is a scan, use the Docling parser with OCR switched on.");
    }
    await query("UPDATE documents SET status = 'ready' WHERE id = $1", [id]);
  } catch (error) {
    console.error(`Processing document ${id} failed:`, error);
    const message = error instanceof ReadableError ? error.message : "Something went wrong while reading this PDF. The backend log has the details.";
    const rows = await query("UPDATE documents SET status = 'failed', error = $2 WHERE id = $1 RETURNING id", [id, message]).catch(() => null);
    if (rows?.length === 0) await deleteDocumentFiles(id); // deleted meanwhile, so nothing should stay behind
  }
}

/** Starts reading the next few pages, or returns undefined after the last page. */
function parseBatch(pdf: Buffer, first: number, pageCount: number) {
  if (first > pageCount) return undefined;
  const last = Math.min(first + config.parseBatch - 1, pageCount);
  const batch = parsePages(pdf, first, last).then((parsed) => ({ ...parsed, last }));
  batch.catch(() => {}); // the failure is reported where the batch is awaited
  return batch;
}
