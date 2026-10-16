import { useEffect, useRef, useCallback } from 'react'
import { getSocketAsync, getSocket } from '../lib/socket'
import { useAuthStore } from '../store/useAuthStore'
import { useChatStore } from '../store/useChatStore'
import { useCallStore } from '../store/useCallStore'
import { mediaPreviewParts } from '../lib/media'

const STUN_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
]

export function useWebSocket() {
  const { appendMessage, replaceMessage, removeMessage, updateChat, setTyping } = useChatStore.getState()
  const { state, setState, setType, setPeer, setStreams, setError, reset } = useCallStore()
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
      ['call:offer', async (e: { from: string; fromName: string; chatId: string; offer: RTCSessionDescriptionInit; callType: 'audio' | 'video' }) => {
        if (state !== 'idle') {
          const socket = getSocket()
          if (socket) socket.emit('call:busy', { to: e.from, chatId: e.chatId })
          return
        }
        setType(e.callType)
        setState('incoming')
        setPeer(e.from, e.fromName)

        try {
          const pc = new RTCPeerConnection({ iceServers: STUN_SERVERS })
          pcRef.current = pc

          pc.onicecandidate = (ev) => {
            if (ev.candidate) {
              const s = getSocket()
              if (s) s.emit('call:ice-candidate', { to: e.from, chatId: e.chatId, candidate: ev.candidate })
            }
          }
          pc.ontrack = (ev) => {
            setStreams(localStreamRef.current, ev.streams[0])
            setState('active')
          }
          pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
              setError('callFailed')
              setState('failed')
            }
          }

          await pc.setRemoteDescription(e.offer)

          try {
            const start = e.callType === 'video' ? startVideo : startAudio
            const stream = await start()
            if (stream) {
              stream.getTracks().forEach((t: MediaStreamTrack) => pc.addTrack(t, stream))
              localStreamRef.current = stream
            }
          } catch { /* пользователь отклонил доступ к медиа — отвечаем без локальных треков */ }

          const answer = await pc.createAnswer()
          await pc.setLocalDescription(answer)
          const socket = await getSocketAsync()
          socket.emit('call:answer', { to: e.from, chatId: e.chatId, answer })
        } catch (err: any) {
          setError('callFailed')
          setState('failed')
          pcRef.current?.close()
          pcRef.current = null
        }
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
        const pc = pcRef.current
        if (!pc) return
        try {
          await pc.addIceCandidate(e.candidate)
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
  }, [state, setState, setType, setPeer, setStreams, setError, reset])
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
