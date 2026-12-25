import type { Outcome } from "./answer.ts";
import type { Mode } from "./search.ts";

export type QuestionKind = "text" | "table" | "figure" | "unanswerable";

export interface Result {
  id: string;
  kind: QuestionKind;
  mode: Mode;
  question: string;
  expectedAnswer: string | null;
  document: string | null;
  pages: number[];
  answer: string;
  outcome: Outcome;
  /** Pages of the five best sources, best first. */
  topPages: string[];
  /** Is a correct page among them? Null for unanswerable questions, which have no correct page. */
  hit: boolean | null;
  correct: boolean;
  citations: number;
  supportedCitations: number;
  seconds: number;
  judgeReason: string;
}

export interface Summary {
  questions: number;
  hitRate: number | null;
  correctness: number;
  citationAccuracy: number | null;
  medianSeconds: number;
}

export function summarise(results: Result[]): Summary | null {
  if (results.length === 0) return null;
  const withPage = results.filter((result) => result.hit !== null);
  const citations = sum(results.map((result) => result.citations));
  return {
    questions: results.length,
    hitRate: withPage.length ? withPage.filter((result) => result.hit).length / withPage.length : null,
    correctness: results.filter((result) => result.correct).length / results.length,
    citationAccuracy: citations ? sum(results.map((result) => result.supportedCitations)) / citations : null,
    medianSeconds: median(results.map((result) => result.seconds)),
  };
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

const percent = (value: number | null) => (value === null ? "n/a" : `${Math.round(value * 100)}%`);

export function report(results: Result[], settings: Record<string, unknown>): string {
  const of = (mode: Mode, kind?: QuestionKind) =>
    results.filter((result) => result.mode === mode && (!kind || result.kind === kind));
  const row = (label: string, pick: (summary: Summary) => string, kind?: QuestionKind) => {
    const [text, multimodal] = [summarise(of("text", kind)), summarise(of("multimodal", kind))];
    return `| ${label} | ${text ? pick(text) : "n/a"} | ${multimodal ? pick(multimodal) : "n/a"} |`;
  };
  const kinds = (["text", "table", "figure", "unanswerable"] as const).filter((kind) => results.some((r) => r.kind === kind));

  const correctIn = (mode: Mode) => new Set(of(mode).filter((result) => result.correct).map((result) => result.id));
  const [text, multimodal] = [correctIn("text"), correctIn("multimodal")];
  const gained = [...multimodal].filter((id) => !text.has(id));
  const lost = [...text].filter((id) => !multimodal.has(id));

  return `# Text-only and multimodal retrieval compared

${settings.provider === "fake" ? "> **These numbers mean nothing.** They come from the fake AI provider, which only checks that the script runs.\n\n" : ""}| Measure | Text only | Multimodal |
| --- | --- | --- |
${row("Questions", (s) => String(s.questions))}
${row("Retrieval hit rate (top 5)", (s) => percent(s.hitRate))}
${row("Answer correctness", (s) => percent(s.correctness))}
${row("Citation accuracy", (s) => percent(s.citationAccuracy))}
${row("Median response time", (s) => `${s.medianSeconds.toFixed(1)} s`)}

## By type of question

| Type | Text only | Multimodal |
| --- | --- | --- |
${kinds.flatMap((kind) => [...(kind === "unanswerable" ? [] : [row(`${kind}: hit rate`, (s) => percent(s.hitRate), kind)]), row(`${kind}: correct`, (s) => percent(s.correctness), kind)]).join("\n")}

## Questions where the two disagree

- Correct only with multimodal: ${gained.join(", ") || "none"}
- Correct only with text: ${lost.join(", ") || "none"}

## How to read this

- With about 30 questions, one question moves a score by about 3 points. Treat small gaps as noise.
- Unanswerable questions count as correct when the assistant says the material does not hold the answer. They have no hit rate.
- Citation accuracy is the share of all citations that support the claim they are attached to.
- Response time runs from the question to the complete answer. Waiting for rate limits is left out.
- One model, ${settings.answerModel}, wrote and graded every answer in both columns. The app can switch to another model when this one is busy. Check \`results.csv\` by hand before you quote these numbers.

Settings: \`${JSON.stringify(settings)}\`
`;
}

export function toCsv(results: Result[]): string {
  const columns = ["id", "kind", "mode", "question", "expectedAnswer", "document", "pages", "answer", "outcome", "topPages", "hit", "correct", "citations", "supportedCitations", "seconds", "judgeReason"] as const;
  const cell = (value: unknown) => {
    let text = Array.isArray(value) ? value.join("; ") : String(value ?? "");
    if (/^[=+@]/.test(text)) text = `'${text}`; // stop spreadsheets reading an answer as a formula
    return `"${text.replaceAll('"', '""')}"`;
  };
  return [columns.join(","), ...results.map((result) => columns.map((column) => cell(result[column])).join(","))].join("\n") + "\n";
}
