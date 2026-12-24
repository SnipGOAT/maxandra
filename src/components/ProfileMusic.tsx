import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import * as net from "../lib/net";
import * as db from "../lib/db";
import { globalPlayer } from "../lib/globalPlayer";
import { fileToDataURL, formatBytes } from "../lib/utils";
import { GlassButton, IconPause, IconPin, IconPlay, IconPlus, IconTrash, MODAL_BACKDROP, ModalPortal, Spinner } from "./ui";
import { useApp } from "../state/store";

/* Любимая музыка в профиле: закреплённый трек + все добавленные песни.
   Любой пользователь может открыть чужой профиль и воспроизвести треки —
   звук идёт через общий глобальный плеер (GlobalPlayerBar). */

function useTrackUrl(fileRef: string): string | null {
  const [url, setUrl] = useState<string | null>(() => db.attachmentUrl({ file_ref: fileRef }));
  useEffect(() => {
    let alive = true;
    const sync = () => { if (alive) setUrl(db.attachmentUrl({ file_ref: fileRef })); };
    sync();
    const unsub = db.subscribeFileUrlReady(fileRef, sync);
    return () => { alive = false; unsub(); };
  }, [fileRef]);
  return url;
}

function TrackItem({ track, own, featured, busy, onPin, onDelete }: {
  track: net.MusicTrack; own: boolean; featured?: boolean; busy?: boolean;
  onPin?: (t: net.MusicTrack) => void; onDelete?: (t: net.MusicTrack) => void;
}) {
  const url = useTrackUrl(track.fileRef);
  const pstate = useSyncExternalStore(globalPlayer.subscribe, globalPlayer.getState);
  const isCurrent = !!url && pstate.track?.src === url;
  const playing = isCurrent && pstate.playing;
  const toggle = () => {
    if (!url) return;
    if (isCurrent) globalPlayer.toggle();
    else globalPlayer.playTrack({ src: url, title: track.title, subtitle: track.artist || "Любимая музыка", kind: "audio" });
  };
  const playClass = featured
    ? "w-12 h-12 rounded-full flex items-center justify-center shrink-0 control-motion cursor-pointer bg-[var(--acc)] text-[var(--acc-ink)] disabled:opacity-50 disabled:cursor-not-allowed"
    : "w-9 h-9 rounded-full flex items-center justify-center shrink-0 control-motion cursor-pointer glass-soft text-[var(--acc)] disabled:opacity-50 disabled:cursor-not-allowed";
  const iconSize = featured ? 22 : 16;
  return (
    <div
      data-music-track={track.id}
      data-music-pinned={track.pinned ? "1" : "0"}
      className={featured
        ? "glass-soft rounded-2xl p-3 flex items-center gap-3"
        : "rounded-xl px-1.5 py-2 flex items-center gap-2.5 hover:bg-[var(--g-hover)] control-motion"}
    >
      <button type="button" onClick={toggle} disabled={!url} aria-label={playing ? `Пауза: ${track.title}` : `Воспроизвести: ${track.title}`}
        title={playing ? "Пауза" : "Воспроизвести"} className={playClass}>
        {!url ? <Spinner size={featured ? 18 : 13} /> : playing ? <IconPause size={iconSize} /> : <IconPlay size={iconSize} />}
      </button>
      <div className="min-w-0 flex-1">
        {featured && (
          <div className="flex items-center gap-1.5 text-[10.5px] font-bold text-[var(--acc)] mb-0.5">
            <IconPin size={12} /> Закреплённый трек
          </div>
        )}
        <div className={`font-bold text-[var(--tx)] truncate ${featured ? "text-[14.5px]" : "text-[13px]"}`} title={track.title}>{track.title}</div>
        <div className="text-[11.5px] text-[var(--tx-dim)] truncate mt-0.5" title={track.artist || undefined}>
          {track.artist || "Без исполнителя"}
        </div>
      </div>
      {own && (
        <div className="flex items-center gap-1 shrink-0">
          <button type="button" onClick={() => onPin?.(track)} disabled={busy}
            aria-label={track.pinned ? `Открепить трек: ${track.title}` : `Закрепить трек: ${track.title}`}
            aria-pressed={track.pinned}
            title={track.pinned ? "Открепить" : "Закрепить"}
            className={`p-2 rounded-full glass-soft control-motion cursor-pointer disabled:opacity-50 ${track.pinned ? "text-[var(--acc)]" : "text-[var(--tx-dim)] hover:text-[var(--acc)]"}`}>
            <IconPin size={15} />
          </button>
          <button type="button" onClick={() => onDelete?.(track)} disabled={busy}
            aria-label={`Удалить трек: ${track.title}`} title="Удалить трек"
            className="p-2 rounded-full glass-soft text-[var(--tx-dim)] hover:text-[var(--danger)] control-motion cursor-pointer disabled:opacity-50">
            <IconTrash size={15} />
          </button>
        </div>
      )}
    </div>
  );
}

