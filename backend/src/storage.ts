import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { config } from "./config.ts";

/** Each document has one folder: source.pdf, page-N.jpg and figure-N.png. */
export const documentPath = (documentId: string, ...file: string[]) => path.join(config.dataDir, documentId, ...file);

export async function saveFile(documentId: string, name: string, data: Buffer): Promise<void> {
  await mkdir(documentPath(documentId), { recursive: true });
  await writeFile(documentPath(documentId, name), data);
}

export const contentHash = (file: Buffer) => createHash("sha256").update(file).digest("hex");

/** Figures are JPEG or PNG, whichever came out smaller. */
export const imageType = (image: Buffer) => (image[0] === 0xff && image[1] === 0xd8 ? "image/jpeg" : "image/png");

export const readDocumentFile = (documentId: string, name: string) => readFile(documentPath(documentId, name));

export const deleteDocumentFiles = (documentId: string) => rm(documentPath(documentId), { recursive: true, force: true });
