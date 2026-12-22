import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("call redial", () => {
  it("clears the ended auto-close timer on a new call state", () => {
    const src = readFileSync("src/components/CallUI.tsx", "utf8");
    const idx = src.indexOf('ev.state === "ended"');
    expect(idx).toBeGreaterThan(0);
    const before = src.slice(Math.max(0, idx - 500), idx);
    expect(before).toContain("window.clearTimeout(endedTimeoutRef.current)");
    expect(before).toContain("endedTimeoutRef.current = null");
  });

  it("releases the call button right after startCall settles", () => {
    const src = readFileSync("src/components/ChatView.tsx", "utf8");
    expect(src).toContain("}).finally(() => setCalling(false));");
    expect(src).not.toContain("setTimeout(() => setCalling(false), 2000)");
  });
});
