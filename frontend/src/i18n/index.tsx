import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { dict, Lang, TKey } from './dict'

interface I18nValue {
  lang: Lang
  setLang: (l: Lang) => void
  t: (key: TKey) => string
}

const I18nContext = createContext<I18nValue>({ lang: 'ru', setLang: () => {}, t: (k) => String(k) })

export function translate(lang: Lang, key: TKey): string {
  return (dict[lang] as any)[key] ?? (dict.ru as any)[key] ?? String(key)
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => {
    try {
      const saved = localStorage.getItem('maxandra.lang')
      return saved === 'en' || saved === 'ru' ? saved : 'ru'
    } catch {
      return 'ru'
    }
  })
  const setLang = (l: Lang) => {
    if (l !== 'ru' && l !== 'en') return
    setLangState(l)
    try { localStorage.setItem('maxandra.lang', l) } catch { /* private browsing can disable storage */ }
  }
  const t = (key: TKey) => translate(lang, key)
  useEffect(() => { document.documentElement.lang = lang }, [lang])
  return <I18nContext.Provider value={{ lang, setLang, t }}>{children}</I18nContext.Provider>
}

export function useI18n() { return useContext(I18nContext) }

export const availableLangs: { code: Lang; label: string }[] = [
  { code: 'ru', label: 'Русский' },
  { code: 'en', label: 'English' },
]

export { dict, type Lang, type TKey }
