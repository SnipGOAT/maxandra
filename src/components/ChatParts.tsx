import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as db from "../lib/db";
import * as net from "../lib/net";
import * as router from "../lib/router";
import { useApp } from "../state/store";
import { globalPlayer } from "../lib/globalPlayer";
import type { PlayerTrack } from "../lib/globalPlayer";
import { globalVideoPlayer } from "../lib/globalVideoPlayer";
import { stickerImageSrc, stickerLottieSrc, stickerPreviewText, stickerAnimationClass } from "../lib/stickers";
import { LottieSticker } from "./LottieSticker";
import { dataUrlBytes, formatBytes, formatDayLabel, formatDuration, formatTime, gradientFor, playUiSound } from "../lib/utils";
import { tokenizeRichText, type RichTextNode } from "../lib/richText";
import { translate } from "../lib/i18n";
import {
  Avatar, GlassButton, IconAlert, IconCheck, IconChecks, IconClock, IconClose, IconDownload, IconFileText, IconForward, IconImage, IconMapPin, IconMic,
  IconMicOff, IconPin, IconPictureInPicture, IconPlay, IconReply, IconTrash, IconVideo, IconVolume, IconVolumeOff, MenuRow, MODAL_BACKDROP, ModalPortal, Spinner, useEscapeClose,
} from "./ui";

import { translate as __t } from "../lib/i18n";

const REACTION_EMOJIS = ["❤️", "👍", "🔥", "😂", "😮", "😢", "😍", "🥰", "😁", "🤔", "🤯", "😡", "🥳", "🤩", "👏", "🙏", "💯", "🎉"];
export { REACTION_EMOJIS };

/* ---------- превью ссылок (Open Graph с сервера, SSRF-защищённый /api/link-preview) ---------- */
interface LinkPreviewData {
  title?: string | null; description?: string | null; image_url?: string | null;
  site_name?: string | null; video?: number | boolean | null;
}
const lpCache = new Map<string, { data: LinkPreviewData | null; ts: number }>();
const lpPending = new Map<string, Promise<void>>();
const LP_NEGATIVE_TTL = 5 * 60 * 1000;
function LinkPreview({ url }: { url: string }) {
  const [p, setP] = useState<LinkPreviewData | null>(() => lpCache.get(url)?.data ?? null);
  useEffect(() => {
    const cached = lpCache.get(url);
    if (cached && (cached.data || Date.now() - cached.ts < LP_NEGATIVE_TTL)) { setP(cached.data); return; }
    if (!net.isServer()) return;
    let alive = true;
    if (!lpPending.has(url)) {
      lpPending.set(url, net.apiLinkPreview(url)
        .then((r) => {
          const data = ((r && r.preview) as LinkPreviewData | null) ?? null;
          lpCache.set(url, { data: data && (data.title || data.description || data.image_url || data.site_name) ? data : null, ts: Date.now() });
        })
        .catch(() => { /* временная ошибка — не кэшируем, попробуем позже */ })
        .finally(() => { lpPending.delete(url); }));
    }
    void lpPending.get(url)?.then(() => { if (alive) setP(lpCache.get(url)?.data ?? null); });
    return () => { alive = false; };
  }, [url]);
  if (!p || (!p.title && !p.description && !p.image_url && !p.site_name)) return null;
  const rawImg = p.image_url && (/^\/api\/link-preview\/image\/[0-9a-f]{64}$/i.test(p.image_url) || /^https:\/\//i.test(p.image_url) || /^data:image\//i.test(p.image_url)) ? p.image_url : null;
  const img = rawImg && rawImg.startsWith("/api/") ? ((net.getApiBase() || window.location.origin).replace(/\/$/, "") + rawImg) : rawImg;
  const video = !!p.video || /(?:youtube\.com|youtu\.be|vimeo\.com)/i.test(url);
  const hasText = !!(p.site_name || p.title || p.description);
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
      data-link-preview={url}
      className="mt-2 block max-w-[360px] rounded-2xl overflow-hidden no-underline border border-[var(--g-border)] bg-[var(--g-hover)] control-motion hover:border-[var(--g-border-hi)]">
      {img && (
        <div className="relative bg-black/20">
          <img src={img} alt="" loading="lazy" decoding="async" className="w-full max-h-[240px] object-cover block" />
          {video && (
            <span className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <span className="w-[62px] h-[44px] rounded-2xl flex items-center justify-center" style={{ background: "rgba(220,38,38,0.92)" }}>
                <IconPlay size={25} className="text-white ml-0.5" />
              </span>
            </span>
          )}
        </div>
      )}
      {hasText && (
        <div className={`px-3 py-2 min-w-0 border-l-[3px] border-l-[var(--acc)] ${img ? "" : "rounded-xl"}`}>
          {p.site_name && <div className="text-[11.5px] font-bold text-[var(--acc)] truncate">{p.site_name}</div>}
          {p.title && (
            <div className="text-[13px] font-bold text-[var(--tx)] leading-snug mt-0.5 [display:-webkit-box] [-webkit-line-clamp:2] [-webkit-box-orient:vertical] overflow-hidden [overflow-wrap:anywhere]">
              {p.title}
            </div>
          )}
          {p.description && (
            <div className="text-[12px] text-[var(--tx-dim)] leading-snug mt-0.5 [display:-webkit-box] [-webkit-line-clamp:3] [-webkit-box-orient:vertical] overflow-hidden [overflow-wrap:anywhere]">
              {p.description}
            </div>
          )}
        </div>
      )}
    </a>
  );
}

/* ---------- ссылки в тексте ---------- */
const URL_RE = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/g;

/** Внутренняя ли это ссылка мессенджера (тот же домен): открываем её роутером в той же вкладке. */
function internalPath(href: string): string | null {
  try {
    const u = new URL(href, window.location.origin);
    if (u.origin !== window.location.origin) return null;
    const p = u.pathname || "/";
    /* внутренние маршруты приложения */
    if (/^\/(\+|c\/|chat\/|user\/|friends|profile)/.test(p)) return p;
    return null;
  } catch {
    return null;
  }
}

/** Первая внешняя ссылка сообщения без хвостовой пунктуации (для предпросмотра). */
function firstPreviewUrl(text: string): string | null {
  const m = String(text || "").match(/https?:\/\/[^\s<>"']+|www\.[^\s<>"']+/i);
  if (!m) return null;
  let raw = m[0].replace(/[.,;:!?)\]}>»"'…]+$/g, "");
  if (!/^https?:\/\//i.test(raw)) raw = "https://" + raw;
  if (internalPath(raw)) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.toString();
  } catch { return null; }
}

export function renderLinked(text: string): ReactNode {
  // First, split by URLs
  const urlParts = text.split(URL_RE);
  return urlParts.map((part, i) => {
    if (/^(https?:\/\/|www\.)/i.test(part)) {
      const href = /^https?:\/\//i.test(part) ? part : "https://" + part;
      const internal = internalPath(href);
      if (internal) {
        /* своя ссылка — переходим внутри приложения, не открывая новую вкладку */
        return (
          <a key={i} href={internal}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.navigate(internal); }}
            className="text-inherit font-semibold underline decoration-current decoration-1 underline-offset-2 break-all hover:opacity-80 transition-opacity cursor-pointer">
            {part}
          </a>
        );
      }
      return (
        <a key={i} href={href} target="_blank" rel="noopener noreferrer"
          className="text-inherit underline decoration-current decoration-1 underline-offset-2 break-all hover:opacity-80 transition-opacity">
          {part}
        </a>
      );
    }
    // For non-URL parts, highlight @mentions
    return highlightMentions(part);
  });
}

/** Расширенное форматирование сообщения (жирный/курсив/подчёркнутый/моно/шрифт/ссылки),
 *  поверх обычных ссылок и @упоминаний. */
export function renderRichText(text: string): ReactNode {
  const nodes = tokenizeRichText(text);
  const renderNodes = (list: RichTextNode[], prefix: string): ReactNode[] =>
    list.map((n, i) => {
      const key = `${prefix}-${i}`;
      if (n.type === "text") return <span key={key}>{renderLinked(n.text || "")}</span>;
      const children = renderNodes(n.children || [], key);
      if (n.type === "link") {
        const href = n.href || "#";
        const internal = href.startsWith("/");
        if (internal) {
          return (
            <a key={key} href={href} onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.navigate(href); }}
              className="text-inherit font-semibold underline decoration-current decoration-1 underline-offset-2 break-all hover:opacity-80 cursor-pointer">{children}</a>
          );
        }
        return (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
            className="text-[var(--acc)] font-semibold underline decoration-current decoration-1 underline-offset-2 break-all hover:opacity-80">{children}</a>
        );
      }
      if (n.type === "bold") return <strong key={key} className="font-bold">{children}</strong>;
      if (n.type === "italic") return <em key={key} className="italic">{children}</em>;
      if (n.type === "underline") return <u key={key} className="underline underline-offset-2">{children}</u>;
      if (n.type === "strike") return <s key={key} className="line-through opacity-80">{children}</s>;
      if (n.type === "mono") return <code key={key} className="font-mono rounded px-1 py-0.5" style={{ background: "var(--g-hover)", fontSize: "0.92em" }}>{children}</code>;
      if (n.type === "serif") return <span key={key} style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}>{children}</span>;
      if (n.type === "large") return <span key={key} style={{ fontSize: "1.22em", fontWeight: 600, lineHeight: 1.3 }}>{children}</span>;
      return <span key={key}>{children}</span>;
    });
  return <>{renderNodes(nodes, "rt")}</>;
}

function highlightMentions(text: string): ReactNode {
  const mentionRegex = /@([a-z0-9_.-]{4,24})/gi;
  const parts = text.split(mentionRegex);
  return parts.map((part, i) => {
    if (i % 2 === 1) {
      // This is a mention (username)
      return (
        <span key={i} className="text-inherit font-semibold underline decoration-current decoration-1 underline-offset-2 cursor-pointer hover:opacity-80 control-motion"
          onClick={(e) => { e.stopPropagation(); window.dispatchEvent(new CustomEvent("maxandra:open-mention", { detail: { username: part } })); }}>
          @{part}
        </span>
      );
    }
    return part;
  });
}

