import { useEffect } from 'react'
import { getSocketAsync } from '../lib/socket'
import { useChatStore } from '../store/useChatStore'

export function useWebSocket() {
  const { appendMessage, replaceMessage, removeMessage, updateChat, setTyping } = useChatStore.getState()
  useEffect(() => {
    let disposed = false
    const handlers: [string, (...a: any[]) => void][] = [
      ['message:new', (e: { chatId: string; message: any }) => {
        if (!e?.message) return
        appendMessage(e.message)
        const isVideo = e.message.type === 'video'
        updateChat({
          id: e.chatId,
          lastMessageId: e.message.id,
          lastMessageText: isVideo ? '[videomessage]' : String(e.message.text || '').slice(0, 200),
          lastMessageType: isVideo ? 'video' : 'text',
          lastMessageAt: e.message.createdAt,
          lastMessageSenderId: e.message.senderId,
        } as any)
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
