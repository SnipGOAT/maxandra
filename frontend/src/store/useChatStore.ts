import { create } from 'zustand'
import { chatsApi, messagesApi, type Chat, type Message } from '../lib/api'

interface ChatState {
  chats: Chat[]
  activeChatId: string | null
  messages: Message[]
  typingUsers: Record<string, string>
  onlineUsers: Set<string>
  members: Record<string, any[]>
  reactions: Record<string, Record<string, { count: number; mine: boolean }>>
  loadingChats: boolean
  loaded: boolean
  loadChats: () => Promise<void>
  setActive: (id: string | null) => void
  openPrivate: (login: string) => Promise<string>
  loadMessages: (chatId: string, before?: string, beforeSeq?: number) => Promise<Message[]>
  appendMessage: (m: Message) => void
  replaceMessage: (m: Message) => void
  removeMessage: (id: string, mode: string) => void
  updateChat: (chat: Chat) => void
  resetUnread: (chatId: string) => void
  sendMessage: (chatId: string, text: string) => Promise<void>
  setTyping: (chatId: string, userId: string, nickname?: string) => void
  setOnline: (users: string[]) => void
  setMembers: (chatId: string, members: any[]) => void
}

export const useChatStore = create<ChatState>((set, get) => ({
  chats: [],
  activeChatId: null,
  messages: [],
  typingUsers: {},
  onlineUsers: new Set(),
  members: {},
  reactions: {},
  loadingChats: false,
  loaded: false,
  loadChats: async () => {
    set({ loadingChats: true })
    try {
      const { data } = await chatsApi.list()
      set({ chats: data, loadingChats: false, loaded: true })
    } catch { set({ loadingChats: false }) }
  },
  setActive: (id) => set({ activeChatId: id, messages: [] }),
  openPrivate: async (login) => {
    const { data } = await chatsApi.private(login)
    set({ activeChatId: data.id, messages: [] })
    await get().loadChats()
    return data.id
  },
  loadMessages: async (chatId, before?, beforeSeq?) => {
    const { data } = await messagesApi.history(chatId, 50, before, beforeSeq)
    const sorted = [...data].reverse()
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
  appendMessage: (m) => set(s => s.messages.some(x => x.id === m.id) ? s : { messages: [...s.messages, m] }),
  replaceMessage: (m) => set(s => ({ messages: s.messages.map(x => (x.id === m.id ? m : x)) })),
  removeMessage: (id, _mode) => set(s => ({ messages: s.messages.filter(x => x.id !== id) })),
  updateChat: (chat) => set(s => {
    const exists = s.chats.some(c => c.id === chat.id)
    const chats = exists ? s.chats.map(c => (c.id === chat.id ? { ...c, ...chat } : c)) : [...s.chats, chat]
    return { chats: chats.sort((a, b) => new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime()) }
  }),
  resetUnread: (chatId) => set(s => ({ chats: s.chats.map(c => (c.id === chatId ? { ...c, unreadCount: 0 } : c)) })),
  sendMessage: async (chatId, text) => {
    const { data } = await messagesApi.send(chatId, text)
    if (!get().messages.some(m => m.id === data.id)) get().appendMessage(data)
    await get().loadChats()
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
}))
