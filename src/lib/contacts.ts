import { registerPlugin } from "@capacitor/core";
import { isCapacitorPlatform } from "./tauri-adapter";
import { setPhoneContactName, getPhoneContactName, syncPhoneContacts } from "./db";

export interface PickedPhoneContact { name: string; phone: string; digits: string }

interface NativeContactsPicker {
  pickContact(): Promise<{ name?: string; phone?: string }>;
  listContacts(): Promise<{ contacts?: Array<{ name?: string; phone?: string }> } | Array<{ name?: string; phone?: string }>>;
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

/** Загружает несколько контактов из телефонной книги (одним действием):
 *  Capacitor-плагин читает книгу с разрешением READ_CONTACTS, веб — через Contacts Picker API.
 *  null — ошибка доступа/чтения (в отличие от пустой книги). */
export async function listPhoneContacts(): Promise<PickedPhoneContact[] | null> {
  const normalize = (rows: Array<{ name?: string; phone?: string }> | undefined | null): PickedPhoneContact[] => {
    const out: PickedPhoneContact[] = [];
    for (const r of rows || []) {
      const name = String(r?.name || "").trim();
      const phone = String(r?.phone || "").trim();
      const digits = phoneDigits(phone);
      if (digits.length < 7) continue;
      out.push({ name, phone, digits });
    }
    return out;
  };
  if (isCapacitorPlatform()) {
    try {
      const res = await NativePicker.listContacts();
      const rows = Array.isArray(res) ? res : (res?.contacts ?? []);
      return normalize(rows);
    } catch {
      return null;
    }
  }
  const nav = navigator as Navigator & {
    contacts?: { select?: (props: string[], opts?: { multiple?: boolean }) => Promise<Array<{ name?: string[]; tel?: string[] }>> };
  };
  if (typeof nav.contacts?.select !== "function") return [];
  try {
    let rows: Array<{ name?: string[]; tel?: string[] }>;
    try {
      rows = await nav.contacts.select(["name", "tel"], { multiple: true });
    } catch {
      rows = await nav.contacts.select(["name", "tel"], { multiple: false });
    }
    const flat: Array<{ name?: string; phone?: string }> = [];
    for (const row of rows || []) {
      const name = String(row?.name?.[0] || "").trim();
      const tels = Array.isArray(row?.tel) ? row.tel : [];
      for (const tel of tels) flat.push({ name, phone: String(tel || "").trim() });
      if (!tels.length) flat.push({ name, phone: "" });
    }
    return normalize(flat);
  } catch (e) {
    if ((e as { name?: string })?.name === "AbortError") return [];
    return null;
  }
}

/** Сохраняет загруженную телефонную книгу локально и на сервере. Возвращает число контактов. */
export async function importPhoneContactsToServer(contacts: PickedPhoneContact[]): Promise<number> {
  /* Передаём исходный номер с «+», если он есть: код страны не должен теряться. */
  return syncPhoneContacts(contacts.map((c) => ({ phone: c.phone || c.digits, name: c.name })));
}

export interface ContactSuggestion {
  id: string; name: string; username: string;
  avatar?: string | null; video_avatar?: string | null;
  status?: string; contact_name: string | null;
}

/** Подсказки из телефонной книги: без себя, уже добавленных друзей, заблокированных и дублей. */
export function filterContactSuggestions(
  rows: Array<Record<string, unknown>>,
  opts: { meId?: string | null; friendIds?: Iterable<string>; blockedIds?: Iterable<string> } = {},
): ContactSuggestion[] {
  const skip = new Set<string>();
  if (opts.meId) skip.add(opts.meId);
  for (const id of opts.friendIds ?? []) skip.add(String(id));
  for (const id of opts.blockedIds ?? []) skip.add(String(id));
  const seen = new Set<string>();
  const out: ContactSuggestion[] = [];
  for (const r of rows || []) {
    const id = String(r?.id || "");
    if (!id || skip.has(id) || seen.has(id)) continue;
    seen.add(id);
    const cname = String(r.contact_name ?? "").trim();
    out.push({
      id,
      name: String(r.name || "").trim(),
      username: String(r.username || "").trim(),
      avatar: (r.avatar as string | null) ?? null,
      video_avatar: (r.video_avatar as string | null) ?? null,
      status: String(r.status || ""),
      contact_name: cname || null,
    });
  }
  out.sort((a, b) => (a.contact_name || a.name).localeCompare(b.contact_name || b.name, "ru"));
  return out;
}

/** Запоминает имя из телефонной книги для номера и синхронизирует его на сервер
 *  (имя применяется к аккаунту, к которому привязан номер, на всех устройствах). */
export function rememberPhoneContactName(phone: string, name: string): void {
  const digits = phoneDigits(phone);
  const clean = name.trim();
  if (digits.length < 7 || !clean) return;
  setPhoneContactName(phone, clean);
}

/** Имя из контактов телефона, ранее сохранённое для этого номера. */
export function rememberedPhoneContactName(phone: string): string | null {
  return getPhoneContactName(phone);
}
