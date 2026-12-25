export interface ParsedElement {
  type: "heading" | "text" | "table" | "figure";
  page: number;
  bbox: [number, number, number, number] | null;
  text: string;
  caption: string;
  image_base64: string | null;
}

export interface Chunk {
  kind: "text" | "table" | "figure";
  page: number;
  section: string;
  caption: string;
  content: string;
  bbox: ParsedElement["bbox"];
  imageBase64: string | null;
}

export const MAX_CHARS = 1200;

/**
 * Turns parsed elements into searchable pieces. A piece never crosses a page, because the
 * page is what a citation points at. Returns the open section too, so that the next batch
 * of pages carries on under the right heading.
 */
export function chunkElements(elements: ParsedElement[], openSection = ""): { chunks: Chunk[]; section: string } {
  const chunks: Chunk[] = [];
  let section = openSection;
  let pending: { page: number; parts: string[]; bbox: ParsedElement["bbox"] } | null = null;

  const flush = () => {
    if (!pending) return;
    chunks.push({
      kind: "text",
      page: pending.page,
      section,
      caption: "",
      content: pending.parts.join("\n"),
      bbox: pending.bbox,
      imageBase64: null,
    });
    pending = null;
  };

  for (const element of elements) {
    if (element.type === "heading") {
      flush();
      section = element.text;
    } else if (element.type === "text") {
      for (const part of splitText(element.text, MAX_CHARS)) {
        const size: number = pending ? pending.parts.join("\n").length : 0;
        if (pending && (pending.page !== element.page || size + part.length > MAX_CHARS)) flush();
        if (pending) {
          pending.parts.push(part);
          pending.bbox = union(pending.bbox, element.bbox);
        } else {
          pending = { page: element.page, parts: [part], bbox: element.bbox };
        }
      }
    } else if (element.type === "table") {
      flush();
      for (const content of splitTable(element.text, MAX_CHARS * 2)) {
        chunks.push({ ...common(element, section), kind: "table", content, imageBase64: null });
      }
    } else if (element.image_base64) {
      // The text around a figure stays in one piece: on slides it is often a few words on either side.
      chunks.push({ ...common(element, section), kind: "figure", content: element.text, imageBase64: element.image_base64 });
    }
  }
  flush();
  return { chunks, section };
}

const common = (element: ParsedElement, section: string) => ({
  page: element.page,
  section,
  caption: element.caption,
  bbox: element.bbox,
});

function union(a: ParsedElement["bbox"], b: ParsedElement["bbox"]): ParsedElement["bbox"] {
  if (!a || !b) return a ?? b;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

/** Splits at sentence ends where it can, and inside a sentence only when that alone is too long. */
export function splitText(text: string, limit: number): string[] {
  if (text.length <= limit) return text.trim() ? [text.trim()] : [];
  const parts: string[] = [];
  let current = "";
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    if (current && current.length + sentence.length + 1 > limit) {
      parts.push(current);
      current = "";
    }
    current = current ? `${current} ${sentence}` : sentence;
    while (current.length > limit) {
      const space = current.lastIndexOf(" ", limit);
      const cut = space > 0 ? space : limit;
      parts.push(current.slice(0, cut).trim());
      current = current.slice(cut).trim();
    }
  }
  if (current) parts.push(current);
  return parts;
}

/** Splits a long Markdown table by rows, repeating the header so every piece can be read alone. */
export function splitTable(markdown: string, limit: number): string[] {
  if (markdown.length <= limit) return [markdown];
  const [header = "", rule = "", ...rows] = markdown.split("\n");
  const head = `${header}\n${rule}`;
  const pieces: string[] = [];
  let current = head;
  for (const row of rows) {
    if (current !== head && current.length + row.length + 1 > limit) {
      pieces.push(current);
      current = head;
    }
    current += `\n${row}`;
  }
  pieces.push(current);
  return pieces;
}
