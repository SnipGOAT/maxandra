import { useEffect } from 'react'
import { getSocket, resetSocket } from '../lib/socket'
import { useChatStore } from '../store/useChatStore'

export function useWebSocket() {
  const { appendMessage, replaceMessage, removeMessage, updateChat, setTyping } = useChatStore.getState()
  useEffect(() => {
    const s = getSocket()
    const onNew = (e: { chatId: string; message: any }) => { if (!e?.message) return; appendMessage(e.message); updateChat({ id: e.chatId, lastMessageId: e.message.id, lastMessageText: e.message.text.slice(0, 200), lastMessageAt: e.message.createdAt, lastMessageSenderId: e.message.senderId } as any) }
    const onUpd = (e: { chatId: string; message: any }) => { if (!e?.message) return; replaceMessage(e.message) }
    const onDel = (e: { chatId: string; messageId: string; mode: string }) => { removeMessage(e.messageId, e.mode) }
    const onChat = (e: { chat: any }) => { if (e.chat) updateChat(e.chat) }
    const onTypingStart = (e: { chatId: string; userId: string }) => setTyping(e.chatId, e.userId, '…')
    const onTypingStop = (e: { chatId: string }) => setTyping(e.chatId, '', undefined)
    s.on('message:new', onNew)
    s.on('message:updated', onUpd)
    s.on('message:deleted', onDel)
    s.on('chat:updated', onChat)
    s.on('typing:start', onTypingStart)
    s.on('typing:stop', onTypingStop)
    return () => {
      s.off('message:new', onNew)
      s.off('message:updated', onUpd)
      s.off('message:deleted', onDel)
      s.off('chat:updated', onChat)
      s.off('typing:start', onTypingStart)
      s.off('typing:stop', onTypingStop)
    }
  }, [])
}

export function useSocketSendTyping(chatId: string | undefined) {
  return (typing: boolean) => {
    if (!chatId) return
    getSocket().emit(typing ? 'typing:start' : 'typing:stop', { chatId })
  }
}

export async function reconnectSocket() {
  resetSocket()
  return getSocket()
}
