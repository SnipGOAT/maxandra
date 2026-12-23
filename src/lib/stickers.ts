/* Встроенные наборы стикеров (эмодзи). Раньше экран/пикер читали пустые таблицы
   sticker_packs/stickers (сервер их не сидировал) — наборы всегда доступны локально. */
export interface StickerPackBuiltin {
  id: string;
  title: string;
  emoji: string;
  stickers: string[];
}

export const STICKER_PACKS: StickerPackBuiltin[] = [
  { id: "builtin_smile", title: "Улыбки", emoji: "😀", stickers: ["😀","😄","😁","😂","🤣","🙂","😉","😊","😍","🤩","😎","🥳","😇","🙃","😜","🤗"] },
  { id: "builtin_animals", title: "Животные", emoji: "🐱", stickers: ["🐱","🐶","🦊","🐻","🐼","🐨","🐯","🦁","🐸","🐵","🐧","🐥","🦄","🐳","🐙","🦋"] },
  { id: "builtin_love", title: "Эмоции", emoji: "❤️", stickers: ["❤️","🧡","💛","💚","💙","💜","🖤","🤍","💖","💯","🔥","✨","🎉","🎊","👍","🙏"] },
  { id: "builtin_food", title: "Еда", emoji: "🍕", stickers: ["🍕","🍔","🌮","🍣","🍜","🍩","🍪","🎂","🍎","🍓","🍒","🥑","☕","🍵","🍺","🥂"] },
  { id: "builtin_winter", title: "Зимние", emoji: "❄️", stickers: [
    "/stickers/snowman.svg", "/stickers/gingerbread.svg", "/stickers/gift.svg", "/stickers/tree.svg",
    "/stickers/snowflake.svg", "/stickers/penguin.svg", "/stickers/bell.svg", "/stickers/candycane.svg",
  ] },
];

const IMAGE_STICKERS = new Set(STICKER_PACKS.flatMap((p) => p.stickers).filter((s) => s.startsWith("/stickers/")));

/** Возвращает путь к картинке только для встроенных стикеров — чужой URL из сообщения не рендерится. */
export function stickerImageSrc(value: string | null | undefined): string | null {
  return value && IMAGE_STICKERS.has(value) ? value : null;
}
export function stickerPreviewText(value: string | null | undefined): string {
  if (!value) return "Стикер";
  return stickerImageSrc(value) ? "Стикер" : value;
}

const STICKER_ANIM_CLASSES = {
  spin: "sticker-anim-spin",
  sway: "sticker-anim-sway",
  hop: "sticker-anim-hop",
  shake: "sticker-anim-shake",
  ring: "sticker-anim-ring",
  waddle: "sticker-anim-waddle",
  bob: "sticker-anim-bob",
  heartbeat: "sticker-anim-heartbeat",
  flicker: "sticker-anim-flicker",
  twinkle: "sticker-anim-twinkle",
  confetti: "sticker-anim-confetti",
  nod: "sticker-anim-nod",
  bow: "sticker-anim-bow",
  laugh: "sticker-anim-laugh",
  wobble: "sticker-anim-wobble",
  pulse: "sticker-anim-pulse",
  bounce: "sticker-anim-bounce",
} as const;

const WINTER_ANIMS: Record<string, keyof typeof STICKER_ANIM_CLASSES> = {
  "snowman.svg": "sway",
  "gingerbread.svg": "hop",
  "gift.svg": "shake",
  "tree.svg": "sway",
  "snowflake.svg": "spin",
  "penguin.svg": "waddle",
  "bell.svg": "ring",
  "candycane.svg": "bob",
};

const SPECIAL_EMOJI_ANIMS: Record<string, keyof typeof STICKER_ANIM_CLASSES> = {
  "❤️": "heartbeat", "🧡": "heartbeat", "💛": "heartbeat", "💚": "heartbeat", "💙": "heartbeat",
  "💜": "heartbeat", "🖤": "heartbeat", "🤍": "heartbeat", "💖": "heartbeat",
  "💯": "pulse", "🔥": "flicker", "✨": "twinkle", "🎉": "confetti", "🎊": "confetti",
  "👍": "nod", "🙏": "bow",
};

