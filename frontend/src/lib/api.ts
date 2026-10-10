import axios from 'axios'

const BASE = (import.meta as any).env?.VITE_API_URL || '/api'

export const api = axios.create({ baseURL: BASE, timeout: 20000 })

export function getAccessToken() { return localStorage.getItem('maxandra.access') }
export function getRefreshToken() { return localStorage.getItem('maxandra.refresh') }
export function setTokens(access?: string, refresh?: string) {
  if (access !== undefined) localStorage.setItem('maxandra.access', access)
  if (refresh !== undefined) localStorage.setItem('maxandra.refresh', refresh)
}
export function clearTokens() {
  localStorage.removeItem('maxandra.access')
  localStorage.removeItem('maxandra.refresh')
  localStorage.removeItem('maxandra.user')
}

api.interceptors.request.use(cfg => {
  const t = getAccessToken()
  if (t) cfg.headers.Authorization = `Bearer ${t}`
  return cfg
})

let refreshing: Promise<string | null> | null = null

async function refreshAccess(): Promise<string | null> {
  const rt = getRefreshToken()
  if (!rt) return null
  try {
    const { data } = await axios.post(`${BASE}/auth/refresh`, { refreshToken: rt })
    setTokens(data.accessToken, data.refreshToken)
    return data.accessToken
  } catch {
    clearTokens()
    return null
  }
}

api.interceptors.response.use(
  res => res,
  async err => {
    const cfg = err.config
    const status = err.response?.status
    if (status === 401 && cfg && !cfg.__retried && !cfg.url?.includes('/auth/')) {
      cfg.__retried = true
      refreshing = refreshing || refreshAccess()
      const token = await refreshing
      refreshing = null
      if (token) {
        cfg.headers.Authorization = `Bearer ${token}`
        return api(cfg)
      }
      window.location.href = '/login'
    }
    return Promise.reject(err)
  },
)

export interface AuthUser {
  id: string
  login: string
  email: string
  nickname?: string
  avatarUrl?: string
  birthDate?: string
  phone?: string
  status?: string
  isTwoFactorEnabled?: boolean
  createdAt?: string
}

export interface Chat {
  id: string
  type: 'private' | 'group' | 'saved'
  title?: string
  avatarUrl?: string
  createdBy?: string
  lastMessageId?: string
  lastMessageText?: string
  lastMessageAt?: string
  lastMessageSenderId?: string
  lastReadMessageId?: string
}

export interface Message {
  id: string
  chatId: string
  senderId: string
  text: string
  status: 'sent' | 'delivered' | 'read'
  attachments?: string[]
  createdAt: string
  updatedAt?: string
  deletedAt?: string
}

export const authApi = {
  register: (dto: any) => api.post('/auth/register', dto),
  login: (dto: { login: string; password: string }) => api.post('/auth/login', dto),
  setup2fa: () => api.post('/auth/2fa/setup'),
  qr: (url: string) => api.get(`/auth/2fa/qr?url=${encodeURIComponent(url)}`),
  enable2fa: (dto: { secret: string; code: string }) => api.post('/auth/2fa/enable', dto),
  validate2fa: (dto: { code: string; tempToken: string }) => api.post('/auth/2fa/validate', dto),
  disable2fa: (code: string) => api.post('/auth/2fa/disable', { code }),
  recovery: (email: string) => api.post('/auth/2fa/recovery', { email }),
  reset: (token: string) => api.post('/auth/2fa/reset', { token }),
  refresh: (refreshToken: string) => api.post('/auth/refresh', { refreshToken }),
  logout: (refreshToken: string) => api.post('/auth/logout', { refreshToken }),
}

export const usersApi = {
  me: () => api.get<AuthUser>('/users/me'),
  updateMe: (dto: any) => api.patch<AuthUser>('/users/me', dto),
  changePassword: (dto: { currentPassword: string; newPassword: string }) => api.patch('/users/me/password', dto),
  search: (q: string) => api.get<AuthUser[]>(`/users/search?q=${encodeURIComponent(q)}`),
  contacts: () => api.get<any[]>('/users/contacts'),
  addContact: (contactId: string) => api.post('/users/contacts', { contactId }),
  removeContact: (id: string) => api.delete(`/users/contacts/${id}`),
}

export const chatsApi = {
  list: () => api.get<Chat[]>('/chats'),
  saved: () => api.get<{ id: string }>('/chats/saved'),
  detail: (id: string) => api.get<any>(`/chats/${id}`),
  private: (login: string) => api.post<{ id: string }>('/chats/private', { login }),
  group: (memberIds: string[], title: string) => api.post<{ id: string }>('/chats/group', { memberIds, title }),
  addMember: (id: string, userId: string) => api.post(`/chats/${id}/members`, { userId }),
  removeMember: (id: string, userId: string) => api.delete(`/chats/${id}/members/${userId}`),
}

export const messagesApi = {
  history: (chatId: string, limit = 50, before?: string) => api.get<Message[]>(`/chats/${chatId}/messages?limit=${limit}${before ? `&before=${before}` : ''}`),
  send: (chatId: string, text: string, attachments?: string[]) => api.post<Message>(`/chats/${chatId}/messages`, { text, attachments }),
  edit: (id: string, text: string) => api.patch<Message>(`/messages/${id}`, { text }),
  status: (id: string, status: string) => api.patch(`/messages/${id}/status`, { status }),
  remove: (id: string, mode: 'me' | 'all') => api.delete(`/messages/${id}?mode=${mode}`),
  markRead: (chatId: string) => api.post(`/chats/${chatId}/read`, {}),
}

export const pushApi = {
  vapidKey: () => api.get<{ publicKey: string }>('/push/vapid-public-key'),
  subscribe: (body: any) => api.post('/push/subscribe', body),
  unsubscribe: () => api.delete('/push/subscribe'),
  addToken: (token: string, platform: string) => api.post('/push/token', { token, platform }),
  removeToken: (token: string) => api.delete('/push/token', { data: { token } }),
}

export const mediaApi = {
  upload: (image: string) => api.post<{ url: string }>('/media/upload', { image }),
}
