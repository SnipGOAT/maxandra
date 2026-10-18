import type { AuthUser, AppSettings, AutoDownload, Chat, FileMedia, Folder, FolderType, Message, MessageMedia, MessageType, PrivacyLevel, VideoMedia, VoiceMedia } from './types'
import { clearSession, patchSession, readToken, SESSION_KEYS } from './storage'

const BASE = (import.meta as any).env?.VITE_API_URL || '/api'

/** дешёвые геттеры для hot-path: без разбора профиля, как было до рефактора хранилища */
export function getAccessToken() { return readToken(SESSION_KEYS.access) }
export function getRefreshToken() { return readToken(SESSION_KEYS.refresh) }
export function setTokens(access?: string, refresh?: string) {
  patchSession({ accessToken: access, refreshToken: refresh })
}
export function clearTokens() {
  clearSession()
}

/** Подписка на «сессия больше недействительна»: единая точка вместо дублирующей политики в страницах */
const sessionExpiredListeners = new Set<() => void>()

export function onSessionExpired(fn: () => void): () => void {
  sessionExpiredListeners.add(fn)
  return () => { sessionExpiredListeners.delete(fn) }
}

/** Единственная реализация обработки истёкшей сессии: чистим хранилище и уведомляем подписчиков */
function handleSessionExpired() {
  clearSession()
  for (const fn of sessionExpiredListeners) fn()
  if (sessionExpiredListeners.size) {
    // кто-то ведёт пользователя сам (SPA-навигация) — жёсткая перезагрузка не нужна
    return
  }
  window.location.href = '/login'
}

interface ReqConfig { __retried?: boolean }

async function raw<T>(method: string, path: string, body?: any, cfg: ReqConfig = {}): Promise<{ status: number; data: T }> {
  const token = getAccessToken()
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined && body !== null ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data: any = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (res.status === 401 && !cfg.__retried && !path.startsWith('/auth/')) {
    cfg.__retried = true
    const rt = getRefreshToken()
    if (rt) {
      try {
        const r = await fetch(`${BASE}/auth/refresh`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ refreshToken: rt }),
        })
        if (r.ok) {
          const j = await r.json()
          setTokens(j.accessToken, j.refreshToken)
          return raw(method, path, body, cfg)
        }
      } catch { void 0 }
    }
    handleSessionExpired()
  }
  if (!res.ok) {
    const message = (data && typeof data === 'object' && (data as any).message) || 'Request failed'
    throw Object.assign(new Error(String(message)), { response: { status: res.status, data } })
  }
  return { status: res.status, data }
}

const request = <T,>() => ({
  get: (path: string) => raw<T>('GET', path),
  post: (path: string, body?: any) => raw<T>('POST', path, body),
  patch: (path: string, body?: any) => raw<T>('PATCH', path, body),
  delete: (path: string) => raw<T>('DELETE', path),
})

export const api = { get: <T,>(p: string) => raw<T>('GET', p), post: <T,>(p: string, b?: any) => raw<T>('POST', p, b), patch: <T,>(p: string, b?: any) => raw<T>('PATCH', p, b), delete: <T,>(p: string) => raw<T>('DELETE', p) }

export type { AuthUser, Chat, FileMedia, Folder, FolderType, Message, MessageMedia, MessageType, VideoMedia, VoiceMedia }

export const authApi = {
  register: (dto: any) => raw<any>('POST', '/auth/register', dto),
  login: (dto: { login: string; password: string }) => raw<any>('POST', '/auth/login', dto),
  setup2fa: () => raw<any>('POST', '/auth/2fa/setup'),
  qr: (url: string) => raw<any>('GET', `/auth/2fa/qr?url=${encodeURIComponent(url)}`),
  enable2fa: (dto: { secret: string; code: string }) => raw<any>('POST', '/auth/2fa/enable', dto),
  validate2fa: (dto: { code: string; tempToken: string }) => raw<any>('POST', '/auth/2fa/validate', dto),
  disable2fa: (code: string) => raw<any>('POST', '/auth/2fa/disable', { code }),
  recovery: (email: string) => raw<any>('POST', '/auth/2fa/recovery', { email }),
  reset: (token: string) => raw<any>('POST', '/auth/2fa/reset', { token }),
  refresh: (refreshToken: string) => raw<any>('POST', '/auth/refresh', { refreshToken }),
  logout: (refreshToken: string) => raw<any>('POST', '/auth/logout', { refreshToken }),
  sessions: () => raw<any[]>('GET', '/auth/sessions'),
  revokeSession: (sessionId: string) => raw<any>('DELETE', `/auth/sessions/${sessionId}`),
}

