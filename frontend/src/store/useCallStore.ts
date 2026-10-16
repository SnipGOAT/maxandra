import { create } from 'zustand'

export type CallType = 'audio' | 'video'
export type CallState = 'idle' | 'outgoing' | 'incoming' | 'active' | 'ended' | 'failed'

interface CallStateStore {
  state: CallState
  type: CallType | null
  chatId: string | null
  peerId: string | null
  peerName: string | null
  localStream: MediaStream | null
  remoteStream: MediaStream | null
  isMuted: boolean
  isCameraOff: boolean
  error: string | null
  setState: (s: CallState) => void
  setType: (t: CallType | null) => void
  setPeer: (id: string | null, name: string | null) => void
  setStreams: (local: MediaStream | null, remote: MediaStream | null) => void
  setMuted: (m: boolean) => void
  setCameraOff: (o: boolean) => void
  setError: (e: string | null) => void
  reset: () => void
}

export const useCallStore = create<CallStateStore>((set) => ({
  state: 'idle',
  type: null,
  chatId: null,
  peerId: null,
  peerName: null,
  localStream: null,
  remoteStream: null,
  isMuted: false,
  isCameraOff: false,
  error: null,
  setState: (s) => set({ state: s }),
  setType: (t) => set({ type: t }),
  setPeer: (id, name) => set({ peerId: id, peerName: name }),
  setStreams: (local, remote) => set({ localStream: local, remoteStream: remote }),
  setMuted: (m) => set({ isMuted: m }),
  setCameraOff: (o) => set({ isCameraOff: o }),
  setError: (e) => set({ error: e }),
  reset: () => set({
    state: 'idle',
    type: null,
    chatId: null,
    peerId: null,
    peerName: null,
    localStream: null,
    remoteStream: null,
    isMuted: false,
    isCameraOff: false,
    error: null,
  }),
}))
