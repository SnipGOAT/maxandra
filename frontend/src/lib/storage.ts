import type { AuthUser } from './types'

/**
 * Хранилище сессии аккаунта.
 *
 * «Запомнить меня» включено  → токены живут постоянно (localStorage):
 *   вход сохраняется между перезапусками приложения и вкладки.
 * «Запомнить меня» выключено → токены живут только в текущей сессии
 *   устройства (sessionStorage): закрыл вкладку/приложение — сессия забыта.
 *
 * Оба хранилища доступны и в вебе, и в нативном WebView (Capacitor),
 * поэтому дополнительные плагины не нужны.
 */

export const SESSION_KEYS = {
  access: 'maxandra.access',
  refresh: 'maxandra.refresh',
  user: 'maxandra.user',
  remember: 'maxandra.remember',
} as const

export type Scope = 'session' | 'persist'

export interface Session {
  access: string
  refresh: string
  user: AuthUser | null
  /** вход запомнен на устройстве */
  remembered: boolean
}

function store(scope: Scope): Storage | null {
  try {
    if (typeof window === 'undefined') return null
    const s = scope === 'session' ? window.sessionStorage : window.localStorage
    // обращение к свойству бросает ошибку, если хранилище заблокировано
    if (!s || typeof s.getItem !== 'function') return null
    void s.length
    return s
  } catch {
    return null
  }
}

/**
 * Запись в выбранную область. Сессионное хранилище может быть недоступно
 * (приватный режим, запрет cookie/storage) — тогда запись не выполняется:
 * молчаливое падение в постоянное хранилище превратило бы «не запоминать»
 * в постоянный вход и пережило бы перезапуск приложения.
 */
function writable(scope: Scope): Storage | null {
  return store(scope)
}

function read(scope: Scope, key: string): string | null {
  const s = store(scope)
  if (!s) return null
  try { return s.getItem(key) } catch { return null }
}

/** Быстрый доступ к одному ключу без разбора профиля — для hot-path (HTTP-запросы, сокет) */
export function readToken(key: string): string | null {
  return read('session', key) ?? read('persist', key)
}

function write(scope: Scope, key: string, value: string) {
  const s = writable(scope)
  if (!s) return
  try { s.setItem(key, value) } catch { /* переполнено/приватный режим */ }
}

function drop(scope: Scope, key: string) {
  const s = writable(scope)
  if (!s) return
  try { s.removeItem(key) } catch { void 0 }
}

function readUser(scope: Scope): AuthUser | null {
  const raw = read(scope, SESSION_KEYS.user)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed as AuthUser : null
  } catch { return null }
}

/** Активная область хранения: сессионная перекрывает постоянную */
function activeScope(): Scope {
  return read('session', SESSION_KEYS.access) ? 'session' : 'persist'
}

export function readSession(): Session | null {
  const access = read('session', SESSION_KEYS.access) ?? read('persist', SESSION_KEYS.access)
  const refresh = read('session', SESSION_KEYS.refresh) ?? read('persist', SESSION_KEYS.refresh)
  if (!access || !refresh) return null
  const remembered = read('persist', SESSION_KEYS.remember) === '1'
  return { access, refresh, user: readUser(activeScope()), remembered }
}

/** Единственный источник правды о наличии сессии (нужны оба токена) */
export function hasSession(): boolean {
  return readSession() !== null
}

/** Сохраняет вход; `remember` решает, переживёт ли сессия перезапуск приложения */
export function saveSession(data: { accessToken: string; refreshToken: string; user: AuthUser }, remember: boolean) {
  clearSessionTokens()
  const scope: Scope = remember ? 'persist' : 'session'
  write(scope, SESSION_KEYS.access, data.accessToken)
  write(scope, SESSION_KEYS.refresh, data.refreshToken)
  write(scope, SESSION_KEYS.user, JSON.stringify(data.user))
  write('persist', SESSION_KEYS.remember, remember ? '1' : '0')
}

/** Частичное обновление (ротация токенов) — пишем в ту же область, где лежит сессия */
export function patchSession(patch: { accessToken?: string; refreshToken?: string; user?: AuthUser }) {
  const scope = activeScope()
  if (patch.accessToken !== undefined) write(scope, SESSION_KEYS.access, patch.accessToken)
  if (patch.refreshToken !== undefined) write(scope, SESSION_KEYS.refresh, patch.refreshToken)
  if (patch.user !== undefined) write(scope, SESSION_KEYS.user, JSON.stringify(patch.user))
}

export function clearSessionTokens() {
  drop('session', SESSION_KEYS.access)
  drop('session', SESSION_KEYS.refresh)
  drop('session', SESSION_KEYS.user)
  drop('persist', SESSION_KEYS.access)
  drop('persist', SESSION_KEYS.refresh)
  drop('persist', SESSION_KEYS.user)
}

/** Полный выход: токены забыты, следующая галочка «Запомнить меня» снова по умолчанию */
export function clearSession() {
  clearSessionTokens()
  drop('persist', SESSION_KEYS.remember)
}

/** Последний выбор пользователя — значение галочки по умолчанию */
export function rememberPreference(): boolean {
  return read('persist', SESSION_KEYS.remember) !== '0'
}
