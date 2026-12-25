import { useSyncExternalStore } from "react";

/** Тонкая настройка энергосбережения: каждый флаг отключает свой класс анимаций. */
export const ENERGY_KEYS = [
  "stickersPanel",
  "stickersChat",
  "emojiPanel",
  "emojiReactions",
  "emojiMessages",
  "emojiStatuses",
  "chatWallpapers",
  "chatSpoiler",
  "chatMessageEffects",
  "chatAnimatedAvatars",
  "calls",
  "interfaceAnimations",
] as const;

export type EnergySavingKey = (typeof ENERGY_KEYS)[number];
export type EnergySavingPrefs = Record<EnergySavingKey, boolean>;

export const DEFAULT_ENERGY_SAVING: EnergySavingPrefs = {
  stickersPanel: true,
  stickersChat: true,
  emojiPanel: true,
  emojiReactions: true,
  emojiMessages: true,
  emojiStatuses: true,
  chatWallpapers: true,
  chatSpoiler: true,
  chatMessageEffects: true,
  chatAnimatedAvatars: true,
  calls: true,
  interfaceAnimations: true,
};

/** dataset-ключи на <html> (camelCase → data-energy-*). */
export const ENERGY_DATA_ATTR: Record<EnergySavingKey, string> = {
  stickersPanel: "energyStickersPanel",
  stickersChat: "energyStickersChat",
  emojiPanel: "energyEmojiPanel",
  emojiReactions: "energyEmojiReactions",
  emojiMessages: "energyEmojiMessages",
  emojiStatuses: "energyEmojiStatuses",
  chatWallpapers: "energyChatWallpapers",
  chatSpoiler: "energyChatSpoiler",
  chatMessageEffects: "energyChatMessageEffects",
  chatAnimatedAvatars: "energyChatAnimatedAvatars",
  calls: "energyCalls",
  interfaceAnimations: "energyInterface",
};

export function normalizeEnergySaving(value: unknown): EnergySavingPrefs {
  const src = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  const out = { ...DEFAULT_ENERGY_SAVING };
  if (!src) return out;
  for (const key of ENERGY_KEYS) {
    if (typeof src[key] === "boolean") out[key] = src[key] as boolean;
  }
  return out;
}

let snapshot: EnergySavingPrefs = { ...DEFAULT_ENERGY_SAVING };
const listeners = new Set<() => void>();

function sameEnergy(a: EnergySavingPrefs, b: EnergySavingPrefs): boolean {
  return ENERGY_KEYS.every((key) => a[key] === b[key]);
}

export function setEnergySavingSnapshot(next: EnergySavingPrefs): void {
  if (sameEnergy(snapshot, next)) return;
  snapshot = next;
  listeners.forEach((fn) => fn());
}

export function subscribeEnergySaving(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getEnergySavingSnapshot(): EnergySavingPrefs {
  return snapshot;
}

/** Записывает снимок и data-атрибуты на корневой элемент (CSS-гейты анимаций). */
export function applyEnergySavingDom(root: HTMLElement, prefs: EnergySavingPrefs): void {
  const normalized = normalizeEnergySaving(prefs);
  setEnergySavingSnapshot(normalized);
  for (const key of ENERGY_KEYS) {
    root.dataset[ENERGY_DATA_ATTR[key]] = normalized[key] ? "1" : "0";
  }
}

export function useEnergyEnabled(key: EnergySavingKey): boolean {
  return useSyncExternalStore(
    subscribeEnergySaving,
    () => snapshot[key],
    () => DEFAULT_ENERGY_SAVING[key],
  );
}