const PACK_ANIM_KEYS: Record<string, Array<keyof typeof STICKER_ANIM_CLASSES>> = {
  builtin_smile: ["laugh", "wobble", "hop", "sway"],
  builtin_animals: ["hop", "waddle", "bounce", "sway"],
  builtin_food: ["bob", "wobble", "hop", "pulse"],
};

/** CSS-класс анимации стикера: у каждого стикера своё осмысленное действие
    (сердце бьётся, снежинка кружится, подарок трясётся, пингвин переваливается). */
export function stickerAnimationClass(value: string | null | undefined): string {
  if (!value) return STICKER_ANIM_CLASSES.bounce;
  if (value.startsWith("/stickers/")) {
    const file = value.split("/").pop() || "";
    return STICKER_ANIM_CLASSES[WINTER_ANIMS[file] || "bounce"];
  }
  if (SPECIAL_EMOJI_ANIMS[value]) return STICKER_ANIM_CLASSES[SPECIAL_EMOJI_ANIMS[value]];
  const pack = STICKER_PACKS.find((p) => p.stickers.includes(value));
  if (pack) {
    const keys = PACK_ANIM_KEYS[pack.id] || ["bounce", "wobble", "pulse", "sway"];
    const code = Array.from(value).reduce((sum, ch) => sum + (ch.codePointAt(0) || 0), 0);
    return STICKER_ANIM_CLASSES[keys[code % keys.length]];
  }
  return STICKER_ANIM_CLASSES.bounce;
}

const INSTALLED_KEY = "maxandra.stickers.installed.v1";
const FAV_KEY = "maxandra.stickers.fav.v1";
const RECENT_KEY = "maxandra.stickers.recent.v1";

function readList(key: string): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || "null") as unknown;
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}
function writeList(key: string, list: string[]): void {
  try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* переполнение не критично */ }
}

/** Установленные паки; по умолчанию установлены все встроенные. */
export function installedPackIds(): string[] {
  const all = STICKER_PACKS.map((p) => p.id);
  try {
    const raw = localStorage.getItem(INSTALLED_KEY);
    if (raw === null) return all; // по умолчанию все встроенные наборы доступны
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? arr.filter((id): id is string => typeof id === "string" && all.includes(id)) : all;
  } catch { return all; }
}
export function setPackInstalled(id: string, on: boolean): void {
  const cur = new Set(installedPackIds());
  if (on) cur.add(id); else cur.delete(id);
  writeList(INSTALLED_KEY, [...cur]);
}
export function isPackInstalled(id: string): boolean { return installedPackIds().includes(id); }
export function packStickers(packId: string): string[] {
  return STICKER_PACKS.find((p) => p.id === packId)?.stickers ?? [];
}
export function favoriteStickers(): string[] { return readList(FAV_KEY); }
export function toggleFavoriteSticker(emoji: string): boolean {
  const cur = favoriteStickers();
  const has = cur.includes(emoji);
  writeList(FAV_KEY, has ? cur.filter((e) => e !== emoji) : [...cur, emoji].slice(-60));
  return !has;
}
export function recentStickers(): string[] { return readList(RECENT_KEY); }
export function addRecentSticker(emoji: string): void {
  const cur = recentStickers().filter((e) => e !== emoji);
  writeList(RECENT_KEY, [emoji, ...cur].slice(0, 30));
}
/** Набор для пикера: недавние + избранное + установленные паки (дедуп). */
export function pickerStickers(): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const pushAll = (arr: string[]) => { for (const e of arr) { if (!seen.has(e)) { seen.add(e); out.push(e); } } };
  pushAll(recentStickers());
  pushAll(favoriteStickers());
  for (const p of STICKER_PACKS) if (isPackInstalled(p.id)) pushAll(p.stickers);
  return out.slice(0, 160);
}
