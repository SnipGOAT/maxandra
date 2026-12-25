/** Deep link нативного приложения maxandra://auth?code=... (Capacitor Android/iOS). */
import { isCapacitorPlatform } from "./tauri-adapter";

type DeepLinkHandler = (url: string) => void | Promise<void>;

let handler: DeepLinkHandler | null = null;
let pendingUrl: string | null = null;
let listenerStarted = false;

export function parseAutoLoginCode(rawUrl: string): string | null {
  try {
    const u = new URL(String(rawUrl || ""));
    if (u.protocol !== "maxandra:") return null;
    const host = (u.hostname || u.host || "").toLowerCase();
    if (host !== "auth" && host !== "login") return null;
    const code = u.searchParams.get("code") || "";
    return /^[a-f0-9]{16,128}$/i.test(code) ? code : null;
  } catch {
    return null;
  }
}

/** Путь SPA для не-auth deep link (maxandra://chat/... → /chat/...). */
export function deepLinkAppPath(rawUrl: string): string | null {
  try {
    const u = new URL(String(rawUrl || ""));
    if (u.protocol !== "maxandra:") return null;
    const host = (u.hostname || u.host || "").toLowerCase();
    if (!host || host === "auth" || host === "login") return null;
    const path = "/" + host + (u.pathname && u.pathname !== "/" ? u.pathname : "") + (u.search || "");
    return path;
  } catch {
    return null;
  }
}

/** Вызывается один раз при старте приложения (на web — no-op). */
export async function initDeepLinkListener(): Promise<void> {
  if (listenerStarted || typeof window === "undefined" || !isCapacitorPlatform()) return;
  listenerStarted = true;
  try {
    const { App } = await import("@capacitor/app");
    const SEEN_KEY = "maxandra.deeplink.last";
    let lastUrl = "";
    let lastAt = 0;
    const markedSeen = (value: string): boolean => {
      try { return localStorage.getItem(SEEN_KEY) === value; } catch { return false; }
    };
    const markSeen = (value: string) => {
      try { localStorage.setItem(SEEN_KEY, value); } catch { /* noop */ }
    };
    const deliver = (url: string | undefined | null) => {
      const value = String(url || "");
      if (!value) return;
      /* На холодном старте Capacitor может отдать один и тот же URL и через
         appUrlOpen, и через getLaunchUrl, а после перезагрузки WebView —
         снова вернуть исходный launch URL. Одноразовый код уже использован,
         поэтому повторно тот же deep link не обрабатываем (иначе 401). */
      const now = Date.now();
      if (value === lastUrl && now - lastAt < 4000) return;
      if (markedSeen(value)) return;
      lastUrl = value;
      lastAt = now;
      if (handler) { markSeen(value); void handler(value); }
      else pendingUrl = value;
    };
    await App.addListener("appUrlOpen", (ev) => deliver(ev?.url));
    try {
      const launch = await App.getLaunchUrl();
      if (launch?.url) deliver(launch.url);
    } catch { /* нет launch URL */ }
  } catch { /* плагин недоступен */ }
}

export function setDeepLinkHandler(fn: DeepLinkHandler | null): void {
  handler = fn;
  if (fn && pendingUrl) {
    const u = pendingUrl;
    pendingUrl = null;
    try { localStorage.setItem("maxandra.deeplink.last", u); } catch { /* noop */ }
    void fn(u);
  }
}
