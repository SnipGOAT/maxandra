/**
 * Лёгкий маршрутизатор MAXandra (History API).
 * Даёт мессенджеру настоящие страницы с реальными URL:
 *   /                 — список чатов
 *   /chat/:id         — конкретный чат / группа / канал
 *   /c/:code          — переход по ссылке на канал (публичный слаг или «+токен»)
 *   /friends          — друзья
 *   /profile          — мой профиль и настройки
 *   /user/:id         — профиль другого пользователя (оверлей)
 *   /admin            — дашборд администратора
 *   /admin/*          — страницы администратора (доступны только админам)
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
  | { name: "channelLink"; code: string }
  | { name: "friends" }
  | { name: "settings" }
  | { name: "profile" }
  | { name: "user"; userId: string }
  | { name: "stickers" }
  | { name: "scheduled"; chatId: string }
  | { name: "secretChats" }
  | { name: "chatFolders" }
  | { name: "blockedUsers" }
  | { name: "activeSessions" }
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
  | { name: "adminInvestigate" }
  | { name: "adminSupport" }
  | { name: "adminSupportTicket"; ticketId: string }
  | { name: "adminSettings" }
  | { name: "adminAutomation" };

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
      case "investigate":
        return { name: "adminInvestigate" };
      case "support":
        if (seg.length === 2) return { name: "adminSupport" };
        if (seg.length === 3) return { name: "adminSupportTicket", ticketId: decodeURIComponent(seg[2]) };
        break;
      case "settings":
        return { name: "adminSettings" };
      case "automation":
        return { name: "adminAutomation" };
    }
  }

  if (head === "chat" && seg[1]) return { name: "chat", chatId: decodeURIComponent(seg[1]) };
  if (head === "friends") return { name: "friends" };
  if (head === "settings") return { name: "settings" };
  if (head === "profile") return { name: "profile" };
  if (head === "user" && seg[1]) return { name: "user", userId: decodeURIComponent(seg[1]) };
  if (head === "stickers") return { name: "stickers" };
  if (head === "secret-chats") return { name: "secretChats" };
  if (head === "chat-folders") return { name: "chatFolders" };
  if (head === "blocked-users") return { name: "blockedUsers" };
  if (head === "active-sessions") return { name: "activeSessions" };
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

function init() {
  if (initialized) return;
  initialized = true;
  try {
    window.addEventListener("popstate", () => emit());
  } catch {
    /* среда без window */
  }
}

/** Переход на страницу. replace=true — без добавления записи в историю. */
export function navigate(path: string, replace = false) {
  try {
    const target = path || "/";
    if (replace) {
      window.history.replaceState({}, "", target);
    } else if (currentPath() !== target) {
      window.history.pushState({}, "", target);
    }
    emit();
  } catch {
    /* игнорируем */
  }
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