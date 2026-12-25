export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export interface StudyDocument {
  id: string;
  name: string;
  status: "queued" | "processing" | "ready" | "failed";
  error: string | null;
  pageCount: number | null;
  pagesDone: number;
  figureCount: number;
  needsReprocessing: boolean;
}

export interface Source {
  id: string;
  documentId: string;
  documentName: string;
  kind: "text" | "table" | "figure";
  page: number;
  section: string;
  caption: string;
  content: string;
  /** Missing on answers saved by an earlier version. */
  otherPages?: number[];
}

export type Outcome = "answered" | "not_found" | "uncited";

export interface Turn {
  question: string;
  answer: string;
  sources: Source[];
  /** Missing while the answer is still being written. */
  outcome?: Outcome;
  error?: string;
  /** Another model has taken over, so the answer takes longer. */
  delayed?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
}

export interface Status {
  provider: "gemini" | "fake";
  problem: string | null;
  maxUploadMb: number;
}

export type ChatEvent =
  | { type: "sources"; sources: Source[] }
  | { type: "text"; text: string }
  | { type: "delayed" }
  | { type: "done"; outcome: Outcome; answer: string; conversationId: string }
  | { type: "error"; message: string };

const OFFLINE = "The backend is not answering. Check that it is running.";

async function request(path: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(API + path, init);
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new Error(OFFLINE);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `The request failed (${response.status}).`);
  }
  return response;
}

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const get = async <T,>(path: string) => (await request(path)).json() as Promise<T>;

export const getStatus = () => get<Status>("/api/status");
export const getDocuments = () => get<StudyDocument[]>("/api/documents");
export const getConversations = () => get<Conversation[]>("/api/conversations");
export const getTurns = (id: string) => get<Turn[]>(`/api/conversations/${id}`);

export const deleteDocument = (id: string) => request(`/api/documents/${id}`, { method: "DELETE" });
export const deleteConversation = (id: string) => request(`/api/conversations/${id}`, { method: "DELETE" });
export const reprocessDocument = (id: string) => request(`/api/documents/${id}/reprocess`, { method: "POST" });

export async function uploadDocument(file: File): Promise<{ id: string; duplicate?: boolean }> {
  const form = new FormData();
  form.set("file", file);
  return (await request("/api/documents", { method: "POST", body: form })).json();
}

export async function searchMaterial(query: string, documentIds?: string[], kind?: Source["kind"]) {
  return (await request("/api/search", json({ query, documentIds, kind }))).json() as Promise<Source[]>;
}

export async function* chat(
  body: { question: string; documentIds?: string[]; conversationId?: string },
  signal: AbortSignal,
): AsyncGenerator<ChatEvent> {
  const response = await request("/api/chat", { ...json(body), signal });
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read().catch((error: Error) => {
      throw signal.aborted ? error : new Error("The connection to the backend was lost. Ask again.");
    });
    if (done) return;
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) yield JSON.parse(line) as ChatEvent;
  }
}

export const pageImage = (source: Pick<Source, "documentId" | "page">) =>
  `${API}/api/documents/${source.documentId}/pages/${source.page}`;
export const figureImage = (source: Source) => `${API}/api/chunks/${source.id}/image`;
