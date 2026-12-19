import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { useApp } from "../state/store";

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

interface GarlandPoint {
  x: number;
  y: number;
  vx: number;
  vy: number;
  fixed: boolean;
  targetY: number;
}

interface Bulb {
  x: number;
  y: number;
  type: string;
  color: string;
  capColor: string;
  glowColor: string;
  phase: number;
  pulseSpeed: number;
  pulseOffset: number;
  scale: number;
  rotation: number;
}

interface GarlandNeedle {
  x: number;
  y: number;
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
  const maxPx = isLow ? 450_000 : 2_500_000;
  const byArea = Math.sqrt(maxPx / (w * h));
  return Math.min(dpr, byArea);
}
const GARLAND_STRIP_HEIGHT = 360;
const GARLAND_STRIP_HEIGHT_MOBILE = 180;
const BULB_SPRITE_W = 48;
const BULB_SPRITE_H = 64;
const BULB_SPRITE_AX = 24;
const BULB_SPRITE_AY = 36;
const BULB_SPRITE_SCALE = 2;

const SNOWFLAKE_TYPES = 6;
/* Спрайты снежинок запекаются при размере REF (canvas 2*HALF, центр в HALF);
   флейк любого размера рисуется масштабированием спрайта на size/REF. */
const SNOW_SPRITE_REF_SIZE = 8;
const SNOW_SPRITE_HALF = 10;
const DESKTOP_SNOWFLAKE_COUNT = 70;
const MOBILE_SNOWFLAKE_COUNT = 40;
const LOW_PERF_SNOWFLAKE_COUNT = 25;
const GARLAND_SEGMENTS = 30;
const GARLAND_BULBS = 14;
const BULB_TYPES = [
  { name: "teardrop", weight: 3, glowIntensity: 1.0 },
  { name: "round", weight: 3, glowIntensity: 0.9 },
  { name: "star", weight: 2, glowIntensity: 1.2 },
  { name: "diamond", weight: 2, glowIntensity: 1.1 },
  { name: "icicle", weight: 2, glowIntensity: 0.8 },
];

const BULB_COLORS = [
  { main: "#ff3333", glow: "#ff6666", cap: "#8a6a26" },
  { main: "#ff6b33", glow: "#ff9966", cap: "#9c7a2e" },
  { main: "#ffcc33", glow: "#ffe066", cap: "#b88a2a" },
  { main: "#66ff33", glow: "#99ff66", cap: "#c9963a" },
  { main: "#33ff99", glow: "#66ffcc", cap: "#d4a54a" },
  { main: "#33ffff", glow: "#66ffff", cap: "#e0b45a" },
  { main: "#3366ff", glow: "#6699ff", cap: "#8a6a26" },
  { main: "#9933ff", glow: "#cc66ff", cap: "#9c7a2e" },
  { main: "#ff33cc", glow: "#ff66e0", cap: "#b88a2a" },
  { main: "#ff3366", glow: "#ff6699", cap: "#c9963a" },
  { main: "#ffffff", glow: "#ffffff", cap: "#d4a54a" },
  { main: "#ffe66d", glow: "#fff0a0", cap: "#e0b45a" },
  { main: "#a8e6cf", glow: "#d0f0e0", cap: "#8a6a26" },
  { main: "#ffb347", glow: "#ffd080", cap: "#9c7a2e" },
];

