import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import * as db from "../lib/db";
import * as net from "../lib/net";
import * as router from "../lib/router";
import { uid, playPing, playDeleteSound } from "../lib/utils";
import { isAppInForeground, initNativeAppState, isCapacitorNative } from "../lib/nativeAppState";
import { applyFontScale, getCurrentSystemFontScale, readSystemFontScale, syncSystemFontScale } from "../lib/systemFont";
import { globalPlayer } from "../lib/globalPlayer";
import { globalVideoPlayer } from "../lib/globalVideoPlayer";
import type { TypingLike } from "../lib/realtime";
import { mergeLastSeen, mergePresenceAll, prunePresenceMap } from "../lib/realtime";
import { resetPushInitialization, unsubscribeFromPush, initPushNotifications, getPushSubscriptionInfo } from "../lib/push";
import { initCalls, cancelActiveCall } from "../lib/calls";
import { initGroupCalls, leaveGroupCall } from "../lib/groupCalls";
import { GroupCallUI } from "../components/GroupCallUI";
import { shouldDowngradeGlass } from "../lib/perfTier";
import { applyEnergySavingDom, normalizeEnergySaving } from "../lib/energySaving";
import { CallUI } from "../components/CallUI";

import { translate as __t } from "../lib/i18n";

const SESSION_KEY = "maxandra.session";

/* Одноразовая проверка фактического темпа кадров: при устойчиво низком FPS
   переключаем стеклянные панели на плотный градиент без backdrop-filter. */
