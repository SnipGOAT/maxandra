/** Общие помощники поиска: подсветка совпадений и вырезка сниппета. */

export interface HighlightPart {
  text: string;
  match: boolean;
}

/** Разбивает строку на совпавшие и несовпавшие части (регистр не важен, кириллица тоже). */
export function splitHighlightParts(text: string, query: string): HighlightPart[] {
  const source = String(text ?? "");
  const needle = String(query ?? "").trim().toLowerCase();
  if (!source) return [];
  if (!needle) return [{ text: source, match: false }];
  const haystack = source.toLowerCase();
  const out: HighlightPart[] = [];
  let pos = 0;
  while (pos <= haystack.length && out.length < 200) {
    const idx = haystack.indexOf(needle, pos);
    if (idx < 0) break;
    if (idx > pos) out.push({ text: source.slice(pos, idx), match: false });
    out.push({ text: source.slice(idx, idx + needle.length), match: true });
    pos = idx + needle.length;
  }
  if (pos < source.length) out.push({ text: source.slice(pos), match: false });
  return out.length ? out : [{ text: source, match: false }];
}

/** Вырезает окно текста вокруг первого совпадения, чтобы результат поиска был читаемым. */
export function snippetAroundMatch(text: string, query: string, maxLen = 90, lead = 28): string {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  const needle = String(query ?? "").trim().toLowerCase();
  if (!clean || !needle) return clean.slice(0, maxLen);
  const idx = clean.toLowerCase().indexOf(needle);
  if (idx < 0) return clean.slice(0, maxLen);
  const start = Math.max(0, idx - lead);
  const end = Math.min(clean.length, start + maxLen);
  return (start > 0 ? "…" : "") + clean.slice(start, end) + (end < clean.length ? "…" : "");
}

/** Совпадает ли текст с запросом без учёта регистра. */
export function textMatches(text: string | null | undefined, query: string): boolean {
  const q = String(query ?? "").trim().toLowerCase();
  if (!q) return true;
  return String(text ?? "").toLowerCase().includes(q);
}
