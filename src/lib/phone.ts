/* Телефонные номера: определение страны по коду, нормализация в E.164 и форматирование. */
import { getLanguage } from "./i18n";

export interface PhoneCountry {
  iso: string;
  dial: string;
  ru: string;
  en: string;
  min: number;
  max: number;
}

/* Популярные направления; для остальных работает общее правило E.164. */
export const PHONE_COUNTRIES: PhoneCountry[] = [
  { iso: "RU", dial: "7", ru: "Россия", en: "Russia", min: 10, max: 10 },
  { iso: "KZ", dial: "7", ru: "Казахстан", en: "Kazakhstan", min: 10, max: 10 },
  { iso: "US", dial: "1", ru: "США / Канада", en: "United States / Canada", min: 10, max: 10 },
  { iso: "CN", dial: "86", ru: "Китай", en: "China", min: 11, max: 11 },
  { iso: "JP", dial: "81", ru: "Япония", en: "Japan", min: 10, max: 10 },
  { iso: "KR", dial: "82", ru: "Южная Корея", en: "South Korea", min: 9, max: 10 },
  { iso: "GB", dial: "44", ru: "Великобритания", en: "United Kingdom", min: 10, max: 10 },
  { iso: "DE", dial: "49", ru: "Германия", en: "Germany", min: 10, max: 11 },
  { iso: "FR", dial: "33", ru: "Франция", en: "France", min: 9, max: 9 },
  { iso: "IT", dial: "39", ru: "Италия", en: "Italy", min: 9, max: 10 },
  { iso: "ES", dial: "34", ru: "Испания", en: "Spain", min: 9, max: 9 },
  { iso: "TR", dial: "90", ru: "Турция", en: "Turkey", min: 10, max: 10 },
  { iso: "UA", dial: "380", ru: "Украина", en: "Ukraine", min: 9, max: 9 },
  { iso: "BY", dial: "375", ru: "Беларусь", en: "Belarus", min: 9, max: 9 },
  { iso: "UZ", dial: "998", ru: "Узбекистан", en: "Uzbekistan", min: 9, max: 9 },
  { iso: "KG", dial: "996", ru: "Кыргызстан", en: "Kyrgyzstan", min: 9, max: 9 },
  { iso: "TJ", dial: "992", ru: "Таджикистан", en: "Tajikistan", min: 9, max: 9 },
  { iso: "AM", dial: "374", ru: "Армения", en: "Armenia", min: 8, max: 8 },
  { iso: "AZ", dial: "994", ru: "Азербайджан", en: "Azerbaijan", min: 9, max: 9 },
  { iso: "GE", dial: "995", ru: "Грузия", en: "Georgia", min: 9, max: 9 },
  { iso: "MD", dial: "373", ru: "Молдова", en: "Moldova", min: 8, max: 8 },
  { iso: "IN", dial: "91", ru: "Индия", en: "India", min: 10, max: 10 },
  { iso: "BR", dial: "55", ru: "Бразилия", en: "Brazil", min: 10, max: 11 },
  { iso: "AU", dial: "61", ru: "Австралия", en: "Australia", min: 9, max: 9 },
  { iso: "ID", dial: "62", ru: "Индонезия", en: "Indonesia", min: 9, max: 12 },
  { iso: "VN", dial: "84", ru: "Вьетнам", en: "Vietnam", min: 9, max: 10 },
  { iso: "TH", dial: "66", ru: "Таиланд", en: "Thailand", min: 9, max: 9 },
  { iso: "SG", dial: "65", ru: "Сингапур", en: "Singapore", min: 8, max: 8 },
  { iso: "MY", dial: "60", ru: "Малайзия", en: "Malaysia", min: 9, max: 10 },
  { iso: "AE", dial: "971", ru: "ОАЭ", en: "UAE", min: 9, max: 9 },
  { iso: "IL", dial: "972", ru: "Израиль", en: "Israel", min: 9, max: 9 },
  { iso: "PL", dial: "48", ru: "Польша", en: "Poland", min: 9, max: 9 },
  { iso: "NL", dial: "31", ru: "Нидерланды", en: "Netherlands", min: 9, max: 9 },
  { iso: "SE", dial: "46", ru: "Швеция", en: "Sweden", min: 9, max: 9 },
  { iso: "NO", dial: "47", ru: "Норвегия", en: "Norway", min: 8, max: 8 },
  { iso: "FI", dial: "358", ru: "Финляндия", en: "Finland", min: 9, max: 9 },
  { iso: "DK", dial: "45", ru: "Дания", en: "Denmark", min: 8, max: 8 },
  { iso: "CZ", dial: "420", ru: "Чехия", en: "Czechia", min: 9, max: 9 },
  { iso: "GR", dial: "30", ru: "Греция", en: "Greece", min: 10, max: 10 },
  { iso: "PT", dial: "351", ru: "Португалия", en: "Portugal", min: 9, max: 9 },
  { iso: "RO", dial: "40", ru: "Румыния", en: "Romania", min: 9, max: 9 },
  { iso: "RS", dial: "381", ru: "Сербия", en: "Serbia", min: 9, max: 9 },
  { iso: "HU", dial: "36", ru: "Венгрия", en: "Hungary", min: 9, max: 9 },
  { iso: "AT", dial: "43", ru: "Австрия", en: "Austria", min: 10, max: 10 },
  { iso: "CH", dial: "41", ru: "Швейцария", en: "Switzerland", min: 9, max: 9 },
  { iso: "BE", dial: "32", ru: "Бельгия", en: "Belgium", min: 9, max: 9 },
  { iso: "IE", dial: "353", ru: "Ирландия", en: "Ireland", min: 9, max: 9 },
  { iso: "NZ", dial: "64", ru: "Новая Зеландия", en: "New Zealand", min: 9, max: 9 },
  { iso: "ZA", dial: "27", ru: "ЮАР", en: "South Africa", min: 9, max: 9 },
  { iso: "EG", dial: "20", ru: "Египет", en: "Egypt", min: 10, max: 10 },
  { iso: "SA", dial: "966", ru: "Саудовская Аравия", en: "Saudi Arabia", min: 9, max: 9 },
  { iso: "PK", dial: "92", ru: "Пакистан", en: "Pakistan", min: 10, max: 10 },
  { iso: "BD", dial: "880", ru: "Бангладеш", en: "Bangladesh", min: 10, max: 10 },
  { iso: "PH", dial: "63", ru: "Филиппины", en: "Philippines", min: 10, max: 10 },
  { iso: "MX", dial: "52", ru: "Мексика", en: "Mexico", min: 10, max: 10 },
  { iso: "AR", dial: "54", ru: "Аргентина", en: "Argentina", min: 10, max: 10 },
  { iso: "CL", dial: "56", ru: "Чили", en: "Chile", min: 9, max: 9 },
  { iso: "CO", dial: "57", ru: "Колумбия", en: "Colombia", min: 10, max: 10 },
  { iso: "PE", dial: "51", ru: "Перу", en: "Peru", min: 9, max: 9 },
];

