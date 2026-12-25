import { registerPlugin } from "@capacitor/core";
import { isCapacitorPlatform } from "./tauri-adapter";
import { setPhoneContactName, getPhoneContactName } from "./db";

export interface PickedPhoneContact { name: string; phone: string; digits: string }

interface NativeContactsPicker {
  pickContact(): Promise<{ name?: string; phone?: string }>;
}

const NativePicker = registerPlugin<NativeContactsPicker>("ContactsPicker");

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

/** Запоминает имя из телефонной книги для номера и синхронизирует его на сервер
 *  (имя применяется к аккаунту, к которому привязан номер, на всех устройствах). */
export function rememberPhoneContactName(phone: string, name: string): void {
  const digits = phoneDigits(phone);
  const clean = name.trim();
  if (digits.length < 7 || !clean) return;
  setPhoneContactName(digits, clean);
}

/** Имя из контактов телефона, ранее сохранённое для этого номера. */
export function rememberedPhoneContactName(phone: string): string | null {
  return getPhoneContactName(phone);
}
