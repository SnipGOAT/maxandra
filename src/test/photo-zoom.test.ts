import { describe, it, expect } from "vitest";
import { clampZoom, toggleZoom, zoomAround, clampPan } from "../lib/photoZoom";

describe("зум фото в лайтбоксе", () => {
  it("ограничивает масштаб и переключает двойным тапом", () => {
    expect(clampZoom(0.2)).toBe(1);
    expect(clampZoom(9)).toBe(5);
    expect(toggleZoom(1)).toBe(2.5);
    expect(toggleZoom(2.5)).toBe(1);
  });
  it("масштабирует вокруг точки и ограничивает панораму", () => {
    const z = zoomAround(1, 0, 0, 2, 100, -50);
    expect(z.scale).toBe(2);
    expect(z.tx).toBe(100);
    expect(z.ty).toBe(-50);
    expect(clampPan(999, -999, 2, 400, 600)).toEqual({ tx: 200, ty: -300 });
    expect(clampPan(100, 100, 1, 400, 600)).toEqual({ tx: 0, ty: 0 });
  });
});
