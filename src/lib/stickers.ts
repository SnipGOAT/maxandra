import { translate as __t } from "./i18n";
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
  { id: "builtin_winter", title: "Зимние и Новый год", emoji: "❄️", stickers: [
    "/stickers/snowman.svg", "/stickers/gingerbread.svg", "/stickers/gift.svg", "/stickers/tree.svg",
    "/stickers/snowflake.svg", "/stickers/penguin.svg", "/stickers/bell.svg", "/stickers/candycane.svg",
    "/stickers/santa.svg", "/stickers/deer.svg", "/stickers/sleigh.svg", "/stickers/snowglobe.svg",
    "/stickers/candle.svg", "/stickers/star.svg", "/stickers/garland.svg", "/stickers/mittens.svg",
    "/stickers/cocoa.svg", "/stickers/elf.svg", "/stickers/fireworks.svg", "/stickers/ornament.svg",
  ] },
  { id: "builtin_cats", title: "Коты", emoji: "🐈", stickers: [
    "/stickers/cat_hello.svg", "/stickers/cat_love.svg", "/stickers/cat_sleep.svg", "/stickers/cat_happy.svg",
    "/stickers/cat_angry.svg", "/stickers/cat_cry.svg", "/stickers/cat_dance.svg", "/stickers/cat_fish.svg",
  ] },
  { id: "builtin_dogs", title: "Собаки", emoji: "🐕", stickers: [
    "/stickers/dog_happy.svg", "/stickers/dog_bark.svg", "/stickers/dog_sleep.svg", "/stickers/dog_love.svg",
    "/stickers/dog_ball.svg", "/stickers/dog_bone.svg", "/stickers/dog_sad.svg", "/stickers/dog_party.svg",
  ] },
  { id: "builtin_moods", title: "Настроения", emoji: "😊", stickers: [
    "/stickers/mood_happy.svg", "/stickers/mood_laugh.svg", "/stickers/mood_love.svg", "/stickers/mood_wow.svg",
    "/stickers/mood_sad.svg", "/stickers/mood_angry.svg", "/stickers/mood_cool.svg", "/stickers/mood_party.svg",
  ] },
  { id: "builtin_food_art", title: "Вкусняшки", emoji: "🍩", stickers: [
    "/stickers/food_pizza.svg", "/stickers/food_burger.svg", "/stickers/food_donut.svg", "/stickers/food_coffee.svg",
    "/stickers/food_icecream.svg", "/stickers/food_sushi.svg", "/stickers/food_taco.svg", "/stickers/food_cake.svg",
  ] },
  { id: "builtin_love_art", title: "Любовь", emoji: "💌", stickers: [
    "/stickers/love_heart.svg", "/stickers/love_heartpair.svg", "/stickers/love_letter.svg", "/stickers/love_gift.svg",
    "/stickers/love_rose.svg", "/stickers/love_kiss.svg", "/stickers/love_cup.svg", "/stickers/love_sparkle.svg",
  ] },
  { id: "builtin_party", title: "Праздник", emoji: "🎉", stickers: [
    "/stickers/party_balloon.svg", "/stickers/party_confetti.svg", "/stickers/party_cake2.svg", "/stickers/party_champagne.svg",
    "/stickers/party_disco.svg", "/stickers/party_hat.svg", "/stickers/party_popper.svg", "/stickers/party_music.svg",
    "/stickers/party_firework2.svg",
  ] },
  { id: "builtin_nature", title: "Природа", emoji: "🌿", stickers: [
    "/stickers/nature_sun.svg", "/stickers/nature_rainbow.svg", "/stickers/nature_cloud.svg", "/stickers/nature_flower.svg",
    "/stickers/nature_moon.svg", "/stickers/nature_leaf.svg", "/stickers/nature_fire.svg", "/stickers/nature_wave.svg",
  ] },
  { id: "builtin_wild", title: "Лесные звери", emoji: "🦊", stickers: [
    "/stickers/wild_fox.svg", "/stickers/wild_bear.svg", "/stickers/wild_panda.svg", "/stickers/wild_frog.svg",
    "/stickers/wild_owl.svg", "/stickers/wild_bunny.svg", "/stickers/wild_unicorn.svg", "/stickers/wild_koala.svg",
  ] },
  /* Готовые анимированные эмодзи-стикеры Lottie (Google Noto Animated Emoji, CC BY 4.0). */
  { id: "builtin_lottie_winter", title: "Lottie · Зима и праздник", emoji: "❄️", stickers: [
    "/stickers/lottie/snowman-with-snow.json", "/stickers/lottie/snowman.json", "/stickers/lottie/snowflake.json",
    "/stickers/lottie/evergreen-tree.json", "/stickers/lottie/wrapped-gift.json", "/stickers/lottie/star.json",
    "/stickers/lottie/sparkles.json", "/stickers/lottie/bell.json",
  ] },
  { id: "builtin_lottie_cats", title: "Lottie · Котики", emoji: "🐱", stickers: [
    "/stickers/lottie/smiley-cat.json", "/stickers/lottie/heart-eyes-cat.json", "/stickers/lottie/joy-cat.json",
    "/stickers/lottie/pouting-cat.json", "/stickers/lottie/kissing-cat.json", "/stickers/lottie/crying-cat-face.json",
    "/stickers/lottie/smile-cat.json", "/stickers/lottie/scream-cat.json",
  ] },
  { id: "builtin_lottie_wild", title: "Lottie · Звери", emoji: "🦊", stickers: [
    "/stickers/lottie/fox-face.json", "/stickers/lottie/bear-face.json", "/stickers/lottie/panda.json",
    "/stickers/lottie/frog.json", "/stickers/lottie/owl.json", "/stickers/lottie/rabbit.json",
    "/stickers/lottie/unicorn.json", "/stickers/lottie/dog.json",
  ] },
  { id: "builtin_lottie_moods", title: "Lottie · Настроения", emoji: "😊", stickers: [
    "/stickers/lottie/grinning.json", "/stickers/lottie/joy.json", "/stickers/lottie/heart-eyes.json",
    "/stickers/lottie/star-struck.json", "/stickers/lottie/partying-face.json", "/stickers/lottie/sunglasses-face.json",
    "/stickers/lottie/sad.json", "/stickers/lottie/angry.json",
  ] },
  { id: "builtin_lottie_love", title: "Lottie · Любовь", emoji: "❤️", stickers: [
    "/stickers/lottie/heart.json", "/stickers/lottie/red-heart.json", "/stickers/lottie/beating-heart.json",
    "/stickers/lottie/sparkling-heart.json", "/stickers/lottie/revolving-hearts.json", "/stickers/lottie/two-hearts.json",
    "/stickers/lottie/heart-face.json", "/stickers/lottie/heart-hands.json",
  ] },
  { id: "builtin_lottie_food", title: "Lottie · Еда", emoji: "🍕", stickers: [
    "/stickers/lottie/pizza.json", "/stickers/lottie/hamburger.json", "/stickers/lottie/doughnut.json",
    "/stickers/lottie/soft-ice-cream.json", "/stickers/lottie/ice-cream.json", "/stickers/lottie/taco.json",
    "/stickers/lottie/birthday-cake.json", "/stickers/lottie/teacup-without-handle.json",
  ] },
  { id: "builtin_lottie_party", title: "Lottie · Вечеринка", emoji: "🎉", stickers: [
    "/stickers/lottie/party-popper.json", "/stickers/lottie/clinking-glasses.json", "/stickers/lottie/confetti-ball.json",
    "/stickers/lottie/balloon.json", "/stickers/lottie/fireworks.json", "/stickers/lottie/mirror-ball.json",
    "/stickers/lottie/musical-notes.json", "/stickers/lottie/heart-box.json",
  ] },
  { id: "builtin_lottie_nature", title: "Lottie · Природа", emoji: "🌿", stickers: [
    "/stickers/lottie/sun-with-face.json", "/stickers/lottie/rainbow.json", "/stickers/lottie/cloud.json",
    "/stickers/lottie/rain-cloud.json", "/stickers/lottie/sunrise.json", "/stickers/lottie/sunset.json",
    "/stickers/lottie/rose.json", "/stickers/lottie/maple-leaf.json",
  ] },
];

