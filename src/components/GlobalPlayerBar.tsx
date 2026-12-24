import { useSyncExternalStore } from "react";
import { globalPlayer } from "../lib/globalPlayer";
import { formatDuration } from "../lib/utils";
import { IconClose, IconDownload, IconPause, IconPlay } from "./ui";

/** Глобальная планка аудиоплеера: остаётся поверх интерфейса при переходах между
 *  чатами/экранами (и поверх открытого профиля/шторки z-70, чтобы музыку из
 *  чужого профиля было видно и можно было управлять ей на телефоне — до модалок
 *  z-80, звонков z-85 и тостов z-90). */
export default function GlobalPlayerBar() {
  const st = useSyncExternalStore(globalPlayer.subscribe, globalPlayer.getState);
  if (!st.track) return null;
  const { track, playing, currentTime, duration, buffered, error } = st;
  const frac = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  return (
    <div className="fixed left-1/2 -translate-x-1/2 bottom-[calc(76px+env(safe-area-inset-bottom))] sm:bottom-[calc(88px+env(safe-area-inset-bottom))] z-[72] w-[min(560px,calc(100vw-1.5rem))]" role="region" aria-label="Аудиоплеер">
      <div className="glass-deep rounded-[var(--radius-panel)] px-3.5 py-3 flex items-center gap-3">
        <button
          onClick={() => globalPlayer.toggle()}
          aria-label={playing ? "Пауза" : "Играть"}
          className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--acc-ink)] shrink-0 cursor-pointer control-motion hover:opacity-90"
          style={{ background: "var(--acc)" }}>
          {playing
            ? <span className="flex gap-[3.5px]"><span className="w-[3.5px] h-4 bg-current rounded-sm" /><span className="w-[3.5px] h-4 bg-current rounded-sm" /></span>
            : <IconPlay size={19} sw={2.2} />}
        </button>
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline gap-2 min-w-0">
            <span className="font-bold text-[13.5px] text-[var(--tx)] truncate min-w-0">{track.title}</span>
            {track.subtitle && <span className="text-[11.5px] text-[var(--tx-faint)] truncate shrink-0 max-w-[45%]">{track.subtitle}</span>}
          </div>
          <div className="flex items-center gap-2 mt-1.5">
            <span className="text-[10.5px] font-bold text-[var(--tx-faint)] w-8 shrink-0">{formatDuration(Math.round(currentTime))}</span>
            <div className="relative flex-1 h-5 flex items-center cursor-pointer" role="slider" aria-label="Позиция воспроизведения" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(frac * 100)}
              onPointerDown={(e) => {
                const el = e.currentTarget as HTMLElement;
                el.setPointerCapture(e.pointerId);
                const move = (ev: PointerEvent) => {
                  const r = el.getBoundingClientRect();
                  globalPlayer.seek((ev.clientX - r.left) / r.width);
                };
                move(e.nativeEvent);
                const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); };
                el.addEventListener("pointermove", move);
                el.addEventListener("pointerup", up);
              }}>
              <div className="relative w-full h-1.5 rounded-full overflow-hidden" style={{ background: "color-mix(in srgb, var(--tx) 14%, transparent)" }}>
                <div className="absolute inset-y-0 left-0 w-full origin-left rounded-full control-motion" style={{ transform: `scaleX(${Math.min(1, Math.max(0, buffered))})`, background: "color-mix(in srgb, var(--acc) 35%, transparent)" }} />
                <div className="absolute inset-y-0 left-0 w-full origin-left rounded-full control-motion" style={{ transform: `scaleX(${Math.min(1, Math.max(0, frac))})`, background: "var(--acc)" }} />
              </div>
            </div>
            <span className="text-[10.5px] font-bold text-[var(--tx-faint)] w-8 text-right shrink-0">{duration ? formatDuration(Math.round(duration)) : "—"}</span>
          </div>
          {error && <div className="text-[11px] font-bold text-[var(--danger)] mt-0.5">Не воспроизводится — нажмите кнопку ещё раз</div>}
        </div>
        <a href={track.src} download={track.title} onClick={(e) => e.stopPropagation()} aria-label="Скачать"
          className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-[var(--acc-ink)] cursor-pointer control-motion hover:opacity-90"
          style={{ background: "var(--acc)" }}>
          <IconDownload size={16} sw={2.2} />
        </a>
        <button onClick={() => globalPlayer.close()} aria-label="Закрыть плеер"
          className="shrink-0 p-1.5 rounded-lg text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer">
          <IconClose size={17} />
        </button>
      </div>
    </div>
  );
}
