import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { motion } from "framer-motion";
import { useApp } from "../state/store";

interface Snowflake {
  id: number;
  x: number;
  y: number;
  size: number;
  speed: number;
  sway: number;
  swayOffset: number;
  opacity: number;
  rotation: number;
  rotationSpeed: number;
  delay: number;
  duration: number;
  vx: number;
  vy: number;
}

interface SnowParticle {
  id: number;
  x: number;
  y: number;
  size: number;
  vx: number;
  vy: number;
  opacity: number;
  settled: boolean;
}

interface GarlandPoint {
  x: number;
  y: number;
  vx: number;
  vy: number;
  fixed: boolean;
  targetY: number;
}

const DESKTOP_SNOWFLAKE_COUNT = 50;
const MOBILE_SNOWFLAKE_COUNT = 25;
const LOW_PERF_SNOWFLAKE_COUNT = 15;
const GARLAND_SEGMENTS = 24;
const GARLAND_BULBS = 12;
const SNOW_PARTICLE_COUNT = 150;
const MOBILE_SNOW_PARTICLE_COUNT = 60;

const SNOWFLAKE_CHARS = ["❄", "❅", "❆", "✻", "✼", "✽", "✾", "✿"];

const BULB_TYPES = [
  { name: "teardrop", weight: 3 },
  { name: "round", weight: 3 },
  { name: "star", weight: 2 },
  { name: "diamond", weight: 2 },
  { name: "icicle", weight: 2 },
];

const BULB_COLORS = [
  "#ff3333", "#ff6b33", "#ffcc33", "#66ff33", "#33ff99", "#33ffff", "#3366ff", "#9933ff", "#ff33cc", "#ff3366",
  "#ff9933", "#ccff33", "#33ff66", "#33ccff", "#6633ff", "#cc33ff", "#ff3399", "#ffffff", "#ffe66d", "#a8e6cf",
];

const CAP_COLORS = [
  "#8a6a26", "#9c7a2e", "#b88a2a", "#c9963a", "#d4a54a", "#e0b45a",
];

function getRandomBulbType() {
  const totalWeight = BULB_TYPES.reduce((sum, t) => sum + t.weight, 0);
  let random = Math.random() * totalWeight;
  for (const type of BULB_TYPES) {
    random -= type.weight;
    if (random <= 0) return type.name;
  }
  return "round";
}

