import { create } from 'zustand'

type Theme = 'dark' | 'light' | 'system'

interface ThemeState {
  theme: Theme
  setTheme: (t: Theme) => void
}

function apply(theme: Theme) {
  const resolved = theme === 'system'
    ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
    : theme
  document.documentElement.dataset.theme = resolved
}

export const useThemeStore = create<ThemeState>((set) => ({
  theme: (localStorage.getItem('maxandra.theme') as Theme) || 'dark',
  setTheme: (t) => {
    localStorage.setItem('maxandra.theme', t)
    apply(t)
    set({ theme: t })
  },
}))

apply((localStorage.getItem('maxandra.theme') as Theme) || 'dark')
