import type { ReactNode, SVGProps, ButtonHTMLAttributes } from "react";
import { Component, useId, useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import { gradientFor, initialsOf, playUiSound } from "../lib/utils";
import * as net from "../lib/net";
import { attachmentUrl, subscribeFileUrlReady } from "../lib/db";
import { useEnergyEnabled } from "../lib/energySaving";
import { NEW_YEAR_DECORATIONS_ENABLED } from "../lib/features";

import {
  Activity, Archive, ArrowUpDown, AtSign, Ban, BarChart3, Bell, BellOff, Bookmark, Cake, Calendar, Camera, ChartColumn,
  Check, CheckCheck, ChevronDown, ChevronLeft, ChevronUp, CircleAlert, CirclePlay, CircleUserRound, Clock, Cookie, Copy, CornerDownLeft, Database, Download,
  Droplets, Ellipsis, ExternalLink, EllipsisVertical, Eye, FileText, Filter, Folder, Forward, Gauge, GripVertical, Heart, History, Image as ImageIcon,
  Info, Keyboard, Laptop, Link2, ListMusic, Lock, LockOpen, LogOut, Mail, MapPin, Megaphone, MessageCircle, MessagesSquare, Mic, MicOff, Minus,
  Moon, Monitor, MonitorUp, Music, Palette, Paperclip, Pause, Pencil, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, PictureInPicture2, Pin, Play, Plus, RefreshCw, Repeat, Reply, Search,
  SendHorizontal, Settings, Share2, Shield, ShieldCheck, Shuffle, SkipBack, SkipForward, Smile, Smartphone, Square, Sticker, Sun, Trash2, TrendingUp,
  TriangleAlert, Type, UserPlus, Users, Video, VideoOff, Volume2, VolumeX, X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

/** Статичная тёмная подложка полноэкранных оверлеев (без живого backdrop-filter — дешевле на телефонах). */
export const MODAL_BACKDROP: { background: string } = { background: "rgba(2,6,12,0.82)" };

/* Портал в .app-root (а не body): оверлеи выходят из ограничений position:fixed
   внутри стеклянных панелей с backdrop-filter и при этом наследуют CSS-переменные темы. */
export function ModalPortal({ children }: { children: ReactNode }) {
  const target = (typeof document !== "undefined" && document.querySelector(".app-root")) || document.body;
  return createPortal(children, target);
}

/* Единый стек Escape-слоёв: Escape/системная кнопка «назад» закрывают только верхний оверлей. */
type EscapeLayer = { token: symbol; onClose: () => void };
const escapeStack: EscapeLayer[] = [];
export function registerEscapeLayer(onClose: () => void): () => void {
  const token = Symbol("escape-layer");
  escapeStack.push({ token, onClose });
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    const top = escapeStack[escapeStack.length - 1];
    if (!top || top.token !== token) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    onClose();
  };
  window.addEventListener("keydown", onKey, true);
  return () => {
    window.removeEventListener("keydown", onKey, true);
    const i = escapeStack.findIndex((l) => l.token === token);
    if (i >= 0) escapeStack.splice(i, 1);
  };
}
/** Закрывает верхний зарегистрированный слой (модалка/меню). true — слой был и закрыт. */
export function closeTopEscapeLayer(): boolean {
  const top = escapeStack[escapeStack.length - 1];
  if (!top) return false;
  top.onClose();
  return true;
}
export function hasEscapeLayer(): boolean { return escapeStack.length > 0; }
export function useEscapeClose(active: boolean, onClose: () => void) {
  useEffect(() => {
    if (!active) return;
    return registerEscapeLayer(onClose);
  }, [active, onClose]);
}

/* ================= ИКОНКИ ================= */
interface IconProps extends SVGProps<SVGSVGElement> { size?: number; sw?: number }
function makeIcon(Comp: LucideIcon) {
  return function Icon({ size = 22, sw = 1.8, ...rest }: IconProps) {
    return <Comp size={size} strokeWidth={sw} {...(rest as Record<string, unknown>)} />;
  };
}

export const IconChats = makeIcon(MessagesSquare);
export const IconProfile = makeIcon(CircleUserRound);
export const IconSend = makeIcon(SendHorizontal);
export const IconAttach = makeIcon(Paperclip);
export const IconImage = makeIcon(ImageIcon);
export const IconVideo = makeIcon(Video);
export const IconVideoOff = makeIcon(VideoOff);
export const IconPhone = makeIcon(Phone);
export const IconPhoneIncoming = makeIcon(PhoneIncoming);
export const IconPhoneOutgoing = makeIcon(PhoneOutgoing);
export const IconPhoneMissed = makeIcon(PhoneMissed);
export const IconArrowUpDown = makeIcon(ArrowUpDown);
export const IconBack = makeIcon(ChevronLeft);
export const IconSearch = makeIcon(Search);
export const IconPlus = makeIcon(Plus);
export const IconMinus = makeIcon(Minus);
export const IconMapPin = makeIcon(MapPin);
export const IconUsers = makeIcon(Users);
export const IconCheck = makeIcon(Check);
export const IconChecks = makeIcon(CheckCheck);
export const IconLogout = makeIcon(LogOut);
export const IconCamera = makeIcon(Camera);
export const IconEdit = makeIcon(Pencil);
export const IconClose = makeIcon(X);
export const IconDownload = makeIcon(Download);
export const IconPlay = makeIcon(Play);
export const IconPause = makeIcon(Pause);
export const IconMoon = makeIcon(Moon);
export const IconSun = makeIcon(Sun);
export const IconGlass = makeIcon(Droplets);
export const IconBell = makeIcon(Bell);
export const IconBellOff = makeIcon(BellOff);
export const IconVolume = makeIcon(Volume2);
export const IconMic = makeIcon(Mic);
export const IconMicOff = makeIcon(MicOff);
export const IconSmile = makeIcon(Smile);
export const IconMegaphone = makeIcon(Megaphone);
export const IconBookmark = makeIcon(Bookmark);
export const IconPoll = makeIcon(ChartColumn);
export const IconClock = makeIcon(Clock);
export const IconAlert = makeIcon(CircleAlert);
export const IconArchive = makeIcon(Archive);
export const IconPin = makeIcon(Pin);
export const IconTrash = makeIcon(Trash2);
export const IconReply = makeIcon(Reply);
export const IconForward = makeIcon(Forward);
export const IconShare = makeIcon(Share2);
export const IconCopy = makeIcon(Copy);
export const IconDots = makeIcon(Ellipsis);
export const IconFileText = makeIcon(FileText);
export const IconGear = makeIcon(Settings);
export const IconInfo = makeIcon(Info);
export const IconStop = makeIcon(Square);
export const IconShield = makeIcon(Shield);
export const IconShieldCheck = makeIcon(ShieldCheck);
export const IconActivity = makeIcon(Activity);
export const IconTrendingUp = makeIcon(TrendingUp);
export const IconRefreshCw = makeIcon(RefreshCw);
export const IconMessageCircle = makeIcon(MessageCircle);
export const IconFilter = makeIcon(Filter);
export const IconEye = makeIcon(Eye);
export const IconLock = makeIcon(Lock);
export const IconLockOpen = makeIcon(LockOpen);
export const IconBan = makeIcon(Ban);
export const IconUserPlus = makeIcon(UserPlus);
export const IconMoreVertical = makeIcon(EllipsisVertical);
export const IconMail = makeIcon(Mail);
export const IconSettings = makeIcon(Settings);
export const IconHistory = makeIcon(History);
export const IconWarning = makeIcon(TriangleAlert);
export const IconAtSign = makeIcon(AtSign);
export const IconSticker = makeIcon(Sticker);
export const IconFolder = makeIcon(Folder);
export const IconLink = makeIcon(Link2);
/* Доп. иконки для строк настроек и сервисов */
export const IconPalette = makeIcon(Palette);
export const IconType = makeIcon(Type);
export const IconKeyboard = makeIcon(Keyboard);
export const IconSmartphone = makeIcon(Smartphone);
export const IconGauge = makeIcon(Gauge);
export const IconCalendar = makeIcon(Calendar);
export const IconCookie = makeIcon(Cookie);
export const IconMusic = makeIcon(Music);
export const IconDatabase = makeIcon(Database);
export const IconChart = makeIcon(BarChart3);
export const IconEnter = makeIcon(CornerDownLeft);
export const IconChevronUp = makeIcon(ChevronUp);
export const IconChevronDown = makeIcon(ChevronDown);
export const IconGripVertical = makeIcon(GripVertical);
export const IconRepeat = makeIcon(Repeat);
export const IconShuffle = makeIcon(Shuffle);
export const IconSkipBack = makeIcon(SkipBack);
export const IconSkipForward = makeIcon(SkipForward);
export const IconVolumeOff = makeIcon(VolumeX);
export const IconPictureInPicture = makeIcon(PictureInPicture2);
export const IconCirclePlay = makeIcon(CirclePlay);
export const IconHeart = makeIcon(Heart);
export const IconMonitorUp = makeIcon(MonitorUp);
export const IconListMusic = makeIcon(ListMusic);
export const IconExternalLink = makeIcon(ExternalLink);
export const IconCake = makeIcon(Cake);
export const IconMonitor = makeIcon(Monitor);
export const IconLaptop = makeIcon(Laptop);

export function LogoMark({ size = 40, className = "", festive: festiveProp }: { size?: number; className?: string; festive?: boolean }) {
  /* Новогодняя шапка на логотипе управляется тем же флагом, что и декор:
     VITE_NEW_YEAR=0 убирает шапку, гирлянду и снежинки, оставляя анимированный фон. */
  const festive = festiveProp !== false && NEW_YEAR_DECORATIONS_ENABLED;
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const tileId = `max-tile-${uid}`;
  const markId = `max-mark-${uid}`;
  return (
    <svg width={size} height={size * 1.3} viewBox="0 -25 64 90" className={className} aria-hidden>
      <defs>
        <linearGradient id={tileId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.22" />
          <stop offset="0.55" stopColor="#ffffff" stopOpacity="0.03" />
          <stop offset="1" stopColor="#000000" stopOpacity="0.18" />
        </linearGradient>
        <linearGradient id={markId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--acc)" />
          <stop offset="1" stopColor="var(--acc-2)" />
        </linearGradient>

        {/* Hat gradients */}
        <linearGradient id="hat-string" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d9bf7a" /><stop offset="1" stopColor="#b8965a" />
        </linearGradient>
        <linearGradient id="hat-main" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#d42a2a" /><stop offset="0.3" stopColor="#c82020" /><stop offset="0.7" stopColor="#b01818" /><stop offset="1" stopColor="#8a1010" />
        </linearGradient>
        <linearGradient id="hat-side" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#e83a3a" /><stop offset="0.5" stopColor="#c82020" /><stop offset="1" stopColor="#901414" />
        </linearGradient>
        <linearGradient id="hat-highlight" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="rgba(255,255,255,0.45)" /><stop offset="0.3" stopColor="rgba(255,255,255,0.2)" /><stop offset="1" stopColor="rgba(255,255,255,0)" />
        </linearGradient>
        <linearGradient id="hat-shadow" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="rgba(0,0,0,0)" /><stop offset="0.6" stopColor="rgba(0,0,0,0.15)" /><stop offset="1" stopColor="rgba(0,0,0,0.35)" />
        </linearGradient>

        {/* Fur trim gradients */}
        <radialGradient id="fur-base" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#fffdf5" /><stop offset="0.5" stopColor="#f5f0e8" /><stop offset="1" stopColor="#e8e0d0" />
        </radialGradient>
        <radialGradient id="fur-highlight" cx="30%" cy="30%" r="70%">
          <stop offset="0" stopColor="rgba(255,255,255,0.6)" /><stop offset="1" stopColor="rgba(255,255,255,0)" />
        </radialGradient>

        {/* Fur texture pattern */}
        <pattern id="fur-pattern" x="0" y="0" width="8" height="8" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1.2" fill="#fffdf5" fillOpacity="0.6" />
          <circle cx="6" cy="6" r="1" fill="#fffdf5" fillOpacity="0.4" />
          <circle cx="4" cy="7" r="0.8" fill="#f5f0e8" fillOpacity="0.5" />
          <circle cx="7" cy="3" r="0.7" fill="#fffdf5" fillOpacity="0.3" />
        </pattern>
      </defs>

      {/* Фирменная плитка: тёмное/светлое стекло по теме, без тяжёлых SVG-фильтров */}
      <rect x="2" y="2" width="60" height="60" rx="17" fill="var(--bg-1)" />
      <rect x="2" y="2" width="60" height="60" rx="17" fill={`url(#${tileId})`} />
      <rect x="2.75" y="2.75" width="58.5" height="58.5" rx="16.25" fill="none" stroke="var(--g-border-hi)" strokeWidth="1.4" />
      <path d="M17 12.5H47" stroke="var(--tx)" strokeOpacity="0.14" strokeWidth="1" strokeLinecap="round" />

      {/* Знак M в палитре логотипа; без дублирующего glow-слоя и drop-shadow */}
      <path d="M15 44V24l9 10 8-12 8 12 9-10v20" fill="none" stroke={`url(#${markId})`} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />

      {festive && (
        <g transform="translate(0, 0)">
          {/* Hat bob animation group */}
          <g className="hat-bob" style={{
            transformOrigin: 'center 2px',
            animation: 'hat-bob 3s ease-in-out infinite'
          }}>
            {/* String */}
            <path
              d="M32 -6 L32 2"
              stroke="url(#hat-string)"
              strokeWidth="1.2"
              strokeLinecap="round"
              filter="drop-shadow(0 1px 2px rgba(0,0,0,0.3))"
            />

            {/* Hat main body - stretched over logo square top */}
            <path
              d="M8 2 
                 Q8 -8 16 -14 
                 Q24 -18 32 -14 
                 Q40 -14 48 -8 
                 Q48 2 48 2 
                 L32 10 
                 Z"
              fill="url(#hat-main)"
              filter="drop-shadow(0 3px 6px rgba(0,0,0,0.4))"
            />

            {/* Hat side highlight */}
            <path
              d="M16 -14 
                 Q20 -16 24 -15 
                 Q28 -14 32 -12 
                 Q36 -14 40 -15 
                 Q44 -16 48 -10 
                 Q44 -6 36 -4 
                 Q32 -2 24 -4 
                 Q16 -6 16 -14"
              fill="url(#hat-side)"
              opacity="0.5"
            />

            {/* Hat top highlight */}
            <path
              d="M18 -12 
                 Q22 -14 26 -13 
                 Q30 -12 34 -13 
                 Q38 -14 42 -12 
                 Q38 -8 30 -6 
                 Q24 -4 18 -8 
                 Q16 -10 18 -12"
              fill="url(#hat-highlight)"
            />

            {/* Hat shadow */}
            <path
              d="M32 -14 
                 Q40 -12 46 -8 
                 Q46 2 42 10 
                 Q32 10 22 10 
                 Q18 2 18 -8 
                 Q24 -12 32 -14"
              fill="url(#hat-shadow)"
            />

            {/* Fur trim - base layer over top of square */}
            <path
              d="M6 6 
                 Q6 2 12 0 
                 Q20 -4 32 0 
                 Q44 -4 52 0 
                 Q58 2 58 6 
                 Q58 14 50 14 
                 Q32 14 14 14 
                 Q6 14 6 6"
              fill="url(#fur-base)"
              filter="drop-shadow(0 2px 4px rgba(0,0,0,0.2))"
            />

            {/* Fur trim texture */}
            <g fill="url(#fur-pattern)" opacity="0.8">
              <path d="M8 4 Q12 0 20 0 Q28 -2 32 0 Q40 -2 48 0 Q52 4 56 4 Q56 8 50 8 Q42 8 34 8 Q26 8 18 8 Q10 8 8 4 Z" />
            </g>

            {/* Fur trim highlight edge */}
            <path
              d="M8 4 Q14 0 22 0 Q30 -2 32 0 Q38 -2 46 0 Q52 4 56 4 Q56 10 50 10 Q42 10 34 10 Q26 10 18 10 Q12 10 8 4"
              fill="none"
              stroke="url(#fur-highlight)"
              strokeWidth="1.2"
              strokeLinecap="round"
              opacity="0.6"
            />
          </g>
        </g>
      )}

      <style>{`
        @keyframes hat-bob {
          0%, 100% { transform: rotate(-1deg) translateY(0); }
          25% { transform: rotate(0.5deg) translateY(-1px); }
          50% { transform: rotate(1deg) translateY(0); }
          75% { transform: rotate(0.5deg) translateY(-1px); }
        }
      `}</style>
    </svg>
  );
}

/* ================= ПРИМИТИВЫ ================= */
/** Подложка активного элемента, плавно перетекающая между позициями (shared layout morph). */
export function MorphPill({ layoutId, className = "" }: { layoutId: string; className?: string }) {
  return (
    <motion.span
      layoutId={layoutId}
      aria-hidden="true"
      className={`pointer-events-none absolute ${className}`}
      transition={{ type: "spring", stiffness: 420, damping: 34, mass: 0.7 }}
    />
  );
}
interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "soft" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
}
export function GlassButton({ variant = "soft", size = "md", className = "", children, ...rest }: BtnProps) {
  const v = {
    primary: "liquid-btn--primary liquid-btn text-[var(--acc-ink)] font-bold bg-[var(--acc)] border border-transparent hover:opacity-95",
    soft: "liquid-btn liquid-btn--soft glass-soft text-[var(--tx)] font-semibold hover:border-[var(--g-border-hi)]",
    ghost: "liquid-btn liquid-btn--ghost text-[var(--tx-dim)] font-semibold hover:text-[var(--tx)] border border-transparent",
    danger: "liquid-btn--danger liquid-btn text-[var(--danger-ink)] font-semibold border border-transparent bg-[var(--danger-solid)] hover:opacity-95",
  }[variant];
  const s = { sm: "px-3 py-1.5 text-[13px] rounded-[var(--radius-control)]", md: "px-4 py-2.5 text-[14.5px] rounded-[var(--radius-control)]", lg: "px-5 py-3 text-[15.5px] rounded-[var(--radius-control)]" }[size];
  return (
    <button
      className={`liquid-btn inline-flex items-center justify-center gap-2 control-motion disabled:opacity-50 disabled:pointer-events-none cursor-pointer ${v} ${s} ${className}`}
      {...rest}>
      {children}
    </button>
  );
}

export function Toggle({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} aria-disabled={disabled} disabled={disabled}
      onClick={() => { if (!disabled) { playUiSound("toggle"); onChange(!checked); } }}
      className={`liquid-toggle control-motion relative w-[52px] h-[30px] rounded-full shrink-0 ${disabled ? "opacity-60 cursor-not-allowed" : "cursor-pointer"} ${checked ? "is-on" : ""}`}>
      <span className="liquid-toggle-knob toggle-knob" />
    </button>
  );
}

