/* Форматирование выделенного текста в сообщении (Markdown-подобные маркеры). */
export type FormatKind = "bold" | "italic" | "underline" | "strike" | "mono" | "serif" | "large" | "link";

export interface RichTextNode {
  type: "root" | "text" | "bold" | "italic" | "underline" | "strike" | "mono" | "serif" | "large" | "link";
  text?: string;
  href?: string;
  children?: RichTextNode[];
}

const MARKERS: Record<Exclude<FormatKind, "link">, [string, string]> = {
  bold: ["**", "**"],
  italic: ["*", "*"],
  underline: ["__", "__"],
  strike: ["~~", "~~"],
  mono: ["`", "`"],
  serif: ["{font:serif}", "{/font}"],
  large: ["{font:large}", "{/font}"],
};

function sanitizeHref(raw: string): string | null {
  let u = String(raw || "").trim();
  if (!u) return null;
  if (u.startsWith("/")) return u;
  if (/^https?:\/\//i.test(u)) return u;
  if (/^mailto:/i.test(u)) return u;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(u)) u = "https://" + u;
  try {
    const parsed = new URL(u);
    if (!["http:", "https:", "mailto:"].includes(parsed.protocol)) return null;
    return parsed.toString();
  } catch { return null; }
}

export function applyRichFormat(
  text: string,
  start: number,
  end: number,
  kind: FormatKind,
  linkUrl?: string,
): { text: string; selectionStart: number; selectionEnd: number } {
  const src = String(text ?? "");
  const a = Math.max(0, Math.min(src.length, Math.min(start, end)));
  const b = Math.max(0, Math.min(src.length, Math.max(start, end)));
  const selected = src.slice(a, b);
  if (!selected) return { text: src, selectionStart: a, selectionEnd: a };
  const before = src.slice(0, a);
  const after = src.slice(b);
  if (kind === "link") {
    const href = sanitizeHref(String(linkUrl || ""));
    if (!href) return { text: src, selectionStart: a, selectionEnd: b };
    const inserted = `[${selected}](${href})`;
    return { text: before + inserted + after, selectionStart: a + 1, selectionEnd: a + 1 + selected.length };
  }
  const [open, close] = MARKERS[kind];
  const inserted = open + selected + close;
  return { text: before + inserted + after, selectionStart: a + open.length, selectionEnd: a + open.length + selected.length };
}

/** Убирает маркеры форматирования для превью/уведомлений. */
export function richToPlain(text: string): string {
  const out: string[] = [];
  const walk = (nodes: RichTextNode[]) => {
    for (const n of nodes) {
      if (n.type === "text") out.push(n.text || "");
      else if (n.type === "link") walk(n.children || []);
      else walk(n.children || []);
    }
  };
  walk(parseRich(sourceSafe(text)));
  return out.join("");
}
function sourceSafe(s: string): string { return String(s || ""); }

function parseRich(src: string, depth = 0): RichTextNode[] {
  const out: RichTextNode[] = [];
  let buffer = "";
  const flush = () => { if (buffer) { out.push({ type: "text", text: buffer }); buffer = ""; } };
  let i = 0;
  while (i < src.length) {
    /* Ссылка [текст](url) */
    const rest = src.slice(i);
    const linkMatch = rest.match(/^\[([^\]\n]+)\]\(([^)\s]+)\)/);
    if (linkMatch) {
      const href = sanitizeHref(linkMatch[2]);
      if (href) {
        flush();
        out.push({ type: "link", href, children: depth < 6 ? parseRich(linkMatch[1], depth + 1) : [{ type: "text", text: linkMatch[1] }] });
        i += linkMatch[0].length;
        continue;
      }
    }
    /* Шрифтовые теги {font:serif|large}...{/font} */
    const fontMatch = rest.match(/^\{font:(serif|large)\}([\s\S]*?)\{\/font\}/);
    if (fontMatch && depth < 6) {
      flush();
      out.push({ type: fontMatch[1] as "serif" | "large", children: parseRich(fontMatch[2], depth + 1) });
      i += fontMatch[0].length;
      continue;
    }
    /* Парные маркеры (сначала длинные, чтобы ** не съел *). */
    const pairs: Array<[string, string, RichTextNode["type"]]> = [
      ["**", "**", "bold"],
      ["__", "__", "underline"],
      ["~~", "~~", "strike"],
      ["*", "*", "italic"],
      ["`", "`", "mono"],
    ];
    let matched = false;
    for (const [open, close, type] of pairs) {
      if (!rest.startsWith(open)) continue;
      const closeAt = src.indexOf(close, i + open.length);
      if (closeAt <= i + open.length) continue;
      const inner = src.slice(i + open.length, closeAt);
      if (!inner.trim()) continue;
      flush();
      out.push({ type, children: depth < 6 ? parseRich(inner, depth + 1) : [{ type: "text", text: inner }] });
      i = closeAt + close.length;
      matched = true;
      break;
    }
    if (matched) continue;
    buffer += src[i];
    i++;
  }
  flush();
  return out;
}

export function tokenizeRichText(text: string): RichTextNode[] {
  return parseRich(String(text ?? ""));
}
