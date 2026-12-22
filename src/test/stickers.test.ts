import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { STICKER_PACKS, pickerStickers, stickerImageSrc, stickerPreviewText } from "../lib/stickers";

describe("built-in stickers", () => {
  it("includes an image pack and every referenced asset exists", () => {
    const winter = STICKER_PACKS.find((p) => p.id === "builtin_winter");
    expect(winter).toBeTruthy();
    const images = winter!.stickers.filter((s) => s.startsWith("/stickers/"));
    expect(images.length).toBeGreaterThanOrEqual(6);
    for (const src of images) {
      expect(existsSync(join(process.cwd(), "public", src)), src).toBe(true);
    }
  });

  it("only resolves built-in image stickers and keeps previews human-readable", () => {
    expect(stickerImageSrc("/stickers/snowman.svg")).toBe("/stickers/snowman.svg");
    expect(stickerImageSrc("https://evil.example/x.svg")).toBeNull();
    expect(stickerImageSrc("/stickers/not-built-in.svg")).toBeNull();
    expect(stickerImageSrc("😀")).toBeNull();
    expect(stickerPreviewText("/stickers/snowman.svg")).toBe("Стикер");
    expect(stickerPreviewText("😀")).toBe("😀");
  });

  it("puts winter stickers into the chat picker", () => {
    expect(pickerStickers()).toContain("/stickers/snowman.svg");
  });
});