/* Контраст инициалов на цвете аватарки: светлым тонам — тёмный текст */
function avatarInk(hex: string): string {
  const h = hex.replace("#", "");
  const lum = (i: number) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const L = 0.2126 * lum(0) + 0.7152 * lum(2) + 0.0722 * lum(4);
  return L > 0.32 ? "rgba(10,25,35,0.72)" : "#ffffff";
}

export function Avatar({ name, avatar, video = null, size = 44, online = false, className = "" }: {
  name: string; avatar?: string | null; video?: string | null; size?: number; online?: boolean; className?: string;
}) {
  const [c1] = gradientFor(name || "?");
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const animateAvatar = useEnergyEnabled("chatAnimatedAvatars");
  useEffect(() => {
    if (!video) { setVideoUrl(null); return; }
    const resolve = () => setVideoUrl(attachmentUrl({ file_ref: video } as Parameters<typeof attachmentUrl>[0]) ?? null);
    resolve();
    return subscribeFileUrlReady(video, resolve);
  }, [video]);
  return (
    <div className={`relative shrink-0 ${className}`} style={{ width: size, height: size }}>
      {videoUrl && animateAvatar ? (
        <video src={videoUrl} autoPlay loop muted playsInline aria-label={name}
          className="w-full h-full rounded-full object-cover pointer-events-none"
          style={{ border: "1.5px solid var(--g-border-hi)" }} />
      ) : avatar ? (
        <img src={avatar} alt={name} className="w-full h-full rounded-full object-cover"
          style={{ border: "1.5px solid var(--g-border-hi)" }} />
      ) : (
        <div className="w-full h-full rounded-full flex items-center justify-center font-bold select-none"
          style={{ background: c1, color: avatarInk(c1), fontSize: size * 0.34,
            border: "1.5px solid color-mix(in srgb, var(--tx) 18%, transparent)",
            fontFamily: "var(--font-display)" }}>
          {initialsOf(name)}
        </div>
      )}
      {online && (
        <span className="absolute rounded-full"
          style={{ width: Math.max(10, size * 0.26), height: Math.max(10, size * 0.26), right: 0, bottom: 0,
            background: "var(--success)", border: "2.5px solid var(--bg-1)" }} />
      )}
    </div>
  );
}

