import { useEffect } from 'react'
import { getSocketAsync } from '../lib/socket'
import { useAuthStore } from '../store/useAuthStore'
import { useChatStore } from '../store/useChatStore'
import { mediaPreviewParts } from '../lib/media'

export function useWebSocket() {
  const { appendMessage, replaceMessage, removeMessage, updateChat, setTyping } = useChatStore.getState()
  useEffect(() => {
    let disposed = false
    const handlers: [string, (...a: any[]) => void][] = [
      ['message:new', (e: { chatId: string; message: any }) => {
        if (!e?.message) return
        appendMessage(e.message)
        const msg = e.message
        // В превью чата пишем только текст подписи: подпись вложения выводится
        // из lastMessageType в ChatsPage, иначе в стейт попал бы сырой ключ i18n.
        const parts = mediaPreviewParts(msg)
        updateChat({
          id: e.chatId,
          lastMessageId: msg.id,
          lastMessageText: String(msg.text || '').slice(0, 200),
          lastMessageType: msg.type || 'text',
          // метку/деталь прошлого сообщения гасим и тут же пересчитываем из
          // нового сообщения (зеркало updateLastMessage на бэкенде): иначе живое
          // превью теряло бы деталь, которую видно после перезагрузки
          lastMessageLabel: parts?.label ?? null,
          lastMessageDetail: parts?.detail ?? null,
          // флаг пересчитываем из сообщения (как updateLastMessage на бэкенде):
          // null вернул бы превью к угадыванию по тексту и потерял бы подписи
          lastMessageIsService: msg.type && msg.type !== 'text' ? (String(msg.text || '').trim() ? false : true) : null,
          lastMessageAt: msg.createdAt,
          lastMessageSenderId: msg.senderId,
        } as any)
        // список чатов не перезагружается, пока он открыт — непрочитанное растим локально
        const me = useAuthStore.getState().user?.id
        if (me && msg.senderId && msg.senderId !== me && e.chatId !== useChatStore.getState().activeChatId) {
          useChatStore.setState(s => ({ chats: s.chats.map(c => (c.id === e.chatId ? { ...c, unreadCount: (c.unreadCount || 0) + 1 } : c)) }))
        }
      }],
      ['message:updated', (e: { chatId: string; message: any }) => { if (!e?.message) return; replaceMessage(e.message) }],
      ['message:deleted', (e: { chatId: string; messageId: string; mode: string }) => removeMessage(e.messageId, e.mode)],
      ['chat:updated', (e: { chat: any }) => { if (e?.chat) updateChat(e.chat) }],
      ['typing:start', (e: { chatId: string; userId: string }) => setTyping(e.chatId, e.userId, '…')],
      ['typing:stop', (e: { chatId: string }) => setTyping(e.chatId, '', undefined)],
    ]
    getSocketAsync().then(s => {
      if (disposed) return
      s.connect()
      handlers.forEach(([ev, fn]) => s.on(ev, fn))
    })
    return () => {
      disposed = true
    }
  }, [])
}

/** Присоединяется к комнате чата (её же слушает индикатор набора текста). */
export function useSocketJoinChat(chatId: string | undefined) {
  useEffect(() => {
    if (!chatId) return
    void getSocketAsync().then(s => s.emit('chat:join', { chatId }))
  }, [chatId])
}

export function useSocketSendTyping(chatId: string | undefined) {
  return (typing: boolean) => {
    if (!chatId) return
    void getSocketAsync().then(s => s.emit(typing ? 'typing:start' : 'typing:stop', { chatId }))
  }
}
