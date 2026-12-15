/**
 * Запечённые спрайты волн жидкого фона (фаза A1 в docs/PERFORMANCE_PLAN.md).
 *
 * Раньше каждая волна была CSS radial-gradient + filter: blur(18px) +
 * mix-blend-mode: screen, и GPU перерастеризовывал их каждый кадр
 * drift-анимации (под всеми стеклянными панелями с backdrop-filter).
 * Теперь градиент один раз рендерится в canvas 256x256 и раздаётся как
 * dataURL: в CSS остаются только transform-анимации спрайтов — дешёвая
 * композиция без покадровых blur/blend.
 */

const SPRITE_SIZE = 256;

/** Кеш спрайтов по ключу `${color}|${fx}|${fy}` — смена темы туда-обратно мгновенна. */
const spriteCache = new Map<string, string>();

/** Парсит hex-цвет темы (#rgb / #rrggbb) в компоненты; null для всего прочего. */
export function parseHexColor(raw: string): { r: number; g: number; b: number } | null {
  const hex = raw.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    return {
      r: parseInt(hex[0] + hex[0], 16),
      g: parseInt(hex[1] + hex[1], 16),
      b: parseInt(hex[2] + hex[2], 16),
    };
  }
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
    };
  }
  return null;
}

function rgba(c: { r: number; g: number; b: number }, alpha: number): string {
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`;
}

/**
 * Спрайт одной волны: радиальный градиент от центра (fx, fy — доли размера
 * спрайта, как `circle at 40% 40%` в старом CSS) с альфой ~0.9 в центре
 * к полной прозрачности на 70% радиуса.
 *
 * Радиус градиента — до дальнего угла спрайта (как дефолтный farthest-corner
 * у CSS radial-gradient). Старый стоп был 55% того же радиуса, но поверх
 * лежал blur(18px), размазывавший край наружу; 70% без blur даёт тот же
 * видимый размер пятна, а мягкость края зашита в сам градиент.
 *
 * Возвращает null, если цвет не распарсился или canvas недоступен
 * (тесты/jsdom) — тогда волна остаётся на CSS-фолбэке из .wave-a..d.
 */
export function getWaveSprite(color: string, fx: number, fy: number): string | null {
  const normalized = color.trim().toLowerCase();
  const key = `${normalized}|${fx}|${fy}`;
  const cached = spriteCache.get(key);
  if (cached) return cached;

  const rgb = parseHexColor(normalized);
  if (!rgb) return null;

  try {
    const canvas = document.createElement("canvas");
    canvas.width = SPRITE_SIZE;
    canvas.height = SPRITE_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const cx = fx * SPRITE_SIZE;
    const cy = fy * SPRITE_SIZE;
    const farthest = Math.max(
      Math.hypot(cx, cy),
      Math.hypot(SPRITE_SIZE - cx, cy),
      Math.hypot(cx, SPRITE_SIZE - cy),
      Math.hypot(SPRITE_SIZE - cx, SPRITE_SIZE - cy),
    );
    const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, farthest);
    gradient.addColorStop(0, rgba(rgb, 0.9));
    gradient.addColorStop(0.7, rgba(rgb, 0));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);

    const url = canvas.toDataURL("image/png");
    spriteCache.set(key, url);
    return url;
  } catch {
    return null;
  }
}
