import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { AIError } from "./ai-errors.ts";
import { ai } from "./ai.ts";
import { answerQuestion, sourceParts, type Outcome } from "./answer.ts";
import { config } from "./config.ts";
import { migrate, pool, query } from "./db.ts";
import { enqueue } from "./ingest.ts";
import { report, toCsv, type Result } from "./metrics.ts";
import { JUDGE_SCHEMA, JUDGE_SYSTEM } from "./prompts.ts";
import type { Mode, Source } from "./search.ts";
import { saveFile } from "./storage.ts";

const HIT_AT = 5;

const questionSchema = z
  .object({
    id: z.string(),
    kind: z.enum(["text", "table", "figure", "unanswerable"]),
    question: z.string().min(1),
    expectedAnswer: z.string().nullable(),
    document: z.string().nullable(),
    pages: z.array(z.number().int().min(1)),
  })
  .refine((q) => q.kind === "unanswerable" || (q.expectedAnswer && q.document && q.pages.length > 0), {
    message: "needs an expectedAnswer, a document and at least one page",
  });
type Question = z.infer<typeof questionSchema>;

const { values: args } = parseArgs({
  options: {
    questions: { type: "string", default: path.join(config.root, "evaluation/questions.sample.json") },
    pdfs: { type: "string", default: path.join(config.root, "evaluation/sample") },
    out: { type: "string", default: path.join(config.root, "evaluation/results/sample") },
    fresh: { type: "boolean", default: false },
    /** Look at the questions and documents, count the requests, and stop before using any quota. */
    check: { type: "boolean", default: false },
  },
});

async function main() {
  if (ai.problem) throw new Error(ai.problem);
  ai.patient = true;
  if (HIT_AT > config.answerSources) throw new Error(`ANSWER_SOURCES must be at least ${HIT_AT} to measure the top ${HIT_AT}.`);
  await migrate();
  const questions = z.array(questionSchema).parse(JSON.parse(await readFile(args.questions, "utf8")));
  if (new Set(questions.map((q) => q.id)).size !== questions.length) throw new Error("Question ids must be unique.");
  const documents = await prepareDocuments([...new Set(questions.flatMap((q) => q.document ?? []))]);

  const settings = {
    provider: config.provider,
    answerModel: config.evaluationModel,
    embeddingModel: ai.embeddingModel,
    answerSources: config.answerSources,
    minFigures: config.minFigures,
    figureBoost: config.figureBoost,
  };
  const file = path.join(args.out, "results.json");
  const earlier = args.fresh ? [] : await loadEarlier(file, settings);
  const results = earlier.filter((result) => questions.some((question) => sameQuestion(question, result)));
  const done = new Set(results.map((result) => `${result.id}/${result.mode}`));
  const left = questions.length * 2 - results.length;
  console.log(
    `${results.length} of ${questions.length * 2} answers are done. The remaining ${left} need up to ${left * 2} requests to ` +
      `${config.evaluationModel} (${left} answers, up to ${left} gradings) and ${left} to ${config.embeddingModel}.`,
  );
  if (args.check) return;
  await mkdir(args.out, { recursive: true });

  for (const [index, question] of questions.entries()) {
    // Take turns at going first, so that neither mode always meets a cold connection.
    const modes: Mode[] = index % 2 ? ["multimodal", "text"] : ["text", "multimodal"];
    for (const mode of modes) {
      if (done.has(`${question.id}/${mode}`)) continue;
      const result = await evaluate(question, mode, documents);
      results.push(result);
      // Saved after every answer, so a run that hits a daily quota can carry on tomorrow.
      await writeFile(file, JSON.stringify({ settings, results }, null, 2));
      console.log(`${question.id} ${mode.padEnd(10)} hit=${result.hit} correct=${result.correct} ${result.seconds.toFixed(1)}s`);
    }
  }

  const markdown = report(results, settings);
  await writeFile(path.join(args.out, "report.md"), markdown);
  await writeFile(path.join(args.out, "results.csv"), toCsv(results));
  console.log(`\n${markdown}\nSaved to ${args.out}`);
}

/** An answer is kept only while its question is unchanged, so editing a question means it is asked again. */
function sameQuestion(question: Question, result: Result): boolean {
  const key = (q: Pick<Question, "id" | "kind" | "question" | "expectedAnswer" | "document" | "pages">) =>
    JSON.stringify([q.id, q.kind, q.question, q.expectedAnswer, q.document, q.pages]);
  return key(question) === key(result);
}

async function loadEarlier(file: string, settings: object): Promise<Result[]> {
  const text = await readFile(file, "utf8").catch(() => null);
  if (!text) return [];
  const earlier = JSON.parse(text) as { settings: object; results: Result[] };
  if (JSON.stringify(earlier.settings) !== JSON.stringify(settings)) {
    throw new Error(`${file} was made with other settings. Use --fresh to replace it, or --out to keep both.`);
  }
  return earlier.results;
}

