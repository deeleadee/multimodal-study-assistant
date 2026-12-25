import { expect, test } from "vitest";
import { chunkElements, MAX_CHARS, splitTable, splitText, type ParsedElement } from "../src/chunk.ts";

const element = (type: ParsedElement["type"], page: number, text = "", extra: Partial<ParsedElement> = {}): ParsedElement => ({
  type, page, text, caption: "", bbox: [0.1, 0.1, 0.9, 0.2], image_base64: null, ...extra,
});

test("text is joined within a page and section, and never across them", () => {
  const { chunks, section } = chunkElements([
    element("heading", 1, "One"), element("text", 1, "a"), element("text", 1, "b"),
    element("text", 2, "c"), element("heading", 2, "Two"), element("text", 2, "d"),
  ]);
  expect(chunks.map((c) => [c.page, c.section, c.content])).toEqual([[1, "One", "a\nb"], [2, "One", "c"], [2, "Two", "d"]]);
  expect(section).toBe("Two");
});

test("a new batch of pages carries on in the open section", () => {
  expect(chunkElements([element("text", 6, "x")], "Two").chunks[0]!.section).toBe("Two");
});

test("figures keep their caption and image; figures without an image are dropped", () => {
  const { chunks } = chunkElements([
    element("figure", 3, "", { caption: "Figure 1", image_base64: "AAAA" }), element("figure", 3),
  ]);
  expect(chunks).toMatchObject([{ kind: "figure", page: 3, caption: "Figure 1", imageBase64: "AAAA" }]);
});

test("joined text grows the box to cover every part", () => {
  const { chunks } = chunkElements([element("text", 1, "a"), element("text", 1, "b", { bbox: [0.2, 0.5, 0.95, 0.6] })]);
  expect(chunks[0]!.bbox).toEqual([0.1, 0.1, 0.95, 0.6]);
});

test("long text is split without losing words", () => {
  const text = `${"Short sentence here. ".repeat(100)}${"unbroken ".repeat(300)}`.trim();
  const parts = splitText(text, MAX_CHARS);
  expect(parts.every((part) => part.length <= MAX_CHARS)).toBe(true);
  expect(parts.join(" ")).toBe(text);
});

test("a long table repeats its header in every piece", () => {
  const rows = Array.from({ length: 50 }, (_, i) => `| row ${i} | value |`);
  const pieces = splitTable(["| A | B |", "| --- | --- |", ...rows].join("\n"), 300);
  expect(pieces.length).toBeGreaterThan(1);
  expect(pieces.every((piece) => piece.startsWith("| A | B |\n| --- | --- |\n"))).toBe(true);
  expect(pieces.flatMap((piece) => piece.split("\n").slice(2))).toEqual(rows);
});
