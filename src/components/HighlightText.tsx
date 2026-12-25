import { Fragment } from "react";
import { splitHighlightParts } from "../lib/search";

/** Подсвечивает совпадения с поисковым запросом без innerHTML. */
export default function HighlightText({ text, query, className }: { text: string; query: string; className?: string }) {
  const parts = splitHighlightParts(text, query);
  return (
    <span className={className}>
      {parts.map((part, i) =>
        part.match
          ? <mark key={i} className="bg-transparent text-[var(--acc)] font-semibold">{part.text}</mark>
          : <Fragment key={i}>{part.text}</Fragment>
      )}
    </span>
  );
}
