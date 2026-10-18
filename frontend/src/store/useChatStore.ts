import { create } from 'zustand'
import { chatsApi, messagesApi, type Chat, type Message, type MessageType } from '../lib/api'
import { getSocketAsync, getSocket } from '../lib/socket'
import { useAuthStore } from './useAuthStore'
import { useSettingsStore } from './useSettingsStore'
import { usersApi } from '../lib/api'
import { decryptPrivateKey, deriveSharedKey, encryptMessage, decryptMessage, importPrivateKey, importAesKeyBase64, generateAesKeyBase64, type E2EKeyPair } from '../lib/crypto'
import { addPendingMessage, getPendingMessages, removePendingMessage, type PendingMessage } from '../lib/offlineStore'
import type { PeerLocation } from '../components/common/GlassMap'

export interface SharedFile {
  name: string
  type: string
  size: number
  base64: string
}

const E2E_KEY_STORAGE = 'e2e_private_key'
let privateKeyCache: CryptoKey | null = null

/** Расшифровывает E2EE-ключ из localStorage с помощью PIN-кода/пароля. */
export async function decryptE2EKey(pinOrPassword: string): Promise<CryptoKey | null> {
  const stored = localStorage.getItem(E2E_KEY_STORAGE)
  if (!stored) return null
  try {
    const parsed = JSON.parse(stored)
    if (parsed?.ciphertextB64 && parsed?.saltB64) {
      const key = await decryptPrivateKey(parsed.ciphertextB64, parsed.saltB64, pinOrPassword)
      privateKeyCache = key
      return key
    }
  } catch { void 0 }
  return null
}

/** Очищает кэш приватного ключа (при блокировке или выходе). */
export function clearPrivateKeyCache(): void {
  privateKeyCache = null
  privateKeyPromise = null
}

async function registerBackgroundSync() {
  try {
    if ('serviceWorker' in navigator && 'SyncManager' in window) {
      const reg = await navigator.serviceWorker.ready
      void (reg as any).sync.register('maxandra-sync-messages')
    }
  } catch (e: any) {
    console.warn('[offline] background sync registration failed:', e?.message)
  }
}

/** Replays pending offline messages via HTTP when the app regains connectivity. */
export async function processOfflineMessages() {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return
  const pending = await getPendingMessages()
  if (!pending.length) return
  for (const msg of pending) {
    try {
      const res = await fetch(`${(import.meta as any).env?.VITE_API_URL || '/api'}/chats/${msg.chatId}/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${useAuthStore.getState().accessToken || ''}`,
        },
        body: JSON.stringify({
          text: msg.text,
          ciphertext: msg.ciphertext || null,
          iv: msg.iv || null,
          attachments: msg.attachments || [],
          type: msg.type || 'text',
          media: msg.media || null,
          replyToMessageId: msg.replyToMessageId,
          scheduledAt: msg.scheduledAt,
          forwardToMessageId: msg.forwardToMessageId,
          expiresAt: msg.expiresAt,
        }),
      })
      if (res.ok) {
        await removePendingMessage(msg.tmpId)
        useChatStore.getState().replacePendingMessage(msg.tmpId, { status: 'delivered' })
      }
    } catch {
      break
    }
  }
}
let privateKeyPromise: Promise<CryptoKey | null> | null = null
export async function getPrivateKey(): Promise<CryptoKey | null> {
  if (privateKeyCache) return privateKeyCache
  if (privateKeyPromise) return privateKeyPromise
  const stored = localStorage.getItem(E2E_KEY_STORAGE)
  if (!stored) return null
  privateKeyPromise = (async () => {
    try {
      const parsed = JSON.parse(stored)
      let key: CryptoKey
      if (parsed?.ciphertextB64 && parsed?.saltB64) {
        key = await decryptPrivateKey(parsed.ciphertextB64, parsed.saltB64, useSettingsStore.getState().settings.lockPin || `device:${useAuthStore.getState().user?.id || ''}:${navigator?.userAgent || ''}`)
      } else {
        key = await importPrivateKey(stored)
      }
      privateKeyCache = key
      privateKeyPromise = null as any
      return key
    } catch {
      privateKeyPromise = null as any
      return null
    }
  })()
  return privateKeyPromise
}

const peerKeyCache = new Map<string, string | null>()
const locationWatchers = new Map<string, number>()
async function getPeerPublicKey(userId: string): Promise<string | null> {
  if (peerKeyCache.has(userId)) return peerKeyCache.get(userId) ?? null
  try {
    const { data } = await usersApi.getE2eKey(userId)
    peerKeyCache.set(userId, data.e2ePublicKey)
    return data.e2ePublicKey
  } catch {
    peerKeyCache.set(userId, null)
    return null
  }
}

