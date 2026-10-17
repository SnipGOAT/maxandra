import { Injectable, MiddlewareConsumer, Module, NestModule } from '@nestjs/common'
import { JwtModule, JwtService } from '@nestjs/jwt'
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler'
import { APP_GUARD } from '@nestjs/core'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuthModule } from './auth/auth.module'
import { ChatsModule } from './chats/chats.module'
import { MessagesModule } from './messages/messages.module'
import { PushModule } from './push/push.module'
import { MediaModule } from './media/media.module'
import { UsersModule } from './users/users.module'
import { EmailModule } from './email/email.module'
import { HealthModule } from './health/health.module'
import { EmojiModule } from './emoji/emoji.module'
import { CallsModule } from './calls/calls.module'

const PUBLIC_PREFIXES = ['/api/auth/login', '/api/auth/register', '/api/auth/refresh', '/api/auth/logout', '/api/auth/2fa/validate', '/api/auth/2fa/recovery', '/api/auth/2fa/reset', '/api/auth/2fa/qr', '/api/push/vapid-public-key', '/api/emoji', '/api/health', '/api/health/live', '/api/health/ready']

const isPublic = (method: string, path: string) => {
  if (PUBLIC_PREFIXES.some(p => path === p || path.startsWith(p + '/?'))) return true
  if (PUBLIC_PREFIXES.some(p => path.startsWith(p))) return true
  // Файлы медиа читаются публично (нужно для <img>/<video> и пушей), загрузка — только после авторизации
  return path.startsWith('/api/media/') && (method === 'GET' || method === 'HEAD')
}

@Injectable()
export class AuthTokenService {
  constructor(public jwt: JwtService) {}

  decodeUser(req: any): void {
    const auth = req.headers?.authorization || ''
    if (!auth.startsWith('Bearer ')) return
    const token = auth.slice(7).trim()
    if (!token) return
    req.accessToken = token
    try {
      const payload: any = this.jwt.verify(token)
      if (payload?.sub) req.user = { id: payload.sub, login: payload.login }
    } catch { void 0 }
  }
}

@Module({
  imports: [
    ThrottlerModule.forRoot([{ name: 'default', ttl: Number(process.env.THROTTLE_TTL_MS || 60000), limit: Number(process.env.THROTTLE_LIMIT || 600) }]),
    TypeOrmModule.forRoot({
      type: 'sqlite',
      database: process.env.DATABASE_PATH || 'data/maxandra.sqlite',
      entities: [__dirname + '/**/*.entity{.ts,.js}'],
      synchronize: true,
      logging: false,
      // WAL + busy_timeout обязательны для конкурентной работы: без них параллельные
      // записи падают с SQLITE_BUSY, а при аварийном завершении возможна потеря данных.
      enableWAL: true,
      busyTimeout: Number(process.env.SQLITE_BUSY_TIMEOUT || 10000),
    }),
    JwtModule.register({ secret: process.env.JWT_SECRET || 'dev-jwt-secret-change-in-prod', signOptions: { expiresIn: '15m' } }),
    UsersModule,
    AuthModule,
    ChatsModule,
    MessagesModule,
    PushModule,
    MediaModule,
    EmailModule,
    HealthModule,
    EmojiModule,
    CallsModule,
  ],
  providers: [
    AuthTokenService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule implements NestModule {
  constructor(private tokens: AuthTokenService) {}

  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply((req: any, res: any, next: any) => {
        const path = req.originalUrl || req.url
        this.tokens.decodeUser(req)
        if (isPublic(req.method, path)) return next()
        if (!req.user) {
          res.status(401).json({ statusCode: 401, message: 'Требуется авторизация', error: 'Unauthorized' })
          return
        }
        next()
      })
      .forRoutes('*')
  }
}