const DIAL_SORTED = [...PHONE_COUNTRIES].sort((a, b) => b.dial.length - a.dial.length);

function onlyDigits(value: string): string {
  return String(value || "").replace(/\D/g, "");
}

/** Находит страну по E.164-цифрам (без плюса). */
export function findPhoneCountry(digits: string): PhoneCountry | null {
  const d = onlyDigits(digits);
  if (!d) return null;
  for (const c of DIAL_SORTED) {
    if (!d.startsWith(c.dial)) continue;
    const national = d.slice(c.dial.length).length;
    if (national < c.min || national > c.max) continue;
    /* +7: мобильные/городские Казахстана начинаются с 6xx/7xx, остальное — Россия. */
    if (c.dial === "7" && national === 10) {
      const n = d.slice(1);
      const isKz = /^[67]/.test(n);
      const wanted = isKz ? "KZ" : "RU";
      return PHONE_COUNTRIES.find((x) => x.iso === wanted) ?? c;
    }
    return c;
  }
  return null;
}

/** Нормализация в E.164. Без явного «+» и для «8XXXXXXXXXX»/«+8XXXXXXXXXX»
 *  (ошибочно выбранный +8) определяет российский/казахстанский +7. */
export function normalizePhoneNumber(phone: string, defaultIso = "RU"): string {
  const raw = String(phone || "").trim();
  if (!raw) return "";
  const hadPlus = raw.startsWith("+") || raw.startsWith("00");
  let p = onlyDigits(raw);
  if (!p) return "";
  if (raw.startsWith("00")) p = p.slice(2);
  if (!hadPlus) {
    if (p.length === 11 && p.startsWith("8")) p = "7" + p.slice(1);
    else if (p.length === 10) {
      const base = PHONE_COUNTRIES.find((c) => c.iso === defaultIso) ?? PHONE_COUNTRIES[0];
      if (base.iso === "RU" || base.iso === "KZ") p = "7" + p;
      else p = base.dial + p;
    } else if (p.length === 11 && p.startsWith("7")) {
      /* 7XXXXXXXXXX без плюса — обычно РФ/КЗ. */
    }
  } else {
    /* +8 (916)... — пользователь имел в виду +7 (916)...; +89 не является кодом страны. */
    if (p.length === 11 && p.startsWith("89")) p = "7" + p.slice(1);
    /* +7XXXXXXXXXX уже валидный +7. */
  }
  return "+" + p;
}

