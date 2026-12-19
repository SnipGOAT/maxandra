import { describe, it, expect, beforeAll } from "vitest";

let mod: {
  normalizeSearchQuery: (raw: unknown) => string;
  ftsPhraseFor: (q: string) => string | null;
};

beforeAll(async () => {
  mod = (await import("../../server/search-index.cjs")) as typeof mod;
});

describe("search-index", () => {
  it("нормализует запрос и цитирует спецсимволы FTS", () => {
    expect(mod.normalizeSearchQuery("  Привет \"Мир\"  ")).toBe("привет \"мир\"");
    expect(mod.ftsPhraseFor("привет \"мир\"")).toBe("\"привет \"\"мир\"\"\"");
  });

  it("для коротких запросов (<3 символов) не использует trigram MATCH", () => {
    expect(mod.ftsPhraseFor("пр")).toBeNull();
    expect(mod.ftsPhraseFor("abc")).toBe("\"abc\"");
  });
});
