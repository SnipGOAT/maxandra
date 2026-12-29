import { describe, it, expect } from "vitest";
import { buildPhotoFilter, clampCrop, cropForAspect, cropNormRatio, cropPixelRect, DEFAULT_ADJUSTMENTS } from "../lib/photoEditor";

describe("редактор фото: кроп и фильтры", () => {
  it("строит CSS-фильтр с коррекцией и пресетом", () => {
    expect(buildPhotoFilter(DEFAULT_ADJUSTMENTS, "none")).toBe("brightness(1.000) contrast(1.000) saturate(1.000)");
    expect(buildPhotoFilter({ brightness: 1.2, contrast: 1.1, saturation: 0.8 }, "mono")).toContain("grayscale(1)");
    expect(buildPhotoFilter({ brightness: 9, contrast: 9, saturation: 9 }, "warm")).toContain("brightness(1.800)");
    expect(buildPhotoFilter(DEFAULT_ADJUSTMENTS, "vintage")).toContain("sepia(0.42)");
  });

  it("вычисляет центрированный кроп под соотношение сторон и пиксели", () => {
    const c = cropForAspect(1, 1600, 900);
    expect(c.h).toBe(1);
    expect(c.w).toBeCloseTo(900 / 1600, 5);
    expect(c.x).toBeCloseTo((1 - 900 / 1600) / 2, 5);
    expect(cropForAspect(1, 600, 800)).toMatchObject({ x: 0, w: 1 });
    expect(cropNormRatio(1, 1600, 900)).toBeCloseTo(900 / 1600, 5);
    expect(cropPixelRect({ x: 0.25, y: 0.5, w: 0.5, h: 0.25 }, 800, 400)).toEqual({ sx: 200, sy: 200, sw: 400, sh: 100 });
    expect(clampCrop({ x: -1, y: 0.9, w: 2, h: 0.5 })).toEqual({ x: 0, y: 0.5, w: 1, h: 0.5 });
  });
});
