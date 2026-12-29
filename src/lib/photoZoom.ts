/* Математика зума/панорамирования фото в лайтбоксе (тестируется отдельно). */
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 5;

export function clampZoom(scale: number): number {
  if (!Number.isFinite(scale)) return MIN_ZOOM;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
}

export function toggleZoom(scale: number, target = 2.5): number {
  return scale > 1.05 ? MIN_ZOOM : clampZoom(target);
}

/** Масштабирование относительно точки (доли от центра контейнера -0.5..0.5). */
export function zoomAround(scale: number, tx: number, ty: number, nextScale: number, focusX: number, focusY: number): { scale: number; tx: number; ty: number } {
  const ns = clampZoom(nextScale);
  const k = ns / (scale || 1);
  return { scale: ns, tx: tx * k + focusX * (k - 1), ty: ty * k + focusY * (k - 1) };
}

export function clampPan(tx: number, ty: number, scale: number, width: number, height: number): { tx: number; ty: number } {
  if (scale <= 1.01) return { tx: 0, ty: 0 };
  const maxX = (width * (scale - 1)) / 2;
  const maxY = (height * (scale - 1)) / 2;
  return {
    tx: Math.min(maxX, Math.max(-maxX, tx)),
    ty: Math.min(maxY, Math.max(-maxY, ty)),
  };
}