/* ---------- оболочка модалок ---------- */
export function ModalShell({ children, onClose, width = 380 }: { children: ReactNode; onClose: () => void; width?: number }) {
  useEscapeClose(true, onClose);
  /* pointerEvents:"none" при выходе гарантирует, что даже если exit-анимация
     «подвиснет», подложка сразу перестанет перехватывать клики по интерфейсу. */
  return (
    <ModalPortal>
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, pointerEvents: "none" }}
      transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={MODAL_BACKDROP} onClick={onClose}>
      <motion.div initial={{ opacity: 0, y: 18, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.984, pointerEvents: "none" }}
        transition={{ duration: 0.46, ease: [0.16, 1, 0.3, 1] }} onClick={(e) => e.stopPropagation()}
        role="dialog" aria-modal="true"
        className="glass-panel rounded-[var(--radius-panel)] w-full p-5 max-h-[86dvh] overflow-y-auto scroll-slim" style={{ maxWidth: width }}>
        {children}
      </motion.div>
    </motion.div>
    </ModalPortal>
  );
}

/* ---------- голосовой плеер (с перемоткой по «штрихкоду») ----------
   Воспроизведение — через глобальный плеер (globalPlayer): планка внизу
   экрана остаётся при переходах между экранами, второй трек ставит первый на паузу. */
export function VoicePlayer({ src, dur, title }: { src: string; dur: number; title?: string }) {
  const waveRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef(false);
  /* blob-URL создаётся синхронно — к первому нажатию источник уже готов */
  const url = useMemo(() => (src.startsWith("data:") ? blobUrl(src) : src), [src]);
  /* Blob-URL не отзываем, пока трек стоит в глобальном плеере/очереди или пузырь
     смонтирован — иначе после закрытия чата/плеера воспроизведение оборвалось бы. */
  useEffect(() => {
    globalPlayer.holdBlob(url);
    return () => { if (globalPlayer.releaseBlob(url)) URL.revokeObjectURL(url); };
  }, [url]);
  const pstate = useSyncExternalStore(globalPlayer.subscribe, globalPlayer.getState);
  const isCurrent = pstate.track?.src === url;
  const playing = isCurrent && pstate.playing;
  const prog = isCurrent && pstate.duration ? pstate.currentTime / pstate.duration : 0;
  const buffered = isCurrent ? pstate.buffered : 0;
  const error = isCurrent && pstate.error;
  const trackTitle = title || __t("Голосовое сообщение");
  const toggle = () => {
    if (isCurrent) globalPlayer.toggle();
    else globalPlayer.playTrack({ src: url, title: trackTitle, kind: "voice" });
  };
  /* плавная перемотка: позиция указателя по горизонтали → доля длительности */
  const seekTo = (clientX: number) => {
    const el = waveRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    if (isCurrent) globalPlayer.seek(frac);
    else globalPlayer.playTrack({ src: url, title: trackTitle, kind: "voice" }, frac);
  };
  const bars = 26;
  return (
    <div className="relative flex items-center gap-2.5 py-1 min-w-0 w-full max-w-[300px]">
      <button onClick={toggle} aria-label={playing ? __t("Пауза") : __t("Слушать")}
        className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--acc-ink)] shrink-0 cursor-pointer control-motion"
        style={{ background: "var(--acc)" }}>
        {playing ? <span className="flex gap-[3px]"><span className="w-[3px] h-3.5 bg-current rounded-sm" /><span className="w-[3px] h-3.5 bg-current rounded-sm" /></span> : <IconMic size={16} sw={2.2} />}
      </button>
      <div
        ref={waveRef}
        title={__t("Перемотать")}
        className="flex items-center gap-[2.5px] h-8 flex-1 cursor-pointer touch-pan-y select-none relative"
        onPointerDown={(e) => {
          dragRef.current = true;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          seekTo(e.clientX);
        }}
        onPointerMove={(e) => { if (dragRef.current) seekTo(e.clientX); }}
        onPointerUp={() => { dragRef.current = false; }}
        onPointerCancel={() => { dragRef.current = false; }}
      >
        {/* фон волны */}
        <div className="absolute inset-0 flex items-center gap-[2.5px]" style={{ opacity: 0.2 }}>
          {Array.from({ length: bars }).map((_, i) => {
            const h = 6 + ((i * 7919) % 18);
            return <span key={i} className="w-[3px] rounded-full" style={{ height: h, background: "var(--tx-faint)" }} />;
          })}
        </div>
        {/* буферизация */}
        <div className="absolute inset-0 flex items-center gap-[2.5px]" style={{ opacity: 0.4 }}>
          {Array.from({ length: bars }).map((_, i) => {
            const h = 6 + ((i * 7919) % 18);
            const on = i / bars <= buffered;
            return <span key={i} className="w-[3px] rounded-full" style={{ height: h, background: on ? "var(--acc)" : "transparent" }} />;
          })}
        </div>
        {/* прогресс — плавная анимация */}
        <div className="absolute inset-0 flex items-center gap-[2.5px] overflow-hidden">
          {Array.from({ length: bars }).map((_, i) => {
            const h = 6 + ((i * 7919) % 18);
            const on = i / bars <= prog;
            return <span key={i} className="w-[3px] rounded-full" style={{ height: h, background: on ? "var(--acc)" : "color-mix(in srgb, var(--tx-faint) 45%, transparent)" }} />;
          })}
        </div>
      </div>
      <span className="text-[11px] font-bold text-[var(--tx-faint)] w-8 text-right">{formatDuration(Math.round(dur))}</span>
      {error && <span className="text-[11px] font-bold text-[var(--danger)] shrink-0">{__t("Не&nbsp;воспроизводится")}</span>}
      {/* кнопка скачивания голосового */}
      <a href={url} download="voice.webm" onClick={(e) => e.stopPropagation()}
        className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-[var(--acc-ink)] cursor-pointer control-motion opacity-90"
        style={{ background: "var(--acc)" }} aria-label={__t("Скачать")} title={__t("Скачать голосовое")}>
        <IconDownload size={14} sw={2.2} />
      </a>
    </div>
  );
}
function blobUrl(dataUrl: string): string {
  try {
    const i = dataUrl.indexOf(",");
    const meta = dataUrl.slice(0, i);
    const b64 = dataUrl.slice(i + 1);
    const mime = /data:(.*?);/.exec(meta)?.[1] ?? "audio/webm";
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
    return URL.createObjectURL(new Blob([arr], { type: mime }));
  } catch {
    return dataUrl;
  }
}

