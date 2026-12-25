import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  DEFAULT_ENERGY_SAVING,
  ENERGY_DATA_ATTR,
  ENERGY_KEYS,
  applyEnergySavingDom,
  getEnergySavingSnapshot,
  normalizeEnergySaving,
  setEnergySavingSnapshot,
} from "../lib/energySaving";

describe("energy saving preferences", () => {
  it("defaults every animation group to on and normalizes partial/foreign input", () => {
    expect(Object.values(DEFAULT_ENERGY_SAVING).every(Boolean)).toBe(true);
    expect(ENERGY_KEYS).toHaveLength(12);
    expect(new Set(ENERGY_KEYS).size).toBe(12);

    const normalized = normalizeEnergySaving({
      stickersChat: false,
      chatWallpapers: false,
      calls: "no",
      unknownKey: false,
    });
    expect(normalized.stickersChat).toBe(false);
    expect(normalized.chatWallpapers).toBe(false);
    expect(normalized.calls).toBe(true);
    expect(normalizeEnergySaving(null)).toEqual(DEFAULT_ENERGY_SAVING);
  });

  it("applies data attributes and stores a snapshot", () => {
    const dataset: Record<string, string> = {};
    const root = { dataset } as unknown as HTMLElement;
    const pref = normalizeEnergySaving({ emojiReactions: false, interfaceAnimations: false });
    applyEnergySavingDom(root, pref);
    for (const key of ENERGY_KEYS) {
      expect(dataset[ENERGY_DATA_ATTR[key]]).toBe(pref[key] ? "1" : "0");
    }
    expect(getEnergySavingSnapshot().emojiReactions).toBe(false);
    expect(getEnergySavingSnapshot().interfaceAnimations).toBe(false);
    setEnergySavingSnapshot({ ...DEFAULT_ENERGY_SAVING });
  });

  it("gates every animation group in CSS and exposes the screenshot-like modal sections", () => {
    const css = readFileSync("src/index.css", "utf8");
    for (const key of ENERGY_KEYS) {
      if (key === "chatAnimatedAvatars") continue; // JS-хук Avatar не рендерит <video>, когда аватары отключены
      const attr = ENERGY_DATA_ATTR[key].replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
      expect(css, `CSS gate for ${key}`).toContain(`data-${attr}=`);
    }
    expect(readFileSync("src/components/ui.tsx", "utf8")).toContain('useEnergyEnabled("chatAnimatedAvatars")');
    expect(readFileSync("src/components/Stories.tsx", "utf8")).toContain('useEnergyEnabled("emojiStatuses")');
    expect(css).toContain("html[data-energy-interface=\"0\"]");
    expect(css).toContain("html[data-energy-calls=\"0\"]");
    expect(css).toContain("html[data-energy-chat-wallpapers=\"1\"]");

    const modal = readFileSync("src/components/EnergySavingModal.tsx", "utf8");
    for (const title of ["Анимация стикеров", "Анимация эмодзи", "Анимации в чатах", "Анимации звонков", "Анимации интерфейса"]) {
      expect(modal).toContain(title);
    }
    for (const label of [
      "Автозапуск в панели", "Автозапуск в чатах", "Автозапуск в меню реакций", "Автозапуск в сообщениях",
      "Автозапуск в статусах", "Вращение обоев", "Анимация спойлера", "Эффекты сообщений",
      "Отмена", "Сохранить",
    ]) {
      expect(modal).toContain(label);
    }
  });
});
