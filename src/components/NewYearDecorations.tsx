import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { useApp } from "../state/store";
import { decorationFrameMode, isInteractiveDecorationTarget } from "../lib/decorationFrameMode";
import { stepGarland, type GarlandImpulse, type GarlandInteraction, type GarlandPoint } from "../lib/garlandPhysics";
import { addSpark, sparkOpacity, SPARK_SLOTS, type DecorationSpark } from "../lib/decorationSparkles";
import { NEW_YEAR_DECORATIONS_ENABLED } from "../lib/features";

interface Snowflake {
  id: number;
  x: number;
  y: number;
  size: number;
  speedY: number;
  speedX: number;
  angle: number;
  angleSpeed: number;
  opacity: number;
  phase: number;
}

interface Bulb {
  x: number;
  y: number;
  type: string;
  color: string;
  glowColor: string;
  phase: number;
  scale: number;
  rotation: number;
}

const SNOWFLAKE_COUNT_MOBILE = 26;
const SNOWFLAKE_COUNT_DESKTOP = 28;
const GARLAND_SEGMENTS = 28;
const GARLAND_BULBS_DESKTOP = 13;
const GARLAND_BULBS_MOBILE = 7;
const GARLAND_STRIP_DESKTOP = 190;
const GARLAND_STRIP_MOBILE = 150;
const MAX_DPR = 2.5;

/* Палитра лампочек: стекло + мягкий ореол. */
const BULB_PALETTE = [
  { main: "#7ED7E6", glow: "#D6F7FC" },
  { main: "#F1E6D2", glow: "#FFF5E4" },
  { main: "#9EDFC2", glow: "#D7F8E5" },
  { main: "#E7C58F", glow: "#FCE7BF" },
];

/* Гирлянда: лампочки чаще круглые и каплевидные, реже звёзды/ромбы. */
const BULB_TYPES = ["round", "round", "teardrop", "teardrop", "diamond", "star", "round", "teardrop"];

const LIGHT_BULB_PALETTE = [
  { main: "#2FA9C2", glow: "#BDEBF4" },
  { main: "#C89A3F", glow: "#F8E4B8" },
  { main: "#2F9E77", glow: "#BFEDD8" },
  { main: "#B77C3A", glow: "#F5D9B4" },
];

function clampDpr(): number {
  const raw = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  return Math.max(1, Math.min(raw, MAX_DPR));
}

