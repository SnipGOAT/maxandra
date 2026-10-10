import { Global, Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { ChatsModule } from '../chats/chats.module'
import { FcmToken } from './entities/fcm-token.entity'
import { PushSubscription } from './entities/push-subscription.entity'
import { VapidKey } from './entities/vapid-key.entity'
import { PushController } from './push.controller'
import { PushService } from './push.service'

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([FcmToken, PushSubscription, VapidKey]), ChatsModule],
  controllers: [PushController],
  providers: [PushService],
  exports: [PushService],
})
export class PushModule {}
