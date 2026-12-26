import { describe, expect, it } from "vitest";
import { mergePrefs, DEFAULT_PREFS, type Prefs } from "./db";

describe("mergePrefs", () => {
  it("сохраняет пользовательские reducedMotion и bgMotion", () => {
    const merged = mergePrefs(DEFAULT_PREFS, {
      reducedMotion: true,
      bgMotion: "off",
    } as Partial<Prefs>);
    expect(merged.reducedMotion).toBe(true);
    expect(merged.bgMotion).toBe("off");
  });

  it("оставляет дефолты для отсутствующих полей", () => {
    const merged = mergePrefs(DEFAULT_PREFS, { themeMode: "sunset" } as Partial<Prefs>);
    expect(merged.reducedMotion).toBe(false);
    expect(merged.bgMotion).toBe("lively");
    expect(merged.themeMode).toBe("sunset");
  });

  it("объединяет вложенные hotkeys, не теряя остальные", () => {
    const merged = mergePrefs(DEFAULT_PREFS, { hotkeys: { help: "Ctrl+J" } } as unknown as Partial<Prefs>);
    expect(merged.hotkeys.help).toBe("Ctrl+J");
    expect(merged.hotkeys.settings).toBe(DEFAULT_PREFS.hotkeys.settings);
  });

  it("нормализует energySaving, сохраняя остальные флаги", () => {
    const merged = mergePrefs(DEFAULT_PREFS, { energySaving: { interfaceAnimations: false } } as unknown as Partial<Prefs>);
    expect(merged.energySaving.interfaceAnimations).toBe(false);
    expect(merged.energySaving.calls).toBe(true);
  });
});
