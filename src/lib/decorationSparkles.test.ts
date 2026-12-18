import { describe, expect, it } from "vitest";
import { addSpark, SPARK_SLOTS, sparkOpacity, type DecorationSpark } from "./decorationSparkles";

describe("decorationSparkles", () => {
  it("fills a fixed ring buffer and overwrites the oldest spark", () => {
    const sparks: Array<DecorationSpark | null> = Array.from({ length: SPARK_SLOTS }, () => null);
    for (let i = 0; i < SPARK_SLOTS + 1; i++) addSpark(sparks, i, i * 2, 1000 + i, 400);
    expect(sparks.filter(Boolean)).toHaveLength(SPARK_SLOTS);
    expect(sparks.some((spark) => spark?.x === 0)).toBe(false);
    expect(sparks.some((spark) => spark?.x === SPARK_SLOTS)).toBe(true);
    expect(sparks.every((spark) => spark?.kind === "frost" || spark?.kind === "ember")).toBe(true);
  });

  it("fades opacity smoothly from one to zero over its lifetime", () => {
    const spark: DecorationSpark = { x: 0, y: 0, born: 100, life: 400, kind: "frost" };
    expect(sparkOpacity(spark, 50)).toBe(0);
    expect(sparkOpacity(spark, 100)).toBe(1);
    expect(sparkOpacity(spark, 300)).toBeCloseTo(0.25, 6);
    expect(sparkOpacity(spark, 500)).toBe(0);
    expect(sparkOpacity(spark, 900)).toBe(0);
  });
});