export function Spinner({ size = 20, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={`animate-spin ${className}`} fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export function EmptyState({ icon, title, text, children }: { icon: ReactNode; title: string; text?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center px-8 py-14 gap-3">
      <div className="glass rounded-[var(--radius-panel)] p-5 text-[var(--acc)]">{icon}</div>
      <div className="font-display font-semibold text-[16px] text-[var(--tx)]">{title}</div>
      {text && <div className="text-[14px] text-[var(--tx-dim)] max-w-[300px] leading-relaxed">{text}</div>}
      {children}
    </div>
  );
}

export function ConfirmModal({ title, text, confirmLabel, onCancel, onConfirm }: {
  title: string; text: string; confirmLabel: string; onCancel: () => void; onConfirm: () => void;
}) {
  useEscapeClose(true, onCancel);
  return (
    <ModalPortal>
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: 0.36, ease: [0.16, 1, 0.3, 1] }}
      className="fixed inset-0 z-[80] flex items-center justify-center p-4"
      style={MODAL_BACKDROP} onClick={onCancel}>
      <motion.div initial={{ opacity: 0, y: 12, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: 0.985 }}
        transition={{ duration: 0.44, ease: [0.16, 1, 0.3, 1] }} onClick={(e) => e.stopPropagation()}
        className="glass-panel rounded-[var(--radius-panel)] p-6 w-full max-w-[360px]">
        <div className="font-display font-bold text-[17px] text-[var(--tx)]">{title}</div>
        <p className="text-[14px] text-[var(--tx-dim)] mt-2 leading-relaxed">{text}</p>
        <div className="flex gap-2 mt-5">
          <GlassButton variant="soft" className="flex-1" onClick={onCancel}>{__t("Отмена")}</GlassButton>
          <GlassButton variant="danger" className="flex-1" onClick={onConfirm}>{confirmLabel}</GlassButton>
        </div>
      </motion.div>
    </motion.div>
    </ModalPortal>
  );
}

