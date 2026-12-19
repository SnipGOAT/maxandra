export const LOW_PERF_FRAME_MS = 28;

/* Одноразовая проба кадров: медиана устойчива к одиночному лагу загрузки,
   но замечает стабильно низкий FPS и включает плотный fallback вместо blur. */
export function shouldDowngradeGlass(frameDeltas: number[]): boolean {
  const deltas = frameDeltas.filter((delta) => Number.isFinite(delta) && delta > 0);
  if (deltas.length < 8) return false;
  const sorted = [...deltas].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] > LOW_PERF_FRAME_MS;
}
