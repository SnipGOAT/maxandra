import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("CallUI accessibility", () => {
  it("labels every call control button", () => {
    const src = readFileSync("src/components/CallUI.tsx", "utf8");
    expect(src).toContain('title="Отклонить звонок"');
    expect(src).toContain('aria-label="Отклонить звонок"');
    expect(src).toContain('title="Принять звонок"');
    expect(src).toContain('aria-label="Принять звонок"');
    expect(src).toContain('muted ? "Включить микрофон" : "Выключить микрофон"');
    expect(src).toContain('videoOff ? "Включить камеру" : "Выключить камеру"');
  });
});
