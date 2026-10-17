import { create } from 'zustand'

export type CallType = 'audio' | 'video'
export type CallState = 'idle' | 'outgoing' | 'incoming' | 'active' | 'ended' | 'failed'
export interface IncomingOffer { from: string; fromName?: string; chatId: string; offer: RTCSessionDescriptionInit; callType: CallType }

interface CallStateStore {
  state: CallState
  type: CallType | null
  chatId: string | null
  peerId: string | null
  peerName: string | null
  localStream: MediaStream | null
  remoteStream: MediaStream | null
  incomingOffer: IncomingOffer | null
  isMuted: boolean
  isCameraOff: boolean
  error: string | null
  setState: (s: CallState) => void
  setType: (t: CallType | null) => void
  setPeer: (id: string | null, name: string | null) => void
  setChatId: (id: string | null) => void
  setStreams: (local: MediaStream | null, remote: MediaStream | null) => void
  setIncomingOffer: (offer: IncomingOffer | null) => void
  setMuted: (m: boolean) => void
  setCameraOff: (o: boolean) => void
  setError: (e: string | null) => void
  reset: () => void
}

export const useCallStore = create<CallStateStore>((set) => ({
  state: 'idle', type: null, chatId: null, peerId: null, peerName: null,
  localStream: null, remoteStream: null, incomingOffer: null,
  isMuted: false, isCameraOff: false, error: null,
  setState: (state) => set({ state }), setType: (type) => set({ type }),
  setPeer: (peerId, peerName) => set({ peerId, peerName }),
  setChatId: (chatId) => set({ chatId }),
  setStreams: (localStream, remoteStream) => set({ localStream, remoteStream }),
  setIncomingOffer: (incomingOffer) => set({ incomingOffer }),
  setMuted: (isMuted) => set({ isMuted }), setCameraOff: (isCameraOff) => set({ isCameraOff }),
  setError: (error) => set({ error }),
  reset: () => set({ state: 'idle', type: null, chatId: null, peerId: null, peerName: null, localStream: null, remoteStream: null, incomingOffer: null, isMuted: false, isCameraOff: false, error: null }),
}))
