/**
 * Автообновление НАТИВНЫХ приложений (веб-версия не затрагивается вообще):
 *  - Tauri (Windows/macOS/Linux): официальный tauri-plugin-updater —
 *    проверка подписанного latest.json с GitHub Releases, скачивание
 *    установщика с проверкой подписи, установка и перезапуск.
 *  - Android (Capacitor): проверка последнего GitHub-релиза, скачивание
 *    APK нативным плагином AppUpdate и открытие системного установщика.
 *  - iOS (Capacitor): iOS запрещает стороннюю установку «в обход» —
 *    открывается страница релиза (при публикации в App Store — ссылка туда).
 *
 * Все нативные импорты — динамические, поэтому веб-бандл не тянет
 * Tauri/Capacitor-код и на вебе функции просто возвращают null/false.
 */
/* showLocalNotification импортируется лениво внутри notifyUpdateAvailable,
   чтобы чистые функции (compareVersions/parseGitHubRelease) тестировались
   без загрузки адаптеров платформ. */

export type NativeAppPlatform = "tauri" | "android" | "ios";

export interface AppUpdateInfo {
  platform: NativeAppPlatform;
  currentVersion: string;
  latestVersion: string;
  /** Текст релиза (changelog) */
  notes: string;
  /** Android: прямая ссылка на APK; iOS: страница релиза; Tauri: не нужен (плагин сам) */
  downloadUrl?: string;
  releaseUrl: string;
}

const GITHUB_REPO = "SnipGOAT/maxandra";
const SKIPPED_KEY = "maxandra.skippedUpdateVersion.v1";
const UPDATE_NOTIFICATION_ID = 77001;

/** Определяет нативную платформу; на вебе возвращает null (обновления не нужны — отдаёт сервер). */
export function detectNativePlatform(): NativeAppPlatform | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as Record<string, unknown>;
  const cap = w.Capacitor as { getPlatform?: () => string } | undefined;
  try {
    const p = cap?.getPlatform?.();
    if (p === "android") return "android";
    if (p === "ios") return "ios";
  } catch { /* noop */ }
  if ("__TAURI_INTERNALS__" in w || "__TAURI__" in w) return "tauri";
  return null;
}

/** Сравнение версий вида "2.0.1" (допускается префикс v и суффикс -beta.1). Возвращает -1/0/1. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string): { core: number[]; pre: string } => {
    const clean = String(v || "").trim().replace(/^v/i, "");
    const [corePart, pre = ""] = clean.split("-", 2);
    const core = corePart.split(".").map((n) => {
      const num = parseInt(n, 10);
      return Number.isFinite(num) ? num : 0;
    });
    while (core.length < 3) core.push(0);
    return { core, pre };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.core.length, pb.core.length); i++) {
    const d = (pa.core[i] || 0) - (pb.core[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  /* Релиз без суффикса старше/новее пререлиза той же версии: 2.0.1 > 2.0.1-beta */
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}

/** Разбор ответа GitHub API «последний релиз» в нужные для обновления поля. */
export function parseGitHubRelease(json: unknown): { version: string; notes: string; releaseUrl: string; apkUrl?: string; apkName?: string } | null {
  if (!json || typeof json !== "object") return null;
  const r = json as { tag_name?: string; body?: string; html_url?: string; assets?: Array<{ name?: string; browser_download_url?: string }> };
  const version = String(r.tag_name || "").replace(/^v/i, "").trim();
  if (!version) return null;
  const assets = Array.isArray(r.assets) ? r.assets : [];
  const apks = assets.filter((a) => /\.apk$/i.test(a.name || ""));
  const apk = apks.find((a) => /android/i.test(a.name || "")) || apks[0];
  return {
    version,
    notes: String(r.body || "").slice(0, 8000),
    releaseUrl: String(r.html_url || `https://github.com/${GITHUB_REPO}/releases/tag/v${version}`),
    apkUrl: apk?.browser_download_url || undefined,
    apkName: apk?.name || undefined,
  };
}

export function getSkippedUpdateVersion(): string | null {
  try { return localStorage.getItem(SKIPPED_KEY); } catch { return null; }
}
export function skipUpdateVersion(version: string): void {
  try { localStorage.setItem(SKIPPED_KEY, version); } catch { /* noop */ }
}
export function clearSkippedUpdateVersion(): void {
  try { localStorage.removeItem(SKIPPED_KEY); } catch { /* noop */ }
}

/** Удержание десктопного апдейта между check() и downloadAndInstall() (Tauri API двухфазный). */
let pendingTauriUpdate: { downloadAndInstall: (onEvent?: (event: unknown) => void) => Promise<void>; version: string } | null = null;

/**
 * Проверяет наличие обновления. Возвращает информацию только если установлена
 * версия старше последней. На вебе и при ошибках сети — null (тихо).
 */
