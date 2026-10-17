import { useCallback, useEffect, useRef } from 'react'
import { getSocketAsync, getSocket } from '../lib/socket'
import { useAuthStore } from '../store/useAuthStore'
import { useCallStore, type CallType } from '../store/useCallStore'
import { useSocketStartMediaStream } from './useWebSocket'
import { acceptIncomingCall, cleanupIncomingCall } from '../lib/callSession'

const CONSTRAINTS_AUDIO = { audio: true, video: false }
const CONSTRAINTS_VIDEO = { audio: true, video: { width: 1280, height: 720 } }

interface UseCallProps {
  chatId: string
  peerId: string
  peerName: string
  onCallEnded?: () => void
}

export function useCall({ chatId, peerId, peerName, onCallEnded }: UseCallProps) {
  const { state, type, isMuted, isCameraOff, localStream, remoteStream, error, setState, setType, setPeer, setChatId, setStreams, setMuted, setCameraOff, setError, reset, incomingOffer, setIncomingOffer } = useCallStore()
  const user = useAuthStore.getState().user
  const startMedia = useSocketStartMediaStream(type === 'video' ? 'video' : 'audio')
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stateRef = useRef(state)
  const pcRef = useRef<RTCPeerConnection | null>(null)
  stateRef.current = state

  const clearNoAnswerTimer = useCallback(() => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
  }, [])

  useEffect(() => {
    if (state === 'active' || state === 'failed' || state === 'ended' || state === 'idle') clearNoAnswerTimer()
  }, [state, clearNoAnswerTimer])

  useEffect(() => {
    return () => {
      clearNoAnswerTimer()
      pcRef.current?.close()
      pcRef.current = null
    }
  }, [clearNoAnswerTimer])

  const startCall = useCallback(async (callType: CallType) => {
    if (!user) return
    clearNoAnswerTimer()
    setType(callType)
    setChatId(chatId)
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
      pcRef.current = pc

      stream.getTracks().forEach(t => pc.addTrack(t, stream))

      pc.onicecandidate = (e) => {
        if (e.candidate) socket.emit('call:ice-candidate', { to: peerId, chatId, candidate: e.candidate })
      }
      pc.ontrack = (e) => { clearNoAnswerTimer(); setStreams(stream, e.streams[0]); setState('active') }
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') { clearNoAnswerTimer(); setState('active') }
        else if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
          clearNoAnswerTimer()
          setError('callFailed'); setState('failed'); onCallEnded?.()
        }
      }

      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      socket.emit('call:offer', { to: peerId, chatId, offer, callType })

      timerRef.current = setTimeout(() => {
        if (stateRef.current === 'outgoing') { setError('callNoAnswer'); setState('failed'); pc.close(); onCallEnded?.() }
      }, 30000)
    } catch (err: any) {
      clearNoAnswerTimer()
      setError('callFailed'); setState('failed')
    }
  }, [user, peerId, peerName, chatId, startMedia, setType, setChatId, setState, setPeer, setStreams, setError, clearNoAnswerTimer, onCallEnded])

  const acceptCall = useCallback(async () => {
    if (!user || !incomingOffer) return
    clearNoAnswerTimer()
    await acceptIncomingCall()
  }, [user, incomingOffer, clearNoAnswerTimer])

  const endCall = useCallback(() => {
    clearNoAnswerTimer()
    const socket = getSocket()
    if (socket) socket.emit('call:end', { to: peerId, chatId })
    setState('ended')
    onCallEnded?.()
    reset()
  }, [peerId, chatId, setState, reset, clearNoAnswerTimer, onCallEnded])

  const rejectCall = useCallback(() => {
    clearNoAnswerTimer()
    const socket = getSocket()
    if (socket) socket.emit('call:reject', { to: peerId, chatId })
    cleanupIncomingCall()
    setIncomingOffer(null)
    setState('idle')
    reset()
  }, [peerId, chatId, setState, reset, clearNoAnswerTimer])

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
