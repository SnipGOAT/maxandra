export type ThemeName = 'dark' | 'light' | 'violet' | 'mint' | 'amber' | 'system'
export type ResolvedTheme = Exclude<ThemeName, 'system'>
export type LogoTheme = 'cyan' | 'violet' | 'mint' | 'amber'

/** Все темы в порядке отображения в настройках */
export const THEMES: readonly ThemeName[] = ['dark', 'light', 'violet', 'mint', 'amber', 'system']

/** Какой логотип соответствует теме: dark/light используют основной cyan-логотип */
export const LOGO_BY_THEME: Record<ResolvedTheme, LogoTheme> = {
  dark: 'cyan',
  light: 'cyan',
  violet: 'violet',
  mint: 'mint',
  amber: 'amber',
}

/** Цвет адресной строки браузера / статус-бара под тему (совпадает с --bg-base) */
export const THEME_COLOR: Record<ResolvedTheme, string> = {
  dark: '#04141a',
  light: '#e6f4f5',
  violet: '#120a20',
  mint: '#05170f',
  amber: '#1a1006',
}

/** Цвет свечения логотипа (дублирует --logo-glow в variables.css для превью тем) */
export const LOGO_GLOW: Record<ResolvedTheme, string> = {
  dark: 'rgba(45, 212, 191, 0.5)',
  light: 'rgba(13, 148, 136, 0.38)',
  violet: 'rgba(192, 132, 252, 0.55)',
  mint: 'rgba(52, 211, 153, 0.55)',
  amber: 'rgba(251, 146, 60, 0.55)',
}

/** Имя файла логотипа (без размера и расширения) для темы */
export function logoBase(theme: ThemeName | ResolvedTheme): LogoTheme {
  return LOGO_BY_THEME[theme === 'system' ? 'dark' : theme]
}

export function logoWebpSources(theme: ResolvedTheme): string {
  const base = logoBase(theme)
  return `/logos/${base}-256.webp 1x, /logos/${base}-512.webp 2x`
}

export function logoPngSources(theme: ResolvedTheme): string {
  const base = logoBase(theme)
  return `/logos/${base}-256.png 1x, /logos/${base}-512.png 2x`
}

export function logoPngFallback(theme: ResolvedTheme): string {
  return `/logos/${logoBase(theme)}-512.png`
}

export function isThemeName(value: unknown): value is ThemeName {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value)
}

/** Определяет итоговую тему с учётом системной настройки */
export function resolveTheme(theme: ThemeName, prefersLight: boolean): ResolvedTheme {
  if (theme !== 'system') return theme
  return prefersLight ? 'light' : 'dark'
}

const PRELOAD_SIZES = [256, 512] as const

let preloaded = false

/**
 * Предзагрузка вариантов логотипа, чтобы смена темы была мгновенной.
 * Малые файлы грузим сразу, крупные — в простое браузера.
 */
export function preloadLogos(current?: LogoTheme) {
  if (preloaded || typeof Image === 'undefined') return
  preloaded = true
  const themes: LogoTheme[] = ['cyan', 'violet', 'mint', 'amber']
  const load = (px: (typeof PRELOAD_SIZES)[number]) => {
    for (const name of themes) {
      if (name === current) continue
      const img = new Image()
      img.decoding = 'async'
      img.src = `/logos/${name}-${px}.webp`
    }
  }
  load(256)
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => load(512), { timeout: 1500 })
  else setTimeout(() => load(512), 800)
}
