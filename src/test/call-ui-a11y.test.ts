import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("CallUI accessibility", () => {
  it("labels every call control button", () => {
    const src = readFileSync("src/components/CallUI.tsx", "utf8");
    expect(src).toContain('title={__t("Отклонить звонок")}');
    expect(src).toContain('aria-label={__t("Отклонить звонок")}');
    expect(src).toContain('title={__t("Принять звонок")}');
    expect(src).toContain('aria-label={__t("Принять звонок")}');
    expect(src).toContain('muted ? __t("Включить микрофон") : __t("Выключить микрофон")');
    expect(src).toContain('videoOff ? __t("Включить камеру") : __t("Выключить камеру")');
  });
});
