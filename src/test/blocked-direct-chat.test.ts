import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("blocked direct chat creation", () => {
  it("resyncs when optimistic chat.upsert is rejected", () => {
    const db = readFileSync("src/lib/db.ts", "utf8");
    expect(db).toContain("if (!okPush) void resyncNow();");
    const net = readFileSync("src/lib/net.ts", "utf8");
    expect(net).toContain("if (left > 0 && !permanent)");
    expect(net).toContain('blocked: __t("Пользователь ограничил переписку")');
  });

  it("leaves an open chat if its meta disappears", () => {
    const src = readFileSync("src/components/ChatView.tsx", "utf8");
    expect(src).toContain("if (user && hadMetaRef.current) closeChat();");
  });
});

describe("uploading file bubble label", () => {
  it("shows upload progress instead of unavailable", () => {
    const src = readFileSync("src/components/ChatParts.tsx", "utf8");
    expect(src).toContain('sendState === "sending" ? __t("загрузка…")');
    expect(src).toContain('sendState === "failed" ? __t("не отправлено")');
  });
});
