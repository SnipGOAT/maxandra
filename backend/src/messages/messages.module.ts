import { Global, Module, OnModuleInit } from '@nestjs/common'
import { JwtModule } from '@nestjs/jwt'
import { TypeOrmModule } from '@nestjs/typeorm'
import { ChatsModule } from '../chats/chats.module'
import { UsersModule } from '../users/users.module'
import { ChatsGateway } from './chats.gateway'
import { ChatsService } from '../chats/chats.service'
import { Message } from './entities/message.entity'
import { MessageDeleted } from './entities/message-deleted.entity'
import { MessageReaction } from './entities/message-reaction.entity'
import { MessagesController } from './messages.controller'
import { MessagesService } from './messages.service'

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([Message, MessageDeleted, MessageReaction]), ChatsModule, UsersModule, JwtModule.register({ secret: process.env.JWT_SECRET || "dev-jwt-secret-change-in-prod", signOptions: { expiresIn: "15m" } })],
  controllers: [MessagesController],
  providers: [MessagesService, ChatsGateway],
  exports: [MessagesService],
})
export class MessagesModule implements OnModuleInit {
  private timer?: NodeJS.Timeout

  constructor(private messages: MessagesService, private chats: ChatsService) {}

  async onModuleInit() {
    await this.messages.processScheduled()
    await this.messages.processAutoDelete().catch(() => undefined)
    await this.messages.ensureFts5().catch(() => undefined)
    await this.messages.processExpiredSecrets().catch(() => undefined)
    this.timer = setInterval(() => {
      this.messages.processScheduled().catch(() => undefined)
      this.messages.processAutoDelete().catch(() => undefined)
      this.messages.processExpiredSecrets().catch(() => undefined)
    }, 10_000)
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }
}
