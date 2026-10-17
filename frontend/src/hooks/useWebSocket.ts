import { useEffect, useRef, useCallback } from 'react'
import { getSocketAsync, getSocket } from '../lib/socket'
import { useAuthStore } from '../store/useAuthStore'
import { useChatStore } from '../store/useChatStore'
import { useCallStore } from '../store/useCallStore'
import { mediaPreviewParts } from '../lib/media'
import { addIncomingIce } from '../lib/callSession'

const STUN_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
]

export function useWebSocket() {
  const { appendMessage, replaceMessage, removeMessage, updateChat, setTyping } = useChatStore.getState()
  const { state, setState, setType, setPeer, setChatId, setStreams, setIncomingOffer, setError, reset } = useCallStore()
  const pcRef = useRef<RTCPeerConnection | null>(null)
  const localStreamRef = useRef<MediaStream | null>(null)
  const startAudio = useSocketStartMediaStream('audio')
  const startVideo = useSocketStartMediaStream('video')

  useEffect(() => {
    let disposed = false
    const handlers: [string, (...a: any[]) => void][] = [
      ['message:new', (e: { chatId: string; message: any }) => {
        if (!e?.message) return
        appendMessage(e.message)
        const msg = e.message
        const parts = mediaPreviewParts(msg)
        updateChat({
          id: e.chatId,
          lastMessageId: msg.id,
          lastMessageText: String(msg.text || '').slice(0, 200),
          lastMessageType: msg.type || 'text',
          lastMessageLabel: parts?.label ?? null,
          lastMessageDetail: parts?.detail ?? null,
          lastMessageIsService: msg.type && msg.type !== 'text' ? (String(msg.text || '').trim() ? false : true) : null,
          lastMessageAt: msg.createdAt,
          lastMessageSenderId: msg.senderId,
        } as any)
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

      // Звонки: сигнализация через WebSocket
      ['call:offer', (e: { from: string; fromName: string; chatId: string; offer: RTCSessionDescriptionInit; callType: 'audio' | 'video' }) => {
        if (state !== 'idle') { getSocket()?.emit('call:busy', { to: e.from, chatId: e.chatId }); return }
        setType(e.callType); setPeer(e.from, e.fromName); setChatId(e.chatId); setIncomingOffer(e); setState('incoming')
      }],
      ['call:answer', async (e: { from: string; answer: RTCSessionDescriptionInit }) => {
        const pc = pcRef.current
        if (!pc) return
        try {
          await pc.setRemoteDescription(e.answer)
          setState('active')
        } catch (err: any) {
          setError('callFailed')
          setState('failed')
        }
      }],
      ['call:ice-candidate', async (e: { from: string; candidate: RTCIceCandidateInit }) => {
        try { await addIncomingIce(e.candidate); const pc = pcRef.current; if (pc) await pc.addIceCandidate(e.candidate)
        } catch { /* ignored */ }
      }],
      ['call:end', (e: { from: string }) => {
        setState('ended')
        pcRef.current?.close()
        pcRef.current = null
        localStreamRef.current?.getTracks().forEach(t => t.stop())
        localStreamRef.current = null
        setStreams(null, null)
        reset()
      }],
      ['call:reject', () => {
        setState('idle')
        pcRef.current?.close()
        pcRef.current = null
        localStreamRef.current?.getTracks().forEach(t => t.stop())
        localStreamRef.current = null
        setStreams(null, null)
        reset()
      }],
      ['call:busy', () => {
        setError('callBusy')
        setState('failed')
        pcRef.current?.close()
        pcRef.current = null
        reset()
      }],
    ]

    getSocketAsync().then(s => {
      if (disposed) return
      s.connect()
      handlers.forEach(([ev, fn]) => s.on(ev, fn))
    })
    return () => {
      disposed = true
      pcRef.current?.close()
    }
  }, [state, setState, setType, setPeer, setStreams, setIncomingOffer, setChatId, setError, reset])
}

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

/** Запрашивает доступ к микрофону/камере и возвращает MediaStream. */
export function useSocketStartMediaStream(callType: 'audio' | 'video') {
  return useCallback(async (): Promise<MediaStream | null> => {
    const constraints = callType === 'video'
      ? { audio: true, video: { width: 1280, height: 720 } }
      : { audio: true, video: false }
    try {
      return await navigator.mediaDevices.getUserMedia(constraints)
    } catch (err: any) {
      return null
    }
  }, [callType])
}
