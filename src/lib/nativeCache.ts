import { registerPlugin } from "@capacitor/core";
import { isCapacitorPlatform } from "./tauri-adapter";

interface NativeCacheManager {
  clearCache(): Promise<{ cleared?: boolean }>;
}

const NativeCache = registerPlugin<NativeCacheManager>("CacheManager");

/** «Управление памятью» доступно только в нативных приложениях Android/iOS
 *  (в веб-версии и десктоп-обёртках не показываем). */
export function isNativeCacheManagementAvailable(): boolean {
  return typeof window !== "undefined" && isCapacitorPlatform();
}

/** Очищает скачанные на устройство файлы (HTTP-кэш WebView и кэш приложения):
 *  переписка, аккаунт и настройки сохраняются, медиа скачивается заново при открытии. */
export async function clearNativeMediaCache(): Promise<void> {
  if (!isNativeCacheManagementAvailable()) throw new Error("Доступно только в приложении");
  await NativeCache.clearCache();
}
