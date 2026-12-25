import { figureImage, type Source } from "@/lib/api";

interface Props {
  source: Source;
  number?: number;
  active: boolean;
  onOpen: () => void;
}

export function SourceCard({ source, number, active, onOpen }: Props) {
  const text = source.caption || (source.kind === "text" ? source.content : source.section) || (source.kind === "table" ? "Table" : "Figure");
  return (
    <button className="card" data-kind={source.kind} aria-pressed={active} onClick={onOpen}>
      {source.kind === "figure" && <img src={figureImage(source)} alt="" loading="lazy" />}
      <span className="card-text">
        <span className="card-where">
          {number !== undefined && <span className="cite">{number}</span>}
          Page {source.page}
          <span className="card-doc">{source.documentName}</span>
        </span>
        <span className="card-snippet">{text}</span>
      </span>
    </button>
  );
}
