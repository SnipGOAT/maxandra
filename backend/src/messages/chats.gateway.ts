import { HttpException, Logger, OnModuleInit } from '@nestjs/common'
import { ChatsService } from '../chats/chats.service'
import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets'
import { Server, Socket } from 'socket.io'
import { AuthService } from '../auth/auth.service'
import { JwtPayload } from '../auth/dto/auth.dto'
import { MessagesService } from './messages.service'
import { UsersService } from '../users/users.service'
import { CallsService } from '../calls/calls.service'
import { bus } from '../common/bus'

const log = new Logger('ChatsGateway')

const STUN_SERVERS = process.env.TURN_STUN_URLS
  ? process.env.TURN_STUN_URLS.split(',').map(s => s.trim()).filter(Boolean)
  : ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302']

const TURN_HOST = process.env.TURN_HOST || 'turn.maxandra.ru'
const TURN_REALM = process.env.TURN_REALM || 'maxandra'
const TURN_SECRET = process.env.TURN_SECRET || 'secure_turn_credential_secret_2026'
const TURN_USERNAME = process.env.TURN_USERNAME || 'maxandra_relay_user'

/**
 * Генерирует time-based TURN-креденшелы (RFC 5389 long-term auth mechanism).
 * Формула: username = "exp:user", credential = base64(HMAC-SHA1(secret, username)).
 * Падает обратно на статический секрет, если TURN_SECRET недоступен.
 */
function generateTurnCredential(): { username: string; credential: string } {
  if (!TURN_SECRET) return { username: TURN_USERNAME, credential: '' }
  const expiry = Math.floor(Date.now() / 1000) + 24 * 3600
  const turnUser = `${expiry}:${TURN_USERNAME}`
  const crypto = require('crypto')
  const hmac = crypto.createHmac('sha1', TURN_SECRET)
  hmac.update(turnUser)
  const credential = hmac.digest('base64')
  return { username: turnUser, credential }
}

function getIceServers() {
  const turnCreds = generateTurnCredential()
  return [
    { urls: STUN_SERVERS },
    {
      urls: [
        `turn:${TURN_HOST}:3478`,
        `turn:${TURN_HOST}:5349?transport=udp`,
        `turn:${TURN_HOST}:443?transport=tcp`,
        `turn:${TURN_HOST}:3478?transport=tcp`,
      ],
      username: turnCreds.username,
      credential: turnCreds.credential,
    },
  ]
}

const connections = new Map<string, number>()
const onlineUsers = new Set<string>()
const callRooms = new Map<string, Set<string>>()
const locationWatchers = new Map<string, Set<string>>()

const markOnline = (userId: string) => {
  const count = (connections.get(userId) || 0) + 1
  connections.set(userId, count)
  if (count === 1) onlineUsers.add(userId)
}
const markOffline = (userId: string): boolean => {
  const count = (connections.get(userId) || 0) - 1
  if (count > 0) connections.set(userId, count)
  else { connections.delete(userId); onlineUsers.delete(userId) }
  return count <= 0
}

@WebSocketGateway({ path: '/ws', transports: ['websocket', 'polling'] })
export class ChatsGateway implements OnGatewayConnection, OnGatewayDisconnect, OnModuleInit {
  @WebSocketServer() server: Server

  constructor(
    private chats: ChatsService,
    private messages: MessagesService,
    private users: UsersService,
    private auth: AuthService,
    private calls: CallsService,
  ) {}

  /** Извлекает JWT-токен из всех возможных источников:
   * 1) handshake.auth.token  (стандартный способ для socket.io-client)
   * 2) query-параметр ?token=
   * 3) заголовок Authorization: Bearer <token> */
  private extractToken(client: Socket): string | null {
    const authToken = client.handshake.auth?.token
    if (typeof authToken === 'string' && authToken) return authToken
    const queryToken = client.handshake.query?.token
    if (typeof queryToken === 'string' && queryToken) return queryToken
    const header = client.handshake.headers?.authorization
    if (typeof header === 'string' && header.startsWith('Bearer ')) return header.slice(7).trim()
    return null
  }

