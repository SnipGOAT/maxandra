/**
 * Глобальный аудиоплеер: один <audio> на всё приложение.
 * Голосовые, музыка из чатов и профилей играют через него — полоска закреплена
 * сверху интерфейса, а шторка плейлиста управляет очередью (prev/next/repeat/shuffle).
 */
import * as net from "./net";
import { globalVideoPlayer } from "./globalVideoPlayer";
export interface PlayerTrack {
  src: string;
  title: string;
  subtitle?: string;
  kind: "voice" | "audio";
  userTrackId?: string;
  fileRef?: string;
  ownerId?: string;
}

export type PlaylistSource = { type: "user"; userId: string } | { type: "chat"; chatId: string } | { type: "queue" };
/** off — без повтора, all — повтор всего списка, one — повтор текущего трека. */
export type RepeatMode = "off" | "all" | "one";

export interface PlayerState {
  track: PlayerTrack | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  buffered: number;
  error: boolean;
  queue: PlayerTrack[];
  queueIndex: number;
  repeatMode: RepeatMode;
  shuffle: boolean;
  playlistOpen: boolean;
  playlistSource: PlaylistSource | null;
}

type Listener = () => void;

const INITIAL: PlayerState = {
  track: null, playing: false, currentTime: 0, duration: 0, buffered: 0, error: false,
  queue: [], queueIndex: 0, repeatMode: "off", shuffle: false,
  playlistOpen: false, playlistSource: null,
};

class GlobalPlayer {
  private audio: HTMLAudioElement | null = null;
  private state: PlayerState = INITIAL;
  private listeners = new Set<Listener>();
  private fallbackTimer: number | null = null;
  private canplayCleanup: (() => void) | null = null;
  private startRun = 0;

  private clearFallback() {
    if (this.fallbackTimer !== null) { window.clearTimeout(this.fallbackTimer); this.fallbackTimer = null; }
    if (this.canplayCleanup) { this.canplayCleanup(); this.canplayCleanup = null; }
  }

