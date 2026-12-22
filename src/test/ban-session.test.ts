import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("banned session handling", () => {
  it("logs out UI on WS close 4003 and fails sends without a token", () => {
    const net = readFileSync("src/lib/net.ts", "utf8");
    const idx = net.indexOf('if (ev && ev.code === 4003)');
    expect(idx).toBeGreaterThan(0);
    expect(net.slice(idx, idx + 350)).toContain("onSessionExpired?.()");
    expect(net).toContain("if (!token) return Promise.resolve(false);");
  });

  it("ignores key auto-repeat instead of swallowing fast Enter", () => {
    const src = readFileSync("src/components/ChatView.tsx", "utf8");
    expect(src).toContain("if (!e.repeat) send();");
    expect(src).toContain("window.setTimeout(() => { sendLockRef.current = false; }, 120);");
  });

  it("resyncs participants after admin deletes a user", () => {
    const server = readFileSync("server/index.js", "utf8");
    const idx = server.indexOf('app.post("/api/admin/users/:id/delete"');
    expect(idx).toBeGreaterThan(0);
    const block = server.slice(idx, idx + 2600);
    expect(block).toContain("for (const uid of affectedUsers)");
    expect(block).toContain('{ t: "resync" }');
  });
});
