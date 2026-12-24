import { useEffect, useMemo, useRef, useState } from "react";
import * as db from "../lib/db";
import { useApp } from "../state/store";
import { IconClose, ModalPortal } from "./ui";

function todayLocalKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function BirthdayFriendsBanner() {
  const { user, openUserProfile, tick } = useApp();
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => { setDismissed(false); }, [user?.id]);

  const list = useMemo(() => (user ? db.birthdayFriendsToday(user.id) : []), [user, tick]);
  const storageKey = user ? `maxandra.bdayBannerHidden.${user.id}` : "";
  let hiddenForToday = dismissed;
  if (storageKey) {
    try { if (localStorage.getItem(storageKey) === todayLocalKey()) hiddenForToday = true; } catch { /* ignore */ }
  }

  if (!user || list.length === 0 || hiddenForToday) return null;

  const hideForToday = () => {
    try { localStorage.setItem(storageKey, todayLocalKey()); } catch { /* ignore */ }
    setDismissed(true);
  };

  const parts: React.ReactNode[] = [];
  list.forEach((f, i) => {
    if (i > 0) parts.push(<span key={`sep-${f.id}`} className="text-[var(--tx-dim)]">{", "}</span>);
    const mode = f.birth_date_display || "full";
    const label = f.age != null && f.age >= 1 && (mode === "full" || mode === "age") ? `${f.name} (${f.age})` : f.name;
    parts.push(
      <button
        key={f.id}
        type="button"
        onClick={() => openUserProfile(f.id)}
        aria-label={"Открыть профиль: " + f.name}
        className="text-[var(--acc)] font-semibold hover:underline cursor-pointer [overflow-wrap:anywhere]"
      >
        {label}
      </button>
    );
  });

  return (
    <div className="mx-4 mb-2 rounded-2xl glass-flat px-3.5 py-2.5 flex items-center gap-3 border border-[var(--g-border)]">
      <span className="w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--acc)", color: "var(--acc-ink)" }}>
        <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 11h16v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9Z" />
          <path d="M4 15c1.5 1.5 3 1.5 4.5 0s3-1.5 4.5 0 3 1.5 4.5 0 2-1 2-1" />
          <path d="M12 7v4M12 3.5c-.8 1-.8 2 0 2.5.8-.5.8-1.5 0-2.5Z" />
        </svg>
      </span>
      <div className="flex-1 min-w-0">
        <div className="font-bold text-[13px] text-[var(--tx)]">День рождения сегодня</div>
        <div className="text-[12.5px] text-[var(--tx-dim)] leading-snug">
          <span>Сегодня отмечают: </span>
          {parts}
        </div>
      </div>
      <button
        type="button"
        onClick={hideForToday}
        aria-label="Скрыть уведомление о дне рождения"
        title="Скрыть на сегодня"
        className="p-1.5 rounded-lg text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer shrink-0"
      >
        <IconClose size={16} />
      </button>
    </div>
  );
}

const BALLOON_COLORS = ["#5CC8FF", "#4FE0B8", "#F7B955", "#C49BFF", "#FF8FA3"];
const SPARK_COLORS = [...BALLOON_COLORS, "#FFFFFF", "#FFD66B"];

interface BalloonItem {
  baseXRatio: number;
  delay: number;
  duration: number;
  phase: number;
  sway: number;
  color: string;
}

interface SparkItem {
  x: number; y: number; vx: number; vy: number;
  color: string; born: number; life: number;
}