export default function ProfileMusic({ userId, own = false }: { userId: string; own?: boolean }) {
  const { pushToast } = useApp();
  const [tracks, setTracks] = useState<net.MusicTrack[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pending, setPending] = useState<{ file: File; title: string; artist: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void net.apiUserMusic(userId).then((list) => { if (alive) setTracks(list); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [userId]);

  useEffect(() => {
    if (!pending) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) setPending(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, busy]);

  const pickFile = (f: File | undefined) => {
    if (!f) return;
    if (!net.isServer()) { pushToast("error", "Добавление музыки доступно при подключении к серверу"); return; }
    const okMime = f.type.startsWith("audio/") || /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|weba|webm)$/i.test(f.name || "");
    if (!okMime) { pushToast("error", "Можно добавить только аудиофайл"); return; }
    if (f.size <= 0) { pushToast("error", "Пустой аудиофайл"); return; }
    if (f.size > 20 * 1024 * 1024) { pushToast("error", "Аудиофайл до 20 МБ"); return; }
    const base = (f.name || "Трек").replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim().slice(0, 120) || "Трек";
    setPending({ file: f, title: base, artist: "" });
  };

  const submitTrack = async () => {
    if (!pending || busy) return;
    const title = pending.title.trim().slice(0, 120) || pending.file.name.replace(/\.[^.]+$/, "").slice(0, 120) || "Трек";
    const artist = pending.artist.trim().slice(0, 120);
    setBusy(true);
    try {
      const dataUrl = await fileToDataURL(pending.file);
      const fileId = await net.uploadFile(pending.file.name || "track.mp3", pending.file.type || "audio/mpeg", dataUrl);
      const track = await net.apiAddMusic(fileId, title, artist);
      setTracks((prev) => [track, ...prev.filter((t) => t.id !== track.id)]);
      setPending(null);
      pushToast("success", "Трек добавлен в профиль", title);
    } catch (e) {
      pushToast("error", "Не удалось добавить трек", e instanceof Error ? e.message : undefined);
    } finally { setBusy(false); }
  };

  const togglePin = async (track: net.MusicTrack) => {
    if (busyId) return;
    setBusyId(track.id);
    try {
      const pinned = await net.apiPinMusic(track.id);
      setTracks((prev) => prev.map((t) => ({ ...t, pinned: pinned && t.id === track.id })));
      pushToast("success", pinned ? "Трек закреплён" : "Закрепление снято", track.title);
    } catch (e) {
      pushToast("error", "Не удалось изменить закрепление", e instanceof Error ? e.message : undefined);
    } finally { setBusyId(null); }
  };

  const deleteTrack = async (track: net.MusicTrack) => {
    if (busyId) return;
    setBusyId(track.id);
    try {
      await net.apiDeleteMusic(track.id);
      setTracks((prev) => prev.filter((t) => t.id !== track.id));
      pushToast("success", "Трек удалён из профиля", track.title);
    } catch (e) {
      pushToast("error", "Не удалось удалить трек", e instanceof Error ? e.message : undefined);
    } finally { setBusyId(null); }
  };

  const pinned = tracks.find((t) => t.pinned) || null;
  const rest = pinned ? tracks.filter((t) => t.id !== pinned.id) : tracks;

  return (
    <section className="glass rounded-[var(--radius-panel)] overflow-hidden" data-music-section={userId}>
      <div className="px-4 py-3 flex items-center gap-3 border-b border-[var(--g-border)]">
        <span className="glass-flat rounded-xl p-2.5 text-[var(--acc)] shrink-0">
          <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18V5l11-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></svg>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-bold text-[14px] text-[var(--tx)]">Любимая музыка</span>
          <span className="block text-[11.5px] text-[var(--tx-faint)] mt-0.5">
            {tracks.length > 0 ? "Закреплённый трек и все добавленные песни" : own ? "Добавьте любимые треки — их увидят в вашем профиле" : "Пользователь пока не добавил треки"}
          </span>
        </span>
        {own && (
          <>
            <GlassButton variant="soft" size="sm" onClick={() => fileRef.current?.click()} aria-label="Добавить трек в профиль">
              <IconPlus size={15} /> Добавить
            </GlassButton>
            <input ref={fileRef} type="file" accept="audio/*,.mp3,.wav,.ogg,.opus,.m4a,.aac,.flac,.weba,.webm" hidden
              aria-label="Аудиофайл для профиля"
              onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ""; }} />
          </>
        )}
      </div>
      <div className="p-3">
        {loading ? (
          <div className="flex items-center justify-center py-5"><Spinner size={22} /></div>
        ) : tracks.length === 0 ? (
          <div className="text-center text-[12.5px] text-[var(--tx-faint)] py-3">
            {own ? "Любимой музыки пока нет — нажмите «Добавить»" : "Треков пока нет"}
          </div>
        ) : (
          <div className="space-y-2">
            {pinned && (
              <TrackItem track={pinned} own={own} featured busy={busyId === pinned.id} onPin={togglePin} onDelete={deleteTrack} />
            )}
            {rest.length > 0 && (
              <div className="space-y-1">
                {pinned && <div className="text-[11px] font-bold text-[var(--tx-faint)] px-1.5 pt-1">Ранее добавленные</div>}
                {rest.map((t) => (
                  <TrackItem key={t.id} track={t} own={own} busy={busyId === t.id} onPin={togglePin} onDelete={deleteTrack} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {pending && (
        <ModalPortal>
        <div className="fixed inset-0 z-[85] flex items-center justify-center p-4" style={MODAL_BACKDROP} onClick={() => { if (!busy) setPending(null); }}>
          <div role="dialog" aria-modal="true" aria-label="Добавить трек в профиль"
            className="glass-panel rounded-[var(--radius-panel)] p-5 w-full max-w-[420px]" onClick={(e) => e.stopPropagation()}>
            <div className="font-display font-bold text-[17px] text-[var(--tx)]">Добавить трек</div>
            <p className="text-[12px] text-[var(--tx-faint)] mt-1 mb-4 truncate">{pending.file.name} · {formatBytes(pending.file.size)}</p>
            <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1">Название трека</label>
            <input className="field mb-3" value={pending.title} maxLength={120} autoFocus aria-label="Название трека"
              onChange={(e) => setPending((p) => p ? { ...p, title: e.target.value } : p)} />
            <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1">Исполнитель (необязательно)</label>
            <input className="field mb-4" value={pending.artist} maxLength={120} aria-label="Исполнитель"
              onChange={(e) => setPending((p) => p ? { ...p, artist: e.target.value } : p)} />
            <div className="flex gap-2">
              <GlassButton variant="soft" className="flex-1" onClick={() => setPending(null)} disabled={busy}>Отмена</GlassButton>
              <GlassButton variant="primary" className="flex-1" onClick={() => void submitTrack()} disabled={busy}>
                {busy ? <Spinner size={16} /> : "Добавить в профиль"}
              </GlassButton>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
    </section>
  );
}
