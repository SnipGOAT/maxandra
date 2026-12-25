import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { STICKER_PACKS, pickerStickers, stickerImageSrc, stickerLottieSrc, stickerPreviewText, stickerAnimationClass } from "../lib/stickers";

describe("built-in stickers", () => {
  it("includes a large diverse built-in library and every referenced asset exists", () => {
    const svgStickers = STICKER_PACKS.flatMap((p) => p.stickers).filter((s) => s.startsWith("/stickers/"));
    expect(svgStickers.length).toBeGreaterThanOrEqual(80);
    expect(STICKER_PACKS.length).toBeGreaterThanOrEqual(12);
    expect(new Set(svgStickers).size).toBe(svgStickers.length);
    for (const src of svgStickers) {
      expect(existsSync(join(process.cwd(), "public", src)), src).toBe(true);
    }
    const winter = STICKER_PACKS.find((p) => p.id === "builtin_winter");
    expect(winter!.stickers.length).toBeGreaterThanOrEqual(20);
  });

  it("includes several non-New-Year themed SVG packs", () => {
    for (const id of ["builtin_cats", "builtin_dogs", "builtin_moods", "builtin_food_art", "builtin_party", "builtin_nature", "builtin_wild"]) {
      const pack = STICKER_PACKS.find((p) => p.id === id);
      expect(pack, id).toBeTruthy();
      expect(pack!.stickers.length, id).toBeGreaterThanOrEqual(8);
    }
  });

  it("ships ready animated Lottie stickers from Noto Animated Emoji and resolves only bundled paths", () => {
    const lottie = STICKER_PACKS.flatMap((p) => p.stickers).filter((s) => s.endsWith(".json"));
    expect(new Set(lottie).size).toBeGreaterThanOrEqual(56);
    for (const src of new Set(lottie)) {
      const file = join(process.cwd(), "public", src);
      expect(existsSync(file), src).toBe(true);
      const anim = JSON.parse(readFileSync(file, "utf8")) as { layers?: unknown[] };
      expect(Array.isArray(anim.layers) && anim.layers.length > 0, src).toBe(true);
      expect(stickerLottieSrc(src)).toBe(src);
      expect(stickerPreviewText(src)).toBe("Стикер");
    }
    expect(stickerLottieSrc("https://evil.example/a.json")).toBeNull();
    expect(stickerLottieSrc("/stickers/lottie/not-bundled.json")).toBeNull();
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

  it("assigns every sticker an animation action and falls back safely", () => {
    expect(stickerAnimationClass("/stickers/snowflake.svg")).toBe("sticker-anim-spin");
    expect(stickerAnimationClass("/stickers/bell.svg")).toBe("sticker-anim-ring");
    expect(stickerAnimationClass("❤️")).toBe("sticker-anim-heartbeat");
    expect(stickerAnimationClass("🍕")).toMatch(/^sticker-anim-/);
    expect(stickerAnimationClass("https://evil.example/a.png")).toBe("sticker-anim-bounce");
    for (const pack of STICKER_PACKS) {
      for (const sticker of pack.stickers) {
        expect(stickerAnimationClass(sticker), sticker).toMatch(/^sticker-anim-[a-z]+$/);
      }
    }
  });
});