export function MenuRow({ icon, label, onClick, danger = false }: { icon: ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button onClick={onClick}
      className={`w-full flex items-center gap-2.5 rounded-[var(--radius-control)] px-3 py-2 text-[13.5px] font-semibold control-motion cursor-pointer ${
        danger ? "text-[var(--danger)] hover:bg-[var(--g-hover)]" : "text-[var(--tx)] hover:bg-[var(--g-hover)]"}`}>
      <span className={danger ? "text-[var(--danger)]" : "text-[var(--tx-dim)]"}>{icon}</span>
      {label}
    </button>
  );
}


/* ================= Error Boundary ================= */
import type { ComponentType, ErrorInfo } from "react";

import { translate as __t } from "../lib/i18n";

export interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
  onError?: (error: Error, info: ErrorInfo) => void;
  name?: string;
}

/* React ловит ошибки рендера только классовым error boundary:
   функциональный компонент с try/catch внутри render их не перехватывает. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const { name = "Section", onError } = this.props;
    console.error(`[ErrorBoundary:${name}]`, error);
    onError?.(error, info);
    // Report to server in production
    if (typeof window !== "undefined" && window.location.hostname !== "localhost") {
      try {
        const token = localStorage.getItem("maxandra.token");
        if (token) {
          void (async () => {
            try {
              const csrf = await net.csrfHeaders();
              const base = net.getApiBase() || "";
              await fetch(base + "/api/error-report", {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json", ...csrf, Authorization: "Bearer " + token },
                body: JSON.stringify({
                  message: error.message,
                  stack: error.stack,
                  boundary: name,
                  timestamp: Date.now(),
                  userAgent: navigator.userAgent,
                }),
              });
            } catch { /* ignore */ }
          })();
        }
      } catch { /* ignore */ }
    }
  }

  render() {
    const { children, fallback, name = "Section" } = this.props;
    const { error } = this.state;
    if (error) {
      if (fallback) return fallback;
      return (
        <div className="relative z-20 h-full flex items-center justify-center p-6">
          <div className="glass-deep rounded-[var(--radius-panel)] p-8 max-w-[400px] text-center">
            <div className="font-display font-bold text-[20px] text-[var(--tx)]">{`${__t("Ошибка в")} `}{name}</div>
            <p className="text-[14px] text-[var(--tx-dim)] mt-2 leading-relaxed">
              {__t("Не удалось загрузить этот раздел. Ваши данные в безопасности.")}</p>
            <GlassButton variant="primary" className="mt-5" onClick={() => { this.setState({ error: null }); window.location.reload(); }}>
              {__t("Перезапустить")}</GlassButton>
          </div>
        </div>
      );
    }
    return <>{children}</>;
  }
}