  async handleConnection(client: Socket) {
    const token = this.extractToken(client)
    if (!token) {
      log.warn(`Connection rejected: no token (id=${client.id})`)
      client.emit('error', { message: 'Unauthorized' })
      client.disconnect(true)
      return
    }
    try {
      const payload: JwtPayload = this.auth.verifyToken(token)
      if (!payload?.sub) throw new Error('no subject in token')
      client.data.userId = payload.sub
      client.join(`user:${payload.sub}`)
      markOnline(payload.sub)
      this.server.emit('presence', { userId: payload.sub, online: true })

      // Bulk delivery of offline-buffered messages on reconnect
      const undelivered = await this.messages.findUndelivered(payload.sub)
      if (undelivered.length > 0) {
        const flushedIds: string[] = []
        for (const msg of undelivered) {
          msg.status = 'delivered'
          this.server.to(`user:${payload.sub}`).emit('message:new', { chatId: msg.chatId, message: msg })
          const chat = await this.chats.chat(msg.chatId)
          if (chat) this.server.to(`user:${payload.sub}`).emit('chat:updated', { chat })
          flushedIds.push(msg.id)
        }
        await this.messages.markDelivered(flushedIds)
      }
    } catch (e) {
      log.warn(`Connection rejected: invalid token (id=${client.id}, reason=${e instanceof Error ? e.message : e})`)
      client.emit('error', { message: 'Unauthorized' })
      client.disconnect(true)
    }
  }

  /** Убирает клиента из комнаты звонка и оповещает оставшихся участников.
   *  Если пользователь был инициатором — шлёт call:ended (полный сброс).
   *  Если обычный участник — шлёт call:user-left (только его PC закрывается). */
  private async cleanupCallRoom(callId: string, clientId: string, userId: string | undefined) {
    const room = callRooms.get(callId)
    if (!room) return
    room.delete(clientId)
    if (room.size === 0) {
      callRooms.delete(callId)
      await this.calls.complete(callId)
      return
    }
    if (userId) {
      const isCaller = await this.calls.isInitiator(callId, userId)
      if (isCaller) this.server.to(`call:${callId}`).emit('call:ended', { callId, by: userId })
      else this.server.to(`call:${callId}`).emit('call:user-left', { callId, userId })
    } else {
      this.server.to(`call:${callId}`).emit('call:user-left', { callId, userId })
    }
  }

  handleDisconnect(client: Socket) {
    const userId = client.data?.userId
    if (userId && markOffline(userId)) {
      this.server.emit('presence', { userId, online: false })
    }
    for (const [callId, room] of callRooms) {
      if (room.has(client.id)) void this.cleanupCallRoom(callId, client.id, userId)
    }
    // Notify chat rooms that this user has stopped sharing location
    const chats = locationWatchers.get(userId || '')
    if (chats) {
      for (const chatId of chats) {
        this.server.to(`chat:${chatId}`).emit('chat:location-stop', { userId, chatId })
      }
      locationWatchers.delete(userId || '')
    }
  }

  onModuleInit() {
    const rooms = async (chatId: string) => (await this.chats.memberIds(chatId)).map(id => `user:${id}`)
    const safe = (fn: () => Promise<void>) => fn().catch(() => undefined)

    bus.on('message:new', (e: { chatId: string; message: any }) => safe(async () => {
      const list = await rooms(e.chatId)
      this.server.to(list).emit('message:new', { chatId: e.chatId, message: e.message })
      const chat = await this.chats.chat(e.chatId)
      this.server.to(list).emit('chat:updated', { chat })
    }))

    bus.on('message:updated', (e: { chatId: string; message?: any }) => safe(async () => {
      this.server.to(await rooms(e.chatId)).emit('message:updated', { chatId: e.chatId, message: e.message })
    }))

    bus.on('message:deleted', (e: { chatId: string; messageId: string; deletedBy: string; mode: string }) => safe(async () => {
      if (e.mode === 'all') {
        this.server.to(await rooms(e.chatId)).emit('message:deleted', { chatId: e.chatId, messageId: e.messageId, mode: e.mode })
        const chat = await this.chats.chat(e.chatId)
        this.server.to(await rooms(e.chatId)).emit('chat:updated', { chat })
      } else {
        this.server.to(`user:${e.deletedBy}`).emit('message:deleted', { chatId: e.chatId, messageId: e.messageId, mode: e.mode })
      }
    }))

    // прочтение чата одним участником должно сразу отражаться у остальных
    bus.on('message:read', (e: { chatId: string; userId: string; messageIds?: string[] }) => safe(async () => {
      const ids = Array.isArray(e.messageIds) ? e.messageIds : []
      if (!ids.length) return
      const list = await rooms(e.chatId)
      const messages = await this.messages.findByIds(ids)
      for (const message of messages) this.server.to(list).emit('message:updated', { chatId: e.chatId, message })
      // секретные сообщения удаляются после прочтения
      const chat = await this.chats.chat(e.chatId)
      if (chat?.type === 'secret') {
        await this.messages.deleteSecretChatMessages(e.chatId)
        this.server.to(list).emit('message:deleted', { chatId: e.chatId, mode: 'all' })
        const updated = await this.chats.chat(e.chatId)
        this.server.to(list).emit('chat:updated', { chat: updated })
      }
    }))

    bus.on('message:reaction', (e: { chatId: string; messageId: string; userId: string; emoji: string | null }) => safe(async () => {
      const list = await rooms(e.chatId)
      this.server.to(list).emit('message:reaction', e)
    }))

     bus.on('chat:updated', (e: { chat: any }) => safe(async () => {
      if (!e?.chat) return
      const list = await rooms(e.chat.id)
      this.server.to(list).emit('chat:updated', { chat: e.chat })
    }))

    bus.on('channel:subscriber-joined', (e: { chatId: string; userId: string; ownerId: string }) => safe(async () => {
      this.server.to(`user:${e.ownerId}`).emit('channel:subscriber-joined', e)
    }))
  }

