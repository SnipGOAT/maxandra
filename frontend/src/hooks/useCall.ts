import { useCallback } from 'react'
import { getSocketAsync, getSocket } from '../lib/socket'
import { useAuthStore } from '../store/useAuthStore'
import { useCallStore, type CallType } from '../store/useCallStore'
import { useSocketStartMediaStream } from './useWebSocket'

const CONSTRAINTS_AUDIO = { audio: true, video: false }
const CONSTRAINTS_VIDEO = { audio: true, video: { width: 1280, height: 720 } }

interface UseCallProps {
  chatId: string
  peerId: string
  peerName: string
  onCallEnded?: () => void
}

export function useCall({ chatId, peerId, peerName, onCallEnded }: UseCallProps) {
  const { state, type, isMuted, isCameraOff, localStream, remoteStream, error, setState, setType, setPeer, setStreams, setMuted, setCameraOff, setError, reset } = useCallStore()
  const user = useAuthStore.getState().user
  const startMedia = useSocketStartMediaStream(type === 'video' ? 'video' : 'audio')

  const startCall = useCallback(async (callType: CallType) => {
    if (!user) return
    setType(callType)
    setState('outgoing')
    setPeer(peerId, peerName)

    try {
      const stream = await startMedia()
      if (!stream) { setError('callPermissionDenied'); setState('failed'); return }
      setStreams(stream, null)

      const socket = await getSocketAsync()
      const pc = new RTCPeerConnection({ iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' },
      ] })

      stream.getTracks().forEach(t => pc.addTrack(t, stream))

      pc.onicecandidate = (e) => {
        if (e.candidate) socket.emit('call:ice-candidate', { to: peerId, chatId, candidate: e.candidate })
      }
      pc.ontrack = (e) => { setStreams(stream, e.streams[0]); setState('active') }
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') setState('active')
        else if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
          setError('callFailed'); setState('failed'); onCallEnded?.()
        }
      }

      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      socket.emit('call:offer', { to: peerId, chatId, offer, callType })

      const timer = setTimeout(() => {
        if (state === 'outgoing') { setError('callNoAnswer'); setState('failed'); pc.close(); onCallEnded?.() }
      }, 30000)
      // таймер очищается при смене состояния через сокет-обработчики
    } catch (err: any) {
      setError('callFailed'); setState('failed')
    }
  }, [user, peerId, peerName, chatId, startMedia, setType, setState, setPeer, setStreams, setError, onCallEnded])

  const acceptCall = useCallback(async () => {
    if (!user) return
    try {
      const stream = await startMedia()
      if (!stream) { setError('callPermissionDenied'); setState('failed'); return }
      setStreams(stream, null)
      setState('active')
    } catch (err: any) {
      setError('callFailed'); setState('failed')
    }
  }, [user, startMedia, setStreams, setState, setError])

  const endCall = useCallback(() => {
    const socket = getSocket()
    if (socket) socket.emit('call:end', { to: peerId, chatId })
    setState('ended')
    onCallEnded?.()
    reset()
  }, [peerId, chatId, setState, reset, onCallEnded])

  const rejectCall = useCallback(() => {
    const socket = getSocket()
    if (socket) socket.emit('call:reject', { to: peerId, chatId })
    setState('idle')
    reset()
  }, [peerId, chatId, setState, reset])

  const toggleMute = useCallback(() => {
    const next = !isMuted
    setMuted(next)
    localStream?.getAudioTracks().forEach(t => { t.enabled = !next })
  }, [isMuted, setMuted, localStream])

  const toggleCamera = useCallback(() => {
    const next = !isCameraOff
    setCameraOff(next)
    localStream?.getVideoTracks().forEach(t => { t.enabled = !next })
  }, [isCameraOff, setCameraOff, localStream])

  return {
    state,
    type,
    isMuted,
    isCameraOff,
    localStream,
    remoteStream,
    error,
    startCall,
    acceptCall,
    rejectCall,
    endCall,
    toggleMute,
    toggleCamera,
  }
}
