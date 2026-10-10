import { create } from 'zustand'
import {
  THEME_COLOR,
  isThemeName,
  logoBase,
  preloadLogos,
  resolveTheme,
  type ResolvedTheme,
  type ThemeName,
} from '../lib/themes'

interface ThemeState {
  theme: ThemeName
  /** Итоговая тема ( system раскрыта в dark/light/… ) — по ней выбирается логотип и палитра */
  resolved: ResolvedTheme
  setTheme: (t: ThemeName) => void
}

const STORAGE_KEY = 'maxandra.theme'

/** `?theme=violet` — предпросмотр темы без сохранения (используется для проверок и ссылок) */
function urlTheme(): ThemeName | null {
  if (typeof window === 'undefined' || !window.location) return null
  try {
    const value = new URLSearchParams(window.location.search).get('theme')
    return isThemeName(value) ? value : null
  } catch {
    return null
  }
}

function prefersLight() {
  return typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-color-scheme: light)').matches
}

function apply(theme: ThemeName): ResolvedTheme {
  if (typeof document === 'undefined') return resolveTheme(theme, false)
  const resolved = resolveTheme(theme, prefersLight())
  document.documentElement.dataset.theme = resolved
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', THEME_COLOR[resolved])
  // остальные логотипы — в фоне, чтобы смена темы была мгновенной
  preloadLogos(logoBase(resolved))
  return resolved
}

const urlOverride = urlTheme()
const stored = typeof localStorage !== 'undefined'
  ? (localStorage.getItem(STORAGE_KEY) as ThemeName | null)
  : null
const initial: ThemeName = urlOverride || (isThemeName(stored) ? stored : 'dark')

export const useThemeStore = create<ThemeState>((set) => ({
  theme: initial,
  resolved: apply(initial),
  setTheme: (t) => {
    if (!isThemeName(t)) return
    if (typeof localStorage !== 'undefined') {
      try { localStorage.setItem(STORAGE_KEY, t) } catch { /* приватный режим */ }
    }
    set({ theme: t, resolved: apply(t) })
  },
}))

apply(initial)

// системная тема должна реагировать на смену оформления ОС
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  const mq = window.matchMedia('(prefers-color-scheme: light)')
  const onChange = () => {
    if (useThemeStore.getState().theme !== 'system') return
    useThemeStore.setState({ resolved: apply('system') })
  }
  if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange)
  else if (typeof (mq as any).addListener === 'function') (mq as any).addListener(onChange)
}
