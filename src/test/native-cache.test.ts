import { describe, it, expect } from "vitest";
import { cacheCategoryPercent, formatStorageSize, getNativeCacheStats } from "../lib/nativeCache";

describe("formatStorageSize", () => {
  it("formats zero and sub-megabyte sizes", () => {
    expect(formatStorageSize(0)).toBe("0 МБ");
    expect(formatStorageSize(512)).toBe("1 КБ");
    expect(formatStorageSize(840 * 1024)).toBe("840 КБ");
  });

  it("formats megabytes with comma decimal and without trailing ,0", () => {
    expect(formatStorageSize(2 * 1048576)).toBe("2 МБ");
    expect(formatStorageSize(Math.round(12.4 * 1048576))).toBe("12,4 МБ");
    expect(formatStorageSize(120 * 1048576)).toBe("120 МБ");
    expect(formatStorageSize(-10)).toBe("0 МБ");
  });
});

describe("cacheCategoryPercent", () => {
  it("returns rounded percents and handles empty totals", () => {
    expect(cacheCategoryPercent(25, 100)).toBe(25);
    expect(cacheCategoryPercent(1, 3)).toBe(33);
    expect(cacheCategoryPercent(0, 0)).toBe(0);
    expect(cacheCategoryPercent(10, 0)).toBe(0);
    expect(cacheCategoryPercent(10, -5)).toBe(0);
  });
});

describe("getNativeCacheStats outside native app", () => {
  it("resolves zero stats without calling native bridge", async () => {
    const stats = await getNativeCacheStats();
    expect(stats.totalBytes).toBe(0);
    expect(stats.categories.images).toEqual({ bytes: 0, count: 0 });
    expect(stats.categories.stickers).toEqual({ bytes: 0, count: 0 });
    expect(stats.categories.gifs).toEqual({ bytes: 0, count: 0 });
    expect(stats.categories.other).toEqual({ bytes: 0, count: 0 });
  });
});
