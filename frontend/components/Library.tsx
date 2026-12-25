"use client";

import { useEffect, useRef, useState } from "react";
import * as api from "@/lib/api";
import { Icon } from "./Icon";

const UPLOADS_AT_ONCE = 3;

interface Props {
  open: boolean;
  onClose: () => void;
  documents: api.StudyDocument[] | null;
  excluded: ReadonlySet<string>;
  onExclude: (excluded: ReadonlySet<string>) => void;
  conversations: api.Conversation[];
  activeConversation?: string;
  onOpenChat: (id?: string) => void;
  onChanged: () => Promise<void>;
  disabled: boolean;
  maxUploadMb: number;
}

export function Library(props: Props) {
  const { documents, excluded, conversations, onChanged } = props;
  const input = useRef<HTMLInputElement>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [known, setKnown] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const uploading = progress !== null;
  const [dragging, setDragging] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);

  useEffect(() => {
    if (!uploading) return;
    // Files that are not uploaded yet would be lost without a word.
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploading]);

  async function upload(files: File[]) {
    if (!files.length || uploading) return;
    setProblems([]);
    setKnown([]);
    setProgress({ done: 0, total: files.length });
    const waiting = [...files];
    const worker = async () => {
      for (let file = waiting.shift(); file; file = waiting.shift()) {
        const { name, size } = file;
        try {
          if (size > props.maxUploadMb * 1024 * 1024) throw new Error(`This file is larger than ${props.maxUploadMb} MB.`);
          const { duplicate } = await api.uploadDocument(file);
          if (duplicate) setKnown((all) => [...all, name]);
        } catch (error) {
          setProblems((all) => [...all, `${name}: ${(error as Error).message}`]);
        }
        setProgress((now) => now && { ...now, done: now.done + 1 });
        void onChanged();
      }
    };
    await Promise.all(Array.from({ length: UPLOADS_AT_ONCE }, worker));
    setProgress(null);
  }

  async function act(action: () => Promise<unknown>) {
    setConfirming(null);
    try {
      await action();
      setProblems([]);
    } catch (error) {
      setProblems([(error as Error).message]);
    }
    await onChanged();
  }

  function toggle(id: string) {
    const next = new Set(excluded);
    if (!next.delete(id)) next.add(id);
    props.onExclude(next);
  }

  return (
    <aside className="library" data-open={props.open}>
      <div className="library-head">
        <h1>Study assistant</h1>
        <button className="plain only-narrow" aria-label="Close library" onClick={props.onClose}>
          <Icon name="close" />
        </button>
      </div>

      <section aria-labelledby="documents-title">
        <h2 id="documents-title">Documents</h2>
        <button
          className="drop"
          data-dragging={dragging}
          disabled={props.disabled || uploading}
          onClick={() => input.current?.click()}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            void upload([...event.dataTransfer.files]);
          }}
        >
          <Icon name="plus" />
          <span>
            {progress ? `Uploading ${Math.min(progress.done + 1, progress.total)} of ${progress.total}` : "Add PDFs"}
            <small>{progress ? "Keep this page open" : `or drop them here, ${props.maxUploadMb} MB at most`}</small>
          </span>
        </button>
        <input
          ref={input}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          hidden
          onChange={(event) => {
            void upload([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
        {known.length > 0 && (
          <p className="detail" role="status">
            Already in your library: {known.join(", ")}
          </p>
        )}
        {problems.map((problem) => (
          <p key={problem} className="problem" role="alert">
            {problem}
          </p>
        ))}

        <ul className="documents">
          {documents?.map((document) => (
            <li key={document.id}>
              <label>
                <input
                  type="checkbox"
                  checked={usable(document) && !excluded.has(document.id)}
                  disabled={!usable(document)}
                  onChange={() => toggle(document.id)}
                />
                <span className="name">{document.name}</span>
              </label>
              <DocumentState document={document} />
              <div className="row-actions">
                {(document.status === "failed" || (document.status === "ready" && document.needsReprocessing)) && (
                  <button className="link" disabled={props.disabled} onClick={() => act(() => api.reprocessDocument(document.id))}>
                    Process again
                  </button>
                )}
                {confirming === document.id ? (
                  <>
                    <button className="link danger" onClick={() => act(() => api.deleteDocument(document.id))}>
                      Delete for good
                    </button>
                    <button className="link" onClick={() => setConfirming(null)}>
                      Keep
                    </button>
                  </>
                ) : (
                  <button className="plain small" aria-label={`Delete ${document.name}`} onClick={() => setConfirming(document.id)}>
                    <Icon name="trash" />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {conversations.length > 0 && (
        <section aria-labelledby="chats-title">
          <h2 id="chats-title">Chats</h2>
          <ul className="chats">
            {conversations.map((conversation) => (
              <li key={conversation.id} data-active={conversation.id === props.activeConversation}>
                <button className="chat-title" onClick={() => props.onOpenChat(conversation.id)}>
                  {conversation.title}
                </button>
                {confirming === conversation.id ? (
                  <>
                    <button
                      className="link danger"
                      onClick={() =>
                        act(async () => {
                          await api.deleteConversation(conversation.id);
                          if (conversation.id === props.activeConversation) props.onOpenChat();
                        })
                      }
                    >
                      Delete
                    </button>
                    <button className="link" onClick={() => setConfirming(null)}>
                      Keep
                    </button>
                  </>
                ) : (
                  <button className="plain small" aria-label={`Delete chat: ${conversation.title}`} onClick={() => setConfirming(conversation.id)}>
                    <Icon name="trash" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
}

const usable = (document: api.StudyDocument) => document.status === "ready" && !document.needsReprocessing;

function DocumentState({ document }: { document: api.StudyDocument }) {
  if (document.status === "failed") {
    return (
      <p className="problem">
        {document.error}
        {document.pagesDone > 0 && ` The first ${document.pagesDone} pages are kept, so "Process again" carries on from there.`}
      </p>
    );
  }
  if (document.status === "queued") return <p className="detail">Waiting to be read</p>;
  if (document.status === "processing") {
    const total = document.pageCount;
    return (
      <p className="detail">
        {total ? `Reading, ${document.pagesDone} of ${total} pages done` : "Opening"}
        <progress max={total ?? 1} value={total ? document.pagesDone : undefined} aria-label={`Reading ${document.name}`} />
      </p>
    );
  }
  if (document.needsReprocessing) return <p className="problem">Read by an older version, so it cannot be searched yet.</p>;
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  return (
    <p className="detail">
      {plural(document.pageCount ?? 0, "page")}, {plural(document.figureCount, "figure")}
    </p>
  );
}
