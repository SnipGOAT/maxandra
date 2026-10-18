import { useEffect, useRef, useCallback } from 'react'
import { getSocketAsync, getSocket } from '../lib/socket'
import { useAuthStore, getChannelKeyStorageKey } from '../store/useAuthStore'
import { getPrivateKey, useChatStore } from '../store/useChatStore'
import { useCallStore } from '../store/useCallStore'
import { mediaPreviewParts } from '../lib/media'
import { addIncomingIce } from '../lib/callSession'
import { decryptMessage, deriveSharedKey, encryptMessage, importAesKeyBase64 } from '../lib/crypto'
import { usersApi } from '../lib/api'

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
        void appendMessage(e.message)
        const msg = e.message
        const parts = mediaPreviewParts(msg)
        const me = useAuthStore.getState().user?.id
        const isEncrypted = msg.ciphertext && msg.iv && msg.senderId !== me
        updateChat({
          id: e.chatId,
          lastMessageId: msg.id,
          lastMessageText: isEncrypted ? '🔒' : (String(msg.text || '').slice(0, 200) || undefined),
          lastMessageType: msg.type || 'text',
          lastMessageLabel: parts?.label ?? null,
          lastMessageDetail: parts?.detail ?? null,
          lastMessageIsService: msg.type && msg.type !== 'text' ? (String(msg.text || '').trim() ? false : true) : null,
          lastMessageAt: msg.createdAt,
          lastMessageSenderId: msg.senderId,
         } as any)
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
      ['channel:subscriber-joined', async (e: { chatId: string; userId: string; ownerId: string }) => {
        const me = useAuthStore.getState().user?.id
        if (!me || e.ownerId !== me) return
        try {
          const privateCryptoKey = await getPrivateKey()
          if (!privateCryptoKey) return
          const channelKey = localStorage.getItem(getChannelKeyStorageKey(e.chatId))
          if (!channelKey) return
          const subPub = await usersApi.getE2eKey(e.userId)
          const keyCrypto = await deriveSharedKey(privateCryptoKey, subPub.data.e2ePublicKey || '')
          const encrypted = await encryptMessage(channelKey, keyCrypto)
          getSocket()?.emit('channel:key-share', { toUserId: e.userId, chatId: e.chatId, ciphertext: encrypted.ciphertext, iv: encrypted.iv })
        } catch (err: any) {
          console.warn('[E2E] key share to subscriber failed:', err?.message)
        }
      }],
      ['channel:key-share', async (e: { fromUserId: string; chatId: string; ciphertext: string; iv: string }) => {
        try {
          const privateKey = await getPrivateKey()
          if (!privateKey) return
          const ownerPub = await usersApi.getE2eKey(e.fromUserId)
          const sharedKey = await deriveSharedKey(privateKey, ownerPub.data.e2ePublicKey || '')
          const channelKey = await decryptMessage(e.ciphertext, e.iv, sharedKey)
          localStorage.setItem(getChannelKeyStorageKey(e.chatId), channelKey)
        } catch (err: any) {
          console.warn('[E2E] key share decrypt failed:', err?.message)
        }
      }],
      ['group:key-share', async (e: { fromUserId: string; chatId: string; senderKeyCiphertext: string; iv: string }) => {
        try {
          const privateKey = await getPrivateKey()
          if (!privateKey) return
          const memberPub = await usersApi.getE2eKey(e.fromUserId)
          const pubKey = memberPub.data?.e2ePublicKey
          if (!pubKey) return
          const sharedKey = await deriveSharedKey(privateKey, pubKey)
          const senderKeyB64 = await decryptMessage(e.senderKeyCiphertext, e.iv, sharedKey)
          const aesKey = await importAesKeyBase64(senderKeyB64)
          useChatStore.setState(s => ({
            groupSenderKeys: {
              ...s.groupSenderKeys,
              [e.chatId]: {
                ...(s.groupSenderKeys[e.chatId] || {}),
                [e.fromUserId]: aesKey,
              },
            },
          }))
        } catch (err: any) {
          console.warn('[E2E] group sender key decrypt failed:', err?.message)
        }
      }],
   ]

    getSocketAsync().then(s => {
      if (disposed) return
      s.connect()
      const cleanupFns: Array<() => void> = []
      handlers.forEach(([ev, fn]) => {
        s.on(ev, fn)
        cleanupFns.push(() => s?.off?.(ev, fn))
      })
    })
    return () => {
      disposed = true
      pcRef.current?.close()
      void getSocketAsync().then(s => {
        handlers.forEach(([ev, fn]) => s?.off?.(ev, fn))
      }).catch(() => {})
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
