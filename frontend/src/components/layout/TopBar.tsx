import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { availableLangs, useI18n } from '../../i18n'
import { Icon } from '../common/Icon'
import { useAuthStore } from '../../store/useAuthStore'

export function TopBar() {
  const { t, setLang, lang } = useI18n()
  const navigate = useNavigate()
  const user = useAuthStore(s => s.user)
  const logout = useAuthStore(s => s.logout)
  const [menuOpen, setMenuOpen] = useState(false)
  const rootRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  const go = (path: string) => {
    setMenuOpen(false)
    navigate(path)
  }

  return (
    <header className="app-topbar" ref={rootRef}>
      <div className="topbar-status"><span className="status-orb" aria-hidden="true" /><span>{t('appName')}</span></div>
      <div className="topbar-spacer" />

      <div className="topbar-language" role="group" aria-label={t('settingsLanguage')}>
        {availableLangs.map(language => (
          <button
            key={language.code}
            type="button"
            className={`language-choice ${lang === language.code ? 'is-selected' : ''}`}
            onClick={() => setLang(language.code)}
            aria-label={language.label}
            aria-pressed={lang === language.code}
            title={language.label}
          >{language.code.toUpperCase()}</button>
        ))}
      </div>

      <button type="button" className="topbar-icon-button" onClick={() => go('/chats/saved')} aria-label={t('saved')} title={t('saved')}>
        <Icon name="bookmark" size={18} />
      </button>
      <button
        type="button"
        className={`topbar-icon-button ${menuOpen ? 'is-open' : ''}`}
        onClick={() => setMenuOpen(open => !open)}
        aria-label={t('settings')}
        aria-expanded={menuOpen}
        aria-controls="account-menu"
        title={t('settings')}
      >
        <Icon name={menuOpen ? 'close' : 'settings'} size={18} />
      </button>

      {menuOpen && (
        <div className="account-menu glass-surface" id="account-menu" role="menu">
          <div className="account-menu-heading">
            <span className="account-menu-avatar"><Icon name="user" size={18} /></span>
            <span><strong>{user?.nickname || user?.login || t('profile')}</strong><small>{user?.login ? `@${user.login}` : t('appName')}</small></span>
          </div>
          <div className="menu-divider" />
          <button type="button" role="menuitem" onClick={() => go('/profile')}><Icon name="user" size={17} />{t('profile')}</button>
          <button type="button" role="menuitem" onClick={() => go('/sessions')}><Icon name="monitor" size={17} />{t('settingsSessions')}</button>
          <button type="button" role="menuitem" onClick={() => go('/help')}><Icon name="info" size={17} />{t('settingsHelp')}</button>
          <button type="button" role="menuitem" onClick={() => go('/settings')}><Icon name="settings" size={17} />{t('settings')}</button>
          <div className="menu-divider" />
          <button
            type="button"
            role="menuitem"
            className="menu-logout"
            onClick={async () => {
              setMenuOpen(false)
              await logout()
              navigate('/login', { replace: true })
            }}
          ><Icon name="logout" size={17} />{t('settingsLogout')}</button>
        </div>
      )}
    </header>
  )
}
