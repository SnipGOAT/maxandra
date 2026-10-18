import { useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { useAuthStore } from './store/useAuthStore'
import { useThemeStore } from './store/useThemeStore'
import { useSettingsStore } from './store/useSettingsStore'
import { ProtectedRoute } from './components/common/ProtectedRoute'
import { AppShell } from './components/layout/AppShell'
import SplashPage from './pages/SplashPage'
import LoginPage from './pages/LoginPage'
import ChatsPage from './pages/ChatsPage'

function ScrollReset() {
  const { pathname } = useLocation()
  useEffect(() => {
    document.querySelector('.scroll')?.scrollTo({ top: 0, behavior: 'auto' })
  }, [pathname])
  return null
}

export function App() {
  const user = useAuthStore(s => s.user)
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

  return (
    <BrowserRouter>
      <ScrollReset />
      <Routes>
        <Route path="/" element={<SplashPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<LoginPage />} />
        <Route path="/2fa/verify" element={<LoginPage />} />
        <Route path="/chats" element={
          <ProtectedRoute>
            <AppShell><ChatsPage /></AppShell>
          </ProtectedRoute>
        } />
        <Route path="/chats/:id" element={
          <ProtectedRoute>
            <AppShell><ChatsPage /></AppShell>
          </ProtectedRoute>
        } />
        <Route path="/contacts" element={
          <ProtectedRoute>
            <AppShell>
              <div className="page" style={{ padding: 24 }}>
                <h1 className="page-title">{/* t('contacts') */}</h1>
              </div>
            </AppShell>
          </ProtectedRoute>
        } />
        <Route path="/settings" element={
          <ProtectedRoute>
            <AppShell>
              <div className="page" style={{ padding: 24 }}>
                <h1 className="page-title">{/* t('settings') */}</h1>
              </div>
            </AppShell>
          </ProtectedRoute>
        } />
        <Route path="/profile" element={
          <ProtectedRoute>
            <AppShell>
              <div className="page" style={{ padding: 24 }}>
                <h1 className="page-title">{/* t('profile') */}</h1>
              </div>
            </AppShell>
          </ProtectedRoute>
        } />
        <Route path="*" element={<Navigate to={user ? '/chats' : '/login'} replace />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
