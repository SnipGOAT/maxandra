import type { ReactNode, SVGProps, ButtonHTMLAttributes } from "react";
import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { gradientFor, initialsOf } from "../lib/utils";
import * as net from "../lib/net";

/** Статичная тёмная подложка полноэкранных оверлеев (без живого backdrop-filter — дешевле на телефонах). */
export const MODAL_BACKDROP: { background: string } = { background: "rgba(2,6,12,0.82)" };

/* ================= ИКОНКИ ================= */
interface IconProps extends SVGProps<SVGSVGElement> { size?: number; sw?: number }
function base({ size = 22, sw = 1.8, ...rest }: IconProps) {
  return {
    width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    strokeWidth: sw, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, ...rest,
  };
}
export const IconChats = (p: IconProps) => (
  <svg {...base(p)}><path d="M4 6.2C4 5 5 4 6.2 4h7.6C15 4 16 5 16 6.2v5.6c0 1.2-1 2.2-2.2 2.2H9.4l-3.5 2.9c-.6.5-1.9.3-1.9-.8V6.2Z" /><path d="M18.5 8.5c.9.3 1.5 1.1 1.5 2.2v7.6c0 1-.9 1.5-1.7 1l-2.6-2h-4.9" /></svg>
);
export const IconProfile = (p: IconProps) => (
  <svg {...base(p)}><circle cx="12" cy="8.4" r="3.6" /><path d="M4.8 19.6c.8-3.4 3.7-5.3 7.2-5.3s6.4 1.9 7.2 5.3" /></svg>
);
export const IconSend = (p: IconProps) => (
  <svg {...base(p)}><path d="M4.4 11.2 19 4.6c.8-.4 1.6.4 1.2 1.2L13.6 20.4c-.4.8-1.6.7-1.9-.2l-1.2-4a1 1 0 0 0-.7-.7l-4-1.2c-.9-.3-1-1.5-.2-1.9Z" /><path d="m10.5 13.5 3.4-3.4" /></svg>
);
export const IconAttach = (p: IconProps) => (
  <svg {...base(p)}><path d="m12.8 7.2-4.6 4.6a2.6 2.6 0 0 0 3.7 3.7l5.7-5.7a4.3 4.3 0 0 0-6.1-6.1l-5.9 5.9a6 6 0 0 0 8.5 8.5l4.3-4.3" /></svg>
);
export const IconImage = (p: IconProps) => (
  <svg {...base(p)}><rect x="4" y="5" width="16" height="14" rx="2.5" /><circle cx="9" cy="10" r="1.4" /><path d="m5 17 4.4-4.2c.5-.5 1.3-.5 1.8 0L15 16l2-1.9c.5-.5 1.3-.5 1.8 0L20 15.2" /></svg>
);
export const IconVideo = (p: IconProps) => (
  <svg {...base(p)}><path d="m15.5 8.5 4 3-4 3v-6Z" /><rect x="3" y="5" width="10" height="14" rx="2" /></svg>
);
export const IconVideoOff = (p: IconProps) => (
  <svg {...base(p)}><path d="M16 10.5 20 13.5M18.5 7.5 20 9" /><rect x="3" y="5" width="10" height="14" rx="2" /><path d="m3 19 14-14" /></svg>
);
export const IconPhone = (p: IconProps) => (
  <svg {...base(p)}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92Z" /></svg>
);
export const IconBack = (p: IconProps) => (<svg {...base(p)}><path d="m14.5 5.5-6.5 6.5 6.5 6.5" /></svg>);
export const IconSearch = (p: IconProps) => (<svg {...base(p)}><circle cx="10.8" cy="10.8" r="6" /><path d="m15.3 15.3 4.2 4.2" /></svg>);
export const IconPlus = (p: IconProps) => (<svg {...base(p)}><path d="M12 5v14M5 12h14" /></svg>);
export const IconUsers = (p: IconProps) => (
  <svg {...base(p)}><circle cx="9" cy="8.5" r="3.2" /><path d="M3.5 19.5c.6-3 2.8-4.7 5.5-4.7s4.9 1.7 5.5 4.7" /><path d="M15.4 5.7a3.2 3.2 0 0 1 0 5.6M17.6 15.1c1.6.7 2.6 2.1 2.9 4.4" /></svg>
);
export const IconCheck = (p: IconProps) => (<svg {...base(p)}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>);
export const IconChecks = (p: IconProps) => (<svg {...base(p)}><path d="m3 12.5 4.5 4.5L17 7.5" /><path d="m11.5 15.5 1.5 1.5L22.5 7.5" /></svg>);
export const IconLogout = (p: IconProps) => (<svg {...base(p)}><path d="M13.5 4.5H7A2.5 2.5 0 0 0 4.5 7v10A2.5 2.5 0 0 0 7 19.5h6.5" /><path d="m16 8 4 4-4 4M20 12H10" /></svg>);
export const IconCamera = (p: IconProps) => (
  <svg {...base(p)}><path d="M5 7.5h2.2l1.4-2h6.8l1.4 2H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9.5a2 2 0 0 1 2-2Z" /><circle cx="12" cy="13" r="3.4" /></svg>
);
export const IconEdit = (p: IconProps) => (<svg {...base(p)}><path d="m14.5 5.5 4 4L8 20H4v-4L14.5 5.5Z" /><path d="m12.5 7.5 4 4" /></svg>);
export const IconClose = (p: IconProps) => (<svg {...base(p)}><path d="m6 6 12 12M18 6 6 18" /></svg>);
export const IconDownload = (p: IconProps) => (<svg {...base(p)}><path d="M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5" /><path d="M5 19.5h14" /></svg>);
export const IconPlay = (p: IconProps) => (<svg {...base(p)}><path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none" /></svg>);
export const IconPause = (p: IconProps) => (<svg {...base(p)}><rect x="6.5" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" /><rect x="13.5" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" /></svg>);
export const IconMoon = (p: IconProps) => (<svg {...base(p)}><path d="M19.5 14.2A8 8 0 0 1 9.8 4.5a8 8 0 1 0 9.7 9.7Z" /></svg>);
export const IconSun = (p: IconProps) => (
  <svg {...base(p)}><circle cx="12" cy="12" r="4.2" /><path d="M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6l1.4 1.4m10 10 1.4 1.4m0-12.8-1.4 1.4m-10 10-1.4 1.4" /></svg>
);
export const IconGlass = (p: IconProps) => (<svg {...base(p)}><path d="M12 3.5c3 3.8 6 6.9 6 10a6 6 0 0 1-12 0c0-3.1 3-6.2 6-10Z" /><path d="M9 13.5a3 3 0 0 0 3 3" /></svg>);
export const IconBell = (p: IconProps) => (<svg {...base(p)}><path d="M12 4a5.5 5.5 0 0 0-5.5 5.5c0 4.2-1.5 5.5-1.5 5.5h14s-1.5-1.3-1.5-5.5A5.5 5.5 0 0 0 12 4Z" /><path d="M10 18.5a2.1 2.1 0 0 0 4 0" /></svg>);
export const IconBellOff = (p: IconProps) => (
  <svg {...base(p)}><path d="M8.7 5A5.5 5.5 0 0 1 17.5 9.5c0 2.8.7 4.4 1.2 5.1M6.6 6.9C6.5 7.6 6.5 8.5 6.5 9.5c0 4.2-1.5 5.5-1.5 5.5h11" /><path d="M10 18.5a2.1 2.1 0 0 0 4 0M4.5 4.5l15 15" /></svg>
);
export const IconVolume = (p: IconProps) => (<svg {...base(p)}><path d="M4 9.5v5h3l4.5 3.7V5.8L7 9.5H4Z" /><path d="M15 9a4.3 4.3 0 0 1 0 6M17.6 6.6a8 8 0 0 1 0 10.8" /></svg>);
export const IconMic = (p: IconProps) => (
  <svg {...base(p)}><rect x="9.5" y="3.5" width="5" height="10" rx="2.5" /><path d="M6 11a6 6 0 0 0 12 0M12 17v3" /></svg>
);
export const IconMicOff = (p: IconProps) => (
  <svg {...base(p)}><path d="M9.5 5.5a2.5 2.5 0 0 1 5 0V11c0 .4-.1.8-.2 1.2M9.5 9.5v1.5a2.5 2.5 0 0 0 4 2" /><path d="M6 11a6 6 0 0 0 9.6 4.7M18 11a6 6 0 0 1-.4 2.1M12 17v3" /><path d="m4.5 4.5 15 15" /></svg>
);
export const IconSmile = (p: IconProps) => (
  <svg {...base(p)}><circle cx="12" cy="12" r="8.5" /><path d="M8.6 14.2a4.4 4.4 0 0 0 6.8 0" /><path d="M9.2 9.6h.01M14.8 9.6h.01" strokeWidth={2.6} /></svg>
);
export const IconMegaphone = (p: IconProps) => (
  <svg {...base(p)}><path d="m4 10.5 12-5.2c.7-.3 1.5.2 1.5 1v10.4c0 .8-.8 1.3-1.5 1L4 12.5v-2Z" /><path d="M4 12.5v3A2.5 2.5 0 0 0 6.5 18h1A2.5 2.5 0 0 0 10 15.5v-1.8M20.5 9.5a3.5 3.5 0 0 1 0 4" /></svg>
);
export const IconBookmark = (p: IconProps) => (
  <svg {...base(p)}><path d="M7 4.5h10c.6 0 1 .4 1 1V19.6c0 .6-.7 1-1.2.6L12 16.4l-4.8 3.8c-.5.4-1.2 0-1.2-.6V5.5c0-.6.4-1 1-1Z" /></svg>
);
export const IconPoll = (p: IconProps) => (<svg {...base(p)}><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8.5 15.5v-4M12 15.5V8.5M15.5 15.5v-6" /></svg>);
export const IconClock = (p: IconProps) => (<svg {...base(p)}><circle cx="12" cy="12" r="8.2" /><path d="M12 7.5V12l3 2" /></svg>);
export const IconAlert = (p: IconProps) => (<svg {...base(p)}><circle cx="12" cy="12" r="8.2" /><path d="M12 7.5v5.2M12 16.2h.01" strokeWidth={2.4} /></svg>);
export const IconArchive = (p: IconProps) => (
  <svg {...base(p)}><rect x="3.5" y="4.5" width="17" height="4.5" rx="1.5" /><path d="M5.5 9v8A2.5 2.5 0 0 0 8 19.5h8a2.5 2.5 0 0 0 2.5-2.5V9M10 12.8h4" /></svg>
);
export const IconPin = (p: IconProps) => (
  <svg {...base(p)}><path d="M9 4h6l-.8 5.2 2.8 3.3c.4.5 0 1.5-.8 1.5h-2.7V19l-1.5 2-1.5-2v-5H7.8c-.8 0-1.2-1-.8-1.5l2.8-3.3L9 4Z" /></svg>
);
export const IconTrash = (p: IconProps) => (
  <svg {...base(p)}><path d="M5 6.5h14M9.5 6.5V5a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 5v1.5M7 6.5l.8 12A2 2 0 0 0 9.8 20.4h4.4a2 2 0 0 0 2-1.9l.8-12" /><path d="M10.2 10.5v6M13.8 10.5v6" /></svg>
);
export const IconReply = (p: IconProps) => (<svg {...base(p)}><path d="M9.5 7 5 11.5 9.5 16" /><path d="M5 11.5h8a6 6 0 0 1 6 6v1" /></svg>);
export const IconForward = (p: IconProps) => (<svg {...base(p)}><path d="m14.5 7 4.5 4.5-4.5 4.5" /><path d="M19 11.5h-8a6 6 0 0 0-6 6v1" /></svg>);
export const IconCopy = (p: IconProps) => (
  <svg {...base(p)}><rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M5.5 14.5h-.7A1.8 1.8 0 0 1 3 12.7V4.8A1.8 1.8 0 0 1 4.8 3h7.9a1.8 1.8 0 0 1 1.8 1.8v.7" /></svg>
);
export const IconDots = (p: IconProps) => (
  <svg {...base(p)}><circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none" /></svg>
);
export const IconFileText = (p: IconProps) => (
  <svg {...base(p)}><path d="M6 3.5h8L19 8.5v10A2.5 2.5 0 0 1 16.5 21h-10A2.5 2.5 0 0 1 4 18.5v-12A2.5 2.5 0 0 1 6.5 4Z" transform="translate(0 -0.5)" /><path d="M13.5 3.5V9H19M8 13h8M8 16.5h5.5" /></svg>
);
export const IconGear = (p: IconProps) => (
  <svg {...base(p)}><circle cx="12" cy="12" r="3.2" /><path d="M12 3.5v2.2m0 12.6v2.2M3.5 12h2.2m12.6 0h2.2M6 6l1.6 1.6m8.8 8.8L18 18M18 6l-1.6 1.6M7.6 16.4 6 18" /></svg>
);
export const IconInfo = (p: IconProps) => (<svg {...base(p)}><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 7.8h.01" strokeWidth={2.2} /></svg>);
export const IconStop = (p: IconProps) => (<svg {...base(p)}><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none" /></svg>);

/* --- иконки админ-панели --- */
export const IconShield = (p: IconProps) => (
  <svg {...base(p)}><path d="M12 3.2 19 6v5.4c0 4.4-2.9 7.6-7 9.4-4.1-1.8-7-5-7-9.4V6l7-2.8Z" /></svg>
);
export const IconShieldCheck = (p: IconProps) => (
  <svg {...base(p)}><path d="M12 3.2 19 6v5.4c0 4.4-2.9 7.6-7 9.4-4.1-1.8-7-5-7-9.4V6l7-2.8Z" /><path d="m9 11.6 2 2 4-4" /></svg>
);
export const IconActivity = (p: IconProps) => (
  <svg {...base(p)}><path d="M3.5 12h3.2l2.1-5.2 3.3 10.4 2.4-7.2 1.4 2H20.5" /></svg>
);
export const IconTrendingUp = (p: IconProps) => (
  <svg {...base(p)}><path d="m3.5 17 5.2-5.1 3.4 3.3 7.4-7.6" /><path d="M15.2 7.6h4.3v4.3" /></svg>
);
export const IconRefreshCw = (p: IconProps) => (
  <svg {...base(p)}><path d="M20 5.5v5h-5" /><path d="M19.2 10.5A7.5 7.5 0 0 0 5.4 7.4L4 9" /><path d="M4 18.5v-5h5" /><path d="M4.8 13.5a7.5 7.5 0 0 0 13.8 3.1L20 15" /></svg>
);
export const IconMessageCircle = (p: IconProps) => (
  <svg {...base(p)}><path d="M20.5 11.6c0 4.2-3.8 7.6-8.5 7.6-1.1 0-2.2-.2-3.2-.5L4 20.5l1.2-4.2a7.2 7.2 0 0 1-1.7-4.7C3.5 7.4 7.3 4 12 4s8.5 3.4 8.5 7.6Z" /></svg>
);
export const IconFilter = (p: IconProps) => (
  <svg {...base(p)}><path d="M4 5.5h16l-6.2 7.3v5.3l-3.6 1.4v-6.7L4 5.5Z" /></svg>
);
export const IconEye = (p: IconProps) => (
  <svg {...base(p)}><path d="M2.8 12S6 6.8 12 6.8 21.2 12 21.2 12 18 17.2 12 17.2 2.8 12 2.8 12Z" /><circle cx="12" cy="12" r="2.6" /></svg>
);
export const IconLock = (p: IconProps) => (
  <svg {...base(p)}><rect x="4.5" y="10" width="15" height="10.5" rx="2.5" /><path d="M8 10V7.5a4 4 0 0 1 8 0V10" /></svg>
);
export const IconLockOpen = (p: IconProps) => (
  <svg {...base(p)}><rect x="4.5" y="10" width="15" height="10.5" rx="2.5" /><path d="M8 10V7.5a4 4 0 0 1 7.5-1.9" /></svg>
);
export const IconBan = (p: IconProps) => (
  <svg {...base(p)}><circle cx="12" cy="12" r="8.2" /><path d="m6.2 6.2 11.6 11.6" /></svg>
);
export const IconUserPlus = (p: IconProps) => (
  <svg {...base(p)}><circle cx="9" cy="8.5" r="3.2" /><path d="M3.5 19.5c.6-3 2.8-4.7 5.5-4.7 1 0 2 .2 2.8.7" /><path d="M17 11.5v6M14 14.5h6" /></svg>
);
export const IconMoreVertical = (p: IconProps) => (
  <svg {...base(p)}><circle cx="12" cy="5" r="1.6" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="12" cy="19" r="1.6" fill="currentColor" stroke="none" /></svg>
);
export const IconMail = (p: IconProps) => (
  <svg {...base(p)}><rect x="3.5" y="5.5" width="17" height="13" rx="2.5" /><path d="m4.5 7 7.5 6 7.5-6" /></svg>
);
export const IconSettings = (p: IconProps) => (
  <svg {...base(p)}><circle cx="12" cy="12" r="3" /><path d="M19.2 13.4a7.6 7.6 0 0 0 0-2.8l1.6-1.2-1.8-3.1-1.9.7a7.5 7.5 0 0 0-2.4-1.4L14.4 3h-3.6l-.3 2.6a7.5 7.5 0 0 0-2.4 1.4l-1.9-.7-1.8 3.1 1.6 1.2a7.6 7.6 0 0 0 0 2.8l-1.6 1.2 1.8 3.1 1.9-.7a7.5 7.5 0 0 0 2.4 1.4l.3 2.6h3.6l.3-2.6a7.5 7.5 0 0 0 2.4-1.4l1.9.7 1.8-3.1-1.6-1.2Z" /></svg>
);
export const IconHistory = (p: IconProps) => (
  <svg {...base(p)}><path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" /><path d="M3.5 4.5V9H8" /><path d="M12 8v4.2l2.8 1.7" /></svg>
);
export const IconWarning = (p: IconProps) => (
  <svg {...base(p)}><path d="M12 3.8 21 20H3l9-16.2Z" /><path d="M12 9v4.5M12 16.6h.01" strokeWidth={2.2} /></svg>
);

export function LogoMark({ size = 40, className = "", festive = true }: { size?: number; className?: string; festive?: boolean }) {
  const s = size / 64;
  return (
    <svg width={size} height={size * 1.3} viewBox="0 -25 64 90" className={className} aria-hidden>
      <defs>
        <linearGradient id="lgbg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="rgba(255,255,255,0.16)" /><stop offset="1" stopColor="rgba(255,255,255,0.04)" />
        </linearGradient>
        <linearGradient id="lgmk" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--acc)" /><stop offset="1" stopColor="var(--acc-2)" />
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
        <linearGradient id="hat-top" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f04040" /><stop offset="0.4" stopColor="#d42a2a" /><stop offset="1" stopColor="#901414" />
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
        <radialGradient id="fur-shadow" cx="70%" cy="70%" r="70%">
          <stop offset="0" stopColor="rgba(0,0,0,0)" /><stop offset="1" stopColor="rgba(0,0,0,0.25)" />
        </radialGradient>
        
        {/* Pom-pom gradients */}
        <radialGradient id="pompom-core" cx="40%" cy="35%" r="60%">
          <stop offset="0" stopColor="#fffdf5" /><stop offset="0.4" stopColor="#f0ebe0" /><stop offset="0.8" stopColor="#e0d8c8" /><stop offset="1" stopColor="#d0c8b8" />
        </radialGradient>
        <radialGradient id="pompom-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="rgba(255,255,255,0.3)" /><stop offset="1" stopColor="rgba(255,255,255,0)" />
        </radialGradient>
        
        {/* Logo mark gradients */}
        <linearGradient id="mark-gradient" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--acc)" /><stop offset="0.5" stopColor="var(--acc-2)" /><stop offset="1" stopColor="var(--acc)" />
        </linearGradient>
        <linearGradient id="mark-glow" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="rgba(69,224,192,0.4)" /><stop offset="1" stopColor="rgba(56,182,232,0.1)" />
        </linearGradient>
        
        {/* Fur texture pattern */}
        <pattern id="fur-pattern" x="0" y="0" width="8" height="8" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1.2" fill="#fffdf5" fillOpacity="0.6"/>
          <circle cx="6" cy="6" r="1" fill="#fffdf5" fillOpacity="0.4"/>
          <circle cx="4" cy="7" r="0.8" fill="#f5f0e8" fillOpacity="0.5"/>
          <circle cx="7" cy="3" r="0.7" fill="#fffdf5" fillOpacity="0.3"/>
        </pattern>
      </defs>
      
      {/* Logo background square */}
      <rect x="2" y="2" width="60" height="60" rx="17" fill="url(#lgbg)" />
      <rect x="2.75" y="2.75" width="58.5" height="58.5" rx="16.25" fill="none" stroke="var(--g-border-hi)" strokeWidth="1.5" />
      
      {/* Logo mark - stylized M */}
      <g filter="drop-shadow(0 2px 4px rgba(0,0,0,0.3))">
        <path d="M15 44 V24 l9 10 8-12 8 12 9-10 v20" fill="none" stroke="url(#mark-gradient)" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M15 44 V24 l9 10 8-12 8 12 9-10 v20" fill="none" stroke="url(#mark-glow)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" opacity="0.6" />
      </g>
      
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
interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "soft" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
}
export function GlassButton({ variant = "soft", size = "md", className = "", children, ...rest }: BtnProps) {
  const v = {
    primary:
      "text-[var(--acc-ink)] font-bold bg-[image:var(--acc-grad)] border border-[rgba(255,255,255,0.35)] hover:brightness-110 " +
      "shadow-[0_8px_24px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.5)] [text-shadow:0_1px_2px_rgba(0,0,0,0.18)]",
    soft: "glass-soft text-[var(--tx)] font-semibold hover:border-[var(--g-border-hi)]",
    ghost: "text-[var(--tx-dim)] font-semibold hover:text-[var(--tx)] hover:bg-[rgba(255,255,255,0.07)] border border-transparent",
    danger:
      "text-[#ffd9e2] font-semibold border border-[rgba(255,122,156,0.4)] bg-[linear-gradient(135deg,rgba(255,90,130,0.28),rgba(220,60,100,0.18))] hover:bg-[linear-gradient(135deg,rgba(255,90,130,0.4),rgba(220,60,100,0.28))]",
  }[variant];
  const s = { sm: "px-3 py-1.5 text-[13px] rounded-xl", md: "px-4 py-2.5 text-[14.5px] rounded-2xl", lg: "px-5 py-3 text-[15.5px] rounded-2xl" }[size];
  return (
    <motion.button whileTap={{ scale: 0.96 }}
      className={`inline-flex items-center justify-center gap-2 transition-all duration-200 disabled:opacity-50 disabled:pointer-events-none cursor-pointer ${v} ${s} ${className}`}
      {...(rest as Record<string, unknown>)}>
      {children}
    </motion.button>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      className="relative w-[52px] h-[30px] rounded-full transition-all duration-300 cursor-pointer shrink-0"
      style={{
        background: checked ? "var(--acc-grad)" : "color-mix(in srgb, var(--tx-faint) 30%, transparent)",
        boxShadow: checked ? "0 2px 12px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.4)" : "inset 0 1px 3px rgba(0,0,0,0.25)",
      }}>
      <span className="absolute top-[3px] w-[24px] h-[24px] rounded-full bg-white transition-all duration-300"
        style={{ left: checked ? "25px" : "3px", boxShadow: "0 2px 6px rgba(0,0,0,0.3)" }} />
    </button>
  );
}

/* Контраст инициалов на градиенте аватарки: светлым градиентам — тёмный текст */
function avatarInk(hex: string): string {
  const h = hex.replace("#", "");
  const lum = (i: number) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const L = 0.2126 * lum(0) + 0.7152 * lum(2) + 0.0722 * lum(4);
  return L > 0.32 ? "rgba(10,25,35,0.72)" : "#ffffff";
}

export function Avatar({ name, avatar, size = 44, online = false, className = "", layoutId }: {
  name: string; avatar?: string | null; size?: number; online?: boolean; className?: string; layoutId?: string;
}) {
  const [c1, c2] = gradientFor(name || "?");
  return (
    <motion.div layoutId={layoutId} className={`relative shrink-0 ${className}`} style={{ width: size, height: size }}>
      {avatar ? (
        <img src={avatar} alt={name} className="w-full h-full rounded-full object-cover"
          style={{ border: "1.5px solid var(--g-border-hi)", boxShadow: "0 4px 14px rgba(0,0,0,0.3)" }} />
      ) : (
        <div className="w-full h-full rounded-full flex items-center justify-center font-bold select-none"
          style={{ background: `linear-gradient(135deg, ${c1}, ${c2})`, color: avatarInk(c1), fontSize: size * 0.34,
            border: "1.5px solid rgba(255,255,255,0.35)", boxShadow: "0 4px 14px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.4)",
            fontFamily: "var(--font-display)" }}>
          {initialsOf(name)}
        </div>
      )}
      {online && (
        <span className="absolute rounded-full"
          style={{ width: Math.max(10, size * 0.26), height: Math.max(10, size * 0.26), right: 0, bottom: 0,
            background: "#3ddc97", border: "2.5px solid var(--bg-1)", boxShadow: "0 0 8px rgba(61,220,151,0.8)" }} />
      )}
    </motion.div>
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
    <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: "easeOut" }}
      className="flex flex-col items-center justify-center text-center px-8 py-14 gap-3">
      <div className="glass rounded-3xl p-5 text-[var(--acc)] floaty">{icon}</div>
      <div className="font-display font-semibold text-[16px] text-[var(--tx)]">{title}</div>
      {text && <div className="text-[14px] text-[var(--tx-dim)] max-w-[300px] leading-relaxed">{text}</div>}
      {children}
    </motion.div>
  );
}

export function ConfirmModal({ title, text, confirmLabel, onCancel, onConfirm }: {
  title: string; text: string; confirmLabel: string; onCancel: () => void; onConfirm: () => void;
}) {
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-[80] flex items-center justify-center p-4"
      style={MODAL_BACKDROP} onClick={onCancel}>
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
  );
}

export function MenuRow({ icon, label, onClick, danger = false }: { icon: ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button onClick={onClick}
      className={`w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] font-semibold transition-colors cursor-pointer ${
        danger ? "text-[#ff8aa5] hover:bg-[rgba(255,90,130,0.14)]" : "text-[var(--tx)] hover:bg-[rgba(255,255,255,0.08)]"}`}>
      <span className={danger ? "text-[#ff8aa5]" : "text-[var(--tx-dim)]"}>{icon}</span>
      {label}
    </button>
  );
}


// Need to add IconAtSign for mentions
export const IconAtSign = (p: IconProps) => (
  <svg {...base(p)}><circle cx="12" cy="12" r="8.2" /><path d="M9.5 9.5c0-1.6 1.3-2.9 2.9-2.9s2.9 1.3 2.9 2.9-1.3 2.9-2.9 2.9-2.9-1.3-2.9-2.9Z" /><path d="M12 16.5c-2.5 0-4.5-2-4.5-4.5S9.5 7.5 12 7.5s4.5 2 4.5 4.5" /></svg>
);

/* ================= Error Boundary ================= */
import type { ComponentType, ErrorInfo } from "react";

export interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
  onError?: (error: Error, info: ErrorInfo) => void;
  name?: string;
}

