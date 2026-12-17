import { Component, lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ComponentType, ErrorInfo, ReactNode } from "react";
import { motion, AnimatePresence, MotionConfig } from "framer-motion";
import * as db from "./lib/db";
import * as net from "./lib/net";
import { AppProvider, useApp } from "./state/store";
import type { Tab } from "./state/store";
import { initPushNotifications } from "./lib/push";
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
import { navigate, useRoute } from "./lib/router";
import VerifyEmailScreen from "./components/VerifyEmailScreen";
import ResetPasswordScreen from "./components/ResetPasswordScreen";
import SupportChat from "./components/SupportChat";
import { CookieConsentBanner } from "./components/LegalDocuments";
import AppUpdatePrompt from "./components/AppUpdatePrompt";
import GlobalPlayerBar from "./components/GlobalPlayerBar";
import { getWaveSprite } from "./lib/liquidSprites";
import { NewYearDecorations } from "./components/NewYearDecorations";
import { IconChats, IconGear, IconProfile, IconUsers, LogoMark, Spinner, IconShieldCheck } from "./components/ui";
/* Стикеры, секретные чаты, папки, отложенные, блокировки и сессии — не отдельные
   вкладки навигации, а под-экраны раздела «Настройки» (см. SettingsScreen). */

export default function App() {
  return (
    <AppProvider>
      <Root />
    </AppProvider>
  );
}

