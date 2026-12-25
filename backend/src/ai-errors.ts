export type FailureKind = "daily" | "rate" | "busy" | "timeout" | "key" | "region" | "model" | "network" | "other";

/** A failure whose message is written for the student. */
export class ReadableError extends Error {}

/** A Gemini failure with a message that can be shown to the student as it is. */
export class AIError extends ReadableError {
  constructor(
    readonly kind: FailureKind,
    message: string,
    readonly retryAfterMs?: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** Raised by us when Gemini goes quiet, because the API itself can hold a request open for minutes. */
export class Stalled extends Error {}

const MESSAGES: Record<Exclude<FailureKind, "other">, string> = {
  daily: "Your free Gemini quota for today is used up. It resets at midnight Pacific time.",
  rate: "Gemini's per-minute limit was reached. Wait a minute, then ask again.",
  busy: "Gemini is overloaded right now. This is on Google's side, so try again in a few minutes.",
  timeout: "Gemini did not answer in time. Try again in a moment.",
  key: "Gemini refused the API key. Check GEMINI_API_KEY in the .env file, then restart the app.",
  region: "Google does not offer the free Gemini API where you are. The project needs billing switched on.",
  model: "This Gemini model is not available. Check the model names in the .env file.",
  network: "Gemini could not be reached. Check your internet connection.",
};

/**
 * Failures arrive in three shapes: an HTTP status, an error event inside a stream that began
 * normally (a code such as "service_unavailable" and no status), or a plain network error.
 */
export function toAIError(error: unknown): AIError {
  if (error instanceof AIError) return error;
  const { status, message, body, error: inner } = error as { status?: number; message?: string; body?: unknown; error?: unknown };
  const detail = [message, typeof body === "string" ? body : "", inner ? JSON.stringify(inner) : ""].join(" ");
  const kind = classify(error, status, detail);
  const text = kind === "other" ? `Gemini could not answer: ${readable(detail).slice(0, 200)}` : MESSAGES[kind];
  return new AIError(kind, text, retryDelay(detail), { cause: error });
}

function classify(error: unknown, status: number | undefined, detail: string): FailureKind {
  if (error instanceof Stalled || status === 408 || status === 504 || /gateway_timeout|deadline.?e(xpired|xceeded)/i.test(detail)) return "timeout";
  if (/per.?day|quota_exceeded/i.test(detail)) return "daily";
  if (status === 429 || /rate_limit|too_many_requests|resource_exhausted/i.test(detail)) return "rate";
  if (/location is not supported/i.test(detail)) return "region";
  if (status === 401 || status === 403 || /api.?key/i.test(detail)) return "key";
  if (status === 404 || /model_not_found/i.test(detail)) return "model";
  if ((status !== undefined && status >= 500) || /service_unavailable|overloaded|high demand|internal_error|api_error/i.test(detail)) return "busy";
  if (status === undefined && /fetch failed|connection|network|ECONN|ENOTFOUND|terminated/i.test(detail)) return "network";
  return "other";
}

const readable = (detail: string) => /"message"\s*:\s*"([^"]+)"/.exec(detail)?.[1] ?? detail.trim();

/** Google says how long to wait in the error text, for example "retryDelay":"31s". */
function retryDelay(detail: string): number | undefined {
  const match = /retryDelay\W+([\d.]+)s/.exec(detail);
  return match ? Math.min(Math.ceil(Number(match[1]) * 1000) + 500, 90_000) : undefined;
}