let glassPerfProbeStarted = false;
let glassPerfDowngraded = false;
function startGlassPerfProbe() {
  if (glassPerfProbeStarted || document.hidden) return;
  if (typeof requestAnimationFrame !== "function" || typeof cancelAnimationFrame !== "function") return;
  glassPerfProbeStarted = true;
  const root = document.documentElement;
  const deltas: number[] = [];
  let last = 0;
  let raf = 0;
  let stopped = false;
  const stop = () => {
    stopped = true;
    if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
    document.removeEventListener("visibilitychange", onVisibility);
  };
  const onVisibility = () => {
    if (document.hidden) {
      glassPerfProbeStarted = false;
      stop();
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  const tick = (now: number) => {
    if (stopped) return;
    if (last) deltas.push(now - last);
    last = now;
    if (deltas.length < 18) {
      raf = requestAnimationFrame(tick);
      return;
    }
    stop();
    if (shouldDowngradeGlass(deltas)) {
      glassPerfDowngraded = true;
      root.dataset.perf = "low";
    }
  };
  raf = requestAnimationFrame(tick);
}

export type Tab = "chats" | "friends" | "settings" | "profile" | "admin";
export interface SessionUser { id: string; name: string; username: string; avatar: string | null; video_avatar?: string | null; status: string; is_admin?: number; phone?: string | null; phone_verified?: number }
export interface Settings { theme: db.ThemeId; sound: boolean; notifications: boolean; glass: number; calls_seen: number; prefs: db.Prefs }
export interface TypingInfo extends TypingLike { userId: string }
export interface Toast { id: string; kind: "success" | "error" | "info"; title: string; text?: string }
export interface Notification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  payload: string | Record<string, unknown> | null;
  read: number;
  created_at: number;
}

const DEFAULT_SETTINGS: Settings = {
  theme: "midnight", sound: true, notifications: true, glass: 100, calls_seen: 0, prefs: { ...db.DEFAULT_PREFS },
};

/* Пред-настройки оформления: применяются и сохраняются ещё до входа/регистрации. */
const APPEARANCE_KEY = "maxandra.appearance";
const COOKIE_CONSENT_KEY = "maxandra.cookieConsent.v1";
export interface Appearance { theme?: db.ThemeId; glass?: number; bgMotion?: "off" | "calm" | "lively"; language?: "ru" | "en" }
function functionalConsentEnabled(): boolean {
  try {
    const raw = localStorage.getItem(COOKIE_CONSENT_KEY);
    if (!raw) return true;
    const p = JSON.parse(raw) as { functional?: boolean };
    return p.functional !== false;
  } catch { return true; }
}
function loadAppearance(): Appearance {
  if (!functionalConsentEnabled()) return {};
  try {
    const raw = localStorage.getItem(APPEARANCE_KEY);
    return raw ? (JSON.parse(raw) as Appearance) : {};
  } catch { return {}; }
}
function saveAppearance(a: Appearance) {
  if (!functionalConsentEnabled()) return;
  try { localStorage.setItem(APPEARANCE_KEY, JSON.stringify(a)); } catch { /* игнорируем */ }
}
function settingsWithAppearance(base: Settings, app: Appearance): Settings {
  return {
    ...base,
    theme: app.theme ?? base.theme,
    glass: app.glass ?? base.glass,
    prefs: {
      ...base.prefs,
      ...(app.bgMotion ? { bgMotion: app.bgMotion } : {}),
      ...(app.language ? { language: app.language } : {}),
    },
  };
}
/* Настройки входа: пред-настройки экрана входа перекрывают дефолты аккаунта,
   но применяются один раз и синхронизируются обратно в аккаунт. */
function applyAppearanceOnLogin(userId: string, base: Settings): Settings {
  const merged = settingsWithAppearance(base, loadAppearance());
  if (merged.theme !== base.theme || merged.glass !== base.glass || merged.prefs.bgMotion !== base.prefs.bgMotion || merged.prefs.language !== base.prefs.language) {
    db.saveSettings(userId, merged);
  }
  saveAppearance({ theme: merged.theme, glass: merged.glass, bgMotion: merged.prefs.bgMotion, language: merged.prefs.language });
  return merged;
}

/** Предпросмотр канала/группы перед вступлением (переход по ссылке-приглашению). */
export interface InvitePreview {
  code: string;
  chatId: string | null;
  title: string;
  description: string;
  avatar: string | null;
  members: number;
  type: "channel" | "group";
  privacy: "public" | "private";
}

/* Контекст разрезан на данные (StateCtx) и действия (ActionsCtx): мутации БД
   растят tick и меняют StateCtx, но ActionsCtx остаётся стабильным, поэтому
   потребители только действий не ре-рендерятся от каждого emit() в БД.
   useApp() сохранён как совместимый мерж обоих контекстов для остальных
   компонентов, не мигрированных на новые хуки. */
export interface AppState {
  booted: boolean;
  cloud: boolean;
  user: SessionUser | null;
  pendingTotpUser: SessionUser | null;
  settings: Settings;
  effectiveTheme: Exclude<db.ThemeId, "auto">;
  tab: Tab;
  chatId: string | null;
  highlight: { chatId: string; msgId: string } | null;
  tick: number;
  toasts: Toast[];
  presence: Record<string, number>;
  lastSeen: Record<string, number>;
  /* chatId → userId → кто печатает. В группе одновременно могут печатать
     несколько человек, поэтому прежняя схема «один на чат» теряла авторов. */
  typing: Record<string, Record<string, TypingInfo>>;
  profileUserId: string | null;
  invitePreview: InvitePreview | null;
  joiningInvite: boolean;
  isAdmin: boolean;
  // Notifications (данные)
  notifications: Notification[];
  unreadNotificationsCount: number;
  notificationsLoaded: boolean;
  notificationsHasMore: boolean;
}

export interface AppActions {
  acceptInvite: () => Promise<void>;
  closeInvitePreview: () => void;
  setTab: (t: Tab) => void;
  openChat: (id: string, opts?: { highlight?: string }) => void;
  closeChat: () => void;
  clearHighlight: () => void;
  openUserProfile: (id: string, username?: string) => void;
  closeUserProfile: () => void;
  pushToast: (kind: Toast["kind"], title: string, text?: string) => void;
  dismissToast: (id: string) => void;
  login: (username: string, password: string, remember: boolean) => Promise<void>;
  /** Автовход по готовому токену (подтверждение email / deep link maxandra://auth). */
  loginWithToken: (token: string, user?: Record<string, unknown> | null) => Promise<void>;
  register: (name: string, username: string, password: string, email: string, remember: boolean, termsAccepted?: boolean, privacyAccepted?: boolean, phone?: string) => Promise<void>;
  verifyTotp: (code: string) => Promise<void>;
  cancelTotp: () => void;
  setPhoneNumber: (phone: string) => Promise<void>;
  logout: () => void;
  saveProfile: (patch: { name?: string; username?: string; status?: string; avatar?: string | null; videoAvatar?: string | null; birthDate?: string | null; birthDateDisplay?: string; profileStoriesAudience?: string; profileSavedStories?: boolean | number; profileAvatarsVisibility?: string; pinnedChannelId?: string | null; pinnedChannelVisibility?: string }) => Promise<void>;
  updateSettings: (patch: Partial<Omit<Settings, "prefs">> & { prefs?: db.Prefs }) => void;
  sendTyping: (chatId: string) => void;
  /** Снимает отметку «печатает…» для пользователя (например, когда пришло его сообщение). */
  clearTyping: (chatId: string, userId: string) => void;
  // Notification actions
  loadNotifications: () => Promise<void>;
  loadMoreNotifications: () => Promise<void>;
  markNotificationRead: (id: string) => Promise<void>;
  markChatNotificationsRead: (chatId: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  deleteNotification: (id: string) => Promise<void>;
  clearAllNotifications: () => Promise<void>;
}

export type AppCtx = AppState & AppActions;

const StateCtx = createContext<AppState | null>(null);
const ActionsCtx = createContext<AppActions | null>(null);

export function useAppState(): AppState {
  const v = useContext(StateCtx);
  if (!v) throw new Error(__t("useAppState вне провайдера"));
  return v;
}

export function useAppActions(): AppActions {
  const v = useContext(ActionsCtx);
  if (!v) throw new Error(__t("useAppActions вне провайдера"));
  return v;
}

export function useApp(): AppCtx {
  const state = useContext(StateCtx);
  const actions = useContext(ActionsCtx);
  /* Мерж мемоизирован: новая ссылка — только если изменился один из контекстов,
     чтобы потребители useApp() не ре-рендерились от пересборки объекта на каждый рендер. */
  const merged = useMemo<AppCtx | null>(
    () => (state && actions ? { ...state, ...actions } : null),
    [state, actions],
  );
  if (!merged) throw new Error(__t("useApp вне провайдера"));
  return merged;
}

function systemPrefersDark(): boolean {
  try { return window.matchMedia("(prefers-color-scheme: dark)").matches; } catch { return true; }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [booted, setBooted] = useState(false);
  const [cloud, setCloud] = useState(false);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [pendingTotpUser, setPendingTotpUser] = useState<SessionUser | null>(null);
  const [pendingTotpToken, setPendingTotpToken] = useState<string | null>(null);
  const totpRememberRef = useRef(true);
  const [settings, setSettings] = useState<Settings>(() => settingsWithAppearance(DEFAULT_SETTINGS, loadAppearance()));
  const [effectiveTheme, setEffectiveTheme] = useState<Exclude<db.ThemeId, "auto">>("midnight");
  const [tab, setTab] = useState<Tab>("chats");
  const [chatId, setChatId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<{ chatId: string; msgId: string } | null>(null);
  const [tick, setTick] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [presence, setPresence] = useState<Record<string, number>>({});
  const [lastSeen, setLastSeen] = useState<Record<string, number>>({});
  const [typing, setTyping] = useState<Record<string, Record<string, TypingInfo>>>({});
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  const [invitePreview, setInvitePreview] = useState<InvitePreview | null>(null);
  const [joiningInvite, setJoiningInvite] = useState(false);
  
  // Notifications state
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [notificationsLoaded, setNotificationsLoaded] = useState(false);
  const [notificationsHasMore, setNotificationsHasMore] = useState(false);
  const notificationsLoadingRef = useRef(false);
  const notificationsOffsetRef = useRef(0);

  const userRef = useRef(user);
  const settingsRef = useRef(settings);
  const chatIdRef = useRef(chatId);
  const tabRef = useRef(tab);
  const rtRef = useRef<BroadcastChannel | null>(null);
  const lastTypingSent = useRef(0);
  const seenNotificationIdsRef = useRef<Set<string>>(new Set());
  /* Общий сброс звонков, медиа и эфемерного состояния при выходе/смене аккаунта. */
  const teardownSession = useCallback(() => {
    try { cancelActiveCall(); } catch { /* noop */ }
    try { leaveGroupCall(); } catch { /* noop */ }
    try { globalPlayer.close(); globalVideoPlayer.close(); } catch { /* noop */ }
    setPresence({});
    setLastSeen({});
    setTyping({});
    setInvitePreview(null);
    setJoiningInvite(false);
  }, []);
  userRef.current = user;
  settingsRef.current = settings;
  chatIdRef.current = chatId;
  tabRef.current = tab;

  /* ---------- подписка на изменения БД ---------- */
  useEffect(() => db.subscribe(() => setTick((t) => t + 1)), []);

  const lastDingAtRef = useRef(0);
  const dingNotification = useCallback(() => {
    const t = Date.now();
    if (t - lastDingAtRef.current < 1200) return;
    lastDingAtRef.current = t;
    try { playPing("msg"); } catch { /* без звука */ }
  }, []);
  /* ---------- тосты ---------- */
  const dismissToast = useCallback((id: string) => setToasts((arr) => arr.filter((t) => t.id !== id)), []);
  const pushToast = useCallback((kind: Toast["kind"], title: string, text?: string) => {
    const id = uid();
    setToasts((arr) => [...arr.slice(-3), { id, kind, title, text }]);
    if (settingsRef.current.prefs.vibration) {
      try { navigator.vibrate?.(kind === "error" ? [40, 40, 40] : 25); } catch { /* нет вибрации */ }
    }
    window.setTimeout(() => dismissToast(id), 4200);
  }, [dismissToast]);

  useEffect(() => {
    const onStorageError = (ev: Event) => {
      const detail = (ev as CustomEvent<{ title?: string; text?: string }>).detail;
      pushToast("error", detail?.title || __t("Ошибка сохранения данных"), detail?.text);
    };
    window.addEventListener("maxandra:storage-error", onStorageError);
    return () => window.removeEventListener("maxandra:storage-error", onStorageError);
  }, [pushToast]);

  /* ---------- входящие события ---------- */
  const handleInfo = useCallback((info: { chatId: string; senderId: string; senderName: string; preview: string; kind?: string }) => {
    const me = userRef.current;
    if (!me || info.senderId === me.id) return;
    const s = settingsRef.current;
    if (db.isMuted(info.chatId, me.id)) return;
    if (!s.notifications) return;
    if (!db.notifTypeEnabled(s.prefs, info.kind === "live" ? "live" : "message")) return;
    const chatOpen = chatIdRef.current === info.chatId;
    const chatVisible = chatOpen && isAppInForeground();
    const senderDisplay = db.getContactName(info.senderId) ?? info.senderName;
    /* В открытом чате звук приходит из onSoundEvent (работает независимо от
       переключателя уведомлений); здесь озвучиваем только сообщения других чатов. */
    if (s.sound && !chatOpen) dingNotification();
    if (!chatVisible)
      pushToast("info", senderDisplay, s.prefs.notifPreview ? info.preview : __t("Новое сообщение"));
    /* На Tauri desktop в фоне/свёрнутом окне показываем системное уведомление:
       встроенный Web Push в WebView недоступен, а локальные уведомления работают.
       WebView2 на Windows не меняет document.hidden/hasFocus при сворачивании,
       поэтому фон определяем нативными isMinimized()/isFocused() Tauri. */
    const inTauri = typeof window !== "undefined" && (("__TAURI__" in window) || ("__TAURI_INTERNALS__" in window));
    const inCapacitor = isCapacitorNative();
    if (inTauri || inCapacitor) {
      void Promise.all([import("../lib/tauri-adapter"), import("../lib/push")]).then(async ([ta, m]) => {
        let background = !isAppInForeground();
        if (inTauri) {
          const nativeBg = await ta.isTauriWindowInBackground();
          if (nativeBg !== null) background = nativeBg;
        } else if (inCapacitor) {
          /* На Android/iOS в фоне системный пуш (FCM/APNs) уже показывает уведомление;
             локальный дубль нужен только если push-токен ещё не зарегистрирован. */
          const token = (getPushSubscriptionInfo() as { token?: string } | null)?.token;
          if (token) return;
        }
        if (!background) return;
        await m.showLocalNotification({
          title: senderDisplay,
          body: s.prefs.notifPreview ? info.preview : __t("Новое сообщение"),
          notification_id: 70000 + Math.floor(Math.random() * 9999),
          channel_id: s.sound ? "messages" : "silent",
          sound: s.sound ? "notification_sound" : undefined,
          vibration: s.prefs.vibration,
          extra: { chatId: info.chatId, senderId: info.senderId, type: "message" },
        });
      }).catch(() => undefined);
    }
  }, [pushToast]);

  const handleRt = useCallback((raw: Record<string, unknown>) => {
    const me = userRef.current;
    if (!me || typeof raw !== "object" || !raw) return;
    const t = raw.t as string;
    if (t === "typing") {
      const chatIdMsg = String(raw.chatId ?? "");
      const sender = String(raw.userId ?? "");
      if (!chatIdMsg || sender === me.id) return;
      const until = Date.now() + net.getTypingTtlMs();
      const info: TypingInfo = { userId: sender, name: String(raw.name ?? "…"), until };
      setTyping((prev) => ({ ...prev, [chatIdMsg]: { ...(prev[chatIdMsg] ?? {}), [sender]: info } }));
      return;
    }
    if (t === "presence-off") {
      /* Локальный режим: вкладка закрылась/вышла — сразу гасим «в сети»,
         не дожидаясь 30-секундного протухания heartbeat. */
      const sender = String(raw.userId ?? "");
      if (sender && sender !== me.id) {
        setPresence((p) => {
          if (!(sender in p)) return p;
          const next = { ...p };
          delete next[sender];
          return next;
        });
        setLastSeen((ls) => ({ ...ls, [sender]: Date.now() }));
        setTyping((prev) => {
          const chatIds = Object.keys(prev).filter((cid) => prev[cid]?.[sender]);
          if (!chatIds.length) return prev;
          const next = { ...prev };
          for (const cid of chatIds) {
            const chat = { ...next[cid] };
            delete chat[sender];
            if (Object.keys(chat).length) next[cid] = chat;
            else delete next[cid];
          }
          return next;
        });
      }
      return;
    }
    if (t === "presence") {
      const sender = String(raw.userId ?? "");
      if (sender && sender !== me.id) {
        const nowTs = Date.now();
        setPresence((p) => ({ ...p, [sender]: nowTs }));
        setLastSeen((ls) => ({ ...ls, [sender]: nowTs }));
      }
    }
    // In-app notifications via WebSocket
    if (t === "notification" && raw.notification) {
      const n = raw.notification as Notification;
      if (!db.notifTypeEnabled(settingsRef.current.prefs, n.type)) return;
      const seen = seenNotificationIdsRef.current;
      if (seen.has(n.id)) return;
      seen.add(n.id);
      if (seen.size > 1000) { const first = seen.values().next().value; if (first) seen.delete(first); }
      setNotifications((prev) => [n, ...prev].slice(0, 500));
      const s = settingsRef.current;
      let notifChatId = "";
      try {
        const pl = n.payload ? JSON.parse(String(n.payload)) as { chatId?: string; senderId?: string } : null;
        notifChatId = String(pl?.chatId || "");
      } catch { /* noop */ }
      /* Уведомление пришло по чату, который сейчас открыт и виден: сразу
         считаем его прочитанным, чтобы счётчик колокольчика не рос. */
      const inActiveChat = !!notifChatId && notifChatId === chatIdRef.current && isAppInForeground();
      if (inActiveChat) {
        setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: 1 } : x)));
        void net.apiNotificationRead([n.id]).catch(() => undefined);
      } else {
        setUnreadNotificationsCount((prev) => prev + 1);
      }
      const muted = notifChatId && me ? db.isMuted(notifChatId, me.id) : false;
      /* Сообщения/упоминания озвучиваются через handleInfo/onSoundEvent (без дубля). */
      const soundHandledByMessage = n.type === "message" || n.type === "mention";
      if (s.sound && s.notifications && !muted && !soundHandledByMessage) dingNotification();
      if (s.notifications && !muted && (document.hidden || !document.hasFocus())) {
        pushToast("info", n.title, s.prefs.notifPreview ? (n.body || "") : __t("Новое уведомление"));
      }
      return;
    }
  }, [pushToast]);

  const handlePresenceAll = useCallback((online: string[], ls: Record<string, number>) => {
    const me = userRef.current;
    /* не создаём новые объекты без необходимости: иначе весь интерфейс
       перерисовывается на каждую рассылку статусов (заметные лаги на мобильных) */
    setPresence((prev) => mergePresenceAll(prev, online, me?.id, Date.now()));
    /* Время входа онлайн-пользователей не храним: их статус отображается как
       «в сети», а момент ухода приходит отдельным extraLastSeen. Иначе объект
       lastSeen менялся бы каждые 15 с. */
    setLastSeen((prev) => mergeLastSeen(prev, ls, online));
  }, []);

  /* Звуки прямо в открытом чате: приход нового сообщения и удаление сообщения.
     Уважают переключатели «Уведомления»/«Звук» и мьют чата — как и тосты/пуши. */
  const handleSoundEvent = useCallback((ev: db.SoundEvent) => {
    const me = userRef.current;
    if (!me) return;
    const s = settingsRef.current;
    if (!s.notifications || s.sound === false) return;
    if (!ev.chatId || ev.chatId !== chatIdRef.current) return;
    if (db.isMuted(ev.chatId, me.id)) return;
    if (ev.kind === "message" && ev.senderId === me.id) return;
    if (!isAppInForeground()) return;
    try {
      if (ev.kind === "message") playPing("receive");
      else playDeleteSound();
    } catch { /* без звука */ }
  }, []);

  /* ---------- инициализация ---------- */
  useEffect(() => {
    let cancelled = false;
    void initNativeAppState();
    (async () => {
      await db.initDatabase({
        onInfo: handleInfo, onPresence: handlePresenceAll, onRt: handleRt,
        onPushFail: (m) => pushToast("error", __t("Не удалось отправить"), m),
        onSoundEvent: handleSoundEvent,
      });
      net.setSessionExpiredHandler(() => {
        teardownSession();
        unsubscribeFromPush().catch(console.error);
        resetPushInitialization();
        db.logoutLocal();
        setUser(null);
        net.setToken(null);
        setChatId(null);
        setNotifications([]);
        setUnreadNotificationsCount(0);
        setNotificationsLoaded(false);
        setNotificationsHasMore(false);
        notificationsOffsetRef.current = 0;
        pushToast("error", __t("Сессия истекла"), __t("Войдите в аккаунт заново"));
      });
      if (cancelled) return;
      // Инициализация модуля видеозвонков
      initCalls();
      initGroupCalls();
      // восстановление сессии: id из storage, либо sub из JWT, либо профиль с сервера
      const readSessionUserId = (): string | null => {
        try {
          const stored = sessionStorage.getItem(SESSION_KEY) ?? localStorage.getItem(SESSION_KEY);
          if (stored) return stored;
          const tok = net.getToken();
          const part = tok?.split(".")[1];
          if (part) {
            const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
            const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
            const payload = JSON.parse(atob(padded)) as { sub?: unknown; exp?: unknown };
            if (payload.exp && Date.now() > Number(payload.exp) * 1000) return null;
            if (typeof payload.sub === "string" && payload.sub) return payload.sub;
          }
        } catch { /* повреждённый storage/token — попробуем через сервер */ }
        return null;
      };
      const applyRestoredUser = (row: { id: string; name: string; username: string; avatar?: string | null; video_avatar?: string | null; status?: string | null; is_admin?: number | null; phone?: string | null; phone_verified?: number | null }) => {
        db.setCurrentUser(row.id);
        db.ensureSavedChat(row.id);
        db.ackIncomingDeliveries(row.id);
        setUser({ id: row.id, name: row.name, username: row.username, avatar: row.avatar ?? null, video_avatar: row.video_avatar ?? null, status: row.status ?? "", is_admin: Number(row.is_admin ?? 0), phone: row.phone ?? null, phone_verified: Number(row.phone_verified ?? 0) });
        setSettings(db.getSettings(row.id));
        /* Сессия запоминается в том же хранилище, где лежит токен: при
           «Запомнить меня» — localStorage (переживает перезапуск браузера/приложения). */
        try {
          if (localStorage.getItem("maxandra.token")) {
            sessionStorage.removeItem(SESSION_KEY);
            localStorage.setItem(SESSION_KEY, row.id);
          } else if (!sessionStorage.getItem(SESSION_KEY)) {
            sessionStorage.setItem(SESSION_KEY, row.id);
          }
        } catch { /* noop */ }
      };
      const sid = readSessionUserId();
      if (sid) {
        let u = db.getUser(sid);
        if (!u && net.isServer() && net.getToken()) {
          // снапшот мог ещё не дойти до sql.js/IndexedDB — ждём и пробуем снова
          await net.waitForSnapshot(2500);
          u = db.getUser(sid);
        }
        if (u) {
          applyRestoredUser(u);
        } else if (net.isServer() && net.getToken()) {
          // fallback: профиль не попал в локальный снапшот — запрашиваем с сервера
          try {
            const me = await net.authMe();
            if (me && me.id) {
              applyRestoredUser({
                id: String(me.id), name: String(me.name || ""), username: String(me.username || ""),
                avatar: (me.avatar as string | null) ?? null, video_avatar: (me.video_avatar as string | null) ?? null, status: String(me.status || ""), is_admin: Number(me.is_admin || 0),
                phone: typeof me.phone === "string" ? me.phone : null, phone_verified: Number(me.phone_verified || 0),
              });
              void db.resyncNow();
            }
          } catch (e) {
            // Если токен невалиден/истек — чистим и показываем экран входа
            if (e instanceof Error && (e.message.includes("401") || e.message.includes("403") || e.message.includes("Token expired"))) {
              net.setToken(null);
              try { localStorage.removeItem("maxandra.token"); sessionStorage.removeItem("maxandra.token"); localStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(SESSION_KEY); } catch { /* noop */ }
            }
          }
        }
      }
      if (!cancelled) {
        setCloud(net.isServer());
        setBooted(true);
      }
    })().catch((e) => {
      console.error("init failed:", e);
      setBooted(true);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- local real-time канал ---------- */
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const rt = new BroadcastChannel("maxandra-rt");
    rtRef.current = rt;
    rt.onmessage = (ev: MessageEvent) => handleRt((ev.data as Record<string, unknown>) ?? {});
    return () => { rt.close(); rtRef.current = null; };
  }, [handleRt]);

  /* ---------- presence heartbeat ---------- */
  useEffect(() => {
    if (!user) return;
    const post = () => {
      try { rtRef.current?.postMessage({ t: "presence", userId: user.id }); } catch { /* игнорируем */ }
      net.rtPresence(user.id);
      db.touchLastSeen(user.id);
    };
    post();
    const iv = window.setInterval(post, 8000);
    // чистим устаревшие статусы (новый объект — только если реально что-то изменилось,
    // чтобы не вызывать лишние перерисовки интерфейса).
    // В облачном режиме НЕ чистим: presence-all каждые 15 с полностью заменяет
    // карту, а протухание по метке стирало бы живые записи — «в сети» мигал.
    const prunePresence = window.setInterval(() => {
      if (net.isServer()) return;
      setPresence((p) => prunePresenceMap(p, Date.now()));
    }, 5000);
    /* «Печатает…» живёт ~3,2 с — проверяем чаще, чтобы индикатор не зависал
       на лишние секунды после того, как собеседник перестал печатать. */
    const pruneTyping = window.setInterval(() => {
      const nowTs = Date.now();
      setTyping((prev) => {
        let changed = false;
        const next: Record<string, Record<string, TypingInfo>> = {};
        for (const [cid, users] of Object.entries(prev)) {
          const alive = Object.fromEntries(Object.entries(users).filter(([, v]) => v.until > nowTs));
          if (Object.keys(alive).length !== Object.keys(users).length) changed = true;
          if (Object.keys(alive).length) next[cid] = alive;
        }
        return changed ? next : prev;
      });
    }, 1000);
    /* При закрытии вкладки/выходе мгновенно сообщаем локальным вкладкам,
       что пользователь больше не в сети (в серверном режиме это сделает
       закрытие WebSocket). */
    const announceOffline = () => {
      try { rtRef.current?.postMessage({ t: "presence-off", userId: user.id }); } catch { /* игнорируем */ }
    };
    window.addEventListener("pagehide", announceOffline);
    return () => {
      window.clearInterval(iv);
      window.clearInterval(prunePresence);
      window.clearInterval(pruneTyping);
      window.removeEventListener("pagehide", announceOffline);
      announceOffline();
    };
    // Зависимость — только идентификатор: смена имени/аватара не должна
    // на миг «выключать» присутствие пользователя.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  /* Настройки могли измениться на другом устройстве (settings.upsert в SQLite):
     подтягиваем их в React-состояние, иначе следующий локальный тумблер перезапишет
     свежие prefs/приватность старым снимком. */
  useEffect(() => {
    if (!user?.id) return;
    const fresh = db.getSettings(user.id);
    const cur = settingsRef.current;
    if (JSON.stringify(cur) !== JSON.stringify(fresh)) {
      settingsRef.current = fresh;
      setSettings(fresh);
    }
  }, [tick, user?.id]);

  /* ---------- тема и оформление ---------- */
  useEffect(() => {
    const mode = settings.theme;
    const apply = () => setEffectiveTheme(mode === "auto" ? (systemPrefersDark() ? "midnight" : "light") : mode);
    apply();
    let mq: MediaQueryList | null = null;
    if (mode === "auto") {
      try {
        mq = window.matchMedia("(prefers-color-scheme: dark)");
        mq.addEventListener?.("change", apply);
      } catch { /* игнорируем */ }
    }
    const hourly = window.setInterval(apply, 10 * 60 * 1000);
    return () => { mq?.removeEventListener?.("change", apply); window.clearInterval(hourly); };
  }, [settings.theme]);

  useEffect(() => {
    const root = document.documentElement;
    const p = settings.prefs;
    let disposed = false;
    root.dataset.motion = p.bgMotion ?? "lively";
    root.dataset.reducedMotion = p.reducedMotion ? "1" : "0";
    applyEnergySavingDom(root, normalizeEnergySaving(p.energySaving));
    /* Масштаб текста: пользовательский × системный размер шрифта ОС. */
    applyFontScale(p.fontScale ?? 1, getCurrentSystemFontScale());
    void syncSystemFontScale(p.fontScale ?? 1);
    const onAppStateForFont = (ev: Event) => {
      const active = (ev as CustomEvent<{ active?: boolean }>).detail?.active;
      if (active !== false) void syncSystemFontScale(settingsRef.current.prefs.fontScale ?? 1);
    };
    window.addEventListener("maxandra:app-state", onAppStateForFont);
    /* Слабому железу — плотные градиентные панели без backdrop-filter:
       на низком FPS blur 14px на больших площадях съедает кадровый бюджет GPU. */
    try {
      const cores = navigator.hardwareConcurrency || 8;
      const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 8;
      /* Телефоны часто сообщают 8 ядер и 8 ГБ, но их GPU всё равно слаб для
         backdrop-blur больших площадей — coarse-pointer + узкий экран = low */
      const coarseSmall = window.matchMedia("(pointer: coarse)").matches && window.innerWidth < 900;
      root.dataset.perf = cores <= 4 || mem <= 4 || coarseSmall || glassPerfDowngraded ? "low" : "full";
    } catch { /* noop */ }
    if (root.dataset.perf !== "low") startGlassPerfProbe();
    // Glass intensity: 0-100 -> 0-1
    root.style.setProperty("--glass-intensity", String(settings.glass / 100));
    // Also set data attribute for CSS selectors
    if (settings.glass === 0) {
      root.dataset.glass = "0";
    } else {
      root.dataset.glass = "1";
    }
    return () => { disposed = true; window.removeEventListener("maxandra:app-state", onAppStateForFont); };
  }, [settings.prefs, settings.glass]);

  /* ---------- действия ---------- */
  // Notification actions
  /* Зависимость от userRef, а не от состояния user: функцию вызывают сразу
     после setUser() в login/verifyTotp, когда state ещё не обновился —
     иначе ранний return оставлял колокольчик пустым до перезагрузки. */
  const loadNotifications = useCallback(async () => {
    if (!userRef.current || notificationsLoadingRef.current) return;
    notificationsLoadingRef.current = true;
    try {
      const res = await net.apiNotifications(50, 0, false);
      notificationsOffsetRef.current = res.notifications.length;
      setNotificationsHasMore(res.notifications.length >= 50);
      /* Сливаем с уже пришедшими по WS, чтобы не потерять уведомление,
         прилетевшее во время запроса. */
      setNotifications((prev) => {
        const merged: Notification[] = res.notifications.map((n) => ({ ...n }));
        const ids = new Set(merged.map((n) => n.id));
        for (const n of prev) if (!ids.has(n.id)) merged.push(n);
        merged.sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
        return merged.slice(0, 500);
      });
      setUnreadNotificationsCount(res.unreadCount);
      setNotificationsLoaded(true);
    } catch (e) {
      console.error("[notifications] load failed:", e);
      setNotificationsLoaded(false);
    } finally {
      notificationsLoadingRef.current = false;
    }
  }, []);

  /* Догрузка следующей страницы уведомлений с сервера (offset по загруженным). */
  const loadMoreNotifications = useCallback(async () => {
    if (!userRef.current || notificationsLoadingRef.current) return;
    notificationsLoadingRef.current = true;
    try {
      const res = await net.apiNotifications(50, notificationsOffsetRef.current, false);
      notificationsOffsetRef.current += res.notifications.length;
      setNotificationsHasMore(res.notifications.length >= 50);
      setNotifications((prev) => {
        const ids = new Set(prev.map((n) => n.id));
        const extra = res.notifications.filter((n) => !ids.has(n.id));
        if (!extra.length) return prev;
        return [...prev, ...extra].slice(0, 500);
      });
    } catch (e) {
      console.error("[notifications] load more failed:", e);
    } finally {
      notificationsLoadingRef.current = false;
    }
  }, []);

  /* Первичная загрузка уведомлений после восстановления сессии/входа:
     иначе колокольчик остаётся пустым до следующего входа. */
  useEffect(() => {
    if (booted && user && !notificationsLoaded) void loadNotifications();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booted, user, notificationsLoaded]);

  const markNotificationRead = useCallback(async (id: string) => {
    if (!user) return;
    const wasUnread = notifications.some((n) => n.id === id && !n.read);
    const ok = await net.apiNotificationRead([id]);
    if (!ok) return;
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: 1 } : n)));
    if (wasUnread) setUnreadNotificationsCount((prev) => Math.max(0, prev - 1));
  }, [user, notifications]);

  /* Автоматическое прочтение уведомлений открытого чата (в т.ч. при приходе
     сообщения, пока мы в чате): колокольчик не должен копить непрочитанные. */
  const markChatNotificationsRead = useCallback(async (chatId: string) => {
    if (!user || !chatId) return;
    const ids: string[] = [];
    for (const n of notifications) {
      if (n.read) continue;
      try {
        const pl = typeof n.payload === "string" ? JSON.parse(n.payload) as { chatId?: string } : (n.payload as { chatId?: string } | null);
        if (pl && String(pl.chatId || "") === chatId) ids.push(n.id);
      } catch { /* повреждённый payload — пропускаем */ }
    }
    /* Сервер помечает все уведомления чата (включая пропущенные, пока WS был
       отключён/переподключался), затем синхронизируем локальный счётчик. */
    const ok = await net.apiNotificationReadChat(chatId);
    if (!ok || !ids.length) return;
    const idSet = new Set(ids);
    setNotifications((prev) => prev.map((n) => (idSet.has(n.id) ? { ...n, read: 1 } : n)));
    setUnreadNotificationsCount((prev) => Math.max(0, prev - ids.length));
  }, [user, notifications]);

  /* После возврата сети/приложения обновляем уведомления: WS-кадр мог быть
     пропущен при обрыве (VPN/фон), и колокольчик не должен врать. */
  useEffect(() => {
    const refresh = () => { if (!document.hidden) void loadNotifications(); };
    const onAppState = (ev: Event) => {
      const active = (ev as CustomEvent<{ active?: boolean }>).detail?.active;
      if (active !== false) refresh();
    };
    window.addEventListener("online", refresh);
    window.addEventListener("maxandra:app-state", onAppState);
    return () => { window.removeEventListener("online", refresh); window.removeEventListener("maxandra:app-state", onAppState); };
  }, [loadNotifications]);

  /* Открытый и видимый чат: уведомления по нему считаются прочитанными. */
  useEffect(() => {
    if (!booted || !user || !chatId) return;
    const run = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      void markChatNotificationsRead(chatId);
    };
    run();
    document.addEventListener("visibilitychange", run);
    return () => document.removeEventListener("visibilitychange", run);
  }, [booted, user, chatId, notifications, markChatNotificationsRead]);

  const markAllNotificationsRead = useCallback(async () => {
    if (!user) return;
    const ok = await net.apiNotificationReadAll();
    if (!ok) return;
    setNotifications((prev) => prev.map((n) => ({ ...n, read: 1 })));
    setUnreadNotificationsCount(0);
  }, [user]);

  const deleteNotification = useCallback(async (id: string) => {
    if (!user) return;
    const wasUnread = notifications.some((n) => n.id === id && !n.read);
    const ok = await net.apiNotificationDelete(id);
    if (!ok) return;
    if (wasUnread) setUnreadNotificationsCount((c) => Math.max(0, c - 1));
    setNotifications((prev) => prev.filter((x) => x.id !== id));
  }, [user, notifications]);

  const clearAllNotifications = useCallback(async () => {
    if (!user) return;
    const ok = await net.apiNotificationsClear();
    if (!ok) return;
    notificationsOffsetRef.current = 0;
    setNotificationsHasMore(false);
    setNotifications([]);
    setUnreadNotificationsCount(0);
  }, [user]);

  const login = useCallback(async (username: string, password: string, remember: boolean) => {
    const keep = remember || net.isNativeShell();
    net.setTokenPersistLocal(keep);
    const r = await db.loginUser(username, password);
    const u = r.user;
    if (r.totp_required) {
      /* Требуется подтверждение 2FA — сохраняем пользователя во временном состоянии */
      totpRememberRef.current = keep;
      setPendingTotpUser(u);
      setPendingTotpToken(r.totpToken ?? null);
      return;
    }
    try {
      if (keep) { sessionStorage.removeItem(SESSION_KEY); localStorage.setItem(SESSION_KEY, u.id); }
      else { localStorage.removeItem(SESSION_KEY); sessionStorage.setItem(SESSION_KEY, u.id); }
    } catch { /* игнорируем */ }
    const prevUid = db.getCurrentUser();
    if (prevUid && prevUid !== u.id) {
      teardownSession();
      unsubscribeFromPush().catch(console.error);
      resetPushInitialization();
      db.logoutLocal();
      setNotifications([]);
      setUnreadNotificationsCount(0);
      setNotificationsLoaded(false);
    }
    db.setCurrentUser(u.id);
    await db.resyncNow();
    const fresh = db.getUser(u.id) ?? u;
    db.ackIncomingDeliveries(u.id);
    setUser({ id: fresh.id, name: fresh.name, username: fresh.username, avatar: fresh.avatar, video_avatar: fresh.video_avatar ?? null, status: fresh.status, is_admin: fresh.is_admin, phone: fresh.phone ?? null, phone_verified: fresh.phone_verified ?? 0 });
    setSettings(applyAppearanceOnLogin(u.id, db.getSettings(u.id)));
    setProfileUserId(null);
    router.navigate(router.currentPath(), true);
    db.ensureSavedChat(u.id);
    initPushNotifications(u.id).catch(console.error);
    loadNotifications();
    pushToast("success", __t("Добро пожаловать, {0}!", { 0: u.name }));
  }, [pushToast, loadNotifications]);

  const loginWithToken = useCallback(async (tokenValue: string, userHint?: Record<string, unknown> | null) => {
    const jwt = String(tokenValue || "");
    if (!jwt) throw new Error(__t("Нет токена для входа"));
    net.setTokenPersistLocal(true);
    net.setToken(jwt);
    let row: Record<string, unknown> | null = userHint ?? null;
    if (!row?.id) row = await net.authMe();
    const uid = String(row.id || "");
    if (!uid) throw new Error(__t("Не удалось получить профиль"));
    try {
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.setItem(SESSION_KEY, uid);
    } catch { /* noop */ }
    const prevUid = db.getCurrentUser();
    if (prevUid && prevUid !== uid) {
      teardownSession();
      unsubscribeFromPush().catch(console.error);
      resetPushInitialization();
      db.logoutLocal();
      setNotifications([]);
      setUnreadNotificationsCount(0);
      setNotificationsLoaded(false);
    }
    db.setCurrentUser(uid);
    await db.resyncNow();
    const fresh = db.getUser(uid) ?? row;
    db.ackIncomingDeliveries(uid);
    setUser({
      id: uid, name: String(fresh.name || ""), username: String(fresh.username || ""),
      avatar: (fresh.avatar as string | null) ?? null,
      video_avatar: (fresh.video_avatar as string | null) ?? null,
      status: String(fresh.status || ""),
      is_admin: Number(fresh.is_admin ?? 0),
      phone: (fresh.phone as string | null) ?? null,
      phone_verified: Number(fresh.phone_verified ?? 0),
    });
    setSettings(applyAppearanceOnLogin(uid, db.getSettings(uid)));
    setProfileUserId(null);
    setPendingTotpUser(null);
    setPendingTotpToken(null);
    db.ensureSavedChat(uid);
    router.navigate("/", true);
    initPushNotifications(uid).catch(console.error);
    loadNotifications();
  }, [loadNotifications]);

  const verifyTotp = useCallback(async (code: string) => {
    const u = pendingTotpUser;
    if (!u) throw new Error(__t("Нет пользователя для подтверждения 2FA"));
    const remember = totpRememberRef.current;
    const keep = remember || net.isNativeShell();
    net.setTokenPersistLocal(keep);
    const r = await net.authVerifyTOTP(u.id, code, pendingTotpToken ?? undefined);
    net.setToken(r.token);
    try {
      if (keep) { sessionStorage.removeItem(SESSION_KEY); localStorage.setItem(SESSION_KEY, u.id); }
      else { localStorage.removeItem(SESSION_KEY); sessionStorage.setItem(SESSION_KEY, u.id); }
    } catch { /* игнорируем */ }
    const prevUid = db.getCurrentUser();
    if (prevUid && prevUid !== u.id) {
      teardownSession();
      unsubscribeFromPush().catch(console.error);
      resetPushInitialization();
      db.logoutLocal();
      setNotifications([]);
      setUnreadNotificationsCount(0);
      setNotificationsLoaded(false);
    }
    db.setCurrentUser(u.id);
    await db.resyncNow();
    const fresh = db.getUser(u.id) ?? u;
    db.ackIncomingDeliveries(u.id);
    setUser({ id: fresh.id, name: fresh.name, username: fresh.username, avatar: fresh.avatar, video_avatar: fresh.video_avatar ?? null, status: fresh.status, is_admin: fresh.is_admin, phone: fresh.phone ?? null, phone_verified: fresh.phone_verified ?? 0 });
    setSettings(applyAppearanceOnLogin(u.id, db.getSettings(u.id)));
    setProfileUserId(null);
    setPendingTotpUser(null);
    setPendingTotpToken(null);
    router.navigate(router.currentPath(), true);
    db.ensureSavedChat(u.id);
    initPushNotifications(u.id).catch(console.error);
    loadNotifications();
    pushToast("success", __t("Добро пожаловать, {0}!", { 0: u.name }));
  }, [pendingTotpUser, pendingTotpToken, pushToast, loadNotifications]);

  /* Отмена окна 2FA: возврат к форме входа (раньше окно нельзя было закрыть). */
  const cancelTotp = useCallback(() => {
    setPendingTotpUser(null);
    setPendingTotpToken(null);
  }, []);

  /* Установка/снятие номера телефона на своём аккаунте (без SMS):
     номер нужен только чтобы контакты могли найти вас по нему. */
  const setPhoneNumber = useCallback(async (phone: string) => {
    const r = await net.setPhoneNumber(phone);
    const me = userRef.current;
    if (me) db.updateLocalPhone(me.id, r.phone ?? null);
    setUser((prev) => (prev ? { ...prev, phone: r.phone ?? null, phone_verified: 0 } : prev));
    if (r.phone) pushToast("success", __t("Номер {0} сохранён", { 0: r.phone }));
    else pushToast("success", __t("Номер телефона удалён"));
  }, [pushToast]);

  const register = useCallback(async (name: string, username: string, password: string, email: string, remember: boolean, termsAccepted?: boolean, privacyAccepted?: boolean, phone?: string) => {
    const keep = remember || net.isNativeShell();
    net.setTokenPersistLocal(keep);
    const u = await db.registerUser(name, username, password, email || undefined, termsAccepted, privacyAccepted, phone);
    try {
      if (keep) { sessionStorage.removeItem(SESSION_KEY); localStorage.setItem(SESSION_KEY, u.id); }
      else { localStorage.removeItem(SESSION_KEY); sessionStorage.setItem(SESSION_KEY, u.id); }
    } catch { /* игнорируем */ }
    db.setCurrentUser(u.id);
    await db.resyncNow();
    db.ensureSavedChat(u.id);
    db.ackIncomingDeliveries(u.id);
    setUser({ id: u.id, name: u.name, username: u.username, avatar: u.avatar, video_avatar: u.video_avatar ?? null, status: u.status, is_admin: u.is_admin, phone: u.phone ?? null, phone_verified: u.phone_verified ?? 0 });
    // Новый аккаунт: закрепляем выбранное на онбординге оформление в его настройках
    const merged = applyAppearanceOnLogin(u.id, db.getSettings(u.id));
    setSettings(merged);
    setTab("chats");
    setChatId(null);
    initPushNotifications(u.id).catch(console.error);
    loadNotifications();
    pushToast("success", __t("Аккаунт создан. Добро пожаловать, {0}!", { 0: u.name }));
  }, [pushToast, loadNotifications]);

  const logout = useCallback(() => {
    /* Порядок ВАЖЕН: сначала отписка от push (нужны текущие подписка/токен и авторизация),
       затем серверный логаут, и только потом сброс состояния. Раньше reset шёл первым
       и обнулял подписку — отписка становилась no-op, и push продолжали приходить
       уже залогиненному-никем браузеру. */
    teardownSession();
    unsubscribeFromPush().catch(console.error);
    try { localStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(SESSION_KEY); } catch { /* игнорируем */ }
    void net.apiLogout(); // завершаем сессию на сервере (до сброса токена)
    // Синхронно сбрасываем флаг инициализации push, чтобы при следующем входе
    // (возможно, другим пользователем) push-подписка зарегистрировалась заново.
    resetPushInitialization();

    net.setToken(null);
    db.logoutLocal();
    setUser(null);
    setChatId(null);
    setHighlight(null);
    setProfileUserId(null);
    /* не показываем статусы предыдущей сессии при входе другим аккаунтом */
    setPresence({});
    setLastSeen({});
    setTyping({});
    setNotifications([]);
    setUnreadNotificationsCount(0);
    setNotificationsLoaded(false);
    setTab("chats");
    router.navigate("/", true); // сброс адреса на список чатов
  }, []);

  const saveProfile = useCallback(async (patch: { name?: string; username?: string; status?: string; avatar?: string | null; videoAvatar?: string | null; birthDate?: string | null; birthDateDisplay?: string; profileStoriesAudience?: string; profileSavedStories?: boolean | number; profileAvatarsVisibility?: string; pinnedChannelId?: string | null; pinnedChannelVisibility?: string }) => {
    const me = userRef.current;
    if (!me) return;
    if (patch.name !== undefined && patch.name.trim().length < 2) throw new Error(__t("Имя: минимум 2 символа"));
    if (patch.username !== undefined && !/^[a-z0-9_.-]{4,24}$/.test(patch.username.trim().toLowerCase()))
      throw new Error(__t("Логин: 4–24 символа, латиница, цифры, «_», «.» и «-»"));
    /* Локально применяем сразу (оптимистично), но ждём ответа сервера: при
       отказе (4xx) откатываем профиль и показываем ошибку, иначе UI врал бы
       «сохранено», а после перезагрузки всё откатывалось. */
    const before: { name: string; username: string; status: string; avatar: string | null; videoAvatar?: string | null } = { name: me.name, username: me.username, status: me.status, avatar: me.avatar };
    if (patch.videoAvatar !== undefined) before.videoAvatar = me.video_avatar ?? null;
    const beforeBirth = db.getUser(me.id)?.birth_date ?? null;
    const beforeBirthDisplay = db.getUser(me.id)?.birth_date_display ?? "full";
    const beforeAudience = db.getUser(me.id)?.profile_stories_audience ?? "all";
    const beforeSaved = Number(db.getUser(me.id)?.profile_saved_stories ?? 1) ? 1 : 0;
    const beforeAvatarsVis = db.getUser(me.id)?.profile_avatars_visibility ?? "all";
    const beforePinnedId = db.getUser(me.id)?.pinned_channel_id ?? null;
    const beforePinnedVis = db.getUser(me.id)?.pinned_channel_visibility ?? "all";
    const pending = db.updateUserProfile(me.id, patch);
    const fresh = db.getUser(me.id);
    if (fresh) setUser({ id: fresh.id, name: fresh.name, username: fresh.username, avatar: fresh.avatar, video_avatar: fresh.video_avatar ?? null, status: fresh.status, is_admin: fresh.is_admin, phone: fresh.phone ?? null, phone_verified: fresh.phone_verified ?? 0 });
    if (!net.isServer()) { pushToast("success", __t("Профиль обновлён")); return; }
    const ok = await pending;
    if (ok) { pushToast("success", __t("Профиль обновлён")); return; }
    /* Сервер отклонил (или не достучались) — откатываем локальное изменение. */
    await db.updateUserProfile(me.id, { ...before, ...(patch.birthDate !== undefined ? { birthDate: beforeBirth } : {}), ...(patch.birthDateDisplay !== undefined ? { birthDateDisplay: beforeBirthDisplay } : {}), ...(patch.profileStoriesAudience !== undefined ? { profileStoriesAudience: beforeAudience } : {}), ...(patch.profileSavedStories !== undefined ? { profileSavedStories: beforeSaved } : {}), ...(patch.profileAvatarsVisibility !== undefined ? { profileAvatarsVisibility: beforeAvatarsVis } : {}), ...(patch.pinnedChannelId !== undefined ? { pinnedChannelId: beforePinnedId } : {}), ...(patch.pinnedChannelVisibility !== undefined ? { pinnedChannelVisibility: beforePinnedVis } : {}) });
    const back = db.getUser(me.id);
    if (back) setUser({ id: back.id, name: back.name, username: back.username, avatar: back.avatar, video_avatar: back.video_avatar ?? null, status: back.status, is_admin: back.is_admin, phone: back.phone ?? null, phone_verified: back.phone_verified ?? 0 });
    pushToast("error", __t("Профиль не сохранён"), __t("Проверьте данные или соединение"));
  }, [pushToast]);

  const updateSettings = useCallback((patch: Partial<Omit<Settings, "prefs">> & { prefs?: db.Prefs }) => {
    const me = userRef.current;
    /* Считаем next из settingsRef и сохраняем ВНЕ setState-апдейтера: раньше
       сохранение (SQL + persist + WS-push) жило внутри апдейтера, который
       React вправе вызвать дважды — настройки писались по два раза. */
    const prev = settingsRef.current;
    const next: Settings = { ...prev, ...patch, prefs: patch.prefs ? { ...patch.prefs } : prev.prefs };
    settingsRef.current = next;
    setSettings(next);
    if (me) {
      db.saveSettings(me.id, next);
      // Держим пред-настройки в актуальном состоянии, чтобы старый выбор с экрана входа
      // не перекрыл тему/язык, изменённые уже внутри аккаунта.
      saveAppearance({ theme: next.theme, glass: next.glass, bgMotion: next.prefs.bgMotion, language: next.prefs.language });
    } else {
      // До входа: сохраняем оформление как пред-настройки, чтобы они пережили перезагрузку
      saveAppearance({ theme: next.theme, glass: next.glass, bgMotion: next.prefs.bgMotion, language: next.prefs.language });
    }
  }, []);

  /* Отключение функциональных cookies возвращает стандартное оформление. */
  const resetAppearanceForConsent = useCallback(() => {
    const prev = settingsRef.current;
    const next: Settings = {
      ...prev,
      theme: DEFAULT_SETTINGS.theme,
      glass: DEFAULT_SETTINGS.glass,
      prefs: { ...prev.prefs, bgMotion: DEFAULT_SETTINGS.prefs.bgMotion, language: DEFAULT_SETTINGS.prefs.language },
    };
    if (next.theme === prev.theme && next.glass === prev.glass && next.prefs.bgMotion === prev.prefs.bgMotion && next.prefs.language === prev.prefs.language) return;
    settingsRef.current = next;
    setSettings(next);
    try { localStorage.removeItem(APPEARANCE_KEY); } catch { /* noop */ }
    const me = userRef.current;
    if (me) db.saveSettings(me.id, next);
  }, []);
  useEffect(() => {
    const onConsent = (e: Event) => {
      const d = (e as CustomEvent<{ functional?: boolean }>).detail;
      if (d && d.functional === false) resetAppearanceForConsent();
    };
    window.addEventListener("maxandra:functional-consent", onConsent);
    if (!functionalConsentEnabled()) resetAppearanceForConsent();
    return () => window.removeEventListener("maxandra:functional-consent", onConsent);
  }, [resetAppearanceForConsent]);
  useEffect(() => {
    if (!functionalConsentEnabled()) resetAppearanceForConsent();
  }, [user?.id, resetAppearanceForConsent]);

  /* ---------- навигация (действия пишут URL, состояние восстанавливается из него) ---------- */
  /* Адреса чатов: ЛС — /chat/<логин собеседника>, Избранное — /chat/saved_messages,
     публичные каналы/группы — /channel|group/<slug>, приватные — /+<slug>, иначе /chat/<id>. */
  const chatPath = useCallback((id: string) => {
    const me = userRef.current;
    if (db.isPendingDirectId(id)) {
      const otherId = db.pendingDirectOtherId(id);
      const u = otherId ? db.getUser(otherId) : null;
      return u ? router.directChatPath(u) : "/";
    }
    const meta = me ? db.getChatMeta(id, me.id) : null;
    if (!meta) return "/chat/" + id;
    if (meta.type === "direct") return router.directChatPath(meta.other);
    return router.chatInvitePath(meta.type, meta.privacy, meta.inviteLink) ?? "/chat/" + id;
  }, []);
  const openChat = useCallback((id: string, opts?: { highlight?: string }) => {
    if (opts?.highlight) setHighlight({ chatId: id, msgId: opts.highlight });
    router.navigate(chatPath(id));
  }, [chatPath]);
  const closeChat = useCallback(() => router.back("/"), []);
  const clearHighlight = useCallback(() => setHighlight(null), []);
  const openUserProfile = useCallback((id: string, username?: string) => {
    const u = db.getUser(id) ?? (username ? { id, username } : null);
    router.navigate(router.userProfilePath(u ?? { id }));
  }, []);
  /* Открыть личный чат по логину собеседника (адрес /chat/<логин>).
     Если профиля нет в локальном кэше — ищем на сервере. */
  const openDirectByUsername = useCallback((raw: string, highlight?: string | null) => {
    const me = userRef.current;
    if (!me) return;
    let un = String(raw || "").trim().replace(/^@/, "").toLowerCase();
    try { un = decodeURIComponent(un).toLowerCase(); } catch { /* уже декодировано */ }
    if (!un) return;
    const apply = (cid: string) => {
      setTab("chats");
      setChatId(cid);
      setProfileUserId(null);
      if (highlight) setHighlight({ chatId: cid, msgId: highlight });
    };
    const localUser = db.getUserByUsername(un);
    if (localUser) { apply(db.openDirectChat(me.id, localUser.id)); return; }
    if (!db.isServer()) return;
    void net.apiSearchUsers(un).then((rows) => {
      const hit = rows.find((x) => String(x.username || "").toLowerCase() === un);
      if (!hit) return;
      db.cachePublicUsers(rows);
      apply(db.openDirectChat(me.id, String(hit.id)));
    }).catch(() => { /* сеть недоступна — повторим при следующем переходе */ });
  }, []);
  const closeUserProfile = useCallback(() => {
    /* вернуться на страницу, поверх которой был открыт профиль */
    const t = tabRef.current;
    const c = chatIdRef.current;
    const backPaths: Record<Tab, string> = {
      chats: c ? chatPath(c) : "/", friends: "/friends", settings: "/settings", profile: "/profile", admin: "/admin",
    };
    router.back(backPaths[t] ?? "/");
  }, [chatPath]);
  const setTabNav = useCallback((t: Tab) => {
    const pathMap: Record<Tab, string> = {
      chats: "/", friends: "/friends", settings: "/settings", profile: "/profile", admin: "/admin",
    };
    router.navigate(pathMap[t]);
  }, []);

  /* Переход по ссылке на канал или группу (/+… или /c/…).
     - уже участник  → сразу открываем чат, в адресе остаётся ссылка;
     - не участник   → показываем превью (название, аватар, участники) с кнопкой «Вступить». */
  const resolveInviteLink = useCallback(
    async (code: string, kind?: "channel" | "group") => {
      const me = userRef.current;
      if (!me) return; // ещё не вошли — обработаем после загрузки
      const norm = String(code || "").replace(/^\++/, "").toLowerCase();
      let info: InvitePreview | null = null;
      let isMember = false;
      /* /channel/<slug> — только публичные каналы, /group/<slug> — только публичные группы;
         /+<slug> и /c/<slug> работают для любых ссылок (включая приватные). */
      const matchesKind = (t: { type?: string; privacy?: string } | null | undefined) =>
        !kind || (t?.type === kind && t?.privacy === "public");

      const local = db.findChatByCodeLocal(norm);
      if (local && matchesKind(local)) {
        const meta = db.getChatMeta(local.id, me.id);
        info = {
          code: norm, chatId: local.id, title: local.title || __t("Без названия"),
          description: meta?.description ?? "", avatar: meta?.avatar ?? null,
          members: meta?.members.length ?? 0, type: local.type, privacy: local.privacy === "private" ? "private" : "public",
        };
        isMember = !!meta?.members.find((x) => x.id === me.id);
      } else if (db.isServer()) {
        const r = await net.apiChannelByLink(norm);
        if (r && matchesKind(r)) {
          info = {
            code: norm, chatId: r.id, title: r.title || __t("Без названия"), description: r.description,
            avatar: r.avatar, members: r.members, type: r.type, privacy: r.privacy,
          };
          isMember = r.joined === 1;
        }
      }

      if (!info) {
        console.warn(__t("[router] канал/группа по ссылке не найдены:"), norm);
        pushToast("error", __t("Ссылка недействительна"), __t("Канал или группа не найдены — возможно, ссылка устарела"));
        router.navigate("/", true);
        return;
      }
      if (isMember) {
        /* уже участник — просто открываем, адрес (/+slug) не переписываем */
        setInvitePreview(null);
        setTab("chats");
        setChatId(info.chatId);
        setProfileUserId(null);
      } else {
        setInvitePreview(info);
      }
    },
    [pushToast]
  );

  /* Подтверждение вступления из превью-модалки */
  const acceptInvite = useCallback(async () => {
    const me = userRef.current;
    if (!me || joiningInvite) return;
    const p = invitePreview;
    if (!p) return;
    setJoiningInvite(true);
    try {
      let chatId: string | null = p.chatId;
      if (db.isServer()) {
        const r = await net.apiJoinChannel(p.code);
        if (!r?.chatId) {
          pushToast("error", __t("Не удалось вступить"), __t("Попробуйте позже"));
          return;
        }
        chatId = r.chatId;
        await db.resyncNow();
      } else if (chatId) {
        db.joinChannel(chatId, me.id); // локальный режим
      }
      if (chatId) {
        setInvitePreview(null);
        setTab("chats");
        setChatId(chatId);
        setProfileUserId(null);
        pushToast("success", p.type === "channel" ? __t("Вы подписались на канал") : __t("Вы вступили в группу"), p.title);
      } else {
        pushToast("error", __t("Не удалось вступить"), __t("Попробуйте ещё раз"));
      }
    } finally {
      setJoiningInvite(false);
    }
  }, [invitePreview, joiningInvite, pushToast]);

  const closeInvitePreview = useCallback(() => {
    setInvitePreview(null);
    /* возвращаемся в тот чат, из которого была открыта ссылка (а не к списку чатов) */
    const c = chatIdRef.current;
    router.back(c ? chatPath(c) : "/");
  }, [chatPath]);

  /* ---------- синхронизация «URL → состояние» ---------- */
  useEffect(() => {
    if (!booted) return; // ждём инициализации БД и восстановления сессии
    const apply = () => {
      /* Переход между экранами/чатами — не срочное обновление: React может
         прерывать рендер тяжёлого экрана и не блокировать анимацию перехода. */
      startTransition(() => {
        const r = router.currentRoute();
        switch (r.name) {
        case "chats":
          setTab("chats"); setChatId(null); setProfileUserId(null); break;
        case "chat": {
          const me = userRef.current;
          const idOr = r.chatId;
          let hl: string | null = null;
          try { hl = new URLSearchParams(window.location.search).get("highlight"); } catch { /* noop */ }
          if (idOr === router.SAVED_MESSAGES_SLUG) {
            setTab("chats"); setProfileUserId(null);
            if (me) {
              const chatId = db.ensureSavedChat(me.id);
              setChatId(chatId);
              if (hl) setHighlight({ chatId, msgId: hl });
            }
            break;
          }
          if (me && db.getChatMeta(idOr, me.id)) {
            setTab("chats"); setProfileUserId(null);
            setChatId(idOr);
            if (hl) setHighlight({ chatId: idOr, msgId: hl });
            break;
          }
          /* Логин собеседника (новый канонический вид) или UUID (совместимость). */
          const uname = decodeURIComponent(idOr).replace(/^@/, "").toLowerCase();
          if (me && db.getUserByUsername(uname)) {
            openDirectByUsername(uname, hl);
            break;
          }
          setTab("chats"); setProfileUserId(null);
          setChatId(idOr);
          if (me && db.isServer() && /^[a-z0-9_.-]{4,24}$/.test(uname)) {
            void net.apiSearchUsers(uname).then((rows) => {
              const hit = rows.find((x) => String(x.username || "").toLowerCase() === uname);
              if (!hit) return;
              db.cachePublicUsers(rows);
              openDirectByUsername(uname, hl);
            }).catch(() => { /* останется экран «Чат недоступен» */ });
          }
          break;
        }
        case "userChat":
          openDirectByUsername(r.username);
          break;
        case "savedMessages": {
          const me = userRef.current;
          if (me && (me.username === r.username || r.username === router.SAVED_MESSAGES_SLUG)) {
            const chatId = db.ensureSavedChat(me.id);
            setTab("chats"); setChatId(chatId); setProfileUserId(null);
          } else {
            setTab("chats"); setChatId(null); setProfileUserId(null);
          }
          break;
        }
        case "friends":
          setTab("friends"); setChatId(null); setProfileUserId(null); break;
        case "search":
          /* Страница глобального поиска рендерится из маршрута в Shell; базовый таб — чаты. */
          setTab("chats"); setChatId(null); setProfileUserId(null); break;
        case "profile":
          setTab("profile"); setChatId(null); setProfileUserId(null); break;
        case "settings":
          setTab("settings"); setChatId(null); setProfileUserId(null); break;
        case "adminDashboard":
        case "adminUsers":
        case "adminUserDetail":
        case "adminChats":
        case "adminChatDetail":
        case "adminChannels":
        case "adminGroups":
        case "adminMessages":
        case "adminSecurity":
        case "adminAudit":
        case "adminModeration":
        case "adminSupport":
        case "adminSupportTicket":
        case "adminSettings":
          if (userRef.current?.is_admin === 1) {
            setTab("admin"); setChatId(null); setProfileUserId(null);
          } else {
            pushToast("error", __t("Доступ запрещён"), __t("Эти страницы доступны только администраторам"));
            setTab("chats"); setChatId(null); setProfileUserId(null);
            router.navigate("/", true);
          }
          break;
        case "user": {
          /* /user/<логин> (или UUID для совместимости). */
          const key = decodeURIComponent(r.userId || "").replace(/^@/, "").trim();
          const byId = db.getUser(key);
          if (byId) { setProfileUserId(byId.id); break; }
          const byName = db.getUserByUsername(key);
          if (byName) { setProfileUserId(byName.id); break; }
          const un = key.toLowerCase();
          if (!db.isServer() || !/^[a-z0-9_.-]{4,24}$/.test(un)) { setProfileUserId(null); break; }
          void net.apiSearchUsers(un).then((rows) => {
            const hit = rows.find((x) => String(x.username || "").toLowerCase() === un);
            if (!hit) { setProfileUserId(null); return; }
            db.cachePublicUsers(rows);
            setProfileUserId(String(hit.id));
          }).catch(() => setProfileUserId(null));
          break;
        }
        case "channelLink":
          void resolveInviteLink(r.code, r.kind); break;
        case "verifyEmail":
          break; // страница подтверждения рендерится из маршрута в App, таб не трогаем
      }
        /* вернулись со ссылки (кнопкой «назад» браузера) — закрываем превью приглашения */
        if (r.name !== "channelLink") setInvitePreview(null);
      });
    };
    apply();
    return router.subscribe(apply);
  }, [booted, resolveInviteLink, openDirectByUsername, user?.id]);

  const sendTyping = useCallback((cid: string) => {
    const me = userRef.current;
    if (!me) return;
    const nowTs = Date.now();
    if (nowTs - lastTypingSent.current < 1500) return;
    lastTypingSent.current = nowTs;
    try { rtRef.current?.postMessage({ t: "typing", chatId: cid, userId: me.id, name: me.name }); } catch { /* игнорируем */ }
    net.rtTyping(cid, me.id, me.name);
  }, []);

  const clearTyping = useCallback((cid: string, uid: string) => {
    setTyping((prev) => {
      const chat = prev[cid];
      if (!chat || !chat[uid]) return prev;
      const nextChat = { ...chat };
      delete nextChat[uid];
      const next = { ...prev };
      if (Object.keys(nextChat).length) next[cid] = nextChat;
      else delete next[cid];
      return next;
    });
  }, []);

  /* Данные: новая ссылка при любом изменении состояния (включая tick от БД).
     Действия: deps — только сами колбэки. Никакой зависимости от tick/presence/
     typing/notifications: объект действий не меняется от мутаций БД, поэтому
     потребители useAppActions() не ре-рендерятся от чужих тиков. Немногие
     колбэки с собственными deps (togglePlay от isPlaying, next/prevTrack от
     currentTrack/playlist, mark* от user, verifyTotp от pendingTotp*,
     acceptInvite от invitePreview/joiningInvite) меняют объект только при
     изменении своих зависимостей — семантика колбэков не тронута. */
  const stateValue = useMemo<AppState>(
    () => ({
      booted, cloud, user, pendingTotpUser, settings, effectiveTheme, tab, chatId, highlight, tick, toasts, presence, lastSeen, typing, profileUserId,
      invitePreview, joiningInvite, isAdmin: user?.is_admin === 1,
      notifications, unreadNotificationsCount, notificationsLoaded, notificationsHasMore,
    }),
    [booted, cloud, user, pendingTotpUser, settings, effectiveTheme, tab, chatId, highlight, tick, toasts, presence, lastSeen, typing, profileUserId,
      invitePreview, joiningInvite,
      notifications, unreadNotificationsCount, notificationsLoaded, notificationsHasMore]
  );

  const actionsValue = useMemo<AppActions>(
    () => ({
      acceptInvite, closeInvitePreview,
      setTab: setTabNav, openChat, closeChat, clearHighlight, openUserProfile, closeUserProfile, pushToast, dismissToast,
      login, loginWithToken, register, verifyTotp, cancelTotp, setPhoneNumber, logout, saveProfile, updateSettings, sendTyping, clearTyping,
      loadNotifications, loadMoreNotifications, markNotificationRead, markChatNotificationsRead, markAllNotificationsRead, deleteNotification, clearAllNotifications,
    }),
    [acceptInvite, closeInvitePreview,
      setTabNav, openChat, closeChat, clearHighlight, openUserProfile, closeUserProfile, pushToast, dismissToast,
      login, loginWithToken, register, verifyTotp, cancelTotp, setPhoneNumber, logout, saveProfile, updateSettings, sendTyping, clearTyping,
      loadNotifications, loadMoreNotifications, markNotificationRead, markChatNotificationsRead, markAllNotificationsRead, deleteNotification, clearAllNotifications]
  );

  return (
    <ActionsCtx.Provider value={actionsValue}>
      <StateCtx.Provider value={stateValue}>
        {children}
        <CallUI />
        <GroupCallUI />
      </StateCtx.Provider>
    </ActionsCtx.Provider>
  );
}