async function getRecipientId(chatId: string, me: string, members: any[]): Promise<string | null> {
  if (!chatId || !members?.length) return null
  const others = members.filter(m => m.id !== me && m.id)
  if (others.length === 1) return others[0].id
  return null
}

interface ChatState {
  chats: Chat[]
  activeChatId: string | null
  messages: Message[]
  typingUsers: Record<string, string>
  onlineUsers: Set<string>
  members: Record<string, any[]>
  reactions: Record<string, Record<string, { count: number; mine: boolean }>>
  locationSharing: Record<string, boolean>
  peerLocations: Record<string, PeerLocation>
  reactionRipple: number
  speakerLevel: number
  loadingChats: boolean
  loaded: boolean
  groupSenderKeys: Record<string, Record<string, CryptoKey>>
  myGroupSenderKeys: Record<string, { key: CryptoKey; base64: string }>
  loadChats: () => Promise<void>
  setActive: (id: string | null) => void
  setActiveChat: (id: string) => void
  openPrivate: (login: string) => Promise<string>
  loadMessages: (chatId: string, before?: string, beforeSeq?: number) => Promise<Message[]>
   appendMessage: (m: Message) => void | Promise<void>
   appendMessageMany: (messages: Message[]) => void
  replaceMessage: (m: Message) => void
  replacePendingMessage: (tempId: string, patch: Partial<Message>) => void
  removeMessage: (id: string, mode: string) => void
  updateChat: (chat: Chat) => void
   resetUnread: (chatId: string) => void
   muteChat: (chatId: string, durationMs: number) => Promise<void>
   initGroupSenderKey: (chatId: string) => Promise<void>
   sendMessage: (chatId: string, text: string, opts?: {
    attachments?: string[]
    type?: string
    media?: any
    replyToMessageId?: string
    scheduledAt?: string
    forwardToMessageId?: string
    expiresAt?: string
  }) => Promise<void>,
   setTyping: (chatId: string, userId: string, nickname?: string) => void
   setOnline: (users: string[]) => void
   setMembers: (chatId: string, members: any[]) => void
    replyToMessageId: string | null
    setReplyToMessageId: (id: string | null) => void
    sharedContent: { text: string; files: SharedFile[] } | null
    setSharedContent: (content: { text: string; files: SharedFile[] } | null) => void
    shareLocation: (chatId: string) => Promise<void>
   stopLocationSharing: (chatId: string) => void
   setPeerLocation: (chatId: string, location: PeerLocation) => void
   removePeerLocation: (chatId: string) => void
   triggerReactionRipple: () => void
   setSpeakerLevel: (level: number) => void
}

async function decryptIncoming(m: Message, me: string, members: any[], chatType?: string): Promise<Message> {
  if (!m.ciphertext || !m.iv) return m
  if (m.text) return m
  try {
    if (chatType === 'group' && m.senderId !== me) {
      const senderKey = useChatStore.getState().groupSenderKeys[m.chatId]?.[m.senderId]
      if (!senderKey) return m
      const decrypted = await decryptMessage(m.ciphertext, m.iv, senderKey)
      return { ...m, text: decrypted }
    }
    const privKey = await getPrivateKey()
    if (!privKey) return m
    const senderKey = await getPeerPublicKey(m.senderId)
    if (!senderKey) return m
    const shared = await deriveSharedKey(privKey, senderKey)
    const decrypted = await decryptMessage(m.ciphertext, m.iv, shared)
    return { ...m, text: decrypted }
  } catch (e: any) {
    return { ...m, text: null }
  }
}

