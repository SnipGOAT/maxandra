import { availableLangs, useI18n } from '../../i18n'
import { Icon } from './Icon'

/** Переключатель языка для страниц входа и регистрации */
export function LangSwitch() {
  const { lang, setLang } = useI18n()
  return (
    <div className="auth-lang" role="group" aria-label="Language">
      <Icon name="globe" size={13} className="lang-btn-icon" />
      {availableLangs.map(l => (
        <button
          key={l.code}
          type="button"
          className={`lang-btn ${lang === l.code ? 'active' : ''}`}
          onClick={() => setLang(l.code)}
          aria-pressed={lang === l.code}
        >
          {l.code.toUpperCase()}
        </button>
      ))}
    </div>
  )
}
