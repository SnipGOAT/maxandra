import { translate as __t } from "./i18n";
/** Журнал недавних звонков (локально на устройстве, последние 50). */

export type CallLogType = "audio" | "video";
export type CallLogDirection = "incoming" | "outgoing";
export type CallLogStatus = "answered" | "missed";

export interface CallLogEntry {
  id: string;
  ownerId: string;
  peerId: string;
  peerName: string;
  callType: CallLogType;
  direction: CallLogDirection;
  status: CallLogStatus;
  startedAt: number;
  durationSec: number;
}

export interface CallStateInfo {
  callId: string;
  peerId: string;
  peerName: string;
  callType: CallLogType;
}

const KEY = "maxandra.callLog.v1";
const MAX_ENTRIES = 50;
let active: { ownerId: string; id: string; connectedAt: number } | null = null;

function isEntry(v: unknown): v is CallLogEntry {
  if (!v || typeof v !== "object") return false;
  const e = v as Record<string, unknown>;
  return typeof e.id === "string" && typeof e.ownerId === "string" &&
    typeof e.peerId === "string" && typeof e.startedAt === "number";
}

function readAll(): CallLogEntry[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isEntry) : [];
  } catch {
    return [];
  }
}

function writeAll(entries: CallLogEntry[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES))); } catch { /* квота/приватный режим */ }
  try { window.dispatchEvent(new Event("maxandra:call-log-changed")); } catch { /* noop */ }
}

export function listCallLog(ownerId: string | null | undefined): CallLogEntry[] {
  if (!ownerId) return [];
  return readAll().filter((e) => e.ownerId === ownerId).sort((a, b) => b.startedAt - a.startedAt);
}

export function clearCallLog(ownerId: string): void {
  writeAll(readAll().filter((e) => e.ownerId !== ownerId));
}

/** Вызывается из calls.ts на каждом переходе состояния звонка. */
export function recordCallState(state: string, info: CallStateInfo, ownerId: string | null | undefined): void {
  if (!ownerId) return;
  if (state === "outgoing" || state === "incoming") {
    const id = info.callId || `call-${Date.now()}`;
    if (active && active.ownerId === ownerId && active.id === id) return;
    active = { ownerId, id, connectedAt: 0 };
    const entry: CallLogEntry = {
      id, ownerId, peerId: info.peerId,
      peerName: info.peerName || __t("Абонент"),
      callType: info.callType === "audio" ? "audio" : "video",
      direction: state === "incoming" ? "incoming" : "outgoing",
      status: "missed", startedAt: Date.now(), durationSec: 0,
    };
    const others = readAll().filter((e) => !(e.ownerId === ownerId && e.id === id));
    writeAll([entry, ...others]);
    return;
  }
  if (!active || active.ownerId !== ownerId) return;
  if (state === "connected") {
    if (active.connectedAt) return;
    active.connectedAt = Date.now();
    writeAll(readAll().map((e) =>
      e.ownerId === active?.ownerId && e.id === active?.id ? { ...e, status: "answered" } : e
    ));
    return;
  }
  if (state === "ended" || state === "idle") {
    const { id, connectedAt } = active;
    active = null;
    writeAll(readAll().map((e) =>
      e.ownerId === ownerId && e.id === id
        ? { ...e, status: connectedAt ? "answered" : e.status, durationSec: connectedAt ? Math.max(0, Math.round((Date.now() - connectedAt) / 1000)) : e.durationSec }
        : e
    ));
  }
}
