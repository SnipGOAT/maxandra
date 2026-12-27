import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import * as net from "../lib/net";
import * as db from "../lib/db";
import { globalPlayer } from "../lib/globalPlayer";
import type { PlayerTrack, PlaylistSource } from "../lib/globalPlayer";
import { fileToDataURL, formatDuration } from "../lib/utils";
import {
  GlassButton, IconChevronDown, IconChevronUp, IconClose, IconGripVertical, IconMusic, IconPause, IconPin, IconPlay, IconPlus, IconRepeat,
  IconSearch, IconShuffle, IconSkipBack, IconSkipForward, IconTrash,
  MODAL_BACKDROP, ModalPortal, Spinner, useEscapeClose,
} from "./ui";
import { useApp } from "../state/store";

interface ChatAudioItem {
  id: string;
  fileRef?: string;
  inline?: string;
  fileName: string;
  mime: string;
  title: string;
  artist: string;
}

function NoteIcon({ size = 16, className = "" }: { size?: number; className?: string }) {
  return <IconMusic size={size} className={className} />;
}

async function resolveFileRefSrc(fileRef: string): Promise<string> {
  try {
    const u = await net.fileUrl(fileRef);
    if (u) return u;
  } catch { /* fallback below */ }
  return db.attachmentUrl({ file_ref: fileRef }) || "";
}

async function resolveChatItemSrc(item: ChatAudioItem): Promise<string> {
  if (item.fileRef) return resolveFileRefSrc(item.fileRef);
  return item.inline || "";
}

