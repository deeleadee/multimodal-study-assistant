import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

try {
  process.loadEnvFile(path.join(root, ".env"));
} catch {
  // No .env file: the settings come from the environment, as they do in Docker.
}

const env = (name: string, fallback: string) => process.env[name]?.trim() || fallback;

function number(name: string, fallback: number): number {
  const value = Number(env(name, String(fallback)));
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number`);
  return value;
}

const provider = env("AI_PROVIDER", "gemini");
if (provider !== "gemini" && provider !== "fake") throw new Error("AI_PROVIDER must be gemini or fake");

export const config = {
  root,
  port: number("PORT", 4000),
  host: env("HOST", "127.0.0.1"),
  databaseUrl: env("DATABASE_URL", "postgres://study:study@localhost:5432/study"),
  parserUrl: env("PARSER_URL", "http://localhost:8000"),
  frontendOrigin: env("FRONTEND_ORIGIN", "http://localhost:3000"),
  dataDir: path.resolve(root, env("DATA_DIR", "data")),
  provider: provider as "gemini" | "fake",
  geminiApiKey: env("GEMINI_API_KEY", ""),
  /** Tried in this order. The next one takes over when a model is overloaded or out of quota. */
  answerModels: env("GEMINI_ANSWER_MODELS", "gemini-3.5-flash-lite,gemini-helium").split(",").map((name) => name.trim()).filter(Boolean),
  /** One model for a whole evaluation, so that every answer is comparable. */
  evaluationModel: env("GEMINI_EVALUATION_MODEL", "gemini-3.5-flash-lite"),
  /** How long Gemini may stay silent before the app gives up on that model. */
  stallMs: number("GEMINI_STALL_SECONDS", 30) * 1000,
  /** The same, while there is still another model to turn to. */
  switchMs: number("GEMINI_SWITCH_SECONDS", 15) * 1000,
  embeddingModel: env("GEMINI_EMBEDDING_MODEL", "gemini-embedding-2"),
  /** Sources given to the model for each answer. */
  answerSources: number("ANSWER_SOURCES", 12),
  /** At least this many of them are figures, when there are any. Otherwise wordy pages crowd them out. */
  minFigures: number("MIN_FIGURES", 4),
  /** Added to a figure's similarity before ranking. See "Tuning" in docs/evaluation.md. */
  figureBoost: number("FIGURE_BOOST", 0),
  maxUploadMb: number("MAX_UPLOAD_MB", 50),
  /** Pages sent to the parser at a time. */
  parseBatch: number("PARSE_BATCH_PAGES", 5),
};
