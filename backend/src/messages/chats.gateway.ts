import { OnModuleInit } from '@nestjs/common'
import { ChatsService } from '../chats/chats.service'
import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets'
import { Server, Socket } from 'socket.io'
import { JwtService } from '@nestjs/jwt'
import { MessagesService } from './messages.service'
import { bus } from '../common/bus'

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
      const payload: any = this.jwt.verify(String(token))
      client.data.userId = payload.sub
      client.join(`user:${payload.sub}`)
      globalThis.__onlineUsers ||= new Set<string>()
      ;(globalThis.__onlineUsers as Set<string>).add(payload.sub)
      this.server.emit('presence', { userId: payload.sub, online: true })
    } catch {
      client.disconnect()
    }
  }

  handleDisconnect(client: Socket) {
    const userId = client.data?.userId
    if (userId) {
      ;(globalThis.__onlineUsers as Set<string>).delete(userId)
      this.server.emit('presence', { userId, online: false })
    }
  }

  onModuleInit() {
    const rooms = async (chatId: string) => (await this.chats.memberIds(chatId)).map(id => `user:${id}`)
    bus.on('message:new', async (e: { chatId: string; message: any }) => {
      const list = await rooms(e.chatId)
      this.server.to(list).emit('message:new', { chatId: e.chatId, message: e.message })
      const chat = await this.chats.chat(e.chatId)
      this.server.to(list).emit('chat:updated', { chat })
    })
    bus.on('message:updated', async (e: { chatId: string; message?: any }) => {
      this.server.to(await rooms(e.chatId)).emit('message:updated', { chatId: e.chatId, message: e.message })
    })
    bus.on('message:deleted', async (e: { chatId: string; messageId: string; deletedBy: string; mode: string }) => {
      if (e.mode === 'all') {
        this.server.to(await rooms(e.chatId)).emit('message:deleted', { chatId: e.chatId, messageId: e.messageId, mode: e.mode })
        const chat = await this.chats.chat(e.chatId)
        this.server.to(await rooms(e.chatId)).emit('chat:updated', { chat })
      } else {
        this.server.to(`user:${e.deletedBy}`).emit('message:deleted', { chatId: e.chatId, messageId: e.messageId, mode: e.mode })
      }
    })
  }

  @SubscribeMessage('chat:join') joinChat(@ConnectedSocket() client: Socket, @MessageBody() body: { chatId: string }) {
    client.join(`chat:${body.chatId}`)
  }

  @SubscribeMessage('typing:start') typingStart(@ConnectedSocket() client: Socket, @MessageBody() body: { chatId: string }) {
    client.to(`chat:${body.chatId}`).emit('typing:start', { chatId: body.chatId, userId: client.data.userId })
  }

  @SubscribeMessage('typing:stop') typingStop(@ConnectedSocket() client: Socket, @MessageBody() body: { chatId: string }) {
    client.to(`chat:${body.chatId}`).emit('typing:stop', { chatId: body.chatId, userId: client.data.userId })
  }
}
