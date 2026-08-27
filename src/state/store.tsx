import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import * as db from "../lib/db";
import * as net from "../lib/net";
import * as router from "../lib/router";
import { uid, playPing } from "../lib/utils";
import { resetPushInitialization, unsubscribeFromPush, initPushNotifications } from "../lib/push";
import { initCalls } from "../lib/calls";
import { CallUI } from "../components/CallUI";

const SESSION_KEY = "maxandra.session";

export type Tab = "chats" | "friends" | "settings" | "profile";
export interface SessionUser { id: string; name: string; username: string; avatar: string | null; status: string }
export interface Settings { theme: db.ThemeId; sound: boolean; notifications: boolean; glass: boolean; calls_seen: number; prefs: db.Prefs }
export interface TypingInfo { userId: string; name: string; until: number }
export interface Toast { id: string; kind: "success" | "error" | "info"; title: string; text?: string }

const DEFAULT_SETTINGS: Settings = {
  theme: "midnight", sound: true, notifications: true, glass: true, calls_seen: 0, prefs: { ...db.DEFAULT_PREFS },
};

/* Пред-настройки оформления: применяются и сохраняются ещё до входа/регистрации. */
const APPEARANCE_KEY = "maxandra.appearance";
export interface Appearance { theme?: db.ThemeId; glass?: boolean; bgMotion?: "off" | "calm" | "lively" }
function loadAppearance(): Appearance {
  try {
    const raw = localStorage.getItem(APPEARANCE_KEY);
    return raw ? (JSON.parse(raw) as Appearance) : {};
  } catch { return {}; }
}
function saveAppearance(a: Appearance) {
  try { localStorage.setItem(APPEARANCE_KEY, JSON.stringify(a)); } catch { /* игнорируем */ }
}
function settingsWithAppearance(base: Settings, app: Appearance): Settings {
  return {
    ...base,
    theme: app.theme ?? base.theme,
    glass: app.glass ?? base.glass,
    prefs: { ...base.prefs, bgMotion: app.bgMotion ?? base.prefs.bgMotion },
  };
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

interface AppCtx {
  booted: boolean;
  cloud: boolean;
  user: SessionUser | null;
  settings: Settings;
  effectiveTheme: Exclude<db.ThemeId, "auto">;
  tab: Tab;
  chatId: string | null;
  highlight: { chatId: string; msgId: string } | null;
  tick: number;
  toasts: Toast[];
  presence: Record<string, number>;
  lastSeen: Record<string, number>;
  typing: Record<string, TypingInfo>;
  profileUserId: string | null;
  invitePreview: InvitePreview | null;
  joiningInvite: boolean;
  acceptInvite: () => Promise<void>;
  closeInvitePreview: () => void;
  setTab: (t: Tab) => void;
  openChat: (id: string, opts?: { highlight?: string }) => void;
  closeChat: () => void;
  clearHighlight: () => void;
  openUserProfile: (id: string) => void;
  closeUserProfile: () => void;
  pushToast: (kind: Toast["kind"], title: string, text?: string) => void;
  dismissToast: (id: string) => void;
  login: (username: string, password: string, remember: boolean) => Promise<void>;
  register: (name: string, username: string, password: string, remember: boolean) => Promise<void>;
  logout: () => void;
  saveProfile: (patch: { name?: string; username?: string; status?: string; avatar?: string | null }) => Promise<void>;
  updateSettings: (patch: Partial<Omit<Settings, "prefs">> & { prefs?: db.Prefs }) => void;
  sendTyping: (chatId: string) => void;
}

const Ctx = createContext<AppCtx | null>(null);
export function useApp(): AppCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp вне провайдера");
  return v;
}

