import { describe, it, expect } from "vitest";
import { applyRichFormat, tokenizeRichText, richToPlain } from "../lib/richText";

describe("форматирование текста сообщения", () => {
  it("оборачивает выделение маркерами и возвращает новое выделение", () => {
    expect(applyRichFormat("привет мир", 0, 6, "bold")).toEqual({ text: "**привет** мир", selectionStart: 2, selectionEnd: 8 });
    expect(applyRichFormat("abc", 1, 2, "italic")).toEqual({ text: "a*b*c", selectionStart: 2, selectionEnd: 3 });
    expect(applyRichFormat("abc", 0, 3, "serif")).toEqual({ text: "{font:serif}abc{/font}", selectionStart: 12, selectionEnd: 15 });
    expect(applyRichFormat("сайт", 0, 4, "link", "example.com").text).toBe("[сайт](https://example.com/)");
    expect(applyRichFormat("сайт", 0, 4, "link", "javascript:alert(1)").text).toBe("сайт");
    expect(applyRichFormat("abc", 2, 2, "bold").text).toBe("abc");
  });

  it("разбирает вложенные стили, ссылки и шрифты", () => {
    const nodes = tokenizeRichText("**жирный** и [ссылка](https://example.com) {font:serif}серif{/font}");
    expect(nodes.map((n) => n.type)).toEqual(["bold", "text", "link", "text", "serif"]);
    expect(nodes[0].children?.[0]?.text).toBe("жирный");
    expect(nodes[2].href).toContain("https://example.com");
    expect(richToPlain("**a** *b* [c](https://x.ru)")).toBe("a b c");
    expect(tokenizeRichText("2 * 3 * 4").some((n) => n.type === "italic")).toBe(true);
  });
});
