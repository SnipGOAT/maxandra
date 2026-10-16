import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { CallRecord } from './call.entity'
import { CallsController } from './calls.controller'
import { CallsService } from './calls.service'
import { ChatsModule } from '../chats/chats.module'

@Module({
  imports: [TypeOrmModule.forFeature([CallRecord]), ChatsModule],
  controllers: [CallsController],
  providers: [CallsService],
  exports: [CallsService],
})
export class CallsModule {}
