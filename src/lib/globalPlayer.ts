/**
 * Глобальный аудиоплеер: один <audio> на всё приложение.
 * Голосовые из пузырей и музыкальные файлы играют через него же —
 * внизу экрана висит общая планка управления, и воспроизведение не
 * прерывается при переходе между чатами и экранами.
 */
export interface PlayerTrack {
  src: string;
  title: string;
  subtitle?: string;
  kind: "voice" | "audio";
}

export interface PlayerState {
  track: PlayerTrack | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  buffered: number;
  error: boolean;
}

type Listener = () => void;

const INITIAL: PlayerState = { track: null, playing: false, currentTime: 0, duration: 0, buffered: 0, error: false };

class GlobalPlayer {
  private audio: HTMLAudioElement | null = null;
  private state: PlayerState = INITIAL;
  private listeners = new Set<Listener>();
  private fallbackTimer: number | null = null;
  private clearFallback() {
    if (this.fallbackTimer !== null) { window.clearTimeout(this.fallbackTimer); this.fallbackTimer = null; }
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
    a.addEventListener("ended", () => { this.clearFallback(); this.emit({ playing: false, currentTime: 0 }); });
    a.addEventListener("error", () => { this.clearFallback(); this.emit({ playing: false, error: true }); });
    this.audio = a;
    return a;
  }

  /** Запуск трека (или переключение, если это уже текущий трек). startFrac — стартовая позиция 0..1. */
  playTrack(track: PlayerTrack, startFrac?: number): void {
    const a = this.ensureAudio();
    this.clearFallback();
    const same = this.state.track?.src === track.src;
    if (same) {
      this.toggle();
      return;
    }
    this.emit({ track, playing: false, currentTime: 0, duration: 0, buffered: 0, error: false });
    a.src = track.src;
    const doPlay = () => {
      a.play().catch(() => this.emit({ playing: false, error: true }));
    };
    if (a.readyState >= 2) {
      if (startFrac != null && a.duration) { try { a.currentTime = startFrac * a.duration; } catch { /* noop */ } }
      doPlay();
      return;
    }
    const onCan = () => {
      a.removeEventListener("canplay", onCan);
      this.clearFallback();
      if (startFrac != null && a.duration) { try { a.currentTime = startFrac * a.duration; } catch { /* noop */ } }
      doPlay();
    };
    a.addEventListener("canplay", onCan);
    a.load();
    this.clearFallback();
    this.fallbackTimer = window.setTimeout(() => {
      this.fallbackTimer = null;
      a.removeEventListener("canplay", onCan);
      if (a.readyState >= 2 && a.paused) doPlay();
    }, 4000);
  }

  toggle(): void {
    const a = this.audio;
    if (!a || !this.state.track) return;
    this.clearFallback();
    if (!a.paused) { a.pause(); return; }
    /* Повтор после ошибки: сбрасываем флаг и перезагружаем источник */
    if (this.state.error) this.emit({ error: false });
    if (a.readyState >= 2) {
      a.play().catch(() => this.emit({ playing: false, error: true }));
      return;
    }
    const onCan = () => { a.removeEventListener("canplay", onCan); this.clearFallback(); a.play().catch(() => this.emit({ playing: false, error: true })); };
    a.addEventListener("canplay", onCan);
    a.load();
    this.fallbackTimer = window.setTimeout(() => {
      this.fallbackTimer = null;
      a.removeEventListener("canplay", onCan);
      if (a.readyState >= 2 && a.paused) a.play().catch(() => this.emit({ playing: false, error: true }));
    }, 4000);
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
