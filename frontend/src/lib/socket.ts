import { io, Socket } from 'socket.io-client'

let socket: Socket | null = null
const WS_URL = (import.meta as any).env?.VITE_WS_URL || '/ws'

export function getSocket(): Socket {
  if (!socket) {
    const token = localStorage.getItem('maxandra.access') || ''
    socket = io({ path: WS_URL, transports: ['websocket', 'polling'], auth: { token }, reconnectionDelay: 800 })
  }
  return socket
}

export function resetSocket() {
  socket?.disconnect()
  socket = null
}