/* ---------- видеосообщение в квадрате (плавная перемотка по периметру, воспроизведение по клику) ---------- */
export function VideoCircle({ src, dur, poster }: { src: string; dur: number; poster: string | null }) {
  const safePoster = poster && /^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(poster) ? poster : null;
  const ref = useRef<HTMLVideoElement>(null);
  const ringRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [prog, setProg] = useState(0);
  const [failed, setFailed] = useState(false);
  const [muted, setMuted] = useState(false); // по умолчанию со звуком при клике
  const [hovered, setHovered] = useState(false);
  const [buffered, setBuffered] = useState(0);
  const playingRef = useRef(false);
  const endedRef = useRef(false);
  const timeRef = useRef(0);
  const srcRef = useRef({ src, dur, poster: safePoster });
  srcRef.current = { src, dur, poster: safePoster };

  /* blob-URL создаётся синхронно — к первому нажатию источник уже готов */
  const url = useMemo(() => (src.startsWith("data:") ? blobUrl(src) : src), [src]);
  const retryTimerRef = useRef<number | null>(null);
  const clearRetry = () => { if (retryTimerRef.current !== null) { window.clearTimeout(retryTimerRef.current); retryTimerRef.current = null; } };
  const canCleanupRef = useRef<(() => void) | null>(null);
  const clearCan = () => { if (canCleanupRef.current) { canCleanupRef.current(); canCleanupRef.current = null; } };
  useEffect(() => {
    /* Смена источника (обновление file_token/переход): сбрасываем состояние и висящие слушатели. */
    clearRetry(); clearCan();
    playingRef.current = false; endedRef.current = false; timeRef.current = 0;
    setPlaying(false); setProg(0); setFailed(false); setBuffered(0);
  }, [url]);
  useEffect(() => () => {
    clearRetry(); clearCan();
    if (url.startsWith("blob:")) URL.revokeObjectURL(url);
  }, [url]);
  /* Уход из чата во время воспроизведения: продолжаем в глобальном PiP. */
  useEffect(() => () => {
    if (!playingRef.current || endedRef.current) return;
    const info = srcRef.current;
    if (!info?.src) return;
    globalVideoPlayer.open({
      src: info.src,
      title: __t("Видеосообщение"),
      poster: info.poster || undefined,
      startTime: timeRef.current,
      shape: "circle",
    });
  }, []);

  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    clearRetry();
    if (playing) { v.pause(); playingRef.current = false; setPlaying(false); return; }
    globalPlayer.pause();
    globalVideoPlayer.close();
    endedRef.current = false;
    /* После ошибки повторное нажатие пробует снова (раньше failed навсегда
       блокировал плеер); play() ждёт готовности данных (canplay). */
    if (failed) setFailed(false);
    // Включаем звук при ручном запуске
    setMuted(false);
    v.muted = false;
    const doPlay = () => {
      clearRetry(); clearCan();
      v.play().then(() => { setPlaying(true); playingRef.current = true; endedRef.current = false; }).catch(() => { playingRef.current = false; setFailed(true); });
    };
    if (v.readyState >= 2) { doPlay(); return; }
    clearCan();
    const onCan = () => { clearRetry(); clearCan(); doPlay(); };
    const onErr = () => { clearRetry(); clearCan(); setFailed(true); };
    canCleanupRef.current = () => { v.removeEventListener("canplay", onCan); v.removeEventListener("error", onErr); };
    v.addEventListener("canplay", onCan);
    v.addEventListener("error", onErr);
    v.load();
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null;
      v.removeEventListener("canplay", onCan);
      v.removeEventListener("error", onErr);
      canCleanupRef.current = null;
      if (v.readyState >= 2 && v.paused && !v.ended) doPlay();
    }, 4000);
  };

  const toggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    const v = ref.current;
    if (!v) return;
    setMuted((m) => {
      const next = !m;
      v.muted = next;
      return next;
    });
  };

  /* плавная перемотка: позиция по периметру квадрата → доля длительности */
  const seekTo = (clientX: number, clientY: number) => {
    const v = ref.current; const el = ringRef.current;
    if (!v || !el || !v.duration) return;
    const rect = el.getBoundingClientRect();
    const size = rect.width;
    const cx = rect.left + size / 2;
    const cy = rect.top + size / 2;
    const half = size / 2;
    let frac = 0;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    if (absX >= absY) {
      if (dx > 0) frac = 0.25 + 0.25 * ((dy + half) / size);
      else { frac = 0.75 + 0.25 * ((half - dy) / size); if (frac >= 1) frac = 0; }
    } else {
      if (dy < 0) frac = 0.25 * ((half - dx) / size);
      else frac = 0.5 + 0.25 * ((dx + half) / size);
    }
    frac = Math.min(0.999, Math.max(0, frac));
    v.currentTime = frac * v.duration;
    setProg(frac);
  };

  const SIZE = 128;
  const STROKE = 4;
  const PERIMETER = SIZE * 4;
  const progressOffset = PERIMETER * (1 - prog);
  const bufferedOffset = PERIMETER * (1 - buffered);

  return (
    <div className="relative w-[128px] h-[128px] my-0.5" onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
      <button onClick={toggle} className="relative w-full h-full rounded-xl overflow-hidden cursor-pointer block border-2 border-[color-mix(in_srgb,var(--acc)_45%,transparent)]" aria-label={__t("Видеосообщение")}>
        {safePoster && <img src={safePoster} alt="" className={`absolute inset-0 w-full h-full object-cover ${playing ? "opacity-0" : "opacity-100"} transition-opacity`} />}
        <video ref={ref} src={url} playsInline preload="metadata" muted={muted}
          className="w-full h-full object-cover"
          onTimeUpdate={(e) => { timeRef.current = e.currentTarget.currentTime || 0; if (!dragRef.current) setProg(e.currentTarget.duration ? e.currentTarget.currentTime / e.currentTarget.duration : 0); }}
          onEnded={() => { clearRetry(); playingRef.current = false; endedRef.current = true; setPlaying(false); setProg(0); }}
          onPlay={() => clearRetry()}
          onError={() => { clearRetry(); playingRef.current = false; setFailed(true); }}
          onProgress={(e) => { const v = e.currentTarget; if (v.buffered.length && v.duration) setBuffered(v.buffered.end(v.buffered.length - 1) / v.duration); }} />
        {!playing && !failed && (
          <span className="absolute inset-0 flex items-center justify-center" style={{ background: "rgba(2,6,12,0.32)" }}>
            <span className="w-10 h-10 rounded-full flex items-center justify-center text-white" style={{ background: "rgba(2,6,12,0.68)", border: "1px solid rgba(255,255,255,0.35)" }}>
              <span className="ml-0.5 w-0 h-0" style={{ borderLeft: "12px solid white", borderTop: "7px solid transparent", borderBottom: "7px solid transparent" }} />
            </span>
          </span>
        )}
      </button>
      {/* SVG — периметр квадрата с прогрессом, буфером и зоной перемотки */}
      <svg ref={ringRef} className="absolute -inset-1.5 touch-none pointer-events-none" width={SIZE + 8} height={SIZE + 8} viewBox={`-4 -4 ${SIZE + 8} ${SIZE + 8}`}>
        {/* фон периметра */}
        <rect x="0" y="0" width={SIZE} height={SIZE} rx="12" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth={STROKE} />
        {/* буферизация — более прозрачный слой */}
        <path
          d={`M ${SIZE} 0 L 0 0 L 0 ${SIZE} L ${SIZE} ${SIZE} L ${SIZE} 0`}
          fill="none"
          stroke="var(--acc)"
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={PERIMETER}
          strokeDashoffset={bufferedOffset}
          opacity={0.3}
        />
        {/* прогресс по периметру — один путь по периметру квадрата */}
        <path
          d={`M ${SIZE} 0 L 0 0 L 0 ${SIZE} L ${SIZE} ${SIZE} L ${SIZE} 0`}
          fill="none"
          stroke="var(--acc)"
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={PERIMETER}
          strokeDashoffset={progressOffset}
        />
        {/* невидимый толстый ободок — ловит pointer-события только по периметру */}
        <rect x="0" y="0" width={SIZE} height={SIZE} rx="12" fill="none" stroke="transparent" strokeWidth="20" pointerEvents="stroke"
          style={{ cursor: "pointer" }}
          onPointerDown={(e) => {
            dragRef.current = true;
            (e.currentTarget as SVGRectElement).setPointerCapture(e.pointerId);
            seekTo(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => { if (dragRef.current) seekTo(e.clientX, e.clientY); }}
          onPointerUp={() => { dragRef.current = false; }}
          onPointerCancel={() => { dragRef.current = false; }}
        />
      </svg>
      <button
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          clearRetry();
          const v = ref.current;
          const at = v?.currentTime || 0;
          if (v) v.pause();
          playingRef.current = false;
          endedRef.current = true;
          setPlaying(false);
          /* исходный src для data:, а не локальный blob-url: VideoCircle отзывает url при размонтировании */
          globalVideoPlayer.open({ src: src.startsWith("data:") ? src : url, title: __t("Видеосообщение"), poster: safePoster || undefined, startTime: at, shape: "circle" });
        }}
        className="absolute top-1.5 left-1.5 w-7 h-7 rounded-full flex items-center justify-center text-white cursor-pointer control-motion z-10"
        style={{ background: "rgba(2,6,12,0.74)", border: "1px solid rgba(255,255,255,0.2)" }}
        aria-label={__t("В плавающем плеере")}
        title={__t("Открыть в плавающем плеере")}
      >
        <IconPictureInPicture size={15} />
      </button>
      <span className="absolute bottom-1.5 left-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold text-white z-10" style={{ background: "rgba(2,6,12,0.74)" }}>
        {formatDuration(Math.round(dur))}
      </span>
      {/* кнопка звука — сверху справа; скачивание снизу справа, они не перекрываются */}
      {(hovered || !muted || playing) && (
        <button onClick={toggleMute} className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full flex items-center justify-center text-white cursor-pointer control-motion z-10"
          style={{ background: "rgba(2,6,12,0.74)", border: "1px solid rgba(255,255,255,0.2)" }} aria-label={muted ? __t("Включить звук") : __t("Выключить звук")}>
          {muted ? (
            <IconVolumeOff size={18} />
          ) : (
            <IconVolume size={18} />
          )}
        </button>
      )}
      <a href={url} download="videomessage.mp4" onClick={(e) => e.stopPropagation()}
        className="absolute -bottom-2 -right-2 w-8 h-8 rounded-full flex items-center justify-center text-[var(--acc-ink)] cursor-pointer control-motion z-20"
        style={{ background: "var(--acc)" }} aria-label={__t("Скачать")} title={__t("Скачать видео")}>
        <IconDownload size={15} sw={2.2} />
      </a>
      {failed && (
        <span className="absolute inset-0 rounded-xl flex items-center justify-center text-[11px] font-bold text-white text-center px-4 pointer-events-none" style={{ background: "rgba(2,6,12,0.7)" }}>
          {__t("Не воспроизводится здесь — скачайте")}</span>
      )}
    </div>
  );
}

/* ---------- альбом (несколько медиа в одном пузыре) ---------- */
export interface AlbumItem { file_ref: string; thumbFileId?: string; mime?: string; name?: string; size?: number; width?: number; height?: number }
function useFileRefUrl(ref: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(() => (ref ? db.attachmentUrl({ file_ref: ref }) : null));
  useEffect(() => {
    if (!ref) { setUrl(null); return; }
    const upd = () => setUrl(db.attachmentUrl({ file_ref: ref }));
    upd();
    return db.subscribeFileUrlReady(ref, upd);
  }, [ref]);
  return url;
}
function AlbumTile({ item, single, more, autoLoad, mine, onOpen }: { item: AlbumItem; single: boolean; more: number; autoLoad: boolean; mine: boolean; onOpen: (src?: string) => void }) {
  const [unlocked, setUnlocked] = useState(false);
  const [failed, setFailed] = useState(false);
  const mainUrl = useFileRefUrl(item.file_ref);
  const thumbUrl = useFileRefUrl(item.thumbFileId || null);
  const src = thumbUrl || mainUrl;
  const allow = autoLoad || mine || unlocked;
  const hClass = single ? "max-h-[280px] min-h-[120px]" : "aspect-square";
  if (!allow) {
    return (
      <button type="button" onClick={(e) => { e.stopPropagation(); setUnlocked(true); }} aria-label={__t("Загрузить фото")}
        className={`${hClass} w-full rounded-xl border border-[rgba(255,255,255,0.14)] flex flex-col items-center justify-center gap-1 text-[11px] text-[var(--tx-faint)] cursor-pointer`}
        style={{ background: "color-mix(in srgb, var(--tx-faint) 10%, transparent)" }}>
        <IconImage size={20} /><span>{__t("Фото")}</span><span>{__t("Нажмите, чтобы загрузить")}</span>
      </button>
    );
  }
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(mainUrl || thumbUrl || undefined); }}
      className={`relative ${hClass} w-full rounded-xl overflow-hidden border border-[rgba(255,255,255,0.14)] bg-black/20 cursor-zoom-in block`}
      aria-label={__t("Открыть фото")}>
      {src && !failed ? (
        <img src={src} alt={item.name || __t("Фото")} loading="lazy" decoding="async"
          onError={() => { if (thumbUrl && src !== mainUrl) setFailed(true); }}
          className={`w-full h-full ${single ? "object-contain max-h-[280px]" : "object-cover"}`} />
      ) : (
        <span className="absolute inset-0 flex items-center justify-center text-[11px] text-[var(--tx-faint)]"><IconImage size={22} /></span>
      )}
      {more > 0 && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-white text-[22px] font-bold">+{more}</span>
      )}
    </button>
  );
}
export function AlbumBubble({ m, mine, autoLoadMedia, onImage }: { m: db.MessageRow; mine: boolean; autoLoadMedia: boolean; onImage: (src?: string) => void }) {
  const ex = db.parseExtra(m);
  const raw = Array.isArray(ex.media) ? ex.media : [];
  const items = raw.filter((x): x is AlbumItem => !!x && typeof x === "object" && typeof (x as AlbumItem).file_ref === "string");
  if (!items.length) return null;
  const visible = items.slice(0, 4);
  const single = items.length === 1;
  return (
    <div className={`grid gap-1.5 mb-1 w-full min-w-0 ${single ? "grid-cols-1 max-w-[270px]" : "grid-cols-2 max-w-[280px]"}`} data-album-count={items.length}>
      {visible.map((item, i) => (
        <AlbumTile key={item.file_ref + i} item={item} single={single} autoLoad={autoLoadMedia} mine={mine}
          more={i === visible.length - 1 ? Math.max(0, items.length - visible.length) : 0} onOpen={onImage} />
      ))}
    </div>
  );
}

