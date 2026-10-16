import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Message } from '../messages/entities/message.entity'
import { PinnedMessage } from './pinned-message.entity'
import { Chat } from './entities/chat.entity'
import { ChatMember } from './entities/chat-member.entity'
import { Folder } from './entities/folder.entity'
import { ChatsController } from './chats.controller'
import { ChatsService } from './chats.service'
import { FoldersController } from './folders.controller'
import { FoldersService } from './folders.service'

@Module({
  imports: [TypeOrmModule.forFeature([Chat, ChatMember, Folder, Message, PinnedMessage])],
  controllers: [ChatsController, FoldersController],
  providers: [ChatsService, FoldersService],
  exports: [ChatsService],
})
export class ChatsModule {}
