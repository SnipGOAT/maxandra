import { create } from 'zustand'
import { authApi, type AuthUser } from '../lib/api'
import { clearSession, patchSession, readSession, rememberPreference, saveSession } from '../lib/storage'

interface AuthState {
  user: AuthUser | null
  accessToken: string | null
  refreshToken: string | null
  tempToken: string | null
  loading: boolean
  /** выбор галочки «Запомнить меня» до прохождения 2FA */
  pendingRemember: boolean
  init: () => void
  login: (login: string, password: string, remember?: boolean) => Promise<{ requiresTwoFactor?: boolean }>
  verify2fa: (code: string, remember?: boolean) => Promise<void>
  logout: () => Promise<void>
  setUser: (u: AuthUser) => void
}

/** Токены и профиль читаем из той области, куда их положили при входе */
function snapshot() {
  const session = readSession()
  return {
    user: session?.user ?? null,
    accessToken: session?.access ?? null,
    refreshToken: session?.refresh ?? null,
  }
}

/** Сохраняет сессию с учётом галочки «Запомнить меня» и синхронизирует стор */
function applySession(data: { accessToken: string; refreshToken: string; user: AuthUser }, remember: boolean) {
  saveSession(data, remember)
  const next = snapshot()
  return { user: next.user, accessToken: next.accessToken, refreshToken: next.refreshToken, tempToken: null, pendingRemember: rememberPreference() }
}

// одно чтение хранилища на инициализацию стора вместо трёх
const initial = snapshot()

export const useAuthStore = create<AuthState>((set, get) => ({
  user: initial.user,
  accessToken: initial.accessToken,
  refreshToken: initial.refreshToken,
  tempToken: null,
  loading: false,
  pendingRemember: rememberPreference(),
  init: () => set(snapshot()),
  login: async (login, password, remember = rememberPreference()) => {
    const { data } = await authApi.login({ login, password })
    if (data.requiresTwoFactor) {
      // галочку запоминаем до ввода кода 2FA
      set({ tempToken: data.tempToken, pendingRemember: remember })
      return { requiresTwoFactor: true }
    }
    set(applySession(data, remember))
    return {}
  },
  verify2fa: async (code, remember) => {
    const tempToken = get().tempToken
    if (!tempToken) throw new Error('tempToken missing')
    const { data } = await authApi.validate2fa({ code, tempToken })
    set(applySession(data, remember ?? get().pendingRemember))
  },
  logout: async () => {
    const rt = get().refreshToken
    try { if (rt) await authApi.logout(rt) } catch { void 0 }
    clearSession()
    set({ user: null, accessToken: null, refreshToken: null, tempToken: null, pendingRemember: rememberPreference() })
  },
  setUser: (u) => {
    patchSession({ user: u })
    set({ user: u })
  },
}))

export function isAuthed() {
  return Boolean(readSession())
}
