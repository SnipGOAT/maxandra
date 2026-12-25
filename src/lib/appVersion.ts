import { useEffect, useState } from "react";

declare const __APP_VERSION__: string | undefined;

const FALLBACK_VERSION = (() => {
  try { return typeof __APP_VERSION__ === "string" && __APP_VERSION__ ? __APP_VERSION__ : "1.0.0"; }
  catch { return "1.0.0"; }
})();

let version = FALLBACK_VERSION;
let started = false;
const listeners = new Set<() => void>();

function setVersion(next: string | null | undefined) {
  const v = String(next || "").trim();
  if (!v || v === version) return;
  version = v;
  for (const fn of listeners) fn();
}

/** Реальная версия установленного приложения: Tauri app.getVersion / Capacitor App.getInfo, иначе версия веб-сборки. */
export function initAppVersion(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  try {
    const w = window as unknown as { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown; Capacitor?: { isNativePlatform?: () => boolean } };
    if ("__TAURI_INTERNALS__" in w || "__TAURI__" in w) {
      void import("@tauri-apps/api/app").then((m) => m.getVersion()).then(setVersion).catch(() => undefined);
      return;
    }
    if (w.Capacitor?.isNativePlatform?.()) {
      void import("@capacitor/app").then((m) => m.App.getInfo()).then((info) => setVersion(info.version)).catch(() => undefined);
    }
  } catch { /* версия веб-сборки останется */ }
}

export function useAppVersion(): string {
  const [v, setV] = useState(version);
  useEffect(() => {
    const fn = () => setV(version);
    listeners.add(fn);
    setV(version);
    initAppVersion();
    return () => { listeners.delete(fn); };
  }, []);
  return v;
}