function Root() {
  const { booted, user, settings, effectiveTheme, profileUserId, closeUserProfile, invitePreview, closeInvitePreview, tab, setTab, openChat, chatId } = useApp();
  const route = useRoute();
  const isVerifyEmail = route.name === "verifyEmail";
  const isResetPassword = route.name === "resetPassword";
  const [searchOpen, setSearchOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);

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

  /* ---------- Горячие клавиши (глобальные) ---------- */
  /* Ctrl+K — глобальный поиск (люди, чаты, группы, каналы, сообщения).
     Esc — закрыть поиск, контекстное меню, профиль пользователя, превью приглашения. */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (user) setSearchOpen(true);
      }
      if (e.key === "Escape") {
        if (searchOpen) { setSearchOpen(false); return; }
        if (profileUserId) closeUserProfile();
        if (invitePreview) closeInvitePreview();
        /* Закрыть контекстное меню — клик по body сработает через onClick на обёртке ChatView */
      }
    };
    const onOpenSearch = () => { if (user) setSearchOpen(true); };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("maxandra:open-search", onOpenSearch as EventListener);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("maxandra:open-search", onOpenSearch as EventListener);
    };
  }, [user, searchOpen, profileUserId, closeUserProfile, invitePreview, closeInvitePreview]);

  /* Клик по системному уведомлению при уже открытом приложении: SW шлёт
     postMessage NAVIGATE_TO_CHAT — раньше слушателя не было, и клик только
     фокусировал окно. Теперь открываем нужный чат. */
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onSwMessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; chatId?: string; messageId?: string } | null;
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
      const chatId = String((e as CustomEvent<{ chatId?: string }>).detail?.chatId || "");
      if (!chatId) return;
      setTab("chats");
      openChat(chatId);
    };
    window.addEventListener("maxandra:navigate-chat", onNavigateChat);
    return () => window.removeEventListener("maxandra:navigate-chat", onNavigateChat);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Клик по @упоминанию в сообщении → открыть профиль пользователя. */
  useEffect(() => {
    const onMention = async (e: Event) => {
      const username = String((e as CustomEvent<{ username?: string }>).detail?.username || "").trim();
      if (!username) return;
      let foundId: string | null = null;
      try {
        const local = db.searchUsers(username, user?.id ?? "").find((u) => u.username.toLowerCase() === username.toLowerCase());
        if (local) foundId = local.id;
      } catch { /* noop */ }
      if (!foundId) {
        try {
          const rows = await net.apiSearchUsers(username);
          const hit = (rows as Array<Record<string, unknown>>).find((r) => String(r.username || "").toLowerCase() === username.toLowerCase());
          if (hit) foundId = String(hit.id);
        } catch { /* noop */ }
      }
      if (foundId) navigate("/user/" + foundId);
    };
    window.addEventListener("maxandra:open-mention", onMention as EventListener);
    return () => window.removeEventListener("maxandra:open-mention", onMention as EventListener);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);
  
  // Инициализация Tauri для нативных приложений
  useEffect(() => {
    if (booted) {
      const initTauri = async () => {
        try {
          // Check if running in Tauri environment
          if (typeof window !== 'undefined' && '__TAURI__' in window) {
            console.log('[App] Running in Tauri environment');
            (window as any).tauriIsNative = true;
            
            // Request permissions for camera/microphone on Android
            try {
              const { invoke } = await import('@tauri-apps/api/core');
              const platform = await invoke('get_platform') as string;
              console.log('[App] Tauri platform:', platform);
              
              if (platform === 'android') {
                // Request camera and microphone permissions via Tauri
                await invoke('request_permissions', { 
                  permissions: ['camera', 'microphone'] 
                });
                console.log('[App] Android permissions requested via Tauri');
              }
            } catch (permError) {
              console.log('[App] Permission request via Tauri not available:', permError);
            }
          }
        } catch (e) {
          console.log('[App] Tauri not available, running in web mode');
        }
      };
      initTauri().catch(console.error);
    }
  }, [booted]);
  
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
  }, [booted, user]);
  
  return (
    <>
      {/* Новогодние декорации на заднем фоне контента (z-index 1 — выше жидкого фона,
          ниже FadeScreen z-10): гирлянда и снег не лежат на пузырях сообщений и кнопках.
          Шапка Санты — фирменная в LogoMark (festive), отдельный дубль убран. */}
      {!booted && <NewYearDecorations splashOnly style={{ zIndex: 99999 }} />}
      {booted && <NewYearDecorations style={{ zIndex: 1 }} />}
      <div
        data-theme={effectiveTheme}
        className={`app-root app-h relative overflow-hidden text-[var(--tx)] font-body ${effectiveTheme === "light" ? "theme-light" : ""} ${
          booted && !settings.glass ? "no-glass" : ""
        }`}
        style={{ fontFamily: "var(--font-body)" }}>
        <LiquidBackground />
        {/* Уважаем системную настройку prefers-reduced-motion для доступности (WCAG).
            Always блокирует exit-анимации модалок, поэтому оставляем "never" по умолчанию,
            но отключаем анимации если пользователь 요청ил減 movement. */}
        {/* reducedMotion: работает и системная настройка ОС, и ручной тумблер в Настройках */}
        <MotionConfig reducedMotion={settings.prefs.reducedMotion || (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) ? "always" : "never"}>
          <ErrorBoundary>
            <TitleManager />
            {!booted ? (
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
            <GlobalPlayerBar />
            {supportOpen && user && <SupportChat onClose={() => setSupportOpen(false)} />}
            <Suspense fallback={null}>
              <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
            </Suspense>
            {/* Cookie Consent Banner — показывается только если пользователь не дал согласия */}
            <CookieConsentBanner />
            {/* Автообновление нативного приложения (на вебе компонент сам ничего не делает) */}
            <AppUpdatePrompt />
          </ErrorBoundary>
        </MotionConfig>
      </div>
    </>
  );
}

function FadeScreen({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <motion.div className={`relative z-10 h-full ${className}`}
      initial={{ opacity: 0, scale: 0.988 }} animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.32, ease: "easeOut" }}>
      {children}
    </motion.div>
  );
}

