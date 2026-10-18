import { BadRequestException, Injectable, Logger, OnModuleInit } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import * as webpush from 'web-push'
import { bus } from '../common/bus'
import { ChatsService } from '../chats/chats.service'
import { User } from '../users/entities/user.entity'
import { FcmToken } from './entities/fcm-token.entity'
import { PushSubscription } from './entities/push-subscription.entity'
import { VapidKey } from './entities/vapid-key.entity'
import { getFirebase, isFirebaseReady } from './firebase'

@Injectable()
export class PushService implements OnModuleInit {
  private log = new Logger('PushService')
  private vapid: VapidKey | null = null

  constructor(
    @InjectRepository(FcmToken) private fcm: Repository<FcmToken>,
    @InjectRepository(PushSubscription) private subs: Repository<PushSubscription>,
    @InjectRepository(VapidKey) private vapidRepo: Repository<VapidKey>,
    @InjectRepository(User) private usersRepo: Repository<User>,
    private chats: ChatsService,
  ) {}

  async onModuleInit() {
    try {
      this.vapid = await this.vapidRepo.findOne({ where: {} })
      if (!this.vapid) {
        const keys = webpush.generateVAPIDKeys()
        this.vapid = await this.vapidRepo.save({ publicKey: keys.publicKey, privateKey: keys.privateKey })
        this.log.log('VAPID keys generated')
      }
      webpush.setVapidDetails('mailto:admin@maxandra.local', this.vapid.publicKey, this.vapid.privateKey)
    } catch (e: any) {
      this.log.error(`VAPID init failed: ${e?.message}`)
    }
    if (isFirebaseReady()) this.log.log('FCM push enabled')
    else this.log.warn('FCM push disabled (no Firebase credentials)')
    bus.on('message:new', (e: { chatId: string; message: any }) => {
      // непринятый reject здесь ронял бы процесс: подписки не должны ломать доставку сообщений
      this.handleNewMessage(e).catch(err => this.log.warn(`push failed: ${err?.message}`))
    })
  }

  async handleNewMessage(e: { chatId: string; message: any }) {
    const chat = await this.chats.chat(e.chatId)
    if (!chat || chat.type === 'saved') return
    const members = await this.chats.detail(e.chatId, e.message.senderId)
    const sender = (members.members.find((m: any) => m.id === e.message.senderId) as any)?.nickname || 'Новое сообщение'
    const body = e.message.type === 'video'
      ? 'Видеосообщение'
      : String(e.message.text ?? '').slice(0, 120)
    const now = Date.now()
    await Promise.all(members.members
      .filter((m: any) => m.id !== e.message.senderId)
      .filter(async (r: any) => !(await this.isDnd(r.id)))
      .map((r: any) => {
        const muted = r.mutedUntil && new Date(r.mutedUntil).getTime() > now
        const payload: any = { chatId: e.chatId, type: 'message' }
        if (muted) {
          payload.silent = true
        } else {
          payload.title = sender
          payload.body = body
        }
        payload.data = { chatId: e.chatId, type: e.message.type || 'message' }
        return this.sendToUser(r.id, payload)
      }))
  }

  private async isDnd(userId: string): Promise<boolean> {
    try {
      const u = await this.usersRepo.findOne({ where: { id: userId } })
      return Boolean(u?.dnd)
    } catch { return false }
  }

  async sendPush(userId: string, payload: { title: string; body: string; data?: Record<string, any> }) {
    return this.sendToUser(userId, { ...payload, ...payload.data })
  }

  sendToUser(userId: string, payload: any) {
    return Promise.allSettled([this.sendFcm(userId, payload), this.sendWeb(userId, payload)])
  }

  async sendFcm(userId: string, payload: any) {
    const firebase = getFirebase()
    if (!firebase) return
    const tokens = await this.fcm.find({ where: { userId } })
    if (!tokens.length) return
    await Promise.allSettled(tokens.map(async t => {
      try {
        await firebase.messaging().send({
           token: t.token,
           notification: { title: payload.title, body: payload.body },
           data: { chatId: payload.chatId || '', type: payload.type || 'message' },
           ...(payload.silent
             ? { apns: { payload: { aps: { 'content-available': 1 } } }, android: { priority: 'high' as const } }
             : {}),
        })
      } catch (err: any) {
        // неактуальные токены чистим, иначе база растёт вечно
        if (String(err?.code || '').includes('registration-token-not-registered')) {
          await this.fcm.delete({ token: t.token }).catch(() => undefined)
        }
      }
    }))
  }

  async sendWeb(userId: string, payload: any) {
    const subs = await this.subs.find({ where: { userId } })
    await Promise.allSettled(subs.map(async s => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } } as any,
          JSON.stringify(payload),
        )
      } catch (err: any) {
        this.log.warn(`webpush failed: ${err?.statusCode || err?.message}`)
        // 404/410 — подписка отозвана браузером, удаляем
        if (err?.statusCode === 404 || err?.statusCode === 410) await this.subs.delete({ endpoint: s.endpoint })
      }
    }))
  }

  vapidPublicKey() { return { publicKey: this.vapid?.publicKey } }

  async subscribe(userId: string, body: any) {
    const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : ''
    const p256dh = body?.keys?.p256dh
    const auth = body?.keys?.auth
    if (!endpoint || endpoint.length > 500 || !/^https?:\/\//.test(endpoint)) throw new BadRequestException('Некорректный endpoint')
    if (typeof p256dh !== 'string' || typeof auth !== 'string' || !p256dh || !auth) throw new BadRequestException('Некорректные ключи подписки')
    if (p256dh.length > 255 || auth.length > 255) throw new BadRequestException('Некорректные ключи подписки')
    const row = { userId, endpoint, p256dh, auth, userAgent: typeof body?.userAgent === 'string' ? body.userAgent.slice(0, 300) : undefined }
    try {
      return await this.subs.save(row)
    } catch {
      // тот же endpoint мог прийти от другого пользователя этого же браузера — переназначаем его
      await this.subs.delete({ endpoint }).catch(() => undefined)
      return this.subs.save(row)
    }
  }
  async unsubscribe(userId: string) { await this.subs.delete({ userId }); return { message: 'ok' } }

  addToken(userId: string, token: string, platform: string) {
    if (typeof token !== 'string' || !token.trim() || token.length > 255) throw new BadRequestException('Некорректный токен')
    return this.fcm.save({ userId, token, platform: String(platform || 'android').slice(0, 20) })
  }
  async removeToken(userId: string, token: string) {
    if (!token) return { message: 'ok' }
    // удаляем только свой токен
    await this.fcm.delete({ userId, token })
    return { message: 'ok' }
  }
}
