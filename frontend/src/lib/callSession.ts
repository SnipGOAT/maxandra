import { getSocketAsync, getSocket } from './socket'
import { useCallStore } from '../store/useCallStore'

const STUN_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }, { urls: 'stun:stun2.l.google.com:19302' }]
let incomingPc: RTCPeerConnection | null = null
let incomingStream: MediaStream | null = null

export async function acceptIncomingCall(): Promise<boolean> {
  const offer = useCallStore.getState().incomingOffer
  if (!offer) return false
  try {
    const stream = await navigator.mediaDevices.getUserMedia(offer.callType === 'video' ? { audio: true, video: { width: 1280, height: 720 } } : { audio: true, video: false })
    const pc = new RTCPeerConnection({ iceServers: STUN_SERVERS })
    incomingPc = pc; incomingStream = stream
    stream.getTracks().forEach(track => pc.addTrack(track, stream))
    pc.onicecandidate = ev => { if (ev.candidate) getSocket()?.emit('call:ice-candidate', { to: offer.from, chatId: offer.chatId, candidate: ev.candidate }) }
    pc.ontrack = ev => useCallStore.getState().setStreams(stream, ev.streams[0])
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'connected') useCallStore.getState().setState('active'); if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) useCallStore.getState().setError('callFailed') }
    await pc.setRemoteDescription(offer.offer)
    const answer = await pc.createAnswer()
    await pc.setLocalDescription(answer)
    ;(await getSocketAsync()).emit('call:answer', { to: offer.from, chatId: offer.chatId, answer })
    useCallStore.getState().setStreams(stream, null)
    useCallStore.getState().setIncomingOffer(null)
    useCallStore.getState().setState('active')
    return true
  } catch { cleanupIncomingCall(); useCallStore.getState().setError('callPermissionDenied'); useCallStore.getState().setState('failed'); return false }
}

export async function addIncomingIce(candidate: RTCIceCandidateInit) { try { if (incomingPc) await incomingPc.addIceCandidate(candidate) } catch { void 0 } }
export function cleanupIncomingCall() { incomingPc?.close(); incomingPc = null; incomingStream?.getTracks().forEach(t => t.stop()); incomingStream = null }