export const sessionsApi = {
  list: () => raw<any[]>('GET', '/auth/sessions'),
  revoke: (sessionId: string) => raw<any>('DELETE', `/auth/sessions/${sessionId}`),
}

export const usersApi = {
  me: () => raw<AuthUser>('GET', '/users/me'),
  settings: () => raw<AppSettings>('GET', '/users/me/settings'),
  updateSettings: (dto: Partial<AppSettings>) => raw<AppSettings>('PATCH', '/users/me/settings', dto),
  updateMe: (dto: any) => raw<AuthUser>('PATCH', '/users/me', dto),
  changePassword: (dto: { currentPassword: string; newPassword: string }) => raw<any>('PATCH', '/users/me/password', dto),
  search: (q: string) => raw<AuthUser[]>('GET', `/users/search?q=${encodeURIComponent(q)}`),
  contacts: () => raw<any[]>('GET', '/users/contacts'),
  addContact: (contactId: string) => raw<any>('POST', '/users/contacts', { contactId }),
  removeContact: (id: string) => raw<any>('DELETE', `/users/contacts/${id}`),
  toggleDnd: (dnd: boolean) => raw<any>('PATCH', '/users/me/dnd', { dnd }),
  updateE2eKey: (e2ePublicKey: string | null) => raw<any>('PATCH', '/users/me/e2e-key', { e2ePublicKey }),
  getE2eKey: (id: string) => raw<{ e2ePublicKey: string | null }>('GET', `/users/${id}/e2e-key`),
}

export const chatsApi = {
  list: () => raw<Chat[]>('GET', '/chats'),
  saved: () => raw<{ id: string }>('GET', '/chats/saved'),
  detail: (id: string) => raw<any>('GET', `/chats/${id}`),
  archive: (id: string) => raw<any>('POST', `/chats/${id}/archive`),
  unarchive: (id: string) => raw<any>('DELETE', `/chats/${id}/archive`),
  mute: (id: string, durationMs: number) => raw<any>('POST', `/chats/${id}/mute`, { durationMs }),
  private: (login: string) => raw<{ id: string }>('POST', '/chats/private', { login }),
  secret: (memberId: string) => raw<{ id: string }>('POST', '/chats/secret', { memberId }),
   group: (memberIds: string[], title: string) => raw<{ id: string }>('POST', '/chats/group', { memberIds, title }),
   channel: (title: string, isPrivate: boolean) => raw<{ id: string }>('POST', '/chats/channel', { title, isPrivate }),
   channelInviteToken: (chatId: string) => raw<{ token: string }>('POST', '/chats/channel/invite-token', { chatId }),
   joinByInvite: (token: string) => raw<{ chatId: string; alreadyMember: boolean }>('POST', '/chats/channel/join-by-invite', { token }),
  addMember: (id: string, userId: string) => raw<any>('POST', `/chats/${id}/members`, { userId }),
  removeMember: (id: string, userId: string) => raw<any>('DELETE', `/chats/${id}/members/${userId}`),
  autoDelete: (id: string, seconds: number | null) => raw<any>('PATCH', `/chats/${id}/autodelete`, { seconds }),
  update: (id: string, dto: { title?: string; avatarUrl?: string; description?: string }) => raw<any>('PATCH', `/chats/${id}`, dto),
  export: (id: string, format: string) => raw<any>('GET', `/chats/${id}/export?format=${encodeURIComponent(format)}`),
}

