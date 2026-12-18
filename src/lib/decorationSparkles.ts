export interface DecorationSpark {
  x: number;
  y: number;
  born: number;
  life: number;
  kind: "frost" | "ember";
}

export const SPARK_SLOTS = 6;

/* Кольцевой буфер искр Нового года: без массивов-аллокаций на кадр.
   Если свободных слотов нет — переиспользуем самый старый. */
export function addSpark(sparks: Array<DecorationSpark | null>, x: number, y: number, now: number, life = 420): void {
  let slot = 0;
  let oldestBorn = Number.POSITIVE_INFINITY;
  for (let i = 0; i < sparks.length; i++) {
    const spark = sparks[i];
    if (!spark) { slot = i; break; }
    if (spark.born < oldestBorn) {
      oldestBorn = spark.born;
      slot = i;
    }
  }
  sparks[slot] = { x, y, born: now, life, kind: slot % 3 === 0 ? "ember" : "frost" };
}

export function sparkOpacity(spark: DecorationSpark, now: number): number {
  const t = (now - spark.born) / spark.life;
  if (!Number.isFinite(t) || t < 0 || t >= 1) return 0;
  const remaining = 1 - t;
  return remaining * remaining;
}
