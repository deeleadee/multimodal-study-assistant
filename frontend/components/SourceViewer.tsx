"use client";

import { useEffect, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Icon } from "./Icon";
import { figureImage, pageImage, type Source } from "@/lib/api";

export function SourceViewer({ source, onClose }: { source: Source; onClose: () => void }) {
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside className="viewer" aria-label={`Page ${source.page} of ${source.documentName}`}>
      <header>
        <div>
          <h2>Page {source.page}</h2>
          <p className="detail">{source.documentName}</p>
          {Boolean(source.otherPages?.length) && <p className="detail">Also on page {source.otherPages!.join(", ")}</p>}
        </div>
        <button className="plain" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      <div className="viewer-body">
        {missing ? (
          <p className="problem">This document is no longer in your library.</p>
        ) : (
          <>
            {source.kind === "figure" && (
              <figure>
                <img src={figureImage(source)} alt={source.caption || `Figure on page ${source.page}`} />
                {source.caption && <figcaption>{source.caption}</figcaption>}
              </figure>
            )}
            {source.kind === "table" && (
              <div className="prose">
                {source.caption && <p>{source.caption}</p>}
                <Markdown remarkPlugins={[remarkGfm]} components={{ img: () => null }}>{source.content}</Markdown>
              </div>
            )}
            {source.kind === "text" && <blockquote>{source.content}</blockquote>}
            <h3>The whole page</h3>
            <a href={pageImage(source)} target="_blank" rel="noreferrer" title="Open at full size">
              <img className="sheet" src={pageImage(source)} alt={`Page ${source.page} of ${source.documentName}`} onError={() => setMissing(true)} />
            </a>
          </>
        )}
      </div>
    </aside>
  );
}
