import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("touch long-press message menu", () => {
  it("reads currentTarget before the timer and suppresses the trailing click", () => {
    const src = readFileSync("src/components/ChatParts.tsx", "utf8");
    const idx = src.indexOf("longPress.current = window.setTimeout");
    expect(idx).toBeGreaterThan(0);
    const block = src.slice(idx, idx + 1200);
    expect(block).toContain("const r = el.getBoundingClientRect()");
    expect(block).not.toContain("e.currentTarget");
    expect(block).toContain('addEventListener("click", suppress, true)');
  });
});
