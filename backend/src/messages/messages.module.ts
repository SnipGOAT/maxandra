import { Global, Module } from '@nestjs/common'
import { JwtModule } from '@nestjs/jwt'
import { OnModuleInit } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { ChatsModule } from '../chats/chats.module'
import { ChatsGateway } from './chats.gateway'
import { Message } from './entities/message.entity'
import { MessagesController } from './messages.controller'
import { MessagesService } from './messages.service'

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([Message]), ChatsModule, JwtModule.register({ secret: process.env.JWT_SECRET || "dev-jwt-secret-change-in-prod", signOptions: { expiresIn: "15m" } })],
  controllers: [MessagesController],
  providers: [MessagesService, ChatsGateway],
  exports: [MessagesService],
})
export class MessagesModule {}