export default function PlaylistSheet() {
  const { user, pushToast, tick } = useApp();
  const st = useSyncExternalStore(globalPlayer.subscribe, globalPlayer.getState);
  const source = useMemo<PlaylistSource>(() => st.playlistSource ?? { type: "queue" }, [st.playlistSource]);

  const [tracks, setTracks] = useState<net.MusicTrack[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reorderBusy, setReorderBusy] = useState(false);
  const [playBusy, setPlayBusy] = useState(false);
  const playBusyRef = useRef(false);
  const [pinBusyId, setPinBusyId] = useState<string | null>(null);
  const [musicError, setMusicError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragFromRef = useRef<number | null>(null);
  const reqSeqRef = useRef(0);

  const closePlaylist = useCallback(() => globalPlayer.closePlaylist(), []);
  useEscapeClose(st.playlistOpen, closePlaylist);

  useEffect(() => {
    if (!st.playlistOpen) return;
    const seq = ++reqSeqRef.current;
    setQuery("");
    setSearchOpen(false);
    setMusicError(null);
    if (source.type === "user") {
      setLoading(true);
      void net.apiUserMusic(source.userId)
        .then((list) => { if (seq === reqSeqRef.current) { setTracks(list); setMusicError(null); } })
        .catch((e: unknown) => { if (seq === reqSeqRef.current) { setTracks([]); setMusicError(e instanceof Error ? e.message : "Не удалось загрузить плейлист"); } })
        .finally(() => { if (seq === reqSeqRef.current) setLoading(false); });
    } else {
      setTracks([]);
      setLoading(false);
    }
  }, [st.playlistOpen, source]);

  useEffect(() => {
    if (!st.playlistOpen || source.type !== "user") return;
    const uid = source.userId;
    const onChange = () => {
      void net.apiUserMusic(uid).then((list) => { setTracks(list); setMusicError(null); }).catch((e: unknown) => setMusicError(e instanceof Error ? e.message : "Не удалось загрузить плейлист"));
    };
    window.addEventListener("maxandra:music-changed", onChange);
    return () => window.removeEventListener("maxandra:music-changed", onChange);
  }, [st.playlistOpen, source]);

  const ownProfile = source.type === "user" && !!user && user.id === source.userId;

  const chatItems = useMemo<ChatAudioItem[]>(() => {
    if (source.type !== "chat" || !st.playlistOpen) return [];
    return db.chatAudioMessages(source.chatId).map((m) => {
      const raw = m.file_name || m.text || "Аудио";
      const title = m.file_name ? (m.file_name.replace(/\.[^.]+$/, "") || raw) : raw;
      return {
        id: m.id,
        fileRef: m.file_ref || undefined,
        inline: m.file_data || undefined,
        fileName: m.file_name || `${title}.mp3`,
        mime: m.file_mime || "audio/mpeg",
        title,
        artist: (() => { const u = db.getUser(m.sender_id); return u ? db.displayName(u) : "Чат"; })(),
      };
    });
  }, [source, st.playlistOpen, tick]);

  const ownerName = useMemo(() => {
    if (source.type !== "user") return "";
    const u = db.getUser(source.userId);
    return u ? db.displayName(u) : "Пользователь";
  }, [source, tick]);

  const q = query.trim().toLowerCase();
  const visibleTracks = useMemo(
    () => (q ? tracks.filter((t) => (t.title || "").toLowerCase().includes(q) || (t.artist || "").toLowerCase().includes(q)) : tracks),
    [tracks, q]
  );
  const visibleChatItems = useMemo(
    () => (q ? chatItems.filter((t) => (t.title || "").toLowerCase().includes(q) || (t.artist || "").toLowerCase().includes(q)) : chatItems),
    [chatItems, q]
  );
  const visibleQueue = useMemo(
    () => st.queue
      .map((track, index) => ({ track, index }))
      .filter(({ track }) => !q || (track.title || "").toLowerCase().includes(q) || (track.subtitle || "").toLowerCase().includes(q)),
    [st.queue, q]
  );

  if (!st.playlistOpen) return null;

  const headerTitle = source.type === "user"
    ? (ownProfile ? "Ваш плейлист" : `Плейлист ${ownerName.split(" ")[0] || "Пользователь"}`)
    : source.type === "chat"
      ? "Музыка чата"
      : "Очередь плеера";

  const playUserTrack = async (clicked: net.MusicTrack, list: net.MusicTrack[], ownerId: string) => {
    if (st.track && (st.track.userTrackId === clicked.id || st.track.fileRef === clicked.fileRef)) {
      globalPlayer.toggle();
      return;
    }
    if (playBusyRef.current) return;
    playBusyRef.current = true;
    setPlayBusy(true);
    try {
      const pairs = await Promise.all(list.map(async (item) => ({ item, src: await resolveFileRefSrc(item.fileRef) })));
      const ok = pairs.filter((p) => p.src);
      const playerTracks: PlayerTrack[] = ok.map(({ item, src }) => ({
        src, title: item.title, subtitle: item.artist || undefined, kind: "audio",
        userTrackId: item.id, fileRef: item.fileRef, ownerId,
      }));
      let idx = ok.findIndex((p) => p.item.id === clicked.id);
      if (idx < 0) {
        const src = await resolveFileRefSrc(clicked.fileRef);
        if (!src) { pushToast("error", "Не удалось открыть аудиофайл"); return; }
        playerTracks.push({ src, title: clicked.title, subtitle: clicked.artist || undefined, kind: "audio", userTrackId: clicked.id, fileRef: clicked.fileRef, ownerId });
        idx = playerTracks.length - 1;
      }
      globalPlayer.playQueue(playerTracks, idx, { type: "user", userId: ownerId });
    } finally {
      playBusyRef.current = false;
      setPlayBusy(false);
    }
  };

  const playChatAudio = async (clicked: ChatAudioItem, list: ChatAudioItem[]) => {
    if (playBusyRef.current) return;
    playBusyRef.current = true;
    setPlayBusy(true);
    try {
      const clickedSrc = await resolveChatItemSrc(clicked);
      if (st.track && clickedSrc && st.track.src === clickedSrc) {
        globalPlayer.toggle();
        return;
      }
      const pairs = await Promise.all(list.map(async (item) => ({ item, src: await resolveChatItemSrc(item) })));
      const ok = pairs.filter((p) => p.src);
      const playerTracks: PlayerTrack[] = ok.map(({ item, src }) => ({
        src, title: item.title, subtitle: item.artist || undefined, kind: "audio", fileRef: item.fileRef,
      }));
      let idx = ok.findIndex((p) => p.item.id === clicked.id);
      if (idx < 0) {
        if (!clickedSrc) { pushToast("error", "Не удалось открыть аудиофайл"); return; }
        playerTracks.push({ src: clickedSrc, title: clicked.title, subtitle: clicked.artist || undefined, kind: "audio", fileRef: clicked.fileRef });
        idx = playerTracks.length - 1;
      }
      globalPlayer.playQueue(playerTracks, idx, { type: "chat", chatId: source.type === "chat" ? source.chatId : "" });
    } finally {
      playBusyRef.current = false;
      setPlayBusy(false);
    }
  };

  const moveTrack = async (fromIdx: number, toIdx: number) => {
    if (reorderBusy || fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= tracks.length || toIdx >= tracks.length) return;
    const prevOrder = tracks;
    const next = [...tracks];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setTracks(next);
    setReorderBusy(true);
    try {
      const saved = await net.apiReorderMusic(next.map((x) => x.id));
      if (saved.length === next.length) setTracks(saved);
    } catch (e) {
      setTracks(prevOrder);
      pushToast("error", "Не удалось изменить порядок", e instanceof Error ? e.message : undefined);
    } finally {
      setReorderBusy(false);
    }
  };

  const deleteUserTrack = async (t: net.MusicTrack) => {
    if (busy) return;
    setBusy(true);
    try {
      await net.apiDeleteMusic(t.id);
      setTracks((prev) => prev.filter((x) => x.id !== t.id));
      /* Убираем трек и из очереди глобального плеера (раньше играл дальше/падал). */
      if (st.track && st.track.userTrackId === t.id) globalPlayer.close();
      else globalPlayer.removeByFileRef(t.fileRef);
      pushToast("success", "Трек удалён из плейлиста", t.title);
      window.dispatchEvent(new Event("maxandra:music-changed"));
    } catch (e) {
      pushToast("error", "Не удалось удалить трек", e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const addFromUserTrack = async (t: net.MusicTrack) => {
    if (busy) return;
    setBusy(true);
    try {
      await net.apiAddMusicFromUserTrack(t.id);
      pushToast("success", "Добавлено в вашу музыку", t.title);
      window.dispatchEvent(new Event("maxandra:music-changed"));
    } catch (e) {
      pushToast("error", "Не удалось добавить трек", e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const pinChatItem = async (item: ChatAudioItem) => {
    if (pinBusyId) return;
    setPinBusyId(item.id);
    try {
      let fileRef = item.fileRef || "";
      if (!fileRef && item.inline) {
        fileRef = await net.uploadFile(item.fileName, item.mime, item.inline);
      }
      if (!fileRef) throw new Error("Аудиофайл недоступен");
      await net.apiAddMusic(fileRef, item.title, item.artist || "", { pin: true });
      pushToast("success", "Трек закреплён в профиле", item.title);
      window.dispatchEvent(new Event("maxandra:music-changed"));
    } catch (e) {
      pushToast("error", "Не удалось закрепить трек", e instanceof Error ? e.message : undefined);
    } finally {
      setPinBusyId(null);
    }
  };

  const addCurrentToProfile = async () => {
    if (!st.track || busy || !user) return;
    setBusy(true);
    try {
      if (st.track.userTrackId) {
        await net.apiAddMusicFromUserTrack(st.track.userTrackId, { title: st.track.title, artist: st.track.subtitle || "" });
      } else if (st.track.fileRef) {
        await net.apiAddMusic(st.track.fileRef, st.track.title, st.track.subtitle || "");
      } else {
        throw new Error("Файл трека недоступен");
      }
      pushToast("success", "Добавлено в профиль", st.track.title);
      window.dispatchEvent(new Event("maxandra:music-changed"));
    } catch (e) {
      pushToast("error", "Не удалось добавить в профиль", e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const uploadLocalTrack = async (f: File | undefined) => {
    if (!f || busy || !user) return;
    const okMime = (f.type || "").startsWith("audio/") || /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|weba|webm)$/i.test(f.name || "");
    if (!okMime) { pushToast("error", "Можно добавить только аудиофайл"); return; }
    if (f.size <= 0) { pushToast("error", "Пустой аудиофайл"); return; }
    if (f.size > 20 * 1024 * 1024) { pushToast("error", "Аудиофайл больше 20 МБ", "Выберите файл поменьше"); return; }
    setBusy(true);
    try {
      const title = (f.name || "Трек").replace(/\.[^.]+$/, "").trim().slice(0, 120) || "Трек";
      const dataUrl = await fileToDataURL(f);
      const fileRef = await net.uploadFile(f.name || "track.mp3", f.type || "audio/mpeg", dataUrl);
      await net.apiAddMusic(fileRef, title, "");
      const list = await net.apiUserMusic(user.id);
      setTracks(list);
      pushToast("success", "Трек добавлен в плейлист", title);
      window.dispatchEvent(new Event("maxandra:music-changed"));
    } catch (e) {
      pushToast("error", "Не удалось добавить трек", e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const playBtnClass = (active: boolean) => active
    ? "w-10 h-10 rounded-full flex items-center justify-center shrink-0 control-motion cursor-pointer bg-[var(--acc)] text-[var(--acc-ink)]"
    : "w-10 h-10 rounded-full flex items-center justify-center shrink-0 control-motion cursor-pointer glass-soft text-[var(--acc)]";

  const frac = st.duration > 0 ? Math.min(1, Math.max(0, st.currentTime / st.duration)) : 0;

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[80] flex items-end justify-center p-0 sm:p-4" style={MODAL_BACKDROP} onClick={() => globalPlayer.closePlaylist()}>
        <div role="dialog" aria-modal="true" aria-label="Плейлист"
          className="playlist-sheet glass-panel w-full max-w-[540px] max-h-[88dvh] sm:rounded-[24px] rounded-t-[24px] flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}>

          <div className="shrink-0 border-b border-[var(--g-border)] px-4 pt-3 pb-2.5">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <div className="font-bold text-[16px] text-[var(--tx)] truncate">{headerTitle}</div>
              </div>
              {source.type === "user" && ownProfile && (
                <>
                  <button type="button" onClick={() => fileInputRef.current?.click()} disabled={busy}
                    aria-label="Добавить трек" title="Добавить трек из устройства"
                    className="w-9 h-9 rounded-xl glass-soft flex items-center justify-center text-[var(--acc)] shrink-0 cursor-pointer control-motion disabled:opacity-50">
                    <IconPlus size={18} />
                  </button>
                  <input ref={fileInputRef} type="file" accept="audio/*,.mp3,.wav,.ogg,.opus,.m4a,.aac,.flac,.weba,.webm" hidden
                    aria-label="Файл для плейлиста"
                    onChange={(e) => { void uploadLocalTrack(e.target.files?.[0]); e.target.value = ""; }} />
                </>
              )}
              <button type="button" onClick={() => setSearchOpen((v) => !v)}
                aria-label="Поиск по плейлисту" aria-pressed={searchOpen} title="Поиск по плейлисту"
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 cursor-pointer control-motion ${searchOpen ? "text-[var(--acc)] glass-soft" : "text-[var(--tx-dim)] hover:text-[var(--acc)]"}`}>
                <IconSearch size={18} />
              </button>
              <button type="button" onClick={() => globalPlayer.closePlaylist()}
                aria-label="Закрыть плейлист" title="Закрыть плейлист"
                className="w-9 h-9 rounded-xl flex items-center justify-center text-[var(--tx-dim)] hover:text-[var(--tx)] shrink-0 cursor-pointer control-motion">
                <IconClose size={18} />
              </button>
            </div>
            {searchOpen && (
              <input className="field mt-2 !py-2" placeholder="Поиск в плейлисте" aria-label="Поиск в плейлисте"
                value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto scroll-slim px-3 py-2">
            {source.type === "user" && loading ? (
              <div className="py-8 flex justify-center"><Spinner size={22} /></div>
            ) : source.type === "user" ? (
              visibleTracks.length === 0 ? (
                <div className="text-center text-[12.5px] text-[var(--tx-faint)] py-8">
                  {musicError ? `Не удалось загрузить плейлист: ${musicError}` : q ? "Ничего не найдено" : ownProfile ? "Плейлист пуст — нажмите «+», чтобы добавить трек" : "Треков пока нет"}
                </div>
              ) : (
                <div className="space-y-1">
                  {visibleTracks.map((t) => {
                    const realIdx = tracks.findIndex((x) => x.id === t.id);
                    const active = !!st.track && (st.track.userTrackId === t.id || st.track.fileRef === t.fileRef);
                    const isPlayingThis = active && st.playing;
                    return (
                      <div key={t.id}
                        draggable={ownProfile && !q}
                        onDragStart={(e) => { dragFromRef.current = realIdx; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(realIdx)); }}
                        onDragOver={(e) => { if (ownProfile && !q) e.preventDefault(); }}
                        onDrop={(e) => { e.preventDefault(); const from = dragFromRef.current; dragFromRef.current = null; if (from !== null) void moveTrack(from, realIdx); }}
                        className={`flex items-center gap-3 px-2.5 py-2 rounded-2xl control-motion ${active ? "bg-[var(--g-hover)]" : "hover:bg-[var(--g-hover)]"}`}>
                        <button type="button" onClick={() => void playUserTrack(t, tracks, source.type === "user" ? source.userId : "")}
                          disabled={playBusy}
                          aria-label={isPlayingThis ? `Пауза: ${t.title}` : `Воспроизвести: ${t.title}`}
                          className={playBtnClass(active)}>
                          {isPlayingThis ? <IconPause size={17} /> : <IconPlay size={17} sw={2.2} />}
                        </button>
                        <div className="flex-1 min-w-0">
                          <div className="truncate font-bold text-[14px] text-[var(--tx)]">{t.title}</div>
                          <div className="truncate text-[12.5px] text-[var(--tx-faint)]">{t.artist || "<unknown>"}</div>
                        </div>
                        {ownProfile ? (
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button type="button" onClick={() => void deleteUserTrack(t)} disabled={busy}
                              aria-label={`Удалить из плейлиста: ${t.title}`} title="Удалить из плейлиста"
                              className="p-2 rounded-lg text-[var(--tx-faint)] hover:text-[var(--danger)] cursor-pointer control-motion disabled:opacity-50">
                              <IconTrash size={15} />
                            </button>
                            <span title="Перетащить или кнопки порядка" className="px-0.5 text-[var(--tx-dim)] cursor-grab select-none inline-flex items-center shrink-0">
                              <IconGripVertical size={14} />
                            </span>
                            <button type="button" onClick={() => void moveTrack(realIdx, realIdx - 1)} disabled={reorderBusy || realIdx <= 0 || !!q}
                              aria-label={`Переместить выше: ${t.title}`} title="Переместить выше"
                              className="p-1.5 rounded-lg text-[var(--tx-dim)] hover:text-[var(--acc)] cursor-pointer control-motion disabled:opacity-30">
                              <IconChevronUp size={16} sw={2.2} />
                            </button>
                            <button type="button" onClick={() => void moveTrack(realIdx, realIdx + 1)} disabled={reorderBusy || realIdx >= tracks.length - 1 || !!q}
                              aria-label={`Переместить ниже: ${t.title}`} title="Переместить ниже"
                              className="p-1.5 rounded-lg text-[var(--tx-dim)] hover:text-[var(--acc)] cursor-pointer control-motion disabled:opacity-30">
                              <IconChevronDown size={16} sw={2.2} />
                            </button>
                          </div>
                        ) : (
                          <button type="button" onClick={() => void addFromUserTrack(t)} disabled={busy}
                            aria-label={`Добавить в профиль: ${t.title}`} title="Добавить в мою музыку"
                            className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 cursor-pointer control-motion bg-[var(--acc)] text-[var(--acc-ink)] disabled:opacity-50">
                            <IconPlus size={16} sw={2.4} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )
            ) : source.type === "chat" ? (
              visibleChatItems.length === 0 ? (
                <div className="text-center text-[12.5px] text-[var(--tx-faint)] py-8">{q ? "Ничего не найдено" : "В этом чате пока нет аудиофайлов"}</div>
              ) : (
                <div className="space-y-1">
                  {visibleChatItems.map((item) => {
                    const active = !!st.track && ((item.fileRef && st.track.fileRef === item.fileRef) || (!!item.inline && st.track.src === item.inline));
                    const isPlayingThis = active && st.playing;
                    return (
                      <div key={item.id} className={`flex items-center gap-3 px-2.5 py-2 rounded-2xl control-motion ${active ? "bg-[var(--g-hover)]" : "hover:bg-[var(--g-hover)]"}`}>
                        <button type="button" onClick={() => void playChatAudio(item, chatItems)} disabled={playBusy}
                          aria-label={isPlayingThis ? `Пауза: ${item.title}` : `Воспроизвести: ${item.title}`}
                          className={playBtnClass(active)}>
                          {isPlayingThis ? <IconPause size={17} /> : <IconPlay size={17} sw={2.2} />}
                        </button>
                        <div className="flex-1 min-w-0">
                          <div className="truncate font-bold text-[14px] text-[var(--tx)]">{item.title}</div>
                          <div className="truncate text-[12.5px] text-[var(--tx-faint)]">{item.artist}</div>
                        </div>
                        <button type="button" onClick={() => void pinChatItem(item)} disabled={pinBusyId !== null}
                          aria-label={`Закрепить в профиле: ${item.title}`} title="Закрепить в профиле"
                          className="p-2 rounded-xl glass-soft text-[var(--acc)] shrink-0 cursor-pointer control-motion disabled:opacity-50">
                          {pinBusyId === item.id ? <Spinner size={14} /> : <IconPin size={15} />}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )
            ) : (
              visibleQueue.length === 0 ? (
                <div className="text-center text-[12.5px] text-[var(--tx-faint)] py-8">
                  {q ? "Ничего не найдено" : "Плейлист пуст — включите музыку в профиле или в чате"}
                </div>
              ) : (
                <div className="space-y-1">
                  {visibleQueue.map(({ track, index }) => {
                    const active = index === st.queueIndex;
                    const isPlayingThis = active && st.playing;
                    return (
                      <div key={`${track.src}-${index}`} className={`flex items-center gap-3 px-2.5 py-2 rounded-2xl control-motion ${active ? "bg-[var(--g-hover)]" : "hover:bg-[var(--g-hover)]"}`}>
                        <button type="button"
                          onClick={() => { if (active) globalPlayer.toggle(); else globalPlayer.playAt(index); }}
                          aria-label={isPlayingThis ? `Пауза: ${track.title}` : `Воспроизвести: ${track.title}`}
                          className={playBtnClass(active)}>
                          {isPlayingThis ? <IconPause size={17} /> : <IconPlay size={17} sw={2.2} />}
                        </button>
                        <div className="flex-1 min-w-0">
                          <div className="truncate font-bold text-[14px] text-[var(--tx)]">{track.title}</div>
                          <div className="truncate text-[12.5px] text-[var(--tx-faint)]">{track.subtitle || "<unknown>"}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            )}
          </div>

          <div className="shrink-0 border-t border-[var(--g-border)] px-4 pt-3 pb-[calc(14px+env(safe-area-inset-bottom))] bg-[var(--bg-1)]">
            {st.track ? (
              <>
                <div className="flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-[16px] text-[var(--tx)] truncate">{st.track.title}</div>
                    <div className="text-[12.5px] text-[var(--tx-faint)] truncate mt-0.5">{st.track.subtitle || ""}</div>
                    {st.error && <div className="text-[11px] font-bold text-[var(--danger)] mt-0.5">Не воспроизводится — нажмите кнопку ещё раз</div>}
                  </div>
                  <div className="glass-soft rounded-lg w-11 h-11 shrink-0 flex items-center justify-center text-[var(--acc)]">
                    <NoteIcon size={22} />
                  </div>
                </div>

                <div className="flex items-center gap-2.5 mt-2.5">
                  <span className="text-[11px] font-semibold text-[var(--tx-faint)] w-9 shrink-0 tabular-nums">{formatDuration(Math.round(st.currentTime))}</span>
                  <div className="pl-progress relative flex-1 h-6 flex items-center cursor-pointer touch-pan-y select-none"
                    role="slider" aria-label="Позиция воспроизведения" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(frac * 100)}
                    onPointerDown={(e) => {
                      const el = e.currentTarget as HTMLElement;
                      el.setPointerCapture(e.pointerId);
                      const move = (ev: PointerEvent) => {
                        const r = el.getBoundingClientRect();
                        if (r.width > 0) globalPlayer.seek((ev.clientX - r.left) / r.width);
                      };
                      move(e.nativeEvent);
                      const up = () => {
                        el.removeEventListener("pointermove", move);
                        el.removeEventListener("pointerup", up);
                        el.removeEventListener("pointercancel", up);
                      };
                      el.addEventListener("pointermove", move);
                      el.addEventListener("pointerup", up);
                      el.addEventListener("pointercancel", up);
                    }}>
                    <div className="w-full h-1.5 rounded-full overflow-hidden relative" style={{ background: "color-mix(in srgb, var(--tx) 14%, transparent)" }}>
                      <div className="pl-progress-buffer absolute inset-0 origin-left" style={{ transform: `scaleX(${Math.min(1, Math.max(0, st.buffered))})`, background: "color-mix(in srgb, var(--acc) 35%, transparent)" }} />
                      <div className="pl-progress-fill absolute inset-0 origin-left" style={{ transform: `scaleX(${frac})`, background: "var(--acc)" }} />
                    </div>
                  </div>
                  <span className="text-[11px] font-semibold text-[var(--tx-faint)] w-9 text-right shrink-0 tabular-nums">{formatDuration(Math.round(st.duration || 0))}</span>
                </div>

                <div className="flex items-center justify-between mt-1.5">
                  <button type="button" onClick={() => globalPlayer.toggleRepeat()}
                    aria-label={st.repeatMode === "off" ? "Повтор выключен" : st.repeatMode === "all" ? "Повтор списка" : "Повтор одного трека"}
                    aria-pressed={st.repeatMode !== "off"}
                    title={st.repeatMode === "off" ? "Повтор выключен" : st.repeatMode === "all" ? "Повтор списка" : "Повтор одного трека"}
                    className={`relative p-2.5 rounded-xl cursor-pointer control-motion ${st.repeatMode !== "off" ? "text-[var(--acc)] bg-[var(--g-hover)]" : "text-[var(--tx-dim)]"}`}>
                    <IconRepeat size={22} />
                    {st.repeatMode === "one" && (
                      <span className="absolute inset-0 flex items-center justify-center text-[10px] font-extrabold leading-none pointer-events-none" aria-hidden>1</span>
                    )}
                  </button>
                  <button type="button" onClick={() => globalPlayer.prev()} aria-label="Предыдущий трек" title="Предыдущий трек"
                    className="p-2 text-[var(--tx)] cursor-pointer control-motion">
                    <IconSkipBack size={27} />
                  </button>
                  <button type="button" onClick={() => globalPlayer.toggle()} aria-label={st.playing ? "Пауза" : "Играть"} title={st.playing ? "Пауза" : "Играть"}
                    className="w-12 h-12 rounded-full flex items-center justify-center bg-[var(--acc)] text-[var(--acc-ink)] cursor-pointer control-motion shrink-0">
                    {st.playing ? <IconPause size={24} /> : <IconPlay size={26} sw={2.2} />}
                  </button>
                  <button type="button" onClick={() => globalPlayer.next()} aria-label="Следующий трек" title="Следующий трек"
                    className="p-2 text-[var(--tx)] cursor-pointer control-motion">
                    <IconSkipForward size={27} />
                  </button>
                  <button type="button" onClick={() => globalPlayer.toggleShuffle()} aria-label="Перемешать треки" aria-pressed={st.shuffle} title="Перемешать треки"
                    className={`p-2.5 rounded-xl cursor-pointer control-motion ${st.shuffle ? "text-[var(--acc)]" : "text-[var(--tx-dim)]"}`}>
                    <IconShuffle size={22} />
                  </button>
                </div>

                {!ownProfile && (
                  <GlassButton variant="primary" size="lg" className="w-full mt-3" onClick={() => void addCurrentToProfile()} disabled={busy || !user}
                    aria-label="Добавить в профиль">
                    <IconPlus size={17} /> Добавить в профиль
                  </GlassButton>
                )}
              </>
            ) : (
              <div className="text-center text-[12.5px] text-[var(--tx-faint)] py-2">Выберите трек из списка</div>
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
