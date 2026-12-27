/* Сохранение скачанных файлов с учётом настройки «Куда сохранять файлы».
   Android — нативный плагин FileDownload (SAF / Загрузки / Документы);
   Tauri — системный диалог сохранения (File System Access API) с фолбэком;
   веб — обычное скачивание через blob-ссылку. */
import * as db from "./db";
import { detectNativePlatform } from "./appUpdate";

export type DownloadLocation = "ask" | "downloads" | "documents";

export interface SaveDownloadOptions {
  url: string;
  fileName: string;
  mimeType?: string;
}

export interface SaveDownloadResult {
  saved: boolean;
  cancelled?: boolean;
  location?: string;
  path?: string;
  name?: string;
}

interface FileDownloadNativePlugin {
  saveFile(opts: { url: string; fileName: string; mimeType?: string; location: DownloadLocation }): Promise<{
    saved?: boolean; cancelled?: boolean; name?: string; path?: string; uri?: string; location?: string;
  }>;
}

export function currentDownloadLocation(): DownloadLocation {
  try {
    const uid = db.getCurrentUser();
    const pref = uid ? db.getSettings(uid).prefs.downloadLocation : undefined;
    if (pref === "downloads" || pref === "documents" || pref === "ask") return pref;
  } catch { /* настройки ещё не загружены */ }
  return "ask";
}

/** Обычное веб-скачивание через blob-ссылку (возвращает false, если не удалось). */
export async function browserDownload(url: string, fileName: string): Promise<boolean> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
  return true;
}

async function saveOnAndroid(opts: SaveDownloadOptions, location: DownloadLocation): Promise<SaveDownloadResult> {
  try {
    /* registerPlugin возвращает thenable-прокси: его нельзя возвращать из async-функции
       и await-ить напрямую — Promise вызовет .then() и получит "not implemented". */
    const { registerPlugin } = await import("@capacitor/core");
    const plugin = registerPlugin<FileDownloadNativePlugin>("FileDownload");
    const r = await plugin.saveFile({
      url: opts.url,
      fileName: opts.fileName,
      mimeType: opts.mimeType,
      location,
    });
    if (r?.cancelled) return { saved: false, cancelled: true };
    return { saved: r?.saved !== false, location: r?.location || location, path: r?.path, name: r?.name || opts.fileName };
  } catch (e) {
    /* Старая нативная сборка без плагина FileDownload (или неподдерживаемый URL) —
       сохраняем как браузер, чтобы скачивание не ломалось. */
    const msg = e instanceof Error ? e.message : String(e);
    if (/not implemented|not available|plugin.*not/i.test(msg)) {
      await browserDownload(opts.url, opts.fileName);
      return { saved: true, location: "browser", name: opts.fileName };
    }
    throw e;
  }
}

async function saveWithFilePicker(opts: SaveDownloadOptions, location: DownloadLocation): Promise<SaveDownloadResult | null> {
  const picker = (window as unknown as {
    showSaveFilePicker?: (options?: {
      suggestedName?: string;
      startIn?: string;
      types?: Array<{ description?: string; accept: Record<string, string[]> }>;
    }) => Promise<{
      createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
      name?: string;
    }>;
  }).showSaveFilePicker;
  if (typeof picker !== "function") return null;
  try {
    /* Диалог открываем ДО await fetch(): иначе теряется user activation и
       системный picker может отклонить вызов. */
    const handle = await picker({
      suggestedName: opts.fileName,
      ...(location === "downloads" || location === "documents" ? { startIn: location } : {}),
    });
    const res = await fetch(opts.url);
    if (!res.ok) throw new Error(String(res.status));
    const blob = await res.blob();
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
    return { saved: true, location, name: handle.name || opts.fileName };
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    if (name === "AbortError") return { saved: false, cancelled: true };
    return null;
  }
}

/** Сохраняет файл по URL в выбранное пользователем место (нативно или в браузере). */
export async function saveFileToDevice(opts: SaveDownloadOptions): Promise<SaveDownloadResult> {
  const platform = detectNativePlatform();
  const location = currentDownloadLocation();
  if (platform === "android") {
    if (/^(data:|blob:)/i.test(opts.url) || !/^https?:\/\//i.test(opts.url)) {
      await browserDownload(opts.url, opts.fileName);
      return { saved: true, location: "browser", name: opts.fileName };
    }
    return saveOnAndroid(opts, location);
  }
  if (platform === "tauri") {
    const picked = await saveWithFilePicker(opts, location);
    if (picked) return picked;
    await browserDownload(opts.url, opts.fileName);
    return { saved: true, location: "browser", name: opts.fileName };
  }
  await browserDownload(opts.url, opts.fileName);
  return { saved: true, location: "browser", name: opts.fileName };
}
