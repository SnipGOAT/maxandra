import { registerPlugin } from "@capacitor/core";
import { isCapacitorPlatform } from "./tauri-adapter";

export interface PickedPhoneContact { name: string; phone: string; digits: string }

interface NativeContactsPicker {
  pickContact(): Promise<{ name?: string; phone?: string }>;
}

const NativePicker = registerPlugin<NativeContactsPicker>("ContactsPicker");
const PHONE_NAMES_KEY = "maxandra.phoneContactNames";

export function phoneDigits(phone: string): string {
  return String(phone || "").replace(/\D/g, "");
}

/** Поддерживается ли выбор контакта с телефона: Capacitor-плагин или Contacts Picker API. */
export function isContactPickerSupported(): boolean {
  if (typeof window === "undefined") return false;
  if (isCapacitorPlatform()) return true;
  const nav = navigator as Navigator & { contacts?: { select?: (...args: unknown[]) => Promise<unknown> } };
  return typeof nav.contacts?.select === "function";
}

/** Открывает системный список контактов и возвращает выбранное имя + номер (или null при отмене). */
export async function pickPhoneContact(): Promise<PickedPhoneContact | null> {
  if (isCapacitorPlatform()) {
    try {
      const res = await NativePicker.pickContact();
      const name = String(res?.name || "").trim();
      const phone = String(res?.phone || "").trim();
      const digits = phoneDigits(phone);
      if (!name && !digits) return null;
      return { name, phone, digits };
    } catch {
      return null;
    }
  }
  const nav = navigator as Navigator & {
    contacts?: { select?: (props: string[], opts?: { multiple?: boolean }) => Promise<Array<{ name?: string[]; tel?: string[] }>> };
  };
  if (typeof nav.contacts?.select !== "function") return null;
  try {
    const rows = await nav.contacts.select(["name", "tel"], { multiple: false });
    const row = rows?.[0];
    const name = String(row?.name?.[0] || "").trim();
    const phone = String(row?.tel?.[0] || "").trim();
    const digits = phoneDigits(phone);
    if (!name && !digits) return null;
    return { name, phone, digits };
  } catch {
    return null;
  }
}

function readMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(PHONE_NAMES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? parsed as Record<string, string> : {};
  } catch {
    return {};
  }
}

/** Запоминает имя из телефонной книги для номера (чтобы подставлять его при добавлении). */
export function rememberPhoneContactName(phone: string, name: string): void {
  const digits = phoneDigits(phone);
  const clean = name.trim();
  if (digits.length < 10 || !clean) return;
  try {
    const map = readMap();
    map[digits] = clean;
    localStorage.setItem(PHONE_NAMES_KEY, JSON.stringify(map));
  } catch { /* хранилище недоступно */ }
}

/** Имя из контактов телефона, ранее сохранённое для этого номера. */
export function rememberedPhoneContactName(phone: string): string | null {
  const digits = phoneDigits(phone);
  if (digits.length < 10) return null;
  const map = readMap();
  if (map[digits]) return map[digits];
  /* Совпадение по последним 10 цифрам (номер может быть с +7 / 8). */
  const tail = digits.slice(-10);
  for (const [k, v] of Object.entries(map)) {
    if (k.slice(-10) === tail) return v;
  }
  return null;
}
