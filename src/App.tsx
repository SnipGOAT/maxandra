import { Component, useEffect, useMemo } from "react";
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
import { IconChats, IconGear, IconProfile, IconUsers, LogoMark, Spinner, IconShieldCheck } from "./components/ui";

export default function App() {
  return (
    <AppProvider>
      <Root />
    </AppProvider>
  );
}

function Root() {
  const { booted, user, settings, effectiveTheme, profileUserId, closeUserProfile, invitePreview } = useApp();
  
  // Инициализация Capacitor для нативных приложений
  useEffect(() => {
    if (booted) {
      const initCapacitor = async () => {
        try {
          const { Capacitor, registerPlugin } = await import('@capacitor/core');
          console.log('[App] Capacitor available:', Capacitor.isNativePlatform());
          if (Capacitor.isNativePlatform()) {
            (window as any).capacitorIsNative = true;
            console.log('[App] Running in native Capacitor environment');
            
            // На Android 13+ (API 33+) разрешения на камеру/микрофон нужно
            // запрашивать при каждом запуске, а не только в манифесте.
            const platform = Capacitor.getPlatform();
            if (platform === 'android') {
              try {
                // Создаём плагин App для работы с разрешениями
                const App = registerPlugin<{
                  checkPermissions: (options: { permission: string }) => Promise<{ [key: string]: string }>;
                  requestPermissions: (options: { permissions: string[] }) => Promise<{ [key: string]: string }>;
                }>('App');
                
                const hasCamera = await App.checkPermissions({ permission: 'camera' });
                const hasMicrophone = await App.checkPermissions({ permission: 'microphone' });
                console.log('[App] Android permissions - camera:', hasCamera, 'microphone:', hasMicrophone);
                
                // Запрашиваем разрешения, если ещё не даны
                if (hasCamera.camera !== 'granted') {
                  const cameraResult = await App.requestPermissions({ permissions: ['camera'] });
                  console.log('[App] Camera permission result:', cameraResult);
                }
                if (hasMicrophone.microphone !== 'granted') {
                  const micResult = await App.requestPermissions({ permissions: ['microphone'] });
                  console.log('[App] Microphone permission result:', micResult);
                }
              } catch (permError) {
                // App.checkPermissions может не поддерживать camera/microphone в некоторых версиях
                console.log('[App] Permission check via App API not available:', permError);
              }
            }
          }
        } catch (e) {
          console.log('[App] Capacitor not available, running in web mode');
        }
      };
      initCapacitor().catch(console.error);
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
    <div
      data-theme={effectiveTheme}
      className={`app-root app-h relative overflow-hidden text-[var(--tx)] font-body ${effectiveTheme === "light" ? "theme-light" : ""} ${
        booted && !settings.glass ? "no-glass" : ""
      }`}
      style={{ fontFamily: "var(--font-body)" }}>
      <LiquidBackground />
      {/* ВАЖНО: reducedMotion всегда "never" — режим "always" ломал exit-анимации
          AnimatePresence, из-за чего закрытые модалки оставались «висеть» поверх
          интерфейса и блокировали все клики. Волны фона гасятся отдельно, через CSS
          (animation-play-state), когда «Живой фон» выключен. */}
      <MotionConfig reducedMotion="never">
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
  return (
    <div className="relative z-10 h-full flex flex-col items-center justify-center gap-5">
      <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 260, damping: 20 }}>
        <LogoMark size={72} />
      </motion.div>
      <div className="font-display font-extrabold text-[26px] logo-shimmer">MAXandra</div>
      <div className="flex items-center gap-2.5 text-[13.5px] text-[var(--tx-dim)] font-medium">
        <Spinner size={16} className="text-[var(--acc)]" />
        Подключаемся…
      </div>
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
        <NavBtn t="chats" label="Чаты"><IconChats size={23} /></NavBtn>
        <NavBtn t="friends" label="Друзья"><IconUsers size={23} /></NavBtn>
        <NavBtn t="settings" label="Настройки"><IconGear size={23} /></NavBtn>
        {user.is_admin && (
          <NavBtn t="admin" label="Админка"><IconShieldCheck size={23} /></NavBtn>
        )}
        <div className="flex-1" />
        <NavBtn t="profile" label="Профиль"><IconProfile size={23} /></NavBtn>
      </nav>

      {/* список чатов */}
      <aside className={`${adminOpen ? "hidden" : chatOpen ? "hidden md:flex" : "flex"} w-full md:w-[360px] lg:w-[400px] shrink-0 flex-col border-r border-[var(--g-border)]`}>
        {tab === "chats" && <ChatsList />}
        {tab === "friends" && <FriendsScreen />}
        {tab === "settings" && <div className="h-full overflow-hidden"><SettingsScreen /></div>}
        {tab === "profile" && <div className="h-full overflow-hidden"><ProfileScreen /></div>}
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