/* Helper: wrap a component with ErrorBoundary */
export function withErrorBoundary<P extends object>(
  WrappedComponent: ComponentType<P>,
  errorBoundaryProps?: Omit<ErrorBoundaryProps, "children">
): ComponentType<P> {
  return function WithErrorBoundary(props: P) {
    return (
      <ErrorBoundary {...errorBoundaryProps}>
        <WrappedComponent {...props} />
      </ErrorBoundary>
    );
  };
}

/* ================= СКЕЛЕТОН-ЗАГРУЗЧИКИ ================= */
/* Показываются вместо пустого экрана во время загрузки списка чатов и сообщений. */

export function SkeletonChatItem(): JSX.Element {
  return (
    <div className="flex items-center gap-3 px-5 py-4 border-b border-[var(--g-border)] cursor-default">
      <div className="w-10 h-10 rounded-full bg-[var(--bg-2)] animate-pulse shrink-0" />
      <div className="flex-1 min-w-0 space-y-2">
        <div className="h-4 w-3/4 rounded bg-[var(--bg-2)] animate-pulse" />
        <div className="h-3 w-1/2 rounded bg-[var(--bg-2)] animate-pulse" />
        <div className="flex items-center gap-2">
          <div className="h-3 w-1/3 rounded bg-[var(--bg-2)] animate-pulse opacity-50" />
          <div className="h-3 w-1/4 rounded bg-[var(--bg-2)] animate-pulse opacity-50" />
        </div>
      </div>
    </div>
  );
}

