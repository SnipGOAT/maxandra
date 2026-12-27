/**
 * Лёгкий маршрутизатор MAXandra (History API).
 * Даёт мессенджеру настоящие страницы с реальными URL:
 *   /                    — список чатов
 *   /chat/:username      — личный чат (логин собеседника)
 *   /chat/saved_messages — «Избранное»
 *   /chat/:id            — приватный чат/группа/канал по UUID (обратная совместимость)
 *   /channel/:slug       — публичный канал (слаг можно менять)
 *   /group/:slug         — публичная группа (слаг можно менять)
 *   /c/:code, /+:code    — ссылки-приглашения (в т.ч. приватные группы/каналы)
 *   /friends             — контакты (друзья)
 *   /search              — глобальный поиск (полноценная страница)
 *   /profile             — мой профиль и настройки
 *   /user/:username      — профиль пользователя по логину (или UUID)
 *   /admin               — дашборд администратора
 *   /admin/*             — страницы администратора (доступны только админам)
 *
 * Навигация синхронизирована со стором: действия в UI пишут URL,
 * а «Назад/Вперёд» браузера и прямой переход по ссылке восстанавливают состояние.
 */

import { useEffect, useState } from "react";

export type Route =
  | { name: "chats" }
  | { name: "chat"; chatId: string }
  | { name: "userChat"; username: string }
  | { name: "savedMessages"; username: string }
  | { name: "channelLink"; code: string; kind?: "channel" | "group" }
  | { name: "friends" }
  | { name: "search" }
  | { name: "settings" }
  | { name: "profile" }
  | { name: "user"; userId: string }
  | { name: "verifyEmail" }
  | { name: "resetPassword"; token: string }
  // Admin routes
  | { name: "adminDashboard" }
  | { name: "adminUsers" }
  | { name: "adminUserDetail"; userId: string }
  | { name: "adminChats" }
  | { name: "adminChatDetail"; chatId: string }
  | { name: "adminChannels" }
  | { name: "adminGroups" }
  | { name: "adminMessages" }
  | { name: "adminSecurity" }
  | { name: "adminAudit" }
  | { name: "adminModeration" }
  | { name: "adminSupport" }
  | { name: "adminSupportTicket"; ticketId: string }
  | { name: "adminSettings" };

export const SAVED_MESSAGES_SLUG = "saved_messages";

/** Адрес личного чата: логин собеседника, для «Избранного» — saved_messages. */
export function directChatPath(user: { username?: string | null; id: string } | null | undefined): string {
  if (!user) return "/chat/" + SAVED_MESSAGES_SLUG;
  const un = String(user.username || "").trim().toLowerCase();
  return "/chat/" + encodeURIComponent(un || user.id);
}

/** Адрес профиля: логин пользователя (UUID остаётся запасным вариантом). */
export function userProfilePath(user: { username?: string | null; id: string }): string {
  const un = String(user.username || "").trim().toLowerCase();
  return "/user/" + encodeURIComponent(un || user.id);
}

/** Адрес публичного канала/группы: /channel/<slug> или /group/<slug>. */
export function publicChatPath(type: "channel" | "group", slug: string): string {
  return (type === "channel" ? "/channel/" : "/group/") + encodeURIComponent(slug);
}

/** Адрес-ссылка чата: публичные — /channel|group/<slug>, приватные — /+slug. */
export function chatInvitePath(type: "channel" | "group", privacy: string, slug: string | null | undefined): string | null {
  if (!slug) return null;
  return privacy === "public" ? publicChatPath(type, slug) : "/+" + encodeURIComponent(slug);
}

export function currentPath(): string {
  try {
    return window.location.pathname || "/";
  } catch {
    return "/";
  }
}

