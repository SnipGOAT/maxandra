import { registerPlugin } from "@capacitor/core";
import { isCapacitorPlatform } from "./tauri-adapter";

import { translate as __t } from "./i18n";

export type CacheCategoryKey = "images" | "stickers" | "gifs" | "other";

export interface CacheCategoryStat {
  bytes: number;
  count: number;
}

export interface NativeCacheStats {
  totalBytes: number;
  categories: Record<CacheCategoryKey, CacheCategoryStat>;
}

interface ClearCategoriesResult {
  cleared?: boolean;
  freedBytes?: number;
  stats?: NativeCacheStats;
}

interface NativeCacheManager {
  clearCache(): Promise<{ cleared?: boolean }>;
  getStats(): Promise<NativeCacheStats>;
  clearCategories(opts: { categories: CacheCategoryKey[] }): Promise<ClearCategoriesResult>;
}

const NativeCache = registerPlugin<NativeCacheManager>("CacheManager");

const CACHE_CATEGORY_KEYS: CacheCategoryKey[] = ["images", "stickers", "gifs", "other"];

function emptyStats(): NativeCacheStats {
  return {
    totalBytes: 0,
    categories: {
      images: { bytes: 0, count: 0 },
      stickers: { bytes: 0, count: 0 },
      gifs: { bytes: 0, count: 0 },
      other: { bytes: 0, count: 0 },
    },
  };
}

function nonNegativeNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function normalizeStats(raw: Partial<NativeCacheStats> | null | undefined): NativeCacheStats {
  const base = emptyStats();
  let sum = 0;
  for (const key of CACHE_CATEGORY_KEYS) {
    const src = raw?.categories?.[key];
    const bytes = nonNegativeNumber(src?.bytes);
    const count = nonNegativeNumber(src?.count);
    base.categories[key] = { bytes, count };
    sum += bytes;
  }
  const total = nonNegativeNumber(raw?.totalBytes);
  base.totalBytes = total > 0 ? total : sum;
  return base;
}

/** «Управление памятью» доступно только в нативных приложениях Android/iOS
 *  (в веб-версии и десктоп-обёртках не показываем). */
export function isNativeCacheManagementAvailable(): boolean {
  return typeof window !== "undefined" && isCapacitorPlatform();
}

/** Очищает скачанные на устройство файлы (HTTP-кэш WebView и кэш приложения):
 *  переписка, аккаунт и настройки сохраняются, медиа скачивается заново при открытии. */
export async function clearNativeMediaCache(): Promise<void> {
  if (!isNativeCacheManagementAvailable()) throw new Error(__t("Доступно только в приложении"));
  await NativeCache.clearCache();
}

export async function getNativeCacheStats(): Promise<NativeCacheStats> {
  if (!isNativeCacheManagementAvailable()) return emptyStats();
  const raw = await NativeCache.getStats();
  return normalizeStats(raw);
}

export async function clearNativeCacheCategories(
  categories: CacheCategoryKey[],
): Promise<{ freedBytes: number; stats: NativeCacheStats }> {
  if (!isNativeCacheManagementAvailable()) throw new Error(__t("Доступно только в приложении"));
  const res = await NativeCache.clearCategories({ categories });
  const stats = res?.stats ? normalizeStats(res.stats) : await getNativeCacheStats();
  return { freedBytes: nonNegativeNumber(res?.freedBytes), stats };
}

export function formatStorageSize(bytes: number): string {
  const b = nonNegativeNumber(bytes);
  if (b === 0) return __t("0 МБ");
  if (b < 1048576) return __t("{0} КБ", { 0: Math.max(1, Math.round(b / 1024)) });
  const mb = b / 1048576;
  const text = (mb >= 100 ? mb.toFixed(0) : mb.toFixed(1).replace(/\.0$/, "")).replace(".", ",");
  return __t("{0} МБ", { 0: text });
}

export function cacheCategoryPercent(bytes: number, totalBytes: number): number {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return 0;
  return Math.round((nonNegativeNumber(bytes) / totalBytes) * 100);
}
