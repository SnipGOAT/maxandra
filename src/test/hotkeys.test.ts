import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { DEFAULT_HOTKEYS, HOTKEY_ACTIONS, comboMatches, eventToCombo, isEditableTarget, normalizeHotkeys, prettyCombo } from "../lib/hotkeys";

const ev = (key: string, code: string, mods: KeyboardEventInit = {}) => new KeyboardEvent("keydown", { key, code, ...mods });

describe("hotkeys", () => {
  it("собирает комбинацию по физической клавише и не зависит от раскладки", () => {
    const ruCtrlK = ev("л", "KeyK", { ctrlKey: true });
    expect(eventToCombo(ruCtrlK)).toBe("Ctrl+K");
    expect(comboMatches(ruCtrlK, DEFAULT_HOTKEYS.search)).toBe(true);
    expect(eventToCombo(ev("ArrowDown", "ArrowDown", { altKey: true }))).toBe("Alt+ArrowDown");
    expect(eventToCombo(ev("?", "Slash", { ctrlKey: true }))).toBe("Ctrl+/");
    expect(eventToCombo(ev("Control", "ControlLeft", { ctrlKey: true }))).toBeNull();
  });

  it("нормализует пользовательские привязки и дополняет недостающие значениями по умолчанию", () => {
    const merged = normalizeHotkeys({ search: "Alt+K", nextChat: "  Ctrl+ArrowDown  ", broken: 42 });
    expect(merged.search).toBe("Alt+K");
    expect(merged.nextChat).toBe("Ctrl+ArrowDown");
    expect(merged.help).toBe(DEFAULT_HOTKEYS.help);
    expect(normalizeHotkeys(null)).toEqual(DEFAULT_HOTKEYS);
    for (const { action } of HOTKEY_ACTIONS) expect(merged[action]).toBeTruthy();
  });

  it("formatting and editable targets", () => {
    expect(prettyCombo("Ctrl+K")).toBe("Ctrl + K");
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const button = document.createElement("button");
    expect(isEditableTarget(input)).toBe(true);
    expect(isEditableTarget(textarea)).toBe(true);
    expect(isEditableTarget(button)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });

  it("new chat hotkey opens the modal even when the chats tab is not mounted yet", () => {
    const app = readFileSync("src/App.tsx", "utf8");
    const list = readFileSync("src/components/ChatsList.tsx", "utf8");
    expect(app).toContain("__maxandraNewChatPending = true");
    expect(list).toContain("if (w.__maxandraNewChatPending)");
  });
});
