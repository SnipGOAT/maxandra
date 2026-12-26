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

const SEEN_AUTH_KEY = "maxandra.deeplink.auth.v1";
const SEEN_AUTH_TTL_MS = 10 * 60 * 1000;

/** Долговременная дедупликация нужна только одноразовым auth-ссылкам:
    Capacitor может повторно отдать launch URL после перезагрузки WebView.
    Обычные ссылки (chat/profile) должны открываться повторно. */
function wasAuthLinkSeen(value: string): boolean {
  if (!parseAutoLoginCode(value)) return false;
  try {
    const rec = JSON.parse(localStorage.getItem(SEEN_AUTH_KEY) || "null") as { url?: string; at?: number } | null;
    return !!rec && rec.url === value && Date.now() - Number(rec.at || 0) < SEEN_AUTH_TTL_MS;
  } catch { return false; }
}
function markAuthLinkSeen(value: string): void {
  if (!parseAutoLoginCode(value)) return;
  try { localStorage.setItem(SEEN_AUTH_KEY, JSON.stringify({ url: value, at: Date.now() })); } catch { /* noop */ }
}

/** Вызывается один раз при старте приложения (на web — no-op). */
export async function initDeepLinkListener(): Promise<void> {
  if (listenerStarted || typeof window === "undefined" || !isCapacitorPlatform()) return;
  listenerStarted = true;
  try {
    const { App } = await import("@capacitor/app");
    let lastUrl = "";
    let lastAt = 0;
    const deliver = (url: string | undefined | null) => {
      const value = String(url || "");
      if (!value) return;
      /* На холодном старте Capacitor может отдать один и тот же URL и через
         appUrlOpen, и через getLaunchUrl; короткий in-memory дедуп гасит дубль.
         Одноразовые auth-коды дополнительно не повторяем после reload WebView. */
      const now = Date.now();
      if (value === lastUrl && now - lastAt < 4000) return;
      if (wasAuthLinkSeen(value)) return;
      lastUrl = value;
      lastAt = now;
      if (handler) { markAuthLinkSeen(value); void handler(value); }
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
    markAuthLinkSeen(u);
    void fn(u);
  }
}
