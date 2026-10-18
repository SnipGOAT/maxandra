import { NavLink, useNavigate, useLocation } from 'react-router-dom'
import { useEffect } from 'react'
import { useAuthStore } from '../../store/useAuthStore'
import { useChatStore } from '../../store/useChatStore'
import { useI18n } from '../../i18n'
import { Icon } from '../common/Icon'
import { GlassAvatar } from '../common/Glass'
import { Aurora } from '../common/Aurora'

function insideChat(pathname: string): boolean {
  if (!pathname.startsWith('/chats/')) return false
  const rest = pathname.slice('/chats/'.length).replace(/\/+$/, '')
  return rest.length > 0 && rest !== 'new'
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { t } = useI18n()
  const user = useAuthStore(s => s.user)
  const { activeChatId } = useChatStore()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const inChat = insideChat(pathname) || Boolean(activeChatId)

  useEffect(() => {
    useAuthStore.getState().init()
  }, [])

  const navBtn = (to: string, icon: string, label: string, end?: boolean) => (
    <NavLink
      key={to}
      to={to}
      end={end}
      className={({ isActive }) => `nav-btn ${isActive ? 'active' : ''}`}
      aria-label={label}
    >
      <span className="icon"><Icon name={icon} size={22} /></span>
      <span className="label">{label}</span>
    </NavLink>
  )

  return (
    <div className={`app-shell${inChat ? ' chat-open' : ''}`}>
      <Aurora />

      <main className="app-main">
        {children}
      </main>

      <nav className="mac-glass-panel nav-dock" aria-label={t('nav')}>
        <button
          type="button"
          className="nav-logo glass-btn icon-btn"
          onClick={() => navigate('/chats')}
          aria-label={t('appName')}
        >
          <Icon name="chat" size={20} />
        </button>
        {navBtn('/chats', 'chat', t('chats'), true)}
        {navBtn('/contacts', 'users', t('contacts'), true)}
        {navBtn('/settings', 'settings', t('settings'), true)}
        <NavLink
          to="/profile"
          end
          className={({ isActive }) => `nav-btn nav-profile ${isActive ? 'active' : ''}`}
          aria-label={t('profile')}
        >
          <GlassAvatar src={user?.avatarUrl} name={user?.nickname || user?.login} size={30} online />
        </NavLink>
      </nav>
    </div>
  )
}