function Splash() {
  const [reveal, setReveal] = useState(false);
  const [particles, setParticles] = useState<Array<{x:number; y:number; s:number; d:number}>>([]);

  // Задержка показа splash минимум 1.5 секунды (брендинг), не раздражая пользователя
  useEffect(() => {
    const t = setTimeout(() => setReveal(true), 1500);
    return () => clearTimeout(t);
  }, []);

  // Генерируем декоративные частицы вокруг логотипа
  useEffect(() => {
    const ps: Array<{x:number; y:number; s:number; d:number}> = [];
    for (let i = 0; i < 12; i++) {
      ps.push({
        x: Math.random() * 100 - 50,
        y: Math.random() * 100 - 50,
        s: 0.5 + Math.random() * 1.5,
        d: 0.5 + Math.random() * 2
      });
    }
    setParticles(ps);
  }, []);

  return (
    <div className="relative z-10 h-full flex flex-col items-center justify-center gap-6 bg-gradient-to-br from-[#0a0f1a] via-[#121b30] to-[#0a0f1a] overflow-hidden">
      {/* Декоративные свечения */}
      <div className="absolute top-1/4 left-1/4 w-64 h-64 bg-blue-500/20 blur-[60px] rounded-full animate-pulse" />
      <div className="absolute bottom-1/4 right-1/4 w-80 h-80 bg-purple-500/15 blur-[80px] rounded-full animate-[pulse_4s_infinite]" />
      
      {/* Логотип с эффектом появления */}
      <motion.div
        initial={{ scale: 0.5, opacity: 0, rotate: -10 }}
        animate={{ scale: 1, opacity: 1, rotate: 0 }}
        transition={{ type: "spring", stiffness: 400, damping: 25, delay: 0.2 }}
        style={{ opacity: reveal ? 1 : 0, transition: "opacity 0.8s ease" }}
      >
        <div className="relative">
          <div className="absolute inset-0 bg-black/30 blur-[24px] rounded-full animate-pulse" />
          <div className="relative z-10">
            <LogoMark size={88} />
          </div>
          {/* Частицы вокруг логотипа */}
          <div className="absolute inset-0 pointer-events-none">
            {particles.map((p, i) => (
              <div
                key={i}
                className="absolute rounded-full bg-white"
                style={{
                  left: `calc(50% + ${p.x}px)`,
                  top: `calc(50% + ${p.y}px)`,
                  width: `${p.s * 4}px`,
                  height: `${p.s * 4}px`,
                  opacity: p.d > 1 ? 0.6 : 0.3,
                  boxShadow: `0 0 ${p.s * 8}px rgba(255,255,255,0.6)`,
                  animation: `float ${p.d}s ease-in-out infinite alternate`
                }}
              />
            ))}
          </div>
          <style>{`
            @keyframes float { to { transform: translateY(-8px); } }
          `}</style>
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, delay: 0.4 }}
        style={{ opacity: reveal ? 1 : 0 }}
      >
        <div className="font-display font-extrabold text-[30px] text-white tracking-tight">
          MAXandra
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, delay: 0.8 }}
        style={{ opacity: reveal ? 1 : 0 }}
      >
        <div className="flex items-center gap-3 text-[14px] text-[var(--tx-dim)] font-medium mt-8">
          <div className="relative">
            <div className="w-4 h-4 rounded-full border-2 border-[var(--acc)] border-t-transparent animate-spin" />
            <div className="absolute inset-0 bg-[var(--acc)] rounded-full blur-md opacity-50 animate-pulse" />
          </div>
          <span>Подключаемся к серверу…</span>
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, delay: 1.2 }}
        style={{ opacity: reveal ? 1 : 0 }}
      >
        <div className="w-full max-w-xs mt-8">
          <div className="h-1 bg-[rgba(255,255,255,0.15)] rounded-full overflow-hidden">
            <div className="h-full bg-[var(--acc)] rounded-full animate-shimmer" style={{ width: "70%" }} />
          </div>
        </div>
      </motion.div>
    </div>
  );
}

function TitleManager() {
  const { user, tick } = useApp();
  const unread = useMemo(() => (user ? db.listChats(user.id).reduce((s, c) => s + c.unread, 0) : 0), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    document.title = unread > 0 ? `(${unread}) MAXandra` : "MAXandra — мессенджер";
  }, [unread]);
  return null;
}