export function SkeletonMessageItem(): JSX.Element {
  return (
    <div className="flex gap-3 px-3 py-2 max-w-[860px] mx-auto">
      <div className="w-10 h-10 rounded-full bg-[var(--bg-2)] animate-pulse shrink-0" />
      <div className="flex-1 min-w-0">
        <div className="h-3 w-full rounded bg-[var(--bg-2)] animate-pulse" />
        <div className="h-3 w-3/4 rounded bg-[var(--bg-2)] animate-pulse mt-1" />
        <div className="flex items-end gap-1 mt-2">
          <div className="h-2 w-1/4 rounded bg-[var(--bg-2)] animate-pulse opacity-40" />
          <div className="h-2 w-1/8 rounded bg-[var(--bg-2)] animate-pulse opacity-40" />
        </div>
      </div>
    </div>
  );
}

export function SkeletonChatList({ count = 8 }: { count?: number }): JSX.Element {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-4">
      {Array.from({ length: count }).map((_, i) => (
        <SkeletonChatItem key={i} />
      ))}
    </div>
  );
}

export function SkeletonMessageList({ count = 12 }: { count?: number }): JSX.Element {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-4">
      <div className="max-w-[860px] mx-auto flex flex-col gap-1.5">
        {Array.from({ length: count }).map((_, i) => (
          <SkeletonMessageItem key={i} />
        ))}
      </div>
    </div>
  );
}