export async function checkForAppUpdate(options: { throwOnError?: boolean } = {}): Promise<AppUpdateInfo | null> {
  const platform = detectNativePlatform();
  if (!platform) return null;
  try {
    if (platform === "tauri") {
      const { check } = await import("@tauri-apps/plugin-updater");
      const update = await check();
      if (!update) return null;
      pendingTauriUpdate = update as unknown as typeof pendingTauriUpdate;
      return {
        platform,
        currentVersion: String((update as { currentVersion?: string }).currentVersion || ""),
        latestVersion: String(update.version || ""),
        notes: String(update.body || ""),
        releaseUrl: `https://github.com/${GITHUB_REPO}/releases/tag/v${update.version}`,
      };
    }
    /* Capacitor: android / ios */
    const { App } = await import("@capacitor/app");
    const info = await App.getInfo();
    const current = String(info.version || "");
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) {
      if (options.throwOnError) throw new Error(`Сервер обновлений ответил ${res.status}`);
      return null;
    }
    const parsed = parseGitHubRelease(await res.json());
    if (!parsed) {
      if (options.throwOnError) throw new Error("Некорректный ответ сервера обновлений");
      return null;
    }
    if (compareVersions(parsed.version, current) <= 0) return null;
    return {
      platform,
      currentVersion: current,
      latestVersion: parsed.version,
      notes: parsed.notes,
      downloadUrl: platform === "android" ? parsed.apkUrl : parsed.releaseUrl,
      releaseUrl: parsed.releaseUrl,
    };
  } catch (e) {
    if (options.throwOnError) throw e;
    return null;
  }
}

/** Системное (push-подобное) уведомление «доступно обновление» — чтобы пользователь не пропустил. */
export async function notifyUpdateAvailable(info: AppUpdateInfo): Promise<void> {
  try {
    const { showLocalNotification } = await import("./tauri-adapter");
    await showLocalNotification({
      title: "Доступно обновление MAXandra",
      body: `Новая версия ${info.latestVersion}. Нажмите «Установить» в приложении.`,
      notification_id: UPDATE_NOTIFICATION_ID,
      channel_id: "messages",
      extra: { type: "app-update", version: info.latestVersion },
    });
  } catch { /* уведомление — best effort */ }
}

interface AppUpdateNativePlugin {
  downloadApk(opts: { url: string }): Promise<{ path: string }>;
  installApk(): Promise<{ opened: boolean }>;
  addListener(eventName: "progress", listener: (e: { percent: number }) => void): Promise<{ remove: () => Promise<void> }>;
}

let androidPlugin: AppUpdateNativePlugin | null = null;
/* APK уже скачан в кэш для этого URL: повторный тап после выдачи разрешения
   «Установка неизвестных приложений» не должен качать файл заново. */
let downloadedApkFor: string | null = null;
async function getAndroidPlugin(): Promise<AppUpdateNativePlugin> {
  if (androidPlugin) return androidPlugin;
  const { registerPlugin } = await import("@capacitor/core");
  androidPlugin = registerPlugin<AppUpdateNativePlugin>("AppUpdate");
  return androidPlugin;
}

/**
 * Скачивает и устанавливает обновление.
 * @returns true — установка запущена/нужен перезапуск; бросает Error с русским текстом при отказе.
 */
export async function downloadAndInstallAppUpdate(
  info: AppUpdateInfo,
  onProgress?: (fraction: number) => void,
): Promise<boolean> {
  if (info.platform === "tauri") {
    if (!pendingTauriUpdate || pendingTauriUpdate.version !== info.latestVersion) {
      await checkForAppUpdate();
    }
    if (!pendingTauriUpdate) throw new Error("Не удалось подготовить обновление. Попробуйте позже.");
    let total = 0;
    let downloaded = 0;
    await pendingTauriUpdate.downloadAndInstall((event: unknown) => {
      const e = event as {
        event?: string; data?: { contentLength?: number; chunkLength?: number };
        type?: string; payload?: { contentLength?: number; chunkLength?: number };
      };
      const kind = e.event ?? e.type;
      const data = e.data ?? e.payload;
      if (kind === "Started" && data?.contentLength) {
        total = data.contentLength;
        downloaded = 0;
      } else if (kind === "Progress" && data?.chunkLength) {
        downloaded += data.chunkLength;
        if (total > 0) onProgress?.(Math.min(1, downloaded / total));
      } else if (kind === "Finished") {
        onProgress?.(1);
      }
    });
    pendingTauriUpdate = null;
    /* Перезапуск в новую версию (если команда недоступна — пользователь перезапустит сам) */
    try {
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch { /* noop */ }
    return true;
  }
  if (info.platform === "android") {
    if (!info.downloadUrl) throw new Error("В релизе нет установочного APK. Загрузите приложение со страницы релиза на GitHub.");
    const plugin = await getAndroidPlugin();
    if (downloadedApkFor !== info.downloadUrl) {
      let handle: { remove: () => Promise<void> } | null = null;
      try {
        handle = await plugin.addListener("progress", (e) => onProgress?.(Math.max(0, Math.min(1, e.percent / 100))));
      } catch { /* noop */ }
      try {
        await plugin.downloadApk({ url: info.downloadUrl });
        downloadedApkFor = info.downloadUrl;
      } finally {
        try { await handle?.remove(); } catch { /* noop */ }
      }
    }
    onProgress?.(1);
    try {
      await plugin.installApk();
    } catch (e) {
      /* Разрешение ещё не выдано: файл в кэше, следующий тап сразу откроет установщик. */
      const err = e as { code?: string; message?: string };
      if (err?.code === "INSTALL_PERMISSION") {
        throw new Error("Разрешите установку из неизвестных источников для MAXandra в настройках Android и нажмите «Установить» ещё раз.");
      }
      /* Любая другая ошибка установки (кэш очищен, установщик не открылся) —
         сбрасываем кэш URL, чтобы повторный тап заново скачал APK. */
      downloadedApkFor = null;
      throw e;
    }
    return true;
  }
  /* iOS: открыть страницу релиза — приложения вне App Store сами обновляться не могут */
  window.open(info.downloadUrl || info.releaseUrl, "_blank");
  return true;
}
