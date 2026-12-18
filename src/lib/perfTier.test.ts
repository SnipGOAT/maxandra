import { describe, expect, it } from "vitest";
import { shouldDowngradeGlass } from "./perfTier";

describe("shouldDowngradeGlass", () => {
  it("keeps glass enabled on steady 60 fps frames", () => {
    expect(shouldDowngradeGlass(Array.from({ length: 12 }, () => 16.7))).toBe(false);
  });

  it("downgrades glass when the median frame interval is slow", () => {
    expect(shouldDowngradeGlass(Array.from({ length: 12 }, () => 34))).toBe(true);
  });

  it("ignores a single spike and incomplete samples", () => {
    const samples = [...Array.from({ length: 11 }, () => 16.7), 180];
    expect(shouldDowngradeGlass(samples)).toBe(false);
    expect(shouldDowngradeGlass([16.7, 16.7, 16.7, 500, 16.7])).toBe(false);
  });

  it("filters non-finite intervals before choosing the median", () => {
    expect(shouldDowngradeGlass([Number.NaN, -1, 0, ...Array.from({ length: 10 }, () => 33)])).toBe(true);
  });
});
