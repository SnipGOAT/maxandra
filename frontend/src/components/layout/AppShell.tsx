import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuthStore } from '../../store/useAuthStore'
import { useI18n } from '../../i18n'
import { Icon } from '../common/Icon'
import { GlassAvatar } from '../common/Glass'
import { Logo } from '../common/Logo'
import { TopBar } from './TopBar'

const navigation = [
  { to: '/chats', icon: 'chat', key: 'chats' as const },
  { to: '/contacts', icon: 'users', key: 'contacts' as const },
  { to: '/calls', icon: 'phone', key: 'callHistory' as const },
  { to: '/settings', icon: 'settings', key: 'settings' as const },
  { to: '/profile', icon: 'user', key: 'profile' as const },
]

function isChatRoute(pathname: string) {
  if (!pathname.startsWith('/chats/')) return false
  const segment = pathname.slice('/chats/'.length).replace(/\/+$/, '')
  return Boolean(segment) && segment !== 'new' && segment !== 'saved'
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { t } = useI18n()
  const user = useAuthStore(s => s.user)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const chatOpen = isChatRoute(pathname)

  const links = (
    <>
      {navigation.map(item => (
        <NavLink
          key={item.to}
          to={item.to}
          className={({ isActive }) => `navigation-link ${isActive ? 'is-active' : ''}`}
          aria-label={t(item.key)}
          title={t(item.key)}
        >
          <Icon name={item.icon} size={21} />
          <span>{t(item.key)}</span>
        </NavLink>
      ))}
    </>
  )

  return (
    <div className={`app-shell ${chatOpen ? 'chat-route-open' : ''}`} data-chat-open={chatOpen ? 'true' : 'false'}>
      <div className="ambient ambient-one" aria-hidden="true" />
      <div className="ambient ambient-two" aria-hidden="true" />
      <div className="ambient ambient-three" aria-hidden="true" />
      <TopBar />

      <div className="app-frame">
        <aside className="app-sidebar" aria-label={t('nav')}>
          <button className="brand-lockup" type="button" onClick={() => navigate('/chats')} aria-label={t('appName')}>
            <span className="brand-mark"><Logo size={34} /></span>
            <span className="brand-copy"><strong>MAXandra</strong><small>{t('chats')}</small></span>
          </button>

          <div className="sidebar-caption">{t('nav')}</div>
          <nav className="primary-navigation">{links}</nav>
          <div className="sidebar-spacer" />

          <button className="saved-shortcut" type="button" onClick={() => navigate('/chats/saved')}>
            <span className="saved-icon"><Icon name="bookmark" size={18} /></span>
            <span>{t('saved')}</span>
            <Icon name="chevronRight" size={15} className="saved-chevron" />
          </button>

          <button className="sidebar-account" type="button" onClick={() => navigate('/profile')}>
            <GlassAvatar src={user?.avatarUrl} name={user?.nickname || user?.login} size={39} online />
            <span className="account-copy">
              <strong>{user?.nickname || user?.login || t('profile')}</strong>
              <small>{user?.login ? `@${user.login}` : t('appName')}</small>
            </span>
            <Icon name="chevronRight" size={16} />
          </button>
        </aside>

        <main className="app-main">{children}</main>
      </div>

      <nav className="mobile-dock" aria-label={t('nav')}>
        {navigation.map(item => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) => `mobile-dock-link ${isActive ? 'is-active' : ''}`}
            aria-label={t(item.key)}
            title={t(item.key)}
          >
            <Icon name={item.icon} size={21} />
            <span>{t(item.key)}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
