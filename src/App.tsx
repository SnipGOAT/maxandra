import { Component, lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { ComponentType, ErrorInfo, ReactNode } from "react";
import { motion, AnimatePresence, MotionConfig } from "framer-motion";
import * as db from "./lib/db";
import * as net from "./lib/net";
import { AppProvider, useApp, useAppState } from "./state/store";
import { presetBackground, isCustomWallpaperRef } from "./lib/wallpapers";
import type { Tab } from "./state/store";
import { initPushNotifications } from "./lib/push";
import { normalizeEnergySaving } from "./lib/energySaving";
import AuthScreen from "./components/AuthScreen";
import ChatsList from "./components/ChatsList";
import ChatView from "./components/ChatView";
/* Тяжёлые экраны, не нужные для первого экрана после входа, — лениво
   (паттерн AdminApp ниже): не попадают в стартовый main.js, грузятся по требованию. */
/* После редеплоя старый chunk может 404 — один раз перезагружаем страницу. */
function lazyWithReload<T extends ComponentType<Record<string, unknown>>>(loader: () => Promise<{ default: T }>) {
  return lazy(() => loader().then((m) => {
    try { sessionStorage.removeItem("maxandra.chunk-reloaded"); } catch { /* noop */ }
    return m;
  }).catch((err) => {
    try {
      if (!sessionStorage.getItem("maxandra.chunk-reloaded")) {
        sessionStorage.setItem("maxandra.chunk-reloaded", "1");
        window.location.reload();
      }
    } catch { /* noop */ }
    throw err;
  }));
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lazyAny = (loader: () => Promise<{ default: any }>) => lazyWithReload(loader as any);
const FriendsScreen = lazyAny(() => import("./components/FriendsScreen"));
const ProfileScreen = lazyAny(() => import("./components/ProfileScreen"));
const UserProfileScreen = lazyAny(() => import("./components/UserProfileScreen"));
const InvitePreviewModal = lazyAny(() => import("./components/InvitePreview"));
const SettingsScreen = lazyAny(() => import("./components/SettingsScreen"));
const GlobalSearch = lazyAny(() => import("./components/GlobalSearch"));
/* Админка — лениво: тяжёлый раздел не попадает в стартовый бандл обычных пользователей. */
const AdminApp = lazyAny(() => import("./components/admin/AdminApp").then((m) => ({ default: m.AdminApp })));
import { navigate, back as goBack, useRoute, currentRoute } from "./lib/router";
import VerifyEmailScreen from "./components/VerifyEmailScreen";
import ResetPasswordScreen from "./components/ResetPasswordScreen";
import SupportChat from "./components/SupportChat";
import { CookieConsentBanner } from "./components/LegalDocuments";
import AppUpdatePrompt from "./components/AppUpdatePrompt";
import GlobalPlayerBar from "./components/GlobalPlayerBar";
import PlaylistSheet from "./components/PlaylistSheet";
import FloatingVideoPlayer from "./components/FloatingVideoPlayer";
import { HotkeysHelpModal } from "./components/HotkeysModal";
import { comboMatches, isEditableTarget, normalizeHotkeys } from "./lib/hotkeys";
import { initNativeAppMenu } from "./lib/nativeMenu";
import { installPullToRefresh, reloadMessenger } from "./lib/reloadApp";
import { deepLinkAppPath, initDeepLinkListener, parseAutoLoginCode, setDeepLinkHandler } from "./lib/deepLink";
import { NewYearDecorations } from "./components/NewYearDecorations";
import { GlassButton, IconChats, IconGear, IconProfile, IconUsers, LogoMark, Spinner, IconShieldCheck, MorphPill, closeTopEscapeLayer } from "./components/ui";
import { initNativeAppState } from "./lib/nativeAppState";
import { setLanguage, translate, useI18n } from "./lib/i18n";
import { NEW_YEAR_DECORATIONS_ENABLED } from "./lib/features";
import { translate as __t } from "./lib/i18n";

/* Стикеры, секретные чаты, папки, отложенные, блокировки и сессии — не отдельные
   вкладки навигации, а под-экраны раздела «Настройки» (см. SettingsScreen). */

export default function App() {
  return (
    <AppProvider>
      <Root />
    </AppProvider>
  );
}

/* Минимальная длительность интро-заставки при каждом запуске/перезагрузке. */
const SPLASH_MIN_MS = 2000;
function Root() {
  const { booted, user, settings, effectiveTheme, profileUserId, closeUserProfile, invitePreview, closeInvitePreview, tab, setTab, openChat, chatId, loginWithToken, pushToast } = useApp();
  const route = useRoute();
  const isVerifyEmail = route.name === "verifyEmail";
  const isResetPassword = route.name === "resetPassword";
  const [supportOpen, setSupportOpen] = useState(false);
  const [hotkeysHelpOpen, setHotkeysHelpOpen] = useState(false);
  /* Интро-заставка показывается при каждом запуске/перезагрузке страницы:
     минимум SPLASH_MIN_MS, а если загрузка дольше — до готовности приложения. */
  const [splashElapsed, setSplashElapsed] = useState(false);
  /* Язык интерфейса синхронизируется с настройками аккаунта/пред-настройками входа. */
  useEffect(() => { setLanguage(settings.prefs.language); }, [settings.prefs.language]);
  useEffect(() => {
    const t = window.setTimeout(() => setSplashElapsed(true), SPLASH_MIN_MS);
    return () => window.clearTimeout(t);
  }, []);
  const showSplash = !booted || !splashElapsed;

  /* Свайп вниз на телефоне и нативное меню desktop-приложения (Tauri). */
  useEffect(() => {
    const cleanupPull = installPullToRefresh();
    void initNativeAppState();
    void initNativeAppMenu();
    void initDeepLinkListener();
    return cleanupPull;
  }, []);

  /* Системная кнопка/жест «назад» (Android): сначала закрываем верхний оверлей
     (в т.ч. панель уведомлений — без ухода со страницы и без перезагрузки),
     затем возвращаемся по истории, на корне — сворачиваем приложение. */
  useEffect(() => {
    let disposed = false;
    let handle: { remove?: () => Promise<void> } | null = null;
    void import("@capacitor/app").then(async ({ App }) => {
      if (disposed) return;
      handle = await App.addListener("backButton", () => {
        if (closeTopEscapeLayer()) return;
        if (hotkeysHelpOpen) { setHotkeysHelpOpen(false); return; }
        if (profileUserId) { closeUserProfile(); return; }
        if (invitePreview) { closeInvitePreview(); return; }
        const r = currentRoute();
        if (r.name !== "chats") {
          goBack("/");
          return;
        }
        try { void App.minimizeApp().catch(() => App.exitApp()); }
        catch { try { void App.exitApp(); } catch { /* noop */ } }
      });
    }).catch(() => { /* веб/desktop */ });
    return () => {
      disposed = true;
      try { void handle?.remove?.(); } catch { /* noop */ }
    };
  }, [hotkeysHelpOpen, profileUserId, invitePreview, closeUserProfile, closeInvitePreview]);

  /* Deep link maxandra://auth?code=...: обмен одноразового кода на сессию
     (автовход после подтверждения email в нативном приложении). */
  useEffect(() => {
    if (!booted) return;
    setDeepLinkHandler(async (raw) => {
      const code = parseAutoLoginCode(raw);
      if (code) {
        try {
          const r = await net.authAutoLogin(code);
          await loginWithToken(r.token, r.user);
          pushToast("success", __t("Вход выполнен"));
        } catch (e) {
          pushToast("error", __t("Не удалось войти по ссылке"), e instanceof Error ? e.message : undefined);
        }
        return;
      }
      const path = deepLinkAppPath(raw);
      if (path) navigate(path);
    });
    return () => setDeepLinkHandler(null);
  }, [booted, loginWithToken, pushToast]);

  useEffect(() => {
    const onSettings = () => { if (user) setTab("settings"); };
    const onNewChat = () => {
      if (!user) return;
      (window as unknown as { __maxandraNewChatPending?: boolean }).__maxandraNewChatPending = true;
      setTab("chats");
      window.setTimeout(() => window.dispatchEvent(new Event("maxandra:new-chat")), 0);
    };
    const onHotkeys = () => { if (user) setHotkeysHelpOpen(true); };
    const onReload = () => reloadMessenger();
    window.addEventListener("maxandra:menu-settings", onSettings);
    window.addEventListener("maxandra:menu-new-chat", onNewChat);
    window.addEventListener("maxandra:menu-hotkeys", onHotkeys);
    window.addEventListener("maxandra:menu-reload", onReload);
    return () => {
      window.removeEventListener("maxandra:menu-settings", onSettings);
      window.removeEventListener("maxandra:menu-new-chat", onNewChat);
      window.removeEventListener("maxandra:menu-hotkeys", onHotkeys);
      window.removeEventListener("maxandra:menu-reload", onReload);
    };
  }, [user, setTab]);

  /* Прогреваем код частых экранов после входа: первое переключение не тормозит на догрузке чанка. */
  const loggedIn = !!user;
  useEffect(() => {
    if (!loggedIn) return;
    const t = window.setTimeout(() => {
      for (const load of [() => import("./components/FriendsScreen"), () => import("./components/SettingsScreen"), () => import("./components/ProfileScreen"), () => import("./components/GlobalSearch")]) {
        load().catch(() => { /* ленивый экран догрузится при открытии */ });
      }
    }, 1500);
    return () => window.clearTimeout(t);
  }, [loggedIn]);

  /* «Написать в поддержку» с приветственного экрана: флаг ставится до входа,
     а после логина AuthScreen размонтирован — открываем модалку здесь. */
  useEffect(() => {
    if (!user) return;
    try {
      if (localStorage.getItem("pendingSupportChat")) {
        localStorage.removeItem("pendingSupportChat");
        setSupportOpen(true);
      }
    } catch { /* noop */ }
  }, [user]);

  /* Полные имена контактов из телефонной книги подтягиваем сразу после входа,
     чтобы они применялись в чатах/профилях/уведомлениях, а не только на экране «Контакты». */
  useEffect(() => {
    if (!user?.id) return;
    let alive = true;
    (async () => {
      try {
        const rows = await net.apiContactSuggestions();
        if (!alive || !rows) return;
        db.cachePublicUsers(rows);
        db.applyServerContactNames(rows);
      } catch { /* контакты недоступны — не критично */ }
    })();
    return () => { alive = false; };
  }, [user?.id]);

  /* Приглашение /?ref=<username>: параметр из URL запоминаем и убираем;
     после восстановления сессии/входа эффект повторится уже с user и откроет
     диалог с пригласившим. */
  useEffect(() => {
    try {
      let ref: string | null = null;
      const params = new URLSearchParams(window.location.search);
      const urlRef = params.get("ref");
      if (urlRef && /^[a-z0-9_.-]{3,32}$/i.test(urlRef)) {
        ref = urlRef;
        params.delete("ref");
        const newUrl = window.location.pathname + (params.toString() ? "?" + params.toString() : "");
        window.history.replaceState({}, "", newUrl || window.location.pathname);
      }
      if (!ref) {
        try { ref = localStorage.getItem("maxandra.inviteRef"); } catch { ref = null; }
      } else if (!user) {
        try { localStorage.setItem("maxandra.inviteRef", ref); } catch { /* noop */ }
        return;
      }
      if (!user || !ref || !/^[a-z0-9_.-]{3,32}$/i.test(ref)) return;
      try { localStorage.removeItem("maxandra.inviteRef"); } catch { /* noop */ }
      void navigate("/" + ref);
    } catch { /* noop */ }
  }, [user, navigate]);

  /* ---------- Горячие клавиши (глобальные, настраиваются в Настройках) ---------- */
  /* Ctrl/Alt-комбинации не срабатывают, пока пользователь печатает в поле ввода
     (кроме справки и глобального поиска). Esc закрывает верхний слой. */
  useEffect(() => {
    const hk = normalizeHotkeys(settings.prefs.hotkeys);
    const enabled = settings.prefs.hotkeysEnabled !== false;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (enabled && comboMatches(e, hk.help)) {
        e.preventDefault();
        setHotkeysHelpOpen((v) => !v);
        return;
      }
      if (enabled && comboMatches(e, hk.reload)) {
        e.preventDefault();
        reloadMessenger();
        return;
      }
      if (enabled && comboMatches(e, hk.search)) {
        e.preventDefault();
        if (user) {
          if (window.location.pathname === "/search") window.dispatchEvent(new Event("maxandra:focus-search-input"));
          else navigate("/search");
        }
        return;
      }
      if (e.key === "Escape") {
        if (e.defaultPrevented) return;
        if (hotkeysHelpOpen) { setHotkeysHelpOpen(false); return; }
        if (profileUserId) { closeUserProfile(); return; }
        if (invitePreview) closeInvitePreview();
        return;
      }
      if (!user || !enabled) return;
      if (comboMatches(e, hk.newChat)) {
        if (isEditableTarget(e.target)) return;
        e.preventDefault();
        (window as unknown as { __maxandraNewChatPending?: boolean }).__maxandraNewChatPending = true;
        setTab("chats");
        window.setTimeout(() => window.dispatchEvent(new Event("maxandra:new-chat")), 0);
        return;
      }
      if (comboMatches(e, hk.settings)) {
        e.preventDefault();
        setTab("settings");
        return;
      }
      if (comboMatches(e, hk.nextChat) || comboMatches(e, hk.prevChat)) {
        e.preventDefault();
        const list = db.listChats(user.id).filter((c) => !c.archived);
        if (!list.length) return;
        const idx = list.findIndex((c) => c.id === chatId);
        const dir = comboMatches(e, hk.nextChat) ? 1 : -1;
        const next = idx >= 0 ? list[(idx + dir + list.length) % list.length] : list[0];
        if (next) { setTab("chats"); openChat(next.id); }
        return;
      }
      if (comboMatches(e, hk.focusComposer)) {
        if (!chatId) return;
        e.preventDefault();
        window.dispatchEvent(new Event("maxandra:focus-composer"));
        return;
      }
      if (comboMatches(e, hk.chatSearch)) {
        /* Ctrl+F в открытом чате — поиск по сообщениям; вне чата не мешаем браузеру. */
        if (!chatId) return;
        e.preventDefault();
        window.dispatchEvent(new Event("maxandra:chat-search"));
      }
    };
    const onOpenSearch = () => { if (user) navigate("/search"); };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("maxandra:open-search", onOpenSearch as EventListener);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("maxandra:open-search", onOpenSearch as EventListener);
    };
  }, [user, settings.prefs.hotkeys, settings.prefs.hotkeysEnabled, profileUserId, closeUserProfile, invitePreview, closeInvitePreview, hotkeysHelpOpen, chatId, setTab, openChat]);

  /* Клик по системному уведомлению при уже открытом приложении: SW шлёт
     postMessage NAVIGATE_TO_CHAT — раньше слушателя не было, и клик только
     фокусировал окно. Теперь открываем нужный чат. */
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onSwMessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; chatId?: string; messageId?: string; userId?: string; username?: string } | null;
      if (d?.type === "NAVIGATE_TO_FRIENDS") { navigate("/friends"); return; }
      if (d?.type === "NAVIGATE_TO_USER") {
        const key = String(d.username || d.userId || "").trim();
        if (key) navigate("/user/" + encodeURIComponent(key));
        return;
      }
      if (!d || d.type !== "NAVIGATE_TO_CHAT" || !d.chatId) return;
      setTab("chats");
      openChat(d.chatId, d.messageId ? { highlight: d.messageId } : undefined);
    };
    navigator.serviceWorker.addEventListener("message", onSwMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onSwMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Тап по мобильному пушу (Capacitor): открыть нужный чат в уже запущенном приложении. */
  useEffect(() => {
    const onNavigateChat = (e: Event) => {
      const detail = (e as CustomEvent<{ chatId?: string; messageId?: string }>).detail;
      const chatId = String(detail?.chatId || "");
      const messageId = detail?.messageId ? String(detail.messageId) : "";
      if (!chatId) return;
      setTab("chats");
      openChat(chatId, messageId ? { highlight: messageId } : undefined);
    };
    window.addEventListener("maxandra:navigate-chat", onNavigateChat);
    const onNavigateFriends = () => { navigate("/friends"); };
    window.addEventListener("maxandra:navigate-friends", onNavigateFriends);
    const onNavigateUser = (ev: Event) => {
      const d = (ev as CustomEvent<{ userId?: string; username?: string }>).detail || {};
      const key = String(d.username || d.userId || "").trim();
      if (key) navigate("/user/" + encodeURIComponent(key));
    };
    window.addEventListener("maxandra:navigate-user", onNavigateUser);
    return () => {
      window.removeEventListener("maxandra:navigate-chat", onNavigateChat);
      window.removeEventListener("maxandra:navigate-friends", onNavigateFriends);
      window.removeEventListener("maxandra:navigate-user", onNavigateUser);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Клик по @упоминанию в сообщении → открыть профиль пользователя. */
  useEffect(() => {
    const onMention = async (e: Event) => {
      const username = String((e as CustomEvent<{ username?: string }>).detail?.username || "").trim().replace(/^@/, "").toLowerCase();
      if (!username) return;
      navigate("/user/" + encodeURIComponent(username));
    };
    window.addEventListener("maxandra:open-mention", onMention as EventListener);
    return () => window.removeEventListener("maxandra:open-mention", onMention as EventListener);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);
  
  // Инициализация push-уведомлений после загрузки приложения
  useEffect(() => {
    if (booted && user) {
      console.log('[App] Initializing push notifications for user:', user.id);
      initPushNotifications(user.id).then((info) => {
        if (info) {
          console.log('[App] Push initialized successfully:', info.platform);
        } else {
          console.warn('[App] Push initialization failed or not supported');
        }
      }).catch((err) => {
        console.error('[App] Push initialization error:', err);
      });
    }
  }, [booted, user?.id]);

  /* Повторная попытка регистрации push при возврате в приложение: если первый
     запрос разрешений пересекся с системным диалогом камеры/микрофона или
     пользователь включил уведомления в настройках ОС — токен зарегистрируется. */
  useEffect(() => {
    if (!booted || !user || typeof window === "undefined") return;
    let disposed = false;
    let handle: { remove?: () => Promise<void> } | null = null;
    void import("@capacitor/app").then(async ({ App }) => {
      if (disposed) return;
      handle = await App.addListener("appStateChange", ({ isActive }) => {
        if (isActive && user?.id) void initPushNotifications(user.id).catch(() => undefined);
      });
    }).catch(() => { /* web/desktop: плагин недоступен */ });
    return () => {
      disposed = true;
      try { void handle?.remove?.(); } catch { /* noop */ }
    };
  }, [booted, user?.id]);
  
  return (
    <>
      <div
        data-theme={effectiveTheme}
        data-new-year={NEW_YEAR_DECORATIONS_ENABLED ? "1" : "0"}
        className={`app-root app-h relative overflow-hidden text-[var(--tx)] font-body ${effectiveTheme === "light" ? "theme-light" : ""} ${
          booted && !settings.glass ? "no-glass" : ""
        }`}
        style={{ fontFamily: "var(--font-body)" }}>
        <LiquidBackground />
        <ChatWallpaperLayer />
        {/* Единый фон: обои (z-0) → снежинки/гирлянда (z-2) → прозрачный UI (z-10). */}
        {!booted && <NewYearDecorations splashOnly style={{ zIndex: 1 }} />}
        {booted && <NewYearDecorations style={{ zIndex: 2 }} />}
        {/* Уважаем системную настройку prefers-reduced-motion для доступности (WCAG).
            Always блокирует exit-анимации модалок, поэтому оставляем "never" по умолчанию,
            но отключаем анимации если пользователь 요청ил減 movement. */}
        {/* reducedMotion: работает и системная настройка ОС, и ручной тумблер в Настройках.
            Не замораживаем анимации полностью, а делаем их минимальными по длительности. */}
        <MotionConfig reducedMotion="never" transition={(settings.prefs.reducedMotion || !normalizeEnergySaving(settings.prefs.energySaving).interfaceAnimations || (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) ? { duration: 0.1, ease: "linear" } : undefined}>
          <ErrorBoundary>
            <TitleManager />
            <AnimatePresence mode="wait">
            {showSplash ? (
              <Splash key="splash" />
            ) : isVerifyEmail ? (
              <FadeScreen key="verify-email" className="overflow-y-auto scroll-slim">
                <VerifyEmailScreen />
              </FadeScreen>
            ) : isResetPassword ? (
              <FadeScreen key="reset-password" className="overflow-y-auto scroll-slim">
                <ResetPasswordScreen />
              </FadeScreen>
            ) : !user ? (
              <FadeScreen key="auth" className="overflow-y-auto scroll-slim">
                <AuthScreen />
              </FadeScreen>
            ) : (
              <FadeScreen key="shell">
                <Shell />
              </FadeScreen>
            )}
            </AnimatePresence>
            <Suspense fallback={<div className="fixed inset-0 z-[80] flex items-center justify-center"><Spinner size={28} /></div>}>
              <AnimatePresence>
                {user && profileUserId && (
                  <UserProfileScreen key="user-profile" userId={profileUserId} onClose={closeUserProfile} />
                )}
              </AnimatePresence>
            </Suspense>
            <Suspense fallback={null}>
              <AnimatePresence>
                {user && invitePreview && <InvitePreviewModal key="invite-preview" />}
              </AnimatePresence>
            </Suspense>
            <Toasts />
            {user && !showSplash && <GlobalPlayerBar />}
            {user && <PlaylistSheet />}
            {user && <FloatingVideoPlayer />}
            {supportOpen && user && <SupportChat onClose={() => setSupportOpen(false)} />}
            <HotkeysHelpModal open={hotkeysHelpOpen && !!user} onClose={() => setHotkeysHelpOpen(false)} />
            {/* Cookie Consent Banner — показывается только если пользователь не дал согласия и интро уже завершилось */}
            {!showSplash && <CookieConsentBanner />}
            {/* Автообновление нативного приложения (на вебе компонент сам ничего не делает) */}
            <AppUpdatePrompt />
          </ErrorBoundary>
        </MotionConfig>
      </div>
    </>
  );
}

function FadeScreen({ children, className = "" }: { children: ReactNode; className?: string }) {
  /* Только opacity-анимация из CSS: масштабирование всего shell вместе с
     backdrop-filter панелями заставляло GPU перерастеризовывать экран. */
  return (
    <div className={`screen-fade relative z-10 h-full ${className}`}>
      {children}
    </div>
  );
}

function Splash() {
  return (
    <motion.div
      initial={{ opacity: 1 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 0.985 }}
      transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
      className="splash-screen relative z-10 h-full w-full flex items-center justify-center px-4"
      role="status"
      aria-live="polite"
      aria-label={__t("Загрузка MAXandra")}
    >
      <div className="splash-card glass rounded-[var(--radius-panel)] w-full max-w-[340px] px-8 py-9 flex flex-col items-center gap-4 text-center relative overflow-hidden">
        <span className="splash-sheen" aria-hidden="true" />
        <div className="splash-logo-wrap relative flex items-center justify-center">
          <span className="splash-halo" aria-hidden="true" />
          <span className="splash-logo"><LogoMark size={82} /></span>
        </div>
        <div className="splash-title font-display font-bold text-[25px] text-[var(--tx)]">MAXandra</div>
        <div className="splash-sub text-[12.5px] text-[var(--tx-dim)]">{translate("Мессенджер")}</div>
        <div className="splash-progress" aria-hidden="true"><span className="splash-progress-bar" /></div>
        <div className="splash-status flex items-center gap-2.5 text-[13px] text-[var(--tx-dim)]">
          <Spinner size={16} className="text-[var(--acc)]" />
          <span>{translate("Подключаемся к серверу…")}</span>
        </div>
      </div>
    </motion.div>
  );
}

function TitleManager() {
  const { user, tick } = useApp();
  const unread = useMemo(() => (user ? db.listChats(user.id).reduce((s, c) => s + c.unread, 0) : 0), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    document.title = unread > 0 ? `(${unread}) MAXandra` : "MAXandra";
  }, [unread]);
  return null;
}

function Shell() {
  const { user, tab, chatId } = useApp();
  const { t } = useI18n();
  const route = useRoute();
  const searchPage = route.name === "search";
  const TAB_ORDER: Tab[] = ["chats", "friends", "settings", "admin", "profile"];
  const prevTabRef = useRef<Tab>(tab);
  const navDirRef = useRef<"forward" | "back">("forward");
  if (prevTabRef.current !== tab) {
    navDirRef.current = TAB_ORDER.indexOf(tab) < TAB_ORDER.indexOf(prevTabRef.current) ? "back" : "forward";
    prevTabRef.current = tab;
  }
  if (!user) return null;
  const chatOpen = tab === "chats" && !!chatId;
  const adminOpen = tab === "admin";
  return (
    <div className="h-full flex flex-col" style={{
      paddingTop: "calc(var(--garland-zone, 0px) + env(safe-area-inset-top) + var(--player-bar-h, 0px))",
      paddingLeft: "env(safe-area-inset-left)",
      paddingRight: "env(safe-area-inset-right)",
    }}>
      <div className="flex-1 min-h-0 flex">
      {/* левая навигация (desktop) */}
      <nav className="hidden md:flex w-[78px] shrink-0 flex-col items-center py-5 gap-1.5 glass-panel glass-panel--side overflow-y-auto scroll-slim">
        <div className="mb-4"><LogoMark size={42} /></div>
        <NavBtn t="chats" label={t("Чаты")}><IconChats size={20} /></NavBtn>
        <NavBtn t="friends" label={t("Друзья")}><IconUsers size={20} /></NavBtn>
        <NavBtn t="settings" label={t("Настройки")}><IconGear size={20} /></NavBtn>
        {user.is_admin === 1 && (
          <NavBtn t="admin" label={t("Админка")}><IconShieldCheck size={20} /></NavBtn>
        )}
        <div className="flex-1" />
        <NavBtn t="profile" label={t("Профиль")}><IconProfile size={20} /></NavBtn>
      </nav>

      {searchPage ? (
        <Suspense fallback={<div className="flex-1 flex items-center justify-center"><Spinner size={28} /></div>}>
          <GlobalSearch onBack={() => goBack("/")} />
        </Suspense>
      ) : (
      <>
      {/* список чатов */}
      <aside className={`${adminOpen ? "hidden" : chatOpen ? "hidden md:flex" : "flex"} glass-panel glass-panel--side w-full md:w-[360px] lg:w-[400px] shrink-0 flex-col`}>
        <div className="relative h-full min-h-0 overflow-hidden">
          <AnimatePresence initial={false} custom={navDirRef.current === "back" ? -1 : 1}>
            <motion.div
              key={tab}
              custom={navDirRef.current === "back" ? -1 : 1}
              variants={{
                enter: (dir: number) => ({ opacity: 0, x: dir * 24 }),
                center: { opacity: 1, x: 0 },
                exit: (dir: number) => ({ opacity: 0, x: dir * -16 }),
              }}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.44, ease: [0.16, 1, 0.3, 1], opacity: { duration: 0.36 } }}
              className="absolute inset-0 h-full min-h-0 overflow-hidden"
            >
              <div className="relative z-10 h-full min-h-0">
                {tab === "chats" && <ChatsList />}
                {tab === "friends" && (
                  <Suspense fallback={<div className="h-full flex items-center justify-center"><Spinner size={28} /></div>}>
                    <FriendsScreen />
                  </Suspense>
                )}
                {tab === "settings" && (
                  <div className="h-full overflow-hidden">
                    <Suspense fallback={<div className="h-full flex items-center justify-center"><Spinner size={28} /></div>}>
                      <SettingsScreen />
                    </Suspense>
                  </div>
                )}
                {tab === "profile" && (
                  <div className="h-full overflow-hidden">
                    <Suspense fallback={<div className="h-full flex items-center justify-center"><Spinner size={28} /></div>}>
                      <ProfileScreen />
                    </Suspense>
                  </div>
                )}
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </aside>

      {/* диалог */}
      <main className={`${adminOpen ? "admin-main " : ""}${adminOpen ? "flex" : chatOpen ? "flex" : "hidden md:flex"} flex-1 min-w-0 flex-col`}>
        {adminOpen ? (
          <Suspense fallback={<div className="flex-1 flex items-center justify-center"><Spinner size={28} /></div>}>
            <AdminApp />
          </Suspense>
        ) : tab === "chats" && chatId ? (
          <ChatView key={chatId} chatId={chatId} />
        ) : (
          <div className="flex-1 flex items-center justify-center">
            <div className="glass rounded-3xl px-7 py-6 text-center max-w-[340px]">
              <div className="flex justify-center mb-3"><LogoMark size={46} /></div>
              <div className="font-display font-bold text-[17px] text-[var(--tx)]">{t("Выберите чат")}</div>
              <p className="text-[13.5px] text-[var(--tx-dim)] mt-2 leading-relaxed">
                {t("Откройте диалог из списка слева — или создайте новый чат, группу или канал.")}
              </p>
            </div>
          </div>
        )}
      </main>
      </>
      )}
      </div>

      {/* нижняя навигация (mobile) */}
      {/* flex (не grid): кнопки MobileTabBtn уже flex-1 и делят ширину поровну;
          grid-вариант в ряде окружений переносил 4-ю кнопку на вторую строку,
          из-за чего навигация становилась ~120px и перекрывала поле ввода чата */}
      {/* В открытом чате таб-бар скрыт: композер у нижнего края экрана,
          а не поверх чужой навигации с мёртвой полосой 76px */}
      {!chatOpen && !searchPage && (
      <div className="md:hidden fixed bottom-0 inset-x-0 z-30 glass-panel glass-panel--bar flex"
        style={{
          paddingBottom: "env(safe-area-inset-bottom)",
        }}>
        <MobileTabBtn t="chats" label={t("Чаты")}><IconChats size={21} /></MobileTabBtn>
        <MobileTabBtn t="friends" label={t("Друзья")}><IconUsers size={21} /></MobileTabBtn>
        <MobileTabBtn t="settings" label={t("Настройки")}><IconGear size={21} /></MobileTabBtn>
        {user.is_admin === 1 && <MobileTabBtn t="admin" label={t("Админка")}><IconShieldCheck size={21} /></MobileTabBtn>}
        <MobileTabBtn t="profile" label={t("Профиль")}><IconProfile size={21} /></MobileTabBtn>
      </div>
      )}
      {/* отступ под нижнюю панель — только у списка/панели слева; main (чат) не паддим */}
      <style>{`@media (max-width: 767px) { aside { padding-bottom: calc(76px + env(safe-area-inset-bottom)); } main.admin-main { padding-bottom: calc(76px + env(safe-area-inset-bottom)); } }`}</style>
    </div>
  );
}

function NavBtn({ t, label, children }: { t: Tab; label: string; children: ReactNode }) {
  const { tab, setTab, user, tick } = useApp();
  const active = tab === t;
  const badge = useMemo(() => {
    if (!user) return 0;
    if (t === "chats") return db.listChats(user.id).reduce((s, c) => s + c.unread, 0);
    return 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, t, tick]);
  return (
    <button onClick={() => (t === "admin" ? navigate("/admin") : setTab(t))} title={label} aria-label={label} aria-current={active ? "page" : undefined}
      className={`nav-item relative w-[64px] min-h-[52px] py-1.5 rounded-[var(--radius-card)] flex flex-col items-center justify-center gap-0.5 control-motion cursor-pointer ${active ? "is-active" : ""}`}>
      {active && <MorphPill layoutId="morph-nav-desktop" className="inset-0 morph-nav-pill" />}
      <span className="relative z-10 flex flex-col items-center gap-0.5">
        {children}
        <span className="text-[9px] font-bold leading-tight text-center px-0.5">{label}</span>
      </span>
      {badge > 0 && (
        <span className="absolute z-10 top-1 right-1 min-w-[17px] h-[17px] px-1 rounded-full text-[9.5px] font-bold flex items-center justify-center bg-[var(--danger-solid)] text-[var(--danger-ink)]">
          {badge}
        </span>
      )}
    </button>
  );
}

function MobileTabBtn({ t, label, children }: { t: Tab; label: string; children: ReactNode }) {
  const { tab, setTab, user, tick } = useApp();
  const active = tab === t;
  const badge = useMemo(() => {
    if (!user) return 0;
    if (t === "chats") return db.listChats(user.id).reduce((s, c) => s + c.unread, 0);
    return 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, t, tick]);
  return (
    <button onClick={() => (t === "admin" ? navigate("/admin") : setTab(t))} aria-current={active ? "page" : undefined}
      className={`mobile-tab relative flex-1 py-2.5 flex flex-col items-center gap-0.5 text-[10.5px] font-bold control-motion cursor-pointer ${active ? "is-active" : ""}`}>
      {active && <MorphPill layoutId="morph-nav-mobile" className="inset-x-1.5 inset-y-1 morph-tab-pill" />}
      <span className="relative z-10 inline-flex">
        {children}
        {badge > 0 && (
          <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full text-[9px] font-bold flex items-center justify-center bg-[var(--danger-solid)] text-[var(--danger-ink)]">
            {badge > 99 ? "99+" : badge}
          </span>
        )}
      </span>
      <span className="relative z-10">{label}</span>
    </button>
  );
}

/* Обои открытого чата лежат ПОД новогодним декором (z-index 1) и интерфейсом (z-10),
   поэтому снежинки и гирлянда рисуются поверх обоев и не перекрывают сообщения. */
function ChatWallpaperLayer() {
  const { tab, chatId } = useAppState();
  const wallpaper = tab === "chats" && chatId ? db.getChatWallpaper(chatId) : null;
  const preset = presetBackground(wallpaper);
  const [customUrl, setCustomUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!isCustomWallpaperRef(wallpaper)) { setCustomUrl(null); return; }
    const resolve = () => setCustomUrl(db.attachmentUrl({ file_ref: wallpaper } as Parameters<typeof db.attachmentUrl>[0]) ?? null);
    resolve();
    return db.subscribeFileUrlReady(wallpaper, resolve);
  }, [wallpaper]);
  /* Тип обоев на корне: CSS делает панели/ленту прозрачнее, а снежинки — контрастнее. */
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".app-root");
    if (!root) return;
    if (wallpaper) root.dataset.wallpaper = isCustomWallpaperRef(wallpaper) ? "custom" : "preset";
    else delete root.dataset.wallpaper;
    return () => { delete root.dataset.wallpaper; };
  }, [wallpaper]);
  if (!wallpaper) return null;
  const bg = preset ?? (customUrl ? `url("${customUrl}")` : null);
  if (!bg) return null;
  return <div className="chat-wallpaper-layer" style={{ backgroundImage: preset ?? bg }} aria-hidden="true" />;
}