function Shell() {
  const { user, tab, chatId } = useApp();
  if (!user) return null;
  const chatOpen = tab === "chats" && !!chatId;
  const adminOpen = tab === "admin";
  return (
    <div className="h-full flex" style={{
      paddingTop: "env(safe-area-inset-top)",
      paddingLeft: "env(safe-area-inset-left)",
      paddingRight: "env(safe-area-inset-right)",
    }}>
      {/* левая навигация (desktop) */}
      <nav className="hidden md:flex w-[78px] shrink-0 flex-col items-center py-5 gap-1.5 border-r border-[var(--g-border)] glass-soft rounded-none overflow-y-auto scroll-slim">
        <div className="mb-4"><LogoMark size={42} /></div>
        <NavBtn t="chats" label="Чаты"><IconChats size={20} /></NavBtn>
        <NavBtn t="friends" label="Друзья"><IconUsers size={20} /></NavBtn>
        <NavBtn t="settings" label="Настройки"><IconGear size={20} /></NavBtn>
        {user.is_admin === 1 && (
          <NavBtn t="admin" label="Админка"><IconShieldCheck size={20} /></NavBtn>
        )}
        <div className="flex-1" />
        <NavBtn t="profile" label="Профиль"><IconProfile size={20} /></NavBtn>
      </nav>

      {/* список чатов */}
      <aside className={`${adminOpen ? "hidden" : chatOpen ? "hidden md:flex" : "flex"} w-full md:w-[360px] lg:w-[400px] shrink-0 flex-col border-r border-[var(--g-border)]`}>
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
      </aside>

      {/* диалог */}
      <main className={`${adminOpen ? "flex" : chatOpen ? "flex" : "hidden md:flex"} flex-1 min-w-0 flex-col`}>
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
              <div className="font-display font-bold text-[17px] text-[var(--tx)]">Выберите чат</div>
              <p className="text-[13.5px] text-[var(--tx-dim)] mt-2 leading-relaxed">
                Откройте диалог из списка слева — или создайте новый чат, группу или канал.
              </p>
            </div>
          </div>
        )}
      </main>

      {/* нижняя навигация (mobile) */}
      {/* flex (не grid): кнопки MobileTabBtn уже flex-1 и делят ширину поровну;
          grid-вариант в ряде окружений переносил 4-ю кнопку на вторую строку,
          из-за чего навигация становилась ~120px и перекрывала поле ввода чата */}
      {/* В открытом чате таб-бар скрыт: композер у нижнего края экрана,
          а не поверх чужой навигации с мёртвой полосой 76px */}
      {!chatOpen && (
      <div className="md:hidden fixed bottom-0 inset-x-0 z-30 glass-soft border-t border-[var(--g-border)] rounded-none flex"
        style={{
          paddingBottom: "env(safe-area-inset-bottom)",
        }}>
        <MobileTabBtn t="chats" label="Чаты"><IconChats size={21} /></MobileTabBtn>
        <MobileTabBtn t="friends" label="Друзья"><IconUsers size={21} /></MobileTabBtn>
        <MobileTabBtn t="settings" label="Настройки"><IconGear size={21} /></MobileTabBtn>
        {user.is_admin === 1 && <MobileTabBtn t="admin" label="Админка"><IconShieldCheck size={21} /></MobileTabBtn>}
        <MobileTabBtn t="profile" label="Профиль"><IconProfile size={21} /></MobileTabBtn>
      </div>
      )}
      {/* отступ под нижнюю панель — только у списка/панели слева; main (чат) не паддим */}
      <style>{`@media (max-width: 767px) { aside { padding-bottom: calc(76px + env(safe-area-inset-bottom)); } }`}</style>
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
    <button onClick={() => (t === "admin" ? navigate("/admin") : setTab(t))} title={label} aria-label={label}
      className={`relative w-[64px] min-h-[52px] py-1.5 rounded-2xl flex flex-col items-center justify-center gap-0.5 transition-all duration-200 cursor-pointer ${
        active ? "text-[var(--acc-ink)] shadow-[0_6px_18px_rgba(0,0,0,0.3)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)] hover:bg-[rgba(255,255,255,0.06)]"}`}
      style={active ? { background: "var(--acc-grad)" } : undefined}>
      {children}
      <span className="text-[9px] font-bold leading-tight text-center px-0.5">{label}</span>
      {badge > 0 && (
        <span className="absolute top-1 right-1 min-w-[17px] h-[17px] px-1 rounded-full text-[9.5px] font-extrabold flex items-center justify-center bg-[#ff5c7a] text-white">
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
    <button onClick={() => (t === "admin" ? navigate("/admin") : setTab(t))}
      className={`relative flex-1 py-2.5 flex flex-col items-center gap-0.5 text-[10.5px] font-bold transition-colors cursor-pointer ${active ? "text-[var(--acc)]" : "text-[var(--tx-faint)]"}`}>
      <span className="relative inline-flex">
        {children}
        {badge > 0 && (
          <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full text-[9px] font-extrabold flex items-center justify-center bg-[#ff5c7a] text-white">
            {badge > 99 ? "99+" : badge}
          </span>
        )}
      </span>
      {label}
    </button>
  );
}

function LiquidBackground() {
  const { effectiveTheme } = useApp();
  const bgRef = useRef<HTMLDivElement>(null);
  const [sprites, setSprites] = useState<Array<string | null>>([null, null, null, null]);

  /* Волны — запечённые спрайты (liquidSprites.ts): цвета берём из CSS-переменных
     темы (--wave-a..d заданы на .app-root в index.css), центры — те же, что были
     в старых CSS-градиентах волн. Перегенерация при смене effectiveTheme
     (кеш в liquidSprites отдаёт прежние темы мгновенно). До первого layout-эффекта
     и при недоступном canvas волны показывают CSS-фолбэк из .wave-a..d; размеры,
     позиции и drift-анимации волн не меняются — анимируется только transform. */
  useLayoutEffect(() => {
    const themed = bgRef.current?.closest(".app-root") ?? document.documentElement;
    const styles = getComputedStyle(themed);
    const centers: Array<[number, number]> = [[0.4, 0.4], [0.55, 0.45], [0.5, 0.5], [0.5, 0.5]];
    setSprites(["--wave-a", "--wave-b", "--wave-c", "--wave-d"].map((name, i) =>
      getWaveSprite(styles.getPropertyValue(name), centers[i][0], centers[i][1])));
  }, [effectiveTheme]);

  const spriteStyle = (url: string | null): CSSProperties | undefined =>
    url ? { backgroundImage: `url("${url}")`, backgroundSize: "100% 100%", backgroundRepeat: "no-repeat" } : undefined;

  return (
    <div className="liquid-bg" aria-hidden ref={bgRef}>
      <div className="wave wave-a" style={spriteStyle(sprites[0])} />
      <div className="wave wave-b" style={spriteStyle(sprites[1])} />
      <div className="wave wave-c" style={spriteStyle(sprites[2])} />
      <div className="wave wave-d" style={spriteStyle(sprites[3])} />
      <div className="sheen" />
    </div>
  );
}

function Toasts() {
  const { toasts, dismissToast } = useApp();
  return (
    <div className="fixed top-4 right-4 z-[90] flex flex-col gap-2 w-[min(330px,calc(100vw-2rem))] pointer-events-none">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.button key={t.id} layout
            initial={{ opacity: 0, x: 40, scale: 0.95 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: 30, scale: 0.95 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            onClick={() => dismissToast(t.id)}
            className="pointer-events-auto glass-deep rounded-2xl px-4 py-3 text-left cursor-pointer hover:border-[var(--g-border-hi)] transition-colors">
            <div className="flex items-start gap-2.5">
              <span className={`mt-0.5 w-2.5 h-2.5 rounded-full shrink-0 ${t.kind === "success" ? "bg-[#3ddc97]" : t.kind === "error" ? "bg-[#ff5c7a]" : "bg-[var(--acc-2)]"}`} />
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
          <div className="glass-deep rounded-[26px] p-8 max-w-[400px] text-center">
            <div className="font-display font-bold text-[20px] text-[var(--tx)]">Что-то пошло не так</div>
            <p className="text-[14px] text-[var(--tx-dim)] mt-2 leading-relaxed">
              Не удалось отобразить интерфейс. Ваши данные в безопасности — попробуйте ещё раз.
            </p>
            <button onClick={() => window.location.reload()}
              className="mt-5 px-6 py-2.5 rounded-2xl font-bold text-[var(--acc-ink)] cursor-pointer transition-transform hover:scale-[1.03]"
              style={{ background: "var(--acc-grad)", boxShadow: "0 6px 20px rgba(0,0,0,0.35)" }}>
              Перезапустить
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
