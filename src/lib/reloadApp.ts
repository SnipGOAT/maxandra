import { translate as __t } from "./i18n";
/** Перезагрузка мессенджера: клавиша/меню на ПК и свайп вниз у верхней границы на телефонах. */
export function reloadMessenger(): void {
  try { window.location.reload(); } catch { /* noop */ }
}

function scrollableAncestor(target: EventTarget | null): HTMLElement | null {
  let el = target instanceof Element ? target as HTMLElement : null;
  while (el && el !== document.body && el !== document.documentElement) {
    const cs = getComputedStyle(el);
    if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 2) return el;
    el = el.parentElement;
  }
  return null;
}

/* Жест может начаться вне списка/ленты (например, на шапке чата): тогда
   ориентируемся на самый большой видимый скролл-контейнер экрана, чтобы
   свайп вниз не перезагружал приложение, когда лента пролистана вниз. */
function largestVisibleScroller(): HTMLElement | null {
  let best: HTMLElement | null = null;
  let bestArea = 0;
  const nodes = document.querySelectorAll<HTMLElement>(".chat-feed, .scroll-slim, .overflow-y-auto, .overflow-y-scroll");
  for (const el of nodes) {
    const cs = getComputedStyle(el);
    if (!/(auto|scroll)/.test(cs.overflowY) || el.scrollHeight <= el.clientHeight + 2) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 120 || r.height < 150 || r.bottom <= 0 || r.top >= window.innerHeight) continue;
    const visW = Math.min(r.right, window.innerWidth) - Math.max(r.left, 0);
    const visH = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0);
    const area = visW * visH;
    if (area > bestArea) { bestArea = area; best = el; }
  }
  return best;
}

/** Возвращает функцию очистки. Жест активен только на сенсорных устройствах. */
export function installPullToRefresh(): () => void {
  if (typeof window === "undefined") return () => undefined;
  const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const touchSmall = navigator.maxTouchPoints > 0 && Math.min(window.innerWidth, window.screen?.width || 9999) < 1024;
  if (!coarse && !touchSmall) return () => undefined;

  let startX = 0, startY = 0, maxPull = 0, active = false, reloading = false;
  let scroller: HTMLElement | null = null;
  let indicator: HTMLDivElement | null = null;

  const ensureIndicator = () => {
    if (indicator) return indicator;
    indicator = document.createElement("div");
    indicator.setAttribute("aria-hidden", "true");
    indicator.style.cssText = "position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 12px);transform:translate(-50%,-12px);z-index:95;pointer-events:none;opacity:0;padding:6px 14px;border-radius:999px;background:var(--bg-2);color:var(--tx);font:600 12px/1.2 Manrope,system-ui,sans-serif;border:1px solid var(--g-border);transition:opacity 120ms ease,transform 120ms ease;white-space:nowrap";
    indicator.textContent = __t("Потяните вниз, чтобы обновить");
    (document.querySelector(".app-root") || document.body).appendChild(indicator);
    return indicator;
  };
  const render = (dy: number) => {
    if (dy < 8) { if (indicator) { indicator.style.opacity = "0"; indicator.style.transform = "translate(-50%,-12px)"; } return; }
    const el = ensureIndicator();
    const ready = dy >= 96;
    el.textContent = ready ? __t("Отпустите, чтобы обновить") : __t("Потяните вниз, чтобы обновить");
    el.style.opacity = String(Math.min(1, dy / 54));
    el.style.transform = `translate(-50%, ${Math.min(28, Math.max(0, dy - 8) * 0.35)}px)`;
  };
  const reset = () => {
    active = false; maxPull = 0; startX = 0; startY = 0; scroller = null;
    if (indicator) { indicator.style.opacity = "0"; indicator.style.transform = "translate(-50%,-12px)"; }
  };

  const onStart = (e: TouchEvent) => {
    if (reloading || e.touches.length !== 1) return;
    const t = e.touches[0];
    startX = t.clientX; startY = t.clientY; maxPull = 0;
    scroller = scrollableAncestor(e.target) || largestVisibleScroller();
    active = !scroller || scroller.scrollTop <= 0;
  };
  const onMove = (e: TouchEvent) => {
    if (!active || reloading || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dy = t.clientY - startY;
    const dx = Math.abs(t.clientX - startX);
    if (dy <= 0) { if (Math.abs(dy) > 6) reset(); return; }
    if (dx > dy) { reset(); return; }
    if (scroller && scroller.scrollTop > 0) { reset(); return; }
    maxPull = Math.max(maxPull, dy);
    render(maxPull);
  };
  const onEnd = () => {
    if (!active) return;
    const shouldReload = maxPull >= 96 && !reloading;
    reset();
    if (shouldReload) { reloading = true; reloadMessenger(); }
  };

  window.addEventListener("touchstart", onStart, { passive: true });
  window.addEventListener("touchmove", onMove, { passive: true });
  window.addEventListener("touchend", onEnd, { passive: true });
  window.addEventListener("touchcancel", reset, { passive: true });
  return () => {
    window.removeEventListener("touchstart", onStart);
    window.removeEventListener("touchmove", onMove);
    window.removeEventListener("touchend", onEnd);
    window.removeEventListener("touchcancel", reset);
    indicator?.remove();
    indicator = null;
  };
}