function hexToRgba(hex: string, alpha: number): string {
  const n = parseInt(hex.replace("#", ""), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function shadeColor(color: string, percent: number): string {
  const num = parseInt(color.replace("#", ""), 16);
  const amount = Math.round(2.55 * percent);
  const r = Math.max(0, Math.min(255, (num >> 16) + amount));
  const g = Math.max(0, Math.min(255, ((num >> 8) & 0xff) + amount));
  const b = Math.max(0, Math.min(255, (num & 0xff) + amount));
  return `#${(0x1000000 + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

export function NewYearDecorations({ splashOnly = false, style }: { splashOnly?: boolean; style?: React.CSSProperties }) {
  if (!NEW_YEAR_DECORATIONS_ENABLED) return null;
  const { settings, effectiveTheme } = useApp();
  const lightTheme = effectiveTheme === "light";
  const [windowSize, setWindowSize] = useState({ width: 0, height: 0 });
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [isMobile, setIsMobile] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const staticCanvasRef = useRef<HTMLCanvasElement>(null);
  const mousePosRef = useRef({ x: -9999, y: -9999 });
  const garlandInteractionRef = useRef<GarlandInteraction | null>(null);
  const interactionForceRef = useRef<(GarlandImpulse & { decay: number }) | null>(null);
  const pointerDownRef = useRef(false);
  const touchStartRef = useRef<{ x: number; y: number; id: number; moved: boolean } | null>(null);
  const lastInitWidthRef = useRef(0);
  const lastSizeRef = useRef({ w: 0, h: 0 });
  const lastTimeRef = useRef(0);

  const snowflakesRef = useRef<Snowflake[]>([]);
  const garlandPointsRef = useRef<GarlandPoint[]>([]);
  const bulbsRef = useRef<Bulb[]>([]);
  const sparksRef = useRef<Array<DecorationSpark | null>>(Array.from({ length: SPARK_SLOTS }, () => null));

  const snowCount = useMemo(() => (isMobile ? SNOWFLAKE_COUNT_MOBILE : SNOWFLAKE_COUNT_DESKTOP), [isMobile]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const handleResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const prev = lastSizeRef.current;
      /* Мобильный URL-бар меняет только высоту (<18%) — не пересоздаём полотно. */
      if (prev.w === w && prev.h > 0 && Math.abs(h - prev.h) / prev.h < 0.18) return;
      lastSizeRef.current = { w, h };
      setWindowSize({ width: w, height: h });
      setIsMobile(w < 768);
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") {
        const touch = touchStartRef.current;
        if (touch && touch.id === e.pointerId && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) > 12) touch.moved = true;
        return;
      }
      if (isInteractiveDecorationTarget(e.target)) {
        mousePosRef.current = { x: -9999, y: -9999 };
        if (pointerDownRef.current) garlandInteractionRef.current = null;
        return;
      }
      mousePosRef.current = { x: e.clientX, y: e.clientY };
      if (pointerDownRef.current && !splashOnly) {
        garlandInteractionRef.current = { x: e.clientX, y: e.clientY, active: e.clientY < 170 };
      }
    };
    const handlePointerDown = (e: PointerEvent) => {
      if (splashOnly || isInteractiveDecorationTarget(e.target)) return;
      if (e.pointerType === "touch") {
        touchStartRef.current = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false };
        return;
      }
      pointerDownRef.current = true;
      interactionForceRef.current = { x: e.clientX, y: e.clientY, force: 9, radius: 100, decay: 0.88 };
      garlandInteractionRef.current = { x: e.clientX, y: e.clientY, active: e.clientY < 170 };
      addSpark(sparksRef.current, e.clientX, e.clientY, performance.now());
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (e.pointerType === "touch") {
        const touch = touchStartRef.current;
        touchStartRef.current = null;
        if (touch && touch.id === e.pointerId && !touch.moved && !isInteractiveDecorationTarget(e.target)) {
          interactionForceRef.current = { x: e.clientX, y: e.clientY, force: 5, radius: 80, decay: 0.86 };
          addSpark(sparksRef.current, e.clientX, e.clientY, performance.now());
        }
        pointerDownRef.current = false;
        garlandInteractionRef.current = null;
        return;
      }
      pointerDownRef.current = false;
      garlandInteractionRef.current = null;
    };
    const handlePointerCancel = () => {
      touchStartRef.current = null;
      pointerDownRef.current = false;
      garlandInteractionRef.current = null;
    };
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("pointerdown", handlePointerDown, { passive: true });
    window.addEventListener("pointerup", handlePointerUp, { passive: true });
    window.addEventListener("pointercancel", handlePointerCancel, { passive: true });
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
    };
  }, [splashOnly]);

  const initializeDecorations = useCallback(() => {
    const { width, height } = windowSize;
    if (width === 0 || height === 0) return;
    if (garlandPointsRef.current.length > 0 && lastInitWidthRef.current === width) return;
    lastInitWidthRef.current = width;

    const mobile = width < 768;
    const flakes: Snowflake[] = Array.from({ length: snowCount }, (_, i) => ({
      id: i,
      x: Math.random() * width,
      y: Math.random() * height,
      size: (mobile ? 5 : 4) + Math.random() * (mobile ? 5 : 4.5),
      speedY: 0.028 + Math.random() * 0.05,
      speedX: (Math.random() - 0.5) * 0.22,
      angle: Math.random() * Math.PI * 2,
      angleSpeed: (Math.random() - 0.5) * 0.012,
      opacity: 0.62 + Math.random() * 0.36,
      phase: Math.random() * Math.PI * 2,
    }));

    const segCount = mobile ? 14 : GARLAND_SEGMENTS;
    const baseY = mobile ? 18 : 22;
    const sagMax = mobile ? 13 : 20;
    const points: GarlandPoint[] = [];
    for (let i = 0; i < segCount; i++) {
      const progress = i / (segCount - 1);
      const y = baseY + Math.sin(progress * Math.PI) * sagMax;
      points.push({ x: (i / (segCount - 1)) * width, y, vy: 0, fixed: i === 0 || i === segCount - 1, targetY: y });
    }

    const bulbCount = mobile ? GARLAND_BULBS_MOBILE : GARLAND_BULBS_DESKTOP;
    const palette = lightTheme ? LIGHT_BULB_PALETTE : BULB_PALETTE;
    const bulbs: Bulb[] = Array.from({ length: bulbCount }, (_, i) => {
      const progress = (i + 1) / (bulbCount + 1);
      const p = progress * (segCount - 1);
      const i0 = Math.floor(p);
      const i1 = Math.min(segCount - 1, i0 + 1);
      const t = p - i0;
      const gx = points[i0].x + (points[i1].x - points[i0].x) * t;
      const gy = points[i0].y + (points[i1].y - points[i0].y) * t;
      const color = palette[i % palette.length];
      return {
        x: gx,
        y: gy + 14,
        type: BULB_TYPES[i % BULB_TYPES.length],
        color: color.main,
        glowColor: color.glow,
        phase: Math.random() * Math.PI * 2,
        scale: 1,
        rotation: 0,
      };
    });

    snowflakesRef.current = flakes;
    garlandPointsRef.current = points;
    bulbsRef.current = bulbs;
  }, [windowSize, snowCount, lightTheme]);

  useEffect(() => {
    initializeDecorations();
  }, [initializeDecorations]);

  /* Главный цикл: чёткие векторные снежинки и лампочки на полном DPR,
     статичная хвоя/провод пекутся один раз на отдельном канвасе. */
  useEffect(() => {
    if (settings.prefs.bgMotion === "off" || windowSize.width === 0 || windowSize.height === 0) return;
    const canvas = canvasRef.current;
    const staticCanvas = staticCanvasRef.current;
    if (!canvas || !staticCanvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    const sctx = staticCanvas.getContext("2d", { alpha: true });
    if (!ctx || !sctx) return;

    const { width, height } = windowSize;
    const dpr = clampDpr();
    const stripHeight = Math.min(height, width < 768 ? GARLAND_STRIP_MOBILE : GARLAND_STRIP_DESKTOP);
    const calm = settings.prefs.bgMotion === "calm";
    const pointerFine = typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;

    /* Полотно могло быть пересоздано после «Выкл» → «Живая»: размер задаём здесь. */
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = width + "px";
    canvas.style.height = height + "px";
    staticCanvas.width = Math.round(width * dpr);
    staticCanvas.height = Math.round(stripHeight * dpr);
    staticCanvas.style.width = width + "px";
    staticCanvas.style.height = stripHeight + "px";

    const branchColors = lightTheme
      ? { branch: "#4D8E6D", needles: "#5FA57B", wire: "#46775F", socket: "#7D9A86", socketHole: "#48695A" }
      : { branch: "#244E48", needles: "#6CA998", wire: "#8FB9B2", socket: "#B7A47F", socketHole: "#3B2E1F" };

    const paintStaticGarland = (points: GarlandPoint[]) => {
      sctx.setTransform(1, 0, 0, 1, 0, 0);
      sctx.clearRect(0, 0, staticCanvas.width, staticCanvas.height);
      sctx.scale(dpr, dpr);

      const segCount = points.length;
      if (segCount < 2) return;

      /* Хвоя: мягкая основа + чёткие иголки двумя оттенками. */
      sctx.save();
      sctx.lineCap = "round";
      sctx.lineJoin = "round";
      sctx.strokeStyle = branchColors.branch;
      sctx.globalAlpha = 0.55;
      sctx.lineWidth = 7;
      sctx.beginPath();
      sctx.moveTo(points[0].x, points[0].y + 2);
      for (let i = 1; i < segCount; i++) {
        const prev = points[i - 1];
        const curr = points[i];
        sctx.quadraticCurveTo((prev.x + curr.x) / 2, prev.y + 2, curr.x, curr.y + 2);
      }
      sctx.stroke();

      sctx.strokeStyle = branchColors.needles;
      sctx.lineWidth = 1.5;
      sctx.globalAlpha = 0.92;
      for (let pass = 0; pass < 2; pass++) {
        sctx.beginPath();
        for (let i = 0; i < segCount - 1; i++) {
          const a = points[i];
          const b = points[i + 1];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const segLen = Math.hypot(dx, dy);
          const count = Math.max(3, Math.round(segLen / 9));
          for (let n = 0; n < count; n++) {
            const t = (n + (pass ? 0.75 : 0.25)) / count;
            const bx = a.x + dx * t;
            const by = a.y + dy * t + 2;
            /* Иголки торчат вниз-в стороны, как у еловой ветки. */
            const dir = pass === 0 ? 1 : -1;
            for (const side of [-1, 1]) {
              const ang = Math.PI / 2 + side * (0.55 + 0.25 * dir) + ((i * 7 + n * 13) % 5 - 2) * 0.05;
              const len = (pass === 0 ? 6.5 : 8.5) + ((i + n) % 3) * 1.2;
              sctx.moveTo(bx, by);
              sctx.lineTo(bx + Math.cos(ang) * len, by + Math.sin(ang) * len);
            }
          }
        }
        sctx.stroke();
      }
      sctx.restore();

      /* Провод. */
      sctx.save();
      sctx.strokeStyle = branchColors.wire;
      sctx.lineWidth = 2.2;
      sctx.lineCap = "round";
      sctx.globalAlpha = 0.95;
      sctx.beginPath();
      sctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < segCount; i++) {
        const prev = points[i - 1];
        const curr = points[i];
        sctx.quadraticCurveTo((prev.x + curr.x) / 2, prev.y, curr.x, curr.y);
      }
      sctx.stroke();
      sctx.restore();

      /* Патроны-держатели под проводом. */
      sctx.save();
      for (let i = 0; i < segCount; i++) {
        if (i % 2 !== 0) continue;
        const p = points[i];
        sctx.fillStyle = branchColors.socket;
        sctx.beginPath();
        sctx.roundRect(p.x - 3.5, p.y - 1, 7, 8, 2);
        sctx.fill();
        sctx.fillStyle = branchColors.socketHole;
        sctx.beginPath();
        sctx.arc(p.x, p.y + 5, 1.6, 0, Math.PI * 2);
        sctx.fill();
      }
      sctx.restore();
    };

    /* Точки под лампочками: положение на проводе берём интерполяцией. */
    const syncBulbs = (timestamp: number, animate: boolean) => {
      const pts = garlandPointsRef.current;
      if (pts.length < 2) return;
      const bulbs = bulbsRef.current;
      for (let i = 0; i < bulbs.length; i++) {
        const bulb = bulbs[i];
        const pos = ((i + 1) / (bulbs.length + 1)) * (pts.length - 1);
        const i0 = Math.floor(pos);
        const i1 = Math.min(pts.length - 1, i0 + 1);
        const t = pos - i0;
        const sway = animate && !calm ? Math.sin(timestamp * 0.0011 + bulb.phase) * 0.045 : 0;
        const pulse = animate && !calm ? 1 + Math.sin(timestamp * 0.0022 + bulb.phase * 1.4) * 0.045 : 1;
        bulb.x = pts[i0].x + (pts[i1].x - pts[i0].x) * t;
        bulb.y = pts[i0].y + (pts[i1].y - pts[i0].y) * t + 14;
        bulb.rotation = sway;
        bulb.scale = pulse;
      }
    };

    const drawBulb = (bulb: Bulb, boost: number) => {
      const scale = bulb.scale * (1 + boost * 0.12);
      ctx.save();
      ctx.translate(bulb.x, bulb.y);
      ctx.rotate(bulb.rotation);
      ctx.scale(scale, scale);

      /* Ореол свечения (радиальный градиент, без shadowBlur). */
      const glow = ctx.createRadialGradient(0, 2, 2, 0, 2, 34);
      glow.addColorStop(0, hexToRgba(bulb.glowColor, 0.34 + boost * 0.25));
      glow.addColorStop(0.45, hexToRgba(bulb.glowColor, 0.13 + boost * 0.12));
      glow.addColorStop(1, hexToRgba(bulb.glowColor, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 2, 34, 0, Math.PI * 2);
      ctx.fill();

      /* Держатель и колпачок. */
      ctx.strokeStyle = lightTheme ? "#8B7B55" : "#D7C7A0";
      ctx.lineWidth = 1.8;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(0, -22);
      ctx.lineTo(0, -16);
      ctx.stroke();

      const capGrad = ctx.createLinearGradient(-7, -17, 7, -7);
      capGrad.addColorStop(0, "#7F6C46");
      capGrad.addColorStop(0.45, "#E8CF96");
      capGrad.addColorStop(1, "#8E7A50");
      ctx.fillStyle = capGrad;
      ctx.beginPath();
      ctx.roundRect(-7, -17, 14, 9, 2.5);
      ctx.fill();
      ctx.strokeStyle = "rgba(36, 66, 62, 0.5)";
      ctx.lineWidth = 0.9;
      ctx.stroke();

      /* Стеклянная колба. */
      const body = new Path2D();
      if (bulb.type === "round") {
        body.arc(0, 2, 11, 0, Math.PI * 2);
      } else if (bulb.type === "diamond") {
        body.moveTo(0, -11); body.lineTo(9.5, 1); body.lineTo(0, 16); body.lineTo(-9.5, 1); body.closePath();
      } else if (bulb.type === "star") {
        for (let i = 0; i < 10; i++) {
          const ang = (i * Math.PI) / 5 - Math.PI / 2;
          const r = i % 2 === 0 ? 13 : 6.2;
          const px = Math.cos(ang) * r;
          const py = Math.sin(ang) * r + 2;
          if (i === 0) body.moveTo(px, py); else body.lineTo(px, py);
        }
        body.closePath();
      } else {
        /* teardrop / icicle */
        const wide = bulb.type === "icicle" ? 7.5 : 9.5;
        const bottom = bulb.type === "icicle" ? 18 : 16;
        body.moveTo(0, -11);
        body.bezierCurveTo(wide * 0.9, -4, wide, 4, 0, bottom);
        body.bezierCurveTo(-wide, 4, -wide * 0.9, -4, 0, -11);
        body.closePath();
      }

      const glass = ctx.createRadialGradient(-3.5, -2.5, 1, 0, 2, 16);
      glass.addColorStop(0, bulb.glowColor);
      glass.addColorStop(0.28, bulb.color);
      glass.addColorStop(0.78, bulb.color);
      glass.addColorStop(1, shadeColor(bulb.color, lightTheme ? -12 : -52));
      ctx.fillStyle = glass;
      ctx.fill(body);

      ctx.strokeStyle = lightTheme ? "rgba(20, 60, 70, 0.55)" : "rgba(12, 38, 48, 0.82)";
      ctx.lineWidth = 1.4;
      ctx.stroke(body);

      /* Блик и маленькая искра. */
      ctx.save();
      ctx.clip(body);
      const core = ctx.createRadialGradient(-3.5, -1.5, 0, 0, 2, 9);
      core.addColorStop(0, "rgba(255,255,255,0.62)");
      core.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = core;
      ctx.fillRect(-14, -14, 28, 34);
      ctx.restore();

      ctx.fillStyle = "rgba(255,255,255,0.55)";
      ctx.beginPath();
      ctx.ellipse(-3.4, -1.6, 2.1, 3.4, -0.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    };

    const drawSnowflake = (flake: Snowflake, now: number) => {
      const unit = flake.size / 8;
      /* На кастомных обоях цвет фона заранее неизвестен: рисуем светлую снежинку
         с тёмной контрастной подложкой, чтобы она читалась на любых обоях. */
      const customWallpaper = document.querySelector(".app-root")?.getAttribute("data-wallpaper") !== null;
      ctx.save();
      ctx.translate(flake.x, flake.y);
      ctx.rotate(flake.angle);
      ctx.scale(unit, unit);
      const flakeColor = customWallpaper
        ? "rgba(244, 251, 255, 0.97)"
        : lightTheme ? "rgba(74, 118, 142, 0.9)" : "rgba(236, 249, 255, 0.95)";
      ctx.globalAlpha = Math.min(1, flake.opacity * (customWallpaper ? 0.98 : lightTheme ? 0.78 : 0.95));
      ctx.lineCap = "round";
      ctx.beginPath();
      for (let arm = 0; arm < 6; arm++) {
        const a = (arm * Math.PI) / 3;
        const cx = Math.cos(a);
        const sy = Math.sin(a);
        ctx.moveTo(cx * 1.2, sy * 1.2);
        ctx.lineTo(cx * 8, sy * 8);
        /* Две пары боковых лучей — простой чёткий кристалл. */
        for (const [at, len, spread] of [[4.2, 2.2, 0.62], [6.2, 1.7, 0.62]] as const) {
          for (const sign of [-1, 1]) {
            const ba = a + sign * spread;
            ctx.moveTo(cx * at, sy * at);
            ctx.lineTo(cx * at + Math.cos(ba) * len, sy * at + Math.sin(ba) * len);
          }
        }
      }
      if (customWallpaper) {
        ctx.save();
        ctx.strokeStyle = "rgba(4, 14, 24, 0.55)";
        ctx.lineWidth = 2.7;
        ctx.stroke();
        ctx.restore();
      }
      ctx.strokeStyle = flakeColor;
      ctx.fillStyle = flakeColor;
      ctx.lineWidth = 1.15;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 1.05, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    const drawSparks = (now: number, nextRects: Array<{ x: number; y: number; w: number; h: number }>) => {
      for (const spark of sparksRef.current) {
        if (!spark) continue;
        const alpha = sparkOpacity(spark, now);
        if (alpha <= 0) continue;
        const progress = 1 - Math.sqrt(alpha);
        const radius = 10 + progress * 22;
        const rgb = spark.kind === "ember" ? "243, 212, 154" : "127, 233, 239";
        const grad = ctx.createRadialGradient(spark.x, spark.y, 0, spark.x, spark.y, radius);
        grad.addColorStop(0, `rgba(${rgb}, ${alpha * 0.85})`);
        grad.addColorStop(0.35, `rgba(${rgb}, ${alpha * 0.3})`);
        grad.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(spark.x, spark.y, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = `rgba(${rgb}, ${alpha * 0.8})`;
        ctx.lineWidth = 1.2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(spark.x - radius * 0.6, spark.y);
        ctx.lineTo(spark.x + radius * 0.6, spark.y);
        ctx.moveTo(spark.x, spark.y - radius * 0.6);
        ctx.lineTo(spark.x, spark.y + radius * 0.6);
        ctx.stroke();
        nextRects.push({ x: spark.x - radius, y: spark.y - radius, w: radius * 2, h: radius * 2 });
      }
    };

    const frameMode = () => decorationFrameMode({
      hidden: document.hidden,
      reducedMotion: prefersReducedMotion || settings.prefs.reducedMotion,
      disabled: settings.prefs.bgMotion === "off",
      frozen: document.documentElement.dataset.bgFrozen === "1",
    });

    let scheduledFrame: number | null = null;
    let lastFrameTime = 0;
    let lateSkip = false;
    let staticFrameDrawn = false;
    let prevRects: Array<{ x: number; y: number; w: number; h: number }> = [];
    const bakedPoints: Array<{ x: number; y: number }> = [];
    const FRAME_INTERVAL = 1000 / 60 - 1;
    let lastStaticBake = 0;

    const clearPrevRects = () => {
      if (!prevRects.length) return;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (const r of prevRects) {
        const x = Math.max(0, Math.floor(r.x * dpr) - 1);
        const y = Math.max(0, Math.floor(r.y * dpr) - 1);
        const x2 = Math.min(canvas.width, Math.ceil((r.x + r.w) * dpr) + 1);
        const y2 = Math.min(canvas.height, Math.ceil((r.y + r.h) * dpr) + 1);
        if (x2 > x && y2 > y) ctx.clearRect(x, y, x2 - x, y2 - y);
      }
      ctx.restore();
      prevRects = [];
    };

    const scheduleFrame = () => {
      const mode = frameMode();
      if (scheduledFrame !== null || mode === "paused" || (mode === "static" && staticFrameDrawn)) return;
      scheduledFrame = requestAnimationFrame(render);
    };
    const pauseFrame = () => {
      if (scheduledFrame !== null) cancelAnimationFrame(scheduledFrame);
      scheduledFrame = null;
    };

    paintStaticGarland(garlandPointsRef.current);
    garlandPointsRef.current.forEach((p) => bakedPoints.push({ x: p.x, y: p.y }));
    lastStaticBake = performance.now();
    syncBulbs(lastStaticBake, false);

    const render = (timestamp: number) => {
      scheduledFrame = null;
      const mode = frameMode();
      if (mode === "paused") return;
      if (mode === "animated" && lastFrameTime > 0) {
        const elapsed = timestamp - lastFrameTime;
        if (elapsed < FRAME_INTERVAL) { scheduleFrame(); return; }
        if (elapsed > 34) {
          if (lateSkip) { lateSkip = false; lastFrameTime = timestamp; scheduleFrame(); return; }
          lateSkip = true;
        } else lateSkip = false;
      }
      lastFrameTime = timestamp;
      const deltaTime = lastTimeRef.current === 0 ? 1 : Math.min((timestamp - lastTimeRef.current) / 16.67, 3);
      if (mode === "animated") lastTimeRef.current = timestamp;

      if (mode === "animated") {
        const speedFactor = calm ? 0.42 : 1;
        const timeSec = timestamp * 0.001;
        for (const flake of snowflakesRef.current) {
          let nx = flake.x + flake.speedX * deltaTime * 20 * speedFactor;
          let ny = flake.y + flake.speedY * deltaTime * 20 * speedFactor;
          const swayAmp = calm ? 0.18 : 0.55;
          nx += Math.sin(timeSec * 0.55 + flake.phase) * swayAmp * deltaTime;
          if (pointerFine && !calm) {
            const dx = nx - mousePosRef.current.x;
            const dy = ny - mousePosRef.current.y;
            const dist = Math.hypot(dx, dy);
            if (dist > 0 && dist < 110) {
              const f = ((110 - dist) / 110) * 2.2 * deltaTime;
              nx += (dx / dist) * f;
              ny += (dy / dist) * f;
            }
          }
          if (ny > height + 14) { ny = -14; nx = Math.random() * width; }
          if (nx < -16) nx = width + 16;
          if (nx > width + 16) nx = -16;
          flake.x = nx;
          flake.y = ny;
          flake.angle += flake.angleSpeed * deltaTime * (calm ? 0.4 : 1);
        }

        if (!splashOnly && !calm) {
          const pts = garlandPointsRef.current;
          stepGarland(pts, {
            width,
            deltaTime,
            interaction: garlandInteractionRef.current,
            impulse: interactionForceRef.current,
            splashOnly,
            calm,
          });
          let moved = false;
          for (let i = 0; i < pts.length; i++) {
            const b = bakedPoints[i];
            if (!b || Math.abs(pts[i].x - b.x) > 1.2 || Math.abs(pts[i].y - b.y) > 1.2) { moved = true; break; }
          }
          if (moved && timestamp - lastStaticBake > 60) {
            paintStaticGarland(pts);
            for (let i = 0; i < pts.length; i++) { bakedPoints[i] = { x: pts[i].x, y: pts[i].y }; }
            lastStaticBake = timestamp;
          }
        }
        syncBulbs(timestamp, true);

        if (interactionForceRef.current) {
          interactionForceRef.current = {
            ...interactionForceRef.current,
            force: interactionForceRef.current.force * interactionForceRef.current.decay,
          };
          if (interactionForceRef.current.force < 0.4) interactionForceRef.current = null;
        }
      }

      let sparkBoost = 0;
      const now = performance.now();
      if (mode === "animated") {
        for (const spark of sparksRef.current) {
          if (!spark) continue;
          const a = sparkOpacity(spark, now);
          if (a > sparkBoost) sparkBoost = a;
        }
      }

      clearPrevRects();
      const nextRects: Array<{ x: number; y: number; w: number; h: number }> = [];
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      /* Снежинки рисуются первыми (фон), лампочки поверх гирлянды. */
      const flakes = snowflakesRef.current;
      const visibleFlakes = mode === "static" ? flakes.length : calm ? Math.ceil(flakes.length * 0.7) : flakes.length;
      for (let i = 0; i < visibleFlakes; i++) {
        const f = flakes[i];
        if (mode === "static") { f.angle = (i * 1.7) % (Math.PI * 2); }
        drawSnowflake(f, now);
        const r = f.size * 1.25 + 2;
        nextRects.push({ x: f.x - r, y: f.y - r, w: r * 2, h: r * 2 });
      }

      if (garlandPointsRef.current.length > 1) {
        for (const bulb of bulbsRef.current) {
          drawBulb(bulb, sparkBoost);
          nextRects.push({ x: bulb.x - 42, y: bulb.y - 42, w: 84, h: 84 });
        }
      }

      if (mode === "animated") drawSparks(now, nextRects);
      ctx.restore();
      prevRects = nextRects;
      if (mode === "static") staticFrameDrawn = true;
      else scheduleFrame();
    };

    const observer = new MutationObserver(() => {
      if (frameMode() === "paused") { pauseFrame(); return; }
      lastFrameTime = 0;
      lastTimeRef.current = 0;
      staticFrameDrawn = false;
      scheduleFrame();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-bg-frozen"] });
    const onVisibility = () => {
      if (document.hidden) { pauseFrame(); return; }
      lastFrameTime = 0;
      lastTimeRef.current = 0;
      staticFrameDrawn = false;
      scheduleFrame();
    };
    document.addEventListener("visibilitychange", onVisibility);
    scheduleFrame();
    return () => {
      pauseFrame();
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [windowSize, splashOnly, prefersReducedMotion, settings.prefs.bgMotion, settings.prefs.reducedMotion, effectiveTheme, lightTheme]);

  if (settings.prefs.bgMotion === "off") return null;

  return (
    <div className="new-year-decorations" aria-hidden="true" style={{
      zIndex: style?.zIndex ?? 1,
      pointerEvents: "none",
      position: "fixed",
      inset: 0,
      overflow: "hidden",
    }}>
      <canvas
        ref={staticCanvasRef}
        className="ny-canvas ny-canvas-static"
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: "100%",
          height: Math.min(windowSize.height || 0, isMobile ? GARLAND_STRIP_MOBILE : GARLAND_STRIP_DESKTOP) + "px",
          zIndex: style?.zIndex ?? 0,
          pointerEvents: "none",
          display: "block",
        }}
        aria-hidden="true"
      />
      <canvas
        ref={canvasRef}
        className="ny-canvas"
        style={{
          position: "absolute",
          inset: 0,
          zIndex: style?.zIndex ?? 0,
          pointerEvents: "none",
          display: "block",
        }}
        aria-hidden="true"
      />
    </div>
  );
}

export default NewYearDecorations;
