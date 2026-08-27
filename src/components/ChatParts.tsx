import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as db from "../lib/db";
import * as router from "../lib/router";
import { useApp } from "../state/store";
import { formatBytes, formatDayLabel, formatDuration, formatTime, gradientFor } from "../lib/utils";
import {
  GlassButton, IconAlert, IconCheck, IconChecks, IconClock, IconClose, IconDownload, IconFileText, IconForward, IconImage, IconMic,
  IconMicOff, IconPin, IconReply, IconTrash, IconVideo, IconVolume, MenuRow, Spinner,
} from "./ui";

const REACTION_EMOJIS = ["❤️", "👍", "🔥", "😂", "😮", "😢"];
export { REACTION_EMOJIS };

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

export function renderLinked(text: string): ReactNode {
  const parts = text.split(URL_RE);
  return parts.map((part, i) => {
    if (/^(https?:\/\/|www\.)/i.test(part)) {
      const href = /^https?:\/\//i.test(part) ? part : "https://" + part;
      const internal = internalPath(href);
      if (internal) {
        /* своя ссылка — переходим внутри приложения, не открывая новую вкладку */
        return (
          <a key={i} href={internal}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.navigate(internal); }}
            className="text-[var(--acc)] font-semibold underline decoration-[var(--acc)] decoration-1 underline-offset-2 break-all hover:opacity-80 transition-opacity cursor-pointer">
            {part}
          </a>
        );
      }
      return (
        <a key={i} href={href} target="_blank" rel="noopener noreferrer"
          className="text-[var(--acc)] underline decoration-[var(--acc)] decoration-1 underline-offset-2 break-all hover:opacity-80 transition-opacity">
          {part}
        </a>
      );
    }
    return part;
  });
}

/* ---------- оболочка модалок ---------- */
export function ModalShell({ children, onClose, width = 380 }: { children: ReactNode; onClose: () => void; width?: number }) {
  return (
    /* pointerEvents:"none" при выходе гарантирует, что даже если exit-анимация
       «подвиснет», подложка сразу перестанет перехватывать клики по интерфейсу. */
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, pointerEvents: "none" }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(3,9,17,0.6)", backdropFilter: "blur(10px)" }} onClick={onClose}>
      <motion.div initial={{ scale: 0.92, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.94, y: 14, opacity: 0, pointerEvents: "none" }}
        transition={{ type: "spring", stiffness: 360, damping: 30 }} onClick={(e) => e.stopPropagation()}
        className="glass-deep rounded-[26px] w-full p-5 max-h-[86vh] overflow-y-auto scroll-slim" style={{ maxWidth: width }}>
        {children}
      </motion.div>
    </motion.div>
  );
}

/* ---------- голосовой плеер (с перемоткой по «штрихкоду») ---------- */
export function VoicePlayer({ src, dur }: { src: string; dur: number }) {
  const ref = useRef<HTMLAudioElement>(null);
  const waveRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef(false);
  /* blob-URL создаётся синхронно — к первому нажатию источник уже готов */
  const url = useMemo(() => (src.startsWith("data:") ? blobUrl(src) : src), [src]);
  useEffect(() => () => { if (url.startsWith("blob:")) URL.revokeObjectURL(url); }, [url]);
  const [playing, setPlaying] = useState(false);
  const [prog, setProg] = useState(0);
  const toggle = () => {
    const a = ref.current;
    if (!a) return;
    if (playing) { a.pause(); setPlaying(false); return; }
    const go = () => a.play().then(() => setPlaying(true)).catch(() => {
      /* однократный повтор после догрузки — гарантирует старт с первого нажатия */
      a.load();
      a.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    });
    if (a.readyState >= 2) void go();
    else { a.load(); void go(); }
  };
  /* перемотка: позиция указателя по горизонтали → доля длительности */
  const seekTo = (clientX: number) => {
    const a = ref.current; const el = waveRef.current;
    if (!a || !el) return;
    const rect = el.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    if (a.duration) a.currentTime = frac * a.duration;
    setProg(frac);
  };
  const bars = 26;
  return (
    <div className="flex items-center gap-2.5 py-1 min-w-[210px]">
      <audio ref={ref} src={url} preload="auto"
        onTimeUpdate={(e) => { if (!dragRef.current) setProg(e.currentTarget.duration ? e.currentTarget.currentTime / e.currentTarget.duration : 0); }}
        onEnded={() => { setPlaying(false); setProg(0); }} />
      <button onClick={toggle} aria-label={playing ? "Пауза" : "Слушать"}
        className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--acc-ink)] shrink-0 cursor-pointer transition-transform hover:scale-105"
        style={{ background: "var(--acc-grad)", boxShadow: "0 3px 12px rgba(0,0,0,0.35)" }}>
        {playing ? <span className="flex gap-[3px]"><span className="w-[3px] h-3.5 bg-current rounded-sm" /><span className="w-[3px] h-3.5 bg-current rounded-sm" /></span> : <IconMic size={16} sw={2.2} />}
      </button>
      <div
        ref={waveRef}
        title="Перемотать"
        className="flex items-center gap-[2.5px] h-8 flex-1 cursor-pointer touch-none select-none"
        onPointerDown={(e) => {
          dragRef.current = true;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          seekTo(e.clientX);
        }}
        onPointerMove={(e) => { if (dragRef.current) seekTo(e.clientX); }}
        onPointerUp={() => { dragRef.current = false; }}
        onPointerCancel={() => { dragRef.current = false; }}
      >
        {Array.from({ length: bars }).map((_, i) => {
          const h = 6 + ((i * 7919) % 18);
          const on = i / bars <= prog;
          return <span key={i} className="w-[3px] rounded-full transition-colors" style={{ height: h, background: on ? "var(--acc)" : "color-mix(in srgb, var(--tx-faint) 45%, transparent)" }} />;
        })}
      </div>
      <span className="text-[11px] font-bold text-[var(--tx-faint)] w-8 text-right">{formatDuration(Math.round(dur))}</span>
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