export function parseRoute(path: string): Route {
  const p = (path || "/").replace(/\/+$/, "") || "/";
  const seg = p.split("/").filter(Boolean);
  if (seg.length === 0) return { name: "chats" };
  const head = seg[0];

  // Admin routes — проверяем первыми, чтобы не конфликтовать с другими маршрутами
  if (head === "admin") {
    if (seg.length === 1) return { name: "adminDashboard" };
    const sub = seg[1];
    switch (sub) {
      case "users":
        if (seg.length === 2) return { name: "adminUsers" };
        if (seg.length === 3) return { name: "adminUserDetail", userId: decodeURIComponent(seg[2]) };
        break;
      case "chats":
        if (seg.length === 2) return { name: "adminChats" };
        if (seg.length === 3) return { name: "adminChatDetail", chatId: decodeURIComponent(seg[2]) };
        break;
      case "channels":
        return { name: "adminChannels" };
      case "groups":
        return { name: "adminGroups" };
      case "messages":
        return { name: "adminMessages" };
      case "security":
        return { name: "adminSecurity" };
      case "audit":
        return { name: "adminAudit" };
      case "moderation":
        return { name: "adminModeration" };
      case "support":
        if (seg.length === 2) return { name: "adminSupport" };
        if (seg.length === 3) return { name: "adminSupportTicket", ticketId: decodeURIComponent(seg[2]) };
        break;
      case "settings":
        return { name: "adminSettings" };
    }
    return { name: "adminDashboard" };
  }

  if (head === "chat" && seg[1]) return { name: "chat", chatId: decodeURIComponent(seg[1]) };
  if (head === "channel" && seg[1]) return { name: "channelLink", code: decodeURIComponent(seg[1]), kind: "channel" };
  if (head === "group" && seg[1]) return { name: "channelLink", code: decodeURIComponent(seg[1]), kind: "group" };
  if (head === "friends") return { name: "friends" };
  if (head === "search") return { name: "search" };
  if (head === "settings") return { name: "settings" };
  if (head === "profile") return { name: "profile" };
  if (head === "user" && seg[1]) return { name: "user", userId: decodeURIComponent(seg[1]) };
  /* Старые отдельные вкладки переехали внутрь раздела «Настройки». */
  if (["stickers", "scheduled", "secret-chats", "chat-folders", "blocked-users", "active-sessions"].includes(head)) return { name: "settings" };
  if (head === "verify-email") return { name: "verifyEmail" };
  if (head === "reset-password") return { name: "resetPassword", token: "" };
  if (head === "c" && seg[1]) return { name: "channelLink", code: decodeURIComponent(seg[1]) };
  /* поддержка «короткой» формы ссылки: /+slug */
  if (/^\+[a-z0-9_]+$/i.test(head)) return { name: "channelLink", code: decodeURIComponent(head) };

  if (seg.length === 1 && head !== "chat") {
    return { name: "userChat", username: decodeURIComponent(head) };
  }
  if (seg.length === 2 && seg[1] === "saved_messages") {
    return { name: "savedMessages", username: decodeURIComponent(head) };
  }

  return { name: "chats" };
}

export function currentRoute(): Route {
  return parseRoute(currentPath());
}

type Listener = () => void;
const listeners = new Set<Listener>();
let initialized = false;

function emit() {
  listeners.forEach((fn) => fn());
}

/** Подписка на смену маршрута (навигация + «Назад/Вперёд» браузера). */
export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  init();
  return () => {
    listeners.delete(fn);
  };
}

const HISTORY_DEPTH_KEY = "__mxDepth";
function historyDepth(): number {
  try {
    const st = window.history.state as Record<string, unknown> | null;
    return st && typeof st[HISTORY_DEPTH_KEY] === "number" ? (st[HISTORY_DEPTH_KEY] as number) : -1;
  } catch { return -1; }
}
function stateWithDepth(depth: number): Record<string, unknown> {
  try {
    const cur = window.history.state;
    return { ...(cur && typeof cur === "object" ? cur : {}), [HISTORY_DEPTH_KEY]: depth };
  } catch { return { [HISTORY_DEPTH_KEY]: depth }; }
}

function init() {
  if (initialized) return;
  initialized = true;
  try {
    if (historyDepth() < 0) window.history.replaceState(stateWithDepth(0), "");
    window.addEventListener("popstate", () => emit());
  } catch {
    /* среда без window */
  }
}

/** Переход на страницу. replace=true — без добавления записи в историю. */
export function navigate(path: string, replace = false) {
  try {
    init();
    const target = path || "/";
    if (replace) {
      window.history.replaceState(stateWithDepth(Math.max(0, historyDepth())), "", target);
    } else if (currentPath() !== target) {
      window.history.pushState(stateWithDepth(Math.max(0, historyDepth()) + 1), "", target);
    }
    emit();
  } catch {
    /* игнорируем */
  }
}

/** Возврат на предыдущее место в истории; fallback — если истории нет (прямой вход по ссылке). */
export function back(fallback = "/") {
  try {
    init();
    if (historyDepth() > 0) {
      window.history.back();
      return;
    }
  } catch { /* fallthrough */ }
  navigate(fallback, true);
}

/** Проверяет, является ли маршрут админским */
export function isAdminRoute(route: Route): boolean {
  return route.name.startsWith("admin");
}

/** Проверяет, является ли путь админским */
export function isAdminPath(path: string): boolean {
  const route = parseRoute(path);
  return isAdminRoute(route);
}

/** Удобная навигация в админку */
export function navigateAdmin(path: string, replace = false) {
  const adminPath = path.startsWith("/") ? `/admin${path}` : `/admin/${path}`;
  navigate(adminPath, replace);
}

/** Хук для реактивного получения текущего маршрута в React-компонентах */
export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => currentRoute());
  useEffect(() => {
    setRoute(currentRoute());
    return subscribe(() => setRoute(currentRoute()));
  }, []);
  return route;
}