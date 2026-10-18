import { readToken, SESSION_KEYS } from './storage'
import { useAuthStore } from '../store/useAuthStore'

let socket: any = null
const WS_PATH = (import.meta as any).env?.VITE_WS_URL || '/ws'

export async function getSocketAsync() {
  if (socket) return socket
  const { io } = await import('socket.io-client')
  socket = io({
    path: WS_PATH,
    transports: ['websocket', 'polling'],
    auth: (cb: (data: object) => void) => {
      const token = useAuthStore.getState().accessToken || readToken(SESSION_KEYS.access) || ''
      cb({ token })
    },
    reconnectionDelay: 800,
  })
  return socket
}

export function getSocket() { return socket }

export function resetSocket() {
  socket?.disconnect()
  socket = null
}