export const messagesApi = {
  history: (chatId: string, limit = 50, before?: string, beforeSeq?: number | string) => raw<Message[]>('GET', `/chats/${chatId}/messages?limit=${limit}${before ? `&before=${before}` : ''}${beforeSeq !== undefined && beforeSeq !== null ? `&beforeSeq=${beforeSeq}` : ''}`),
  send: (chatId: string, text: string, attachments?: string[], type?: MessageType, media?: any, replyToMessageId?: string, scheduledAt?: string, forwardToMessageId?: string, expiresAt?: string) => raw<Message>('POST', `/chats/${chatId}/messages`, { text, attachments, type: type || 'text', media: media || null, replyToMessageId, forwardToMessageId, scheduledAt, expiresAt }),
  edit: (id: string, text: string) => raw<Message>('PATCH', `/messages/${id}`, { text }),
  status: (id: string, status: string) => raw<any>('PATCH', `/messages/${id}/status`, { status }),
  remove: (id: string, mode: 'me' | 'all') => raw<any>('DELETE', `/messages/${id}?mode=${mode}`),
  markRead: (chatId: string) => raw<any>('POST', `/chats/${chatId}/read`, {}),
  search: (chatId: string, q: string, limit = 50) => raw<Message[]>('GET', `/chats/${chatId}/messages/search?q=${encodeURIComponent(q)}&limit=${limit}`),
  reaction: (id: string, emoji: string) => raw<any>('POST', `/messages/${id}/reaction`, { emoji }),
  unReaction: (id: string) => raw<any>('DELETE', `/messages/${id}/reaction`),
  expireAt: (id: string, expiresAt: string) => raw<any>('POST', `/messages/${id}/expire-at`, { expiresAt }),
  scheduled: () => raw<Message[]>('GET', '/messages/scheduled'),
  cancelScheduled: (id: string) => raw<any>('DELETE', `/messages/scheduled/${id}`),
}

export const pinnedApi = {
  list: (chatId: string) => raw<any[]>('GET', `/chats/${chatId}/pinned`),
  pin: (chatId: string, messageId: string) => raw<any>('POST', `/chats/${chatId}/pinned/${messageId}`),
  unpin: (chatId: string, messageId: string) => raw<any>('DELETE', `/chats/${chatId}/pinned/${messageId}`),
}

export const callsApi = {
  list: () => raw<any[]>('GET', '/calls'),
  create: (dto: any) => raw<any>('POST', '/calls', dto),
  end: (id: string) => raw<any>('POST', `/calls/${id}/end`),
}

export const foldersApi = {
  list: () => raw<Folder[]>('GET', '/folders'),
  create: (dto: Partial<Folder>) => raw<Folder>('POST', '/folders', dto),
  update: (id: string, dto: Partial<Folder>) => raw<Folder>('PATCH', `/folders/${id}`, dto),
  remove: (id: string) => raw<{ message: string }>('DELETE', `/folders/${id}`),
}

export const pushApi = {
  vapidKey: () => raw<{ publicKey: string }>('GET', '/push/vapid-public-key'),
  subscribe: (body: any) => raw<any>('POST', '/push/subscribe', body),
  unsubscribe: () => raw<any>('DELETE', '/push/subscribe'),
  addToken: (token: string, platform: string) => raw<any>('POST', '/push/token', { token, platform }),
  removeToken: (token: string) => raw<any>('DELETE', '/push/token'),
}

export const mediaApi = {
  upload: (image: string) => raw<{ url: string; mime: string }>('POST', '/media/upload', { image }),
  uploadAudio: (audio: string) => raw<{ url: string; size: number; ext: string; mime: string }>('POST', '/media/audio', { audio }),
  uploadFile: (file: string, name?: string) => raw<{ url: string; size: number; name: string; mime: string }>('POST', '/media/file', { file, }),
}

export const emojiApi = {
  list: (category?: string) => raw<any[]>('GET', `/emoji${category ? `?category=${encodeURIComponent(category)}` : ''}`),
  get: (shortcode: string) => raw<any>('GET', `/emoji/${encodeURIComponent(shortcode)}`),
  lottie: (shortcode: string) => `/emoji/${encodeURIComponent(shortcode)}/lottie`,
  create: (dto: any) => raw<any>('POST', '/emoji', dto),
  remove: (shortcode: string) => raw<any>('DELETE', `/emoji/${encodeURIComponent(shortcode)}`),
}

export { request }
