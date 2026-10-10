import { OnModuleInit } from '@nestjs/common'
import { ChatsService } from '../chats/chats.service'
import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets'
import { Server, Socket } from 'socket.io'
import { JwtService } from '@nestjs/jwt'
import { MessagesService } from './messages.service'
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
}
