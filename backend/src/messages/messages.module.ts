import { Global, Module, OnModuleInit } from '@nestjs/common'
import { ScheduleModule } from '@nestjs/schedule'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuthModule } from '../auth/auth.module'
import { ChatsModule } from '../chats/chats.module'
import { CallsModule } from '../calls/calls.module'
import { UsersModule } from '../users/users.module'
import { ChatsGateway } from './chats.gateway'
import { ChatsService } from '../chats/chats.service'
import { Message } from './entities/message.entity'
import { MessageDeleted } from './entities/message-deleted.entity'
import { MessageReaction } from './entities/message-reaction.entity'
import { MessagesController } from './messages.controller'
import { MessagesCronService } from './messages-cron.service'
import { MessagesService } from './messages.service'

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([Message, MessageDeleted, MessageReaction]), ScheduleModule.forRoot(), ChatsModule, UsersModule, AuthModule, CallsModule],
  controllers: [MessagesController],
  providers: [MessagesService, ChatsGateway, MessagesCronService],
  exports: [MessagesService],
})
export class MessagesModule implements OnModuleInit {
  constructor(private messages: MessagesService) {}
  async onModuleInit() {
    await this.messages.ensureFts5().catch(() => undefined)
  }
}
