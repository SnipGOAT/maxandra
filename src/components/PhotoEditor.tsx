import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ModalPortal, MODAL_BACKDROP, GlassButton, IconClose, IconCheck, IconRefreshCw, Spinner } from "./ui";
import { buildPhotoFilter, clampCrop, cropForAspect, cropNormRatio, cropPixelRect, DEFAULT_ADJUSTMENTS, FILTER_PRESETS, type CropRect, type PhotoAdjustments, type PhotoFilterPreset } from "../lib/photoEditor";
import { translate as __t } from "../lib/i18n";

export interface EditedPhoto {
  dataUrl: string;
  name: string;
  mime: string;
  width: number;
  height: number;
}

type AspectId = "orig" | "free" | "1:1" | "4:5" | "16:9";
const ASPECTS: Array<{ id: AspectId; label: string; value: number | null }> = [
  { id: "orig", label: "Оригинал", value: null },
  { id: "free", label: "Свободно", value: null },
  { id: "1:1", label: "1:1", value: 1 },
  { id: "4:5", label: "4:5", value: 4 / 5 },
  { id: "16:9", label: "16:9", value: 16 / 9 },
];

function rotateCanvas(img: HTMLImageElement, rotation: number, flipH: boolean, flipV: boolean, adj: PhotoAdjustments, preset: PhotoFilterPreset, maxSide: number): HTMLCanvasElement {
  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;
  const scale = Math.min(1, maxSide / Math.max(naturalW, naturalH));
  const sw = Math.max(1, Math.round(naturalW * scale));
  const sh = Math.max(1, Math.round(naturalH * scale));
  const rot = ((rotation % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const outW = swap ? sh : sw;
  const outH = swap ? sw : sh;
  /* Сначала рисуем в исходном размере на промежуточный canvas (поворот/отражение),
     затем применяем фильтр на финальном, чтобы filter работал одинаково в WebView. */
  const tmp = document.createElement("canvas");
  tmp.width = outW;
  tmp.height = outH;
  const tctx = tmp.getContext("2d");
  if (!tctx) return tmp;
  tctx.imageSmoothingQuality = "high";
  tctx.save();
  tctx.translate(outW / 2, outH / 2);
  tctx.rotate((rot * Math.PI) / 180);
  tctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
  tctx.drawImage(img, -sw / 2, -sh / 2, sw, sh);
  tctx.restore();
  const out = document.createElement("canvas");
  out.width = outW;
  out.height = outH;
  const octx = out.getContext("2d");
  if (!octx) return tmp;
  octx.filter = buildPhotoFilter(adj, preset);
  octx.drawImage(tmp, 0, 0);
  octx.filter = "none";
  return out;
}

export function PhotoEditor({
  src, fileName = "photo.jpg", mode = "message", onCancel, onApply,
}: {
  src: string;
  fileName?: string;
  mode?: "avatar" | "message";
  onCancel: () => void;
  onApply: (out: EditedPhoto) => void;
}) {
  const isAvatar = mode === "avatar";
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [rotation, setRotation] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [adj, setAdj] = useState<PhotoAdjustments>({ ...DEFAULT_ADJUSTMENTS });
  const [preset, setPreset] = useState<PhotoFilterPreset>("none");
  const [aspectId, setAspectId] = useState<AspectId>(isAvatar ? "1:1" : "orig");
  const [crop, setCrop] = useState<CropRect>({ x: 0, y: 0, w: 1, h: 1 });
  const [previewTick, setPreviewTick] = useState(0);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{
    mode: "move" | "nw" | "ne" | "sw" | "se";
    startX: number;
    startY: number;
    crop: CropRect;
    rect: DOMRect;
  } | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    const image = new Image();
    image.onload = () => {
      if (!alive) return;
      setImg(image);
      setLoading(false);
      const a = ASPECTS.find((x) => x.id === (isAvatar ? "1:1" : "orig"))?.value ?? null;
      setCrop(cropForAspect(isAvatar ? 1 : a, image.naturalWidth || image.width, image.naturalHeight || image.height));
    };
    image.onerror = () => { if (alive) { setLoading(false); setError(__t("Не удалось открыть изображение")); } };
    image.src = src;
    return () => { alive = false; };
  }, [src, isAvatar]);

  const aspectValue = useMemo(() => {
    const found = ASPECTS.find((x) => x.id === aspectId);
    return found?.value ?? null;
  }, [aspectId]);

  const baseCanvas = useMemo(() => {
    if (!img) return null;
    const maxSide = isAvatar ? 1200 : 1600;
    return rotateCanvas(img, rotation, flipH, flipV, adj, preset, maxSide);
  }, [img, rotation, flipH, flipV, adj, preset, isAvatar]);

  useEffect(() => {
    baseRef.current = baseCanvas;
    const out = previewRef.current;
    if (!out || !baseCanvas) return;
    out.width = baseCanvas.width;
    out.height = baseCanvas.height;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, out.width, out.height);
    ctx.drawImage(baseCanvas, 0, 0);
  }, [baseCanvas, previewTick]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); onCancel(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  const applyAspect = (id: AspectId) => {
    setAspectId(id);
    const a = ASPECTS.find((x) => x.id === id)?.value ?? null;
    if (img) setCrop(cropForAspect(id === "free" ? null : a, baseCanvas?.width ?? img.naturalWidth, baseCanvas?.height ?? img.naturalHeight));
  };

  /* После поворота/отражения размеры baseCanvas меняются — сбрасываем кроп под текущий аспект. */
  useEffect(() => {
    if (!baseCanvas) return;
    const a = aspectValue;
    setCrop((c) => {
      if (aspectId === "free") return clampCrop(c);
      return cropForAspect(a, baseCanvas.width, baseCanvas.height);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rotation, flipH, flipV, baseCanvas?.width, baseCanvas?.height]);

  const startDrag = (e: React.PointerEvent, mode: "move" | "nw" | "ne" | "sw" | "se") => {
    e.preventDefault();
    e.stopPropagation();
    const wrap = wrapRef.current;
    if (!wrap) return;
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* noop */ }
    dragRef.current = { mode, startX: e.clientX, startY: e.clientY, crop: { ...crop }, rect: wrap.getBoundingClientRect() };
  };
  const onDrag = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const dx = (e.clientX - d.startX) / Math.max(1, d.rect.width);
    const dy = (e.clientY - d.startY) / Math.max(1, d.rect.height);
    const c = { ...d.crop };
    if (d.mode === "move") {
      c.x += dx; c.y += dy;
      setCrop(clampCrop(c));
      return;
    }
    /* Ресайз углом с якорем в противоположном углу. */
    let left = c.x, top = c.y, right = c.x + c.w, bottom = c.y + c.h;
    if (d.mode.includes("w")) left = Math.min(right - 0.06, Math.max(0, c.x + dx));
    if (d.mode.includes("e")) right = Math.max(left + 0.06, Math.min(1, c.x + c.w + dx));
    if (d.mode.includes("n")) top = Math.min(bottom - 0.06, Math.max(0, c.y + dy));
    if (d.mode.includes("s")) bottom = Math.max(top + 0.06, Math.min(1, c.y + c.h + dy));
    let nw = right - left, nh = bottom - top;
    const base = baseRef.current;
    const ratio = cropNormRatio(aspectValue, base?.width ?? 1, base?.height ?? 1);
    if (ratio) {
      /* Подгоняем высоту/ширину под фиксированное соотношение, сохраняя якорь. */
      if (d.mode === "nw") {
        nw = Math.max(0.06, right - left);
        nh = nw / ratio;
        if (top + nh > bottom) { nh = bottom - top; nw = nh * ratio; }
        left = right - nw; top = bottom - nh;
      } else if (d.mode === "ne") {
        nw = Math.max(0.06, right - left);
        nh = nw / ratio;
        if (top + nh > bottom) { nh = bottom - top; nw = nh * ratio; }
        right = left + nw; top = bottom - nh;
      } else if (d.mode === "sw") {
        nw = Math.max(0.06, right - left);
        nh = nw / ratio;
        if (top + nh > bottom) { nh = bottom - top; nw = nh * ratio; }
        left = right - nw; bottom = top + nh;
      } else if (d.mode === "se") {
        nw = Math.max(0.06, right - left);
        nh = nw / ratio;
        if (top + nh > bottom) { nh = bottom - top; nw = nh * ratio; }
        right = left + nw; bottom = top + nh;
      }
      if (left < 0 || top < 0 || right > 1 || bottom > 1) return;
    }
    setCrop(clampCrop({ x: left, y: top, w: nw, h: nh }));
  };
  const endDrag = (e: React.PointerEvent) => {
    dragRef.current = null;
    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* noop */ }
  };

  const apply = () => {
    const base = baseRef.current;
    if (!base) return;
    const rect = cropPixelRect(crop, base.width, base.height);
    const maxSide = isAvatar ? 320 : 1920;
    const scale = isAvatar ? maxSide / Math.max(rect.sw, rect.sh) : Math.min(1, maxSide / Math.max(rect.sw, rect.sh));
    const outW = Math.max(1, Math.round(rect.sw * scale));
    const outH = Math.max(1, Math.round(rect.sh * scale));
    const out = document.createElement("canvas");
    out.width = outW; out.height = outH;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(base, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, outW, outH);
    const dataUrl = out.toDataURL("image/jpeg", isAvatar ? 0.86 : 0.85);
    const baseName = String(fileName || "photo").replace(/\.[^.]+$/, "") || "photo";
    onApply({ dataUrl, name: `${baseName}.jpg`, mime: "image/jpeg", width: outW, height: outH });
  };

  const aspectOptions = isAvatar ? ASPECTS.filter((a) => a.id === "1:1") : ASPECTS.filter((a) => a.id !== "free" ? true : true);
  const activeAspect = ASPECTS.find((a) => a.id === aspectId);

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[90] flex items-center justify-center p-0 sm:p-4" style={MODAL_BACKDROP} onClick={onCancel} data-photo-editor>
        <div role="dialog" aria-modal="true" aria-label={isAvatar ? __t("Редактор аватарки") : __t("Редактор фото")}
          className="glass-panel w-full h-full sm:h-auto sm:max-h-[94dvh] sm:max-w-[620px] rounded-none sm:rounded-[var(--radius-panel)] flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between gap-2 px-4 pt-[calc(10px+env(safe-area-inset-top))] sm:pt-4 pb-2 shrink-0">
            <div className="font-display font-bold text-[16px] text-[var(--tx)]">{isAvatar ? __t("Фото профиля") : __t("Редактор фото")}</div>
            <button type="button" onClick={onCancel} aria-label={__t("Закрыть")} className="glass-soft rounded-full p-2 text-[var(--tx-dim)] hover:text-[var(--tx)] cursor-pointer"><IconClose size={17} /></button>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto scroll-slim px-4 pb-4 space-y-3">
            <div className="relative mx-auto flex items-center justify-center rounded-2xl overflow-hidden bg-black/35 border border-[var(--g-border)] p-2"
              style={{ maxHeight: "46dvh" }}>
              {loading && <div className="w-full h-[220px] flex items-center justify-center"><Spinner size={26} /></div>}
              {error && <div className="w-full h-[180px] flex items-center justify-center text-[13px] text-[var(--danger)]">{error}</div>}
              {!loading && !error && (
                <div ref={wrapRef} className="relative inline-block max-w-full touch-none select-none" onPointerMove={onDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
                  <canvas ref={previewRef} className="block max-w-full max-h-[42dvh] w-auto h-auto rounded-xl pointer-events-none" />
                  <div className="absolute inset-0 pointer-events-none">
                    {/* затемнение вне кропа (без тяжёлого box-shadow) */}
                    <div className="absolute inset-0 bg-black/45" />
                    <div className="absolute bg-black/45" style={{ left: 0, right: 0, top: 0, height: `${crop.y * 100}%` }} />
                    <div className="absolute bg-black/45" style={{ left: 0, right: 0, top: `${(crop.y + crop.h) * 100}%`, bottom: 0 }} />
                    <div className="absolute bg-black/45" style={{ left: 0, width: `${crop.x * 100}%`, top: `${crop.y * 100}%`, height: `${crop.h * 100}%` }} />
                    <div className="absolute bg-black/45" style={{ left: `${(crop.x + crop.w) * 100}%`, right: 0, top: `${crop.y * 100}%`, height: `${crop.h * 100}%` }} />
                    <div className="absolute"
                      style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%`,
                        outline: "2px solid var(--acc)" }} />
                    <div className="absolute pointer-events-auto cursor-move" data-crop-area
                      style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }}
                      onPointerDown={(e) => startDrag(e, "move")} />
                    {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                      <div key={corner} data-crop-handle={corner}
                        onPointerDown={(e) => startDrag(e, corner)}
                        className="absolute pointer-events-auto w-6 h-6 rounded-full border-2 border-[var(--acc)] bg-[var(--bg-1)] cursor-pointer"
                        style={{
                          left: `${(corner.includes("w") ? crop.x : crop.x + crop.w) * 100}%`,
                          top: `${(corner.includes("n") ? crop.y : crop.y + crop.h) * 100}%`,
                          transform: "translate(-50%, -50%)",
                          touchAction: "none",
                        }} />
                    ))}
                  </div>
                </div>
              )}
            </div>

            {!isAvatar && (
              <div className="flex flex-wrap items-center gap-1.5">
                {aspectOptions.map((a) => (
                  <button key={a.id} type="button" onClick={() => applyAspect(a.id)}
                    className={`rounded-full px-3 py-1.5 text-[12px] font-bold control-motion cursor-pointer ${aspectId === a.id ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "glass-soft text-[var(--tx-dim)]"}`}>
                    {__t(a.label)}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setRotation((r) => (r + 90) % 360)} className="glass-soft rounded-xl px-3 py-2 text-[12px] font-bold text-[var(--tx)] inline-flex items-center gap-1.5 cursor-pointer">
                <IconRefreshCw size={14} /> {__t("Повернуть")}
              </button>
              <button type="button" onClick={() => setFlipH((v) => !v)} aria-pressed={flipH} className={`rounded-xl px-3 py-2 text-[12px] font-bold cursor-pointer control-motion ${flipH ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "glass-soft text-[var(--tx)]"}`}>
                {__t("Отразить ↔")}
              </button>
              <button type="button" onClick={() => setFlipV((v) => !v)} aria-pressed={flipV} className={`rounded-xl px-3 py-2 text-[12px] font-bold cursor-pointer control-motion ${flipV ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "glass-soft text-[var(--tx)]"}`}>
                {__t("Отразить ↕")}
              </button>
              <button type="button" onClick={() => { setAdj({ ...DEFAULT_ADJUSTMENTS }); setPreset("none"); setRotation(0); setFlipH(false); setFlipV(false); }} className="glass-soft rounded-xl px-3 py-2 text-[12px] font-bold text-[var(--tx-dim)] cursor-pointer">
                {__t("Сбросить")}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {([["brightness", "Яркость", 0.5, 1.6], ["contrast", "Контраст", 0.5, 1.6], ["saturation", "Насыщенность", 0, 2]] as const).map(([key, label, min, max]) => (
                <label key={key} className="glass-soft rounded-xl px-3 py-2 block">
                  <span className="flex items-center justify-between text-[11.5px] font-bold text-[var(--tx-dim)] mb-1">
                    <span>{__t(label)}</span><span>{Math.round(adj[key] * 100)}%</span>
                  </span>
                  <input type="range" min={min} max={max} step="0.01" value={adj[key]} aria-label={__t(label)}
                    onChange={(e) => setAdj((a) => ({ ...a, [key]: parseFloat(e.target.value) }))}
                    className="w-full accent-[var(--acc)]" />
                </label>
              ))}
            </div>

            <div>
              <div className="text-[11.5px] font-bold text-[var(--tx-faint)] mb-1.5">{__t("Эффекты")}</div>
              <div className="flex flex-wrap gap-1.5">
                {FILTER_PRESETS.map((p) => (
                  <button key={p.id} type="button" onClick={() => setPreset(p.id)} aria-pressed={preset === p.id}
                    className={`rounded-full px-3 py-1.5 text-[12px] font-bold cursor-pointer control-motion ${preset === p.id ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "glass-soft text-[var(--tx-dim)]"}`}>
                    {__t(p.label)}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="shrink-0 flex items-center gap-2 px-4 py-3 border-t border-[var(--g-border)] pb-[calc(12px+env(safe-area-inset-bottom))] sm:pb-3">
            <GlassButton variant="soft" className="flex-1" onClick={onCancel}>{__t("Отмена")}</GlassButton>
            <GlassButton variant="primary" className="flex-1" onClick={apply} disabled={!baseCanvas || loading || !!error} data-photo-apply>
              <IconCheck size={17} /> {isAvatar ? __t("Сохранить фото") : __t("Готово")}
            </GlassButton>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

export default PhotoEditor;
