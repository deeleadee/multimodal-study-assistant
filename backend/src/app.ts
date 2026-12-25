import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { ReadableError } from "./ai-errors.ts";
import { ai } from "./ai.ts";
import { answerQuestion, type Outcome } from "./answer.ts";
import { config } from "./config.ts";
import { query } from "./db.ts";
import { enqueue } from "./ingest.ts";
import { search, type Source } from "./search.ts";
import { contentHash, deleteDocumentFiles, documentPath, saveFile } from "./storage.ts";

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const uuid = z.uuid();
const documentIds = z.array(uuid).optional();
const question = z.string().trim().min(1, "Type a question first.").max(2000);
const searchBody = z.object({ query: question, documentIds, kind: z.enum(["text", "table", "figure"]).optional() });
const chatBody = z.object({ question, documentIds, conversationId: uuid.optional() });

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 } });

const DOCUMENT_COLUMNS = `id, name, status, error, page_count AS "pageCount", pages_done AS "pagesDone", created_at AS "createdAt",
  (SELECT count(*)::int FROM chunks WHERE document_id = documents.id AND kind = 'figure') AS "figureCount",
  embedding_model <> $1 AS "needsReprocessing"`;

export const app = express();
app.use(cors({ origin: config.frontendOrigin }));
app.use(express.json());

app.get("/api/status", (_req, res) => {
  res.json({ provider: config.provider, problem: ai.problem, maxUploadMb: config.maxUploadMb });
});

app.get("/api/documents", async (_req, res) => {
  res.json(await query(`SELECT ${DOCUMENT_COLUMNS} FROM documents ORDER BY created_at DESC`, [ai.embeddingModel]));
});

app.post("/api/documents", requireAI, upload.single("file"), async (req, res) => {
  const file = req.file;
  if (!file) throw new HttpError(400, "Choose a PDF to upload.");
  if (!file.buffer.subarray(0, 1024).includes("%PDF-")) throw new HttpError(400, "Only PDF files can be uploaded.");
  // Browsers send the file name as UTF-8 bytes, and multer reads them as Latin-1.
  const name = Buffer.from(file.originalname, "latin1").toString("utf8");
  const hash = contentHash(file.buffer);
  const [known] = await query<{ id: string }>("SELECT id FROM documents WHERE content_hash = $1 LIMIT 1", [hash]);
  if (known) return void res.json({ id: known.id, duplicate: true });
  const id = crypto.randomUUID();
  await saveFile(id, "source.pdf", file.buffer);
  await query("INSERT INTO documents (id, name, embedding_model, content_hash) VALUES ($1, $2, $3, $4)", [id, name, ai.embeddingModel, hash]);
  void enqueue(id);
  res.status(202).json({ id });
});

app.post("/api/documents/:id/reprocess", requireAI, async (req, res) => {
  const [row] = await query(
    "UPDATE documents SET status = 'queued', error = NULL WHERE id = $1 AND status IN ('ready', 'failed') RETURNING id",
    [id(req)],
  );
  if (!row) throw new HttpError(409, "This document is already being processed.");
  void enqueue(id(req));
  res.status(202).end();
});

app.delete("/api/documents/:id", async (req, res) => {
  await query("DELETE FROM documents WHERE id = $1", [id(req)]);
  await deleteDocumentFiles(id(req));
  res.status(204).end();
});

app.get("/api/documents/:id/pages/:page", (req, res, next) => {
  const page = z.coerce.number().int().min(1).parse(req.params.page);
  sendImage(res, next, documentPath(id(req), `page-${page}.jpg`));
});

app.get("/api/chunks/:id/image", async (req, res, next) => {
  const [row] = await query<{ document_id: string; image_file: string }>(
    "SELECT document_id, image_file FROM chunks WHERE id = $1 AND image_file IS NOT NULL",
    [id(req)],
  );
  if (!row) throw new HttpError(404, "This figure is no longer in your library.");
  sendImage(res, next, documentPath(row.document_id, row.image_file));
});

app.post("/api/search", requireAI, async (req, res) => {
  const body = searchBody.parse(req.body);
  res.json(await search(body.query, { documentIds: body.documentIds, kind: body.kind, limit: 12 }));
});

app.get("/api/conversations", async (_req, res) => {
  res.json(await query("SELECT id, title FROM conversations ORDER BY created_at DESC LIMIT 100"));
});

app.get("/api/conversations/:id", async (req, res) => {
  res.json(
    await query("SELECT question, answer, outcome, sources FROM messages WHERE conversation_id = $1 ORDER BY id", [id(req)]),
  );
});

app.delete("/api/conversations/:id", async (req, res) => {
  await query("DELETE FROM conversations WHERE id = $1", [id(req)]);
  res.status(204).end();
});

/** Streams one JSON object per line: sources, then text as it is written, then done or error. */
app.post("/api/chat", requireAI, async (req, res) => {
  const body = chatBody.parse(req.body);
  const history = body.conversationId
    ? await query<{ question: string; answer: string }>(
        "SELECT question, answer FROM messages WHERE conversation_id = $1 ORDER BY id",
        [body.conversationId],
      )
    : [];

  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  const send = (event: object) => res.write(`${JSON.stringify(event)}\n`);
  try {
    let sources: Source[] = [];
    let result: { outcome: Outcome; answer: string } | undefined;
    for await (const event of answerQuestion(body.question, { documentIds: body.documentIds }, history)) {
      if (res.destroyed) return; // the student pressed stop or left
      if (event.type === "sources") sources = event.sources;
      if (event.type === "done") result = event;
      else send(event);
    }
    const conversationId = await saveTurn(body.conversationId, body.question, result!, sources);
    send({ type: "done", ...result, conversationId });
  } catch (error) {
    console.error("Answering failed:", error);
    send({ type: "error", message: explain(error) });
  }
  res.end();
});

async function saveTurn(
  conversationId: string | undefined,
  text: string,
  result: { outcome: Outcome; answer: string },
  sources: Source[],
): Promise<string> {
  let target = conversationId;
  if (!target) {
    const [row] = await query<{ id: string }>("INSERT INTO conversations (title) VALUES ($1) RETURNING id", [text.slice(0, 80)]);
    target = row!.id;
  }
  await query("INSERT INTO messages (conversation_id, question, answer, outcome, sources) VALUES ($1, $2, $3, $4, $5)", [
    target,
    text,
    result.answer,
    result.outcome,
    JSON.stringify(sources),
  ]);
  return target;
}

function id(req: Request): string {
  const parsed = uuid.safeParse(req.params.id);
  if (!parsed.success) throw new HttpError(404, "Not found.");
  return parsed.data;
}

function requireAI(_req: Request, _res: Response, next: NextFunction) {
  if (ai.problem) throw new HttpError(503, ai.problem);
  next();
}

function sendImage(res: Response, next: NextFunction, file: string) {
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.sendFile(file, { dotfiles: "allow" }, (error) => {
    if (error && !res.headersSent) next(new HttpError(404, "This page is no longer in your library."));
  });
}

function explain(error: unknown): string {
  return error instanceof ReadableError ? error.message : "Something went wrong in the app. The backend log has the details.";
}

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof z.ZodError) return void res.status(400).json({ error: error.issues[0]?.message ?? "Invalid request." });
  if (error instanceof HttpError) return void res.status(error.status).json({ error: error.message });
  if (error instanceof multer.MulterError) {
    const message = error.code === "LIMIT_FILE_SIZE" ? `This file is larger than ${config.maxUploadMb} MB.` : error.message;
    return void res.status(400).json({ error: message });
  }
  console.error(error);
  res.status(500).json({ error: explain(error) });
});