export interface ParsedPhone {
  e164: string;
  country: PhoneCountry | null;
  national: string;
  formatted: string;
  valid: boolean;
  countryName: string;
}

function groupDigits(s: string, sizes: number[]): string {
  const out: string[] = [];
  let i = 0;
  for (const size of sizes) {
    if (i >= s.length) break;
    out.push(s.slice(i, i + size));
    i += size;
  }
  if (i < s.length) out.push(s.slice(i));
  return out.join(" ");
}

export function formatPhoneForCountry(e164: string, country: PhoneCountry | null): string {
  const digits = onlyDigits(e164);
  if (!digits) return "";
  if (country) {
    const national = digits.slice(country.dial.length);
    if (country.dial === "7") return `+7 (${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6, 8)}-${national.slice(8, 10)}`;
    if (country.dial === "1") return `+1 (${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6, 10)}`;
    if (country.dial === "86") return `+86 ${groupDigits(national, [3, 4, 4])}`;
    return `+${country.dial} ${groupDigits(national, [3, 3, 2, 2, 2])}`.trim();
  }
  return "+" + groupDigits(digits, [1, 3, 3, 2, 2, 2]);
}

export function parsePhoneNumber(phone: string, defaultIso = "RU"): ParsedPhone | null {
  const e164 = normalizePhoneNumber(phone, defaultIso);
  const digits = onlyDigits(e164);
  if (digits.length < 7 || digits.length > 15) return null;
  const country = findPhoneCountry(digits);
  const national = country ? digits.slice(country.dial.length) : digits;
  const valid = !!country && national.length >= country.min && national.length <= country.max;
  const countryName = country ? (getLanguage() === "en" ? country.en : country.ru) : "";
  return { e164, country, national, formatted: formatPhoneForCountry(e164, country), valid, countryName };
}

/** Форматирует ввод по мере набора; если номер ещё не распознан — оставляет как есть. */
export function formatPhoneInput(value: string, defaultIso = "RU"): string {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (raw === "+" || raw === "8" || raw === "7") return raw;
  const normalized = normalizePhoneNumber(raw, defaultIso);
  const digits = onlyDigits(normalized);
  const country = findPhoneCountry(digits);
  if (!country) return raw;
  /* Пока цифр мало, не добавляем лишние разделители, но код страны уже показываем. */
  return formatPhoneForCountry(normalized, country);
}