export const useChatStore = create<ChatState>((set, get) => ({
  chats: [],
  activeChatId: null,
  messages: [],
  typingUsers: {},
  onlineUsers: new Set(),
  members: {},
  reactions: {},
   locationSharing: {},
  peerLocations: {},
  reactionRipple: 0,
  speakerLevel: 0,
  loadingChats: false,
  loaded: false,
  groupSenderKeys: {},
  myGroupSenderKeys: {},
  replyToMessageId: null,
  setReplyToMessageId: (id) => set({ replyToMessageId: id }),
  sharedContent: null,
  setSharedContent: (content) => set({ sharedContent: content }),
  loadChats: async () => {
    set({ loadingChats: true })
    try {
      const { data } = await chatsApi.list()
      set({ chats: data, loadingChats: false, loaded: true })
    } catch { set({ loadingChats: false }) }
  },
  setActive: (id) => set({ activeChatId: id, messages: [], replyToMessageId: null }),
  setActiveChat: (id) => set({ activeChatId: id, messages: [], replyToMessageId: null }),
  openPrivate: async (login) => {
    const { data } = await chatsApi.private(login)
    set({ activeChatId: data.id, messages: [] })
    await get().loadChats()
    return data.id
  },
  loadMessages: async (chatId, before?, beforeSeq?) => {
    const backgroundKey = 'background_messages'
    let backgroundBuffer: Message[] = []
    try {
      const raw = localStorage.getItem(backgroundKey)
      if (raw) {
        backgroundBuffer = JSON.parse(raw)
        if (Array.isArray(backgroundBuffer)) {
          const relevant = backgroundBuffer.filter((m: any) => m?.chatId === chatId)
          if (relevant.length > 0) {
            const me = useAuthStore.getState().user?.id || ''
            const members = get().members[chatId] || []
            const chatType = get().chats.find(c => c.id === chatId)?.type
            const decrypted = await Promise.all(relevant.map((m: any) => decryptIncoming(m, me, members, chatType)))
            get().appendMessageMany(decrypted)
          }
          const remaining = backgroundBuffer.filter((m: any) => m?.chatId !== chatId)
          localStorage.setItem(backgroundKey, JSON.stringify(remaining))
        }
      }
    } catch { void 0 }
    const { data } = await messagesApi.history(chatId, 50, before, beforeSeq)
    const me = useAuthStore.getState().user?.id
    const members = get().members[chatId] || []
    const chatType = get().chats.find(c => c.id === chatId)?.type
    const decrypted = await Promise.all(data.map(m => decryptIncoming(m, me || '', members, chatType)))
    const sorted = [...decrypted].reverse()
    if (before) {
      // не дублируем сообщения, которые уже загружены (совпадение по границе курсора)
      const known = new Set(get().messages.map(m => m.id))
      const fresh = sorted.filter(m => !known.has(m.id))
      set(s => ({ messages: [...fresh, ...s.messages] }))
      return fresh
    }
    set({ messages: sorted })
    return sorted
  },
   appendMessage: async (m) => {
     const me = useAuthStore.getState().user?.id || ''
     const members = get().members[m.chatId] || []
     const chatType = get().chats.find(c => c.id === m.chatId)?.type
     const decrypted = await decryptIncoming(m, me, members, chatType)
    set(s => {
    if (s.messages.some(x => x.id === decrypted.id)) return s
    const pendingIdx = s.messages.findIndex(x => x.status === 'pending' && x.senderId === decrypted.senderId && x.chatId === decrypted.chatId)
    if (pendingIdx >= 0) {
      const messages = [...s.messages]
      messages[pendingIdx] = decrypted
      return { messages }
    }
    return { messages: [...s.messages, decrypted] }
    })
  },
  appendMessageMany: (incoming: Message[]) => {
    set(s => {
      const existing = new Set(s.messages.map(x => x.id))
      const fresh = incoming.filter(m => !existing.has(m.id))
      if (!fresh.length) return s
      return { messages: [...s.messages, ...fresh] }
    })
  },
  replaceMessage: (m) => set(s => ({ messages: s.messages.map(x => (x.id === m.id ? m : x)) })),
  replacePendingMessage: (tempId, patch) => set(s => ({ messages: s.messages.map(x => x.id === tempId && x.status === 'pending' ? { ...x, ...patch } : x) })),
  removeMessage: (id, _mode) => set(s => ({ messages: s.messages.filter(x => x.id !== id) })),
  updateChat: (chat) => set(s => {
    const exists = s.chats.some(c => c.id === chat.id)
    const chats = exists ? s.chats.map(c => (c.id === chat.id ? { ...c, ...chat } : c)) : [...s.chats, chat]
    return { chats: chats.sort((a, b) => new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime()) }
  }),
  resetUnread: (chatId) => set(s => ({ chats: s.chats.map(c => (c.id === chatId ? { ...c, unreadCount: 0 } : c)) })),
   muteChat: async (chatId, durationMs) => {
    try {
      const { data } = await chatsApi.mute(chatId, durationMs)
      const mutedUntil = data?.mutedUntil || null
      useChatStore.setState(s => ({
        chats: s.chats.map(c => (c.id === chatId ? { ...c, mutedUntil } : c)),
      }))
    } catch { void 0 }
   },
   initGroupSenderKey: async (chatId: string) => {
     const state = get()
     if (state.myGroupSenderKeys[chatId]?.key) return
     const me = useAuthStore.getState().user?.id
     if (!me) return
     const members = state.members[chatId] || []
     const otherIds = members.filter(m => m.id && m.id !== me).map(m => m.id)
     if (!otherIds.length) return
     const { key, base64 } = await generateAesKeyBase64()
     set(s => ({
       myGroupSenderKeys: { ...s.myGroupSenderKeys, [chatId]: { key, base64 } },
     }))
     const privKey = await getPrivateKey()
     if (!privKey) return
     const socket = await getSocketAsync()
     for (const toUserId of otherIds) {
       try {
         const pubRes = await usersApi.getE2eKey(toUserId)
         const pubKeyB64 = pubRes.data?.e2ePublicKey
         if (!pubKeyB64) continue
         const shared = await deriveSharedKey(privKey, pubKeyB64)
         const enc = await encryptMessage(base64, shared)
         socket.emit('group:key-share', {
           chatId,
           toUserId,
           senderKeyCiphertext: enc.ciphertext,
           iv: enc.iv,
         })
       } catch (e: any) {
         console.warn('[E2E] group sender key distribution failed for', toUserId, e?.message)
       }
     }
   },
   sendMessage: async (chatId, text, opts) => {
    const me = useAuthStore.getState().user?.id
    if (!me) return
    const now = new Date().toISOString()
    const tempId = `tmp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    const members = get().members[chatId] || []
    const chat = get().chats.find(c => c.id === chatId)
    const isPrivateChannel = Boolean(chat?.type === 'channel' && chat?.isPrivate)
    const recipientId = await getRecipientId(chatId, me, members)
    const peerKey = recipientId ? await getPeerPublicKey(recipientId) : null
    let ciphertext: string | undefined, iv: string | undefined
    if (chat?.type === 'group' && text) {
      await get().initGroupSenderKey(chatId)
      const myKey = get().myGroupSenderKeys[chatId]?.key
      if (myKey) {
        const enc = await encryptMessage(text, myKey)
        ciphertext = enc.ciphertext
        iv = enc.iv
      }
    }
    if ((isPrivateChannel || peerKey) && text) {
      const privKey = await getPrivateKey()
      if (privKey && (isPrivateChannel || peerKey)) {
        const shared = await deriveSharedKey(privKey, peerKey!)
        const enc = await encryptMessage(text, shared)
        ciphertext = enc.ciphertext
        iv = enc.iv
      }
    }
    const optimistic: Message = {
      id: tempId,
      chatId,
      senderId: me,
      text: ciphertext ? null : text,
      ciphertext,
      iv,
      status: 'pending',
      type: (opts?.type as MessageType) || 'text',
      createdAt: now,
    }
    get().appendMessage(optimistic)
    get().updateChat({
      id: chatId,
      lastMessageId: tempId,
       lastMessageText: String(text || '').slice(0, 200),
       ...(ciphertext ? { lastMessageText: '🔒' } : {}),
      lastMessageType: (opts?.type as MessageType) || 'text',
      lastMessageLabel: null,
      lastMessageDetail: null,
      lastMessageIsService: null,
      lastMessageAt: now,
      lastMessageSenderId: me,
    } as any)

     try {
      const socket = await getSocketAsync()
      const isOffline = !socket.connected || typeof navigator !== 'undefined' && !navigator.onLine
      if (isOffline) {
        const pending: PendingMessage = {
          chatId,
          senderId: me,
          text: ciphertext ? null : text,
          ciphertext,
          iv,
          attachments: opts?.attachments,
          type: opts?.type,
          media: opts?.media,
          replyToMessageId: opts?.replyToMessageId,
          scheduledAt: opts?.scheduledAt,
          forwardToMessageId: opts?.forwardToMessageId,
          expiresAt: opts?.expiresAt,
          tmpId: tempId,
          createdAt: now,
        }
        await addPendingMessage(pending)
        void registerBackgroundSync()
        return
      }
      socket.emit('message:send', {
        chatId,
        text: ciphertext ? null : text,
        ...(ciphertext ? { ciphertext, iv } : {}),
        ...(opts?.attachments ? { attachments: opts.attachments } : {}),
        ...(opts?.type ? { type: opts.type } : {}),
        ...(opts?.media ? { media: opts.media } : {}),
        ...(opts?.replyToMessageId ? { replyToMessageId: opts.replyToMessageId } : {}),
        ...(opts?.scheduledAt ? { scheduledAt: opts.scheduledAt } : {}),
        ...(opts?.forwardToMessageId ? { forwardToMessageId: opts.forwardToMessageId } : {}),
        ...(opts?.expiresAt ? { expiresAt: opts.expiresAt } : {}),
      }, (ack: any) => {
        if (ack?.ok) {
          const latency = ack.latencyMs || 0
          get().replacePendingMessage(tempId, { id: ack.messageId, status: latency < 500 ? 'delivered' : 'sent' })
        } else {
          get().replacePendingMessage(tempId, { status: 'error' })
          console.error('[sendMessage] ACK error:', ack?.error)
        }
      })
    } catch (e: any) {
      const socket = getSocket()
      if (socket?.connected === false || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        const pending: PendingMessage = {
          chatId,
          senderId: me,
          text: ciphertext ? null : text,
          ciphertext,
          iv,
          attachments: opts?.attachments,
          type: opts?.type,
          media: opts?.media,
          replyToMessageId: opts?.replyToMessageId,
          scheduledAt: opts?.scheduledAt,
          forwardToMessageId: opts?.forwardToMessageId,
          expiresAt: opts?.expiresAt,
          tmpId: tempId,
          createdAt: now,
        }
        await addPendingMessage(pending)
        void registerBackgroundSync()
        return
      }
      get().replacePendingMessage(tempId, { status: 'error' })
      console.error('[sendMessage] WebSocket emit failed:', e?.message)
    }
  },
  setTyping: (chatId, userId, nickname) => set(s => {
    const typingUsers = { ...s.typingUsers }
    if (nickname) typingUsers[chatId] = nickname
    else delete typingUsers[chatId]
    return { typingUsers }
  }),
  setOnline: (users) => set({ onlineUsers: new Set(users) }),
  setMembers: (chatId, members) => set(s => ({ members: { ...s.members, [chatId]: members } })),
  setReactions: (messageId: string, reactions: Record<string, { count: number; mine: boolean }>) => set(s => ({ reactions: { ...s.reactions, [messageId]: reactions } })),
  toggleReaction: (messageId: string, emoji: string, userId: string, mine: boolean) => set(s => {
    const byEmoji = { ...(s.reactions[messageId] || {}) }
    const cur = byEmoji[emoji]
    if (mine) {
      if (cur) byEmoji[emoji] = { count: Math.max(0, cur.count - 1), mine: false }
      else delete byEmoji[emoji]
    } else {
      byEmoji[emoji] = cur ? { count: cur.count + 1, mine: true } : { count: 1, mine: true }
    }
    if (Object.keys(byEmoji).length === 0) delete s.reactions[messageId]
    return { reactions: { ...s.reactions, [messageId]: byEmoji } }
  }),
  shareLocation: async (chatId: string) => {
    const me = useAuthStore.getState().user?.id
    if (!me) return
    const members = get().members[chatId] || []
    const recipientId = await getRecipientId(chatId, me, members)
    void getSocketAsync().then(s => {
      s.emit('chat:location-start', { chatId })
    })
    const watchId = navigator.geolocation.watchPosition(async (pos) => {
      const { latitude: lat, longitude: lng } = pos.coords
      const payload = JSON.stringify({ lat, lng })
      const peerKey = recipientId ? await getPeerPublicKey(recipientId) : null
      if (peerKey) {
        const privKey = await getPrivateKey()
        if (privKey) {
          const shared = await deriveSharedKey(privKey, peerKey)
          const enc = await encryptMessage(payload, shared)
          void getSocketAsync().then(s => {
            s.emit('chat:location-update', { chatId, ciphertext: enc.ciphertext, iv: enc.iv })
          })
        }
      }
    }, () => undefined, { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 })
    locationWatchers.set(chatId, watchId)
    set(s => ({
      locationSharing: { ...s.locationSharing, [chatId]: true },
    }))
  },
  stopLocationSharing: (chatId: string) => {
    const watchId = locationWatchers.get(chatId)
    if (watchId !== undefined) {
      navigator.geolocation.clearWatch(watchId)
      locationWatchers.delete(chatId)
    }
    void getSocketAsync().then(s => {
      s.emit('chat:location-stop', { chatId })
    })
    set(s => {
      const locationSharing = { ...s.locationSharing }
      delete locationSharing[chatId]
      return { locationSharing }
    })
  },
  setPeerLocation: (chatId: string, location: PeerLocation) => {
    set(s => ({
      peerLocations: { ...s.peerLocations, [chatId]: location },
    }))
  },
  removePeerLocation: (chatId: string) => {
    set(s => {
      const peerLocations = { ...s.peerLocations }
      delete peerLocations[chatId]
      return { peerLocations }
    })
  },
  triggerReactionRipple: () => {
    set({ reactionRipple: 1.0 })
  },
  setSpeakerLevel: (level: number) => {
    set({ speakerLevel: level })
  },
}))
