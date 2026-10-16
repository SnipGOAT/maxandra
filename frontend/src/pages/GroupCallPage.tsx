import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/useAuthStore'
import { useChatStore } from '../store/useChatStore'
import { getSocketAsync, getSocket } from '../lib/socket'
import { Icon } from '../components/common/Icon'
import { useActiveSpeaker } from '../hooks/useActiveSpeaker'

const STUN_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
]

type PeerData = { stream: MediaStream | null; pc: RTCPeerConnection | null; name: string }

function SpeakingBadge() {
  const { t } = useI18n()
  return (
    <div style={{ position: 'absolute', bottom: 8, left: 8, background: 'rgba(0,0,0,0.55)', color: '#fff', fontSize: 10, padding: '2px 7px', borderRadius: 6, border: '1px solid var(--accent)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px' }}>{t('speaking')}</div>
  )
}

export default function GroupCallPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const user = useAuthStore(s => s.user)
  const { activeChatId, members } = useChatStore()
  const chatId = activeChatId || ''
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [peers, setPeers] = useState<Record<string, PeerData>>({})
  const [callId, setCallId] = useState<string | null>(null)
  const [isMuted, setIsMuted] = useState(false)
  const [isCameraOff, setIsCameraOff] = useState(false)
  const [ended, setEnded] = useState(false)
  const startedRef = useRef(false)

  const myId = user?.id || ''
  const myName = user?.nickname || user?.login || 'Вы'

  const streams: Record<string, MediaStream | null> = { own: localStream }
  for (const [id, p] of Object.entries(peers)) streams[id] = p.stream
  const { speaker } = useActiveSpeaker(streams)

  const getPC = useCallback((peerId: string, isOfferer: boolean): RTCPeerConnection | null => {
    const existing = peers[peerId]
    if (existing?.pc) return existing.pc
    const pc = new RTCPeerConnection({ iceServers: STUN_SERVERS })
    if (localStream) localStream.getTracks().forEach(t => pc.addTrack(t, localStream))
    pc.onicecandidate = (e) => {
      if (e.candidate) {
        const s = getSocket()
        if (s) s.emit('call:group-ice-candidate', { to: peerId, candidate: e.candidate, callId })
      }
    }
    pc.ontrack = (e) => {
      setPeers(prev => {
        const next = { ...prev }
        const cur = next[peerId]
        next[peerId] = { ...cur, stream: e.streams[0], pc }
        return next
      })
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
        pc.close()
        setPeers(prev => { const n = { ...prev }; delete n[peerId]; return n })
      }
    }
    if (isOfferer) {
      pc.createOffer().then(offer => pc.setLocalDescription(offer)).then(() => {
        const s = getSocket()
        if (s) s.emit('call:group-offer', { to: peerId, offer: pc.localDescription, callId })
      }).catch(() => void 0)
    }
    setPeers(prev => ({ ...prev, [peerId]: { stream: null, pc, name: peers[peerId]?.name || peerId } }))
    return pc
  }, [localStream, callId, peers])

  const startMedia = useCallback(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: !isCameraOff })
    setLocalStream(stream)
    Object.values(peers).forEach(p => { if (p.pc) stream.getTracks().forEach(t => p.pc!.addTrack(t, stream)) })
    return stream
  }, [isCameraOff, peers])

  const initCall = useCallback(async () => {
    if (startedRef.current) return
    startedRef.current = true
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    setCallId(id)
    await startMedia()
    const socket = await getSocketAsync()
    const chatMembers = members[chatId] || []
    const peerIds = chatMembers.map((m: any) => m.id).filter((id: string) => id !== myId)
    setPeers(Object.fromEntries(peerIds.map(id => [id, { stream: null, pc: null, name: (chatMembers.find((m: any) => m.id === id) as any)?.nickname || (chatMembers.find((m: any) => m.id === id) as any)?.login || id }])))
    socket.emit('call:group-join', { chatId, userName: myName, callId: id })
    // инициатор отправляет оффер каждому участнику (mesh)
    peerIds.forEach(peerId => {
      const pc = getPC(peerId, true)
      setPeers(prev => ({ ...prev, [peerId]: { ...prev[peerId], pc } }))
    })
  }, [chatId, myId, myName, members, startMedia, getPC])

  const endCall = useCallback(() => {
    setEnded(true)
    const socket = getSocket()
    if (socket && callId) socket.emit('call:group-end', { chatId, callId })
    Object.values(peers).forEach(p => p.pc?.close())
    setPeers({})
    localStream?.getTracks().forEach(t => t.stop())
    setLocalStream(null)
    setTimeout(() => nav('/chats'), 500)
  }, [chatId, callId, peers, localStream, nav])

  useEffect(() => {
    if (!chatId || !user) return
    let disposed = false
    const socket = getSocket()
    if (!socket) return
    const memberList = members[Object.keys(members)[0]] || []
    const nameById = Object.fromEntries(memberList.map((m: any) => [m.id, m.nickname || m.login || '']))

    const handlers: [string, (e: any) => void][] = [
      ['call:group-offer', async (e: { from: string; fromName: string; chatId: string; offer: any; callId: string }) => {
        if (e.chatId !== chatId || e.from === myId) return
        setCallId(e.callId)
        setPeers(prev => ({ ...prev, [e.from]: { ...prev[e.from], name: e.fromName || prev[e.from]?.name || 'Участник' } }))
        const stream = await startMedia()
        const pc = new RTCPeerConnection({ iceServers: STUN_SERVERS })
        stream.getTracks().forEach(t => pc.addTrack(t, stream))
        pc.onicecandidate = (ev) => { if (ev.candidate) { const s = getSocket(); if (s) s.emit('call:group-ice-candidate', { to: e.from, candidate: ev.candidate, callId: e.callId }) } }
        pc.ontrack = (ev) => { setPeers(prev => ({ ...prev, [e.from]: { ...prev[e.from], stream: ev.streams[0], pc } })) }
        pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') { pc.close(); setPeers(prev => { const n = { ...prev }; delete n[e.from]; return n }) } }
        try {
          await pc.setRemoteDescription(e.offer)
          const answer = await pc.createAnswer()
          await pc.setLocalDescription(answer)
          const s = getSocket()
          if (s) s.emit('call:group-answer', { to: e.from, answer: answer, callId: e.callId })
        } catch { void 0 }
        socket.emit('call:group-join', { chatId, userName: myName, callId: e.callId })
        setPeers(prev => ({ ...prev, [e.from]: { ...prev[e.from], pc } }))
      }],
      ['call:group-answer', (e: { from: string; answer: any; callId: string }) => {
        if (e.callId !== callId) return
        const pc = peers[e.from]?.pc
        if (pc && e.answer) { pc.setRemoteDescription(e.answer).catch(() => void 0) }
      }],
      ['call:group-ice-candidate', (e: { from: string; candidate: any; callId: string }) => {
        if (e.callId !== callId) return
        const pc = peers[e.from]?.pc
        if (pc) pc.addIceCandidate(e.candidate).catch(() => void 0)
      }],
      ['call:group-joined', (e: { userId: string; userName: string; chatId: string; callId: string }) => {
        if (e.chatId !== chatId || e.userId === myId) return
        setPeers(prev => ({ ...prev, [e.userId]: { ...prev[e.userId], name: e.userName || prev[e.userId]?.name || 'Участник', stream: prev[e.userId]?.stream ?? null, pc: prev[e.userId]?.pc ?? null } }))
        // если ещё нет PC к этому участнику — отправляем ему оффер (mesh)
        const existing = peers[e.userId]
        if (!existing?.pc) {
          const pc = new RTCPeerConnection({ iceServers: STUN_SERVERS })
          if (localStream) localStream.getTracks().forEach(t => pc.addTrack(t, localStream))
          pc.onicecandidate = (ev) => { if (ev.candidate) { const s = getSocket(); if (s) s.emit('call:group-ice-candidate', { to: e.userId, candidate: ev.candidate, callId }) } }
          pc.ontrack = (ev) => { setPeers(prev => ({ ...prev, [e.userId]: { ...prev[e.userId], stream: ev.streams[0], pc } })) }
          pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') { pc.close(); setPeers(prev => { const n = { ...prev }; delete n[e.userId]; return n }) } }
          pc.createOffer().then(offer => pc.setLocalDescription(offer)).then(() => {
            const s = getSocket()
            if (s) s.emit('call:group-offer', { to: e.userId, offer: pc.localDescription, callId })
          }).catch(() => void 0)
          setPeers(prev => ({ ...prev, [e.userId]: { ...prev[e.userId], pc, name: e.userName || prev[e.userId]?.name || 'Участник' } }))
        }
      }],
      ['call:group-left', (e: { userId: string; chatId: string; callId: string }) => {
        if (e.chatId !== chatId) return
        peers[e.userId]?.pc?.close()
        setPeers(prev => { const n = { ...prev }; delete n[e.userId]; return n })
      }],
      ['call:group-ended', () => {
        setEnded(true)
        Object.values(peers).forEach(p => p.pc?.close())
        setPeers({})
        localStream?.getTracks().forEach(t => t.stop())
        setLocalStream(null)
      }],
    ]
    handlers.forEach(([ev, fn]) => socket.on(ev, fn))
    return () => {
      disposed = true
      handlers.forEach(([ev, fn]) => socket.off(ev, fn))
    }
  }, [chatId, user, myId, myName, startMedia, peers, callId, localStream])

  useEffect(() => {
    if (!ended && !callId && chatId) initCall().catch(() => void 0)
  }, [chatId, ended, callId, initCall])

  if (ended) return null

  const peerList = Object.entries(peers)

  return (
    <div className="page">
      <div className="mac-glass-panel page-head" style={{ '--glass-fluidity': 1 } as any}>
        <button className="glass-btn icon-btn" onClick={endCall} aria-label={t('callEnd')}>
          <Icon name="close" size={18} style={{ color: '#ff5050' }} />
        </button>
        <h1 className="page-title">{t('callActive')}</h1>
        <span className="spacer" />
        <div className="row gap-6" style={{ display: 'inline-flex', alignItems: 'center' }}>
          <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)' }}>{peerList.length} {t('members')}</span>
        </div>
      </div>

      <div className="scroll" style={{ '--glass-fluidity': 0.5 } as any}>
        <div className="call-grid">
          <div className={`call-tile own${speaker === 'own' ? ' speaking' : ''}`}>
            <video autoPlay muted playsInline style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 16, border: speaker === 'own' ? '2px solid var(--accent)' : '1px solid rgba(255,255,255,0.14)' }} />
            <div className="call-tile-label">{myName} (вы)</div>
            {speaker === 'own' && <SpeakingBadge />}
            <div className="call-controls">
              <button className={`glass-btn icon-btn ${isMuted ? 'danger' : ''}`} onClick={() => {
                setIsMuted(!isMuted)
                localStream?.getAudioTracks().forEach(t => { t.enabled = !isMuted })
              }} aria-label={isMuted ? t('unmute') : t('mute')}>
                <Icon name={isMuted ? 'micOff' : 'mic'} size={18} />
              </button>
              <button className={`glass-btn icon-btn ${isCameraOff ? 'danger' : ''}`} onClick={async () => {
                setIsCameraOff(!isCameraOff)
                const stream = await navigator.mediaDevices.getUserMedia({ audio: !isMuted, video: !isCameraOff })
                setLocalStream(stream)
                Object.values(peers).forEach(p => {
                  if (!p.pc) return
                  const videoTrack = stream.getVideoTracks()[0]
                  p.pc.getSenders().forEach(s => { if (s.track && s.track.kind === 'video' && videoTrack) s.replaceTrack(videoTrack) })
                })
              }} aria-label={t('flipCamera')}>
                <Icon name="camera" size={18} />
              </button>
            </div>
          </div>
          {peerList.map(([peerId, p]) => (
            <div key={peerId} className={`call-tile${speaker === peerId ? ' speaking' : ''}`}>
              <video autoPlay playsInline style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 16, border: speaker === peerId ? '2px solid var(--accent)' : '1px solid rgba(255,255,255,0.14)' }} />
              <div className="call-tile-label">{p.name || peerId}</div>
              {speaker === peerId && <SpeakingBadge />}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
