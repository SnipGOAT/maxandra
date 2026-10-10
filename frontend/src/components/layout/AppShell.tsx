import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuthStore } from '../../store/useAuthStore'
import { useI18n } from '../../i18n'
import { Icon } from '../common/Icon'
import { GlassAvatar } from '../common/Glass'
import { Logo } from '../common/Logo'

/** Внутри конкретного чата панель навигации скрывается (кроме списка, нового и избранного) */
function insideChat(pathname: string): boolean {
  if (!pathname.startsWith('/chats/')) return false
  const rest = pathname.slice('/chats/'.length).replace(/\/+$/, '')
  return rest.length > 0 && rest !== 'new' && rest !== 'saved'
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { t } = useI18n()
  const user = useAuthStore(s => s.user)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const inChat = insideChat(pathname)

  const navBtn = (to: string, icon: string, label: string, end?: boolean) => (
    <NavLink key={to} to={to} end={end} className={({ isActive }) => `nav-btn ${isActive ? 'active' : ''}`} aria-label={label}>
      <Icon name={icon} size={21} />
      <span>{label}</span>
    </NavLink>
  )

  return (
    <div className={`app-shell ${inChat ? 'hide-dock' : ''}`}>
      <div className="app-body">
        <main className="app-main">{children}</main>
      </div>
      <nav className="glass-panel nav-dock" aria-label={t('nav')}>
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
