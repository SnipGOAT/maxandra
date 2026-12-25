/**
 * Глобальный аудиоплеер: один <audio> на всё приложение.
 * Голосовые, музыка из чатов и профилей играют через него — полоска закреплена
 * сверху интерфейса, а шторка плейлиста управляет очередью (prev/next/repeat/shuffle).
 */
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

  private startAt(queueIndex: number, startFrac?: number, forcePlay = true) {
    if (queueIndex < 0 || queueIndex >= this.state.queue.length) return;
    const track = this.state.queue[queueIndex];
    if (!track?.src) return;
    const a = this.ensureAudio();
    this.clearFallback();
    this.emit({ track, queueIndex, playing: false, currentTime: 0, duration: 0, buffered: 0, error: false });
    a.src = track.src;
    if (forcePlay) this.loadAndPlay(startFrac);
    else a.load();
  }

  playQueue(tracks: PlayerTrack[], index: number, source?: PlaylistSource | null, startFrac?: number): void {
    const queue = tracks.filter((t) => !!t && !!t.src);
    if (!queue.length) return;
    const qIndex = Math.min(queue.length - 1, Math.max(0, Number.isFinite(index) ? Math.trunc(index) : 0));
    this.emit({ queue, playlistSource: source !== undefined ? source : this.state.playlistSource });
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
      this.emit({ queue: [track], queueIndex: 0 });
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
    if (this.state.error) this.emit({ error: false });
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

  close(): void {
    this.clearFallback();
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute("src");
      try { this.audio.load(); } catch { /* noop */ }
    }
    this.state = INITIAL;
    this.listeners.forEach((fn) => fn());
  }
}

export const globalPlayer = new GlobalPlayer();
