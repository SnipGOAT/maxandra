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

const SNOWFLAKE_TYPES = 6;
const DESKTOP_SNOWFLAKE_COUNT = 70;
const MOBILE_SNOWFLAKE_COUNT = 40;
const LOW_PERF_SNOWFLAKE_COUNT = 25;
const GARLAND_SEGMENTS = 30;
const GARLAND_BULBS = 14;
const MAX_SNOW_BANK_HEIGHT = 90;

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
  const [snowflakes, setSnowflakes] = useState<Snowflake[]>([]);
  const [garlandPoints, setGarlandPoints] = useState<GarlandPoint[]>([]);
  const [bulbs, setBulbs] = useState<Bulb[]>([]);
  const [groundSnowHeight, setGroundSnowHeight] = useState(0);
  const [windowSize, setWindowSize] = useState({ width: 0, height: 0 });
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [isLowPerformance, setIsLowPerformance] = useState(false);
  const [showGarland, setShowGarland] = useState(false);
  const [decorationsEnabled, setDecorationsEnabled] = useState(true);
  const [garlandInteraction, setGarlandInteraction] = useState<{ x: number; y: number; active: boolean } | null>(null);
  const [snowDrag, setSnowDrag] = useState<{ x: number; y: number; active: boolean } | null>(null);
  const [mousePos, setMousePos] = useState({ x: -9999, y: -9999 });

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationFrameRef = useRef<number>(0);
  const lastTimeRef = useRef<number>(0);
  const timestampRef = useRef<number>(0);
  const garlandBaseYRef = useRef(0);
  const interactionForceRef = useRef<{ x: number; y: number; force: number; radius: number; decay: number } | null>(null);
  const snowflakeVerticesRef = useRef<number[][][]>([]);
  
  // Refs for render loop (avoid React batching delays)
  const snowflakesRef = useRef<Snowflake[]>([]);
  const groundSnowHeightRef = useRef(0);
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

  useEffect(() => {
    const handleResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      setWindowSize({ width: w, height: h });
      const wasMobile = isMobile;
      setIsMobile(w < 768);
      setIsLowPerformance(w < 768 || navigator.hardwareConcurrency <= 4 || w < 480);
      setShowGarland(decorationsEnabled);
      // Reset decorations when switching between mobile/desktop
      if (wasMobile !== (w < 768)) {
        setShowGarland(decorationsEnabled);
      }
      if (canvasRef.current) {
        canvasRef.current.width = w * window.devicePixelRatio;
        canvasRef.current.height = h * window.devicePixelRatio;
        canvasRef.current.style.width = w + "px";
        canvasRef.current.style.height = h + "px";
      }
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent | TouchEvent) => {
      const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
      const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
      setMousePos({ x: clientX, y: clientY });
      mousePosRef.current = { x: clientX, y: clientY };
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("touchmove", handleMouseMove, { passive: true });
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("touchmove", handleMouseMove);
    };
  }, []);

  const mousePosRef = useRef({ x: -9999, y: -9999 });
  useEffect(() => {
    mousePosRef.current = mousePos;
  }, [mousePos]);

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
      const bulbY = 70 + sag;
      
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

  const createGroundSnow = useCallback((width: number, height: number): number => {
    // Начинаем с 0 — снег накапливается по мере падения снежинок
    return 0;
  }, []);

  const initializeDecorations = useCallback(() => {
    const { width, height } = windowSize;
    if (width === 0 || height === 0) return;

    const newSnowflakes = Array.from({ length: maxSnowflakes }, (_, i) => createSnowflake(i, width, height));
    const newGarland = createGarland(width);
    const newBulbs = createBulbs(width, newGarland);
    const newGroundSnowHeight = createGroundSnow(width, height);
    const newGarlandNeedles = createGarlandNeedles(width, newGarland);

    // Pre-generate snowflake vertices
    snowflakeVerticesRef.current = newSnowflakes.map(flake => 
      generateSnowflakeVertices(flake.type, flake.size)
    );

    setSnowflakes(newSnowflakes);
    setGarlandPoints(newGarland);
    setBulbs(newBulbs);
    setGroundSnowHeight(newGroundSnowHeight);
    snowflakesRef.current = newSnowflakes;
    garlandPointsRef.current = newGarland;
    bulbsRef.current = newBulbs;
    garlandNeedlesRef.current = newGarlandNeedles;
    showGarlandRef.current = decorationsEnabled;
  }, [windowSize, maxSnowflakes, createSnowflake, createGarland, createBulbs, createGroundSnow, createGarlandNeedles]);


  useEffect(() => {
    initializeDecorations();
  }, [initializeDecorations]);

  const handleGarlandPointerDown = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    if (splashOnly) return;
    e.stopPropagation();
    e.preventDefault();
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
    setGarlandInteraction({ x: clientX, y: clientY, active: true });
  }, [splashOnly]);

  const handleGarlandPointerMove = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    if (!garlandInteraction?.active || splashOnly) return;
    e.stopPropagation();
    e.preventDefault();
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
    setGarlandInteraction({ x: clientX, y: clientY, active: true });
  }, [garlandInteraction, splashOnly]);

  const handleGarlandPointerUp = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    if (splashOnly) return;
    e.stopPropagation();
    setGarlandInteraction(null);
  }, [splashOnly]);

  const handleSnowDragStart = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    if (splashOnly) return;
    e.stopPropagation();
    e.preventDefault();
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
    setSnowDrag({ x: clientX, y: clientY, active: true });
  }, [splashOnly]);

  const handleSnowDragMove = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    if (!snowDrag?.active || splashOnly) return;
    e.stopPropagation();
    e.preventDefault();
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;

    interactionForceRef.current = {
      x: clientX,
      y: clientY,
      force: 30,
      radius: 200,
      decay: 0.9,
    };

    setSnowDrag({ x: clientX, y: clientY, active: true });
  }, [snowDrag, splashOnly]);

  const handleSnowDragEnd = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    if (splashOnly) return;
    e.stopPropagation();
    setSnowDrag(null);
    interactionForceRef.current = null;
  }, [splashOnly]);

  // Render loop for canvas - combines physics + drawing in single RAF
  useEffect(() => {
    if (prefersReducedMotion || settings.prefs.bgMotion === "off") return;
    
    const canvas = canvasRef.current;
    if (!canvas) return;
    
    const ctx = canvas.getContext("2d", { alpha: true, desynchronized: true });
    if (!ctx) return;
    
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = windowSize;
    
    const render = (timestamp: number) => {
      if (width === 0 || height === 0) {
        animationFrameRef.current = requestAnimationFrame(render);
        return;
      }
      
      // ===== PHYSICS UPDATE =====
      const deltaTime = Math.min((timestamp - lastTimeRef.current) / 16.67, 3);
      lastTimeRef.current = timestamp;
      timestampRef.current = timestamp;
      
      // Update snowflakes with physics
      const newSnowflakes = snowflakesRef.current.map((flake, index) => {
        let newY = flake.y + flake.speedY * deltaTime * 20;
        let newX = flake.x + flake.speedX * deltaTime * 20;
        let newAngle = flake.angle + flake.angleSpeed * deltaTime;
        
        // Sway motion
        newX += Math.sin((timestamp * 0.001 + flake.swayOffset) * flake.sway) * 0.8 * deltaTime;
        
        // Mouse interaction
        const mouseDist = Math.hypot(mousePosRef.current.x - newX, mousePosRef.current.y - newY);
        if (mouseDist < 120 && mouseDist > 0) {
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

        // Snowflake hits ground - accumulate into single snow bank
        const groundY = height - 10; // Ground level at bottom
        if (newY > groundY) {
          // Increase snow bank height by small amount per flake
          groundSnowHeightRef.current = Math.min(
            groundSnowHeightRef.current + flake.size * 0.05,
            MAX_SNOW_BANK_HEIGHT
          );
          // Respawn at top
          newY = -30;
          newX = Math.random() * width;
          newAngle = Math.random() * Math.PI * 2;
        }
        if (newX < -30) newX = width + 30;
        if (newX > width + 30) newX = -30;

        return { ...flake, x: newX, y: newY, angle: newAngle };
      });
      snowflakesRef.current = newSnowflakes;

      if (!splashOnly) {
        // Update garland physics
        const newGarlandPoints = garlandPointsRef.current.map(p => ({ ...p }));
        const k = 0.1;
        const damping = 0.86;
        const gravity = 0.35;
        const tension = 0.06;

        const interaction = garlandInteraction;

        for (let iter = 0; iter < 5; iter++) {
          for (let i = 1; i < newGarlandPoints.length - 1; i++) {
            const left = newGarlandPoints[i - 1];
            const right = newGarlandPoints[i + 1];
            const current = newGarlandPoints[i];

            let forceY = (current.targetY - current.y) * k;
            forceY += (left.y + right.y - 2 * current.y) * tension;
            forceY += gravity;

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
            current.y += current.vy * deltaTime;
            current.x += current.vx * deltaTime;
          }
        }

        newGarlandPoints[0].x = 0;
        newGarlandPoints[0].y = garlandBaseYRef.current;
        newGarlandPoints[newGarlandPoints.length - 1].x = width;
        newGarlandPoints[newGarlandPoints.length - 1].y = garlandBaseYRef.current;

        garlandPointsRef.current = newGarlandPoints;

        // Update bulbs
        const newBulbs = bulbsRef.current.map((bulb, i) => {
          const points = garlandPointsRef.current;
          if (!points || points.length === 0) return bulb;
          
          let closestPoint = points[0];
          let minDist = Infinity;
          for (const p of points) {
            const dist = Math.hypot(p.x - bulb.x, p.y - bulb.y);
            if (dist < minDist) {
              minDist = dist;
              closestPoint = p;
            }
          }
          
          const sway = Math.sin(timestamp * 0.002 + bulb.phase) * 0.15;
          const pulse = 1 + Math.sin(timestamp * 0.003 + bulb.phase * 1.5) * 0.08;
          
          return {
            ...bulb,
            x: closestPoint.x,
            y: closestPoint.y + 8,
            rotation: closestPoint.vx * 0.5 + sway,
            scale: pulse,
          };
        });
        bulbsRef.current = newBulbs;

        // Ground snow is static (particles rest on ground as piles),
        // no physics update needed here.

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
      
      // Draw snowflakes
      for (let i = 0; i < snowflakesRef.current.length; i++) {
        const flake = snowflakesRef.current[i];
        const vertices = snowflakeVerticesRef.current[i];
        if (!vertices) continue;
        
        ctx.save();
        ctx.translate(flake.x, flake.y);
        ctx.rotate(flake.angle);
        ctx.globalAlpha = Math.min(flake.opacity * 1.2, 0.95);
        
        // Glow effect - disabled on low-performance devices
        if (!isLowPerformance) {
          ctx.shadowColor = "rgba(255, 255, 255, 0.9)";
          ctx.shadowBlur = flake.size * 0.8;
        }
        
        ctx.beginPath();
        ctx.moveTo(vertices[0][0], vertices[0][1]);
        for (let j = 1; j < vertices.length; j++) {
          ctx.lineTo(vertices[j][0], vertices[j][1]);
        }
        ctx.closePath();
        
        // Gradient fill for snowflake
        const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, flake.size);
        gradient.addColorStop(0, "rgba(255, 255, 255, 0.95)");
        gradient.addColorStop(0.5, "rgba(220, 240, 255, 0.8)");
        gradient.addColorStop(1, "rgba(180, 220, 255, 0.6)");
        ctx.fillStyle = gradient;
        ctx.fill();
        
        // Subtle stroke
        ctx.strokeStyle = "rgba(255, 255, 255, 0.5)";
        ctx.lineWidth = 0.8;
        ctx.stroke();
        
        ctx.restore();
      }
      
      // Draw accumulated snow bank at bottom - straight white band that grows up
      if (groundSnowHeightRef.current > 0) {
        const groundY = height;
        const bankTop = groundY - groundSnowHeightRef.current;
        
        ctx.save();
        
        // Straight white band - solid color, straight top edge
        ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
        ctx.beginPath();
        ctx.moveTo(0, groundY);
        ctx.lineTo(width, groundY);
        ctx.lineTo(width, bankTop);
        ctx.lineTo(0, bankTop);
        ctx.closePath();
        ctx.fill();
        
        ctx.restore();
      }
      
      // Draw garland wire and needles
      if (showGarlandRef.current && garlandPointsRef.current.length > 1) {
        // Draw needles (behind wire)
        ctx.save();
        ctx.strokeStyle = "#2d4a2d";
        ctx.lineWidth = 10;
        ctx.lineCap = "round";
        ctx.globalAlpha = 0.5;
        ctx.filter = "blur(2px)";
        
        ctx.beginPath();
        ctx.moveTo(garlandPointsRef.current[0].x, garlandPointsRef.current[0].y + 3);
        for (let i = 1; i < garlandPointsRef.current.length; i++) {
          const prev = garlandPointsRef.current[i - 1];
          const curr = garlandPointsRef.current[i];
          const cpX = (prev.x + curr.x) / 2;
          ctx.quadraticCurveTo(cpX, prev.y + 3, curr.x, curr.y + 3);
        }
        ctx.stroke();
        ctx.restore();
        
        // Draw pine needles under wire (pine branch) - static pre-computed needles
        ctx.save();
        ctx.strokeStyle = "#2d7a3d";
        ctx.lineCap = "round";
        ctx.lineWidth = 2;
        ctx.globalAlpha = 0.9;
        
        for (const needle of garlandNeedlesRef.current) {
          ctx.beginPath();
          ctx.moveTo(needle.x, needle.y);
          ctx.lineTo(
            needle.x + Math.cos(needle.angle) * needle.length,
            needle.y + Math.sin(needle.angle) * needle.length
          );
          ctx.stroke();
        }
        ctx.restore();
        
        // Draw wire
        ctx.save();
        const wireGradient = ctx.createLinearGradient(0, garlandPointsRef.current[0].y, width, garlandPointsRef.current[garlandPointsRef.current.length - 1].y);
        wireGradient.addColorStop(0, "#1a3a1a");
        wireGradient.addColorStop(0.5, "#2d4a2d");
        wireGradient.addColorStop(1, "#1a3a1a");
        ctx.strokeStyle = wireGradient;
        ctx.lineWidth = 4;
        ctx.lineCap = "round";
        // Shadow disabled on low-performance devices
        if (!isLowPerformance) {
          ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
          ctx.shadowBlur = 6;
          ctx.shadowOffsetY = 3;
        }
        
        ctx.beginPath();
        ctx.moveTo(garlandPointsRef.current[0].x, garlandPointsRef.current[0].y);
        for (let i = 1; i < garlandPointsRef.current.length; i++) {
          const prev = garlandPointsRef.current[i - 1];
          const curr = garlandPointsRef.current[i];
          const cpX = (prev.x + curr.x) / 2;
          ctx.quadraticCurveTo(cpX, prev.y, curr.x, curr.y);
        }
        ctx.stroke();
        ctx.restore();
        
        // Draw sockets
        for (let i = 0; i < garlandPointsRef.current.length - 1; i += 2) {
          const point = garlandPointsRef.current[i];
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(point.x - 5, point.y - 3, 10, 8, 2);
          const socketGrad = ctx.createLinearGradient(point.x - 5, point.y - 3, point.x + 5, point.y + 5);
          socketGrad.addColorStop(0, "#0d1a0d");
          socketGrad.addColorStop(1, "#1a2a1a");
          ctx.fillStyle = socketGrad;
          ctx.fill();
          ctx.strokeStyle = "#3a4a3a";
          ctx.lineWidth = 1;
          ctx.stroke();
          
          // Socket hole
          ctx.beginPath();
          ctx.arc(point.x, point.y + 1, 2.5, 0, Math.PI * 2);
          ctx.fillStyle = "#051005";
          ctx.fill();
          ctx.restore();
        }
        
        // Draw bulbs
        for (const bulb of bulbsRef.current) {
          drawBulb(ctx, bulb);
        }
      }
      
      ctx.restore();
      animationFrameRef.current = requestAnimationFrame(render);
    };
    
    animationFrameRef.current = requestAnimationFrame(render);
    
    return () => {
      cancelAnimationFrame(animationFrameRef.current);
    };
  }, [snowflakes, groundSnowHeight, garlandPoints, bulbs, showGarland, windowSize, garlandNeedlesRef]);

  function drawBulb(ctx: CanvasRenderingContext2D, bulb: Bulb) {
    const size = 11 * bulb.scale;
    const { x, y, rotation, color, capColor, glowColor, type, phase, pulseSpeed, pulseOffset } = bulb;
    
    // Pulsing glow intensity (sin wave from 0.6 to 1.0)
    const pulse = Math.sin(timestampRef.current * pulseSpeed + pulseOffset) * 0.2 + 0.8;
    const pulseBlur = size * (0.8 + pulse * 0.6);
    const pulseAlpha = 0.4 + pulse * 0.6;
    
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    
    // Pulsing outer glow - reduced on low-performance devices
    if (!isLowPerformance) {
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = pulseBlur;
    } else {
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = pulseBlur * 0.5;
    }
    ctx.globalAlpha = pulseAlpha;
    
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
    
    // Pulsing inner light (core glow)
    ctx.save();
    ctx.globalAlpha = pulse * 0.8;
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

    return (
    <div className="new-year-decorations" aria-hidden="true" style={{ 
      touchAction: 'none', 
      zIndex: style?.zIndex ?? 99999,
      pointerEvents: 'none',
      position: 'fixed',
      inset: 0,
      overflow: 'hidden'
    }}>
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
            pointerEvents: 'auto', 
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

      {!splashOnly && (
        <div
          className="snow-pile-interaction"
          style={{ 
            position: 'fixed', 
            bottom: 0, 
            left: 0, 
            right: 0, 
            height: Math.max(windowSize.height * 0.3, 100), 
            pointerEvents: 'auto', 
            touchAction: 'none', 
            zIndex: 2,
            cursor: 'grab'
          }}
          onMouseDown={handleSnowDragStart}
          onMouseMove={handleSnowDragMove}
          onMouseUp={handleSnowDragEnd}
          onMouseLeave={handleSnowDragEnd}
          onTouchStart={handleSnowDragStart}
          onTouchMove={handleSnowDragMove}
          onTouchEnd={handleSnowDragEnd}
        />
      )}
    </div>
  );
}

export default NewYearDecorations;