import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { RefreshToken } from '../auth/entities/refresh-token.entity'
import { Chat } from '../chats/entities/chat.entity'
import { ChatMember } from '../chats/entities/chat-member.entity'
import { Contact } from './entities/contact.entity'
import { User } from './entities/user.entity'
import { UsersController } from './users.controller'
import { UsersService } from './users.service'

@Module({
  imports: [TypeOrmModule.forFeature([User, Contact, Chat, ChatMember, RefreshToken])],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
