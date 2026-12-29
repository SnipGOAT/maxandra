/** Флаги сезонного оформления. Чтобы убрать новогодние атрибуты — достаточно
 *  выставить VITE_NEW_YEAR=0 при сборке (или поменять значение по умолчанию). */
export function readNewYearFlag(env: Record<string, string | undefined> | undefined): boolean {
  const raw = String(env?.VITE_NEW_YEAR ?? "1").trim().toLowerCase();
  return raw !== "0" && raw !== "false" && raw !== "off" && raw !== "no";
}

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;

/** Анимированный фон (LiquidBackground, обои) работает независимо от этого флага. */
export const NEW_YEAR_DECORATIONS_ENABLED = readNewYearFlag(env);
