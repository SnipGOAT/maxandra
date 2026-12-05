import { Component, useEffect, useMemo, useState } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { motion, AnimatePresence, MotionConfig } from "framer-motion";
import * as db from "./lib/db";
import { AppProvider, useApp } from "./state/store";
import type { Tab } from "./state/store";
import { initPushNotifications } from "./lib/push";
import AuthScreen from "./components/AuthScreen";
import ChatsList from "./components/ChatsList";
import ChatView from "./components/ChatView";
import FriendsScreen from "./components/FriendsScreen";
import ProfileScreen from "./components/ProfileScreen";
import UserProfileScreen from "./components/UserProfileScreen";
import InvitePreviewModal from "./components/InvitePreview";
import SettingsScreen from "./components/SettingsScreen";
import { AdminApp } from "./components/admin/AdminApp";
import { navigate } from "./lib/router";
import { CookieConsentBanner } from "./components/LegalDocuments";
import { NewYearDecorations } from "./components/NewYearDecorations";
import { IconChats, IconGear, IconProfile, IconUsers, LogoMark, Spinner, IconShieldCheck, IconSticker, IconShield, IconClock, IconFolder, IconBan } from "./components/ui";
import StickersScreen from "./components/StickersScreen";
import ScheduledScreen from "./components/ScheduledScreen";
import SecretChatsScreen from "./components/SecretChatsScreen";
import ChatFoldersScreen from "./components/ChatFoldersScreen";
import BlockedUsersScreen from "./components/BlockedUsersScreen";
import ActiveSessionsScreen from "./components/ActiveSessionsScreen";

export default function App() {
  return (
    <AppProvider>
      <Root />
    </AppProvider>
  );
}

