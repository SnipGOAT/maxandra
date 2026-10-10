import { NavLink, useNavigate } from 'react-router-dom'
import { useAuthStore } from '../../store/useAuthStore'
import { useI18n } from '../../i18n'
import { Icon } from '../common/Icon'
import { GlassAvatar } from '../common/Glass'
import { Logo } from '../common/Logo'
import { getSocket, resetSocket } from '../../lib/socket'

export function AppShell({ children }: { children: React.ReactNode }) {
  const { t } = useI18n()
  const user = useAuthStore(s => s.user)
  const navigate = useNavigate()

  const navBtn = (to: string, icon: string, label: string, end?: boolean) => (
    <NavLink key={to} to={to} end={end} className={({ isActive }) => `nav-btn ${isActive ? 'active' : ''}`}>
      <Icon name={icon} size={22} />
      <span>{label}</span>
    </NavLink>
  )

  const rail = (
    <>
      <div className="col gap-6" style={{ alignItems: 'center', marginBottom: 6 }}>
        <div onClick={() => navigate('/chats')} style={{ cursor: 'pointer' }}><Logo size={38} /></div>
      </div>
      {navBtn('/chats', 'chat', t('chats'), true)}
      {navBtn('/contacts', 'users', t('contacts'), true)}
      {navBtn('/settings', 'settings', t('settings'), true)}
      <div className="spacer" />
      <NavLink to="/profile" end className={({ isActive }) => `nav-btn ${isActive ? 'active' : ''}`} aria-label={t('profile')}>
        <GlassAvatar src={user?.avatarUrl} name={user?.nickname || user?.login} size={38} />
      </NavLink>
      <button className="nav-btn" title={t('settingsLogout')} onClick={() => { resetSocket(); useAuthStore.getState().logout().then(() => navigate('/login')) }}>
        <Icon name="logout" size={20} /><span>{t('settingsLogout')}</span>
      </button>
    </>
  )

  return (
    <div className="app-shell">
      <div className="app-body">
        <nav className="glass-panel nav-rail">{rail}</nav>
        <main className="app-main">{children}</main>
      </div>
      <nav className="glass-panel nav-bottom">{rail}</nav>
    </div>
  )
}
