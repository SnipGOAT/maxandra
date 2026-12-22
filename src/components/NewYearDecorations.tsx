import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { useApp } from "../state/store";
import { decorationFrameMode, isInteractiveDecorationTarget } from "../lib/decorationFrameMode";
import { stepGarland, type GarlandImpulse, type GarlandInteraction, type GarlandPoint } from "../lib/garlandPhysics";
import { addSpark, sparkOpacity, SPARK_SLOTS, type DecorationSpark } from "../lib/decorationSparkles";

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
  type: number;
  sway: number;
  swayOffset: number;
}

interface Bulb {
  x: number;
  y: number;
  type: string;
  color: string;
  glowColor: string;
  capColor: string;
  phase: number;
  scale: number;
  rotation: number;
}

interface GarlandNeedle {
  segment: number;
  t: number;
  angle: number;
  length: number;
}

/* Масштаб канваса: декорации мягкие, поэтому DPR выше 1.5 не нужен.
   На слабом железе (data-perf=low) — ≤0.45 мегапикселя: снежинки и гирлянда
   остаются читаемыми, но обновление полноэкранного слоя дешевле в разы. */
function canvasPixelScale(w: number, h: number): number {
  const dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 1.5);
  if (w <= 0 || h <= 0) return dpr;
  const isLow = typeof document !== "undefined" && document.documentElement.dataset.perf === "low";
  const maxPx = isLow ? 360_000 : 2_500_000;
  const byArea = Math.sqrt(maxPx / (w * h));
  return Math.min(dpr, byArea);
}

const SNOWFLAKE_TYPES = 6;
/* Спрайты снежинок запекаются при размере REF (canvas 2*HALF, центр в HALF);
   флейк любого размера рисуется масштабированием спрайта на size/REF. */
const SNOW_SPRITE_REF_SIZE = 8;
const SNOW_SPRITE_HALF = 10;
const DESKTOP_SNOWFLAKE_COUNT = 46;
const MOBILE_SNOWFLAKE_COUNT = 24;
const LOW_PERF_SNOWFLAKE_COUNT = 12;
const GARLAND_SEGMENTS = 30;
const GARLAND_BULBS = 14;
const GARLAND_STRIP_HEIGHT = 360;
const GARLAND_STRIP_HEIGHT_MOBILE = 180;
const BULB_TYPES = [
  { name: "teardrop", weight: 3 },
  { name: "round", weight: 3 },
  { name: "star", weight: 2 },
  { name: "diamond", weight: 2 },
  { name: "icicle", weight: 2 },
];

const BULB_COLORS = [
  { main: "#7ED7E6", glow: "#CFF5FB" },
  { main: "#F1E6D2", glow: "#FFF4E2" },
  { main: "#9EDFC2", glow: "#D2F6E2" },
  { main: "#E7C58F", glow: "#FBE5BC" },
];

const CAP_COLOR = "#B7A47F";
const BULB_SPRITE_WIDTH = 48;
const BULB_SPRITE_HEIGHT = 68;
const BULB_SPRITE_SCALE = 2;

