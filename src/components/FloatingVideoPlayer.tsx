import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { globalVideoPlayer } from "../lib/globalVideoPlayer";
import { IconClose, IconGripVertical, ModalPortal } from "./ui";

import { translate as __t } from "../lib/i18n";

function getWinW(): number {
  if (typeof window === "undefined") return 280;
  return Math.min(280, Math.max(120, window.innerWidth - 24));
}

function defaultPos(): { x: number; y: number } {
  return clampPos({ x: window.innerWidth - getWinW() - 16, y: window.innerHeight - 330 });
}

function clampPos(p: { x: number; y: number }): { x: number; y: number } {
  if (typeof window === "undefined") return p;
  const maxX = Math.max(4, window.innerWidth - getWinW() - 4);
  const maxY = Math.max(4, window.innerHeight - 48);
  return {
    x: Math.min(maxX, Math.max(4, p.x)),
    y: Math.min(maxY, Math.max(4, p.y)),
  };
}

function sameClamped(p: { x: number; y: number }): { x: number; y: number } {
  const c = clampPos(p);
  return c.x === p.x && c.y === p.y ? p : c;
}

/** Компактное перетаскиваемое окно видео поверх интерфейса (не модалка, клики снаружи проходят). */
export default function FloatingVideoPlayer() {
  const st = useSyncExternalStore(globalVideoPlayer.subscribe, globalVideoPlayer.getState);
  const [pos, setPos] = useState<{ x: number; y: number }>(() =>
    typeof window === "undefined" ? { x: 16, y: 100 } : defaultPos()
  );
  const dragRef = useRef<{ pointerId: number; dx: number; dy: number } | null>(null);

  /* Позиция хранится в смонтированном постоянно компоненте: при навигации и переключении
     роликов окно остаётся там, где его оставил пользователь, лишь клампится в экран. */
  useEffect(() => {
    if (st.visible) setPos((p) => sameClamped(p));
  }, [st.visible, st.src]);

  useEffect(() => {
    const onResize = () => setPos((p) => sameClamped(p));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  if (!st.visible || !st.src) return null;

  const isCircle = st.shape === "circle";
  const winW = isCircle ? Math.min(200, getWinW()) : getWinW();

  const onHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    dragRef.current = { pointerId: e.pointerId, dx: e.clientX - pos.x, dy: e.clientY - pos.y };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* noop */ }
  };

  const onHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    setPos(clampPos({ x: e.clientX - d.dx, y: e.clientY - d.dy }));
  };

  const onHeaderPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* noop */ }
  };

  return (
    <ModalPortal>
      <div
        role="region"
        aria-label={__t("Плавающий видеоплеер")}
        className="floating-video-win fixed z-[76] rounded-[20px] overflow-hidden glass-deep bg-[var(--bg-1)] select-none"
        style={{ left: pos.x, top: pos.y, width: winW }}
      >
        <div
          className="px-2.5 py-2 flex items-center gap-2 cursor-move touch-none border-b border-[var(--g-border)] bg-[var(--bg-1)]"
          onPointerDown={onHeaderPointerDown}
          onPointerMove={onHeaderPointerMove}
          onPointerUp={onHeaderPointerEnd}
          onPointerCancel={onHeaderPointerEnd}
        >
          <IconGripVertical size={14} className="text-[var(--tx-faint)] shrink-0" aria-hidden="true" />
          <span className="truncate flex-1 min-w-0 text-[12px] font-semibold text-[var(--tx)]" title={st.title}>
            {st.title || __t("Видео")}
          </span>
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); globalVideoPlayer.close(); }}
            aria-label={__t("Закрыть плавающий плеер")}
            title={__t("Закрыть плавающий плеер")}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--tx-dim)] hover:text-[var(--tx)] cursor-pointer control-motion shrink-0"
          >
            <IconClose size={15} />
          </button>
        </div>
        <video
          key={st.src}
          src={st.src}
          poster={st.poster || undefined}
          controls
          autoPlay
          playsInline
          preload="auto"
          onLoadedMetadata={(e) => {
            if (st.startTime > 0 && Number.isFinite(e.currentTarget.duration) && st.startTime < e.currentTarget.duration) {
              try { e.currentTarget.currentTime = st.startTime; } catch { /* noop */ }
            }
          }}
          className={`w-full bg-black block ${isCircle ? "aspect-square object-cover" : "max-h-[240px]"}`}
        />
      </div>
    </ModalPortal>
  );
}
