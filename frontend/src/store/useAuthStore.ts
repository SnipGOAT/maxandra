import { create } from 'zustand'
import { authApi, type AuthUser } from '../lib/api'

interface AuthState {
  user: AuthUser | null
  accessToken: string | null
  refreshToken: string | null
  tempToken: string | null
  loading: boolean
  init: () => void
  login: (login: string, password: string) => Promise<{ requiresTwoFactor?: boolean }>
  verify2fa: (code: string) => Promise<void>
  logout: () => Promise<void>
  setUser: (u: AuthUser) => void
}

function readUser(): AuthUser | null {
  try { const r = localStorage.getItem('maxandra.user'); return r ? JSON.parse(r) : null } catch { return null }
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: readUser(),
  accessToken: localStorage.getItem('maxandra.access'),
  refreshToken: localStorage.getItem('maxandra.refresh'),
  tempToken: null,
  loading: false,
  init: () => {
    set({ user: readUser(), accessToken: localStorage.getItem('maxandra.access'), refreshToken: localStorage.getItem('maxandra.refresh') })
  },
  login: async (login, password) => {
    const { data } = await authApi.login({ login, password })
    if (data.requiresTwoFactor) {
      set({ tempToken: data.tempToken })
      return { requiresTwoFactor: true }
    }
    localStorage.setItem('maxandra.access', data.accessToken)
    localStorage.setItem('maxandra.refresh', data.refreshToken)
    localStorage.setItem('maxandra.user', JSON.stringify(data.user))
    set({ user: data.user, accessToken: data.accessToken, refreshToken: data.refreshToken, tempToken: null })
    return {}
  },
  verify2fa: async (code) => {
    const tempToken = get().tempToken
    if (!tempToken) throw new Error('tempToken missing')
    const { data } = await authApi.validate2fa({ code, tempToken })
    localStorage.setItem('maxandra.access', data.accessToken)
    localStorage.setItem('maxandra.refresh', data.refreshToken)
    localStorage.setItem('maxandra.user', JSON.stringify(data.user))
    set({ user: data.user, accessToken: data.accessToken, refreshToken: data.refreshToken, tempToken: null })
  },
  logout: async () => {
    const rt = get().refreshToken
    try { if (rt) await authApi.logout(rt) } catch { void 0 }
    localStorage.removeItem('maxandra.access')
    localStorage.removeItem('maxandra.refresh')
    localStorage.removeItem('maxandra.user')
    set({ user: null, accessToken: null, refreshToken: null, tempToken: null })
  },
  setUser: (u) => {
    localStorage.setItem('maxandra.user', JSON.stringify(u))
    set({ user: u })
  },
}))

export function isAuthed() {
  return Boolean(localStorage.getItem('maxandra.access'))
}
