/* Состояние активности нативного приложения (Capacitor): appStateChange надёжнее
   document.hidden в Android WebView, когда приложение свёрнуто/экран выключен. */
let bound = false;
let capacitorActive = true;
let capacitorPlatform: "android" | "ios" | null = null;
let appStateListenersBound = false;

function cap(): { isNativePlatform?: () => boolean; getPlatform?: () => string } | null {
  try {
    const c = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } }).Capacitor;
    return c && c.isNativePlatform?.() ? c : null;
  } catch { return null; }
}

export function isCapacitorNative(): boolean { return !!cap(); }
export function getNativePlatform(): "android" | "ios" | null {
  if (capacitorPlatform) return capacitorPlatform;
  const p = cap()?.getPlatform?.();
  capacitorPlatform = p === "android" || p === "ios" ? p : null;
  return capacitorPlatform;
}

export async function initNativeAppState(): Promise<void> {
  if (appStateListenersBound) return;
  appStateListenersBound = true;
  try {
    const mod = await import("@capacitor/app");
    const App = mod.App;
    try {
      const st = await App.getState();
      if (st && typeof st.isActive === "boolean") capacitorActive = st.isActive;
    } catch { /* метод может отсутствовать */ }
    await App.addListener("appStateChange", ({ isActive }) => {
      capacitorActive = !!isActive;
      try { window.dispatchEvent(new CustomEvent("maxandra:app-state", { detail: { active: isActive } })); } catch { /* noop */ }
    });
    bound = true;
  } catch { /* веб/desktop без Capacitor */ }
}

/** Приложение реально на переднем плане (учитывает свёрнутое состояние Android/iOS). */
export function isAppInForeground(): boolean {
  if (typeof document !== "undefined" && document.hidden) return false;
  if (isCapacitorNative()) return capacitorActive;
  if (typeof document === "undefined") return true;
  return document.hasFocus();
}

/** Для тестов/повторной инициализации после смены состояния. */
export function setCapacitorActiveForTests(active: boolean): void { capacitorActive = active; }