/* ---------- видеокружок (с перемоткой по кольцу) ---------- */
export function VideoCircle({ src, dur, poster }: { src: string; dur: number; poster: string | null }) {
  const ref = useRef<HTMLVideoElement>(null);
  const ringRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef(false);
  /* blob-URL создаётся синхронно — к первому нажатию источник уже готов */
  const url = useMemo(() => (src.startsWith("data:") ? blobUrl(src) : src), [src]);
  useEffect(() => () => { if (url.startsWith("blob:")) URL.revokeObjectURL(url); }, [url]);
  const [playing, setPlaying] = useState(false);
  const [prog, setProg] = useState(0);
  const [failed, setFailed] = useState(false);
  const toggle = () => {
    const v = ref.current;
    if (!v || failed) return;
    if (playing) { v.pause(); setPlaying(false); return; }
    const go = () => v.play().then(() => setPlaying(true)).catch(() => {
      /* однократный повтор после догрузки — гарантирует старт с первого нажатия */
      v.load();
      v.play().then(() => setPlaying(true)).catch(() => setFailed(true));
    });
    if (v.readyState >= 2) void go();
    else { v.load(); void go(); }
  };
  /* перемотка: угол указателя вокруг центра кружка → доля длительности (0 = сверху) */
  const seekTo = (clientX: number, clientY: number) => {
    const v = ref.current; const el = ringRef.current;
    if (!v || !el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let ang = Math.atan2(clientY - cy, clientX - cx) + Math.PI / 2;
    if (ang < 0) ang += 2 * Math.PI;
    const frac = Math.min(0.999, ang / (2 * Math.PI));
    if (v.duration) v.currentTime = frac * v.duration;
    setProg(frac);
  };
  const R = 52;
  const C = 2 * Math.PI * R;
  return (
    <div className="relative w-[128px] h-[128px] my-0.5">
      <button onClick={toggle} className="relative w-full h-full rounded-full overflow-hidden cursor-pointer block border-2 border-[color-mix(in_srgb,var(--acc)_45%,transparent)] shadow-[0_6px_24px_rgba(0,0,0,0.4)]" aria-label="Видеосообщение">
        {poster && <img src={poster} alt="" className={`absolute inset-0 w-full h-full object-cover ${playing ? "opacity-0" : "opacity-100"} transition-opacity`} />}
        <video ref={ref} src={url} playsInline preload="auto"
          className="w-full h-full object-cover"
          onTimeUpdate={(e) => { if (!dragRef.current) setProg(e.currentTarget.duration ? e.currentTarget.currentTime / e.currentTarget.duration : 0); }}
          onEnded={() => { setPlaying(false); setProg(0); }}
          onError={() => setFailed(true)} />
        {!playing && !failed && (
          <span className="absolute inset-0 flex items-center justify-center" style={{ background: "rgba(2,6,12,0.32)" }}>
            <span className="w-10 h-10 rounded-full flex items-center justify-center text-white" style={{ background: "rgba(2,6,12,0.5)", backdropFilter: "blur(6px)", border: "1px solid rgba(255,255,255,0.35)" }}>
              <span className="ml-0.5 w-0 h-0" style={{ borderLeft: "12px solid white", borderTop: "7px solid transparent", borderBottom: "7px solid transparent" }} />
            </span>
          </span>
        )}
      </button>
      {/* кольцо прогресса + зона перемотки по ободку.
          ВАЖНО: pointer-events-none на корне — иначе SVG перехватывает клики по кнопке play;
          события ловит только невидимый толстый ободок (pointerEvents="stroke"). */}
      <svg ref={ringRef} className="absolute -inset-1.5 touch-none pointer-events-none" width="140" height="140" viewBox="-6 -6 140 140">
        <circle cx="64" cy="64" r={R} fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="3" />
        <circle cx="64" cy="64" r={R} fill="none" stroke="var(--acc)" strokeWidth="3" strokeLinecap="round"
          strokeDasharray={C} strokeDashoffset={C * (1 - prog)} transform="rotate(-90 64 64)" />
        {/* невидимый толстый ободок — ловит pointer-события только по кольцу */}
        <circle cx="64" cy="64" r={R} fill="none" stroke="transparent" strokeWidth="18" pointerEvents="stroke"
          style={{ cursor: "pointer" }}
          onPointerDown={(e) => {
            dragRef.current = true;
            (e.currentTarget as SVGCircleElement).setPointerCapture(e.pointerId);
            seekTo(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => { if (dragRef.current) seekTo(e.clientX, e.clientY); }}
          onPointerUp={() => { dragRef.current = false; }}
          onPointerCancel={() => { dragRef.current = false; }}
        />
      </svg>
      <span className="absolute bottom-1.5 right-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold text-white" style={{ background: "rgba(2,6,12,0.6)", backdropFilter: "blur(4px)" }}>
        {formatDuration(Math.round(dur))}
      </span>
      <a href={url} download="videomessage.mp4" onClick={(e) => e.stopPropagation()}
        className="absolute -top-1 -right-1 w-8 h-8 rounded-full flex items-center justify-center text-[var(--acc-ink)] cursor-pointer transition-transform hover:scale-110"
        style={{ background: "var(--acc-grad)", boxShadow: "0 3px 10px rgba(0,0,0,0.4)" }} aria-label="Скачать" title="Скачать видео">
        <IconDownload size={15} sw={2.2} />
      </a>
      {failed && (
        <span className="absolute inset-0 rounded-full flex items-center justify-center text-[11px] font-bold text-white text-center px-4" style={{ background: "rgba(2,6,12,0.7)" }}>
          Не воспроизводится здесь — скачайте
        </span>
      )}
    </div>
  );
}

/* ---------- опрос ---------- */
export function PollBubble({ m, meId, votes, onVote }: { m: db.MessageRow; meId: string; votes: db.VoteRow[]; onVote: (optionId: string) => void }) {
  const ex = db.parseExtra(m);
  const poll = ex.poll;
  if (!poll) return null;
  const total = votes.length;
  const myVote = votes.find((v) => v.user_id === meId)?.option_id ?? null;
  return (
    <div className="min-w-[220px] max-w-[280px]">
      <div className="font-bold text-[14.5px] text-[var(--tx)] mb-2">{poll.question}</div>
      <div className="space-y-1.5">
        {poll.options.map((o) => {
          const n = votes.filter((v) => v.option_id === o.id).length;
          const pct = total ? Math.round((n / total) * 100) : 0;
          const mineV = myVote === o.id;
          return (
            <button key={o.id} onClick={() => onVote(o.id)}
              className={`relative w-full rounded-xl overflow-hidden text-left px-3 py-2 transition-all cursor-pointer border ${mineV ? "!border-[color-mix(in_srgb,var(--acc)_60%,transparent)]" : "border-[var(--g-border)] hover:border-[var(--g-border-hi)]"}`}>
              <span className="absolute inset-y-0 left-0 transition-all duration-500" style={{ width: `${pct}%`, background: "color-mix(in srgb, var(--acc) 22%, transparent)" }} />
              <span className="relative flex items-center justify-between gap-2">
                <span className="text-[13.5px] font-semibold text-[var(--tx)] truncate">{o.text}</span>
                <span className="text-[12px] font-bold text-[var(--tx-dim)] shrink-0">{mineV ? "✓ " : ""}{pct}%</span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="text-[11.5px] text-[var(--tx-faint)] mt-2 font-medium">{total} {total === 1 ? "голос" : total < 5 ? "голоса" : "голосов"}</div>
    </div>
  );
}

/* ---------- пузырь сообщения ---------- */
export interface BubbleProps {
  m: db.MessageRow; mine: boolean; showSender: boolean; senderName: string; read: boolean;
  reactions: db.ReactionRow[]; meId: string; highlighted: boolean;
  replyToMsg: db.MessageRow | null; replyToSender: string | null;
  votes: db.VoteRow[]; onVote: (optionId: string) => void; pinned: boolean;
  sendState: db.SendState | null; onRetry: () => void;
  pickerOpen: boolean; onTogglePicker: () => void; onReact: (emoji: string) => void;
  onImage: () => void; onReplyClick?: () => void; onContextMenu: (e: React.MouseEvent) => void;
  onDelete: () => void; onSenderClick?: (userId: string) => void;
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
  return Number(db.parseExtra(m).size) || (m.file_data ? Math.round(((m.file_data.length - m.file_data.indexOf(",") - 1) * 3) / 4) : 0);
}
function InlineVideo({ m, src }: { m: db.MessageRow; src: string }) {
  const [failed, setFailed] = useState(false);
  const size = fileAttSize(m);
  if (failed) {
    return (
      <div className="flex items-center gap-3 py-1 pr-2">
        <span className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--acc-ink)] shrink-0" style={{ background: "var(--acc-grad)" }}>
          <IconVideo size={19} sw={2.1} />
        </span>
        <span className="min-w-0">
          <span className="block font-bold text-[14px] text-[var(--tx)] truncate max-w-[200px]">{m.file_name ?? "Видео"}</span>
          <span className="block text-[12px] text-[var(--tx-dim)]">браузер не может воспроизвести этот формат — скачайте файл (меню → «Скачать»)</span>
        </span>
      </div>
    );
  }
  return (
    <div className="mb-1">
      <video controls preload="metadata" playsInline src={src} onError={() => setFailed(true)} onClick={(e) => e.stopPropagation()}
        className="rounded-xl max-h-[300px] border border-[rgba(255,255,255,0.14)] bg-black/40" style={{ width: "min(100%, 340px)" }} />
      <div className="text-[11.5px] text-[var(--tx-dim)] truncate mt-1" style={{ maxWidth: 340 }}>
        {m.file_name ?? "видео"}{size ? ` · ${formatBytes(size)}` : ""}
      </div>
    </div>
  );
}
function InlineAudio({ m, src }: { m: db.MessageRow; src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div className="flex items-center gap-3 py-1 pr-2">
        <span className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--acc-ink)] shrink-0" style={{ background: "var(--acc-grad)" }}>
          <IconVolume size={19} sw={2.1} />
        </span>
        <span className="min-w-0">
          <span className="block font-bold text-[14px] text-[var(--tx)] truncate max-w-[200px]">{m.file_name ?? "Аудио"}</span>
          <span className="block text-[12px] text-[var(--tx-dim)]">браузер не может воспроизвести этот формат — скачайте файл</span>
        </span>
      </div>
    );
  }
  return (
    <div className="mb-1 py-0.5">
      <audio controls preload="metadata" src={src} onError={() => setFailed(true)} onClick={(e) => e.stopPropagation()}
        className="max-w-[240px] h-[38px]" />
      {m.file_name && <div className="text-[11.5px] text-[var(--tx-dim)] truncate mt-0.5" style={{ maxWidth: 240 }}>{m.file_name}</div>}
    </div>
  );
}

function BubbleInner(p: BubbleProps) {
  const { m, mine, showSender, senderName, read, reactions, meId, highlighted, replyToMsg, replyToSender, votes, onVote, pinned, sendState, onRetry, pickerOpen, onTogglePicker, onReact, onImage, onReplyClick, onContextMenu, onDelete, onSenderClick } = p;
  const [c1] = gradientFor(m.sender_id);
  const grouped = new Map<string, number>();
  reactions.forEach((r) => grouped.set(r.emoji, (grouped.get(r.emoji) ?? 0) + 1));
  const myReaction = reactions.find((r) => r.user_id === meId)?.emoji ?? null;
  const attUrl = db.attachmentUrl(m); // файл на сервере (file_ref) или инлайн (file_data)
  const hasAtt = !!(m.file_data || m.file_ref);
  const fileBytes = m.file_data ? Math.round(((m.file_data.length - m.file_data.indexOf(",") - 1) * 3) / 4) : 0;
  const fileSize = Number(db.parseExtra(m).size) || fileBytes;
  const longPress = useRef<number | null>(null);

  return (
    <motion.div
      initial={{ opacity: 0, y: 14, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.26, ease: "easeOut" }}
      className={`flex ${mine ? "justify-end" : "justify-start"} group`}
      onContextMenu={onContextMenu}
      onPointerDown={(e) => {
        if (e.pointerType === "mouse") return;
        longPress.current = window.setTimeout(() => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          onContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: r.left + 40, clientY: Math.min(r.top, window.innerHeight - 280) } as unknown as React.MouseEvent);
          try { navigator.vibrate?.(30); } catch { /* нет вибрации */ }
        }, 460);
      }}
      onPointerUp={() => { if (longPress.current) window.clearTimeout(longPress.current); }}
      onPointerMove={() => { if (longPress.current) { window.clearTimeout(longPress.current); longPress.current = null; } }}
    >
      <div className={`relative max-w-[82%] sm:max-w-[68%] ${mine ? "items-end" : "items-start"}`}>
        <div className={`px-3.5 py-2.5 transition-shadow ${mine ? "bubble-me rounded-2xl rounded-br-md" : "bubble-other rounded-2xl rounded-bl-md"} ${highlighted ? "!shadow-[0_0_0_2px_var(--acc),0_0_24px_color-mix(in_srgb,var(--acc)_50%,transparent)]" : ""}`}>
          {m.forwarded_from && (
            <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-[var(--acc-2)] mb-1">
              <IconForward size={12} /> Переслано от {m.forwarded_from}
            </div>
          )}
          {showSender && !m.forwarded_from && (
            onSenderClick ? (
              <button onClick={(e) => { e.stopPropagation(); onSenderClick(m.sender_id); }}
                className="block text-[12px] font-extrabold mb-0.5 hover:underline cursor-pointer" style={{ color: c1 }}>
                {senderName}
              </button>
            ) : (
              <div className="text-[12px] font-extrabold mb-0.5" style={{ color: c1 }}>{senderName}</div>
            )
          )}
          {replyToMsg && (
            <button onClick={(e) => { e.stopPropagation(); onReplyClick?.(); }}
              className="block w-full text-left rounded-lg border-l-2 pl-2.5 pr-2 py-1 mb-1.5 cursor-pointer hover:opacity-80 transition-opacity"
              style={{ borderColor: "var(--acc)", background: "color-mix(in srgb, var(--acc) 10%, transparent)" }}>
              <span className="block text-[11.5px] font-extrabold" style={{ color: c1 }}>{replyToSender}</span>
              <span className="block text-[12px] text-[var(--tx-dim)] truncate">{replyToMsg.text || "[вложение]"}</span>
            </button>
          )}
          {/* Вложения рендерятся всегда — карточка не может «исчезнуть», даже если
              файл временно недоступен (показывается заглушка). */}
          {m.kind === "image" && (
            attUrl ? (
              <img src={attUrl} alt={m.text || "Фото"} onClick={(e) => { e.stopPropagation(); onImage(); }}
                className="rounded-xl max-h-[280px] max-w-full object-cover cursor-zoom-in mb-1 border border-[rgba(255,255,255,0.14)]" />
            ) : (
              <div className="rounded-xl w-[180px] h-[120px] mb-1 border border-[rgba(255,255,255,0.14)] flex flex-col items-center justify-center gap-1.5 text-[var(--tx-faint)]"
                style={{ background: "color-mix(in srgb, var(--tx-faint) 10%, transparent)" }}>
                <IconImage size={22} />
                <span className="text-[11px] font-bold">Фото недоступно</span>
              </div>
            )
          )}
          {m.kind === "file" && (
            attUrl ? (
              isPlayableVideoFile(m) ? <InlineVideo m={m} src={attUrl} />
              : isPlayableAudioFile(m) ? <InlineAudio m={m} src={attUrl} />
              : (
              <a href={attUrl} download={m.file_name ?? "file"} onClick={(e) => e.stopPropagation()} className="flex items-center gap-3 py-1 pr-2 cursor-pointer">
                <span className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--acc-ink)] shrink-0" style={{ background: "var(--acc-grad)" }}>
                  <IconDownload size={19} sw={2.1} />
                </span>
                <span className="min-w-0">
                  <span className="block font-bold text-[14px] text-[var(--tx)] truncate max-w-[200px]">{m.file_name}</span>
                  <span className="block text-[12px] text-[var(--tx-dim)]">{formatBytes(fileSize)} · скачать</span>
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
                  <span className="block text-[12px] text-[var(--tx-dim)]">{fileSize > 0 ? formatBytes(fileSize) + " · " : ""}файл недоступен</span>
                </span>
              </div>
            )
          )}
          {m.kind === "voice" && (attUrl
            ? <VoicePlayer src={attUrl} dur={db.parseExtra(m).dur ?? 0} />
            : <div className="text-[12px] text-[var(--tx-dim)] flex items-center gap-2 py-1"><IconMic size={16} /> Голосовое недоступно</div>)}
          {m.kind === "video" && (attUrl
            ? <VideoCircle src={attUrl} dur={db.parseExtra(m).dur ?? 0} poster={db.parseExtra(m).poster ?? null} />
            : <div className="text-[12px] text-[var(--tx-dim)] flex items-center gap-2 py-1"><IconVideo size={16} /> Видеосообщение недоступно</div>)}
          {m.kind === "poll" && <PollBubble m={m} meId={meId} votes={votes} onVote={onVote} />}
          {m.text && (
            <div className="text-[14.5px] leading-relaxed text-[var(--tx)] whitespace-pre-wrap break-words">{renderLinked(m.text)}</div>
          )}
          <div className="flex items-center gap-1 justify-end mt-0.5">
            {pinned && <span className="text-[var(--acc)]"><IconPin size={11} sw={2.4} /></span>}
            {m.edited === 1 && <span className="text-[10.5px] text-[var(--tx-faint)]">изменено</span>}
            <span className="text-[10.5px] text-[var(--tx-faint)] font-medium">{formatTime(m.created_at)}</span>
            {mine && (
              sendState === "failed" ? (
                <button onClick={(e) => { e.stopPropagation(); onRetry(); }} title="Не отправлено — нажмите, чтобы повторить"
                  className="text-[#ff7a9c] cursor-pointer transition-transform hover:scale-110" aria-label="Повторить отправку">
                  <IconAlert size={14} sw={2.4} />
                </button>
              ) : sendState === "sending" ? (
                <span className="text-[var(--tx-faint)]" title="Отправляется…"><IconClock size={13} sw={2.2} /></span>
              ) : (
                <span className={read ? "text-[var(--acc)]" : "text-[var(--tx-faint)]"}>
                  {read ? <IconChecks size={14} sw={2.2} /> : <IconCheck size={14} sw={2.2} />}
                </span>
              )
            )}
          </div>
        </div>

        {/* реакции */}
        {grouped.size > 0 && (
          <div className={`flex flex-wrap gap-1 mt-1 ${mine ? "justify-end" : "justify-start"}`}>
            {[...grouped.entries()].map(([emoji, count]) => (
              <motion.button key={emoji} initial={{ scale: 0.5 }} animate={{ scale: 1 }} onClick={(e) => { e.stopPropagation(); onReact(emoji); }}
                className={`glass-soft rounded-full px-2 py-0.5 text-[12.5px] font-bold flex items-center gap-1 cursor-pointer hover:border-[var(--g-border-hi)] ${myReaction === emoji ? "!border-[color-mix(in_srgb,var(--acc)_60%,transparent)] text-[var(--acc)]" : "text-[var(--tx-dim)]"}`}>
                <span>{emoji}</span> {count}
              </motion.button>
            ))}
          </div>
        )}

        {/* кнопка удаления — для своих сообщений, всегда доступна */}
        {mine && (
          <button onClick={(e) => { e.stopPropagation(); onDelete(); }}
            aria-label="Удалить сообщение" title="Удалить"
            className={`absolute top-1 ${mine ? "-left-8" : "-right-8"} p-1.5 rounded-full transition-all cursor-pointer opacity-50 hover:opacity-100 text-[var(--tx-faint)] hover:text-[#ff8aa5]`}>
            <IconTrash size={16} />
          </button>
        )}

        {/* быстрый выбор реакции */}
        <AnimatePresence>
          {pickerOpen && (
            <motion.div initial={{ opacity: 0, scale: 0.8, y: 6 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.85, y: 4 }}
              transition={{ type: "spring", stiffness: 420, damping: 28 }}
              className={`absolute z-20 top-[-14px] ${mine ? "right-full mr-2" : "left-full ml-2"} glass-deep rounded-full px-2 py-1.5 flex gap-0.5`}
              onClick={(e) => e.stopPropagation()}>
              {REACTION_EMOJIS.map((e) => (
                <motion.button key={e} whileHover={{ scale: 1.35, y: -2 }} whileTap={{ scale: 0.9 }}
                  onClick={() => { onReact(e); onTogglePicker(); }}
                  className={`text-[19px] px-1 rounded-lg cursor-pointer ${myReaction === e ? "bg-[rgba(126,240,212,0.2)]" : ""}`}>
                  {e}
                </motion.button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
function bubbleEqual(a: BubbleProps, b: BubbleProps): boolean {
  return (
    a.m.id === b.m.id && a.m.text === b.m.text && a.m.kind === b.m.kind && a.m.edited === b.m.edited &&
    a.m.file_name === b.m.file_name && a.m.file_data === b.m.file_data && a.m.file_ref === b.m.file_ref && a.m.reply_to === b.m.reply_to &&
    a.m.forwarded_from === b.m.forwarded_from && a.m.extra === b.m.extra && a.m.created_at === b.m.created_at &&
    a.mine === b.mine && a.read === b.read && a.highlighted === b.highlighted && a.pinned === b.pinned &&
    a.sendState === b.sendState &&
    a.pickerOpen === b.pickerOpen && a.reactions.length === b.reactions.length &&
    a.reactions.every((r, i) => b.reactions[i] && r.emoji === b.reactions[i].emoji && r.user_id === b.reactions[i].user_id) &&
    a.votes.length === b.votes.length
  );
}
export const Bubble = memo(BubbleInner, bubbleEqual);

/* ---------- предпросмотр голосового ---------- */
export function VoicePreviewPanel({ src, dur, onSend, onCancel, onRerecord }: {
  src: string; dur: number; onSend: () => void; onCancel: () => void; onRerecord: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const urlRef = useRef<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [prog, setProg] = useState(0);
  useEffect(() => {
    urlRef.current = blobUrl(src);
    return () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); };
  }, [src]);
  const toggle = () => {
    const a = audioRef.current;
    if (!a) return;
    if (playing) { a.pause(); setPlaying(false); }
    else { void a.play().then(() => setPlaying(true)).catch(() => undefined); }
  };
  return (
    <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }}
      className="glass rounded-[22px] p-3 flex items-center gap-3">
      <audio ref={audioRef} src={urlRef.current ?? src}
        onTimeUpdate={(e) => setProg(e.currentTarget.duration ? e.currentTarget.currentTime / e.currentTarget.duration : 0)}
        onEnded={() => { setPlaying(false); setProg(0); }} />
      <button onClick={toggle} aria-label={playing ? "Пауза" : "Прослушать"}
        className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--acc-ink)] shrink-0 cursor-pointer transition-transform hover:scale-105"
        style={{ background: "var(--acc-grad)", boxShadow: "0 3px 14px rgba(0,0,0,0.35)" }}>
        {playing ? <span className="flex gap-[3.5px]"><span className="w-[4px] h-4 bg-current rounded-sm" /><span className="w-[4px] h-4 bg-current rounded-sm" /></span> : <IconVolume size={19} sw={2.1} />}
      </button>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-[2.5px] h-7">
          {Array.from({ length: 30 }).map((_, i) => {
            const h = 6 + ((i * 7919) % 16);
            return <span key={i} className="w-[3px] rounded-full transition-colors" style={{ height: h, background: i / 30 <= prog ? "var(--acc)" : "color-mix(in srgb, var(--tx-faint) 45%, transparent)" }} />;
          })}
        </div>
        <div className="text-[11px] font-bold text-[var(--tx-faint)] mt-0.5">{formatDuration(Math.round(dur))} · переслушайте перед отправкой</div>
      </div>
      <button onClick={onRerecord} aria-label="Перезаписать" title="Перезаписать"
        className="p-2.5 rounded-xl text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[rgba(255,255,255,0.07)] transition-colors cursor-pointer">
        <IconMic size={19} />
      </button>
      <button onClick={onCancel} aria-label="Удалить запись" title="Удалить"
        className="p-2.5 rounded-xl text-[var(--tx-dim)] hover:text-[#ff8aa5] hover:bg-[rgba(255,255,255,0.07)] transition-colors cursor-pointer">
        <IconTrash size={19} />
      </button>
      <GlassButton variant="primary" size="sm" onClick={onSend}>Отправить</GlassButton>
    </motion.div>
  );
}

