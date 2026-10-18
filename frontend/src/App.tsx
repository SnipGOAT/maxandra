import { lazy, Suspense, useEffect, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { AppShell } from './components/layout/AppShell'
import { Aurora } from './components/common/Aurora'
import { ProtectedRoute } from './components/common/ProtectedRoute'
import { useWebSocket } from './hooks/useWebSocket'
import { useCall } from './hooks/useCall'
import { getSocketAsync } from './lib/socket'
import { chatsApi } from './lib/api'
import { onSessionExpired } from './lib/api'
import { useAuthStore } from './store/useAuthStore'
import { useThemeStore } from './store/useThemeStore'
import { useSettingsStore } from './store/useSettingsStore'
import { useCallStore } from './store/useCallStore'
import { useChatStore, decryptE2EKey, clearPrivateKeyCache } from './store/useChatStore'
import { getSharedContent, clearSharedContent } from './lib/offlineStore'
import { useI18n } from './i18n'
import LoginPage from './pages/LoginPage'
import SplashPage from './pages/SplashPage'
const RegisterPage = lazy(() => import('./pages/RegisterPage'))
const TwoFactorPage = lazy(() => import('./pages/TwoFactorPage'))
const TwoFactorSetupPage = lazy(() => import('./pages/TwoFactorPage').then(m => ({ default: m.TwoFactorSetupPage })))
const TwoFactorRecoveryPage = lazy(() => import('./pages/TwoFactorPage').then(m => ({ default: m.TwoFactorRecoveryPage })))
const TwoFactorResetPage = lazy(() => import('./pages/TwoFactorPage').then(m => ({ default: m.TwoFactorResetPage })))
const ChatsPage = lazy(() => import('./pages/ChatsPage'))
const NewChatPage = lazy(() => import('./pages/NewChatPage'))
const ChatPage = lazy(() => import('./pages/ChatPage'))
const ContactsPage = lazy(() => import('./pages/ContactsPage'))
const SettingsPage = lazy(() => import('./pages/SettingsPage'))
const SessionsPage = lazy(() => import('./pages/SessionsPage'))
const ProfilePage = lazy(() => import('./pages/ProfilePage'))
const HelpPage = lazy(() => import('./pages/HelpPage'))
const CallsPage = lazy(() => import('./pages/CallsPage'))
const GroupCallPage = lazy(() => import('./pages/GroupCallPage'))
import { IncomingCallModal } from './components/call/IncomingCallModal'
import { ActiveCall } from './components/call/ActiveCall'

function AuthedLayout({ children }: { children: React.ReactNode }) {
  useWebSocket()
  useEffect(() => { void getSocketAsync() }, [])
  const theme = useThemeStore(s => s.theme)
  const setTheme = useThemeStore(s => s.setTheme)
  const schedule = useSettingsStore(s => s.settings.themeSchedule)
  useEffect(() => {
    if (!schedule?.enabled) return
    const tick = () => {
      const now = new Date()
      const hm = now.getHours() * 100 + now.getMinutes()
      const [sh, sm] = (schedule?.start || '00:00').split(':').map(Number)
      const [eh, em] = (schedule?.end || '00:00').split(':').map(Number)
      const start = sh * 100 + sm
      const end = eh * 100 + em
      const inRange = start < end ? hm >= start && hm < end : hm >= start || hm < end
      setTheme(inRange ? 'dark' : (theme === 'dark' ? 'light' : theme))
    }
    tick()
    const t = setInterval(tick, 60_000)
    return () => clearInterval(t)
  }, [schedule?.enabled, schedule?.start, schedule?.end, theme, setTheme])
  return <AppShell>{children}</AppShell>
}

function ScrollReset() {
  const { pathname } = useLocation()
  useEffect(() => { document.querySelector('.scroll')?.scrollTo({ top: 0, behavior: 'auto' }) }, [pathname])
  return null
}

const pageVariants = {
  // Keep the route wrapper free of transform: fixed viewport shells inside a
  // transformed ancestor become fixed to that ancestor instead of the browser.
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.18, ease: 'easeOut' } },
  exit: { opacity: 0, transition: { duration: 0.12, ease: 'easeOut' } },
} as const

