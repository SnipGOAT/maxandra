import { globalPlayer } from "./globalPlayer";

import { translate as __t } from "./i18n";

/**
 * Глобальный плавающий видеоплеер: одно окно на всё приложение.
 * Состояние живёт вне React-дерева, поэтому видео продолжает играть при навигации.
 */
export interface FloatingVideoState {
  visible: boolean;
  src: string | null;
  title: string;
  poster: string | null;
  startTime: number;
  shape: "video" | "circle";
}

type Listener = () => void;

const INITIAL: FloatingVideoState = { visible: false, src: null, title: "", poster: null, startTime: 0, shape: "video" };

/* data:-URL превращаем в собственный blob-URL: он не зависит от жизни компонента-источника
   (VideoCircle отзывает свои blob-URL при размонтировании) и легче для <video>. */
function toPlayableSrc(src: string): { url: string; owned: boolean } {
  if (!src.startsWith("data:")) return { url: src, owned: false };
  try {
    const i = src.indexOf(",");
    if (i < 0) return { url: src, owned: false };
    const mime = /^data:([^;,]+)/.exec(src)?.[1] || "video/mp4";
    const bin = atob(src.slice(i + 1));
    const arr = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
    return { url: URL.createObjectURL(new Blob([arr], { type: mime })), owned: true };
  } catch {
    return { url: src, owned: false };
  }
}

class GlobalVideoPlayer {
  private state: FloatingVideoState = INITIAL;
  private listeners = new Set<Listener>();
  private ownedUrl: string | null = null;

  private revokeOwned() {
    if (this.ownedUrl) {
      URL.revokeObjectURL(this.ownedUrl);
      this.ownedUrl = null;
    }
  }

  private emit(patch: Partial<FloatingVideoState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  getState = (): FloatingVideoState => this.state;

  open(opts: { src: string; title?: string; poster?: string | null; startTime?: number; shape?: "video" | "circle" }): void {
    if (!opts?.src) return;
    const next = toPlayableSrc(opts.src);
    this.revokeOwned();
    this.ownedUrl = next.owned ? next.url : null;
    globalPlayer.pause();
    this.emit({
      visible: true,
      src: next.url,
      title: opts.title || __t("Видео"),
      poster: opts.poster ?? null,
      startTime: Math.max(0, Number(opts.startTime) || 0),
      shape: opts.shape === "circle" ? "circle" : "video",
    });
  }

  close(): void {
    this.revokeOwned();
    if (!this.state.visible && !this.state.src) return;
    this.emit({ visible: false, src: null, poster: null, startTime: 0, shape: "video" });
  }
}

export const globalVideoPlayer = new GlobalVideoPlayer();
