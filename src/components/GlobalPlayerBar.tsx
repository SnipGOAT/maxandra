import { useEffect, useSyncExternalStore } from "react";
import { globalPlayer } from "../lib/globalPlayer";
import { IconClose, IconPause, IconPlay } from "./ui";

/** Компактная полоска плеера, закреплённая сверху поверх интерфейса (z-72 — над шторкой
 *  чужого профиля z-70, но ниже шторки плейлиста z-80 и под шапкой «Профиль» с крестиком).
 *  Основной Shell сдвигается вниз на --player-bar-h, поэтому шапки чатов не перекрываются. */
export default function GlobalPlayerBar() {
  const st = useSyncExternalStore(globalPlayer.subscribe, globalPlayer.getState);
  const hasTrack = !!st.track;
  useEffect(() => {
    document.documentElement.style.setProperty("--player-bar-h", hasTrack ? "46px" : "0px");
    return () => { document.documentElement.style.setProperty("--player-bar-h", "0px"); };
  }, [hasTrack]);
  if (!st.track) return null;
  const { track, playing } = st;
  const openList = () => globalPlayer.openPlaylist(st.playlistSource || { type: "queue" });

  return (
    <div className="fixed left-0 right-0 z-[72] h-[46px] border-b border-[var(--g-border)] bg-[var(--bg-1)] px-3 flex items-center gap-2" style={{ top: "calc(var(--garland-zone, 0px) + env(safe-area-inset-top))" }} role="region" aria-label="Аудиоплеер">
      <button type="button" onClick={(e) => { e.stopPropagation(); globalPlayer.toggle(); }}
        aria-label={playing ? "Пауза" : "Играть"} title={playing ? "Пауза" : "Играть"}
        className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--acc-ink)] shrink-0 cursor-pointer control-motion"
        style={{ background: "var(--acc)" }}>
        {playing ? <IconPause size={15} /> : <IconPlay size={15} sw={2.2} />}
      </button>
      <button type="button" onClick={(e) => { e.stopPropagation(); openList(); }}
        title={track.subtitle ? `${track.subtitle} - ${track.title}` : track.title}
        className="flex-1 min-w-0 text-left truncate cursor-pointer font-bold text-[13px] text-[var(--tx)] hover:text-[var(--acc)] control-motion">
        {track.subtitle ? `${track.subtitle} - ` : ""}{track.title}
      </button>
      <button type="button" onClick={(e) => { e.stopPropagation(); openList(); }}
        aria-label="Плейлист" title="Плейлист"
        className="shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-[var(--tx-dim)] hover:text-[var(--acc)] cursor-pointer control-motion">
        <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h10" /></svg>
      </button>
      <button type="button" onClick={(e) => { e.stopPropagation(); globalPlayer.close(); }}
        aria-label="Закрыть плеер" title="Закрыть плеер"
        className="shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-[var(--tx-dim)] hover:text-[var(--tx)] cursor-pointer control-motion">
        <IconClose size={16} />
      </button>
    </div>
  );
}
