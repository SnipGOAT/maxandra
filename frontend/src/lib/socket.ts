import { readToken, SESSION_KEYS } from './storage'

let socket: any = null
const WS_PATH = (import.meta as any).env?.VITE_WS_URL || '/ws'

export async function getSocketAsync() {
  if (socket) return socket
  const { io } = await import('socket.io-client')
  socket = io({
    path: WS_PATH,
    transports: ['websocket', 'polling'],
    // auth-функция вызывается перед каждой попыткой подключения, поэтому после
    // ротации access-токена переподключение уйдёт со свежим токеном, а не с устаревшим
    auth: (cb: (data: object) => void) => cb({ token: readToken(SESSION_KEYS.access) || '' }),
    reconnectionDelay: 800,
  })
  return socket
}

export function getSocket() { return socket }

export function resetSocket() {
  socket?.disconnect()
  socket = null
}
