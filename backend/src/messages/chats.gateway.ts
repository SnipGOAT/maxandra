import { OnModuleInit } from '@nestjs/common'
import { ChatsService } from '../chats/chats.service'
import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets'
import { Server, Socket } from 'socket.io'
import { JwtService } from '@nestjs/jwt'
import { MessagesService } from './messages.service'
import { UsersService } from '../users/users.service'
import { bus } from '../common/bus'

// Подсчёт соединений на пользователя: несколько вкладок/устройств не должны «гасить» онлайн
const connections = new Map<string, number>()
const onlineUsers = new Set<string>()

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
    private jwt: JwtService,
  ) {}

  handleConnection(client: Socket) {
    try {
      const token = client.handshake.auth?.token || client.handshake.query?.token
      const payload: any = this.jwt.verify(String(token ?? ''))
      if (!payload?.sub) throw new Error('no subject')
      client.data.userId = payload.sub as string
      client.join(`user:${payload.sub}`)
      markOnline(payload.sub)
      this.server.emit('presence', { userId: payload.sub, online: true })
    } catch {
      // Без валидного токена соединение не имеет права получать события
      client.emit('error', { message: 'Unauthorized' })
      client.disconnect(true)
    }
  }

  handleDisconnect(client: Socket) {
    const userId = client.data?.userId
    if (userId && markOffline(userId)) {
      this.server.emit('presence', { userId, online: false })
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

  @SubscribeMessage('call:offer') async callOffer(@ConnectedSocket() client: Socket, @MessageBody() body: { to: string; fromName?: string; chatId: string; offer: any; callType: 'audio' | 'video' }) {
    const from = client.data?.userId
    if (!from || !body.to || !body.chatId) return
    if (!await this.canCall(from, body.to, body.chatId)) { this.emitToUser(from, 'call:busy', { from: body.to, chatId: body.chatId }); return }
    this.emitToUser(body.to, 'call:offer', { from, fromName: body.fromName, chatId: body.chatId, offer: body.offer, callType: body.callType })
  }

  @SubscribeMessage('call:answer') callAnswer(@ConnectedSocket() client: Socket, @MessageBody() body: { to: string; answer: any }) {
    const from = client.data?.userId
    if (!from || !body.to) return
    this.emitToUser(body.to, 'call:answer', { from, answer: body.answer })
  }

  @SubscribeMessage('call:ice-candidate') callIceCandidate(@ConnectedSocket() client: Socket, @MessageBody() body: { to: string; candidate: any }) {
    const from = client.data?.userId
    if (!from || !body.to) return
    this.emitToUser(body.to, 'call:ice-candidate', { from, candidate: body.candidate })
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