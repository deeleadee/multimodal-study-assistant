"use client";

import { useRef, useState } from "react";
import * as api from "@/lib/api";
import { Icon } from "./Icon";
import { SourceCard } from "./SourceCard";

interface Props {
  documentIds?: string[];
  blocked: string;
  openSource: api.Source | null;
  onOpenSource: (source: api.Source) => void;
}

const KINDS = [
  [undefined, "Everything"],
  ["text", "Text"],
  ["table", "Tables"],
  ["figure", "Figures"],
] as const;

export function Search({ documentIds, blocked, openSource, onOpenSource }: Props) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<api.Source["kind"]>();
  const [results, setResults] = useState<api.Source[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);

  async function run(kindToShow: api.Source["kind"] | undefined) {
    if (!query.trim() || blocked) return;
    const turn = ++latest.current;
    setBusy(true);
    setError("");
    try {
      const found = await api.searchMaterial(query, documentIds, kindToShow);
      if (turn === latest.current) setResults(found);
    } catch (problem) {
      if (turn === latest.current) setError((problem as Error).message);
    }
    if (turn === latest.current) setBusy(false);
  }

  return (
    <>
      <form
        className="searchbar"
        onSubmit={(event) => {
          event.preventDefault();
          void run(kind);
        }}
      >
        <Icon name="search" />
        <input
          type="search"
          aria-label="Search your material"
          placeholder={blocked || "Describe a passage, table or figure"}
          value={query}
          maxLength={2000}
          disabled={Boolean(blocked)}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button className="primary" disabled={Boolean(blocked) || !query.trim() || busy}>
          {busy ? "Searching…" : "Search"}
        </button>
        <fieldset className="segments">
          <legend className="visually-hidden">Show</legend>
          {KINDS.map(([value, label]) => (
            <label key={label} data-on={kind === value}>
              <input
                type="radio"
                name="kind"
                checked={kind === value}
                onChange={() => {
                  setKind(value);
                  if (results) void run(value);
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>
      </form>
      <div className="scroll" aria-live="polite" aria-busy={busy}>
        {error && <p className="problem" role="alert">{error}</p>}
        {!results && !error && (
          <div className="empty">
            <h2>Find a page or figure</h2>
            <p>Search by meaning, not exact words. Pick a result to see it on its page.</p>
          </div>
        )}
        {results?.length === 0 && <p className="detail">Nothing of this kind was found in the documents you ticked.</p>}
        <div className="results">
          {results?.map((source) => (
            <SourceCard key={source.id} source={source} active={openSource?.id === source.id} onOpen={() => onOpenSource(source)} />
          ))}
        </div>
      </div>
    </>
  );
}
