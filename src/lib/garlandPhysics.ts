export interface GarlandPoint {
  x: number;
  y: number;
  vy: number;
  fixed: boolean;
  targetY: number;
}

export interface GarlandInteraction {
  x: number;
  y: number;
  active: boolean;
}

export interface GarlandImpulse {
  x: number;
  y: number;
  force: number;
  radius: number;
}

export interface StepGarlandOptions {
  width: number;
  deltaTime: number;
  interaction?: GarlandInteraction | null;
  impulse?: GarlandImpulse | null;
  splashOnly?: boolean;
  calm?: boolean;
}

export const GARLAND_MAX_OFFSET = 28;
const POINTER_RADIUS = 220;
const POINTER_FORCE = 0.75;

/* Узлы гирлянды колеблются только по вертикали: X жёстко привязан к шагу сетки,
   а отклонение ограничено, поэтому указатель не может разорвать/унести ветвь. */
export function stepGarland(points: GarlandPoint[], options: StepGarlandOptions): void {
  if (options.splashOnly || options.calm || points.length < 2) return;

  const { width, deltaTime, interaction, impulse } = options;
  const count = points.length;
  const spacing = width / (count - 1);
  const dt = Math.min(Math.max(deltaTime, 0), 1);
  const pointer = interaction?.active ? interaction : null;

  for (let i = 0; i < count; i++) {
    points[i].x = i * spacing;
  }

  for (let iter = 0; iter < 5; iter++) {
    for (let i = 1; i < count - 1; i++) {
      const left = points[i - 1];
      const right = points[i + 1];
      const current = points[i];

      let forceY = (current.targetY - current.y) * 0.1;
      forceY += (left.y + right.y - 2 * current.y) * 0.06;

      if (pointer) {
        const dist = Math.hypot(current.x - pointer.x, current.y - pointer.y);
        if (dist < POINTER_RADIUS && dist > 0) {
          forceY += ((POINTER_RADIUS - dist) / POINTER_RADIUS) * POINTER_FORCE;
        }
      }

      if (impulse && impulse.force > 0) {
        const dist = Math.hypot(current.x - impulse.x, current.y - impulse.y);
        if (dist < impulse.radius && dist > 0) {
          forceY += impulse.force * (1 - dist / impulse.radius) * 0.08;
        }
      }

      current.vy = (current.vy + forceY) * 0.86;
      current.y += current.vy * dt;

      if (!Number.isFinite(current.y)) {
        current.y = current.targetY;
        current.vy = 0;
      }
      const minY = current.targetY - GARLAND_MAX_OFFSET;
      const maxY = current.targetY + GARLAND_MAX_OFFSET;
      if (current.y < minY) {
        current.y = minY;
        current.vy = 0;
      } else if (current.y > maxY) {
        current.y = maxY;
        current.vy = 0;
      }
      current.vy = Math.max(-12, Math.min(12, current.vy));
    }
  }
}