/** File names pick up small changes on the way through a browser, such as "_" for ":". */
const plainName = (name: string) => name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Finds each PDF in the library, or adds it from the --pdfs folder. Gives the document id for each name. */
async function prepareDocuments(names: string[]): Promise<Map<string, string>> {
  const library = await query<{ id: string; name: string; status: string }>(
    "SELECT id, name, status FROM documents WHERE embedding_model = $1 ORDER BY created_at DESC",
    [ai.embeddingModel],
  );
  const folder = await readdir(args.pdfs);
  const found = new Map<string, string>();
  const problems: string[] = [];
  const toAdd: string[] = [];
  for (const name of names) {
    const matches = library.filter((document) => plainName(document.name) === plainName(name));
    const ready = matches.find((document) => document.status === "ready");
    if (ready) found.set(name, ready.id);
    else if (matches[0]) problems.push(`${name} is in the library, but its status is "${matches[0].status}".`);
    else if (folder.includes(name)) toAdd.push(name);
    else problems.push(`${name} is not in the library. Add it in the app first.`);
  }
  if (problems.length) throw new Error(problems.join("\n"));
  if (args.check) {
    if (toAdd.length) console.log(`A real run would first add: ${toAdd.join(", ")}`);
    return found;
  }
  for (const name of toAdd) {
    console.log(`Adding ${name} to the library...`);
    const id = crypto.randomUUID();
    await saveFile(id, "source.pdf", await readFile(path.join(args.pdfs, name)));
    await query("INSERT INTO documents (id, name, embedding_model, status) VALUES ($1, $2, $3, 'processing')", [id, name, ai.embeddingModel]);
    await enqueue(id);
    const [row] = await query<{ error: string | null }>("SELECT error FROM documents WHERE id = $1", [id]);
    if (row?.error) throw new Error(`${name} could not be processed: ${row.error}`);
    found.set(name, id);
  }
  return found;
}

async function evaluate(question: Question, mode: Mode, documents: Map<string, string>): Promise<Result> {
  const waitedBefore = ai.waitedMs;
  const started = performance.now();
  let sources: Source[] = [];
  let final: { outcome: Outcome; answer: string; cited: number[] } = { outcome: "not_found", answer: "", cited: [] };
  for await (const event of answerQuestion(question.question, { mode, documentIds: [...documents.values()] })) {
    if (event.type === "sources") sources = event.sources;
    if (event.type === "done") final = event;
  }
  const seconds = (performance.now() - started - (ai.waitedMs - waitedBefore)) / 1000;

  const verdict = await judge(question, final.answer, final.cited.map((number) => ({ number, source: sources[number - 1]! })));
  const unanswerable = question.kind === "unanswerable";
  const top = sources.slice(0, HIT_AT);
  return {
    id: question.id,
    kind: question.kind,
    mode,
    question: question.question,
    expectedAnswer: question.expectedAnswer,
    document: question.document,
    pages: question.pages,
    answer: final.answer,
    outcome: final.outcome,
    topPages: top.map((source) => `${source.documentName} p.${source.page} (${source.kind})`),
    hit: unanswerable
      ? null
      : top.some((source) => source.documentId === documents.get(question.document!) && [source.page, ...source.otherPages].some((page) => question.pages.includes(page))),
    correct: unanswerable ? final.outcome === "not_found" : verdict.correct,
    citations: final.cited.length,
    supportedCitations: verdict.supported.filter(Boolean).length,
    seconds,
    judgeReason: verdict.reason,
  };
}

const verdictSchema = z.object({ correct: z.boolean(), supported: z.array(z.boolean()), reason: z.string() });

async function judge(question: Question, answer: string, cited: { number: number; source: Source }[]) {
  if (!answer) return { correct: false, supported: [], reason: "The assistant said the material does not hold the answer." };
  const sources = (await Promise.all(cited.map(({ number, source }) => sourceParts(source, number)))).flat();
  const reply = await ai.generate({
    system: JUDGE_SYSTEM,
    schema: JUDGE_SCHEMA,
    parts: [
      { text: `<question>${question.question}</question>\n<expected>${question.expectedAnswer ?? "The material does not contain the answer."}</expected>\n<answer>${answer}</answer>\n<sources>` },
      ...sources,
      { text: "</sources>" },
    ],
  });
  const verdict = verdictSchema.parse(JSON.parse(reply));
  return { ...verdict, supported: cited.map((_, i) => verdict.supported[i] ?? false) };
}

try {
  await main();
} catch (error) {
  console.error((error as Error).message);
  if (error instanceof AIError) console.error("Every finished answer is saved. Run the same command again later to carry on.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