  /** Индикатор набора текста рассылаем участникам чата (по user-комнатам), иначе он доходил
   *  только тем, кто явно сделал chat:join — клиент этого не делает. */
  private async typingTo(chatId: string, from: string, event: 'typing:start' | 'typing:stop') {
    try {
      const members = await this.chats.memberIds(chatId)
      if (!members.includes(from)) return
      const list = members.map(id => `user:${id}`)
      this.server.to(list).emit(event, { chatId, userId: from })
    } catch { void 0 }
  }

  @SubscribeMessage('chat:join') joinChat(@ConnectedSocket() client: Socket, @MessageBody() body: { chatId?: string }) {
    if (typeof body?.chatId === 'string') client.join(`chat:${body.chatId}`)
  }

  @SubscribeMessage('typing:start') typingStart(@ConnectedSocket() client: Socket, @MessageBody() body: { chatId?: string }) {
    const userId = client.data?.userId
    if (!userId || typeof body?.chatId !== 'string') return
    client.to(`chat:${body.chatId}`).emit('typing:start', { chatId: body.chatId, userId })
    void this.typingTo(body.chatId, userId, 'typing:start')
  }

  @SubscribeMessage('typing:stop') typingStop(@ConnectedSocket() client: Socket, @MessageBody() body: { chatId?: string }) {
    const userId = client.data?.userId
    if (typeof body?.chatId !== 'string') return
    client.to(`chat:${body.chatId}`).emit('typing:stop', { chatId: body.chatId, userId })
    if (userId) void this.typingTo(body.chatId, userId, 'typing:stop')
  }

  @SubscribeMessage('message:send')
  async messageSend(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { chatId: string; text?: string; ciphertext?: string; iv?: string; attachments?: string[]; type?: string; media?: any; replyToMessageId?: string; forwardToMessageId?: string; scheduledAt?: string; expiresAt?: string },
  ) {
    const userId = client.data?.userId
    if (!userId || typeof body?.chatId !== 'string') return { error: 'invalid_request' }
    const start = Date.now()
    try {
      const message = await this.messages.send(
        body.chatId, userId, body.text, body.ciphertext, body.iv, body.attachments, body.type, body.media,
        body.replyToMessageId, body.scheduledAt, body.forwardToMessageId, body.expiresAt,
      )
      return { ok: true, messageId: message.id, chatId: message.chatId, status: message.status, latencyMs: Date.now() - start }
    } catch (e: any) {
      const isHttp = e instanceof HttpException
      return { error: e?.message || 'send_failed', ...(isHttp ? { httpStatus: e.getStatus() } : {}), latencyMs: Date.now() - start }
    }
  }

  @SubscribeMessage('chat:location-start')
  locationStart(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { chatId?: string },
  ) {
    const userId = client.data?.userId
    if (!userId || typeof body?.chatId !== 'string') return
    const watchers = locationWatchers.get(userId) ?? new Set<string>()
    watchers.add(body.chatId)
    locationWatchers.set(userId, watchers)
    client.to(`chat:${body.chatId}`).emit('chat:location-start', { chatId: body.chatId, userId })
  }

  @SubscribeMessage('chat:location-stop')
  locationStop(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { chatId?: string },
  ) {
    const userId = client.data?.userId
    if (!userId || typeof body?.chatId !== 'string') return
    const watchers = locationWatchers.get(userId)
    if (watchers) watchers.delete(body.chatId)
    if (watchers?.size === 0) locationWatchers.delete(userId)
    client.to(`chat:${body.chatId}`).emit('chat:location-stop', { chatId: body.chatId, userId })
  }

