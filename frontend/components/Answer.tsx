import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Source, Turn } from "@/lib/api";
import { SourceCard } from "./SourceCard";

interface Props {
  turn: Turn;
  openSource: Source | null;
  onOpenSource: (source: Source) => void;
}

const CITATION = /\[(\d+)\](?!\()/g;

export function citedNumbers(turn: Turn): number[] {
  const numbers = [...turn.answer.matchAll(CITATION)].map((match) => Number(match[1]));
  return [...new Set(numbers)].filter((n) => turn.sources[n - 1]).sort((a, b) => a - b);
}

export function Answer({ turn, openSource, onOpenSource }: Props) {
  const problem = turn.error && (
    <p className="problem" role="alert">
      {turn.error}
    </p>
  );
  if (problem && !turn.answer) return problem;
  if (turn.outcome === "not_found") {
    return (
      <div className="not-found">
        <strong>This is not in your material.</strong>
        <p>Nothing in the documents you ticked answers this question. Try other words, or add the notes that cover it.</p>
      </div>
    );
  }
  if (!turn.answer) {
    const step = turn.delayed ? "Still working on your answer…" : turn.sources.length ? "Reading the sources…" : "Searching your material…";
    return (
      <p className="thinking" role="status">
        {step}
      </p>
    );
  }

  const cited = citedNumbers(turn);
  return (
    <>
      <div className="prose">
        <Markdown
          remarkPlugins={[remarkGfm]}
          components={{
            a({ href, children }) {
              const number = Number(/^#cite-(\d+)$/.exec(href ?? "")?.[1]);
              const source = turn.sources[number - 1];
              if (!source) return <span>{children}</span>;
              return (
                <button
                  className="cite"
                  aria-label={`Source ${number}: page ${source.page} of ${source.documentName}`}
                  aria-pressed={openSource?.id === source.id}
                  onClick={() => onOpenSource(source)}
                >
                  {number}
                </button>
              );
            },
            // An answer never needs outside pictures, and loading one would leak data.
            img: () => null,
          }}
        >
          {turn.answer.replace(CITATION, "[$1](#cite-$1)")}
        </Markdown>
      </div>
      {problem}
      {turn.outcome === "uncited" && (
        <p className="notice">This answer does not name a source in your material, so check it before you rely on it.</p>
      )}
      {cited.length > 0 && (
        <div className="cards" aria-label="Sources for this answer">
          {cited.map((number) => {
            const source = turn.sources[number - 1]!;
            return (
              <SourceCard key={number} source={source} number={number} active={openSource?.id === source.id} onOpen={() => onOpenSource(source)} />
            );
          })}
        </div>
      )}
    </>
  );
}
