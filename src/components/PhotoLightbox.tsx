import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { ModalPortal, MODAL_BACKDROP, IconClose, IconPlus, IconMinus } from "./ui";
import { clampPan, clampZoom, toggleZoom, zoomAround } from "../lib/photoZoom";
import { translate as __t } from "../lib/i18n";

/** Полноэкранный просмотр фото с зумом: колесо мыши, pinch, двойной тап/клик, перетаскивание. */
export function PhotoLightbox({ src, alt = "", onClose }: { src: string; alt?: string; onClose: () => void }) {
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ tx: 0, ty: 0 });
  const areaRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef({ scale: 1, tx: 0, ty: 0 });
  stateRef.current = { scale, tx: pos.tx, ty: pos.ty };
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);
  const pinchRef = useRef<{ dist: number; scale: number; midX: number; midY: number } | null>(null);
  const lastTapRef = useRef(0);
  const movedRef = useRef(false);

  useEffect(() => {
    setScale(1);
    setPos({ tx: 0, ty: 0 });
    pointersRef.current.clear();
    dragRef.current = null;
    pinchRef.current = null;
  }, [src]);

  const applyZoom = useCallback((next: number, clientX?: number, clientY?: number) => {
    const el = areaRef.current;
    const cur = stateRef.current;
    if (!el) { setScale(clampZoom(next)); return; }
    const rect = el.getBoundingClientRect();
    const fx = clientX != null ? clientX - (rect.left + rect.width / 2) : 0;
    const fy = clientY != null ? clientY - (rect.top + rect.height / 2) : 0;
    const z = zoomAround(cur.scale, cur.tx, cur.ty, next, fx, fy);
    const clamped = clampPan(z.tx, z.ty, z.scale, rect.width, rect.height);
    setScale(z.scale);
    setPos(clamped);
  }, []);

  const zoomBy = useCallback((factor: number) => {
    const el = areaRef.current;
    const rect = el?.getBoundingClientRect();
    applyZoom(stateRef.current.scale * factor, rect ? rect.left + rect.width / 2 : undefined, rect ? rect.top + rect.height / 2 : undefined);
  }, [applyZoom]);

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      applyZoom(stateRef.current.scale * factor, e.clientX, e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [applyZoom]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.stopPropagation();
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* noop */ }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    movedRef.current = false;
    if (pointersRef.current.size === 1) {
      dragRef.current = { x: e.clientX, y: e.clientY, tx: stateRef.current.tx, ty: stateRef.current.ty };
      pinchRef.current = null;
    } else if (pointersRef.current.size === 2) {
      const pts = [...pointersRef.current.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const el = areaRef.current?.getBoundingClientRect();
      pinchRef.current = { dist: Math.max(1, dist), scale: stateRef.current.scale, midX: (pts[0].x + pts[1].x) / 2 - (el ? el.left + el.width / 2 : 0), midY: (pts[0].y + pts[1].y) / 2 - (el ? el.top + el.height / 2 : 0) };
      dragRef.current = null;
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    e.stopPropagation();
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size >= 2 && pinchRef.current) {
      const pts = [...pointersRef.current.values()].slice(0, 2);
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const nextScale = pinchRef.current.scale * (dist / pinchRef.current.dist);
      movedRef.current = true;
      const el = areaRef.current?.getBoundingClientRect();
      const z = zoomAround(stateRef.current.scale, stateRef.current.tx, stateRef.current.ty, nextScale, pinchRef.current.midX, pinchRef.current.midY);
      const clamped = clampPan(z.tx, z.ty, z.scale, el?.width ?? 0, el?.height ?? 0);
      setScale(clampZoom(z.scale));
      setPos(clamped);
      return;
    }
    const d = dragRef.current;
    if (!d) return;
    const curScale = stateRef.current.scale;
    if (curScale <= 1.01) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) movedRef.current = true;
    const rect = areaRef.current?.getBoundingClientRect();
    const p = clampPan(d.tx + dx, d.ty + dy, curScale, rect?.width ?? 0, rect?.height ?? 0);
    setPos(p);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    e.stopPropagation();
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (pointersRef.current.size === 0) {
      const wasTap = !movedRef.current;
      dragRef.current = null;
      if (wasTap) {
        const now = Date.now();
        if (e.pointerType === "touch" && now - lastTapRef.current < 320) {
          lastTapRef.current = 0;
          const el = areaRef.current?.getBoundingClientRect();
          applyZoom(toggleZoom(stateRef.current.scale, 2.6), el ? el.left + el.width / 2 : e.clientX, el ? el.top + el.height / 2 : e.clientY);
        } else {
          lastTapRef.current = now;
        }
      }
    } else if (pointersRef.current.size === 1) {
      const pt = [...pointersRef.current.values()][0];
      dragRef.current = { x: pt.x, y: pt.y, tx: stateRef.current.tx, ty: stateRef.current.ty };
    }
    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* noop */ }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    applyZoom(toggleZoom(stateRef.current.scale, 2.6), e.clientX, e.clientY);
  };

  return (
    <ModalPortal>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, pointerEvents: "none" }}
        transition={{ duration: 0.22, ease: "easeOut" }}
        className="fixed inset-0 z-[60] flex items-center justify-center overflow-hidden"
        style={MODAL_BACKDROP} onClick={onClose} data-photo-lightbox>
        <div ref={areaRef} className="absolute inset-0 flex items-center justify-center p-4 touch-none"
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp} onDoubleClick={onDoubleClick}>
          <img src={src} alt={alt} draggable={false}
            onClick={(e) => { e.stopPropagation(); if (!movedRef.current) { const now = Date.now(); if (now - lastTapRef.current < 320 && e.detail > 0) { /* handled by doubleClick */ } } }}
            className="max-w-full max-h-full rounded-2xl select-none pointer-events-none"
            style={{
              transform: `translate3d(${pos.tx}px, ${pos.ty}px, 0) scale(${scale})`,
              transition: dragRef.current || pinchRef.current ? "none" : "transform 140ms ease-out",
              cursor: scale > 1 ? "grab" : "zoom-in",
              willChange: "transform",
            }} />
        </div>
        <button type="button" onClick={(e) => { e.stopPropagation(); onClose(); }} aria-label={__t("Закрыть")} title={__t("Закрыть")}
          className="absolute top-[calc(env(safe-area-inset-top)+12px)] right-3 z-10 w-11 h-11 rounded-full glass-deep flex items-center justify-center text-white cursor-pointer">
          <IconClose size={20} />
        </button>
        <div className="absolute bottom-[calc(env(safe-area-inset-bottom)+16px)] left-1/2 -translate-x-1/2 z-10 flex items-center gap-1.5 glass-deep rounded-full p-1.5"
          onClick={(e) => e.stopPropagation()}>
          <button type="button" onClick={() => zoomBy(1 / 1.35)} disabled={scale <= 1.01} aria-label={__t("Уменьшить")} title={__t("Уменьшить")}
            className="w-10 h-10 rounded-full flex items-center justify-center text-white/90 disabled:opacity-35 cursor-pointer"><IconMinus size={18} /></button>
          <button type="button" onClick={() => { setScale(1); setPos({ tx: 0, ty: 0 }); }} aria-label={__t("Сбросить масштаб")}
            className="px-2.5 h-10 rounded-full text-[12px] font-bold text-white/90 cursor-pointer min-w-[52px]">{Math.round(scale * 100)}%</button>
          <button type="button" onClick={() => zoomBy(1.35)} disabled={scale >= 4.99} aria-label={__t("Увеличить")} title={__t("Увеличить")}
            className="w-10 h-10 rounded-full flex items-center justify-center text-white/90 disabled:opacity-35 cursor-pointer"><IconPlus size={18} /></button>
        </div>
      </motion.div>
    </ModalPortal>
  );
}

export default PhotoLightbox;
