import { useState, useEffect } from 'react'
import { availableLangs, useI18n } from '../../i18n'

export function LangSwitch() {
  const { t, setLang, lang } = useI18n()

  return (
    <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
      {availableLangs.map(l => (
        <button
          key={l.code}
          className={`lang-btn ${lang === l.code ? 'active' : ''}`}
          onClick={() => setLang(l.code)}
          aria-pressed={lang === l.code}
          aria-label={`Switch to ${l.label}`}
        >
          {l.code.toUpperCase()}
        </button>
      ))}
    </div>
  )
}

export function LangSwitchSm() {
  const [open, setOpen] = useState(false)
  const { t, setLang, lang } = useI18n()

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node
      const btn = document.querySelector('.lang-switch-trigger')
      if (btn && !btn.contains(target) && !btn.parentElement?.contains(target)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  return (
    <div className="lang-switch-trigger">
      <button
        className="glass-btn icon-btn"
        onClick={() => setOpen(!open)}
        aria-label={t('settingsLanguage')}
      >
        {open ? '▲' : '▼'}
      </button>
      {open && (
        <div className="mac-glass-panel lang-menu">
          {availableLangs.map(l => (
            <button
              key={l.code}
              className={`lang-btn ${lang === l.code ? 'active' : ''}`}
              onClick={() => { setLang(l.code); setOpen(false) }}
            >
              {l.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