function shadeColor(color: string, percent: number): string {
  const num = parseInt(color.replace("#", ""), 16);
  const amount = Math.round(2.55 * percent);
  const r = Math.max(0, Math.min(255, (num >> 16) + amount));
  const g = Math.max(0, Math.min(255, ((num >> 8) & 0x00ff) + amount));
  const b = Math.max(0, Math.min(255, (num & 0x0000ff) + amount));
  return `#${(0x1000000 + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

function getRandomBulbType() {
  const totalWeight = BULB_TYPES.reduce((sum, t) => sum + t.weight, 0);
  let random = Math.random() * totalWeight;
  for (const type of BULB_TYPES) {
    random -= type.weight;
    if (random <= 0) return type;
  }
  return BULB_TYPES[1];
}

function generateSnowflakeVertices(type: number, size: number): number[][] {
  const vertices: number[][] = [];
  const arms = 6;

  // Realistic snowflake: 6 crystalline arms, simple dendritic structure
  for (let i = 0; i < arms; i++) {
    const angle = (i / arms) * Math.PI * 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    // Main arm - straight line from center to tip
    vertices.push([cos * size * 0.15, sin * size * 0.15]);
    vertices.push([cos * size * 0.45, sin * size * 0.45]);

    // Side branch 1 (upper)
    const branchAngle1 = angle - 0.4;
    vertices.push([cos * size * 0.35 + Math.cos(branchAngle1) * size * 0.18,
                   sin * size * 0.35 + Math.sin(branchAngle1) * size * 0.18]);
    vertices.push([cos * size * 0.45 + Math.cos(branchAngle1) * size * 0.12,
                   sin * size * 0.45 + Math.sin(branchAngle1) * size * 0.12]);

    // Side branch 2 (lower)
    const branchAngle2 = angle + 0.4;
    vertices.push([cos * size * 0.35 + Math.cos(branchAngle2) * size * 0.18,
                   sin * size * 0.35 + Math.sin(branchAngle2) * size * 0.18]);
    vertices.push([cos * size * 0.45 + Math.cos(branchAngle2) * size * 0.12,
                   sin * size * 0.45 + Math.sin(branchAngle2) * size * 0.12]);

    // Tip of main arm
    vertices.push([cos * size * 0.55, sin * size * 0.55]);
    vertices.push([cos * size * 0.45, sin * size * 0.45]);

    // Return toward center along arm
    vertices.push([cos * size * 0.25, sin * size * 0.25]);
  }

  // Close the path
  vertices.push([0, 0]);

  return vertices;
}

export function NewYearDecorations({ splashOnly = false, style }: { splashOnly?: boolean; style?: React.CSSProperties }) {
  const { settings, effectiveTheme } = useApp();
  const lightTheme = effectiveTheme === "light";
  const [windowSize, setWindowSize] = useState({ width: 0, height: 0 });
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [isLowPerformance, setIsLowPerformance] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  /* Видимая статичная канва двухканвасного режима слабого железа (A5-продолжение) */
  const staticCanvasRef = useRef<HTMLCanvasElement>(null);
  const lastTimeRef = useRef<number>(0);
  const lastInitWidthRef = useRef(0);
  const interactionForceRef = useRef<(GarlandImpulse & { decay: number }) | null>(null);
  const pointerDownRef = useRef(false);
  const garlandInteractionRef = useRef<GarlandInteraction | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; id: number; moved: boolean } | null>(null);
  /* Спрайты снежинок по типам (ленивый кеш): drawImage вместо пути из ~60 вершин */
  const snowSpriteRef = useRef<(HTMLCanvasElement | null)[]>([]);
  const snowLightSpriteRef = useRef<(HTMLCanvasElement | null)[]>([]);
  const bulbSpriteRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  /* Интерактивные искры: фиксированный кольцевой буфер, без DOM и частиц-объектов на кадр. */
  const sparksRef = useRef<Array<DecorationSpark | null>>(Array.from({ length: SPARK_SLOTS }, () => null));
  const sparkSpriteRef = useRef<{ frost?: HTMLCanvasElement | null; ember?: HTMLCanvasElement | null }>({});
  /* Статичный слой гирлянды (провод/иголки/сокеты) в offscreen canvas:
     запекается при инициализации/resize; в lively перепекается, только если
     точки ушли >2px от запечённых (провод следует за физикой) */
  const staticGarlandRef = useRef<{ canvas: HTMLCanvasElement; points: { x: number; y: number }[]; width: number; height: number; dpr: number } | null>(null);
  const mousePosRef = useRef({ x: -9999, y: -9999 });

  // Refs for render loop (avoid React batching delays)
  const snowflakesRef = useRef<Snowflake[]>([]);
  const garlandPointsRef = useRef<GarlandPoint[]>([]);
  const bulbsRef = useRef<Bulb[]>([]);
  const garlandNeedlesRef = useRef<GarlandNeedle[]>([]);

  const maxSnowflakes = useMemo(() => {
    if (isLowPerformance) return LOW_PERF_SNOWFLAKE_COUNT;
    return isMobile ? MOBILE_SNOWFLAKE_COUNT : DESKTOP_SNOWFLAKE_COUNT;
  }, [isMobile, isLowPerformance]);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReducedMotion(mediaQuery.matches);
    const handler = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mediaQuery.addEventListener("change", handler);
    return () => mediaQuery.removeEventListener("change", handler);
  }, []);

  const lastSizeRef = useRef({ w: 0, h: 0 });

  useEffect(() => {
    const handleResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      /* Мобильный URL-бар: высота «плавает» при скролле — смену только высоты
         (<18%) не обрабатываем, иначе канва пересоздаётся и гирлянда/снег
         дёргаются на каждом скролле (видимое «странное поведение» на телефоне). */
      const prev = lastSizeRef.current;
      if (prev.w === w && prev.h > 0 && Math.abs(h - prev.h) / prev.h < 0.18) return;
      lastSizeRef.current = { w, h };
      setWindowSize({ width: w, height: h });
      setIsMobile(w < 768);
      setIsLowPerformance(w < 768 || navigator.hardwareConcurrency <= 4 || w < 480 || ((navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 8) <= 4);
      if (canvasRef.current) {
        /* Кап DPR + кап суммарных пикселей канваса (~3.5Мп): на 4K-мониторах
           DPR 2 даёт backing store 8K+ — растеризация каждого кадра резко
           дорожает; декорации от этого визуально не страдают. */
        const dprCap = canvasPixelScale(w, h);
        canvasRef.current.width = w * dprCap;
        canvasRef.current.height = h * dprCap;
        canvasRef.current.style.width = w + "px";
        canvasRef.current.style.height = h + "px";
      }
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") {
        const touch = touchStartRef.current;
        if (touch && touch.id === e.pointerId && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) > 12) {
          touch.moved = true;
        }
        return;
      }
      if (isInteractiveDecorationTarget(e.target)) {
        mousePosRef.current = { x: -9999, y: -9999 };
        if (pointerDownRef.current) garlandInteractionRef.current = null;
        return;
      }
      mousePosRef.current = { x: e.clientX, y: e.clientY };
      if (pointerDownRef.current && !splashOnly) {
        garlandInteractionRef.current = { x: e.clientX, y: e.clientY, active: e.clientY < 160 };
      }
    };
    const handlePointerDown = (e: PointerEvent) => {
      if (splashOnly || isInteractiveDecorationTarget(e.target)) return;
      if (e.pointerType === "touch") {
        /* Пассивный тап: не мешаем скроллу, искра появится только на pointerup без сдвига. */
        touchStartRef.current = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false };
        return;
      }
      pointerDownRef.current = true;
      interactionForceRef.current = { x: e.clientX, y: e.clientY, force: 10, radius: 110, decay: 0.88 };
      garlandInteractionRef.current = { x: e.clientX, y: e.clientY, active: e.clientY < 160 };
      addSpark(sparksRef.current, e.clientX, e.clientY, performance.now());
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (e.pointerType === "touch") {
        const touch = touchStartRef.current;
        touchStartRef.current = null;
        if (touch && touch.id === e.pointerId && !touch.moved && !isInteractiveDecorationTarget(e.target)) {
          interactionForceRef.current = { x: e.clientX, y: e.clientY, force: 6, radius: 90, decay: 0.86 };
          addSpark(sparksRef.current, e.clientX, e.clientY, performance.now());
        }
        pointerDownRef.current = false;
        garlandInteractionRef.current = null;
        return;
      }
      pointerDownRef.current = false;
      garlandInteractionRef.current = null;
    };
    const handlePointerCancel = (e: PointerEvent) => {
      if (e.pointerType === "touch") touchStartRef.current = null;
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

  const createSnowflake = useCallback((id: number, width: number, height: number): Snowflake => {
    const type = Math.floor(Math.random() * SNOWFLAKE_TYPES);
    const size = Math.random() * 5 + 3;
    const duration = Math.random() * 8 + 10;
    return {
      id,
      x: Math.random() * width,
      y: Math.random() * -height,
      size,
      speedY: Math.random() * 0.07 + 0.03,
      speedX: (Math.random() - 0.5) * 0.3,
      angle: Math.random() * Math.PI * 2,
      angleSpeed: (Math.random() - 0.5) * 0.015,
      opacity: Math.random() * 0.3 + 0.7,
      type,
      sway: Math.random() * 0.4 + 0.15,
      swayOffset: Math.random() * Math.PI * 2,
    };
  }, []);

  const createGarland = useCallback((width: number): GarlandPoint[] => {
    const points: GarlandPoint[] = [];
    const segmentCount = isMobile ? 16 : GARLAND_SEGMENTS;
    const segmentLength = width / (segmentCount - 1);
    const baseY = 40;

    for (let i = 0; i < segmentCount; i++) {
      const progress = i / (segmentCount - 1);
      const sag = Math.sin(progress * Math.PI) * 28;
      points.push({
        x: i * segmentLength,
        y: baseY + sag,
        vy: 0,
        fixed: i === 0 || i === segmentCount - 1,
        targetY: baseY + sag,
      });
    }
    return points;
  }, [isMobile]);

  const createGarlandNeedles = useCallback((width: number, garlandPoints: GarlandPoint[]): GarlandNeedle[] => {
    const needles: GarlandNeedle[] = [];

    for (let i = 0; i < garlandPoints.length - 1; i++) {
      const p1 = garlandPoints[i];
      const p2 = garlandPoints[i + 1];

      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const segLen = Math.hypot(dx, dy);

      // More needles per segment for fuller look
      const needleCount = Math.max(4, Math.floor(segLen / 5));

      for (let n = 0; n < needleCount; n++) {
        const t = (n + 0.5) / needleCount;

        // Needle angle: point in all directions around the wire (360 degrees)
        const angle = Math.random() * Math.PI * 2;
        const length = 4 + Math.random() * 8; // 4-12px

        needles.push({
          segment: i,
          t,
          angle,
          length,
        });
      }
    }
    return needles;
  }, []);


  const createBulbs = useCallback((width: number, garlandPoints: GarlandPoint[]): Bulb[] => {
    const newBulbs: Bulb[] = [];
    const bulbCount = isMobile ? 6 : GARLAND_BULBS;
    const bulbSpacing = width / (bulbCount + 1);

    for (let i = 0; i < bulbCount; i++) {
      const bulbX = (i + 1) * bulbSpacing;
      const progress = (i + 1) / (bulbCount + 1);
      const sag = Math.sin(progress * Math.PI) * 28;
      /* Стартовая позиция под проводом (baseY 40 + sag + 8); в «спокойном»
         режиме лампочки остаются на этой позиции без анимации. */
      const bulbY = 48 + sag;

      const bulbType = getRandomBulbType();
      const colorInfo = BULB_COLORS[Math.floor(Math.random() * BULB_COLORS.length)];

      newBulbs.push({
        x: bulbX,
        y: bulbY,
        type: bulbType.name,
        color: colorInfo.main,
        glowColor: colorInfo.glow,
        capColor: CAP_COLOR,
        phase: Math.random() * Math.PI * 2,
        scale: 1,
        rotation: 0,
      });
    }
    return newBulbs;
  }, []);

  const initializeDecorations = useCallback(() => {
    const { width, height } = windowSize;
    if (width === 0 || height === 0) return;
    /* Стартовый каскад эффектов (resize -> isMobile/isLowPerformance -> maxSnowflakes)
       дёргал эту инициализацию 2-3 раза: гирлянда и цвета лампочек пересобирались
       на глазах. Инициализируемся один раз на ширину; повтор — только при реальном ресайзе. */
    if (garlandPointsRef.current.length > 0 && lastInitWidthRef.current === width) return;
    lastInitWidthRef.current = width;

    const newSnowflakes = Array.from({ length: maxSnowflakes }, (_, i) => createSnowflake(i, width, height));
    const newGarland = createGarland(width);
    const newBulbs = createBulbs(width, newGarland);
    const newGarlandNeedles = createGarlandNeedles(width, newGarland);

    snowflakesRef.current = newSnowflakes;
    garlandPointsRef.current = newGarland;
    bulbsRef.current = newBulbs;
    garlandNeedlesRef.current = newGarlandNeedles;
  }, [windowSize, maxSnowflakes, createSnowflake, createGarland, createBulbs, createGarlandNeedles]);


  useEffect(() => {
    initializeDecorations();
  }, [initializeDecorations]);

  // Render loop for canvas - combines physics + drawing in single RAF
  useEffect(() => {
    if (settings.prefs.bgMotion === "off" || windowSize.width === 0 || windowSize.height === 0) return;
    /* Украшения работают на всех устройствах в 60 FPS: стоимость кадра снижена
       меньшим канвасом, полосой статики и спрайтами. */

    const canvas = canvasRef.current;
    if (!canvas) return;

    /* desynchronized на Android-браузерах даёт чёрный непрозрачный слой канваса
       поверх фона (проверено на реальном устройстве) — обычный 2d-контекст. */
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const dpr = canvasPixelScale(windowSize.width, windowSize.height);
    const { width, height } = windowSize;
    const stripHeight = Math.min(height, isMobile ? GARLAND_STRIP_HEIGHT_MOBILE : GARLAND_STRIP_HEIGHT);
    const calm = settings.prefs.bgMotion === "calm";
    const frameMode = () => decorationFrameMode({
      hidden: document.hidden,
      reducedMotion: prefersReducedMotion || settings.prefs.reducedMotion,
      disabled: settings.prefs.bgMotion === "off",
      frozen: document.documentElement.dataset.bgFrozen === "1",
    });
    /* Статичная гирлянда всегда на отдельной канве под динамической: основная
       канва больше не очищается и не перерисовывается целиком каждый кадр —
       стираются и рисуются только маленькие прямоугольники снежинок/лампочек/искр. */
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

    /* Канва могла быть пересоздана (переключение «Выкл» → «Живая» восстанавливает
       элемент с дефолтным размером 300×150): размер выставляем здесь, при старте
       цикла, а не только в resize-обработчике — иначе гирлянда и снег рисуются
       в обрезанной области и «ломаются» после смены анимации фона. */
    if (width > 0 && height > 0 && (canvas.width !== width * dpr || canvas.height !== height * dpr)) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = width + "px";
      canvas.style.height = height + "px";
    }

    let lastFrameTime = 0;
    let staticFrameDrawn = false;
    let scheduledFrame: number | null = null;
    /* Если кадр запоздал (>30 мс, главный поток занят скроллом/рендером), рисуем
       через кадр — декор не добавляет нагрузку в пике и не «замирает» совсем. */
    let lateSkip = false;
    /* Прямоугольники прошлого кадра в CSS-пикселях — для точечной очистки. */
    let prevRects: Array<{ x: number; y: number; w: number; h: number }> = [];
    /* Плавность: всегда 60 FPS (на 120/180 Гц мониторах лишние кадры не нужны). */
    const FRAME_INTERVAL = 1000 / 60 - 1;
    const scheduleFrame = () => {
      const mode = frameMode();
      if (scheduledFrame !== null || mode === "paused" || (mode === "static" && staticFrameDrawn)) return;
      scheduledFrame = requestAnimationFrame(render);
    };
    const pauseFrame = () => {
      if (scheduledFrame !== null) cancelAnimationFrame(scheduledFrame);
      scheduledFrame = null;
    };
    const handleVisibility = () => {
      if (document.hidden) {
        pauseFrame();
        return;
      }
      lastFrameTime = 0;
      lastTimeRef.current = 0;
      staticFrameDrawn = false;
      scheduleFrame();
    };

    /* Статичный слой гирлянды: фоновая «хвоя», иголки, провод и сокеты.
       Рисование 1:1 как раньше, но в offscreen canvas: в calm/сплеше точки
       статичны (слой запекается один раз), в lively перепекается только когда
       физика уводит точки дальше порога от запечённых позиций. */
    const paintStaticGarland = (octx: CanvasRenderingContext2D, points: GarlandPoint[]) => {
      // Draw needles (behind wire)
      octx.save();
      octx.strokeStyle = "#24454D";
      octx.lineWidth = 10;
      octx.lineCap = "round";
      octx.globalAlpha = 0.36;
      /* ctx.filter blur на каждый кадр очень дорог — убран (альфа даёт мягкость) */

      octx.beginPath();
      octx.moveTo(points[0].x, points[0].y + 3);
      for (let i = 1; i < points.length; i++) {
        const prev = points[i - 1];
        const curr = points[i];
        const cpX = (prev.x + curr.x) / 2;
        octx.quadraticCurveTo(cpX, prev.y + 3, curr.x, curr.y + 3);
      }
      octx.stroke();
      octx.restore();

      // Draw pine needles under wire (pine branch) - static pre-computed needles
      octx.save();
      octx.strokeStyle = "#70A89B";
      octx.lineCap = "round";
      octx.lineWidth = 2;
      octx.globalAlpha = 0.7;

      /* Один объединённый path на все иголки (~377 линий) — раньше строился каждый кадр */
      octx.beginPath();
      for (const needle of garlandNeedlesRef.current) {
        const p1 = points[needle.segment];
        const p2 = points[needle.segment + 1];
        if (!p1 || !p2) continue;
        const sx = p1.x + (p2.x - p1.x) * needle.t;
        const sy = p1.y + (p2.y - p1.y) * needle.t;
        octx.moveTo(sx, sy);
        octx.lineTo(
          sx + Math.cos(needle.angle) * needle.length,
          sy + Math.sin(needle.angle) * needle.length
        );
      }
      octx.stroke();
      octx.restore();

      // Draw wire
      octx.save();
      const wireGradient = octx.createLinearGradient(0, points[0].y, width, points[points.length - 1].y);
      wireGradient.addColorStop(0, "#24434E");
      wireGradient.addColorStop(0.5, "#5B8E96");
      wireGradient.addColorStop(1, "#24434E");
      octx.strokeStyle = wireGradient;
      octx.lineWidth = 4;
      octx.lineCap = "round";
      /* Тень провода убрана: shadowBlur на полноширинном пути каждый кадр —
         одна из самых дорогих операций канваса, визуально почти незаметна. */

      octx.beginPath();
      octx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        const prev = points[i - 1];
        const curr = points[i];
        const cpX = (prev.x + curr.x) / 2;
        octx.quadraticCurveTo(cpX, prev.y, curr.x, curr.y);
      }
      octx.stroke();
      octx.restore();

      // Draw sockets
      for (let i = 0; i < points.length - 1; i += 2) {
        const point = points[i];
        octx.save();
        octx.beginPath();
        octx.roundRect(point.x - 5, point.y - 3, 10, 8, 2);
        const socketGrad = octx.createLinearGradient(point.x - 5, point.y - 3, point.x + 5, point.y + 5);
        socketGrad.addColorStop(0, "#182F38");
        socketGrad.addColorStop(1, "#4B6A70");
        octx.fillStyle = socketGrad;
        octx.fill();
        octx.strokeStyle = "#748A8A";
        octx.lineWidth = 1;
        octx.stroke();

        // Socket hole
        octx.beginPath();
        octx.arc(point.x, point.y + 1, 2.5, 0, Math.PI * 2);
        octx.fillStyle = "#10242A";
        octx.fill();
        octx.restore();
      }
    };

    const render = (timestamp: number) => {
      scheduledFrame = null;
      const mode = frameMode();
      if (mode === "paused") return;

      if (mode === "animated" && lastFrameTime > 0) {
        const elapsed = timestamp - lastFrameTime;
        if (elapsed < FRAME_INTERVAL) {
          scheduleFrame();
          return;
        }
        if (elapsed > 30) {
          if (lateSkip) { lateSkip = false; lastFrameTime = timestamp; scheduleFrame(); return; }
          lateSkip = true;
        } else {
          lateSkip = false;
        }
      }
      lastFrameTime = timestamp;

      // ===== PHYSICS UPDATE =====
      /* Первый кадр: lastTimeRef ещё 0, timestamp — время от загрузки страницы.
         Без гарда deltaTime упирался в кламп 6 и физика делала большой прыжок
         (видимое дёргание гирлянды/снега при каждом старте). */
      const deltaTime = lastTimeRef.current === 0 ? 1 : Math.min((timestamp - lastTimeRef.current) / 16.67, 3);
      if (mode === "animated") {
        lastTimeRef.current = timestamp;
      }

      // Update snowflakes with physics
      /* Мутируем снежинки на месте (без map+spread на каждый кадр) */
      const speedFactor = calm ? 0.45 : 1;
      if (mode === "animated") for (const flake of snowflakesRef.current) {
        let newY = flake.y + flake.speedY * deltaTime * 20 * speedFactor;
        let newX = flake.x + flake.speedX * deltaTime * 20 * speedFactor;
        let newAngle = flake.angle + flake.angleSpeed * deltaTime;

        // Sway motion (в «спокойном» режиме — едва заметное)
        newX += Math.sin((timestamp * 0.001 + flake.swayOffset) * flake.sway) * 0.8 * deltaTime * (calm ? 0.25 : 1);

        // Mouse interaction (в «спокойном» режиме отключено)
        const mouseDist = Math.hypot(mousePosRef.current.x - newX, mousePosRef.current.y - newY);
        if (!calm && mouseDist < 120 && mouseDist > 0) {
          const force = (120 - mouseDist) / 120 * 3;
          const angle = Math.atan2(newY - mousePosRef.current.y, newX - mousePosRef.current.x);
          newX += Math.cos(angle) * force * deltaTime;
          newY += Math.sin(angle) * force * deltaTime;
        }

        // Interaction force from snow drag
        if (interactionForceRef.current) {
          const f = interactionForceRef.current;
          const dist = Math.hypot(f.x - newX, f.y - newY);
          if (dist < f.radius && dist > 0) {
            const force = f.force * (1 - dist / f.radius) * 0.3 * deltaTime;
            const angle = Math.atan2(newY - f.y, newX - f.x);
            newX += Math.cos(angle) * force;
            newY += Math.sin(angle) * force;
          }
        }

        // Snowflake respawns at top when it leaves the screen
        if (newY > height + 30) {
          newY = -30;
          newX = Math.random() * width;
          newAngle = Math.random() * Math.PI * 2;
        }
        if (newX < -30) newX = width + 30;
        if (newX > width + 30) newX = -30;

        flake.x = newX; flake.y = newY; flake.angle = newAngle;
      }

      /* В «спокойном» режиме гирлянда статична: точки остаются в targetY,
         лампочки — в стартовых позициях на проводе, пульсация свечения приглушена */
      if (mode === "animated" && !splashOnly && !calm) {
        const points = garlandPointsRef.current;
        stepGarland(points, {
          width,
          deltaTime,
          interaction: garlandInteractionRef.current,
          impulse: interactionForceRef.current,
          splashOnly,
          calm,
        });

        // Update bulbs
        for (let i = 0; i < bulbsRef.current.length; i++) {
          const bulb = bulbsRef.current[i];
          if (!points.length) continue;

          /* Точки упорядочены по X — индекс пропорционально позиции лампочки
             вместо перебора всех точек с hypot на каждую лампочку */
          const bulbIdx = Math.min(bulbsRef.current.length - 1, Math.max(0, i));
          const pi = Math.round(((bulbIdx + 1) / (bulbsRef.current.length + 1)) * (points.length - 1));
          const closestPoint = points[Math.min(points.length - 1, Math.max(0, pi))];

          const sway = Math.sin(timestamp * 0.002 + bulb.phase) * 0.12;
          const pulse = 1 + Math.sin(timestamp * 0.003 + bulb.phase * 1.5) * 0.06;

          bulb.x = closestPoint.x;
          bulb.y = closestPoint.y + 8;
          bulb.rotation = sway;
          bulb.scale = pulse;
        }
      }

      if (mode === "animated" && interactionForceRef.current) {
        interactionForceRef.current = {
          ...interactionForceRef.current,
          force: interactionForceRef.current.force * interactionForceRef.current.decay,
        };
        if (interactionForceRef.current.force < 0.5) interactionForceRef.current = null;
      }

      // ===== RENDER =====
      const sparkNow = performance.now();
      let sparkBoost = 0;
      if (mode === "animated") {
        for (const spark of sparksRef.current) {
          if (!spark) continue;
          const alpha = sparkOpacity(spark, sparkNow);
          if (alpha > sparkBoost) sparkBoost = alpha;
        }
      }
      clearPrevRects();
      const nextRects: Array<{ x: number; y: number; w: number; h: number }> = [];
      ctx.save();
      ctx.scale(dpr, dpr);

      // Draw garland wire and needles (background layer) — статичный offscreen-слой:
      // провод/иголки/сокеты запекаются один раз и перепекаются только при resize
      // или когда физика (lively) увела точки дальше порога от запечённых;
      // на кадр — один drawImage вместо ~400 stroke-операций и градиентов сокетов.
      if (garlandPointsRef.current.length > 1) {
        const points = garlandPointsRef.current;
        let st = staticGarlandRef.current;
        const moved = !!st && st.points.length === points.length && points.some((p, i) => Math.abs(p.x - st!.points[i].x) > 2 || Math.abs(p.y - st!.points[i].y) > 2);
        const target = staticCanvasRef.current ?? st?.canvas;
        if (!target) return;
        if (!st || st.width !== width || st.height !== stripHeight || st.dpr !== dpr || st.points.length !== points.length || moved || st.canvas !== target) {
          if (!st) st = { canvas: target, points: [], width: 0, height: 0, dpr: 0 };
          target.width = width * dpr;
          target.height = stripHeight * dpr;
          target.style.width = width + "px";
          target.style.height = stripHeight + "px";
          const octx = target.getContext("2d");
          if (octx) {
            octx.save();
            octx.scale(dpr, dpr);
            octx.clearRect(0, 0, width, stripHeight);
            paintStaticGarland(octx, points);
            octx.restore();
          }
          st.canvas = target;
          st.points = points.map(p => ({ x: p.x, y: p.y }));
          st.width = width;
          st.height = stripHeight;
          st.dpr = dpr;
          staticGarlandRef.current = st;
        }

        // Draw bulbs (интерактивный отклик: касание/клик мягко подсвечивает гирлянду)
        for (const bulb of bulbsRef.current) {
          drawBulb(ctx, bulb, sparkBoost);
          const scale = bulb.scale * (1 + Math.max(0, Math.min(1, sparkBoost)) * 0.12);
          const pad = 43 * scale + 2;
          nextRects.push({ x: bulb.x - pad, y: bulb.y - pad, w: pad * 2, h: pad * 2 });
        }
      }

      // Draw snowflakes (foreground layer, fall on top of garland);
      // в «спокойном» режиме рисуется только часть (физика остальных дёшева, но рисовать не нужно);
      // на самом слабом tier адаптивного качества — половина
      const flakeLimit = mode === "static"
        ? snowflakesRef.current.length
        : Math.ceil(snowflakesRef.current.length * (calm ? 0.4 : 1));
      if (mode === "static") {
        const count = snowflakesRef.current.length;
        for (let i = 0; i < count; i++) snowflakesRef.current[i].y = height * ((i + 0.5) / count);
      }
      for (let i = 0; i < flakeLimit; i++) {
        const flake = snowflakesRef.current[i];
        const sprite = getSnowSprite(flake.type, lightTheme);
        if (!sprite) continue;

        ctx.save();
        ctx.translate(flake.x, flake.y);
        ctx.rotate(flake.angle);
        ctx.globalAlpha = Math.min(flake.opacity * (lightTheme ? 0.9 : 1.15), lightTheme ? 0.82 : 0.95);

        /* Снежинка спрайтом (без shadowBlur, как и раньше): путь из ~60 вершин
           и градиент запечены один раз на тип; размер — масштабом drawImage. */
        const k = flake.size / SNOW_SPRITE_REF_SIZE;
        const half = SNOW_SPRITE_HALF * k;
        ctx.drawImage(sprite, -half, -half, half * 2, half * 2);
        const rr = half * 1.5 + 2;
        nextRects.push({ x: flake.x - rr, y: flake.y - rr, w: rr * 2, h: rr * 2 });

        ctx.restore();
      }

      /* Искра на месте клика/тапа: один заранее запечённый спрайт, максимум 6 штук. */
      if (mode === "animated") {
        for (const spark of sparksRef.current) {
          if (!spark) continue;
          const alpha = sparkOpacity(spark, sparkNow);
          if (alpha <= 0) continue;
          const sprite = getSparkSprite(spark.kind);
          if (!sprite) continue;
          const progress = 1 - Math.sqrt(alpha);
          const size = 46 * (0.6 + progress * 0.9);
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.drawImage(sprite, spark.x - size / 2, spark.y - size / 2, size, size);
          nextRects.push({ x: spark.x - size / 2 - 2, y: spark.y - size / 2 - 2, w: size + 4, h: size + 4 });
          ctx.restore();
        }
      }

      ctx.restore();
      prevRects = nextRects;
      if (mode === "static") staticFrameDrawn = true;
      else scheduleFrame();
    };

    const observer = new MutationObserver(() => {
      if (frameMode() === "paused") {
        pauseFrame();
        return;
      }
      lastFrameTime = 0;
      lastTimeRef.current = 0;
      staticFrameDrawn = false;
      scheduleFrame();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-bg-frozen"] });
    document.addEventListener("visibilitychange", handleVisibility);
    scheduleFrame();

    return () => {
      pauseFrame();
      observer.disconnect();
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [windowSize, splashOnly, prefersReducedMotion, isLowPerformance, isMobile, settings.prefs.bgMotion, settings.prefs.reducedMotion, effectiveTheme]);

  /* Спрайт снежинки по типу (ленивый кеш): геометрия пути и радиальный градиент
     запекаются один раз при размере REF_SIZE; на кадр — только rotate + drawImage
     с масштабом size/REF_SIZE. Радиус градиента в спрайте = REF_SIZE, после
     масштаба даёт ровно size, как прежний покадровый градиент. */
  const getSnowSprite = (type: number, light: boolean): HTMLCanvasElement | null => {
    const cache = light ? snowLightSpriteRef.current : snowSpriteRef.current;
    const cached = cache[type];
    if (cached) return cached;
    const s = document.createElement("canvas");
    const dim = SNOW_SPRITE_HALF * 2;
    s.width = dim;
    s.height = dim;
    const c = s.getContext("2d");
    if (!c) return null;
    const verts = generateSnowflakeVertices(type, SNOW_SPRITE_REF_SIZE);
    c.translate(SNOW_SPRITE_HALF, SNOW_SPRITE_HALF);
    c.beginPath();
    c.moveTo(verts[0][0], verts[0][1]);
    for (let j = 1; j < verts.length; j++) c.lineTo(verts[j][0], verts[j][1]);
    c.closePath();
    const g = c.createRadialGradient(0, 0, 0, 0, 0, SNOW_SPRITE_REF_SIZE);
    if (light) {
      g.addColorStop(0, "rgba(116, 156, 176, 0.72)");
      g.addColorStop(0.5, "rgba(142, 183, 200, 0.54)");
      g.addColorStop(1, "rgba(166, 203, 216, 0.3)");
      c.strokeStyle = "rgba(116, 160, 180, 0.5)";
    } else {
      g.addColorStop(0, "rgba(255, 255, 255, 0.84)");
      g.addColorStop(0.5, "rgba(220, 240, 246, 0.62)");
      g.addColorStop(1, "rgba(176, 214, 224, 0.32)");
      c.strokeStyle = "rgba(255, 255, 255, 0.52)";
    }
    c.fillStyle = g;
    c.fill();
    /* lineWidth чуть больше прежних 0.8 — компенсирует даунскейл спрайта */
    c.lineWidth = 1.2;
    c.stroke();
    cache[type] = s;
    return s;
  };

  /* Спрайт кликовой искры: холодная бирюза логотипа или тёплое золото гирлянды. */
  const getSparkSprite = (kind: "frost" | "ember"): HTMLCanvasElement | null => {
    const cached = sparkSpriteRef.current[kind];
    if (cached) return cached;
    const s = document.createElement("canvas");
    s.width = 64;
    s.height = 64;
    const c = s.getContext("2d");
    if (!c) return null;
    const rgb = kind === "ember" ? "243, 212, 154" : "127, 233, 239";
    const halo = c.createRadialGradient(32, 32, 0, 32, 32, 31);
    halo.addColorStop(0, `rgba(${rgb}, 0.86)`);
    halo.addColorStop(0.34, `rgba(${rgb}, 0.3)`);
    halo.addColorStop(1, `rgba(${rgb}, 0)`);
    c.fillStyle = halo;
    c.fillRect(0, 0, 64, 64);
    c.save();
    c.translate(32, 32);
    c.strokeStyle = `rgba(${rgb}, 0.78)`;
    c.lineWidth = 1.2;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(-17, 0); c.lineTo(17, 0);
    c.moveTo(0, -17); c.lineTo(0, 17);
    c.stroke();
    c.restore();
    sparkSpriteRef.current[kind] = s;
    return s;
  };

  const hexA = (hex: string, a: number) => {
    const n = parseInt(hex.replace("#", ""), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };
  const getBulbSprite = (type: string, color: string, glowColor: string, capColor: string): HTMLCanvasElement | null => {
    const key = `${type}:${color}:${glowColor}:${capColor}`;
    const cached = bulbSpriteRef.current.get(key);
    if (cached) return cached;

    const sprite = document.createElement("canvas");
    sprite.width = BULB_SPRITE_WIDTH * BULB_SPRITE_SCALE;
    sprite.height = BULB_SPRITE_HEIGHT * BULB_SPRITE_SCALE;
    const ctx = sprite.getContext("2d");
    if (!ctx) return null;

    ctx.scale(BULB_SPRITE_SCALE, BULB_SPRITE_SCALE);
    ctx.translate(BULB_SPRITE_WIDTH / 2, BULB_SPRITE_HEIGHT / 2);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const size = 11;

    /* Мягкий ореол входит в кэшированный спрайт: на кадр остаётся один drawImage,
       при этом стекло не растворяется на тёмном фоне. */
    const halo = ctx.createRadialGradient(0, 0, 1, 0, 0, 21);
    halo.addColorStop(0, hexA(glowColor, 0.24));
    halo.addColorStop(0.55, hexA(glowColor, 0.1));
    halo.addColorStop(1, hexA(glowColor, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, 21, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, -19);
    ctx.lineTo(0, -28);
    ctx.strokeStyle = "rgba(215, 199, 160, 0.82)";
    ctx.lineWidth = 1.1;
    ctx.stroke();

    const capTop = -20;
    const capHeight = 9;
    const capWidth = 14;
    ctx.beginPath();
    ctx.roundRect(-capWidth / 2, capTop, capWidth, capHeight, 2);
    const capGrad = ctx.createLinearGradient(-capWidth / 2, capTop, capWidth / 2, capTop + capHeight);
    capGrad.addColorStop(0, "#6E6046");
    capGrad.addColorStop(0.32, capColor);
    capGrad.addColorStop(0.55, "#F4E0AE");
    capGrad.addColorStop(0.78, capColor);
    capGrad.addColorStop(1, "#77684E");
    ctx.fillStyle = capGrad;
    ctx.fill();
    ctx.strokeStyle = "rgba(44, 61, 58, 0.65)";
    ctx.lineWidth = 0.7;
    ctx.stroke();

    ctx.beginPath();
    ctx.roundRect(-capWidth / 2 + 2, capTop + 1.2, capWidth - 4, 2, 1);
    ctx.fillStyle = "rgba(255, 248, 221, 0.55)";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(0, capTop, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = "#D5BA80";
    ctx.fill();
    ctx.strokeStyle = "rgba(64, 64, 52, 0.55)";
    ctx.lineWidth = 0.7;
    ctx.stroke();

    const path = new Path2D();
    switch (type) {
      case "teardrop":
        path.moveTo(0, -size * 0.9);
        path.bezierCurveTo(size * 0.85, -size * 0.2, size, size * 0.3, 0, size * 1.1);
        path.bezierCurveTo(-size, size * 0.3, -size * 0.85, -size * 0.2, 0, -size * 0.9);
        break;
      case "star":
        for (let i = 0; i < 5; i++) {
          const angle = (i / 5) * Math.PI * 2 - Math.PI / 2;
          const innerAngle = angle + Math.PI / 5;
          path[i === 0 ? "moveTo" : "lineTo"](Math.cos(angle) * size * 1.15, Math.sin(angle) * size * 1.15);
          path.lineTo(Math.cos(innerAngle) * size * 0.45, Math.sin(innerAngle) * size * 0.45);
        }
        path.closePath();
        break;
      case "diamond":
        path.moveTo(0, -size * 1.15);
        path.lineTo(size, 0);
        path.lineTo(0, size * 1.15);
        path.lineTo(-size, 0);
        path.closePath();
        break;
      case "icicle":
        path.moveTo(0, -size * 0.9);
        path.bezierCurveTo(size * 0.5, -size * 0.1, size * 0.3, size * 0.6, 0, size * 1.3);
        path.bezierCurveTo(-size * 0.3, size * 0.6, -size * 0.5, -size * 0.1, 0, -size * 0.9);
        break;
      default:
        path.arc(0, 0, size, 0, Math.PI * 2);
    }

    const glass = ctx.createRadialGradient(-size * 0.3, -size * 0.35, 1, 0, 0, size * 1.45);
    glass.addColorStop(0, glowColor);
    glass.addColorStop(0.22, color);
    glass.addColorStop(0.75, color);
    glass.addColorStop(1, shadeColor(color, -62));
    ctx.fillStyle = glass;
    ctx.fill(path);

    ctx.save();
    ctx.clip(path);
    const core = ctx.createRadialGradient(0, size * 0.08, 0, 0, size * 0.08, size * 0.8);
    core.addColorStop(0, "rgba(255, 255, 255, 0.7)");
    core.addColorStop(0.36, "rgba(255, 255, 255, 0.18)");
    core.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = core;
    ctx.fill(path);
    ctx.restore();

    ctx.beginPath();
    ctx.ellipse(-size * 0.3, -size * 0.32, size * 0.2, size * 0.45, -Math.PI / 5, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.48)";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(size * 0.34, size * 0.34, size * 0.09, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.24)";
    ctx.fill();

    ctx.strokeStyle = "rgba(42, 73, 82, 0.82)";
    ctx.lineWidth = 1.5;
    ctx.stroke(path);
    ctx.strokeStyle = "rgba(232, 250, 255, 0.62)";
    ctx.lineWidth = 0.65;
    ctx.stroke(path);

    bulbSpriteRef.current.set(key, sprite);
    return sprite;
  };

  function drawBulb(ctx: CanvasRenderingContext2D, bulb: Bulb, sparkBoost = 0) {
    const sprite = getBulbSprite(bulb.type, bulb.color, bulb.glowColor, bulb.capColor);
    if (!sprite) return;
    ctx.save();
    ctx.translate(bulb.x, bulb.y);
    ctx.rotate(bulb.rotation);
    ctx.globalAlpha = Math.min(1, 0.96 + sparkBoost * 0.04);
    const scale = bulb.scale * (1 + Math.max(0, Math.min(1, sparkBoost)) * 0.12);
    ctx.drawImage(
      sprite,
      (-BULB_SPRITE_WIDTH / 2) * scale,
      (-BULB_SPRITE_HEIGHT / 2) * scale,
      BULB_SPRITE_WIDTH * scale,
      BULB_SPRITE_HEIGHT * scale
    );
    ctx.restore();
  }

  if (settings.prefs.bgMotion === "off") {
    return null;
  }

  /* На слабом железе украшения НЕ отключаются (раньше гейт возвращал null —
     пользователь жаловался на пропавшие анимации): их удешевляют малый кап
     канваса, стартовый tier 15 fps, меньше снежинок (isLowPerformance)
     и заморозка кадров при скролле в render(). */

    return (
    <div className="new-year-decorations" aria-hidden="true" style={{
      zIndex: style?.zIndex ?? 1,
      pointerEvents: 'none',
      position: 'fixed',
      inset: 0,
      overflow: 'hidden'
    }}>
      <canvas
        ref={staticCanvasRef}
        className="ny-canvas ny-canvas-static"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: Math.min(windowSize.height || 0, isMobile ? GARLAND_STRIP_HEIGHT_MOBILE : GARLAND_STRIP_HEIGHT) + 'px',
          zIndex: style?.zIndex ?? 0,
          pointerEvents: 'none',
          display: 'block'
        }}
        aria-hidden="true"
      />
      <canvas
        ref={canvasRef}
        className="ny-canvas"
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: style?.zIndex ?? 0,
          pointerEvents: 'none',
          display: 'block'
        }}
        aria-hidden="true"
      />

    </div>
  );
}

export default NewYearDecorations;
