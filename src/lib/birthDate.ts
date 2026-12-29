import { getLanguage, translate as __t } from "./i18n";
/* Дата рождения: хранение в формате YYYY-MM-DD, форматирование для профиля и
   параметры отображения в Настройках (полная дата / день и месяц / возраст / скрыть). */
export type BirthDateDisplay = "full" | "dayMonth" | "age" | "hidden";

export const BIRTH_DATE_DISPLAY_OPTIONS: Array<[BirthDateDisplay, string]> = [
  ["full", "Полная дата"],
  ["dayMonth", "День и месяц"],
  ["age", "Возраст"],
  ["hidden", "Скрыть"],
];

const MONTHS_GENITIVE = [
  "января", "февраля", "марта", "апреля", "мая", "июня",
  "июля", "августа", "сентября", "октября", "ноября", "декабря",
];
const MONTHS_EN = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export interface ParsedBirthDate { year: number; month: number; day: number }

export function parseBirthDate(value: string | null | undefined): ParsedBirthDate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!m) return null;
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  return { year, month, day };
}

/** Проверка даты рождения: реальная дата, не раньше 1900-01-01 и не в будущем. */
export function isValidBirthDate(value: string | null | undefined): boolean {
  if (!value) return false;
  const p = parseBirthDate(value);
  if (!p || p.year < 1900) return false;
  const dt = new Date(Date.UTC(p.year, p.month - 1, p.day));
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return dt.getTime() <= today;
}

export function pluralYears(n: number): string {
  if (getLanguage() === "en") return Math.abs(n) === 1 ? "year" : "years";
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return __t("лет");
  if (last === 1) return __t("год");
  if (last >= 2 && last <= 4) return __t("года");
  return __t("лет");
}

export function calculateAge(value: string | null | undefined, now = new Date()): number | null {
  const p = parseBirthDate(value);
  if (!p) return null;
  let age = now.getFullYear() - p.year;
  const beforeBirthday = now.getMonth() + 1 < p.month || (now.getMonth() + 1 === p.month && now.getDate() < p.day);
  if (beforeBirthday) age -= 1;
  return age >= 0 ? age : null;
}

export function formatBirthDate(value: string | null | undefined, mode: BirthDateDisplay, now = new Date()): string | null {
  if (!value || mode === "hidden") return null;
  const p = parseBirthDate(value);
  if (!p) return null;
  if (mode === "age") {
    const age = calculateAge(value, now);
    return age == null ? null : `${age} ${pluralYears(age)}`;
  }
  if (mode === "dayMonth") return getLanguage() === "en"
    ? `${MONTHS_EN[p.month - 1]} ${p.day}`
    : `${p.day} ${MONTHS_GENITIVE[p.month - 1]}`;
  /* Полная дата с годом: рядом в скобках показываем возраст. Для dayMonth/age/hidden
     возраст отдельно не добавляется (приватность: без года возраст не раскрываем). */
  const age = calculateAge(value, now);
  const full = getLanguage() === "en"
    ? `${MONTHS_EN[p.month - 1]} ${p.day}, ${p.year}`
    : `${p.day} ${MONTHS_GENITIVE[p.month - 1]} ${p.year}`;
  if (age == null) return full;
  return getLanguage() === "en" ? `${full} (${age} ${pluralYears(age)} old)` : `${full} (${age} ${pluralYears(age)})`;
}

/** День рождения сегодня (29 февраля в невисокосный год празднуем 28 февраля). */
export function isBirthdayToday(value: string | null | undefined, now = new Date()): boolean {
  const p = parseBirthDate(value);
  if (!p) return false;
  const m = now.getMonth() + 1, d = now.getDate();
  if (p.month === m && p.day === d) return true;
  if (p.month === 2 && p.day === 29 && m === 2 && d === 28) {
    const y = now.getFullYear();
    return !((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0);
  }
  return false;
}
