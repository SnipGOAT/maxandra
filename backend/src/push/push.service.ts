import { Injectable, Logger, OnModuleInit } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import * as webpush from 'web-push'
import { bus } from '../common/bus'
import { ChatsService } from '../chats/chats.service'
import { FcmToken } from './entities/fcm-token.entity'
import { PushSubscription } from './entities/push-subscription.entity'
import { VapidKey } from './entities/vapid-key.entity'
import { getFirebase } from './firebase'

@Injectable()
export class PushService implements OnModuleInit {
  private log = new Logger('PushService')
  private vapid: VapidKey | null = null

  constructor(
    @InjectRepository(FcmToken) private fcm: Repository<FcmToken>,
    @InjectRepository(PushSubscription) private subs: Repository<PushSubscription>,
    @InjectRepository(VapidKey) private vapidRepo: Repository<VapidKey>,
    private chats: ChatsService,
  ) {}

  async onModuleInit() {
    this.vapid = await this.vapidRepo.findOne({ where: {} })
    if (!this.vapid) {
      const keys = webpush.generateVAPIDKeys()
      this.vapid = await this.vapidRepo.save({ publicKey: keys.publicKey, privateKey: keys.privateKey })
      this.log.log('VAPID keys generated')
    }
    webpush.setVapidDetails('mailto:admin@maxandra.local', this.vapid.publicKey, this.vapid.privateKey)
    bus.on('message:new', (e: { chatId: string; message: any }) => void this.handleNewMessage(e))
  }

  async handleNewMessage(e: { chatId: string; message: any }) {
    const chat = await this.chats.chat(e.chatId)
    if (!chat || chat.type === 'saved') return
    const members = await this.chats.detail(e.chatId, e.message.senderId)
    const sender = (members.members.find((m: any) => m.id === e.message.senderId) as any)?.nickname || 'Новое сообщение'
    await Promise.all(members.members
      .filter((m: any) => m.id !== e.message.senderId)
      .map((r: any) => this.sendToUser(r.id, {
        title: sender,
        body: e.message.text.slice(0, 120),
        chatId: e.chatId,
        tag: `msg-${e.chatId}`,
      })))
  }

  sendToUser(userId: string, payload: any) {
    return Promise.allSettled([this.sendFcm(userId, payload), this.sendWeb(userId, payload)])
  }

  async sendFcm(userId: string, payload: any) {
    const firebase = getFirebase()
    if (!firebase) return
    const tokens = await this.fcm.find({ where: { userId } })
    if (!tokens.length) return
    await Promise.allSettled(tokens.map(t => firebase.messaging().send({
      token: t.token,
      notification: { title: payload.title, body: payload.body },
      data: { chatId: payload.chatId || '' },
    }).catch(() => undefined)))
  }

  async sendWeb(userId: string, payload: any) {
    const subs = await this.subs.find({ where: { userId } })
    await Promise.allSettled(subs.map(s => webpush.sendNotification(
      { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } } as any,
      JSON.stringify(payload),
    ).catch((err) => {
      this.log.warn(`webpush failed: ${err?.statusCode || err?.message}`)
    })))
  }

  vapidPublicKey() { return { publicKey: this.vapid?.publicKey } }

  subscribe(userId: string, body: any) {
    return this.subs.save({ userId, endpoint: body.endpoint, p256dh: body.keys?.p256dh, auth: body.keys?.auth, userAgent: body.userAgent })
  }
  async unsubscribe(userId: string) { await this.subs.delete({ userId }) }

  addToken(userId: string, token: string, platform: string) { return this.fcm.save({ userId, token, platform }) }
  async removeToken(token: string) { await this.fcm.delete({ token }) }
}