export default function BirthdayCelebration({ active, userId }: { active: boolean; userId: string | null }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [done, setDone] = useState(false);
  const [reduced] = useState(() => {
    if (typeof window === "undefined") return false;
    return (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false) || document.documentElement.dataset.reducedMotion === "1";
  });

  useEffect(() => { setDone(false); }, [active, userId]);

  useEffect(() => {
    if (!active || done) return;
    if (reduced) {
      const timer = window.setTimeout(() => setDone(true), 3500);
      return () => window.clearTimeout(timer);
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    let w = window.innerWidth;
    let h = window.innerHeight;
    const resize = () => {
      w = window.innerWidth;
      h = window.innerHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const balloons: BalloonItem[] = Array.from({ length: 10 }, (_, i) => ({
      baseXRatio: (i + 0.5) / 10,
      delay: (i % 5) * 260 + Math.random() * 180,
      duration: 5000 + Math.random() * 1400,
      phase: Math.random() * Math.PI * 2,
      sway: 18 + Math.random() * 22,
      color: BALLOON_COLORS[i % BALLOON_COLORS.length],
    }));

    const volleyTimes = Array.from({ length: 8 }, (_, i) => i * 430);
    let nextVolley = 0;
    let sparks: SparkItem[] = [];

    const start = performance.now();
    let last = start;
    let raf = 0;
    const finishTimer = window.setTimeout(() => setDone(true), 7600);

    const frame = (nowMs: number) => {
      const elapsed = nowMs - start;
      const dt = Math.min(40, Math.max(1, nowMs - last)) / 16.67;
      last = nowMs;

      ctx.clearRect(0, 0, w, h);

      while (nextVolley < volleyTimes.length && elapsed >= volleyTimes[nextVolley]) {
        nextVolley++;
        const cx = w * (0.15 + Math.random() * 0.7);
        const cy = h * (0.12 + Math.random() * 0.38);
        const count = 44 + Math.floor(Math.random() * 10);
        for (let i = 0; i < count; i++) {
          const angle = (Math.PI * 2 * i) / count + Math.random() * 0.2;
          const speed = 1.6 + Math.random() * 3.6;
          sparks.push({
            x: cx, y: cy,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            color: SPARK_COLORS[Math.floor(Math.random() * SPARK_COLORS.length)],
            born: nowMs,
            life: 1500 + Math.random() * 500,
          });
        }
      }

      sparks = sparks.filter((p) => nowMs - p.born < p.life);
      for (const p of sparks) {
        const drag = Math.pow(0.97, dt);
        p.vx *= drag;
        p.vy = p.vy * drag + 0.05 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        ctx.globalAlpha = Math.max(0, 1 - (nowMs - p.born) / p.life);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      for (const b of balloons) {
        const localT = elapsed - b.delay;
        if (localT < 0) continue;
        const progress = localT / b.duration;
        const y = h + 60 - progress * (h + 240);
        if (y < -70) continue;
        const x = b.baseXRatio * w + Math.sin(localT / 650 + b.phase) * b.sway;

        ctx.strokeStyle = "rgba(255,255,255,0.5)";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(x, y + 26);
        ctx.quadraticCurveTo(x + Math.sin(localT / 320 + b.phase) * 8, y + 44, x + Math.sin(localT / 420 + b.phase) * 5, y + 60);
        ctx.stroke();

        ctx.fillStyle = b.color;
        ctx.beginPath();
        ctx.moveTo(x, y + 21);
        ctx.lineTo(x - 3.5, y + 27);
        ctx.lineTo(x + 3.5, y + 27);
        ctx.closePath();
        ctx.fill();

        ctx.beginPath();
        ctx.ellipse(x, y, 18, 23, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "rgba(255,255,255,0.42)";
        ctx.beginPath();
        ctx.ellipse(x - 6, y - 7, 4, 8, -0.3, 0, Math.PI * 2);
        ctx.fill();
      }

      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(finishTimer);
      window.removeEventListener("resize", resize);
    };
  }, [active, userId, done, reduced]);

  if (!active || done) return null;

  if (reduced) {
    return (
      <ModalPortal>
        <div className="fixed top-24 left-1/2 -translate-x-1/2 z-[95] glass-panel rounded-full px-5 py-2 font-bold text-[14px] text-[var(--tx)] pointer-events-none" style={{ zIndex: 95 }}>
          С днём рождения! 🎉
        </div>
      </ModalPortal>
    );
  }

  return (
    <ModalPortal>
      <canvas ref={canvasRef} className="fixed inset-0 pointer-events-none" style={{ zIndex: 95, width: "100vw", height: "100vh" }} aria-hidden="true" />
    </ModalPortal>
  );
}