  @SubscribeMessage('chat:location-update')
  locationUpdate(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { chatId?: string; ciphertext?: string; iv?: string },
  ) {
    const userId = client.data?.userId
    if (!userId || typeof body?.chatId !== 'string' || !body.ciphertext || !body.iv) return
    client.to(`chat:${body.chatId}`).emit('chat:location-update', {
      chatId: body.chatId,
      userId,
      ciphertext: body.ciphertext,
      iv: body.iv,
    })
  }

  @SubscribeMessage('channel:key-share')
  keyShare(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { toUserId: string; ciphertext: string; iv: string; chatId: string },
  ) {
    const userId = client.data?.userId
    if (!userId || !body.toUserId || !body.ciphertext || !body.iv) return
    client.to(`user:${body.toUserId}`).emit('channel:key-share', {
      fromUserId: userId,
      chatId: body.chatId,
      ciphertext: body.ciphertext,
      iv: body.iv,
    })
  }

  @SubscribeMessage('group:key-share')
  groupKeyShare(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { chatId: string; toUserId: string; senderKeyCiphertext: string; iv: string },
  ) {
    const userId = client.data?.userId
    if (!userId || !body.toUserId || !body.senderKeyCiphertext || !body.iv) return
    this.emitToUser(body.toUserId, 'group:key-share', {
      fromUserId: userId,
      chatId: body.chatId,
      senderKeyCiphertext: body.senderKeyCiphertext,
      iv: body.iv,
    })
  }

  // ---------- сигнализация звонков (маршрутизация в комнаты пользователей) ----------
  private emitToUser(userId: string, event: string, payload: any) {
    this.server.to(`user:${userId}`).emit(event, payload)
  }

  private async canCall(from: string, to: string, chatId: string): Promise<boolean> {
    try {
      await this.chats.assertMember(chatId, from)
      await this.chats.assertMember(chatId, to)
      await this.users.assertCanCall(from, to)
      return true
    } catch { return false }
  }

  @SubscribeMessage('call:join')
  async callJoin(@ConnectedSocket() client: Socket, @MessageBody() body: { callId: string; chatId: string; userName?: string }) {
    const userId = client.data?.userId
    if (!userId || !body.callId) return
    try { await this.chats.assertMember(body.chatId, userId) }
    catch { client.emit('error', { message: 'Forbidden' }); return }
    client.join(`call:${body.callId}`)
    const room = callRooms.get(body.callId) ?? new Set<string>()
    room.add(client.id)
    callRooms.set(body.callId, room)
    const iceServers = getIceServers()
    client.emit('call:ice-config', { callId: body.callId, iceServers })
    client.to(`call:${body.callId}`).emit('call:user-joined', { callId: body.callId, userId, userName: body.userName, iceServers })
  }

  @SubscribeMessage('call:leave')
  async callLeave(@ConnectedSocket() client: Socket, @MessageBody() body: { callId: string }) {
    const userId = client.data?.userId
    if (!userId || !body.callId) return
    client.leave(`call:${body.callId}`)
    await this.cleanupCallRoom(body.callId, client.id, userId)
  }

  @SubscribeMessage('call:offer')
  async callOffer(@ConnectedSocket() client: Socket, @MessageBody() body: { callId?: string; to?: string; toUserId?: string; chatId?: string; fromName?: string; offer: any; callType?: 'audio' | 'video' }) {
    const from = client.data?.userId
    if (!from || !body.offer) return
    if (body.toUserId || body.to) {
      const to = body.toUserId || body.to!
      if (!body.chatId || !await this.canCall(from, to, body.chatId)) { this.emitToUser(from, 'call:busy', { from: to, chatId: body.chatId }); return }
      this.emitToUser(to, 'call:offer', { from, fromName: body.fromName, chatId: body.chatId, callId: body.callId, offer: body.offer, callType: body.callType })
      return
    }
    if (body.callId) client.to(`call:${body.callId}`).emit('call:offer', { from, callId: body.callId, offer: body.offer, callType: body.callType })
  }

  @SubscribeMessage('call:answer')
  callAnswer(@ConnectedSocket() client: Socket, @MessageBody() body: { callId?: string; to?: string; toUserId?: string; chatId?: string; answer: any }) {
    const from = client.data?.userId
    if (!from || !body.answer) return
    if (body.toUserId || body.to) {
      const to = body.toUserId || body.to!
      this.emitToUser(to, 'call:answer', { from, chatId: body.chatId, callId: body.callId, answer: body.answer })
      return
    }
    if (body.callId) client.to(`call:${body.callId}`).emit('call:answer', { from, callId: body.callId, answer: body.answer })
  }

