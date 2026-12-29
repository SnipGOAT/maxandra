/* Адаптация размера шрифта под системную настройку ОС (Android/iOS/браузер). */
import { isCapacitorNative } from "./nativeAppState";

let cachedSystemScale = 1;
const MIN_SCALE = 0.7;
const MAX_SCALE = 2.2;

export function getCurrentSystemFontScale(): number { return cachedSystemScale; }

export async function readSystemFontScale(): Promise<number> {
  let scale = 1;
  if (isCapacitorNative()) {
    try {
      const { registerPlugin } = await import("@capacitor/core");
      const SystemInfo = registerPlugin<{ getInfo: () => Promise<{ fontScale?: number }> }>("SystemInfo");
      const info = await SystemInfo.getInfo();
      if (info && Number.isFinite(Number(info.fontScale)) && Number(info.fontScale) > 0) scale = Number(info.fontScale);
    } catch { /* плагин недоступен — 1.0 */ }
  } else if (typeof window !== "undefined" && typeof document !== "undefined") {
    try {
      const px = parseFloat(getComputedStyle(document.documentElement).fontSize || "16");
      if (Number.isFinite(px) && px > 0) scale = px / 16;
    } catch { /* noop */ }
  }
  if (!Number.isFinite(scale) || scale <= 0) scale = 1;
  cachedSystemScale = Math.min(2, Math.max(0.75, scale));
  return cachedSystemScale;
}

/** Применяет эффективный масштаб = пользовательский × системный ко всем px-шрифтам CSS. */
export function applyFontScale(userScale: number, systemScale = cachedSystemScale): number {
  if (typeof document === "undefined") return 1;
  const sys = Number.isFinite(systemScale) && systemScale > 0 ? systemScale : 1;
  cachedSystemScale = sys;
  const user = Number.isFinite(userScale) && userScale > 0 ? userScale : 1;
  const effective = Math.min(MAX_SCALE, Math.max(MIN_SCALE, user * sys));
  const root = document.documentElement;
  const el = (document.querySelector(".app-root") as HTMLElement | null) ?? root;
  try {
    root.style.setProperty("--system-font-scale", String(sys));
    el.style.setProperty("--font-scale", String(effective));
    root.dataset.systemFontScale = String(Number(sys.toFixed(2)));
  } catch { /* noop */ }
  return effective;
}

export async function syncSystemFontScale(userScale: number): Promise<number> {
  applyFontScale(userScale, cachedSystemScale);
  const sys = await readSystemFontScale();
  return applyFontScale(userScale, sys);
}