  private emit(patch: Partial<PlayerState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  getState = (): PlayerState => this.state;

  private ensureAudio(): HTMLAudioElement {
    if (this.audio) return this.audio;
    const a = new Audio();
    a.preload = "auto";
    a.addEventListener("timeupdate", () => {
      this.emit({ currentTime: a.currentTime, duration: Number.isFinite(a.duration) ? a.duration : 0 });
    });
    a.addEventListener("loadedmetadata", () => {
      this.emit({ duration: Number.isFinite(a.duration) ? a.duration : 0, error: false });
    });
    a.addEventListener("progress", () => {
      if (a.buffered.length && a.duration) {
        this.emit({ buffered: a.buffered.end(a.buffered.length - 1) / a.duration });
      }
    });
    a.addEventListener("play", () => this.emit({ playing: true, error: false }));
    a.addEventListener("pause", () => this.emit({ playing: false }));
    a.addEventListener("ended", () => {
      this.clearFallback();
      if (this.state.repeatMode === "one") {
        try { a.currentTime = 0; } catch { /* noop */ }
        this.emit({ currentTime: 0 });
        a.play().catch(() => this.emit({ playing: false, error: true }));
        return;
      }
      if (this.state.queue.length > 0 && (this.state.repeatMode === "all" || this.state.queueIndex + 1 < this.state.queue.length)) {
        this.next();
      } else {
        this.emit({ playing: false, currentTime: 0 });
      }
    });
    a.addEventListener("error", () => { this.clearFallback(); this.emit({ playing: false, error: true }); });
    this.audio = a;
    return a;
  }

  /** Загрузка текущего src элемента audio и запуск с ожиданием canplay + fallback-таймером. */
  private loadAndPlay(startFrac?: number) {
    const a = this.ensureAudio();
    this.clearFallback();
    const applyFrac = () => {
      if (startFrac != null && a.duration) { try { a.currentTime = startFrac * a.duration; } catch { /* noop */ } }
    };
    const doPlay = () => { a.play().catch(() => this.emit({ playing: false, error: true })); };
    if (a.readyState >= 2) {
      applyFrac();
      doPlay();
      return;
    }
    const onCan = () => {
      this.clearFallback();
      applyFrac();
      doPlay();
    };
    a.addEventListener("canplay", onCan);
    this.canplayCleanup = () => a.removeEventListener("canplay", onCan);
    a.load();
    this.fallbackTimer = window.setTimeout(() => {
      this.fallbackTimer = null;
      if (this.canplayCleanup) { this.canplayCleanup(); this.canplayCleanup = null; }
      if (a.readyState >= 2 && a.paused) doPlay();
    }, 4000);
  }

  /** Обновляет короткоживущий file_token URL трека перед воспроизведением. */
  private resolveFreshSrc(track: PlayerTrack): Promise<string> {
    if (track.fileRef && net.isServer()) {
      return net.fileUrl(track.fileRef).then((u) => u || track.src).catch(() => track.src);
    }
    return Promise.resolve(track.src);
  }

  /** Отзывает blob-URL, которые выпали из очереди/трека и не удерживаются пузырями. */
  private revokeDroppedBlobs(previous: PlayerTrack[], next: PlayerTrack[]): void {
    const keep = new Set(next.map((t) => t?.src).filter(Boolean) as string[]);
    for (const t of previous) {
      const src = t?.src;
      if (!src || !src.startsWith("blob:") || keep.has(src)) continue;
      if (this.blobHolders.get(src)) continue;
      try { URL.revokeObjectURL(src); } catch { /* noop */ }
    }
  }

  private startAt(queueIndex: number, startFrac?: number, forcePlay = true) {
    if (queueIndex < 0 || queueIndex >= this.state.queue.length) return;
    const initial = this.state.queue[queueIndex];
    if (!initial?.src) return;
    globalVideoPlayer.close();
    const run = ++this.startRun;
    const a = this.ensureAudio();
    this.clearFallback();
    this.emit({ track: initial, queueIndex, playing: false, currentTime: 0, duration: 0, buffered: 0, error: false });
    const begin = (src: string, track: PlayerTrack) => {
      if (this.startRun !== run) return;
      if (src && src !== track.src) {
        const updated = { ...track, src };
        const queue = this.state.queue.map((t, i) => (i === queueIndex ? updated : t));
        this.emit({ track: updated, queue });
      }
      a.src = src || track.src;
      if (forcePlay) this.loadAndPlay(startFrac);
      else a.load();
    };
    if (initial.fileRef && net.isServer()) {
      void this.resolveFreshSrc(initial).then((src) => begin(src, initial));
    } else {
      begin(initial.src, initial);
    }
  }

  playQueue(tracks: PlayerTrack[], index: number, source?: PlaylistSource | null, startFrac?: number): void {
    const indexed = tracks.map((t, i) => ({ t, i })).filter(({ t }) => !!t && !!t.src);
    if (!indexed.length) return;
    const queue = indexed.map(({ t }) => t);
    const wanted = Number.isFinite(index) ? Math.trunc(index) : 0;
    const mapped = indexed.findIndex(({ i }) => i === wanted);
    const qIndex = mapped >= 0 ? mapped : Math.min(queue.length - 1, Math.max(0, wanted));
    const previous = [...(this.state.track ? [this.state.track] : []), ...this.state.queue];
    this.emit({ queue, playlistSource: source !== undefined ? source : this.state.playlistSource });
    this.revokeDroppedBlobs(previous, queue);
    this.startAt(qIndex, startFrac, true);
  }

  /** Запуск трека (или переключение, если это уже текущий трек). startFrac — стартовая позиция 0..1. */
  playTrack(track: PlayerTrack, startFrac?: number): void {
    if (!track?.src) return;
    if (this.state.track?.src === track.src) {
      this.toggle();
      return;
    }
    const inQueue = this.state.queue.findIndex((t) => t.src === track.src);
    if (inQueue >= 0) {
      this.startAt(inQueue, startFrac, true);
    } else {
      const previous = [...(this.state.track ? [this.state.track] : []), ...this.state.queue];
      this.emit({ queue: [track], queueIndex: 0 });
      this.revokeDroppedBlobs(previous, [track]);
      this.startAt(0, startFrac, true);
    }
  }

  playAt(index: number): void {
    if (index < 0 || index >= this.state.queue.length) return;
    this.startAt(index, undefined, true);
  }

  next(): void {
    const { queue, queueIndex, repeatMode, shuffle } = this.state;
    if (!queue.length) return;
    if (shuffle && queue.length > 1) {
      let nextIdx = queueIndex;
      while (nextIdx === queueIndex) nextIdx = Math.floor(Math.random() * queue.length);
      this.startAt(nextIdx);
      return;
    }
    if (queueIndex + 1 < queue.length) { this.startAt(queueIndex + 1); return; }
    if (repeatMode === "all") { this.startAt(0); return; }
    this.pause();
  }

  prev(): void {
    const { queue, queueIndex, repeatMode, currentTime } = this.state;
    if (!queue.length) return;
    if (currentTime > 3 && this.audio) { this.seek(0); return; }
    const nextIdx = queueIndex > 0 ? queueIndex - 1 : (repeatMode === "all" ? queue.length - 1 : 0);
    this.startAt(nextIdx);
  }

  pause(): void {
    this.clearFallback();
    if (this.audio && !this.audio.paused) this.audio.pause();
    this.emit({ playing: false });
  }

  toggle(): void {
    const a = this.audio;
    if (!a || !this.state.track) return;
    this.clearFallback();
    if (!a.paused) { a.pause(); return; }
    globalVideoPlayer.close();
    const hadError = this.state.error;
    if (hadError) this.emit({ error: false });
    const track = this.state.track;
    /* После ошибки (в т.ч. истёкшего file_token) пробуем свежий URL файла. */
    if (hadError && track.fileRef && net.isServer()) {
      const run = ++this.startRun;
      void this.resolveFreshSrc(track).then((src) => {
        if (this.startRun !== run) return;
        if (src && src !== track.src) {
          const updated = { ...track, src };
          const queue = this.state.queue.map((t, i) => (i === this.state.queueIndex ? updated : t));
          this.emit({ track: updated, queue });
          a.src = src;
        }
        this.loadAndPlay();
      });
      return;
    }
    this.loadAndPlay();
  }

  /** Цикл: off → all (повтор списка) → one (повтор трека) → off. */
  toggleRepeat(): void {
    const next: RepeatMode = this.state.repeatMode === "off" ? "all" : this.state.repeatMode === "all" ? "one" : "off";
    this.emit({ repeatMode: next });
  }

  toggleShuffle(): void {
    this.emit({ shuffle: !this.state.shuffle });
  }

  openPlaylist(source?: PlaylistSource): void {
    this.emit({ playlistOpen: true, playlistSource: source !== undefined ? source : (this.state.playlistSource ?? { type: "queue" }) });
  }

  closePlaylist(): void {
    this.emit({ playlistOpen: false });
  }

  setPlaylistSource(source: PlaylistSource | null): void {
    this.emit({ playlistSource: source });
  }

  seek(frac: number): void {
    const a = this.audio;
    if (!a || !a.duration) return;
    const nt = Math.min(1, Math.max(0, frac)) * a.duration;
    try { a.currentTime = nt; } catch { /* noop */ }
    this.emit({ currentTime: nt });
  }

  /** Используется ли blob-URL в текущем треке/очереди (чтобы не отзывать его при размонтировании пузыря). */
  referencesSrc(src: string): boolean {
    if (!src) return false;
    return this.state.track?.src === src || this.state.queue.some((t) => t.src === src);
  }

  private blobHolders = new Map<string, number>();
  /** Пузырь сообщения держит blob-URL, пока смонтирован. */
  holdBlob(src: string): void {
    if (!src.startsWith("blob:")) return;
    this.blobHolders.set(src, (this.blobHolders.get(src) ?? 0) + 1);
  }
  /** Снять удержание; true — если URL больше не нужен плееру и пузырям. */
  releaseBlob(src: string): boolean {
    if (!src.startsWith("blob:")) return false;
    const n = (this.blobHolders.get(src) ?? 0) - 1;
    if (n > 0) { this.blobHolders.set(src, n); return false; }
    this.blobHolders.delete(src);
    return !this.referencesSrc(src);
  }

  /** Убрать трек из очереди (например, после удаления из профиля). */
  removeByFileRef(fileRef: string): void {
    if (!fileRef) return;
    const queue = this.state.queue.filter((t) => t.fileRef !== fileRef);
    if (queue.length === this.state.queue.length) return;
    const currentRemoved = this.state.track?.fileRef === fileRef;
    if (currentRemoved) {
      this.close();
      return;
    }
    const previous = [...(this.state.track ? [this.state.track] : []), ...this.state.queue];
    const newIndex = Math.max(0, this.state.queue.slice(0, this.state.queueIndex).filter((t) => t.fileRef !== fileRef).length);
    this.emit({ queue, queueIndex: Math.min(newIndex, Math.max(0, queue.length - 1)) });
    this.revokeDroppedBlobs(previous, queue);
  }

  close(): void {
    this.clearFallback();
    this.startRun += 1;
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute("src");
      try { this.audio.load(); } catch { /* noop */ }
    }
    const blobs = new Set<string>();
    if (this.state.track?.src?.startsWith("blob:")) blobs.add(this.state.track.src);
    for (const t of this.state.queue) if (t.src?.startsWith("blob:")) blobs.add(t.src);
    for (const b of blobs) {
      /* Не отзываем blob-URL смонтированных пузырей — они владеют им до unmount. */
      if (this.blobHolders.get(b)) continue;
      try { URL.revokeObjectURL(b); } catch { /* noop */ }
    }
    this.state = INITIAL;
    this.listeners.forEach((fn) => fn());
  }
}

export const globalPlayer = new GlobalPlayer();
