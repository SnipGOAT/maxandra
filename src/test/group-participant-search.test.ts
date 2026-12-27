import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("group participant search", () => {
  it("lets users search for participants directly in the group tab", () => {
    const src = readFileSync("src/components/ChatsList.tsx", "utf8");
    const groupStart = src.indexOf("Название группы");
    expect(groupStart).toBeGreaterThan(0);
    const block = src.slice(groupStart, groupStart + 1800);
    expect(block).toContain('placeholder={__t("Поиск участников по имени или логину")}');
    expect(block).toContain("value={query}");
  });
});