function PageTransition({ children }: { children: React.ReactNode }) {
  const location = useLocation()
  const reduced = useSettingsStore(s => s.settings.reducedMotion)
  if (reduced) return <>{children}</>
  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={location.pathname}
      variants={pageVariants}
      initial="initial"
      animate="animate"
      exit="exit"
        style={{ position: 'relative', flex: 1, width: '100%', height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column' }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  )
}

function CallOverlay() {
  const { t } = useI18n()
  const user = useAuthStore(s => s.user)
  const { state, type, peerId, peerName, chatId } = useCallStore()
  const call = useCall({ chatId: chatId || '', peerId: peerId || '', peerName: peerName || '', onCallEnded: () => {} })
  const { acceptCall, rejectCall, endCall, toggleMute, toggleCamera, isMuted, isCameraOff, localStream, remoteStream } = call
  const { members } = useChatStore()
  const peer = chatId ? (members[chatId] || []).find((m: any) => m.id === peerId) : null
  const displayName = peerName || peer?.nickname || peer?.login || ''

  if (!user) return null
  if (state === 'idle' || state === 'ended' || state === 'failed') return null

  if (state === 'incoming') {
    return (
      <div className="app-shell" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', background: 'rgba(0, 0, 0, 0.4)' }}>
        <IncomingCallModal peerName={displayName} callType={type as 'audio' | 'video'} onAccept={acceptCall} onReject={rejectCall} />
      </div>
    )
  }
  if (state === 'active') {
    return (
      <div className="app-shell" style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(4, 8, 18, 0.92)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
        <ActiveCall peerName={displayName} callType={type as 'audio' | 'video'} isMuted={isMuted} isCameraOff={isCameraOff} localStream={localStream} remoteStream={remoteStream} onToggleMute={toggleMute} onToggleCamera={toggleCamera} onEnd={endCall} />
      </div>
    )
  }
  return null
}

export function App() {
  const user = useAuthStore(s => s.user)
  const isInitialized = useAuthStore(s => s.isInitialized)
  const logout = useAuthStore(s => s.logout)
  const { t } = useI18n()
  const lockEnabled = useSettingsStore(s => s.settings.lockEnabled)
  const lockPin = useSettingsStore(s => s.settings.lockPin)
  const [unlocked, setUnlocked] = useState(false)
  const [checked, setChecked] = useState(false)

  // Register a SPA-safe session-expired listener so api.ts never hard-reloads
  useEffect(() => {
    return onSessionExpired(() => {
      void logout()
    })
  }, [logout])

  useEffect(() => {
    if (!lockEnabled || !lockPin) {
      setChecked(true)
      setUnlocked(true)
      useChatStore.getState().loadChats().catch(() => void 0)
      return
    }
    setUnlocked(localStorage.getItem('maxandra.lock.unlocked') === '1')
    setChecked(true)
    if (localStorage.getItem('maxandra.lock.unlocked') === '1') {
      decryptE2EKey(lockPin).catch(() => void 0)
    }
    return () => { clearPrivateKeyCache() }
  }, [lockEnabled, lockPin])

  if (!isInitialized) return <div className="app-shell"><div className="center-empty"><div className="typing-dots"><span /><span /><span /></div></div></div>
  if (!checked) return <div className="app-shell"><div className="center-empty"><div className="typing-dots"><span /><span /><span /></div></div></div>
  if (lockEnabled && lockPin && !unlocked) {
    return (
      <div className="app-shell">
      <Aurora />
      <div className="page">
        <div className="mac-glass-panel page-head" style={{ '--glass-fluidity': 1 } as any}>
          <h1 className="page-title">{t('settingsLock')}</h1>
        </div>
        <div className="scroll" style={{ padding: 24, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '60vh' }}>
          <div style={{ fontSize: 14, color: 'var(--text-secondary)', marginBottom: 16 }}>{t('lockEnterPin')}</div>
          <input autoFocus inputMode="numeric" maxLength={6} placeholder="••••••" style={{ fontSize: 26, letterSpacing: '8px', padding: '12px 24px', borderRadius: 12, background: 'var(--border-subtle)', border: 'none', color: 'inherit', textAlign: 'center' }}
             onKeyDown={e => {
               if (e.key === 'Enter') {
                 const v = (e.target as HTMLInputElement).value
                 if (v === lockPin) {
                   decryptE2EKey(v).catch(() => void 0)
                   localStorage.setItem('maxandra.lock.unlocked', '1')
                   setUnlocked(true)
                 }
               }
              }} />
        </div>
      </div>
      </div>
    )
  }

  return (
    <BrowserRouter>
      <ScrollReset />
      <CallOverlay />
      <Suspense fallback={<RouteFallback />}>
        <Routes>
        <Route path="/login" element={<PageTransition><LoginPage /></PageTransition>} />
        <Route path="/register" element={<PageTransition><RegisterPage /></PageTransition>} />
        <Route path="/2fa/verify" element={<PageTransition><TwoFactorPage /></PageTransition>} />
        <Route path="/2fa/setup" element={<PageTransition><ProtectedRoute><TwoFactorSetupPage /></ProtectedRoute></PageTransition>} />
        <Route path="/2fa/recovery" element={<PageTransition><TwoFactorRecoveryPage /></PageTransition>} />
        <Route path="/2fa/reset" element={<PageTransition><TwoFactorResetPage /></PageTransition>} />
        <Route path="/" element={<PageTransition><SplashPage /></PageTransition>} />
        <Route path="/chats" element={<ProtectedRoute><AuthedLayout><PageTransition><ChatsPage /></PageTransition></AuthedLayout></ProtectedRoute>} />
        <Route path="/chats/saved" element={<ProtectedRoute><AuthedLayout><PageTransition><SavedRedirect /></PageTransition></AuthedLayout></ProtectedRoute>} />
        <Route path="/chats/new" element={<ProtectedRoute><AuthedLayout><PageTransition><NewChatPage /></PageTransition></AuthedLayout></ProtectedRoute>} />
        <Route path="/chats/dm/:login" element={<ProtectedRoute><AuthedLayout><PageTransition><ChatPage /></PageTransition></AuthedLayout></ProtectedRoute>} />
        <Route path="/chats/:id" element={<ProtectedRoute><AuthedLayout><PageTransition><ChatPage /></PageTransition></AuthedLayout></ProtectedRoute>} />
        <Route path="/contacts" element={<ProtectedRoute><AuthedLayout><PageTransition><ContactsPage /></PageTransition></AuthedLayout></ProtectedRoute>} />
         <Route path="/settings" element={<ProtectedRoute><AuthedLayout><PageTransition><SettingsPage /></PageTransition></AuthedLayout></ProtectedRoute>} />
         <Route path="/sessions" element={<ProtectedRoute><AuthedLayout><PageTransition><SessionsPage /></PageTransition></AuthedLayout></ProtectedRoute>} />
         <Route path="/help" element={<ProtectedRoute><AuthedLayout><PageTransition><HelpPage /></PageTransition></AuthedLayout></ProtectedRoute>} />
         <Route path="/calls" element={<ProtectedRoute><AuthedLayout><PageTransition><CallsPage /></PageTransition></AuthedLayout></ProtectedRoute>} />
         <Route path="/calls/group" element={<ProtectedRoute><AuthedLayout><PageTransition><GroupCallPage /></PageTransition></AuthedLayout></ProtectedRoute>} />
          <Route path="/profile" element={<ProtectedRoute><AuthedLayout><PageTransition><ProfilePage /></PageTransition></AuthedLayout></ProtectedRoute>} />
          <Route path="/share" element={<ProtectedRoute><AuthedLayout><ShareTargetRedirect /></AuthedLayout></ProtectedRoute>} />
          <Route path="*" element={<CatchAllRedirect />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}

function RouteFallback() {
  return (
    <div className="app-shell" style={{ height: '100vh' }}>
      <div className="center-empty">
        <div className="typing-dots"><span /><span /><span /></div>
      </div>
    </div>
  )
}

function CatchAllRedirect() {
  const loc = useLocation()
  const user = useAuthStore(s => s.user)
  const isAuthPage = loc.pathname === '/login' || loc.pathname === '/register' || loc.pathname.startsWith('/2fa')
  if (isAuthPage) return null
  return <Navigate to={user ? '/chats' : '/login'} replace />
}

function SavedRedirect() {
  const nav = useNavigate()
  useEffect(() => {
    chatsApi.saved().then(r => r.data?.id ? nav(`/chats/${r.data.id}`, { replace: true }) : nav('/chats', { replace: true }))
      .catch(() => nav('/chats', { replace: true }))
  }, [])
  return <div className="center-empty"><div className="typing-dots"><span /><span /><span /></div></div>
}

function ShareTargetRedirect() {
  const nav = useNavigate()
  useEffect(() => {
    ;(async () => {
      const shared = await getSharedContent()
      if (shared && (shared.text || shared.url || shared.files.length)) {
        const combined = [shared.text, shared.url].filter(Boolean).join('\n\n').trim()
        useChatStore.getState().setSharedContent({
          text: combined || '',
          files: shared.files.map(f => ({ name: f.name, type: f.type, size: f.size, base64: f.base64 })),
        })
        await clearSharedContent()
      }
      nav('/chats', { replace: true })
    })().catch(() => nav('/chats', { replace: true }))
  }, [])
  return <div className="center-empty"><div className="typing-dots"><span /><span /><span /></div></div>
}
