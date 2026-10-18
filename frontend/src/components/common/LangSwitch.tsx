import { availableLangs, useI18n } from '../../i18n'
import { Icon } from './Icon'

/** Explicit, keyboard-accessible locale buttons used on sign-in and sign-up pages. */
export function LangSwitch() {
  const { lang, setLang, t } = useI18n()
  return (
    <div className="auth-language" role="group" aria-label={t('settingsLanguage')}>
      <span className="auth-language-icon"><Icon name="globe" size={15} /></span>
      {availableLangs.map(language => (
        <button
          key={language.code}
          type="button"
          className={`language-choice ${lang === language.code ? 'is-selected' : ''}`}
          onClick={() => setLang(language.code)}
          aria-pressed={lang === language.code}
          aria-label={language.label}
          title={language.label}
        >{language.code.toUpperCase()}</button>
      ))}
    </div>
  )
}
