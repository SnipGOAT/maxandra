import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Message } from '../messages/entities/message.entity'
import { Chat } from './entities/chat.entity'
import { ChatMember } from './entities/chat-member.entity'
import { ChatsController } from './chats.controller'
import { ChatsService } from './chats.service'

@Module({
  imports: [TypeOrmModule.forFeature([Chat, ChatMember, Message])],
  controllers: [ChatsController],
  providers: [ChatsService],
  exports: [ChatsService],
})
export class ChatsModule {}
