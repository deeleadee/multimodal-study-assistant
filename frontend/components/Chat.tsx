"use client";

import { useEffect, useRef, useState } from "react";
import * as api from "@/lib/api";
import { Answer, citedNumbers } from "./Answer";
import { Icon } from "./Icon";

interface Props {
  conversationId?: string;
  documentIds?: string[];
  /** Why no question can be asked right now, or an empty string. */
  blocked: string;
  openSource: api.Source | null;
  onOpenSource: (source: api.Source | null) => void;
  onSaved: (conversationId: string) => void;
}

const WIDE = "(min-width: 1100px)";

export function Chat({ conversationId, documentIds, blocked, openSource, onOpenSource, onSaved }: Props) {
  const [turns, setTurns] = useState<api.Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [loadError, setLoadError] = useState("");
  const running = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const savedId = useRef(conversationId);
  const [loading, setLoading] = useState(Boolean(conversationId));
  const scroller = useRef<HTMLDivElement>(null);
  /** Off once the student scrolls up to read, so that new text does not pull them back down. */
  const following = useRef(true);

  useEffect(() => {
    let current = true;
    // Only an earlier chat is loaded; one that was started here is already on screen.
    if (savedId.current) {
      api
        .getTurns(savedId.current)
        .then(
          (loaded) => current && setTurns(loaded),
          (error: Error) => current && setLoadError(error.message),
        )
        .finally(() => current && setLoading(false));
    }
    return () => {
      current = false;
      running.current?.abort();
    };
  }, []);

  useEffect(() => {
    const box = scroller.current;
    if (box && following.current) box.scrollTop = box.scrollHeight;
  }, [turns]);

  const updateLast = (change: (turn: api.Turn) => api.Turn) =>
    setTurns((all) => all.map((turn, i) => (i === all.length - 1 ? change(turn) : turn)));

  async function ask() {
    const text = question.trim();
    if (!text || busy || blocked || loading) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    following.current = true;
    setQuestion("");
    onOpenSource(null); // the page on show belongs to the previous answer
    setTurns((all) => [...all, { question: text, answer: "", sources: [] }]);
    let sources: api.Source[] = [];
    let finished = false;
    try {
      for await (const event of api.chat({ question: text, documentIds, conversationId: savedId.current }, controller.signal)) {
        if (event.type === "sources") {
          sources = event.sources;
          updateLast((turn) => ({ ...turn, sources }));
        } else if (event.type === "text") {
          updateLast((turn) => ({ ...turn, answer: turn.answer + event.text }));
        } else if (event.type === "delayed") {
          updateLast((turn) => ({ ...turn, delayed: true }));
        } else if (event.type === "error") {
          throw new Error(event.message);
        } else {
          finished = true;
          const { answer, outcome } = event;
          updateLast((turn) => ({ ...turn, answer, outcome }));
          const first = citedNumbers({ question: text, answer, sources })[0];
          // On a wide screen there is room to put the source beside its answer straight away.
          if (first && window.matchMedia(WIDE).matches) onOpenSource(sources[first - 1]!);
          savedId.current = event.conversationId;
          onSaved(event.conversationId);
        }
      }
      if (!finished) throw new Error("The connection closed before the answer was complete. Ask again.");
    } catch (error) {
      const stopped = controller.signal.aborted;
      updateLast((turn) => ({ ...turn, error: stopped ? "Stopped. This answer was not saved." : (error as Error).message }));
      setQuestion((current) => current || text);
    } finally {
      running.current = null;
      setBusy(false);
    }
  }

  return (
    <>
      <div
        className="scroll"
        ref={scroller}
        onScroll={({ currentTarget: box }) => (following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80)}
      >
        {loadError && <p className="problem" role="alert">{loadError}</p>}
        {turns.length === 0 && !loadError && !loading && (
          <div className="empty">
            <h2>Ask about your notes</h2>
            <p>
              Every answer comes from your own documents and shows the page or figure behind it. If your material does not cover something, you
              are told so.
            </p>
          </div>
        )}
        {turns.map((turn, i) => (
          <article key={i} className="turn" aria-busy={busy && i === turns.length - 1}>
            <h3>{turn.question}</h3>
            <Answer turn={turn} openSource={openSource} onOpenSource={onOpenSource} />
          </article>
        ))}
      </div>
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          void ask();
        }}
      >
        <textarea
          aria-label="Your question"
          placeholder={blocked || "Ask a question about text, tables or figures"}
          value={question}
          maxLength={2000}
          rows={1}
          disabled={Boolean(blocked)}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void ask();
            }
          }}
        />
        {busy ? (
          <button type="button" className="round" aria-label="Stop" onClick={() => running.current?.abort()}>
            <span className="stop" />
          </button>
        ) : (
          <button className="round" aria-label="Ask" disabled={Boolean(blocked) || loading || !question.trim()}>
            <Icon name="send" />
          </button>
        )}
      </form>
    </>
  );
}