export function NewYearDecorations({ splashOnly = false }: { splashOnly?: boolean }) {
  const { settings } = useApp();
  const [snowflakes, setSnowflakes] = useState<Snowflake[]>([]);
  const [snowParticles, setSnowParticles] = useState<SnowParticle[]>([]);
  const [garlandPoints, setGarlandPoints] = useState<GarlandPoint[]>([]);
  const [bulbTypes, setBulbTypes] = useState<string[]>([]);
  const [bulbColors, setBulbColors] = useState<string[]>([]);
  const [bulbPositions, setBulbPositions] = useState<{ x: number; y: number }[]>([]);
  const [capColors, setCapColors] = useState<string[]>([]);
  const [snowPileHeight, setSnowPileHeight] = useState<number>(0);
  const [windowSize, setWindowSize] = useState({ width: 0, height: 0 });
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [isLowPerformance, setIsLowPerformance] = useState(false);
  const [showGarland, setShowGarland] = useState(false);
  const [garlandInteraction, setGarlandInteraction] = useState<{ x: number; y: number; active: boolean } | null>(null);
  const [snowDrag, setSnowDrag] = useState<{ x: number; y: number; active: boolean } | null>(null);

  const animationFrameRef = useRef<number>(0);
  const lastTimeRef = useRef<number>(0);
  const snowPileHeightRef = useRef(0);
  const mousePosRef = useRef({ x: -9999, y: -9999 });
  const isInitializedRef = useRef(false);
  const garlandBaseYRef = useRef(0);
  const interactionForceRef = useRef<{ x: number; y: number; force: number; radius: number; decay: number } | null>(null);
  const renderTimeRef = useRef<number>(0);

  const maxSnowflakes = useMemo(() => {
    if (isLowPerformance) return LOW_PERF_SNOWFLAKE_COUNT;
    return isMobile ? MOBILE_SNOWFLAKE_COUNT : DESKTOP_SNOWFLAKE_COUNT;
  }, [isMobile, isLowPerformance]);

  const maxSnowParticles = useMemo(() => isMobile ? MOBILE_SNOW_PARTICLE_COUNT : SNOW_PARTICLE_COUNT, [isMobile]);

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
      setIsMobile(w < 768);
      setIsLowPerformance(w < 768 || navigator.hardwareConcurrency <= 4 || w < 480);
      if (!isMobile) setShowGarland(true);
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const createSnowflake = useCallback((id: number, width: number, height: number): Snowflake => {
    const duration = Math.random() * 8 + 10;
    return {
      id,
      x: Math.random() * width,
      y: Math.random() * -height,
      size: Math.random() * 8 + 6,
      speed: Math.random() * 0.8 + 0.4,
      sway: Math.random() * 0.5 + 0.2,
      swayOffset: Math.random() * Math.PI * 2,
      opacity: Math.random() * 0.6 + 0.3,
      rotation: Math.random() * Math.PI * 2,
      rotationSpeed: (Math.random() - 0.5) * 0.02,
      delay: Math.random() * duration * -1,
      duration,
      vx: 0,
      vy: 0,
    };
  }, []);

  const createSnowParticle = useCallback((id: number, width: number, height: number): SnowParticle => ({
    id,
    x: Math.random() * width,
    y: Math.random() * height * 0.3 + height * 0.7,
    size: Math.random() * 6 + 4,
    vx: 0,
    vy: 0,
    opacity: Math.random() * 0.5 + 0.3,
    settled: false,
  }), []);

  const createGarland = useCallback((width: number): GarlandPoint[] => {
    const points: GarlandPoint[] = [];
    const segmentLength = width / (GARLAND_SEGMENTS - 1);
    const baseY = 80;
    garlandBaseYRef.current = baseY;

    for (let i = 0; i < GARLAND_SEGMENTS; i++) {
      const progress = i / (GARLAND_SEGMENTS - 1);
      const sag = Math.sin(progress * Math.PI) * 25;
      points.push({
        x: i * segmentLength,
        y: baseY + sag,
        vx: 0,
        vy: 0,
        fixed: i === 0 || i === GARLAND_SEGMENTS - 1,
        targetY: baseY + sag,
      });
    }
    return points;
  }, []);

  const initializeDecorations = useCallback(() => {
    if (isInitializedRef.current) return;
    const { width, height } = windowSize;
    if (width === 0 || height === 0) return;

    const newSnowflakes = Array.from({ length: maxSnowflakes }, (_, i) => createSnowflake(i, width, height));

    if (!splashOnly) {
      const newSnowParticles = Array.from({ length: maxSnowParticles }, (_, i) => createSnowParticle(i, width, height));
      const newGarland = createGarland(width);
      const newBulbTypes = Array.from({ length: GARLAND_BULBS }, () => getRandomBulbType());
      const newBulbColors = Array.from({ length: GARLAND_BULBS }, () => BULB_COLORS[Math.floor(Math.random() * BULB_COLORS.length)]);
      const newCapColors = Array.from({ length: GARLAND_BULBS }, () => CAP_COLORS[Math.floor(Math.random() * CAP_COLORS.length)]);

      const bulbSpacing = width / (GARLAND_BULBS + 1);
      const newBulbPositions = Array.from({ length: GARLAND_BULBS }, (_, i) => ({
        x: (i + 1) * bulbSpacing,
        y: 80 + Math.sin(((i + 1) / (GARLAND_BULBS + 1)) * Math.PI) * 25,
      }));

      setSnowParticles(newSnowParticles);
      setGarlandPoints(newGarland);
      setBulbTypes(newBulbTypes);
      setBulbColors(newBulbColors);
      setBulbPositions(newBulbPositions);
      setCapColors(newCapColors);
      snowPileHeightRef.current = 0;
    }

    setSnowflakes(newSnowflakes);
    isInitializedRef.current = true;
  }, [windowSize, maxSnowflakes, maxSnowParticles, createSnowflake, createSnowParticle, createGarland, splashOnly]);

  useEffect(() => {
    initializeDecorations();
  }, [initializeDecorations]);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      mousePosRef.current = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener("mousemove", handleMouseMove);
    return () => window.removeEventListener("mousemove", handleMouseMove);
  }, []);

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

    setSnowParticles(prev => prev.map(p => {
      if (!p.settled) return p;
      const dist = Math.hypot(p.x - clientX, p.y - clientY);
      if (dist < 120) {
        const force = (120 - dist) / 120 * 20;
        const angle = Math.atan2(p.y - clientY, p.x - clientX);
        return {
          ...p,
          vx: p.vx + Math.cos(angle) * force,
          vy: p.vy + Math.sin(angle) * force - 5,
          settled: false,
        };
      }
      return p;
    }));

    interactionForceRef.current = {
      x: clientX,
      y: clientY,
      force: 25,
      radius: 180,
      decay: 0.92,
    };

    setSnowDrag({ x: clientX, y: clientY, active: true });
  }, [snowDrag, splashOnly]);

  const handleSnowDragEnd = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    if (splashOnly) return;
    e.stopPropagation();
    setSnowDrag(null);
    interactionForceRef.current = null;
  }, [splashOnly]);

  useEffect(() => {
    if (prefersReducedMotion || settings.prefs.bgMotion === "off") return;

    const animate = (timestamp: number) => {
      const deltaTime = Math.min((timestamp - lastTimeRef.current) / 16.67, 3);
      lastTimeRef.current = timestamp;

      const { width, height } = windowSize;
      if (width === 0 || height === 0) {
        animationFrameRef.current = requestAnimationFrame(animate);
        return;
      }

      setSnowflakes(prev => prev.map(flake => {
        let newY = flake.y + flake.speed * deltaTime;
        let newX = flake.x + Math.sin((timestamp * 0.001 + flake.swayOffset) * flake.sway) * 0.5 * deltaTime;
        let newRotation = flake.rotation + flake.rotationSpeed * deltaTime;

        const mouseDist = Math.hypot(mousePosRef.current.x - newX, mousePosRef.current.y - newY);
        if (mouseDist < 100 && mouseDist > 0) {
          const force = (100 - mouseDist) / 100 * 2;
          const angle = Math.atan2(newY - mousePosRef.current.y, newX - mousePosRef.current.x);
          newX += Math.cos(angle) * force * deltaTime;
          newY += Math.sin(angle) * force * deltaTime;
        }

        if (newY > height + 20) {
          newY = -20;
          newX = Math.random() * width;
          newRotation = Math.random() * Math.PI * 2;
        }

        if (newX < -20) newX = width + 20;
        if (newX > width + 20) newX = -20;

        return { ...flake, x: newX, y: newY, rotation: newRotation };
      }));

      if (!splashOnly) {
        setSnowParticles(prev => {
          const newParticles = prev.map(p => {
            if (p.settled) {
              let newVx = p.vx * 0.94;
              let newVy = p.vy * 0.94;
              let newX = p.x + newVx * deltaTime;
              let newY = p.y + newVy * deltaTime;

              const groundY = height - snowPileHeightRef.current;
              if (newY > groundY - p.size) {
                newY = groundY - p.size;
                newVy = -newVy * 0.2;
                newVx *= 0.7;
                if (Math.abs(newVy) < 0.5 && Math.abs(newVx) < 0.5) {
                  newVx = 0;
                  newVy = 0;
                }
              }

              const mouseDist = Math.hypot(mousePosRef.current.x - newX, mousePosRef.current.y - newY);
              if (mouseDist < 80 && mouseDist > 0) {
                const force = (80 - mouseDist) / 80 * 5;
                const angle = Math.atan2(newY - mousePosRef.current.y, newX - mousePosRef.current.x);
                newVx += Math.cos(angle) * force * deltaTime;
                newVy += Math.sin(angle) * force * deltaTime;
              }

              if (interactionForceRef.current) {
                const f = interactionForceRef.current;
                const dist = Math.hypot(f.x - newX, f.y - newY);
                if (dist < f.radius && dist > 0) {
                  const force = f.force * (1 - dist / f.radius) * deltaTime;
                  const angle = Math.atan2(newY - f.y, newX - f.x);
                  newVx += Math.cos(angle) * force;
                  newVy += Math.sin(angle) * force;
                }
              }

              return { ...p, x: newX, y: newY, vx: newVx, vy: newVy };
            } else {
              let newY = p.y + 2 * deltaTime;
              let newX = p.x + (Math.random() - 0.5) * 0.5 * deltaTime;

              const groundY = height - snowPileHeightRef.current;
              if (newY > groundY - p.size) {
                newY = groundY - p.size;
                return { ...p, x: newX, y: newY, settled: true, vx: (Math.random() - 0.5) * 2, vy: 0 };
              }

              return { ...p, x: newX, y: newY };
            }
          });

          if (interactionForceRef.current) {
            interactionForceRef.current = {
              ...interactionForceRef.current,
              force: interactionForceRef.current.force * interactionForceRef.current.decay,
            };
            if (interactionForceRef.current.force < 0.5) {
              interactionForceRef.current = null;
            }
          }

          return newParticles;
        });

        setGarlandPoints(prev => {
          const points = [...prev];
          const k = 0.12;
          const damping = 0.88;
          const gravity = 0.4;
          const tension = 0.08;

          const interaction = garlandInteraction;

          for (let iter = 0; iter < 4; iter++) {
            for (let i = 1; i < points.length - 1; i++) {
              const left = points[i - 1];
              const right = points[i + 1];
              const current = points[i];

              let forceY = (current.targetY - current.y) * k;
              forceY += (left.y + right.y - 2 * current.y) * tension;
              forceY += gravity;

              if (interaction?.active) {
                const mouseDist = Math.hypot(interaction.x - current.x, interaction.y - current.y);
                if (mouseDist < 200 && mouseDist > 0) {
                  const force = (200 - mouseDist) / 200 * 12;
                  const angle = Math.atan2(current.y - interaction.y, current.x - interaction.x);
                  forceY += Math.sin(angle) * force;
                  current.vx += Math.cos(angle) * force * 0.4;
                }
              }

              if (interactionForceRef.current) {
                const f = interactionForceRef.current;
                const dist = Math.hypot(f.x - current.x, f.y - current.y);
                if (dist < f.radius && dist > 0) {
                  const force = f.force * (1 - dist / f.radius) * 0.5;
                  const angle = Math.atan2(current.y - f.y, current.x - f.x);
                  forceY += Math.sin(angle) * force;
                  current.vx += Math.cos(angle) * force * 0.3;
                }
              }

              current.vy += forceY;
              current.vy *= damping;
              current.vx *= damping;
              current.y += current.vy * deltaTime;
              current.x += current.vx * deltaTime;
            }
          }

          points[0].x = 0;
          points[0].y = garlandBaseYRef.current;
          points[points.length - 1].x = width;
          points[points.length - 1].y = garlandBaseYRef.current;

          return points;
        });

        const totalSnowVolume = snowParticles.filter(p => p.settled).length * 0.4;
        snowPileHeightRef.current = Math.min(snowPileHeightRef.current + 0.015 * deltaTime + totalSnowVolume * 0.001, height * 0.3);
        setSnowPileHeight(snowPileHeightRef.current);
        renderTimeRef.current = timestamp;
      }

      animationFrameRef.current = requestAnimationFrame(animate);
    };

    lastTimeRef.current = performance.now();
    animationFrameRef.current = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(animationFrameRef.current);
    };
  }, [windowSize, prefersReducedMotion, settings.prefs.bgMotion, splashOnly, snowParticles.length]);

  if (prefersReducedMotion || settings.prefs.bgMotion === "off") {
    return null;
  }

  const getBulbPath = (type: string, size: number) => {
    const s = size;
    switch (type) {
      case "teardrop":
        return `M0,${-s} Q${s * 0.8},${-s * 0.3} ${s},${s * 0.5} Q0,${s * 1.3} ${-s},${s * 0.5} Q${-s * 0.8},${-s * 0.3} 0,${-s}`;
      case "round":
        return `M0,${-s} A${s},${s} 0 1,1 0,${s} A${s},${s} 0 1,1 0,${-s}`;
      case "star":
        return `M0,${-s * 1.2} L${s * 0.3},${-s * 0.3} L${s * 1.2},${-s * 0.2} L${s * 0.5},${s * 0.3} L${s * 0.7},${s * 1.2} L0,${s * 0.6} L${-s * 0.7},${s * 1.2} L${-s * 0.5},${s * 0.3} L${-s * 1.2},${-s * 0.2} L${-s * 0.3},${-s * 0.3} Z`;
      case "diamond":
        return `M0,${-s * 1.1} L${s},0 L0,${s * 1.1} L${-s},0 Z`;
      case "icicle":
        return `M0,${-s} Q${s * 0.5},${-s * 0.2} ${s * 0.3},${s * 0.8} L0,${s * 1.5} L${-s * 0.3},${s * 0.8} Q${-s * 0.5},${-s * 0.2} 0,${-s}`;
      default:
        return `M0,${-s} A${s},${s} 0 1,1 0,${s} A${s},${s} 0 1,1 0,${-s}`;
    }
  };

  return (
    <div className="new-year-decorations" aria-hidden="true" style={{ touchAction: 'none', zIndex: 0, pointerEvents: 'none' }}>
      <div className="snowflakes-layer" style={{ pointerEvents: "none", zIndex: 0 }}>
        {snowflakes.map((flake) => (
          <span
            key={flake.id}
            className="snowflake"
            style={{
              left: flake.x,
              top: flake.y,
              fontSize: flake.size,
              opacity: flake.opacity,
              transform: `rotate(${flake.rotation}rad)`,
              animation: `snowflake-fall ${flake.duration}s linear ${flake.delay}s infinite`,
              willChange: "transform, opacity",
            }}
          >
            {SNOWFLAKE_CHARS[flake.id % SNOWFLAKE_CHARS.length]}
          </span>
        ))}
      </div>

      {!splashOnly && showGarland && (
        <div
          className="garland-svg"
          style={{ position: 'absolute', top: 20, left: 0, width: '100%', height: 140, pointerEvents: 'auto', zIndex: 1, touchAction: 'none' }}
          onMouseDown={handleGarlandPointerDown}
          onMouseMove={handleGarlandPointerMove}
          onMouseUp={handleGarlandPointerUp}
          onMouseLeave={handleGarlandPointerUp}
          onTouchStart={handleGarlandPointerDown}
          onTouchMove={handleGarlandPointerMove}
          onTouchEnd={handleGarlandPointerUp}
        >
          <motion.svg
            style={{ width: '100%', height: '100%', pointerEvents: 'none' }}
            animate={{ y: garlandInteraction?.active ? -10 : 0 }}
            transition={{ type: "spring", stiffness: 300, damping: 20 }}
          >
            <defs>
              <linearGradient id="garland-wire" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#2d4a2d" />
                <stop offset="50%" stopColor="#1a3a1a" />
                <stop offset="100%" stopColor="#2d4a2d" />
              </linearGradient>
              <linearGradient id="garland-needles" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#3a5a3a" />
                <stop offset="100%" stopColor="#2d4a2d" />
              </linearGradient>
              <linearGradient id="bulb-cap" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="#8a6a26" /><stop offset=".45" stopColor="#f6dc95" /><stop offset="1" stopColor="#9c7a2e" />
              </linearGradient>
              <radialGradient id="bulb-highlight" cx="30%" cy="30%" r="60%">
                <stop offset="0" stopColor="rgba(255,255,255,0.3)" /><stop offset="1" stopColor="rgba(255,255,255,0)" />
              </radialGradient>
            </defs>
            
            <motion.path
              d={garlandPoints.length > 1
                ? `M${garlandPoints[0].x},${garlandPoints[0].y} ` +
                  garlandPoints.slice(1).map((p, i) => {
                    const prev = garlandPoints[i];
                    const cpX = (prev.x + p.x) / 2;
                    return `Q${cpX},${prev.y} ${p.x},${p.y}`;
                  }).join(' ')
                : ''
              }
              stroke="url(#garland-wire)"
              strokeWidth={3}
              fill="none"
              strokeLinecap="round"
              filter="drop-shadow(0 3px 6px rgba(0,0,0,0.4))"
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.5 }}
            />
            
            <path
              d={garlandPoints.length > 1
                ? `M${garlandPoints[0].x},${garlandPoints[0].y + 2} ` +
                  garlandPoints.slice(1).map((p, i) => {
                    const prev = garlandPoints[i];
                    const cpX = (prev.x + p.x) / 2;
                    return `Q${cpX},${prev.y + 2} ${p.x},${p.y + 2}`;
                  }).join(' ')
                : ''
              }
              stroke="url(#garland-needles)"
              strokeWidth={8}
              fill="none"
              strokeLinecap="round"
              opacity={0.6}
              filter="blur(1px)"
            />
            
            {bulbPositions.map((pos, i) => (
              <g key={i} transform={`translate(${pos.x}, ${pos.y})`} className="garland-bulb-wrapper" style={{ transformOrigin: 'center' }}>
                <rect x={-5} y={-12} width={10} height={6} rx={1} fill={capColors[i]} stroke="rgba(0,0,0,0.2)" strokeWidth="0.5" />
                <rect x={-5} y={-12} width={10} height={2.5} rx={1} fill="rgba(255,255,255,0.3)" />
                <motion.path
                  d={getBulbPath(bulbTypes[i], 10)}
                  fill={bulbColors[i]}
                  filter="drop-shadow(0 2px 4px rgba(0,0,0,0.3))"
                  className="garland-bulb"
                  style={{
                    animation: garlandInteraction?.active
                      ? `garland-bulb-pulse ${0.7 + i * 0.04}s ease-in-out infinite, garland-bulb-sway ${1.1 + i * 0.025}s ease-in-out infinite`
                      : 'none',
                    transformOrigin: 'center',
                  }}
                  whileHover={{ scale: 1.6, transition: { type: "spring", stiffness: 400, damping: 15 } }}
                />
                <path d={getBulbPath(bulbTypes[i], 10)} fill="url(#bulb-highlight)" />
                <path d={getBulbPath(bulbTypes[i], 10)} fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth={1} strokeLinejoin="round" />
              </g>
            ))}
            
            {garlandPoints.slice(0, -1).map((point, i) => (
              <g key={`socket-${i}`} transform={`translate(${point.x}, ${point.y})`}>
                <rect x={-4} y={-2} width={8} height={6} rx={1} fill="#1a2a1a" stroke="#3a4a3a" strokeWidth={0.5} />
                <circle cx={0} cy={1} r={2} fill="#0d1a0d" />
              </g>
            ))}
          </motion.svg>
        </div>
      )}

      {!splashOnly && (
        <div
          className="snow-pile"
          style={{ height: Math.max(snowPileHeight, 1), pointerEvents: 'auto', touchAction: 'none', zIndex: 2 }}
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