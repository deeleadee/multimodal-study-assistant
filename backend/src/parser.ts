import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { ReadableError } from "./ai-errors.ts";
import type { ParsedElement } from "./chunk.ts";
import { config } from "./config.ts";

const bbox = z.tuple([z.number(), z.number(), z.number(), z.number()]);
const parseResult = z.object({
  pages: z.array(z.object({ page: z.number(), image_base64: z.string() })),
  elements: z.array(
    z.object({
      type: z.enum(["heading", "text", "table", "figure"]),
      page: z.number(),
      bbox: bbox.nullable(),
      text: z.string(),
      caption: z.string(),
      image_base64: z.string().nullable(),
    }),
  ),
});

/** Waits between tries while the parser restarts, which takes about half a minute. */
const RETRY_AFTER_MS = [2_000, 5_000, 10_000, 20_000, 20_000];

export class ParserError extends ReadableError {}

async function post(path: string, pdf: Buffer, attempt = 0): Promise<unknown> {
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(pdf)], { type: "application/pdf" }), "document.pdf");
  let response: Response;
  try {
    response = await fetch(config.parserUrl + path, { method: "POST", body: form });
  } catch (error) {
    const wait = RETRY_AFTER_MS[attempt];
    if (wait) {
      console.warn(`The parser did not answer, so it is asked again in ${wait / 1000} seconds.`);
      await sleep(wait);
      return post(path, pdf, attempt + 1);
    }
    throw new ParserError("The PDF parsing service did not answer. Check that it is running.", { cause: error });
  }
  const body = (await response.json().catch(() => ({}))) as { detail?: unknown };
  if (!response.ok) {
    throw new ParserError(typeof body.detail === "string" ? body.detail : `The parser failed (${response.status}).`);
  }
  return body;
}

export async function countPages(pdf: Buffer): Promise<number> {
  return z.object({ page_count: z.number().int() }).parse(await post("/info", pdf)).page_count;
}

export async function parsePages(
  pdf: Buffer,
  first: number,
  last: number,
): Promise<{ pages: { page: number; image_base64: string }[]; elements: ParsedElement[] }> {
  return parseResult.parse(await post(`/parse?first=${first}&last=${last}`, pdf));
}
