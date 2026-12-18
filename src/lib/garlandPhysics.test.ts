import { describe, expect, it } from "vitest";
import { GARLAND_MAX_OFFSET, stepGarland, type GarlandPoint } from "./garlandPhysics";

function createPoints(width = 800): GarlandPoint[] {
  const count = 30;
  return Array.from({ length: count }, (_, i) => {
    const progress = i / (count - 1);
    const sag = Math.sin(progress * Math.PI) * 28;
    const y = 40 + sag;
    return {
      x: (i * width) / (count - 1),
      y,
      vy: 0,
      fixed: i === 0 || i === count - 1,
      targetY: y,
    };
  });
}

describe("stepGarland", () => {
  it("restores horizontal anchors and keeps bounded vertical offsets while a pointer presses the garland", () => {
    const points = createPoints();
    const anchoredX = points.map((point) => point.x);
    points[5].x += 140;

    for (let frame = 0; frame < 120; frame++) {
      stepGarland(points, {
        width: 800,
        deltaTime: 3,
        interaction: { x: 300, y: 60, active: true },
        impulse: frame < 20 ? { x: 300, y: 60, force: 10, radius: 110 } : null,
        splashOnly: false,
        calm: false,
      });

      for (let i = 0; i < points.length; i++) {
        expect(Number.isFinite(points[i].x)).toBe(true);
        expect(Number.isFinite(points[i].y)).toBe(true);
        expect(points[i].x).toBeCloseTo(anchoredX[i], 6);
        expect(Math.abs(points[i].y - points[i].targetY)).toBeLessThanOrEqual(GARLAND_MAX_OFFSET + 1e-6);
      }
    }
  });

  it("bends gently and returns to its original shape after release", () => {
    const points = createPoints();
    for (let frame = 0; frame < 60; frame++) {
      stepGarland(points, {
        width: 800,
        deltaTime: 1,
        interaction: { x: 300, y: 60, active: true },
        impulse: frame === 0 ? { x: 300, y: 60, force: 10, radius: 110 } : null,
        splashOnly: false,
        calm: false,
      });
    }
    const peakDeflection = Math.max(...points.map((point) => Math.abs(point.y - point.targetY)));
    expect(peakDeflection).toBeGreaterThan(0.5);
    expect(peakDeflection).toBeLessThanOrEqual(GARLAND_MAX_OFFSET);

    for (let frame = 0; frame < 180; frame++) {
      stepGarland(points, {
        width: 800,
        deltaTime: 1,
        interaction: null,
        impulse: null,
        splashOnly: false,
        calm: false,
      });
    }
    const remainingDeflection = Math.max(...points.map((point) => Math.abs(point.y - point.targetY)));
    expect(remainingDeflection).toBeLessThan(0.5);
  });

  it("leaves points untouched in calm and splash-only modes", () => {
    const calmPoints = createPoints();
    const beforeCalm = calmPoints.map((point) => ({ ...point }));
    stepGarland(calmPoints, {
      width: 800,
      deltaTime: 3,
      interaction: { x: 300, y: 60, active: true },
      impulse: { x: 300, y: 60, force: 10, radius: 110 },
      splashOnly: false,
      calm: true,
    });
    expect(calmPoints).toEqual(beforeCalm);

    const splashPoints = createPoints();
    const beforeSplash = splashPoints.map((point) => ({ ...point }));
    stepGarland(splashPoints, {
      width: 800,
      deltaTime: 3,
      interaction: { x: 300, y: 60, active: true },
      impulse: { x: 300, y: 60, force: 10, radius: 110 },
      splashOnly: true,
      calm: false,
    });
    expect(splashPoints).toEqual(beforeSplash);
  });
});
