import { useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { AppShell } from './components/layout/AppShell'
import { ProtectedRoute } from './components/common/ProtectedRoute'
import { useWebSocket } from './hooks/useWebSocket'
import { getSocket } from './lib/socket'
import { chatsApi } from './lib/api'
import { useAuthStore } from './store/useAuthStore'
import LoginPage from './pages/LoginPage'
import RegisterPage from './pages/RegisterPage'
import TwoFactorPage from './pages/TwoFactorPage'
import { TwoFactorSetupPage } from './pages/TwoFactorPage'
import { TwoFactorRecoveryPage } from './pages/TwoFactorPage'
import { TwoFactorResetPage } from './pages/TwoFactorPage'
import ChatsPage from './pages/ChatsPage'
import NewChatPage from './pages/NewChatPage'
import ChatPage from './pages/ChatPage'
import ContactsPage from './pages/ContactsPage'
import SettingsPage from './pages/SettingsPage'
import ProfilePage from './pages/ProfilePage'

function AuthedLayout({ children }: { children: React.ReactNode }) {
  useWebSocket()
  useEffect(() => { getSocket().connect() }, [])
  return <AppShell>{children}</AppShell>
}

function ScrollReset() {
  const { pathname } = useLocation()
  useEffect(() => { document.querySelector('.scroll')?.scrollTo(0, 0) }, [pathname])
  return null
}

export function App() {
  const user = useAuthStore(s => s.user)
  return (
    <BrowserRouter>
      <ScrollReset />
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/2fa/verify" element={<TwoFactorPage />} />
        <Route path="/2fa/setup" element={<ProtectedRoute><TwoFactorSetupPage /></ProtectedRoute>} />
        <Route path="/2fa/recovery" element={<TwoFactorRecoveryPage />} />
        <Route path="/2fa/reset" element={<TwoFactorResetPage />} />
        <Route path="/" element={user ? <Navigate to="/chats" replace /> : <Navigate to="/login" replace />} />
        <Route path="/chats" element={<ProtectedRoute><AuthedLayout><ChatsPage /></AuthedLayout></ProtectedRoute>} />
        <Route path="/chats/saved" element={<ProtectedRoute><AuthedLayout><SavedRedirect /></AuthedLayout></ProtectedRoute>} />
        <Route path="/chats/new" element={<ProtectedRoute><AuthedLayout><NewChatPage /></AuthedLayout></ProtectedRoute>} />
        <Route path="/chats/dm/:login" element={<ProtectedRoute><AuthedLayout><ChatPage /></AuthedLayout></ProtectedRoute>} />
        <Route path="/chats/:id" element={<ProtectedRoute><AuthedLayout><ChatPage /></AuthedLayout></ProtectedRoute>} />
        <Route path="/contacts" element={<ProtectedRoute><AuthedLayout><ContactsPage /></AuthedLayout></ProtectedRoute>} />
        <Route path="/settings" element={<ProtectedRoute><AuthedLayout><SettingsPage /></AuthedLayout></ProtectedRoute>} />
        <Route path="/profile" element={<ProtectedRoute><AuthedLayout><ProfilePage /></AuthedLayout></ProtectedRoute>} />
        <Route path="*" element={<Navigate to={user ? '/chats' : '/login'} replace />} />
      </Routes>
    </BrowserRouter>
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
