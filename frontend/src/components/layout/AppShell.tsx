import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuthStore } from '../../store/useAuthStore'
import { useSettingsStore } from '../../store/useSettingsStore'
import { useI18n } from '../../i18n'
import { Icon } from '../common/Icon'
import { GlassAvatar } from '../common/Glass'
import { Logo } from '../common/Logo'
import { TopBar } from './TopBar'
import { platformLabel } from '../../lib/platform'
import { detectSystem } from '../../lib/platform'
import { useEffect } from 'react'
import { Aurora } from '../common/Aurora'

/** Внутри конкретного чата панель навигации скрывается (кроме списка, нового и избранного) */
function insideChat(pathname: string): boolean {
  if (!pathname.startsWith('/chats/')) return false
  const rest = pathname.slice('/chats/'.length).replace(/\/+$/, '')
  return rest.length > 0 && rest !== 'new' && rest !== 'saved'
}

/**
 * AppShell: нижняя панель навигации + верхний burger-меню.
 * --glass-fluidity регулирует "жидкость" стекла: 1 на страницах, 0 — в чате.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const { t } = useI18n()
  const user = useAuthStore(s => s.user)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const inChat = insideChat(pathname)
  const system = detectSystem()
  const glassFluidity = useSettingsStore(s => s.settings.glassFluidity)

  // в чате уменьшаем "жидкость" стекла для плавности, но не выключаем совсем
  const fluidity = inChat ? Math.min(glassFluidity, 0.4) : glassFluidity

  useEffect(() => {
    document.documentElement.style.setProperty('--glass-fluidity', String(fluidity))
  }, [fluidity])

  const navBtn = (to: string, icon: string, label: string, end?: boolean) => (
    <NavLink key={to} to={to} end={end} className={({ isActive }) => `nav-btn ${isActive ? 'active' : ''}`} aria-label={label}>
      <Icon name={icon} size={24} />
      <span>{label}</span>
    </NavLink>
  )

  return (
    <div className={`app-shell liquid-shell ${inChat ? 'hide-dock' : ''}`} style={{ '--glass-fluidity': fluidity } as any}>
    <Aurora />
      {!inChat && <TopBar />}
      <div className="app-body liquid-layout" style={{ height: '100%', flex: 1, display: 'flex', flexDirection: 'column' }}>
        <main className="app-main liquid-main" style={{ flex: 1, height: '100%', display: 'flex', flexDirection: 'column' }}>{children}</main>
      </div>
      <nav className="mac-glass-panel nav-dock liquid-nav" style={{ '--glass-fluidity': fluidity } as any} aria-label={t('nav')}>
        <button type="button" className="nav-logo" onClick={() => navigate('/chats')} aria-label={t('appName')}>
          <Logo size={30} />
        </button>
        {navBtn('/chats', 'chat', t('chats'), true)}
        {navBtn('/contacts', 'users', t('contacts'), true)}
        {navBtn('/settings', 'settings', t('settings'), true)}
        <NavLink to="/profile" end className={({ isActive }) => `nav-btn nav-profile ${isActive ? 'active' : ''}`} aria-label={t('profile')}>
          <GlassAvatar src={user?.avatarUrl} name={user?.nickname || user?.login} size={30} />
        </NavLink>
      </nav>
    </div>
  )
}
