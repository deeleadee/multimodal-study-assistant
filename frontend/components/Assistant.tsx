"use client";

import { useCallback, useEffect, useState } from "react";
import * as api from "@/lib/api";
import { Chat } from "./Chat";
import { Icon } from "./Icon";
import { Library } from "./Library";
import { Search } from "./Search";
import { SourceViewer } from "./SourceViewer";

export function Assistant() {
  const [status, setStatus] = useState<api.Status | null>(null);
  const [documents, setDocuments] = useState<api.StudyDocument[] | null>(null);
  const [conversations, setConversations] = useState<api.Conversation[]>([]);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [tab, setTab] = useState<"ask" | "search">("ask");
  const [source, setSource] = useState<api.Source | null>(null);
  const [offline, setOffline] = useState("");
  const [libraryOpen, setLibraryOpen] = useState(false);
  // A new session number starts the chat afresh; the id names the saved conversation it shows.
  const [chat, setChat] = useState<{ session: number; id?: string }>({ session: 0 });

  const refresh = useCallback(async () => {
    try {
      const [nextStatus, nextDocuments, nextConversations] = await Promise.all([
        api.getStatus(),
        api.getDocuments(),
        api.getConversations(),
      ]);
      setStatus(nextStatus);
      setDocuments(nextDocuments);
      setConversations(nextConversations);
      setOffline("");
    } catch (error) {
      setOffline((error as Error).message);
    }
  }, []);

  const busy = offline !== "" || (documents?.some((d) => d.status === "queued" || d.status === "processing") ?? false);
  useEffect(() => {
    void refresh();
    if (!busy) return;
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [refresh, busy]);

  const ready = (documents ?? []).filter((d) => d.status === "ready" && !d.needsReprocessing);
  const chosen = ready.filter((d) => !excluded.has(d.id));
  // Leaving the list out means "everything", so documents that finish later are included.
  const documentIds = chosen.length === ready.length ? undefined : chosen.map((d) => d.id);
  const blocked = !documents
    ? "Loading your library…"
    : ready.length === 0
      ? "Add a PDF to your library to start."
      : chosen.length === 0
        ? "Tick at least one document in your library."
        : "";

  const openChat = (id?: string) => {
    setChat((current) => ({ session: current.session + 1, id }));
    setSource(null);
    setTab("ask");
    setLibraryOpen(false);
  };

  return (
    <div className="shell" data-source={source ? "open" : "closed"}>
      <Library
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        documents={documents}
        excluded={excluded}
        onExclude={setExcluded}
        conversations={conversations}
        activeConversation={chat.id}
        onOpenChat={openChat}
        onChanged={refresh}
        disabled={Boolean(status?.problem) || offline !== ""}
        maxUploadMb={status?.maxUploadMb ?? 50}
      />

      <main className="work">
        <header className="bar">
          <button className="plain only-narrow" aria-label="Open library" onClick={() => setLibraryOpen(true)}>
            <Icon name="sidebar" />
          </button>
          <div className="tabs" role="tablist" aria-label="What to do">
            {(["ask", "search"] as const).map((name) => (
              <button key={name} role="tab" id={`tab-${name}`} aria-controls={`panel-${name}`} aria-selected={tab === name} onClick={() => setTab(name)}>
                {name === "ask" ? "Ask" : "Search"}
              </button>
            ))}
          </div>
          <button className="plain" aria-label="New chat" title="New chat" onClick={() => openChat()}>
            <Icon name="compose" />
          </button>
        </header>

        {(offline || status?.problem) && (
          <p className="notice" role="alert">
            {offline || status?.problem}
          </p>
        )}
        {status?.provider === "fake" && (
          <p className="notice">Test mode: answers come from simple word matching, not from Gemini.</p>
        )}

        <div className="panel" role="tabpanel" id="panel-ask" aria-labelledby="tab-ask" hidden={tab !== "ask"}>
          <Chat
            key={chat.session}
            conversationId={chat.id}
            documentIds={documentIds}
            blocked={blocked}
            openSource={source}
            onOpenSource={setSource}
            onSaved={(id) => {
              setChat((current) => ({ ...current, id }));
              void refresh();
            }}
          />
        </div>
        <div className="panel" role="tabpanel" id="panel-search" aria-labelledby="tab-search" hidden={tab !== "search"}>
          <Search documentIds={documentIds} blocked={blocked} openSource={source} onOpenSource={setSource} />
        </div>
      </main>

      {source && <SourceViewer key={source.id} source={source} onClose={() => setSource(null)} />}
    </div>
  );
}
