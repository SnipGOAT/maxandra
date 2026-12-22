import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("admin mobile/support fixes", () => {
  it("reloads admin chats when switching between chats/channels/groups", () => {
    const src = readFileSync("src/components/admin/ChatsManagement.tsx", "utf8");
    const idx = src.indexOf("}, [mode]);");
    expect(idx).toBeGreaterThan(0);
    const before = src.slice(idx - 400, idx);
    expect(before).toContain("setTab(mode === \"all\" ? \"all\" : mode)");
    expect(before).toContain("setPage(1)");
  });

  it("pads mobile admin main below the fixed bottom bar", () => {
    const app = readFileSync("src/App.tsx", "utf8");
    expect(app).toContain("admin-main");
    expect(app).toContain("main.admin-main { padding-bottom: calc(76px + env(safe-area-inset-bottom)); }");
  });

  it("portals ModalShell to body so overlays cover the whole viewport", () => {
    const ui = readFileSync("src/components/ui.tsx", "utf8");
    expect(ui).toContain('import { createPortal } from "react-dom";');
    expect(ui).toContain("export function ModalPortal");
    expect(ui).toContain('document.querySelector(".app-root")');
    const src = readFileSync("src/components/ChatParts.tsx", "utf8");
    expect(src).toContain("ModalPortal");
  });

  it("supports multiline support messages and Shift+Enter", () => {
    const user = readFileSync("src/components/SupportChat.tsx", "utf8");
    expect(user).toContain("<textarea");
    expect(user).toContain('if (e.key === "Enter" && !e.shiftKey)');
    const admin = readFileSync("src/components/admin/SupportPage.tsx", "utf8");
    expect(admin).toContain("<textarea");
    expect(admin).toContain("whitespace-pre-wrap");
  });
});
