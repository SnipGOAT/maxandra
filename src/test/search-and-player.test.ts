import { describe, expect, it } from "vitest";
import { snippetAroundMatch, splitHighlightParts, textMatches } from "../lib/search";
import { globalPlayer } from "../lib/globalPlayer";

describe("search helpers", () => {
  it("highlights matches case-insensitively including Cyrillic", () => {
    const parts = splitHighlightParts("Привет, МИР и мир", "мир");
    expect(parts.filter((p) => p.match).map((p) => p.text)).toEqual(["МИР", "мир"]);
    expect(parts.map((p) => p.text).join("")).toBe("Привет, МИР и мир");
    expect(splitHighlightParts("", "x")).toEqual([]);
    expect(splitHighlightParts("текст", "  ")).toEqual([{ text: "текст", match: false }]);
  });

  it("cuts a readable snippet around the match", () => {
    const long = "начало " + "а".repeat(80) + " НужноеСлово " + "б".repeat(80) + " конец";
    const snippet = snippetAroundMatch(long, "нужноеслово", 50, 10);
    expect(snippet).toContain("НужноеСлово");
    expect(snippet.startsWith("…")).toBe(true);
    expect(snippet.endsWith("…")).toBe(true);
    expect(textMatches("Привет", "прив")).toBe(true);
    expect(textMatches("Привет", "мир")).toBe(false);
    expect(textMatches(null, "")).toBe(true);
  });
});

describe("global player repeat cycle", () => {
  it("cycles off → all → one → off", () => {
    expect(globalPlayer.getState().repeatMode).toBe("off");
    globalPlayer.toggleRepeat();
    expect(globalPlayer.getState().repeatMode).toBe("all");
    globalPlayer.toggleRepeat();
    expect(globalPlayer.getState().repeatMode).toBe("one");
    globalPlayer.toggleRepeat();
    expect(globalPlayer.getState().repeatMode).toBe("off");
  });
});