function LiquidBackground() {
  /* Статичные морозные ауры на CSS-переменных темы: нет JS-генерации спрайтов,
     бесконечных transform-анимаций и пересчёта canvas при смене темы. */
  return (
    <div className="liquid-bg" aria-hidden>
      <div className="aurora aurora-a" />
      <div className="aurora aurora-b" />
      <div className="aurora aurora-c" />
    </div>
  );
}

function Toasts() {
  const { toasts, dismissToast } = useApp();
  return (
    <div className="fixed top-4 right-4 z-[90] flex flex-col gap-2 w-[min(330px,calc(100vw-2rem))] pointer-events-none">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.button key={t.id}
  // Плавное появление тоста с лёгким подъёмом; выход чуть быстрее входа.
            initial={{ opacity: 0, y: -10, x: 24, scale: 0.98 }} animate={{ opacity: 1, y: 0, x: 0, scale: 1 }} exit={{ opacity: 0, x: 20, scale: 0.985 }}
            transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
            onClick={() => dismissToast(t.id)}
            className="pointer-events-auto glass-deep rounded-[var(--radius-card)] px-4 py-3 text-left cursor-pointer hover:border-[var(--g-border-hi)] control-motion">
            <div className="flex items-start gap-2.5">
              <span className={`mt-0.5 w-2.5 h-2.5 rounded-full shrink-0 ${t.kind === "success" ? "bg-[var(--success)]" : t.kind === "error" ? "bg-[var(--danger)]" : "bg-[var(--acc-2)]"}`} />
              <span>
                <span className="block text-[13.5px] font-bold text-[var(--tx)]">{t.title}</span>
                {t.text && <span className="block text-[12.5px] text-[var(--tx-dim)] mt-0.5 leading-snug">{t.text}</span>}
              </span>
            </div>
          </motion.button>
        ))}
      </AnimatePresence>
    </div>
  );
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error("MAXandra render error:", error, info.componentStack); }
  render() {
    if (this.state.error) {
      return (
        <div className="relative z-20 h-full flex items-center justify-center p-6">
          <div className="glass-deep rounded-[var(--radius-panel)] p-8 max-w-[400px] text-center">
            <div className="font-display font-bold text-[20px] text-[var(--tx)]">{__t("Что-то пошло не так")}</div>
            <p className="text-[14px] text-[var(--tx-dim)] mt-2 leading-relaxed">
              {__t("Не удалось отобразить интерфейс. Ваши данные в безопасности — попробуйте ещё раз.")}</p>
            <GlassButton variant="primary" className="mt-5" onClick={() => window.location.reload()}>
              {__t("Перезапустить")}</GlassButton>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
