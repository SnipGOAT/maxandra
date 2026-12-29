/* Чистая логика редактора фото: кроп, фильтры, пиксельные прямоугольники. */
export interface CropRect { x: number; y: number; w: number; h: number }
export interface PhotoAdjustments { brightness: number; contrast: number; saturation: number }
export type PhotoFilterPreset = "none" | "warm" | "cool" | "mono" | "vivid" | "vintage";

export const DEFAULT_ADJUSTMENTS: PhotoAdjustments = { brightness: 1, contrast: 1, saturation: 1 };

export const FILTER_PRESETS: Array<{ id: PhotoFilterPreset; label: string }> = [
  { id: "none", label: "Без эффекта" },
  { id: "warm", label: "Тёплый" },
  { id: "cool", label: "Холодный" },
  { id: "mono", label: "Ч/Б" },
  { id: "vivid", label: "Яркий" },
  { id: "vintage", label: "Винтаж" },
];

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function buildPhotoFilter(adj: PhotoAdjustments, preset: PhotoFilterPreset): string {
  const brightness = clamp(adj.brightness, 0.4, 1.8);
  const contrast = clamp(adj.contrast, 0.4, 1.8);
  const saturation = clamp(adj.saturation, 0, 2.2);
  const parts = [
    `brightness(${brightness.toFixed(3)})`,
    `contrast(${contrast.toFixed(3)})`,
    `saturate(${saturation.toFixed(3)})`,
  ];
  if (preset === "warm") parts.push("sepia(0.16)", "hue-rotate(-8deg)");
  else if (preset === "cool") parts.push("hue-rotate(14deg)");
  else if (preset === "mono") parts.push("grayscale(1)");
  else if (preset === "vivid") parts.push("saturate(1.35)", "contrast(1.08)");
  else if (preset === "vintage") parts.push("sepia(0.42)", "contrast(0.92)");
  return parts.join(" ");
}

export function clampCrop(crop: CropRect): CropRect {
  const w = clamp(crop.w, 0.05, 1);
  const h = clamp(crop.h, 0.05, 1);
  return {
    x: clamp(crop.x, 0, 1 - w),
    y: clamp(crop.y, 0, 1 - h),
    w,
    h,
  };
}

/** Центрированный кроп максимальной площади с заданным соотношением сторон (px). */
export function cropForAspect(aspect: number | null, imgW: number, imgH: number): CropRect {
  if (!aspect || imgW <= 0 || imgH <= 0) return { x: 0, y: 0, w: 1, h: 1 };
  const imgAspect = imgW / imgH;
  if (imgAspect > aspect) {
    const w = (imgH * aspect) / imgW;
    return { x: (1 - w) / 2, y: 0, w, h: 1 };
  }
  const h = imgW / aspect / imgH;
  return { x: 0, y: (1 - h) / 2, w: 1, h };
}

export function cropPixelRect(crop: CropRect, imgW: number, imgH: number): { sx: number; sy: number; sw: number; sh: number } {
  const c = clampCrop(crop);
  return {
    sx: Math.round(c.x * imgW),
    sy: Math.round(c.y * imgH),
    sw: Math.max(1, Math.round(c.w * imgW)),
    sh: Math.max(1, Math.round(c.h * imgH)),
  };
}

/** Нормализованное отношение сторон для кропа: w/h = aspect * imgH / imgW. */
export function cropNormRatio(aspect: number | null, imgW: number, imgH: number): number | null {
  if (!aspect || imgW <= 0 || imgH <= 0) return null;
  return aspect * (imgH / imgW);
}