/* ---------- модалка пересылки ---------- */
export function ForwardModal({ meId, onClose, onPick }: { meId: string; onClose: () => void; onPick: (chatId: string) => void }) {
  const { tick } = useApp();
  const chats = useMemo(() => db.listChats(meId), [meId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const ordered = useMemo(() => {
    const saved = chats.filter((c) => c.type === "direct" && !c.other);
    return [...saved, ...chats.filter((c) => !saved.includes(c))];
  }, [chats]);
  return (
    <ModalShell onClose={onClose} width={360}>
      <div className="font-display font-bold text-[16px] text-[var(--tx)] mb-3 flex items-center gap-2">
        <IconForward size={18} /> Переслать в…
      </div>
      <div className="space-y-1">
        {ordered.map((c) => {
          const savedRow = c.type === "direct" && !c.other;
          const name = savedRow ? "Избранное" : c.type === "direct" ? (c.other ? db.displayName(c.other) : "Диалог") : c.title;
          return (
            <button key={c.id} onClick={() => onPick(c.id)}
              className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 hover:bg-[rgba(255,255,255,0.07)] transition-colors text-left cursor-pointer">
              <ChatMiniAvatar saved={savedRow} type={c.type} name={name} avatar={c.type === "direct" ? c.other?.avatar : c.avatar} />
              <span className="font-bold text-[14px] text-[var(--tx)] truncate flex-1">{name}</span>
              {savedRow && <span className="text-[11px] font-bold text-[var(--acc)]">сохранить</span>}
            </button>
          );
        })}
      </div>
    </ModalShell>
  );
}
export function ChatMiniAvatar({ saved, type, name, avatar }: { saved: boolean; type: string; name: string; avatar: string | null | undefined }) {
  if (saved) {
    return (
      <span className="w-10 h-10 rounded-full flex items-center justify-center text-white shrink-0" style={{ background: "var(--acc-grad)" }}>
        <IconImage size={18} />
      </span>
    );
  }
  return <AvatarMini name={name} avatar={avatar ?? null} />;
}
function AvatarMini({ name, avatar }: { name: string; avatar: string | null }) {
  const [c1, c2] = gradientFor(name || "?");
  return avatar ? (
    <img src={avatar} alt="" className="w-10 h-10 rounded-full object-cover shrink-0" />
  ) : (
    <span className="w-10 h-10 rounded-full flex items-center justify-center text-white text-[13px] font-bold shrink-0" style={{ background: `linear-gradient(135deg, ${c1}, ${c2})` }}>
      {name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase()}
    </span>
  );
}

/* ---------- подтверждение с текстом ---------- */
export function DangerConfirm({ open, title, text, confirmLabel, onCancel, onConfirm }: {
  open: boolean; title: string; text: string; confirmLabel: string; onCancel: () => void; onConfirm: () => void;
}) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          className="fixed inset-0 z-[80] flex items-center justify-center p-4"
          style={{ background: "rgba(3,9,17,0.6)", backdropFilter: "blur(8px)" }} onClick={onCancel}>
          <motion.div initial={{ scale: 0.92, y: 16 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.94, y: 10 }}
            transition={{ type: "spring", stiffness: 380, damping: 30 }} onClick={(e) => e.stopPropagation()}
            className="glass-deep rounded-[24px] p-6 w-full max-w-[360px]">
            <div className="font-display font-bold text-[17px] text-[var(--tx)]">{title}</div>
            <p className="text-[14px] text-[var(--tx-dim)] mt-2 leading-relaxed">{text}</p>
            <div className="flex gap-2 mt-5">
              <GlassButton variant="soft" className="flex-1" onClick={onCancel}>Отмена</GlassButton>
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
