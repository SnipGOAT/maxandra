let serverIceServers: RTCIceServer[] | null = null

export function setServerIceServers(servers: RTCIceServer[]) {
  serverIceServers = servers
}

export function getIceServers(): RTCIceServer[] {
  if (serverIceServers) return serverIceServers
  return [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun2.l.google.com:19302'] },
    {
      urls: ['turn:turn.maxandra.ru:3478', 'turn:turn.maxandra.ru:5349?transport=udp', 'turn:turn.maxandra.ru:443?transport=tcp'],
      username: 'maxandra_relay_user',
      credential: 'secure_turn_credential_secret_2026',
    },
  ]
}

export const DEFAULT_ICE_SERVERS: RTCIceServer[] = getIceServers()
