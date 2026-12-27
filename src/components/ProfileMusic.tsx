import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import * as net from "../lib/net";
import * as db from "../lib/db";
import { globalPlayer } from "../lib/globalPlayer";
import { fileToDataURL, formatBytes } from "../lib/utils";
import { GlassButton, IconListMusic, IconMusic, IconPause, IconPin, IconPlay, IconPlus, IconTrash, MODAL_BACKDROP, ModalPortal, Spinner, useEscapeClose } from "./ui";
import { useApp } from "../state/store";

import { translate as __t } from "../lib/i18n";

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

function TrackItem({ track, own, featured, busy, playBusy, onPlayTrack, onPin, onDelete }: {
  track: net.MusicTrack; own: boolean; featured?: boolean; busy?: boolean; playBusy?: boolean;
  onPlayTrack?: (t: net.MusicTrack) => void; onPin?: (t: net.MusicTrack) => void; onDelete?: (t: net.MusicTrack) => void;
}) {
  const url = useTrackUrl(track.fileRef);
  const pstate = useSyncExternalStore(globalPlayer.subscribe, globalPlayer.getState);
  const isCurrent = pstate.track?.userTrackId === track.id || pstate.track?.fileRef === track.fileRef || (!!url && pstate.track?.src === url);
  const playing = isCurrent && pstate.playing;
  const toggle = () => {
    if (isCurrent) { globalPlayer.toggle(); return; }
    if (onPlayTrack) { onPlayTrack(track); return; }
    if (url) globalPlayer.playTrack({ src: url, title: track.title, subtitle: track.artist || __t("Любимая музыка"), kind: "audio", fileRef: track.fileRef });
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
      <button type="button" onClick={toggle} disabled={(!url && !track.fileRef) || !!playBusy} aria-label={playing ? __t("Пауза: {0}", { 0: track.title }) : __t("Воспроизвести: {0}", { 0: track.title })}
        title={playing ? __t("Пауза") : __t("Воспроизвести")} className={playClass}>
        {playBusy ? <Spinner size={featured ? 18 : 13} /> : playing ? <IconPause size={iconSize} /> : <IconPlay size={iconSize} />}
      </button>
      <div className="min-w-0 flex-1">
        {featured && (
          <div className="flex items-center gap-1.5 text-[10.5px] font-bold text-[var(--acc)] mb-0.5">
            <IconPin size={12} /> {__t("Закреплённый трек")}</div>
        )}
        <div className={`font-bold text-[var(--tx)] truncate ${featured ? "text-[14.5px]" : "text-[13px]"}`} title={track.title}>{track.title}</div>
        <div className="text-[11.5px] text-[var(--tx-dim)] truncate mt-0.5" title={track.artist || undefined}>
          {track.artist || __t("Без исполнителя")}
        </div>
      </div>
      {own && (
        <div className="flex items-center gap-1 shrink-0">
          <button type="button" onClick={() => onPin?.(track)} disabled={busy}
            aria-label={track.pinned ? __t("Открепить трек: {0}", { 0: track.title }) : __t("Закрепить трек: {0}", { 0: track.title })}
            aria-pressed={track.pinned}
            title={track.pinned ? __t("Открепить") : __t("Закрепить")}
            className={`p-2 rounded-full glass-soft control-motion cursor-pointer disabled:opacity-50 ${track.pinned ? "text-[var(--acc)]" : "text-[var(--tx-dim)] hover:text-[var(--acc)]"}`}>
            <IconPin size={15} />
          </button>
          <button type="button" onClick={() => onDelete?.(track)} disabled={busy}
            aria-label={__t("Удалить трек: {0}", { 0: track.title })} title={__t("Удалить трек")}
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
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pending, setPending] = useState<{ file: File; title: string; artist: string } | null>(null);
  const [pinNow, setPinNow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [playBusyId, setPlayBusyId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void net.apiUserMusic(userId)
      .then((list) => { if (alive) { setTracks(list); setLoadError(null); } })
      .catch((e: unknown) => { if (alive) setLoadError(e instanceof Error ? e.message : __t("Не удалось загрузить музыку")); })
      .finally(() => { if (alive) setLoading(false); });
    const onChanged = () => { void net.apiUserMusic(userId).then((list) => { if (alive) { setTracks(list); setLoadError(null); } }).catch(() => { /* временная ошибка */ }); };
    window.addEventListener("maxandra:music-changed", onChanged);
    return () => { alive = false; window.removeEventListener("maxandra:music-changed", onChanged); };
  }, [userId]);

  useEscapeClose(!!pending, () => { if (!busy) setPending(null); });

  const pickFile = (f: File | undefined) => {
    if (!f) return;
    if (!net.isServer()) { pushToast("error", __t("Добавление музыки доступно при подключении к серверу")); return; }
    const okMime = f.type.startsWith("audio/") || /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|weba|webm)$/i.test(f.name || "");
    if (!okMime) { pushToast("error", __t("Можно добавить только аудиофайл")); return; }
    if (f.size <= 0) { pushToast("error", __t("Пустой аудиофайл")); return; }
    if (f.size > 20 * 1024 * 1024) { pushToast("error", __t("Аудиофайл до 20 МБ")); return; }
    const base = (f.name || __t("Трек")).replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim().slice(0, 120) || __t("Трек");
    setPinNow(false);
    setPending({ file: f, title: base, artist: "" });
  };

  const submitTrack = async () => {
    if (!pending || busy) return;
    const title = pending.title.trim().slice(0, 120) || pending.file.name.replace(/\.[^.]+$/, "").slice(0, 120) || __t("Трек");
    const artist = pending.artist.trim().slice(0, 120);
    setBusy(true);
    try {
      const dataUrl = await fileToDataURL(pending.file);
      const fileId = await net.uploadFile(pending.file.name || "track.mp3", pending.file.type || "audio/mpeg", dataUrl);
      await net.apiAddMusic(fileId, title, artist, { pin: pinNow });
      const list = await net.apiUserMusic(userId);
      setTracks(list);
      setPending(null);
      setPinNow(false);
      pushToast("success", pinNow ? __t("Трек добавлен и закреплён") : __t("Трек добавлен в профиль"), title);
      window.dispatchEvent(new Event("maxandra:music-changed"));
    } catch (e) {
      pushToast("error", __t("Не удалось добавить трек"), e instanceof Error ? e.message : undefined);
    } finally { setBusy(false); }
  };

  const playTrackInQueue = async (clicked: net.MusicTrack) => {
    if (playBusyId) return;
    setPlayBusyId(clicked.id);
    try {
      const pairs = await Promise.all(tracks.map(async (item) => {
        let src = "";
        try { src = await net.fileUrl(item.fileRef); } catch { /* fallback */ }
        if (!src) src = db.attachmentUrl({ file_ref: item.fileRef }) || "";
        return { item, src };
      }));
      const ok = pairs.filter((p) => p.src);
      let idx = ok.findIndex((p) => p.item.id === clicked.id);
      if (idx < 0) { pushToast("error", __t("Не удалось открыть аудиофайл")); return; }
      const queue = ok.map(({ item, src }) => ({
        src, title: item.title, subtitle: item.artist || undefined, kind: "audio" as const,
        userTrackId: item.id, fileRef: item.fileRef, ownerId: userId,
      }));
      globalPlayer.playQueue(queue, idx, { type: "user", userId });
    } finally {
      setPlayBusyId(null);
    }
  };

  const togglePin = async (track: net.MusicTrack) => {
    if (busyId) return;
    setBusyId(track.id);
    try {
      const pinned = await net.apiPinMusic(track.id);
      setTracks((prev) => prev.map((t) => ({ ...t, pinned: pinned && t.id === track.id })));
      const list = await net.apiUserMusic(userId);
      if (list.length) setTracks(list);
      pushToast("success", pinned ? __t("Трек закреплён") : __t("Закрепление снято"), track.title);
      window.dispatchEvent(new Event("maxandra:music-changed"));
    } catch (e) {
      pushToast("error", __t("Не удалось изменить закрепление"), e instanceof Error ? e.message : undefined);
    } finally { setBusyId(null); }
  };

  const deleteTrack = async (track: net.MusicTrack) => {
    if (busyId) return;
    setBusyId(track.id);
    try {
      await net.apiDeleteMusic(track.id);
      setTracks((prev) => prev.filter((t) => t.id !== track.id));
      if (globalPlayer.getState().track?.userTrackId === track.id) globalPlayer.close();
      else globalPlayer.removeByFileRef(track.fileRef);
      pushToast("success", __t("Трек удалён из профиля"), track.title);
      window.dispatchEvent(new Event("maxandra:music-changed"));
    } catch (e) {
      pushToast("error", __t("Не удалось удалить трек"), e instanceof Error ? e.message : undefined);
    } finally { setBusyId(null); }
  };

  const pinned = tracks.find((t) => t.pinned) || null;
  const rest = pinned ? tracks.filter((t) => t.id !== pinned.id) : tracks;

  return (
    <section className="glass rounded-[var(--radius-panel)] overflow-hidden" data-music-section={userId}>
      <div className="px-4 py-3 flex flex-wrap items-center gap-2.5 border-b border-[var(--g-border)]">
        <span className="glass-flat rounded-xl p-2.5 text-[var(--acc)] shrink-0">
          <IconMusic size={18} />
        </span>
        <span className="min-w-[140px] flex-1">
          <span className="block font-bold text-[14px] text-[var(--tx)]">{__t("Любимая музыка")}</span>
          <span className="block text-[11.5px] text-[var(--tx-faint)] mt-0.5">
            {loadError ? loadError : tracks.length > 0 ? __t("Закреплённый трек и все добавленные песни") : own ? __t("Добавьте любимые треки — их увидят в вашем профиле") : __t("Пользователь пока не добавил треки")}
          </span>
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          <GlassButton variant="ghost" size="sm" onClick={() => globalPlayer.openPlaylist({ type: "user", userId })} aria-label={__t("Открыть плейлист")} title={__t("Открыть плейлист")}>
            <IconListMusic size={15} />
          </GlassButton>
          {own && (
            <>
              <GlassButton variant="soft" size="sm" onClick={() => fileRef.current?.click()} aria-label={__t("Добавить трек в профиль")}>
                <IconPlus size={15} /> {__t("Добавить")}</GlassButton>
              <input ref={fileRef} type="file" accept="audio/*,.mp3,.wav,.ogg,.opus,.m4a,.aac,.flac,.weba,.webm" hidden
                aria-label={__t("Аудиофайл для профиля")}
                onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ""; }} />
            </>
          )}
        </div>
      </div>
      <div className="p-3">
        {loading ? (
          <div className="flex items-center justify-center py-5"><Spinner size={22} /></div>
        ) : tracks.length === 0 ? (
          <div className="text-center text-[12.5px] text-[var(--tx-faint)] py-3">
            {own ? __t("Любимой музыки пока нет — нажмите «Добавить»") : __t("Треков пока нет")}
          </div>
        ) : (
          <div className="space-y-2">
            {pinned && (
              <TrackItem track={pinned} own={own} featured busy={busyId === pinned.id} playBusy={playBusyId === pinned.id} onPlayTrack={(t) => void playTrackInQueue(t)} onPin={togglePin} onDelete={deleteTrack} />
            )}
            {rest.length > 0 && (
              <div className="space-y-1">
                {pinned && <div className="text-[11px] font-bold text-[var(--tx-faint)] px-1.5 pt-1">{__t("Ранее добавленные")}</div>}
                {rest.map((t) => (
                  <TrackItem key={t.id} track={t} own={own} busy={busyId === t.id} playBusy={playBusyId === t.id} onPlayTrack={(t) => void playTrackInQueue(t)} onPin={togglePin} onDelete={deleteTrack} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {pending && (
        <ModalPortal>
        <div className="fixed inset-0 z-[85] flex items-center justify-center p-4" style={MODAL_BACKDROP} onClick={() => { if (!busy) setPending(null); }}>
          <div role="dialog" aria-modal="true" aria-label={__t("Добавить трек в профиль")}
            className="glass-panel rounded-[var(--radius-panel)] p-5 w-full max-w-[420px]" onClick={(e) => e.stopPropagation()}>
            <div className="font-display font-bold text-[17px] text-[var(--tx)]">{__t("Добавить трек")}</div>
            <p className="text-[12px] text-[var(--tx-faint)] mt-1 mb-4 truncate">{pending.file.name} · {formatBytes(pending.file.size)}</p>
            <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1">{__t("Название трека")}</label>
            <input className="field mb-3" value={pending.title} maxLength={120} autoFocus aria-label={__t("Название трека")}
              onChange={(e) => setPending((p) => p ? { ...p, title: e.target.value } : p)} />
            <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1">{__t("Исполнитель (необязательно)")}</label>
            <input className="field mb-3" value={pending.artist} maxLength={120} aria-label={__t("Исполнитель")}
              onChange={(e) => setPending((p) => p ? { ...p, artist: e.target.value } : p)} />
            <div className="glass-soft rounded-xl p-1 flex gap-1 mb-4">
              <button type="button" disabled={busy} aria-pressed={!pinNow} onClick={() => setPinNow(false)}
                className={`liquid-segment flex-1 ${!pinNow ? "is-active" : ""}`}>{__t("Просто в список")}</button>
              <button type="button" disabled={busy} aria-pressed={pinNow} onClick={() => setPinNow(true)}
                className={`liquid-segment flex-1 ${pinNow ? "is-active" : ""}`}>{__t("Закрепить сразу")}</button>
            </div>
            <div className="flex gap-2">
              <GlassButton variant="soft" className="flex-1" onClick={() => setPending(null)} disabled={busy}>{__t("Отмена")}</GlassButton>
              <GlassButton variant="primary" className="flex-1" onClick={() => void submitTrack()} disabled={busy}>
                {busy ? <Spinner size={16} /> : __t("Добавить в профиль")}
              </GlassButton>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
    </section>
  );
}

/** Компактная плашка закреплённого трека под плитками профиля — открывает шторку плейлиста. */
export function PinnedMusicPill({ userId }: { userId: string }) {
  const [tracks, setTracks] = useState<net.MusicTrack[]>([]);

  useEffect(() => {
    let alive = true;
    const load = () => {
      void net.apiUserMusic(userId).then((list) => { if (alive) setTracks(list); }).catch(() => {});
    };
    load();
    window.addEventListener("maxandra:music-changed", load);
    return () => { alive = false; window.removeEventListener("maxandra:music-changed", load); };
  }, [userId]);

  const track = tracks.find((t) => t.pinned) || null;
  if (!track) return null;

  return (
    <button type="button" onClick={() => globalPlayer.openPlaylist({ type: "user", userId })} data-music-pill
      aria-label={__t("Открыть плейлист: {0}", { 0: track.title })} title={__t("Открыть плейлист")}
      className="mt-2.5 max-w-full inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 glass-soft text-[12px] font-semibold text-[var(--tx)] cursor-pointer control-motion">
      <span className="text-[var(--acc)] shrink-0"><IconMusic size={14} /></span>
      <span className="truncate min-w-0">{track.artist ? `${track.artist} - ` : ""}{track.title}</span>
      <span className="shrink-0 text-[var(--tx-faint)] text-[14px] leading-none">›</span>
    </button>
  );
}