  @SubscribeMessage('call:ice-candidate')
  callIceCandidate(@ConnectedSocket() client: Socket, @MessageBody() body: { callId?: string; to?: string; toUserId?: string; chatId?: string; candidate: any }) {
    const from = client.data?.userId
    if (!from || !body.candidate) return
    if (body.toUserId || body.to) {
      const to = body.toUserId || body.to!
      this.emitToUser(to, 'call:ice-candidate', { from, chatId: body.chatId, callId: body.callId, candidate: body.candidate })
      return
    }
    if (body.callId) client.to(`call:${body.callId}`).emit('call:ice-candidate', { from, callId: body.callId, candidate: body.candidate })
  }

  @SubscribeMessage('call:end') callEnd(@ConnectedSocket() client: Socket, @MessageBody() body: { to: string; chatId: string }) {
    const from = client.data?.userId
    if (!from || !body.to) return
    this.emitToUser(body.to, 'call:end', { from, chatId: body.chatId })
  }

  @SubscribeMessage('call:reject') callReject(@ConnectedSocket() client: Socket, @MessageBody() body: { to: string; chatId: string }) {
    const from = client.data?.userId
    if (!from || !body.to) return
    this.emitToUser(body.to, 'call:reject', { from, chatId: body.chatId })
  }

  @SubscribeMessage('call:busy') callBusy(@ConnectedSocket() client: Socket, @MessageBody() body: { to: string; chatId: string }) {
    const from = client.data?.userId
    if (!from || !body.to) return
    this.emitToUser(body.to, 'call:busy', { from, chatId: body.chatId })
  }

  @SubscribeMessage('call:group-offer') async callGroupOffer(@ConnectedSocket() client: Socket, @MessageBody() body: { chatId: string; offer: any; callType: 'audio' | 'video'; callId: string }) {
    const from = client.data?.userId
    if (!from || !body.chatId) return
    let ids: string[]
    try { ids = await this.chats.memberIds(body.chatId); if (!ids.includes(from)) return } catch { return }
    const targets = await Promise.all(ids.filter(id => id !== from).map(async id => {
      try { await this.users.assertCanCall(from, id); return id } catch { return null }
    }))
    targets.filter((id): id is string => Boolean(id)).forEach(id => this.emitToUser(id, 'call:group-offer', { from, fromName: '', chatId: body.chatId, offer: body.offer, callType: body.callType, callId: body.callId }))
  }

  @SubscribeMessage('call:group-join') async callGroupJoin(@ConnectedSocket() client: Socket, @MessageBody() body: { chatId: string; userName?: string; callId: string }) {
    const from = client.data?.userId
    if (!from || !body.chatId) return
    let ids: string[]
    try { ids = await this.chats.memberIds(body.chatId); if (!ids.includes(from)) return } catch { return }
    ids.filter(id => id !== from).forEach(id => this.emitToUser(id, 'call:group-joined', { userId: from, userName: body.userName, chatId: body.chatId, callId: body.callId }))
  }

  @SubscribeMessage('call:group-answer') callGroupAnswer(@ConnectedSocket() client: Socket, @MessageBody() body: { to: string; answer: any; callId: string }) {
    const from = client.data?.userId
    if (!from || !body.to) return
    this.emitToUser(body.to, 'call:group-answer', { from, answer: body.answer, callId: body.callId })
  }

  @SubscribeMessage('call:group-leave') async callGroupLeave(@ConnectedSocket() client: Socket, @MessageBody() body: { chatId: string; callId: string }) {
    const from = client.data?.userId
    if (!from || !body.chatId) return
    let ids: string[]
    try { ids = await this.chats.memberIds(body.chatId); if (!ids.includes(from)) return } catch { return }
    ids.filter(id => id !== from).forEach(id => this.emitToUser(id, 'call:group-left', { userId: from, chatId: body.chatId, callId: body.callId }))
  }

  @SubscribeMessage('call:group-end') async callGroupEnd(@ConnectedSocket() client: Socket, @MessageBody() body: { chatId: string; callId: string }) {
    const from = client.data?.userId
    if (!from || !body.chatId) return
    let ids: string[]
    try { ids = await this.chats.memberIds(body.chatId); if (!ids.includes(from)) return } catch { return }
    ids.forEach(id => this.emitToUser(id, 'call:group-ended', { from, chatId: body.chatId, callId: body.callId }))
  }

  @SubscribeMessage('call:group-ice-candidate') callGroupIceCandidate(@ConnectedSocket() client: Socket, @MessageBody() body: { to: string; candidate: any; callId: string }) {
    const from = client.data?.userId
    if (!from || !body.to) return
    this.emitToUser(body.to, 'call:group-ice-candidate', { from, candidate: body.candidate, callId: body.callId })
  }
}