function Root() {
  const { booted, user, settings, effectiveTheme, profileUserId, closeUserProfile, invitePreview, closeInvitePreview, tab, setTab, openChat, chatId } = useApp();

  /* ---------- Горячие клавиши (глобальные) ---------- */
  /* Ctrl+K — поиск сообщений в текущем чате (фокус на поле ввода, если чат открыт).
     Enter — отправка сообщения обрабатывается локально в ChatView (textarea).
     Esc — закрыть контекстное меню, профиль пользователя, превью приглашения. */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === "k") {
        e.preventDefault();
        if (user && tab === "chats" && chatId) {
          /* Переключаемся на вкладку чата и фокусируем поле ввода */
          openChat(chatId);
          const ta = document.querySelector<HTMLTextAreaElement>('textarea[name="chat-input"]');
          if (ta) ta.focus();
        }
      }
      if (e.key === "Escape") {
        if (profileUserId) closeUserProfile();
        if (invitePreview) closeInvitePreview();
        /* Закрыть контекстное меню — клик по body сработает через onClick на обёртке ChatView */
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [user, tab, chatId, openChat, closeUserProfile, closeInvitePreview]);
  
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
      {/* Новогодние декорации вне app-root, чтобы не обрезались overflow */}
      {!booted && <NewYearDecorations splashOnly style={{ zIndex: 99999 }} />}
      {booted && <NewYearDecorations style={{ zIndex: 99999 }} />}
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
        <MotionConfig reducedMotion={typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "always" : "never"}>
          <ErrorBoundary>
            <TitleManager />
            {!booted ? (
              <Splash key="splash" />
            ) : !user ? (
              <FadeScreen key="auth" className="overflow-y-auto scroll-slim">
                <AuthScreen />
              </FadeScreen>
            ) : (
              <FadeScreen key="shell">
                <Shell />
              </FadeScreen>
            )}
            <AnimatePresence>
              {user && profileUserId && (
                <UserProfileScreen key="user-profile" userId={profileUserId} onClose={closeUserProfile} />
              )}
            </AnimatePresence>
            <AnimatePresence>
              {user && invitePreview && <InvitePreviewModal key="invite-preview" />}
            </AnimatePresence>
            <Toasts />
            {/* Cookie Consent Banner — показывается только если пользователь не дал согласия */}
            <CookieConsentBanner />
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
  const { user, tab, chatId, setTab } = useApp();
  if (!user) return null;
  const chatOpen = tab === "chats" && !!chatId;
  const adminOpen = tab === "admin";
  return (
    <div className="h-full flex">
      {/* левая навигация (desktop) */}
      <nav className="hidden md:flex w-[78px] shrink-0 flex-col items-center py-5 gap-2 border-r border-[var(--g-border)] glass-soft rounded-none">
        <div className="mb-4"><LogoMark size={42} /></div>
        <NavBtn t="chats" label="Чаты"><IconChats size={20} /></NavBtn>
        <NavBtn t="friends" label="Друзья"><IconUsers size={20} /></NavBtn>
        <NavBtn t="settings" label="Настройки"><IconGear size={20} /></NavBtn>
        <NavBtn t="stickers" label="Стикеры"><IconSticker size={20} /></NavBtn>
        <NavBtn t="secretChats" label="Секретные"><IconShield size={20} /></NavBtn>
        {user.is_admin && (
          <NavBtn t="admin" label="Админка"><IconShieldCheck size={20} /></NavBtn>
        )}
        <div className="flex-1" />
        <NavBtn t="profile" label="Профиль"><IconProfile size={20} /></NavBtn>
        <NavBtn t="scheduled" label="Отложенные"><IconClock size={20} /></NavBtn>
        <NavBtn t="chatFolders" label="Папки"><IconFolder size={20} /></NavBtn>
        <NavBtn t="blockedUsers" label="Блокировки"><IconBan size={20} /></NavBtn>
        <NavBtn t="activeSessions" label="Сессии"><IconShield size={20} /></NavBtn>
      </nav>

      {/* список чатов */}
      <aside className={`${adminOpen ? "hidden" : chatOpen ? "hidden md:flex" : "flex"} w-full md:w-[360px] lg:w-[400px] shrink-0 flex-col border-r border-[var(--g-border)]`}>
        {tab === "chats" && <ChatsList />}
        {tab === "friends" && <FriendsScreen />}
        {tab === "settings" && <div className="h-full overflow-hidden"><SettingsScreen /></div>}
        {tab === "profile" && <div className="h-full overflow-hidden"><ProfileScreen /></div>}
        {tab === "stickers" && <div className="h-full overflow-hidden"><StickersScreen onClose={() => setTab("chats")} /></div>}
        {tab === "secretChats" && <div className="h-full overflow-hidden"><SecretChatsScreen onClose={() => setTab("chats")} userId={user.id} /></div>}
        {tab === "chatFolders" && <div className="h-full overflow-hidden"><ChatFoldersScreen onClose={() => setTab("chats")} userId={user.id} /></div>}
        {tab === "scheduled" && chatId ? (
          <div className="h-full overflow-hidden"><ScheduledScreen chatId={chatId} onClose={() => setTab("chats")} userId={user.id} /></div>
        ) : tab === "scheduled" ? (
          <div className="h-full flex flex-col items-center justify-center text-[var(--tx-dim)]">
            <div className="text-[13px] mb-2">Выберите чат для просмотра отложенных сообщений</div>
          </div>
        ) : null}
        {tab === "blockedUsers" && <div className="h-full overflow-hidden"><BlockedUsersScreen onClose={() => setTab("chats")} userId={user.id} /></div>}
        {tab === "activeSessions" && <div className="h-full overflow-hidden"><ActiveSessionsScreen onClose={() => setTab("chats")} userId={user.id} /></div>}
      </aside>

      {/* диалог */}
      <main className={`${adminOpen ? "flex" : chatOpen ? "flex" : "hidden md:flex"} flex-1 min-w-0 flex-col`}>
        {adminOpen ? (
          <AdminApp />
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
      <div className="md:hidden fixed bottom-0 inset-x-0 z-30 glass-soft border-t border-[var(--g-border)] rounded-none grid"
        style={{
          paddingBottom: "env(safe-area-inset-bottom)",
          gridTemplateColumns: user.is_admin ? "repeat(5, 1fr)" : "repeat(4, 1fr)",
        }}>
        <MobileTabBtn t="chats" label="Чаты"><IconChats size={21} /></MobileTabBtn>
        <MobileTabBtn t="friends" label="Друзья"><IconUsers size={21} /></MobileTabBtn>
        <MobileTabBtn t="settings" label="Настройки"><IconGear size={21} /></MobileTabBtn>
        {user.is_admin && <MobileTabBtn t="admin" label="Админка"><IconShieldCheck size={21} /></MobileTabBtn>}
        <MobileTabBtn t="profile" label="Профиль"><IconProfile size={21} /></MobileTabBtn>
      </div>
      {/* отступ под нижнюю панель на мобильных */}
      <style>{`@media (max-width: 767px) { aside, main { padding-bottom: calc(64px + env(safe-area-inset-bottom)); } }`}</style>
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
      className={`relative w-[52px] h-[46px] rounded-2xl flex items-center justify-center transition-all duration-200 cursor-pointer ${
        active ? "text-[var(--acc-ink)] shadow-[0_6px_18px_rgba(0,0,0,0.3)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)] hover:bg-[rgba(255,255,255,0.06)]"}`}
      style={active ? { background: "var(--acc-grad)" } : undefined}>
      {children}
      {badge > 0 && (
        <span className="absolute top-1 right-1 min-w-[17px] h-[17px] px-1 rounded-full text-[9.5px] font-extrabold flex items-center justify-center bg-[#ff5c7a] text-white">
          {badge}
        </span>
      )}
    </button>
  );
}

function MobileTabBtn({ t, label, children }: { t: Tab; label: string; children: ReactNode }) {
  const { tab, setTab } = useApp();
  const active = tab === t;
  return (
    <button onClick={() => (t === "admin" ? navigate("/admin") : setTab(t))}
      className={`flex-1 py-2.5 flex flex-col items-center gap-0.5 text-[10.5px] font-bold transition-colors cursor-pointer ${active ? "text-[var(--acc)]" : "text-[var(--tx-faint)]"}`}>
      {children}
      {label}
    </button>
  );
}

function LiquidBackground() {
  return (
    <div className="liquid-bg" aria-hidden>
      <div className="wave wave-a" />
      <div className="wave wave-b" />
      <div className="wave wave-c" />
      <div className="wave wave-d" />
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
