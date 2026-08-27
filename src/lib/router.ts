/**
 * Лёгкий маршрутизатор MAXandra (History API).
 * Даёт мессенджеру настоящие страницы с реальными URL:
 *   /            — список чатов
 *   /chat/:id    — конкретный чат / группа / канал
 *   /c/:code     — переход по ссылке на канал (публичный слаг или «+токен»)
 *   /friends     — друзья
 *   /profile     — мой профиль и настройки
 *   /user/:id    — профиль другого пользователя (оверлей)
 *
 * Навигация синхронизирована со стором: действия в UI пишут URL,
 * а «Назад/Вперёд» браузера и прямой переход по ссылке восстанавливают состояние.
 */

export type Route =
  | { name: "chats" }
  | { name: "chat"; chatId: string }
  | { name: "channelLink"; code: string }
  | { name: "friends" }
  | { name: "settings" }
  | { name: "profile" }
  | { name: "user"; userId: string };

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
  if (head === "chat" && seg[1]) return { name: "chat", chatId: decodeURIComponent(seg[1]) };
  if (head === "friends") return { name: "friends" };
  if (head === "settings") return { name: "settings" };
  if (head === "profile") return { name: "profile" };
  if (head === "user" && seg[1]) return { name: "user", userId: decodeURIComponent(seg[1]) };
  if (head === "c" && seg[1]) return { name: "channelLink", code: decodeURIComponent(seg[1]) };
  /* поддержка «короткой» формы ссылки: /+slug */
  if (/^\+[a-z0-9_]+$/i.test(head)) return { name: "channelLink", code: decodeURIComponent(head) };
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