function systemPrefersDark(): boolean {
  try { return window.matchMedia("(prefers-color-scheme: dark)").matches; } catch { return true; }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [booted, setBooted] = useState(false);
  const [cloud, setCloud] = useState(false);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [settings, setSettings] = useState<Settings>(() => settingsWithAppearance(DEFAULT_SETTINGS, loadAppearance()));
  const [effectiveTheme, setEffectiveTheme] = useState<Exclude<db.ThemeId, "auto">>("midnight");
  const [tab, setTab] = useState<Tab>("chats");
  const [chatId, setChatId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<{ chatId: string; msgId: string } | null>(null);
  const [tick, setTick] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [presence, setPresence] = useState<Record<string, number>>({});
  const [lastSeen, setLastSeen] = useState<Record<string, number>>({});
  const [typing, setTyping] = useState<Record<string, TypingInfo>>({});
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  const [invitePreview, setInvitePreview] = useState<InvitePreview | null>(null);
  const [joiningInvite, setJoiningInvite] = useState(false);

  const userRef = useRef(user);
  const settingsRef = useRef(settings);
  const chatIdRef = useRef(chatId);
  const tabRef = useRef(tab);
  const rtRef = useRef<BroadcastChannel | null>(null);
  const lastTypingSent = useRef(0);
  userRef.current = user;
  settingsRef.current = settings;
  chatIdRef.current = chatId;
  tabRef.current = tab;

  /* ---------- подписка на изменения БД ---------- */
  useEffect(() => db.subscribe(() => setTick((t) => t + 1)), []);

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

  /* ---------- входящие события ---------- */
  const handleInfo = useCallback((info: { chatId: string; senderId: string; senderName: string; preview: string }) => {
    const me = userRef.current;
    if (!me || info.senderId === me.id) return;
    const s = settingsRef.current;
    if (db.isMuted(info.chatId, me.id)) return;
    if (s.sound) playPing("msg");
    if (s.notifications && chatIdRef.current !== info.chatId)
      pushToast("info", info.senderName, s.prefs.notifPreview ? info.preview : "Новое сообщение");
  }, [pushToast]);

  const handleRt = useCallback((raw: Record<string, unknown>) => {
    const me = userRef.current;
    if (!me || typeof raw !== "object" || !raw) return;
    const t = raw.t as string;
    if (t === "typing") {
      const chatIdMsg = String(raw.chatId ?? "");
      const sender = String(raw.userId ?? "");
      if (!chatIdMsg || sender === me.id) return;
      const until = Date.now() + 3200;
      setTyping((prev) => ({ ...prev, [chatIdMsg]: { userId: sender, name: String(raw.name ?? "…"), until } }));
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
  }, []);

  const handlePresenceAll = useCallback((online: string[], ls: Record<string, number>) => {
    const me = userRef.current;
    const nowTs = Date.now();
    /* не создаём новые объекты без необходимости: иначе весь интерфейс
       перерисовывается на каждую рассылку статусов (заметные лаги на мобильных) */
    setPresence((prev) => {
      const incoming = online.filter((id) => !me || id !== me.id);
      const keys = Object.keys(prev);
      if (keys.length === incoming.length && incoming.every((id) => prev[id] !== undefined)) return prev;
      const map: Record<string, number> = {};
      incoming.forEach((id) => { map[id] = nowTs; });
      return map;
    });
    setLastSeen((prev) => {
      let changed = false;
      for (const k of Object.keys(ls)) if (prev[k] !== ls[k]) { changed = true; break; }
      return changed ? { ...prev, ...ls } : prev;
    });
  }, []);

  /* ---------- инициализация ---------- */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await db.initDatabase({
        onInfo: handleInfo, onPresence: handlePresenceAll, onRt: handleRt,
        onPushFail: (m) => pushToast("error", "Не удалось отправить", m),
      });
      if (cancelled) return;
      // Инициализация модуля видеозвонков
      initCalls();
      // восстановление сессии
      let sid: string | null = null;
      try { sid = sessionStorage.getItem(SESSION_KEY) ?? localStorage.getItem(SESSION_KEY); } catch { sid = null; }
      if (sid) {
        const u = db.getUser(sid);
        if (u) {
          db.setCurrentUser(u.id);
          db.ensureSavedChat(u.id);
          setUser({ id: u.id, name: u.name, username: u.username, avatar: u.avatar, status: u.status });
          setSettings(db.getSettings(u.id));
        } else if (net.isServer() && net.getToken()) {
          // сессия есть, но снапшот ещё не пришёл — дождёмся и попробуем снова
          await net.waitForSnapshot(6000);
          const u2 = db.getUser(sid);
          if (u2 && !cancelled) {
            db.setCurrentUser(u2.id);
            db.ensureSavedChat(u2.id);
            setUser({ id: u2.id, name: u2.name, username: u2.username, avatar: u2.avatar, status: u2.status });
            setSettings(db.getSettings(u2.id));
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
    // чтобы не вызывать лишние перерисовки интерфейса)
    const prune = window.setInterval(() => {
      const nowTs = Date.now();
      setPresence((p) => {
        const next = Object.fromEntries(Object.entries(p).filter(([, ts]) => nowTs - ts < 30000));
        return Object.keys(next).length === Object.keys(p).length ? p : next;
      });
      setTyping((prev) => {
        const next = Object.fromEntries(Object.entries(prev).filter(([, v]) => v.until > nowTs));
        return Object.keys(next).length === Object.keys(prev).length ? prev : next;
      });
    }, 5000);
    return () => { window.clearInterval(iv); window.clearInterval(prune); };
  }, [user]);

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
    root.dataset.motion = p.bgMotion ?? "lively";
  }, [settings.prefs]);

  /* ---------- действия ---------- */
  const login = useCallback(async (username: string, password: string, remember: boolean) => {
    const u = await db.loginUser(username, password);
    try {
      if (remember) { sessionStorage.removeItem(SESSION_KEY); localStorage.setItem(SESSION_KEY, u.id); }
      else { localStorage.removeItem(SESSION_KEY); sessionStorage.setItem(SESSION_KEY, u.id); }
    } catch { /* игнорируем */ }
    db.setCurrentUser(u.id);
    setUser({ id: u.id, name: u.name, username: u.username, avatar: u.avatar, status: u.status });
    setSettings(db.getSettings(u.id));
    setProfileUserId(null);
    /* применить текущий адрес: обычный вход ведёт на список чатов,
       а если страница была открыта по ссылке на канал — сразу переходим в канал */
    router.navigate(router.currentPath(), true);
    void db.resyncNow().then(() => {
      const fresh = db.getUser(u.id);
      if (fresh) setUser({ id: fresh.id, name: fresh.name, username: fresh.username, avatar: fresh.avatar, status: fresh.status });
      setSettings(db.getSettings(u.id));
      /* «Избранное» создаём уже после снапшота — так не возникает второго такого чата */
      db.ensureSavedChat(u.id);
      
      // Инициализируем push-уведомления после успешной синхронизации
      initPushNotifications(u.id).catch(console.error);
    });
    pushToast("success", `Добро пожаловать, ${u.name}!`);
  }, [pushToast]);

  const register = useCallback(async (name: string, username: string, password: string, remember: boolean) => {
    const u = await db.registerUser(name, username, password);
    try {
      if (remember) { sessionStorage.removeItem(SESSION_KEY); localStorage.setItem(SESSION_KEY, u.id); }
      else { localStorage.removeItem(SESSION_KEY); sessionStorage.setItem(SESSION_KEY, u.id); }
    } catch { /* игнорируем */ }
    db.setCurrentUser(u.id);
    db.ensureSavedChat(u.id);
    setUser({ id: u.id, name: u.name, username: u.username, avatar: u.avatar, status: u.status });
    // Новый аккаунт: закрепляем выбранное на онбординге оформление в его настройках
    const merged = settingsWithAppearance(db.getSettings(u.id), loadAppearance());
    db.saveSettings(u.id, merged);
    setSettings(merged);
    setTab("chats");
    setChatId(null);
    void db.resyncNow().then(() => {
      // Инициализируем push-уведомления после успешной регистрации и синхронизации
      initPushNotifications(u.id).catch(console.error);
    });
    pushToast("success", `Аккаунт создан. Добро пожаловать, ${u.name}!`);
  }, [pushToast]);

  const logout = useCallback(() => {
    // Синхронно сбрасываем флаг инициализации push, чтобы при следующем входе
    // (возможно, другим пользователем) push-подписка зарегистрировалась заново.
    // Без этого isInitialized остаётся true, и initPushNotifications() пропускает регистрацию.
    resetPushInitialization();
    
    // Отписываемся от push-уведомлений ДО очистки токена — нужен авторизованный запрос
    unsubscribeFromPush().catch(console.error);
    
    try { localStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(SESSION_KEY); } catch { /* игнорируем */ }
    void net.apiLogout(); // завершаем сессию на сервере (до сброса токена)
    
    net.setToken(null);
    db.logoutLocal();
    setUser(null);
    setChatId(null);
    setHighlight(null);
    setProfileUserId(null);
    setTab("chats");
    router.navigate("/", true); // сброс адреса на список чатов
  }, []);

  const saveProfile = useCallback(async (patch: { name?: string; username?: string; status?: string; avatar?: string | null }) => {
    const me = userRef.current;
    if (!me) return;
    if (patch.name !== undefined && patch.name.trim().length < 2) throw new Error("Имя: минимум 2 символа");
    if (patch.username !== undefined && !/^[a-z0-9_.-]{4,24}$/.test(patch.username.trim().toLowerCase()))
      throw new Error("Логин: 4–24 символа, латиница, цифры, «_», «.» и «-»");
    db.updateUserProfile(me.id, patch);
    const fresh = db.getUser(me.id);
    if (fresh) setUser({ id: fresh.id, name: fresh.name, username: fresh.username, avatar: fresh.avatar, status: fresh.status });
    pushToast("success", "Профиль обновлён");
  }, [pushToast]);

  const updateSettings = useCallback((patch: Partial<Omit<Settings, "prefs">> & { prefs?: db.Prefs }) => {
    const me = userRef.current;
    setSettings((prev) => {
      const next: Settings = { ...prev, ...patch, prefs: patch.prefs ? { ...patch.prefs } : prev.prefs };
      if (me) {
        db.saveSettings(me.id, next);
      } else {
        // До входа: сохраняем оформление как пред-настройки, чтобы они пережили перезагрузку
        saveAppearance({ theme: next.theme, glass: next.glass, bgMotion: next.prefs.bgMotion });
      }
      return next;
    });
  }, []);

  /* ---------- навигация (действия пишут URL, состояние восстанавливается из него) ---------- */
  /* Адрес страницы чата: для канала/группы со ссылкой — сама ссылка (/+slug), иначе /chat/<id> */
  const chatPath = useCallback((id: string) => {
    const me = userRef.current;
    const meta = me ? db.getChatMeta(id, me.id) : null;
    const chLink = meta && (meta.type === "channel" || meta.type === "group") && meta.inviteLink ? meta.inviteLink : null;
    return chLink ? "/+" + chLink : "/chat/" + id;
  }, []);
  const openChat = useCallback((id: string, opts?: { highlight?: string }) => {
    if (opts?.highlight) setHighlight({ chatId: id, msgId: opts.highlight });
    router.navigate(chatPath(id));
  }, [chatPath]);
  const closeChat = useCallback(() => router.navigate("/"), []);
  const clearHighlight = useCallback(() => setHighlight(null), []);
  const openUserProfile = useCallback((id: string) => router.navigate("/user/" + id), []);
  const closeUserProfile = useCallback(() => {
    /* вернуться на страницу, поверх которой был открыт профиль */
    const t = tabRef.current;
    const c = chatIdRef.current;
    router.navigate(t === "chats" ? (c ? chatPath(c) : "/") : t === "friends" ? "/friends" : "/profile", true);
  }, [chatPath]);
  const setTabNav = useCallback((t: Tab) => {
    router.navigate(t === "chats" ? "/" : t === "friends" ? "/friends" : t === "settings" ? "/settings" : "/profile");
  }, []);

  /* Переход по ссылке на канал или группу (/+… или /c/…).
     - уже участник  → сразу открываем чат, в адресе остаётся ссылка;
     - не участник   → показываем превью (название, аватар, участники) с кнопкой «Вступить». */
  const resolveInviteLink = useCallback(
    async (code: string) => {
      const me = userRef.current;
      if (!me) return; // ещё не вошли — обработаем после загрузки
      const norm = String(code || "").replace(/^\++/, "").toLowerCase();
      let info: InvitePreview | null = null;
      let isMember = false;

      const local = db.findChatByCodeLocal(norm);
      if (local) {
        const meta = db.getChatMeta(local.id, me.id);
        info = {
          code: norm, chatId: local.id, title: local.title || "Без названия",
          description: meta?.description ?? "", avatar: meta?.avatar ?? null,
          members: meta?.members.length ?? 0, type: local.type, privacy: local.privacy === "private" ? "private" : "public",
        };
        isMember = !!meta?.members.find((x) => x.id === me.id);
      } else if (db.isServer()) {
        const r = await net.apiChannelByLink(norm);
        if (r) {
          info = {
            code: norm, chatId: r.id, title: r.title || "Без названия", description: r.description,
            avatar: r.avatar, members: r.members, type: r.type, privacy: r.privacy,
          };
          isMember = r.joined === 1;
        }
      }

      if (!info) {
        console.warn("[router] канал/группа по ссылке не найдены:", norm);
        pushToast("error", "Ссылка недействительна", "Канал или группа не найдены — возможно, ссылка устарела");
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
      let chatId = p.chatId;
      if (!chatId) {
        const r = await net.apiJoinChannel(p.code);
        if (r) chatId = r.chatId;
      } else {
        db.joinChannel(chatId, me.id); // работает и для групп (member.add)
      }
      if (db.isServer()) await db.resyncNow();
      if (chatId) {
        setInvitePreview(null);
        setTab("chats");
        setChatId(chatId);
        setProfileUserId(null);
        pushToast("success", p.type === "channel" ? "Вы подписались на канал" : "Вы вступили в группу", p.title);
      } else {
        pushToast("error", "Не удалось вступить", "Попробуйте ещё раз");
      }
    } finally {
      setJoiningInvite(false);
    }
  }, [invitePreview, joiningInvite, pushToast]);

  const closeInvitePreview = useCallback(() => {
    setInvitePreview(null);
    /* возвращаемся в тот чат, из которого была открыта ссылка (а не к списку чатов) */
    const c = chatIdRef.current;
    router.navigate(c ? chatPath(c) : "/", true);
  }, [chatPath]);

  /* ---------- синхронизация «URL → состояние» ---------- */
  useEffect(() => {
    if (!booted) return; // ждём инициализации БД и восстановления сессии
    const apply = () => {
      const r = router.currentRoute();
      switch (r.name) {
        case "chats":
          setTab("chats"); setChatId(null); setProfileUserId(null); break;
        case "chat":
          setTab("chats"); setChatId(r.chatId); setProfileUserId(null); break;
        case "friends":
          setTab("friends"); setChatId(null); setProfileUserId(null); break;
        case "profile":
          setTab("profile"); setChatId(null); setProfileUserId(null); break;
        case "settings":
          setTab("settings"); setChatId(null); setProfileUserId(null); break;
        case "user":
          setProfileUserId(r.userId); break; // лежащая в основе страница сохраняется
        case "channelLink":
          void resolveInviteLink(r.code); break;
      }
      /* вернулись со ссылки (кнопкой «назад» браузера) — закрываем превью приглашения */
      if (r.name !== "channelLink") setInvitePreview(null);
    };
    apply();
    return router.subscribe(apply);
  }, [booted, resolveInviteLink]);

  const sendTyping = useCallback((cid: string) => {
    const me = userRef.current;
    if (!me) return;
    const nowTs = Date.now();
    if (nowTs - lastTypingSent.current < 1500) return;
    lastTypingSent.current = nowTs;
    try { rtRef.current?.postMessage({ t: "typing", chatId: cid, userId: me.id, name: me.name }); } catch { /* игнорируем */ }
    net.rtTyping(cid, me.id, me.name);
  }, []);

  const value = useMemo<AppCtx>(
    () => ({
      booted, cloud, user, settings, effectiveTheme, tab, chatId, highlight, tick, toasts, presence, lastSeen, typing, profileUserId,
      invitePreview, joiningInvite, acceptInvite, closeInvitePreview,
      setTab: setTabNav, openChat, closeChat, clearHighlight, openUserProfile, closeUserProfile, pushToast, dismissToast,
      login, register, logout, saveProfile, updateSettings, sendTyping,
    }),
    [booted, cloud, user, settings, effectiveTheme, tab, chatId, highlight, tick, toasts, presence, lastSeen, typing, profileUserId,
      invitePreview, joiningInvite, acceptInvite, closeInvitePreview,
      openChat, closeChat, clearHighlight, openUserProfile, closeUserProfile, pushToast, dismissToast,
      login, register, logout, saveProfile, updateSettings, sendTyping]
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <CallUI />
    </Ctx.Provider>
  );
}