/* ---------- GIF ---------- */
export function GifBubble({ m, onImage }: { m: db.MessageRow; onImage: (src?: string) => void }) {
  const ex = db.parseExtra(m);
  const gif = ex.gif;
  if (!gif || typeof gif.url !== "string" || !/^https:\/\//i.test(gif.url)) return null;
  return (
    <div className="mb-1 max-w-[240px]" data-gif-bubble>
      <button type="button" onClick={(e) => { e.stopPropagation(); onImage(gif.url); }} className="block rounded-xl overflow-hidden border border-[rgba(255,255,255,0.14)] bg-black/20 cursor-zoom-in">
        <img src={gif.url} alt={gif.title || "GIF"} loading="lazy" decoding="async" className="block max-w-full max-h-[260px] w-auto h-auto" />
      </button>
      <div className="text-[10.5px] font-bold text-[var(--tx-faint)] mt-1 px-0.5">GIF{gif.title ? ` · ${gif.title}` : ""}</div>
    </div>
  );
}

/* ---------- геолокация ---------- */
export function LocationBubble({ m }: { m: db.MessageRow }) {
  const ex = db.parseExtra(m);
  const loc = ex.location;
  if (!loc || !Number.isFinite(Number(loc.lat)) || !Number.isFinite(Number(loc.lng))) return null;
  const lat = Number(loc.lat), lng = Number(loc.lng);
  const mapUrl = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`;
  return (
    <div className="w-full min-w-[220px] max-w-[290px] rounded-xl overflow-hidden border border-[var(--g-border)] bg-[var(--g-hover)]" data-location-bubble>
      <div className="h-20 relative flex items-center justify-center" style={{ background: "color-mix(in srgb, var(--acc) 22%, var(--bg-1))" }}>
        <span className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--acc-ink)]" style={{ background: "var(--acc)" }}><IconMapPin size={20} /></span>
      </div>
      <div className="px-3 py-2.5">
        <div className="font-bold text-[13px] text-[var(--tx)]">{__t("Геолокация")}</div>
        <div className="text-[11.5px] text-[var(--tx-dim)] mt-0.5 font-mono">{lat.toFixed(6)}, {lng.toFixed(6)}</div>
        {Number(loc.accuracy) > 0 && <div className="text-[10.5px] text-[var(--tx-faint)] mt-0.5">{__t("Точность")}: ±{Math.round(Number(loc.accuracy))} {__t("м")}</div>}
        <a href={mapUrl} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
          className="inline-flex items-center gap-1 mt-2 text-[12px] font-bold text-[var(--acc)] underline underline-offset-2">{__t("Открыть на карте")}</a>
      </div>
    </div>
  );
}

/* ---------- опрос ---------- */
export function PollBubble({ m, meId, votes, onVote, onAddOption }: { m: db.MessageRow; meId: string; votes: db.VoteRow[]; onVote: (optionId: string) => void; onAddOption?: (text: string) => void }) {
  const ex = db.parseExtra(m);
  const rawPoll = ex.poll as unknown;
  const [newOption, setNewOption] = useState("");
  if (!rawPoll || typeof rawPoll !== "object" || Array.isArray(rawPoll)) return null;
  const poll = rawPoll as { question?: unknown; options?: unknown; multiple?: unknown; anonymous?: unknown; allowAddOptions?: unknown };
  const question = typeof poll.question === "string" ? poll.question : "";
  type PollOption = { id: string; text: string };
  const options = Array.isArray(poll.options)
    ? poll.options.filter((o: unknown): o is PollOption => !!o && typeof o === "object" && typeof (o as PollOption).id === "string" && typeof (o as PollOption).text === "string")
    : [];
  if (!options.length) return null;
  const multiple = !!poll.multiple;
  const anonymous = !!poll.anonymous;
  const canAdd = poll.allowAddOptions !== false && !!onAddOption && options.length < 20;
  const total = votes.length;
  const myOptionIds = new Set(votes.filter((v) => v.user_id === meId).map((v) => v.option_id));
  const submitOption = () => {
    const text = newOption.trim();
    if (!text || !onAddOption) return;
    onAddOption(text);
    setNewOption("");
  };
  return (
    <div className="w-full min-w-0 max-w-[290px]">
      <div className="font-bold text-[14.5px] text-[var(--tx)] mb-1 [overflow-wrap:anywhere]">{question}</div>
      {(multiple || anonymous) && (
        <div className="flex flex-wrap gap-1 mb-2">
          {multiple && <span className="rounded-full glass-soft px-2 py-0.5 text-[10.5px] font-bold text-[var(--acc)]">{__t("Несколько вариантов")}</span>}
          {anonymous && <span className="rounded-full glass-soft px-2 py-0.5 text-[10.5px] font-bold text-[var(--tx-dim)]">{__t("Анонимный опрос")}</span>}
          {multiple && <span className="rounded-full glass-soft px-2 py-0.5 text-[10.5px] font-bold text-[var(--tx-dim)]">{__t("Можно выбрать несколько")}</span>}
        </div>
      )}
      <div className="space-y-1.5">
        {options.map((o) => {
          const n = votes.filter((v) => v.option_id === o.id).length;
          const pct = total ? Math.round((n / total) * 100) : 0;
          const mineV = myOptionIds.has(o.id);
          return (
            <button key={o.id} onClick={() => onVote(o.id)}
              className={`relative w-full rounded-xl overflow-hidden text-left px-3 py-2 control-motion cursor-pointer border ${mineV ? "!border-[color-mix(in_srgb,var(--acc)_60%,transparent)]" : "border-[var(--g-border)] hover:border-[var(--g-border-hi)]"}`}>
              <span className="absolute inset-y-0 left-0 w-full origin-left control-motion" style={{ transform: `scaleX(${pct / 100})`, background: "color-mix(in srgb, var(--acc) 22%, transparent)" }} />
              <span className="relative flex items-center justify-between gap-2 min-w-0">
                <span className="text-[13.5px] font-semibold text-[var(--tx)] truncate min-w-0">{o.text}</span>
                <span className="text-[12px] font-bold text-[var(--tx-dim)] shrink-0">{mineV ? "✓ " : ""}{multiple ? `${n} · ` : ""}{pct}%</span>
              </span>
            </button>
          );
        })}
      </div>
      {canAdd && (
        <div className="flex items-center gap-1.5 mt-2">
          <input value={newOption} onChange={(e) => setNewOption(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submitOption(); } }}
            placeholder={__t("Свой вариант…")} maxLength={300} aria-label={__t("Добавить свой вариант")}
            className="field !py-1.5 !text-[12.5px] min-w-0 flex-1" />
          <button type="button" onClick={submitOption} disabled={!newOption.trim()}
            className="shrink-0 rounded-lg px-2.5 py-1.5 text-[12px] font-bold bg-[var(--acc)] text-[var(--acc-ink)] disabled:opacity-40 cursor-pointer">
            {__t("Добавить")}
          </button>
        </div>
      )}
      <div className="text-[11.5px] text-[var(--tx-faint)] mt-2 font-medium">{total} {total === 1 ? __t("голос") : total < 5 ? __t("голоса") : __t("голосов")}</div>
    </div>
  );
}

/* ---------- пузырь сообщения ---------- */
export interface BubbleProps {
  m: db.MessageRow; mine: boolean; showSender: boolean; senderName: string; senderTag?: string | null; read: boolean; delivered: boolean;
  reactions: db.ReactionRow[]; meId: string; highlighted: boolean;
  replyToMsg: db.MessageRow | null; replyToSender: string | null;
  /** Свайп по сообщению = ответить именно на него (не на его родителя). */
  onSwipeReply?: () => void;
  votes: db.VoteRow[]; onVote: (optionId: string) => void; onAddOption?: (text: string) => void; pinned: boolean;
  sendState: db.SendState | null; onRetry: () => void;
  pickerOpen: boolean; onTogglePicker: () => void; onReact: (emoji: string) => void;
  onImage: (src?: string) => void; onReplyClick?: () => void; onContextMenu: (e: React.MouseEvent) => void;
  onDelete: () => void; onSenderClick?: (userId: string) => void;
  onOpenVideoModal: (src: string, name: string, poster: string | null) => void;
  /** Настройка «Автоскачивание медиа»: разрешено ли грузить фото автоматически */
  autoLoadMedia: boolean;
  /** Настройка «Вибрация» для тактильного отклика на длинное нажатие */
  vibration: boolean;
}
/* ---------- встроенный просмотр видео/аудио, отправленных как файлы ----------
   Видео и аудио ЛЮБОГО расширения можно просмотреть прямо в чате. Если браузер
   не умеет воспроизводить конкретный контейнер (mkv, avi и т.п.), показывается
   карточка с пояснением и кнопкой скачивания — файл в любом случае доступен. */
const VIDEO_PLAYABLE_EXT = ["mp4", "m4v", "webm", "ogg", "ogv", "mov", "3gp"];
const AUDIO_PLAYABLE_EXT = ["mp3", "wav", "ogg", "oga", "m4a", "aac", "flac", "opus"];
function extOf(name: string | null): string {
  return (name?.split(".").pop() ?? "").toLowerCase();
}
function isPlayableVideoFile(m: db.MessageRow): boolean {
  const mime = m.file_mime ?? "";
  if (mime.startsWith("video/")) return /mp4|webm|ogg|3gp|quicktime|m4v/.test(mime);
  return VIDEO_PLAYABLE_EXT.includes(extOf(m.file_name));
}
function isPlayableAudioFile(m: db.MessageRow): boolean {
  const mime = m.file_mime ?? "";
  if (mime.startsWith("audio/")) return /mpeg|wav|ogg|mp4|aac|flac|opus|webm/.test(mime);
  return AUDIO_PLAYABLE_EXT.includes(extOf(m.file_name));
}
function fileAttSize(m: db.MessageRow): number {
  return Number(db.parseExtra(m).size) || (m.file_data ? dataUrlBytes(m.file_data) : 0);
}
/* ---------- превью видеофайла (клик → модалка) ---------- */
function InlineVideo({ m, src, onOpenModal }: { m: db.MessageRow; src: string; onOpenModal: (src: string, name: string, poster: string | null) => void }) {
  const [failed, setFailed] = useState(false);
  const size = fileAttSize(m);
  const poster = useMemo(() => {
    try {
      const ex = db.parseExtra(m);
      const raw = ex.poster ?? null;
      /* Постер берём только из собственной data:image-картинки (внешний URL = трекинг/утечка). */
      return typeof raw === "string" && /^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(raw) ? raw : null;
    } catch { return null; }
  }, [m]);
  const openModal = () => { globalPlayer.pause(); globalVideoPlayer.close(); onOpenModal(src, m.file_name ?? "video.mp4", poster); };

  if (failed) {
    return (
      <div className="flex items-center gap-3 py-1 pr-2 cursor-pointer" onClick={openModal}>
        <span className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--acc-ink)] shrink-0" style={{ background: "var(--acc)" }}>
          <IconVideo size={19} sw={2.1} />
        </span>
        <span className="min-w-0">
          <span className="block font-bold text-[14px] text-[var(--tx)] truncate max-w-[200px]">{m.file_name ?? __t("Видео")}</span>
          <span className="block text-[12px] text-[var(--tx-dim)]">{__t("Нажмите, чтобы открыть в плеере")}</span>
        </span>
      </div>
    );
  }

  return (
    <div className="mb-1 cursor-pointer min-w-0 w-full" onClick={openModal}>
      <div className="relative">
        <div className="rounded-xl max-h-[300px] border border-[rgba(255,255,255,0.14)] bg-black/40" style={{ width: "min(100%, 340px)" }}>
          {poster ? (
            <img src={poster} alt="" className="w-full max-h-[300px] object-contain rounded-xl" />
          ) : (
            <div className="w-full h-[200px] flex items-center justify-center">
              <IconVideo size={48} className="text-[var(--tx-faint)]" />
            </div>
          )}
        </div>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="w-14 h-14 rounded-full flex items-center justify-center text-white"
            style={{ background: "rgba(2,6,12,0.68)", border: "1px solid rgba(255,255,255,0.2)" }}>
            <span className="ml-1 w-0 h-0 border-l-[14px] border-l-solid border-t-[8px] border-t-transparent border-b-[8px] border-b-transparent" />
          </span>
        </div>
      </div>
      <div className="flex items-center gap-2 mt-1.5 px-1">
        <span className="text-[11.5px] text-[var(--tx-dim)] truncate flex-1 min-w-0">{m.file_name ?? __t("видео")}{size ? ` · ${formatBytes(size)}` : ""}</span>
        <button type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); e.preventDefault(); globalPlayer.pause(); globalVideoPlayer.open({ src, title: m.file_name || __t("Видео"), poster: poster || undefined }); }}
          aria-label={__t("В плавающем плеере")} title={__t("Открыть в плавающем плеере")}
          className="p-1.5 rounded-lg glass-soft text-[var(--acc)] cursor-pointer shrink-0">
          <IconPictureInPicture size={15} />
        </button>
        <a href={src} download={m.file_name ?? "video.mp4"} onClick={(e) => e.stopPropagation()} className="p-1.5 rounded-lg text-[var(--acc-ink)] cursor-pointer shrink-0"
          style={{ background: "var(--acc)" }} aria-label={__t("Скачать")} title={__t("Скачать")}>
          <IconDownload size={14} sw={2.2} />
        </a>
      </div>
    </div>
  );
}
/* Музыкальный файл: тот же вид, что у голосового (круглая кнопка + «штрихкод»),
   воспроизведение — через глобальный плеер. */
function InlineAudio({ m, src, subtitle }: { m: db.MessageRow; src: string; subtitle?: string }) {
  const waveRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef(false);
  const playBusyRef = useRef(false);
  const url = useMemo(() => (src.startsWith("data:") ? blobUrl(src) : src), [src]);
  useEffect(() => {
    globalPlayer.holdBlob(url);
    return () => { if (globalPlayer.releaseBlob(url)) URL.revokeObjectURL(url); };
  }, [url]);
  const pstate = useSyncExternalStore(globalPlayer.subscribe, globalPlayer.getState);
  const isCurrent = pstate.track?.src === url || (!!m.file_data && pstate.track?.src === m.file_data) || (!!m.file_ref && !!pstate.track?.fileRef && pstate.track.fileRef === m.file_ref);
  const playing = isCurrent && pstate.playing;
  const prog = isCurrent && pstate.duration ? pstate.currentTime / pstate.duration : 0;
  const buffered = isCurrent ? pstate.buffered : 0;
  const error = isCurrent && pstate.error;
  const title = (m.file_name || m.text || __t("Аудио")).replace(/\.[^.]+$/, "") || __t("Аудио");
  /* Очередь музыки чата: дожидаемся file-token для треков, у которых src ещё не
     готов (раньше такие треки молча выпадали из очереди до прогрева кэша). */
  const buildChatQueue = async (): Promise<{ queue: PlayerTrack[]; idx: number } | null> => {
    const rows = db.chatAudioMessages(m.chat_id);
    const resolved = await Promise.all(rows.map(async (item) => {
      const mine = item.id === m.id;
      let itemSrc = mine ? url : (db.attachmentUrl(item) || "");
      if (!itemSrc && item.file_ref) {
        try { itemSrc = (await net.fileUrl(item.file_ref)) || ""; } catch { itemSrc = ""; }
      }
      if (!itemSrc && !mine && item.file_data) itemSrc = item.file_data;
      if (!itemSrc) return null;
      const u = db.getUser(item.sender_id);
      const track: PlayerTrack = {
        src: itemSrc,
        title: (item.file_name || item.text || __t("Аудио")).replace(/\.[^.]+$/,"") || __t("Аудио"),
        subtitle: mine ? subtitle : (u ? db.displayName(u) : undefined),
        kind: "audio",
        fileRef: item.file_ref || undefined,
      };
      return { id: item.id, track };
    }));
    const pairs = resolved.filter((x): x is { id: string; track: PlayerTrack } => !!x);
    const idx = pairs.findIndex((p) => p.id === m.id);
    if (idx < 0) return null;
    return { queue: pairs.map((p) => p.track), idx };
  };
  const playFromChat = async (startFrac?: number) => {
    if (playBusyRef.current) return;
    playBusyRef.current = true;
    try {
      const built = await buildChatQueue();
      if (built) globalPlayer.playQueue(built.queue, built.idx, { type: "chat", chatId: m.chat_id }, startFrac);
      else globalPlayer.playTrack({ src: url, title, subtitle, kind: "audio", fileRef: m.file_ref || undefined }, startFrac);
    } finally {
      playBusyRef.current = false;
    }
  };
  const toggle = () => {
    if (isCurrent) globalPlayer.toggle();
    else void playFromChat();
  };
  const seekTo = (clientX: number) => {
    const el = waveRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    if (isCurrent) globalPlayer.seek(frac);
    else void playFromChat(frac);
  };
  const bars = 22;
  let seed = 0;
  for (const ch of title) seed = (seed * 31 + ch.charCodeAt(0)) % 9973;
  return (
    <div className="relative flex items-center gap-2.5 py-1 min-w-0 w-full max-w-[300px]">
      <button onClick={toggle} aria-label={playing ? __t("Пауза") : __t("Слушать")}
        className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--acc-ink)] shrink-0 cursor-pointer control-motion"
        style={{ background: "var(--acc)" }}>
        {playing ? <span className="flex gap-[3px]"><span className="w-[3px] h-3.5 bg-current rounded-sm" /><span className="w-[3px] h-3.5 bg-current rounded-sm" /></span> : <IconPlay size={16} sw={2.2} />}
      </button>
      <div className="flex-1 min-w-0">
        <div
          ref={waveRef}
          title={__t("Перемотать")}
          className="flex items-center gap-[2.5px] h-8 cursor-pointer touch-pan-y select-none relative"
          onPointerDown={(e) => { dragRef.current = true; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); seekTo(e.clientX); }}
          onPointerMove={(e) => { if (dragRef.current) seekTo(e.clientX); }}
          onPointerUp={() => { dragRef.current = false; }}
          onPointerCancel={() => { dragRef.current = false; }}
        >
          <div className="absolute inset-0 flex items-center gap-[2.5px]" style={{ opacity: 0.2 }}>
            {Array.from({ length: bars }).map((_, i) => {
              const h = 6 + (((seed + i * 7919) % 18) + 18) % 18;
              return <span key={i} className="w-[3px] rounded-full" style={{ height: h, background: "var(--tx-faint)" }} />;
            })}
          </div>
          <div className="absolute inset-0 flex items-center gap-[2.5px]" style={{ opacity: 0.4 }}>
            {Array.from({ length: bars }).map((_, i) => {
              const h = 6 + (((seed + i * 7919) % 18) + 18) % 18;
              const on = i / bars <= buffered;
              return <span key={i} className="w-[3px] rounded-full" style={{ height: h, background: on ? "var(--acc)" : "transparent" }} />;
            })}
          </div>
          <div className="absolute inset-0 flex items-center gap-[2.5px] overflow-hidden">
            {Array.from({ length: bars }).map((_, i) => {
              const h = 6 + (((seed + i * 7919) % 18) + 18) % 18;
              const on = i / bars <= prog;
              return <span key={i} className="w-[3px] rounded-full" style={{ height: h, background: on ? "var(--acc)" : "color-mix(in srgb, var(--tx-faint) 45%, transparent)" }} />;
            })}
          </div>
        </div>
        <div className="text-[11.5px] text-[var(--tx-dim)] truncate max-w-full">{title}{error ? __t(" · не воспроизводится") : ""}</div>
      </div>
      <span className="text-[11px] font-bold text-[var(--tx-faint)] w-8 text-right shrink-0">{isCurrent && pstate.duration ? formatDuration(Math.round(pstate.duration)) : ""}</span>
      <a href={url} download={title} onClick={(e) => e.stopPropagation()} aria-label={__t("Скачать")}
        className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-[var(--acc-ink)] cursor-pointer control-motion opacity-90"
        style={{ background: "var(--acc)" }}>
        <IconDownload size={14} sw={2.2} />
      </a>
    </div>
  );
}

function BubbleInner(p: BubbleProps) {
  const { m, mine, showSender, senderName, senderTag, read, delivered, reactions, meId, highlighted, replyToMsg, replyToSender, votes, onVote, onAddOption, pinned, sendState, onRetry, pickerOpen, onTogglePicker, onReact, onImage, onReplyClick, onSwipeReply, onContextMenu, onDelete, onSenderClick, onOpenVideoModal, autoLoadMedia, vibration } = p;
  /* Ручная загрузка фото по касанию (когда автоскачивание выключено настройкой/сетью) */
  const [mediaUnlocked, setMediaUnlocked] = useState(false);
  /* Миниатюра фото: приоритет — thumbFileId (отдельный файл на сервере),
     затем legacy dataURL (extra.thumb у старых сообщений), затем основной файл.
     Сервер индексирует доступ к файлу только по file_ref, поэтому thumbFileId
     может дать 403 (пересылка другому пользователю) — onError у <img> ниже
     откатывает превью на основной файл (thumbFailed). */
  const bubbleExtra = db.parseExtra(m);
  const thumbFileId = typeof bubbleExtra.thumbFileId === "string" && bubbleExtra.thumbFileId ? bubbleExtra.thumbFileId : null;
  const [thumbFailed, setThumbFailed] = useState(false);
  useEffect(() => { setThumbFailed(false); }, [m.id, thumbFileId]);
  /* Bubble мемоизирован: при догрузке file-токена перерисовываемся, чтобы
     подставить реальный URL вложения (иначе img навсегда оставался пустым). */
  const [, setUrlTick] = useState(0);
  useEffect(() => {
    const refs = [m.file_ref, thumbFileId].filter((x): x is string => typeof x === "string" && !!x);
    const unsubs = refs.map((ref) => db.subscribeFileUrlReady(ref, () => setUrlTick((v) => v + 1)));
    return () => { unsubs.forEach((u) => u()); };
  }, [m.file_ref, thumbFileId]);
  const [c1] = gradientFor(m.sender_id);
  const grouped = new Map<string, number>();
  reactions.forEach((r) => grouped.set(r.emoji, (grouped.get(r.emoji) ?? 0) + 1));
  const myReaction = reactions.find((r) => r.user_id === meId)?.emoji ?? null;
  const attUrl = db.attachmentUrl(m); // файл на сервере (file_ref) или инлайн (file_data)
  const thumbUrl = thumbFileId ? db.attachmentUrl({ file_ref: thumbFileId }) : null;
  const legacyThumb = typeof bubbleExtra.thumb === "string" && bubbleExtra.thumb.startsWith("data:") ? bubbleExtra.thumb : null;
  /* Если отдельной миниатюры ещё нет/она недоступна — показываем основной файл,
     а не бесконечное «Загрузка фото…». */
  const previewSrc = thumbFailed ? attUrl : (thumbUrl ?? legacyThumb ?? attUrl);
  const hasAtt = !!(m.file_data || m.file_ref);
  const fileBytes = m.file_data ? dataUrlBytes(m.file_data) : 0;
  const storedFileSize = Number(db.parseExtra(m).size) || fileBytes;
  /* Старые сообщения без extra.size: реальный размер добираем с сервера по file_ref. */
  const [remoteFileSize, setRemoteFileSize] = useState(0);
  useEffect(() => {
    if (storedFileSize > 0 || !m.file_ref) return;
    let alive = true;
    void net.apiFileSize(m.file_ref).then((n) => { if (alive && n > 0) setRemoteFileSize(n); });
    return () => { alive = false; };
  }, [storedFileSize, m.file_ref]);
  const fileSize = storedFileSize || remoteFileSize;
  const longPress = useRef<number | null>(null);
  const pressStart = useRef({ x: 0, y: 0 });

  /* --- свайп влево для ответа (только тач) ---
     Захват указателя начинается только после горизонтального смещения >10px:
     вертикальный скролл ленты при этом работает свободно (touch-pan-y). */
  const swipeRef = useRef<HTMLDivElement>(null);
  const hintRef = useRef<HTMLDivElement>(null);
  const isDragging = useRef(false);
  const startX = useRef(0);
  const startY = useRef(0);
  const maxSwipe = 120; // макс. смещение
  const threshold = 60; // порог для ответа

  /* Свайп двигает пузырь напрямую через style без setState на каждый pointermove:
     раньше перерисовка всего пузыря (вложения/стикеры) на каждый кадр давала лаги. */
  const applySwipeVisual = (dx: number) => {
    const el = swipeRef.current;
    if (el) el.style.transform = `translate3d(${-dx}px, 0, 0)`;
    const hint = hintRef.current;
    if (hint) {
      hint.style.opacity = String(Math.min(1, dx / threshold));
      hint.style.transform = `translate3d(${Math.max(0, dx - 40)}px, -50%, 0)`;
    }
  };

  const resetSwipeVisual = () => {
    const el = swipeRef.current;
    if (el) {
      el.style.transition = "transform 0.18s cubic-bezier(0.25, 0.46, 0.45, 0.94)";
      el.style.transform = "translate3d(0, 0, 0)";
    }
    const hint = hintRef.current;
    if (hint) hint.style.opacity = "0";
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    // Только для тач-устройств (мобильные/нативные приложения)
    if (e.pointerType !== "touch") return;
    // Не начинать свайп, если клик по вложению/кнопке
    const target = e.target as HTMLElement;
    if (target.closest('button, a, video, audio, img')) return;
    isDragging.current = false;
    startX.current = e.clientX;
    startY.current = e.clientY;
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (e.pointerType !== "touch") return;
    const dx = startX.current - e.clientX; // положительное = свайп влево
    const dy = e.clientY - startY.current;
    if (!isDragging.current) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) return; // вертикальный скролл
      if (dx > 10 && dx > Math.abs(dy)) {
        isDragging.current = true;
        if (longPress.current) { window.clearTimeout(longPress.current); longPress.current = null; }
        try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* noop */ }
        if (swipeRef.current) swipeRef.current.style.transition = "none";
      } else return;
    }
    if (dx > 0) applySwipeVisual(Math.min(dx, maxSwipe));
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (e.pointerType !== "touch") return;
    if (!isDragging.current) return;
    isDragging.current = false;
    const dx = startX.current - e.clientX;
    resetSwipeVisual();
    if (dx >= threshold) {
      // Свайп достаточно длинный — отвечаем на ЭТО сообщение
      playUiSound("swipe");
      (onSwipeReply ?? onReplyClick)?.();
    }
    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* noop */ }
  };

  const handlePointerCancel = (e: React.PointerEvent) => {
    if (e.pointerType !== "touch") return;
    isDragging.current = false;
    resetSwipeVisual();
    if (longPress.current) { window.clearTimeout(longPress.current); longPress.current = null; }
  };

  const swipeStyle = { willChange: "transform" } as React.CSSProperties;
  /* --- конец свайп --- */

  return (
    <div
      className={`cv-bubble flex w-full min-w-0 touch-pan-y ${mine ? "justify-end" : "justify-start"} group`}
      onContextMenu={onContextMenu}
      onPointerDown={(e) => {
        if (e.pointerType === "mouse") return;
        const el = e.currentTarget as HTMLElement;
        pressStart.current = { x: e.clientX, y: e.clientY };
        longPress.current = window.setTimeout(() => {
          longPress.current = null;
          const r = el.getBoundingClientRect();
          // тач-отпускная синтетическая click не должна попадать в только что открытое меню
          const suppress = (ev: MouseEvent) => { ev.preventDefault(); ev.stopPropagation(); window.removeEventListener("click", suppress, true); };
          window.addEventListener("click", suppress, true);
          window.setTimeout(() => window.removeEventListener("click", suppress, true), 400);
          onContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: r.left + 40, clientY: Math.max(8, Math.min(r.top, window.innerHeight - 360)) } as unknown as React.MouseEvent);
          if (vibration) { try { navigator.vibrate?.(30); } catch { /* нет вибрации */ } }
        }, 460);
        // Swipe-to-reply по свайпу сообщения влево
        handlePointerDown(e);
      }}
      onPointerMove={(e) => {
        if (e.pointerType !== "touch") return;
        const dx = e.clientX - pressStart.current.x;
        const dy = e.clientY - pressStart.current.y;
        if (longPress.current && dx * dx + dy * dy > 64) { window.clearTimeout(longPress.current); longPress.current = null; }
        handlePointerMove(e);
      }}
      onPointerUp={(e) => {
        if (longPress.current) { window.clearTimeout(longPress.current); longPress.current = null; }
        handlePointerUp(e);
      }}
      onPointerCancel={(e) => {
        if (longPress.current) { window.clearTimeout(longPress.current); longPress.current = null; }
        handlePointerCancel(e);
      }}
      onPointerLeave={(e) => {
        if (isDragging.current) return;
        if (longPress.current) { window.clearTimeout(longPress.current); longPress.current = null; }
        handlePointerCancel(e);
      }}
    >
      <div ref={swipeRef} className={`relative flex flex-col min-w-0 max-w-[82%] sm:max-w-[68%] ${mine ? "items-end" : "items-start"}`} style={swipeStyle}>
        {/* Подсказка «Ответить» при свайпе (показ/сдвиг — напрямую через style, без ререндеров) */}
        <div ref={hintRef} aria-hidden="true"
          className="absolute left-1 flex items-center gap-1.5 text-[var(--acc-ink)] text-[11px] font-bold whitespace-nowrap pointer-events-none glass-deep rounded-full px-2 py-1"
          style={{ top: "50%", opacity: 0, transform: "translate3d(0, -50%, 0)" }}>
          <IconReply size={14} /> {__t("Ответить")}</div>
        <div className={`min-w-0 max-w-full ${m.kind === "sticker" ? "px-1 py-0.5" : `px-4 py-2 ${mine ? "bubble-me rounded-[20px] rounded-br-[8px]" : "bubble-other rounded-[20px] rounded-bl-[8px]"}`} ${highlighted ? "message-highlight" : ""}`}>
          {m.forwarded_from && (
            <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-[var(--acc-2)] mb-1 min-w-0 max-w-full">
              <span className="shrink-0"><IconForward size={12} /></span> <span className="truncate min-w-0">{`${__t("Переслано от")} `}{m.forwarded_from}</span>
            </div>
          )}
          {showSender && !m.forwarded_from && (
            onSenderClick ? (
              <button onClick={(e) => { e.stopPropagation(); onSenderClick(m.sender_id); }}
                className="inline-flex items-center gap-1.5 max-w-full text-left text-[12px] font-bold mb-0.5 hover:underline cursor-pointer" style={{ color: c1 }}>
                <span className="truncate min-w-0">{senderName}</span>
                {senderTag && <span className="shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] leading-none font-bold text-[var(--acc)] border border-[color-mix(in_srgb,var(--acc)_45%,transparent)]">{senderTag}</span>}
              </button>
            ) : (
              <div className="inline-flex items-center gap-1.5 max-w-full text-[12px] font-bold mb-0.5" style={{ color: c1 }}>
                <span className="truncate min-w-0">{senderName}</span>
                {senderTag && <span className="shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] leading-none font-bold text-[var(--acc)] border border-[color-mix(in_srgb,var(--acc)_45%,transparent)]">{senderTag}</span>}
              </div>
            )
          )}
          {replyToMsg && (
            <button onClick={(e) => { e.stopPropagation(); onReplyClick?.(); }}
              className="block w-full text-left rounded-lg border-l-2 pl-2.5 pr-2 py-1 mb-1.5 cursor-pointer hover:opacity-80 transition-opacity"
              style={{ borderColor: "var(--acc)", background: "color-mix(in srgb, var(--acc) 10%, transparent)" }}>
              <span className="block max-w-full truncate text-[11.5px] font-bold" style={{ color: c1 }}>{replyToSender}</span>
              <span className="block max-w-full text-[12px] text-[var(--tx-dim)] truncate">{replyToMsg.kind === "sticker" ? stickerPreviewText(replyToMsg.text) : (replyToMsg.text || __t("[вложение]"))}</span>
            </button>
          )}
          {/* Вложения рендерятся всегда — карточка не может «исчезнуть», даже если
              файл временно недоступен (показывается заглушка). */}
          {m.kind === "album" && <AlbumBubble m={m} mine={mine} autoLoadMedia={autoLoadMedia} onImage={onImage} />}
          {m.kind === "location" && <LocationBubble m={m} />}
          {m.kind === "gif" && <GifBubble m={m} onImage={onImage} />}
          {m.kind === "image" && (
            (attUrl || thumbUrl || legacyThumb || m.file_ref) && (autoLoadMedia || mediaUnlocked || mine) ? (
              previewSrc ? (
                <img src={previewSrc} alt={m.text || __t("Фото")} loading="lazy" decoding="async" onError={() => { if (!thumbFailed && previewSrc !== attUrl && (thumbFileId || legacyThumb)) setThumbFailed(true); }} onClick={(e) => { e.stopPropagation(); onImage(); }}
                  className="rounded-xl max-h-[280px] w-auto max-w-full object-contain cursor-zoom-in mb-1 border border-[rgba(255,255,255,0.14)]" />
              ) : (
                <div className="rounded-xl w-full max-w-[180px] min-w-0 h-[120px] mb-1 border border-[rgba(255,255,255,0.14)] flex items-center justify-center text-[11px] text-[var(--tx-faint)]"
                  style={{ background: "color-mix(in srgb, var(--tx-faint) 10%, transparent)" }}>{__t("Загрузка фото…")}</div>
              )
            ) : attUrl ? (
              /* Автоскачивание выключено настройкой или сеть «дорогая» (мобильная/экономия):
                 фото не грузится само — загрузка по касанию */
              <button type="button"
                onClick={(e) => { e.stopPropagation(); setMediaUnlocked(true); }}
                className="rounded-xl w-full max-w-[180px] min-w-0 h-[120px] mb-1 border border-[rgba(255,255,255,0.14)] flex flex-col items-center justify-center gap-1.5 text-[var(--tx-faint)] cursor-pointer hover:text-[var(--tx-dim)]"
                style={{ background: "color-mix(in srgb, var(--tx-faint) 10%, transparent)" }}
                aria-label={__t("Загрузить фото")}>
                <IconImage size={22} />
                <span className="text-[11px] font-bold">{__t("Фото")}{fileSize > 0 ? ` · ${formatBytes(fileSize)}` : ""}</span>
                <span className="text-[11px]">{__t("Нажмите, чтобы загрузить")}</span>
              </button>
            ) : (
              <div className="rounded-xl w-full max-w-[180px] min-w-0 h-[120px] mb-1 border border-[rgba(255,255,255,0.14)] flex flex-col items-center justify-center gap-1.5 text-[var(--tx-faint)]"
                style={{ background: "color-mix(in srgb, var(--tx-faint) 10%, transparent)" }}>
                <IconImage size={22} />
                <span className="text-[11px] font-bold">{__t("Фото недоступно")}</span>
              </div>
            )
          )}
          {m.kind === "file" && (
            attUrl ? (
              isPlayableVideoFile(m) ? <InlineVideo m={m} src={attUrl} onOpenModal={onOpenVideoModal} />
              : isPlayableAudioFile(m) ? <InlineAudio m={m} src={attUrl} subtitle={mine ? translate("Вы") : senderName} />
              : (
              <a href={attUrl} download={m.file_name ?? "file"} onClick={(e) => e.stopPropagation()} className="flex items-center gap-3 py-1 pr-2 cursor-pointer">
                <span className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--acc-ink)] shrink-0" style={{ background: "var(--acc)" }}>
                  <IconDownload size={19} sw={2.1} />
                </span>
                <span className="min-w-0">
                  <span className="block font-bold text-[14px] text-[var(--tx)] truncate max-w-[200px]">{m.file_name}</span>
                  <span className="block text-[12px] text-[var(--tx-dim)]">{fileSize > 0 ? `${formatBytes(fileSize)} · ` : ""}{translate("скачать")}</span>
                </span>
              </a>
              )
            ) : (
              <div className="flex items-center gap-3 py-1 pr-2 opacity-70">
                <span className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--tx-faint)] shrink-0 glass-soft">
                  <IconFileText size={19} sw={2.1} />
                </span>
                <span className="min-w-0">
                  <span className="block font-bold text-[14px] text-[var(--tx)] truncate max-w-[200px]">{m.file_name}</span>
                  <span className="block text-[12px] text-[var(--tx-dim)]">{fileSize > 0 ? formatBytes(fileSize) + " · " : ""}{sendState === "sending" ? __t("загрузка…") : sendState === "failed" ? __t("не отправлено") : __t("файл недоступен")}</span>
                </span>
              </div>
            )
          )}
          {m.kind === "voice" && (attUrl
            ? <VoicePlayer src={attUrl} dur={db.parseExtra(m).dur ?? 0} title={mine ? __t("Голосовое · Вы") : __t("Голосовое · {0}", { 0: senderName })} />
            : <div className="text-[12px] text-[var(--tx-dim)] flex items-center gap-2 py-1"><IconMic size={16} /> {__t("Голосовое недоступно")}</div>)}
          {m.kind === "video" && (attUrl
            ? ((autoLoadMedia || mediaUnlocked || mine)
              ? <VideoCircle src={attUrl} dur={db.parseExtra(m).dur ?? 0} poster={db.parseExtra(m).poster ?? null} />
              : (
                <button type="button"
                  onClick={(e) => { e.stopPropagation(); setMediaUnlocked(true); }}
                  className="rounded-xl w-[180px] min-w-0 h-[120px] mb-1 border border-[rgba(255,255,255,0.14)] flex flex-col items-center justify-center gap-1.5 text-[var(--tx-faint)] cursor-pointer hover:text-[var(--tx-dim)]"
                  style={{ background: "color-mix(in srgb, var(--tx-faint) 10%, transparent)" }}
                  aria-label={__t("Загрузить видео")}>
                  <IconVideo size={22} />
                  <span className="text-[11px] font-bold">{__t("Видеосообщение")}{fileSize > 0 ? ` · ${formatBytes(fileSize)}` : ""}</span>
                  <span className="text-[11px]">{__t("Нажмите, чтобы загрузить")}</span>
                </button>
              ))
            : <div className="text-[12px] text-[var(--tx-dim)] flex items-center gap-2 py-1"><IconVideo size={16} /> {__t("Видеосообщение недоступно")}</div>)}
          {m.kind === "poll" && <PollBubble m={m} meId={meId} votes={votes} onVote={onVote} onAddOption={onAddOption} />}
          {m.kind === "sticker" && (() => {
            const src = stickerImageSrc(m.text);
            const lottie = stickerLottieSrc(m.text);
            const anim = stickerAnimationClass(m.text);
            if (lottie) return <LottieSticker src={lottie} size={112} energyKey="stickersChat" className="select-none pointer-events-none" />;
            return src
              ? <img src={src} alt={__t("Стикер")} draggable={false} className={`sticker-anim energy-sticker-chat ${anim} w-[112px] h-[112px] object-contain select-none pointer-events-none`} />
              : <div className={`sticker-anim energy-emoji-message ${anim} text-[64px] leading-none py-1 select-none origin-bottom`} aria-label={m.text || __t("Стикер")}>{m.text || "✨"}</div>;
          })()}
          {m.kind !== "sticker" && m.text && (
            <div className="min-w-0 max-w-full leading-relaxed text-[var(--tx)] whitespace-pre-wrap break-words [overflow-wrap:anywhere]" style={{ fontSize: "calc(14.5px * var(--font-scale, 1))" }}>
              {renderRichText(m.text)}
              {m.kind === "text" && (() => {
                const previewUrl = firstPreviewUrl(m.text);
                return previewUrl ? <LinkPreview url={previewUrl} /> : null;
              })()}
            </div>
          )}
          <div className="flex items-center gap-1 justify-end mt-1">
            {pinned && <span className="text-[var(--acc)]"><IconPin size={11} sw={2.4} /></span>}
            {m.edited === 1 && <span className="text-[10.5px] text-[var(--tx-faint)]">{__t("изменено")}</span>}
            <span className="text-[10.5px] text-[var(--tx-faint)] font-medium">{formatTime(m.created_at)}</span>
            {mine && (
              sendState === "failed" ? (
                <button onClick={(e) => { e.stopPropagation(); onRetry(); }} title={__t("Не отправлено — нажмите, чтобы повторить")}
                  className="text-[var(--danger)] cursor-pointer control-motion" aria-label={__t("Повторить отправку")}>
                  <IconAlert size={14} sw={2.4} />
                </button>
              ) : sendState === "sending" ? (
                <span className="text-[var(--tx-faint)] flex items-center gap-1" title={__t("Отправляется…")}>
                  {(() => { const pr = db.getUploadProgress(m.id); return pr != null && pr > 0 && pr < 1 ? <span className="text-[10px] font-bold">{Math.round(pr * 100)}%</span> : null; })()}
                  <IconClock size={13} sw={2.2} />
                </span>
              ) : (
                <span
                  className={read ? "text-[var(--acc)]" : "text-[var(--tx-faint)]"}
                  title={read ? __t("Прочитано") : delivered ? __t("Доставлено") : __t("Отправлено")}
                >
                  {read || delivered ? <IconChecks size={14} sw={2.2} /> : <IconCheck size={14} sw={2.2} />}
                </span>
              )
            )}
          </div>
        </div>

        {/* реакции */}
        {grouped.size > 0 && (
          <div className={`flex flex-wrap gap-1 mt-1 ${mine ? "justify-end" : "justify-start"}`}>
            {[...grouped.entries()].map(([emoji, count]) => (
              <button type="button" key={emoji} onClick={(e) => { e.stopPropagation(); onReact(emoji); }}
                className={`glass-soft rounded-full px-2 py-0.5 text-[12.5px] font-bold flex items-center gap-1 cursor-pointer hover:border-[var(--g-border-hi)] ${myReaction === emoji ? "!border-[color-mix(in_srgb,var(--acc)_60%,transparent)] text-[var(--acc)]" : "text-[var(--tx-dim)]"}`}>
                <span>{emoji}</span> {count}
              </button>
            ))}
          </div>
        )}

        {/* кнопка удаления — для своих сообщений; показывается при наведении/фокусе, на тач доступна через долгое нажатие */}
        {mine && (
          <button onClick={(e) => { e.stopPropagation(); onDelete(); }}
            aria-label={__t("Удалить сообщение")} title={__t("Удалить")}
            className={`absolute top-1.5 ${mine ? "-left-8" : "-right-8"} p-1.5 rounded-full control-motion cursor-pointer opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-visible:opacity-100 focus-visible:pointer-events-auto text-[var(--tx-faint)] hover:text-[var(--danger)]`}>
            <IconTrash size={16} />
          </button>
        )}

        {/* быстрый выбор реакции */}
        {pickerOpen && (
          <div
            className={`screen-fade absolute z-20 bottom-full mb-1 ${mine ? "right-0" : "left-0"} glass-deep rounded-2xl px-1.5 py-1.5 grid grid-cols-9 gap-0.5`}
            onClick={(e) => e.stopPropagation()}>
            {REACTION_EMOJIS.map((e) => (
              <button key={e} type="button"
                onClick={() => { onReact(e); onTogglePicker(); }}
                className={`w-7 h-7 flex items-center justify-center text-[19px] rounded-lg cursor-pointer ${myReaction === e ? "bg-[var(--g-hover)]" : ""}`}>
                <span className="emoji-anim energy-emoji-reaction inline-block">{e}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
function bubbleEqual(a: BubbleProps, b: BubbleProps): boolean {
  return (
    a.m.id === b.m.id && a.m.text === b.m.text && a.m.kind === b.m.kind && a.m.edited === b.m.edited &&
    a.m.file_name === b.m.file_name && a.m.file_mime === b.m.file_mime && a.m.file_data === b.m.file_data && a.m.file_ref === b.m.file_ref && a.m.reply_to === b.m.reply_to &&
    a.m.sender_id === b.m.sender_id &&
    a.m.forwarded_from === b.m.forwarded_from && a.m.extra === b.m.extra && a.m.created_at === b.m.created_at &&
    a.mine === b.mine && a.read === b.read && a.delivered === b.delivered && a.highlighted === b.highlighted && a.pinned === b.pinned &&
    a.autoLoadMedia === b.autoLoadMedia && a.vibration === b.vibration &&
    a.sendState === b.sendState &&
    a.senderName === b.senderName && a.senderTag === b.senderTag && a.showSender === b.showSender && a.meId === b.meId &&
    a.replyToSender === b.replyToSender &&
    a.replyToMsg?.id === b.replyToMsg?.id && a.replyToMsg?.text === b.replyToMsg?.text && a.replyToMsg?.kind === b.replyToMsg?.kind && a.replyToMsg?.edited === b.replyToMsg?.edited &&
    a.pickerOpen === b.pickerOpen && a.reactions.length === b.reactions.length &&
    a.reactions.every((r, i) => b.reactions[i] && r.emoji === b.reactions[i].emoji && r.user_id === b.reactions[i].user_id) &&
    /* Голоса сравниваем по содержимому: смена варианта при том же числе
       голосов раньше не перерисовывала проценты/галочку */
    (a.votes === b.votes || (a.votes.length === b.votes.length &&
      a.votes.every((v, i) => b.votes[i] && v.user_id === b.votes[i].user_id && v.option_id === b.votes[i].option_id && v.message_id === b.votes[i].message_id)))
  );
}
export const Bubble = memo(BubbleInner, bubbleEqual);

/* ---------- предпросмотр голосового ---------- */
export function VoicePreviewPanel({ src, dur, onSend, onCancel, onRerecord }: {
  src: string; dur: number; onSend: () => void; onCancel: () => void; onRerecord: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  /* Blob-URL создаём синхронно до первого рендера, чтобы <audio src> сразу был валиден. */
  const url = useMemo(() => { try { return blobUrl(src); } catch { return null; } }, [src]);
  const [playing, setPlaying] = useState(false);
  const [prog, setProg] = useState(0);
  const [error, setError] = useState(!url);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const toggle = () => {
    const a = audioRef.current;
    if (!a || error) return;
    if (playing) { a.pause(); setPlaying(false); }
    else {
      globalPlayer.pause();
      globalVideoPlayer.close();
      void a.play().then(() => setPlaying(true)).catch(() => { a.load(); void a.play().then(() => setPlaying(true)).catch(() => setError(true)); });
    }
  };
  return (
    <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }}
      className="glass rounded-[var(--radius-panel)] p-3 flex items-center gap-3">
      <audio ref={audioRef} src={url ?? src}
        onTimeUpdate={(e) => setProg(e.currentTarget.duration ? e.currentTarget.currentTime / e.currentTarget.duration : 0)}
        onEnded={() => { setPlaying(false); setProg(0); }}
        onError={() => setError(true)} />
      <button onClick={toggle} aria-label={playing ? __t("Пауза") : __t("Прослушать")}
        className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--acc-ink)] shrink-0 cursor-pointer control-motion"
        style={{ background: "var(--acc)" }}>
        {playing ? <span className="flex gap-[3.5px]"><span className="w-[4px] h-4 bg-current rounded-sm" /><span className="w-[4px] h-4 bg-current rounded-sm" /></span> : <IconVolume size={19} sw={2.1} />}
      </button>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-[2.5px] h-7">
          {Array.from({ length: 30 }).map((_, i) => {
            const h = 6 + ((i * 7919) % 16);
            return <span key={i} className="w-[3px] rounded-full control-motion" style={{ height: h, background: i / 30 <= prog ? "var(--acc)" : "color-mix(in srgb, var(--tx-faint) 45%, transparent)" }} />;
          })}
        </div>
        <div className={`text-[11px] font-bold mt-0.5 ${error ? "text-[var(--danger)]" : "text-[var(--tx-faint)]"}`}>{error ? __t("Не удалось воспроизвести запись — перезапишите") : __t("{0} · переслушайте перед отправкой", { 0: formatDuration(Math.round(dur)) })}</div>
      </div>
      <button onClick={onRerecord} aria-label={__t("Перезаписать")} title={__t("Перезаписать")}
        className="p-2.5 rounded-xl text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
        <IconMic size={19} />
      </button>
      <button onClick={onCancel} aria-label={__t("Удалить запись")} title={__t("Удалить")}
        className="p-2.5 rounded-xl text-[var(--tx-dim)] hover:text-[var(--danger)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
        <IconTrash size={19} />
      </button>
      <GlassButton variant="primary" size="sm" onClick={onSend} disabled={error}>{__t("Отправить")}</GlassButton>
    </motion.div>
  );
}

/* ---------- модалка пересылки ---------- */
export function ForwardModal({ meId, onClose, onPick }: { meId: string; onClose: () => void; onPick: (chatId: string, hideAuthor?: boolean) => void }) {
  const { tick } = useApp();
  const [hideAuthor, setHideAuthor] = useState(false);
  const chats = useMemo(() => db.listChats(meId), [meId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const ordered = useMemo(() => {
    const saved = chats.filter((c) => c.type === "direct" && !c.other);
    const all = [...saved, ...chats.filter((c) => !saved.includes(c))];
    /* В каналах публиковать могут только владелец/админ — остальным такой чат
       в списке пересылки не показываем (иначе сервер отклонит сообщение). */
    return all.filter((c) => {
      if (c.type !== "channel") return true;
      const m = db.getChatMeta(c.id, meId);
      return m?.myRole === "owner" || m?.myRole === "admin";
    });
  }, [chats, meId]);
  return (
    <ModalShell onClose={onClose} width={360}>
      <div className="font-display font-bold text-[16px] text-[var(--tx)] mb-3 flex items-center gap-2">
        <IconForward size={18} /> {__t("Переслать в…")}</div>
      <button type="button" role="checkbox" aria-checked={hideAuthor} onClick={() => setHideAuthor((v) => !v)}
        className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 mb-2 glass-soft hover:border-[var(--g-border-hi)] control-motion text-left cursor-pointer">
        <span className={`w-[20px] h-[20px] rounded-md flex items-center justify-center shrink-0 ${hideAuthor ? "text-[var(--acc-ink)]" : "glass-flat text-transparent"}`}
          style={hideAuthor ? { background: "var(--acc)" } : undefined}><IconCheck size={13} /></span>
        <span className="min-w-0">
          <span className="block text-[13px] font-bold text-[var(--tx)]">{__t("Скрыть автора")}</span>
          <span className="block text-[11.5px] text-[var(--tx-faint)]">{__t("Не указывать, кто написал исходное сообщение")}</span>
        </span>
      </button>
      <div className="space-y-1">
        {ordered.map((c) => {
          const savedRow = c.type === "direct" && !c.other;
          const name = savedRow ? __t("Избранное") : c.type === "direct" ? (c.other ? db.displayName(c.other) : __t("Диалог")) : c.title;
          return (
            <button key={c.id} onClick={() => onPick(c.id, hideAuthor)}
              className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 hover:bg-[var(--g-hover)] control-motion text-left cursor-pointer">
              <ChatMiniAvatar saved={savedRow} type={c.type} name={name} avatar={c.type === "direct" ? c.other?.avatar : c.avatar} />
              <span className="font-bold text-[14px] text-[var(--tx)] truncate flex-1 min-w-0">{name}</span>
              {savedRow && <span className="text-[11px] font-bold text-[var(--acc)]">{__t("сохранить")}</span>}
            </button>
          );
        })}
      </div>
    </ModalShell>
  );
}
export function ChatMiniAvatar({ saved, name, avatar }: { saved: boolean; type: string; name: string; avatar: string | null | undefined }) {
  if (saved) {
    return (
      <span className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--acc-ink)] shrink-0" style={{ background: "var(--acc)" }}>
        <IconImage size={18} />
      </span>
    );
  }
  return <Avatar name={name} avatar={avatar ?? null} size={40} />;
}

/* ---------- подтверждение с текстом ---------- */
export function DangerConfirm({ open, title, text, confirmLabel, onCancel, onConfirm }: {
  open: boolean; title: string; text: string; confirmLabel: string; onCancel: () => void; onConfirm: () => void;
}) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.34, ease: "easeOut" }}
          className="fixed inset-0 z-[80] flex items-center justify-center p-4"
          style={MODAL_BACKDROP} onClick={onCancel}>
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: 0.36, ease: "easeOut" }} onClick={(e) => e.stopPropagation()}
            className="glass-panel rounded-[var(--radius-panel)] p-6 w-full max-w-[360px]">
            <div className="font-display font-bold text-[17px] text-[var(--tx)]">{title}</div>
            <p className="text-[14px] text-[var(--tx-dim)] mt-2 leading-relaxed">{text}</p>
            <div className="flex gap-2 mt-5">
              <GlassButton variant="soft" className="flex-1" onClick={onCancel}>{__t("Отмена")}</GlassButton>
              <GlassButton variant="danger" className="flex-1" onClick={onConfirm}>{confirmLabel}</GlassButton>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* переиспользуемые иконки для меню сообщений */
export { IconReply, IconPin, IconTrash, IconClose, Spinner, MenuRow, GlassButton };
