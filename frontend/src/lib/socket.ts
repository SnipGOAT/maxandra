let socket: any = null
const WS_PATH = (import.meta as any).env?.VITE_WS_URL || '/ws'

export async function getSocketAsync() {
  if (socket) return socket
  const { io } = await import('socket.io-client')
  const token = localStorage.getItem('maxandra.access') || ''
  socket = io({ path: WS_PATH, transports: ['websocket', 'polling'], auth: { token }, reconnectionDelay: 800 })
  return socket
}

export function getSocket() { return socket }

export function resetSocket() {
  socket?.disconnect()
  socket = null
}
