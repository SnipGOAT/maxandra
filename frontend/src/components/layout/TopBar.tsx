import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useI18n, availableLangs } from '../../i18n'
import { Icon } from '../common/Icon'
import { platformLabel } from '../../lib/platform'
import { detectSystem } from '../../lib/platform'
import { useAuthStore } from '../../store/useAuthStore'

export function TopBar() {
  const { t, setLang, lang } = useI18n()
  const nav = useNavigate()
  const user = useAuthStore(s => s.user)
  const [menuOpen, setMenuOpen] = useState(false)
  const [showLang, setShowLang] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  const system = detectSystem()

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    if (menuOpen) { document.addEventListener('mousedown', onDocDown); document.addEventListener('keydown', onEsc) }
    return () => { document.removeEventListener('mousedown', onDocDown); document.removeEventListener('keydown', onEsc) }
  }, [menuOpen])

  return (
    <>
      <div className="top-bar" role="region" aria-label={t('nav')}>
        <button
          type="button"
          className="glass-btn icon-btn"
          aria-label={t('settings')}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <Icon name="settings" size={18} />
        </button>
        {user && (
          <button
            type="button"
            className="glass-btn icon-btn"
            aria-label={t('burgerSaved')}
            onClick={() => { setMenuOpen(false); nav('/chats/saved') }}
          >
            <Icon name="bookmark" size={18} />
          </button>
        )}
      </div>

      <nav ref={menuRef} className={`burger-menu ${menuOpen ? 'open' : ''}`} aria-label={t('settings')}>
        <div className="burger-item" onClick={() => { setMenuOpen(false); nav('/chats/saved') }}>
          <span className="icon"><Icon name="bookmark" size={16} /></span>
          {t('burgerSaved')}
        </div>

        <div className="burger-item" style={{ justifyContent: 'space-between' }}>
          <span className="row" style={{ gap: 6 }}>
            <span className="icon"><Icon name="globe" size={16} /></span>
            <span>{t('burgerLanguage')}</span>
          </span>
          <div className="row" style={{ gap: 4 }}>
            {availableLangs.map(l => (
              <button
                key={l.code}
                className={`lang-btn ${lang === l.code ? 'active' : ''}`}
                onClick={() => { setLang(l.code); setMenuOpen(false) }}
                aria-pressed={lang === l.code}
              >
                {l.code.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="burger-item" style={{ cursor: 'default' }}>
          <span className="icon"><Icon name="monitor" size={16} /></span>
          <div className="col" style={{ flex: 1, gap: 2, minWidth: 0 }}>
            <span>{t('systemDetected')}</span>
            <span className="system-badge">{platformLabel(system)}</span>
          </div>
        </div>

        <div className="divider" style={{ margin: '6px 0' }} />

        <div className="burger-item" onClick={() => { setMenuOpen(false); nav('/settings') }}>
          <span className="icon"><Icon name="chevronRight" size={16} /></span>
          {t('settings')}
        </div>
      </nav>
    </>
  )
}