const IMAGE_STICKERS = new Set(STICKER_PACKS.flatMap((p) => p.stickers).filter((s) => s.startsWith("/stickers/") && !s.endsWith(".json")));
const LOTTIE_STICKERS = new Set(STICKER_PACKS.flatMap((p) => p.stickers).filter((s) => s.startsWith("/stickers/lottie/") && s.endsWith(".json")));

/** Возвращает путь к картинке только для встроенных стикеров — чужой URL из сообщения не рендерится. */
export function stickerImageSrc(value: string | null | undefined): string | null {
  return value && IMAGE_STICKERS.has(value) ? value : null;
}
/** Возвращает путь к Lottie-анимации только для встроенных стикеров. */
export function stickerLottieSrc(value: string | null | undefined): string | null {
  return value && LOTTIE_STICKERS.has(value) ? value : null;
}
export function stickerPreviewText(value: string | null | undefined): string {
  if (!value) return __t("Стикер");
  return stickerImageSrc(value) || stickerLottieSrc(value) ? __t("Стикер") : value;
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

const SVG_ANIMS: Record<string, keyof typeof STICKER_ANIM_CLASSES> = {
  "snowman.svg": "sway", "gingerbread.svg": "hop", "gift.svg": "shake", "tree.svg": "sway",
  "snowflake.svg": "spin", "penguin.svg": "waddle", "bell.svg": "ring", "candycane.svg": "bob",
  "santa.svg": "laugh", "deer.svg": "hop", "sleigh.svg": "wobble", "snowglobe.svg": "spin",
  "candle.svg": "flicker", "star.svg": "twinkle", "garland.svg": "sway", "mittens.svg": "wobble",
  "cocoa.svg": "pulse", "elf.svg": "bounce", "fireworks.svg": "twinkle", "ornament.svg": "sway",
  "cat_hello.svg": "nod", "cat_love.svg": "heartbeat", "cat_sleep.svg": "pulse", "cat_happy.svg": "bounce",
  "cat_angry.svg": "shake", "cat_cry.svg": "wobble", "cat_dance.svg": "sway", "cat_fish.svg": "hop",
  "dog_happy.svg": "bounce", "dog_bark.svg": "laugh", "dog_sleep.svg": "pulse", "dog_love.svg": "heartbeat",
  "dog_ball.svg": "hop", "dog_bone.svg": "shake", "dog_sad.svg": "wobble", "dog_party.svg": "sway",
  "mood_happy.svg": "bounce", "mood_laugh.svg": "laugh", "mood_love.svg": "heartbeat", "mood_wow.svg": "pulse",
  "mood_sad.svg": "wobble", "mood_angry.svg": "shake", "mood_cool.svg": "nod", "mood_party.svg": "sway",
  "food_pizza.svg": "wobble", "food_burger.svg": "pulse", "food_donut.svg": "spin", "food_coffee.svg": "sway",
  "food_icecream.svg": "bounce", "food_sushi.svg": "wobble", "food_taco.svg": "shake", "food_cake.svg": "hop",
  "love_heart.svg": "heartbeat", "love_heartpair.svg": "heartbeat", "love_letter.svg": "pulse", "love_gift.svg": "shake",
  "love_rose.svg": "sway", "love_kiss.svg": "pulse", "love_cup.svg": "heartbeat", "love_sparkle.svg": "twinkle",
  "party_balloon.svg": "sway", "party_confetti.svg": "confetti", "party_cake2.svg": "pulse", "party_champagne.svg": "wobble",
  "party_disco.svg": "spin", "party_hat.svg": "bounce", "party_popper.svg": "confetti", "party_music.svg": "sway",
  "party_firework2.svg": "twinkle",
  "nature_sun.svg": "spin", "nature_rainbow.svg": "sway", "nature_cloud.svg": "bob", "nature_flower.svg": "sway",
  "nature_moon.svg": "pulse", "nature_leaf.svg": "wobble", "nature_fire.svg": "flicker", "nature_wave.svg": "sway",
  "wild_fox.svg": "bounce", "wild_bear.svg": "sway", "wild_panda.svg": "nod", "wild_frog.svg": "hop",
  "wild_owl.svg": "bob", "wild_bunny.svg": "hop", "wild_unicorn.svg": "bounce", "wild_koala.svg": "sway",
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
    if (value.endsWith(".json")) return STICKER_ANIM_CLASSES.bounce;
    const file = value.split("/").pop() || "";
    return STICKER_ANIM_CLASSES[SVG_ANIMS[file] || "bounce"];
  }
  if (SPECIAL_EMOJI_ANIMS[value]) return STICKER_ANIM_CLASSES[SPECIAL_EMOJI_ANIMS[value]];
  const pack = STICKER_PACKS.find((p) => p.stickers.includes(value));
  if (pack) {
    const keys = PACK_ANIM_KEYS[pack.id] || ["bounce", "wobble", "pulse", "sway"];
    const code = Array.from(value).reduce((sum, ch) => sum + (ch.codePointAt(0) || 0), 0);
    return STICKER_ANIM_CLASSES[keys[code % keys.length]];
  }
  /* Обычные эмодзи вне наборов: стабильно разнообразная анимация по кодовой точке. */
  if (!/^https?:/i.test(value)) {
    const keys = Object.keys(STICKER_ANIM_CLASSES) as Array<keyof typeof STICKER_ANIM_CLASSES>;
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
  return out.slice(0, 420);
}