export function ErrorBoundary({ children, fallback, onError, name = "Section" }: ErrorBoundaryProps) {
  const [error, setError] = useState<Error | null>(null);
  
  useEffect(() => {
    if (error) {
      console.error(`[ErrorBoundary:${name}]`, error);
      onError?.(error, { componentStack: "" });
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
  }, [error, name, onError]);

  if (error) {
    if (fallback) return fallback;
    return (
      <div className="relative z-20 h-full flex items-center justify-center p-6">
        <div className="glass-deep rounded-[26px] p-8 max-w-[400px] text-center">
          <div className="font-display font-bold text-[20px] text-[var(--tx)]">Ошибка в {name}</div>
          <p className="text-[14px] text-[var(--tx-dim)] mt-2 leading-relaxed">
            Не удалось загрузить этот раздел. Ваши данные в безопасности.
          </p>
          <button onClick={() => { setError(null); window.location.reload(); }}
            className="mt-5 px-6 py-2.5 rounded-2xl font-bold text-[var(--acc-ink)] cursor-pointer transition-transform hover:scale-[1.03]"
            style={{ background: "var(--acc-grad)", boxShadow: "0 6px 20px rgba(0,0,0,0.35)" }}>
            Перезапустить
          </button>
        </div>
      </div>
    );
  }
  return <>{children}</>;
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

export const IconSticker = (p: IconProps) => (
  <svg {...base(p)}><path d="M2 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z" /><path d="M7 10l2 2 4-4" /></svg>
);
export const IconFolder = (p: IconProps) => (
  <svg {...base(p)}><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 2h11a2 2 0 0 1 2 2Z" /><path d="M2 6h20" /></svg>
);
export const IconLink = (p: IconProps) => (
  <svg {...base(p)}><path d="M13.5 8.5c-2-3-7-3-10 0l-1.1 1.5c2 3 7 3 10 0l1.1-1.5ZM13.5 15.5c-2 3-7 3-10 0l-1.1-1.5c2-3 7-3 10 0l1.1 1.5Z" /></svg>
);
