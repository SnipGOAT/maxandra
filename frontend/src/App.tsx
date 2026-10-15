import { lazy, Suspense, useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { AppShell } from './components/layout/AppShell'
import { ProtectedRoute } from './components/common/ProtectedRoute'
import { useWebSocket } from './hooks/useWebSocket'
import { getSocketAsync } from './lib/socket'
import { chatsApi } from './lib/api'
import { useAuthStore } from './store/useAuthStore'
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

function AuthedLayout({ children }: { children: React.ReactNode }) {
  useWebSocket()
  useEffect(() => { void getSocketAsync() }, [])
  return <AppShell>{children}</AppShell>
}

function ScrollReset() {
  const { pathname } = useLocation()
  useEffect(() => { document.querySelector('.scroll')?.scrollTo({ top: 0, behavior: 'auto' }) }, [pathname])
  return null
}

export function App() {
  const user = useAuthStore(s => s.user)
  return (
    <BrowserRouter>
      <ScrollReset />
      <Suspense fallback={<RouteFallback />}>
        <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/2fa/verify" element={<TwoFactorPage />} />
        <Route path="/2fa/setup" element={<ProtectedRoute><TwoFactorSetupPage /></ProtectedRoute>} />
        <Route path="/2fa/recovery" element={<TwoFactorRecoveryPage />} />
        <Route path="/2fa/reset" element={<TwoFactorResetPage />} />
        <Route path="/" element={<SplashPage />} />
        <Route path="/chats" element={<ProtectedRoute><AuthedLayout><ChatsPage /></AuthedLayout></ProtectedRoute>} />
        <Route path="/chats/saved" element={<ProtectedRoute><AuthedLayout><SavedRedirect /></AuthedLayout></ProtectedRoute>} />
        <Route path="/chats/new" element={<ProtectedRoute><AuthedLayout><NewChatPage /></AuthedLayout></ProtectedRoute>} />
        <Route path="/chats/dm/:login" element={<ProtectedRoute><AuthedLayout><ChatPage /></AuthedLayout></ProtectedRoute>} />
        <Route path="/chats/:id" element={<ProtectedRoute><AuthedLayout><ChatPage /></AuthedLayout></ProtectedRoute>} />
        <Route path="/contacts" element={<ProtectedRoute><AuthedLayout><ContactsPage /></AuthedLayout></ProtectedRoute>} />
         <Route path="/settings" element={<ProtectedRoute><AuthedLayout><SettingsPage /></AuthedLayout></ProtectedRoute>} />
         <Route path="/sessions" element={<ProtectedRoute><AuthedLayout><SessionsPage /></AuthedLayout></ProtectedRoute>} />
         <Route path="/profile" element={<ProtectedRoute><AuthedLayout><ProfilePage /></AuthedLayout></ProtectedRoute>} />
        <Route path="*" element={<Navigate to={user ? '/chats' : '/login'} replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}

function RouteFallback() {
  return (
    <div className="app-shell">
      <div className="center-empty">
        <div className="typing-dots"><span /><span /><span /></div>
      </div>
    </div>
  )
}

function SavedRedirect() {
  const nav = useNavigate()
  useEffect(() => {
    chatsApi.saved().then(r => r.data?.id ? nav(`/chats/${r.data.id}`, { replace: true }) : nav('/chats', { replace: true }))
      .catch(() => nav('/chats', { replace: true }))
  }, [])
  return <div className="center-empty"><div className="typing-dots"><span /><span /><span /></div></div>
}