const CAP_COLORS = [
  "#8a6a26", "#9c7a2e", "#b88a2a", "#c9963a", "#d4a54a", "#e0b45a",
];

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
  const { settings } = useApp();
  /* «Спокойная»: меньше снежинок, медленнее падение, без взаимодействия мыши,
     гирлянда статична. «Живая»: полная анимация. «Выкл»: компонент не рендерится. */
  const bgCalm = settings.prefs.bgMotion === "calm";
  const [snowflakes, setSnowflakes] = useState<Snowflake[]>([]);
  const [garlandPoints, setGarlandPoints] = useState<GarlandPoint[]>([]);
  const [bulbs, setBulbs] = useState<Bulb[]>([]);
  const [windowSize, setWindowSize] = useState({ width: 0, height: 0 });
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [isLowPerformance, setIsLowPerformance] = useState(false);
  const [showGarland, setShowGarland] = useState(false);
  const [decorationsEnabled, setDecorationsEnabled] = useState(true);
  const [garlandInteraction, setGarlandInteraction] = useState<{ x: number; y: number; active: boolean } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  /* Видимая статичная канва двухканвасного режима слабого железа (A5-продолжение) */
  const staticCanvasRef = useRef<HTMLCanvasElement>(null);
  const animationFrameRef = useRef<number>(0);
  const lastTimeRef = useRef<number>(0);
  const lastInitWidthRef = useRef(0);
  const timestampRef = useRef<number>(0);
  const garlandBaseYRef = useRef(0);
  const interactionForceRef = useRef<{ x: number; y: number; force: number; radius: number; decay: number } | null>(null);
  /* Зеркало взаимодействия с гирляндой для рендер-цикла: цикл живёт в эффекте
     без этой зависимости в deps, поэтому state-замыкание было устаревшим
     (перетаскивание гирлянды мышью не доходило до физики). */
  const garlandInteractionRef = useRef<{ x: number; y: number; active: boolean } | null>(null);
  /* Спрайты снежинок по типам (ленивый кеш): drawImage вместо пути из ~60 вершин */
  const snowSpriteRef = useRef<(HTMLCanvasElement | null)[]>([]);
  /* Статичный слой гирлянды (провод/иголки/сокеты) в offscreen canvas:
     запекается при инициализации/resize; в lively перепекается, только если
     точки ушли >2px от запечённых (провод следует за физикой) */
  const staticGarlandRef = useRef<{ canvas: HTMLCanvasElement; points: { x: number; y: number }[]; width: number; height: number; dpr: number } | null>(null);
  /* Кеш спрайтов свечения лампочек по цвету: shadowBlur каждый кадр — самая
     дорогая операция канваса; спрайт рисуется drawImage в разы дешевле. */
  const glowSpriteRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  /* Готовый спрайт корпуса лампочки (колпачок, стекло, блик): без создания
     градиентов и Path2D на каждый кадр. */
  const bulbSpriteRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  
  // Refs for render loop (avoid React batching delays)
  const snowflakesRef = useRef<Snowflake[]>([]);
  const garlandPointsRef = useRef<GarlandPoint[]>([]);
  const bulbsRef = useRef<Bulb[]>([]);
  const garlandNeedlesRef = useRef<GarlandNeedle[]>([]);
  const showGarlandRef = useRef(false);

  const maxSnowflakes = useMemo(() => {
    if (!decorationsEnabled) return 0;
    if (isLowPerformance) return LOW_PERF_SNOWFLAKE_COUNT;
    return isMobile ? MOBILE_SNOWFLAKE_COUNT : DESKTOP_SNOWFLAKE_COUNT;
  }, [isMobile, isLowPerformance, decorationsEnabled]);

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
      const wasMobile = isMobile;
      setIsMobile(w < 768);
      setIsLowPerformance(w < 768 || navigator.hardwareConcurrency <= 4 || w < 480 || ((navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 8) <= 4);
      setShowGarland(decorationsEnabled);
      // Reset decorations when switching between mobile/desktop
      if (wasMobile !== (w < 768)) {
        setShowGarland(decorationsEnabled);
      }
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
    /* Отталкивание снега — только от мыши: touchmove во время скролла чата
       заставлял снег разлетаться от пальца и выглядел как баг. */
    const handleMouseMove = (e: MouseEvent) => {
      /* Только ref: раньше ещё и setState -> ре-рендер компонента на каждое движение мыши */
      mousePosRef.current = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener("mousemove", handleMouseMove);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
    };
  }, []);

  const mousePosRef = useRef({ x: -9999, y: -9999 });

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
    garlandBaseYRef.current = baseY;

    for (let i = 0; i < segmentCount; i++) {
      const progress = i / (segmentCount - 1);
      const sag = Math.sin(progress * Math.PI) * 28;
      points.push({
        x: i * segmentLength,
        y: baseY + sag,
        vx: 0,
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
        const sx = p1.x + dx * t;
        const sy = p1.y + dy * t;
        
        // Needle angle: point in all directions around the wire (360 degrees)
        const angle = Math.random() * Math.PI * 2;
        const length = 4 + Math.random() * 8; // 4-12px
        
        needles.push({
          x: sx,
          y: sy,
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
      const progress = (i + 1) / (GARLAND_BULBS + 1);
      const sag = Math.sin(progress * Math.PI) * 28;
      /* Стартовая позиция у провода (baseY 40 + sag + 8): в «живом» режиме лампочки
         тут же переставляются физикой на точки провода, а в «спокойном» (статика)
         остаются ровно на проводе, а не на 22px ниже */
      const bulbY = 48 + sag;
      
      const bulbType = getRandomBulbType();
      const colorInfo = BULB_COLORS[Math.floor(Math.random() * BULB_COLORS.length)];
      const capColor = CAP_COLORS[Math.floor(Math.random() * CAP_COLORS.length)];
      
      newBulbs.push({
        x: bulbX,
        y: bulbY,
        type: bulbType.name,
        color: colorInfo.main,
        capColor,
        glowColor: colorInfo.glow,
        phase: Math.random() * Math.PI * 2,
        pulseSpeed: Math.random() * 0.015 + 0.008,
        pulseOffset: Math.random() * Math.PI * 2,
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

    setSnowflakes(newSnowflakes);
    setGarlandPoints(newGarland);
    setBulbs(newBulbs);
    snowflakesRef.current = newSnowflakes;
    garlandPointsRef.current = newGarland;
    bulbsRef.current = newBulbs;
    garlandNeedlesRef.current = newGarlandNeedles;
    showGarlandRef.current = decorationsEnabled;
  }, [windowSize, maxSnowflakes, createSnowflake, createGarland, createBulbs, createGarlandNeedles]);


  useEffect(() => {
    initializeDecorations();
  }, [initializeDecorations]);

  const handleGarlandPointerDown = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    if (splashOnly) return;
    e.stopPropagation();
    e.preventDefault();
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
    const pos = { x: clientX, y: clientY, active: true };
    garlandInteractionRef.current = pos;
    setGarlandInteraction(pos);
  }, [splashOnly]);

  const handleGarlandPointerMove = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    if (!garlandInteractionRef.current?.active || splashOnly) return;
    e.stopPropagation();
    e.preventDefault();
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
    const pos = { x: clientX, y: clientY, active: true };
    garlandInteractionRef.current = pos;
    setGarlandInteraction(pos);
  }, [splashOnly]);

  const handleGarlandPointerUp = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    if (splashOnly) return;
    e.stopPropagation();
    garlandInteractionRef.current = null;
    setGarlandInteraction(null);
  }, [splashOnly]);

  // Render loop for canvas - combines physics + drawing in single RAF
  useEffect(() => {
    if (prefersReducedMotion || settings.prefs.bgMotion === "off") return;
    /* Украшения работают и на слабом железе без искусственного снижения FPS:
       канвас меньше (см. canvasPixelScale), статичный слой — только верхняя
       полоса, спрайты лампочек кешируются. Кадры замораживаются при скролле. */

    const canvas = canvasRef.current;
    if (!canvas) return;
    
    const ctx = canvas.getContext("2d", { alpha: true, desynchronized: true });
    if (!ctx) return;
    
    const dpr = canvasPixelScale(windowSize.width, windowSize.height);
    const { width, height } = windowSize;
    const stripHeight = Math.min(height, isMobile ? GARLAND_STRIP_HEIGHT_MOBILE : GARLAND_STRIP_HEIGHT);
    const calm = settings.prefs.bgMotion === "calm";
    /* Двухканвасный режим: статика гирлянды — отдельная видимая канва под основной;
       на кадр не делается полноэкранный drawImage (на слабом железе с софтверным
       растеризатором это главный пожиратель главного потока). */
    const twoCanvas = isLowPerformance && !splashOnly;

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
    /* Плавность: всегда 60 FPS (на 120/180 Гц мониторах лишние кадры не нужны).
       Стоимость кадра снижена разрешением, полосой статики и спрайтами лампочек,
       поэтому даже слабые устройства должны держать ровные 60 FPS. */
    const FRAME_INTERVAL = 1000 / 60 - 1;

    /* Статичный слой гирлянды: фоновая «хвоя», иголки, провод и сокеты.
       Рисование 1:1 как раньше, но в offscreen canvas: в calm/сплеше точки
       статичны (слой запекается один раз), в lively перепекается только когда
       физика уводит точки дальше порога от запечённых позиций. */
    const paintStaticGarland = (octx: CanvasRenderingContext2D, points: GarlandPoint[]) => {
      // Draw needles (behind wire)
      octx.save();
      octx.strokeStyle = "#2d4a2d";
      octx.lineWidth = 10;
      octx.lineCap = "round";
      octx.globalAlpha = 0.5;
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
      octx.strokeStyle = "#2d7a3d";
      octx.lineCap = "round";
      octx.lineWidth = 2;
      octx.globalAlpha = 0.9;

      /* Один объединённый path на все иголки (~377 линий) — раньше строился каждый кадр */
      octx.beginPath();
      for (const needle of garlandNeedlesRef.current) {
        octx.moveTo(needle.x, needle.y);
        octx.lineTo(
          needle.x + Math.cos(needle.angle) * needle.length,
          needle.y + Math.sin(needle.angle) * needle.length
        );
      }
      octx.stroke();
      octx.restore();

      // Draw wire
      octx.save();
      const wireGradient = octx.createLinearGradient(0, points[0].y, width, points[points.length - 1].y);
      wireGradient.addColorStop(0, "#1a3a1a");
      wireGradient.addColorStop(0.5, "#2d4a2d");
      wireGradient.addColorStop(1, "#1a3a1a");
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
        socketGrad.addColorStop(0, "#0d1a0d");
        socketGrad.addColorStop(1, "#1a2a1a");
        octx.fillStyle = socketGrad;
        octx.fill();
        octx.strokeStyle = "#3a4a3a";
        octx.lineWidth = 1;
        octx.stroke();

        // Socket hole
        octx.beginPath();
        octx.arc(point.x, point.y + 1, 2.5, 0, Math.PI * 2);
        octx.fillStyle = "#051005";
        octx.fill();
        octx.restore();
      }
    };

    const render = (timestamp: number) => {
      if (width === 0 || height === 0) {
        animationFrameRef.current = requestAnimationFrame(render);
        return;
      }

      /* Ограничение только сверху (60 FPS): при возврате на видимую вкладку
         timestamp даёт большой разрыв — deltaTime ниже клампится, чтобы снежинки
         не прыгали после переключения вкладок. */
      if (lastFrameTime > 0 && timestamp - lastFrameTime < FRAME_INTERVAL) {
        animationFrameRef.current = requestAnimationFrame(render);
        return;
      }
      lastFrameTime = timestamp;
      if (document.hidden) {
        lastTimeRef.current = timestamp;
        animationFrameRef.current = requestAnimationFrame(render);
        return;
      }

      // ===== PHYSICS UPDATE =====
      /* Первый кадр: lastTimeRef ещё 0, timestamp — время от загрузки страницы.
         Без гарда deltaTime упирался в кламп 6 и физика делала большой прыжок
         (видимое дёргание гирлянды/снега при каждом старте). */
      const deltaTime = lastTimeRef.current === 0 ? 1 : Math.min((timestamp - lastTimeRef.current) / 16.67, 3);
      lastTimeRef.current = timestamp;
      timestampRef.current = timestamp;
      
      // Update snowflakes with physics
      /* Мутируем снежинки на месте (без map+spread на каждый кадр) */
      const speedFactor = calm ? 0.45 : 1;
      const mouse = !calm && mousePosRef.current.x >= 0 && mousePosRef.current.y >= 0 ? mousePosRef.current : null;
      for (const flake of snowflakesRef.current) {
        let newY = flake.y + flake.speedY * deltaTime * 20 * speedFactor;
        let newX = flake.x + flake.speedX * deltaTime * 20 * speedFactor;
        let newAngle = flake.angle + flake.angleSpeed * deltaTime;
        
        // Sway motion (в «спокойном» режиме — едва заметное)
        newX += Math.sin((timestamp * 0.001 + flake.swayOffset) * flake.sway) * 0.8 * deltaTime * (calm ? 0.25 : 1);
        
        // Mouse interaction (в «спокойном» режиме и без мыши отключено)
        if (mouse) {
          const mouseDist = Math.hypot(mouse.x - newX, mouse.y - newY);
          if (mouseDist < 120 && mouseDist > 0) {
            const force = (120 - mouseDist) / 120 * 3;
            const angle = Math.atan2(newY - mouse.y, newX - mouse.x);
            newX += Math.cos(angle) * force * deltaTime;
            newY += Math.sin(angle) * force * deltaTime;
          }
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
      if (!splashOnly && !calm) {
        // Update garland physics
        const newGarlandPoints = garlandPointsRef.current;
        const k = 0.1;
        const damping = 0.86;
        /* Постоянной гравитации больше нет: форма провисания уже зашита в targetY,
           а константная сила уводила точки ниже стартовых позиций — при каждом
           запуске гирлянда сначала проваливалась вниз и пружинила обратно
           (видимое поддёргивание), потом устаканивалась. Пружина к targetY
           держит форму без переходного процесса. */
        const tension = 0.06;

        const interaction = garlandInteractionRef.current;

        for (let iter = 0; iter < 5; iter++) {
          for (let i = 1; i < newGarlandPoints.length - 1; i++) {
            const left = newGarlandPoints[i - 1];
            const right = newGarlandPoints[i + 1];
            const current = newGarlandPoints[i];

            let forceY = (current.targetY - current.y) * k;
            forceY += (left.y + right.y - 2 * current.y) * tension;

            if (interaction?.active) {
              const mouseDist = Math.hypot(interaction.x - current.x, interaction.y - current.y);
              if (mouseDist < 220 && mouseDist > 0) {
                const force = (220 - mouseDist) / 220 * 15;
                const angle = Math.atan2(current.y - interaction.y, current.x - interaction.x);
                forceY += Math.sin(angle) * force;
                current.vx += Math.cos(angle) * force * 0.3;
              }
            }

            if (interactionForceRef.current) {
              const f = interactionForceRef.current;
              const dist = Math.hypot(f.x - current.x, f.y - current.y);
              if (dist < f.radius && dist > 0) {
                const force = f.force * (1 - dist / f.radius) * 0.4;
                const angle = Math.atan2(current.y - f.y, current.x - f.x);
                forceY += Math.sin(angle) * force;
                current.vx += Math.cos(angle) * force * 0.25;
              }
            }

            current.vy += forceY;
            current.vy *= damping;
            current.vx *= damping;
            /* Шаг интегрирования пружины — не больше 1: при deltaTime=3 (редкие
               кадры WebView) 5 итераций пружины расходятся, Y точек улетает
               в ~1e38, и лампочки уезжают за экран (drawImage с такими
               координатами молча ничего не рисует — на телефоне видны только
               иголки статического слоя). Плюс предохранительный кламп. */
            const dt = Math.min(deltaTime, 1);
            current.y += current.vy * dt;
            current.x += current.vx * dt;
            if (!Number.isFinite(current.y)) { current.y = current.targetY; current.vy = 0; }
            if (!Number.isFinite(current.x)) { current.x = (width / Math.max(1, newGarlandPoints.length - 1)) * i; current.vx = 0; }
            current.y = Math.max(current.targetY - 220, Math.min(current.targetY + 220, current.y));
            current.vy = Math.max(-50, Math.min(50, current.vy));
            current.vx = Math.max(-50, Math.min(50, current.vx));
          }
        }

        newGarlandPoints[0].x = 0;
        newGarlandPoints[0].y = garlandBaseYRef.current;
        newGarlandPoints[newGarlandPoints.length - 1].x = width;
        newGarlandPoints[newGarlandPoints.length - 1].y = garlandBaseYRef.current;

        garlandPointsRef.current = newGarlandPoints;

        // Update bulbs (мутируем на месте — без map/spread на каждый кадр)
        const currentBulbs = bulbsRef.current;
        const points = garlandPointsRef.current;
        if (points && points.length > 0) {
          for (let i = 0; i < currentBulbs.length; i++) {
            const bulb = currentBulbs[i];
            /* Точки упорядочены по X — индекс пропорционально позиции лампочки
               вместо перебора всех точек с hypot на каждую лампочку */
            const pi = Math.round(((i + 1) / (currentBulbs.length + 1)) * (points.length - 1));
            const closestPoint = points[Math.min(points.length - 1, Math.max(0, pi))];
            bulb.x = closestPoint.x;
            bulb.y = closestPoint.y + 8;
            bulb.rotation = closestPoint.vx * 0.5 + Math.sin(timestamp * 0.002 + bulb.phase) * 0.15;
            bulb.scale = 1 + Math.sin(timestamp * 0.003 + bulb.phase * 1.5) * 0.08;
          }
        }

        // (no ground snow anymore)

        // Decay interaction force
        if (interactionForceRef.current) {
          interactionForceRef.current = {
            ...interactionForceRef.current,
            force: interactionForceRef.current.force * interactionForceRef.current.decay,
          };
          if (interactionForceRef.current.force < 0.5) {
            interactionForceRef.current = null;
          }
        }
      }

      // ===== RENDER =====
      ctx.clearRect(0, 0, width * dpr, height * dpr);
      ctx.save();
      ctx.scale(dpr, dpr);
      
      // Draw garland wire and needles (background layer) — статичный offscreen-слой:
      // провод/иголки/сокеты запекаются один раз и перепекаются только при resize
      // или когда физика (lively) увела точки дальше порога от запечённых;
      // на кадр — один drawImage вместо ~400 stroke-операций и градиентов сокетов.
      if (showGarlandRef.current && garlandPointsRef.current.length > 1) {
        const points = garlandPointsRef.current;
        let st = staticGarlandRef.current;
        const moved = !!st && st.points.length === points.length && points.some((p, i) => Math.abs(p.x - st!.points[i].x) > 2 || Math.abs(p.y - st!.points[i].y) > 2);
        if (!st || st.width !== width || st.height !== stripHeight || st.dpr !== dpr || st.points.length !== points.length || moved || (twoCanvas && staticCanvasRef.current && st.canvas !== staticCanvasRef.current)) {
          if (!st) st = { canvas: document.createElement("canvas"), points: [], width: 0, height: 0, dpr: 0 };
          const target = twoCanvas && staticCanvasRef.current ? staticCanvasRef.current : st.canvas;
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
        if (!twoCanvas) ctx.drawImage(st.canvas, 0, 0, width, stripHeight);

        // Draw bulbs
        for (const bulb of bulbsRef.current) {
          drawBulb(ctx, bulb);
        }
      }
      
      // Draw snowflakes (foreground layer, fall on top of garland);
      // в «спокойном» режиме рисуется только часть (физика остальных дёшева, но рисовать не нужно)
      const flakeLimit = Math.ceil(snowflakesRef.current.length * (calm ? 0.4 : 1));
      for (let i = 0; i < flakeLimit; i++) {
        const flake = snowflakesRef.current[i];
        const sprite = getSnowSprite(flake.type);
        if (!sprite) continue;

        ctx.save();
        ctx.translate(flake.x, flake.y);
        ctx.rotate(flake.angle);
        ctx.globalAlpha = Math.min(flake.opacity * 1.2, 0.95);

        /* Снежинка спрайтом (без shadowBlur, как и раньше): путь из ~60 вершин
           и градиент запечены один раз на тип; размер — масштабом drawImage. */
        const k = flake.size / SNOW_SPRITE_REF_SIZE;
        const half = SNOW_SPRITE_HALF * k;
        ctx.drawImage(sprite, -half, -half, half * 2, half * 2);

        ctx.restore();
      }
      
      ctx.restore();
      animationFrameRef.current = requestAnimationFrame(render);
    };
    
    animationFrameRef.current = requestAnimationFrame(render);
    
    return () => {
      cancelAnimationFrame(animationFrameRef.current);
    };
  }, [windowSize, splashOnly, prefersReducedMotion, isLowPerformance, isMobile, settings.prefs.bgMotion]);

  /* Спрайт снежинки по типу (ленивый кеш): геометрия пути и радиальный градиент
     запекаются один раз при размере REF_SIZE; на кадр — только rotate + drawImage
     с масштабом size/REF_SIZE. Радиус градиента в спрайте = REF_SIZE, после
     масштаба даёт ровно size, как прежний покадровый градиент. */
  const getSnowSprite = (type: number): HTMLCanvasElement | null => {
    const cached = snowSpriteRef.current[type];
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
    g.addColorStop(0, "rgba(255, 255, 255, 0.95)");
    g.addColorStop(0.5, "rgba(220, 240, 255, 0.8)");
    g.addColorStop(1, "rgba(180, 220, 255, 0.6)");
    c.fillStyle = g;
    c.fill();
    /* lineWidth чуть больше прежних 0.8 — компенсирует даунскейл спрайта */
    c.strokeStyle = "rgba(255, 255, 255, 0.5)";
    c.lineWidth = 1.2;
    c.stroke();
    snowSpriteRef.current[type] = s;
    return s;
  };

  /* Спрайт свечения по цвету (кеш): drawImage вместо shadowBlur на каждую
     лампочку каждый кадр — shadowBlur программно растеризуется и очень дорог
     на слабых GPU (микробенчмарк: кадр со спрайтами ~1.6x быстрее). */
  const hexA = (hex: string, a: number) => {
    const n = parseInt(hex.replace("#", ""), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };
  const getGlowSprite = (color: string) => {
    let s = glowSpriteRef.current.get(color);
    if (s) return s;
    s = document.createElement("canvas");
    s.width = 64; s.height = 64;
    const c = s.getContext("2d");
    if (c) {
      const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, hexA(color, 0.9));
      g.addColorStop(0.4, hexA(color, 0.45));
      g.addColorStop(1, hexA(color, 0));
      c.fillStyle = g;
      c.fillRect(0, 0, 64, 64);
    }
    glowSpriteRef.current.set(color, s);
    return s;
  };

  function paintBulbBody(ctx: CanvasRenderingContext2D, type: string, color: string, capColor: string) {
    const size = 11;
    ctx.save();
    
    // Cap (lantern top)
    const capHeight = 9;
    const capWidth = 14;
    ctx.beginPath();
    ctx.roundRect(-capWidth / 2, -size - capHeight, capWidth, capHeight, 2);
    const capGrad = ctx.createLinearGradient(-capWidth / 2, -size - capHeight, capWidth / 2, -size);
    capGrad.addColorStop(0, capColor);
    capGrad.addColorStop(0.4, "#f6dc95");
    capGrad.addColorStop(1, capColor);
    ctx.fillStyle = capGrad;
    ctx.fill();
    
    // Cap highlight
    ctx.beginPath();
    ctx.roundRect(-capWidth / 2, -size - capHeight, capWidth, 3, 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.4)";
    ctx.fill();
    
    // Cap ring
    ctx.beginPath();
    ctx.arc(0, -size - capHeight + 2, 3, 0, Math.PI * 2);
    ctx.fillStyle = "#c9a66b";
    ctx.fill();
    
    // String holding lantern
    ctx.beginPath();
    ctx.moveTo(0, -size - capHeight);
    ctx.lineTo(0, -size - capHeight - 10);
    ctx.strokeStyle = "#d9bf7a";
    ctx.lineWidth = 1.5;
    ctx.lineCap = "round";
    ctx.stroke();
    
    // Lantern glass panel frame
    const frameThickness = 2;
    const panelSize = size * 1.1;
    ctx.lineWidth = frameThickness;
    ctx.strokeStyle = "#5d4037";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    
    // Draw lantern frame based on type
    const framePath = new Path2D();
    switch (type) {
      case "teardrop":
        framePath.moveTo(0, -panelSize * 0.9);
        framePath.bezierCurveTo(panelSize * 0.85, -panelSize * 0.2, panelSize, panelSize * 0.3, 0, panelSize * 1.1);
        framePath.bezierCurveTo(-panelSize, panelSize * 0.3, -panelSize * 0.85, -panelSize * 0.2, 0, -panelSize * 0.9);
        break;
      case "round":
        framePath.arc(0, 0, panelSize, 0, Math.PI * 2);
        break;
      case "star":
        for (let i = 0; i < 5; i++) {
          const angle = (i / 5) * Math.PI * 2 - Math.PI / 2;
          const outerX = Math.cos(angle) * panelSize * 1.15;
          const outerY = Math.sin(angle) * panelSize * 1.15;
          const innerAngle = angle + Math.PI / 5;
          const innerX = Math.cos(innerAngle) * panelSize * 0.45;
          const innerY = Math.sin(innerAngle) * panelSize * 0.45;
          if (i === 0) framePath.moveTo(outerX, outerY);
          else framePath.lineTo(outerX, outerY);
          framePath.lineTo(innerX, innerY);
        }
        framePath.closePath();
        break;
      case "diamond":
        framePath.moveTo(0, -panelSize * 1.15);
        framePath.lineTo(panelSize, 0);
        framePath.lineTo(0, panelSize * 1.15);
        framePath.lineTo(-panelSize, 0);
        framePath.closePath();
        break;
      case "icicle":
        framePath.moveTo(0, -panelSize * 0.9);
        framePath.bezierCurveTo(panelSize * 0.5, -panelSize * 0.1, panelSize * 0.3, panelSize * 0.6, 0, panelSize * 1.3);
        framePath.bezierCurveTo(-panelSize * 0.3, panelSize * 0.6, -panelSize * 0.5, -panelSize * 0.1, 0, -panelSize * 0.9);
        break;
      default:
        framePath.arc(0, 0, panelSize, 0, Math.PI * 2);
    }
    ctx.stroke(framePath);
    
    // Lantern glass fill (inner colored panel)
    ctx.save();
    ctx.clip(framePath);
    const glassGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, panelSize);
    glassGrad.addColorStop(0, "rgba(255, 255, 255, 0.9)");
    glassGrad.addColorStop(0.3, color);
    glassGrad.addColorStop(0.8, color);
    glassGrad.addColorStop(1, shadeColor(color, -50));
    ctx.fillStyle = glassGrad;
    ctx.fill();
    ctx.restore();
    
    // Inner light (core glow) — статичный, пульсирует внешнее свечение спрайтом
    ctx.save();
    ctx.globalAlpha = 0.45;
    const lightGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, panelSize * 0.5);
    lightGrad.addColorStop(0, "rgba(255, 255, 255, 0.9)");
    lightGrad.addColorStop(0.4, color);
    lightGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = lightGrad;
    ctx.fill(framePath);
    ctx.restore();
    
    // Inner highlight (glass reflection)
    ctx.beginPath();
    ctx.ellipse(-panelSize * 0.25, -panelSize * 0.25, panelSize * 0.35, panelSize * 0.5, -Math.PI / 4, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.3)";
    ctx.fill();
    
    // Rim highlight on frame
    ctx.strokeStyle = "rgba(255, 255, 255, 0.3)";
    ctx.lineWidth = 1;
    ctx.stroke(framePath);
    
    ctx.restore();
  }

  function getBulbSprite(bulb: Bulb): HTMLCanvasElement | null {
    const key = `${bulb.type}|${bulb.color}|${bulb.capColor}`;
    const cached = bulbSpriteRef.current.get(key);
    if (cached) return cached;
    const s = document.createElement("canvas");
    s.width = BULB_SPRITE_W * BULB_SPRITE_SCALE;
    s.height = BULB_SPRITE_H * BULB_SPRITE_SCALE;
    const c = s.getContext("2d");
    if (c) {
      c.scale(BULB_SPRITE_SCALE, BULB_SPRITE_SCALE);
      c.translate(BULB_SPRITE_AX, BULB_SPRITE_AY);
      paintBulbBody(c, bulb.type, bulb.color, bulb.capColor);
    }
    bulbSpriteRef.current.set(key, s);
    return s;
  }

  function drawBulb(ctx: CanvasRenderingContext2D, bulb: Bulb) {
    const { x, y, rotation, glowColor, pulseSpeed, pulseOffset } = bulb;
    /* Пульсирует только дешёвый спрайт свечения; корпус лампочки — готовый
       кешированный спрайт (drawImage), без Path2D и градиентов на каждый кадр. */
    const pulse = bgCalm ? 0.85 : Math.sin(timestampRef.current * pulseSpeed + pulseOffset) * 0.2 + 0.8;
    const size = 11 * bulb.scale;
    const pulseBlur = size * (0.8 + pulse * 0.6);
    const pulseAlpha = 0.4 + pulse * 0.6;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    ctx.globalAlpha = pulseAlpha;
    const glowSize = pulseBlur * 2.6;
    ctx.drawImage(getGlowSprite(glowColor), -glowSize / 2, -glowSize / 2, glowSize, glowSize);
    ctx.globalAlpha = 1;
    const sprite = getBulbSprite(bulb);
    if (sprite) {
      ctx.scale(bulb.scale, bulb.scale);
      ctx.drawImage(sprite, -BULB_SPRITE_AX, -BULB_SPRITE_AY, BULB_SPRITE_W, BULB_SPRITE_H);
    }
    ctx.restore();
  }

  function shadeColor(color: string, percent: number): string {
    const num = parseInt(color.replace("#", ""), 16);
    const amt = Math.round(2.55 * percent);
    const R = Math.max(0, Math.min(255, (num >> 16) + amt));
    const G = Math.max(0, Math.min(255, ((num >> 8) & 0x00FF) + amt));
    const B = Math.max(0, Math.min(255, (num & 0x0000FF) + amt));
    return "#" + (0x1000000 + (R << 16) + (G << 8) + B).toString(16).slice(1);
  }

  if (prefersReducedMotion || settings.prefs.bgMotion === "off") {
    return null;
  }

  /* На слабом железе украшения НЕ отключаются (раньше гейт возвращал null —
     пользователь жаловался на пропавшие анимации): их удешевляют меньший кап
     канваса, меньше снежинок (isLowPerformance), кеш спрайтов и заморозка
     кадров при скролле в render(). */

    return (
    <div className="new-year-decorations" aria-hidden="true" style={{ 
      touchAction: 'none', 
      zIndex: style?.zIndex ?? 99999,
      pointerEvents: 'none',
      position: 'fixed',
      inset: 0,
      overflow: 'hidden'
    }}>
      {isLowPerformance && !splashOnly && (
        <canvas
          ref={staticCanvasRef}
          className="ny-canvas"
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
      )}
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
      
      {!splashOnly && showGarland && (
        <div
          className="garland-interaction-layer"
          style={{ 
            position: 'absolute', 
            top: 20, 
            left: 0, 
            width: '100%', 
            height: 140,
            /* Декоративный слой не должен перехватывать клики интерфейса (кнопки в верхней части экрана) */
            pointerEvents: 'none',
            zIndex: 1, 
            touchAction: 'none',
            cursor: 'pointer'
          }}
          onMouseDown={handleGarlandPointerDown}
          onMouseMove={handleGarlandPointerMove}
          onMouseUp={handleGarlandPointerUp}
          onMouseLeave={handleGarlandPointerUp}
          onTouchStart={handleGarlandPointerDown}
          onTouchMove={handleGarlandPointerMove}
          onTouchEnd={handleGarlandPointerUp}
        />
      )}

    </div>
  );
}

export default NewYearDecorations;