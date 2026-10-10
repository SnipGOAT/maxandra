import { Injectable, MiddlewareConsumer, Module, NestModule } from '@nestjs/common'
import { JwtModule, JwtService } from '@nestjs/jwt'
import { ThrottlerModule } from '@nestjs/throttler'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuthModule } from './auth/auth.module'
import { ChatsModule } from './chats/chats.module'
import { MessagesModule } from './messages/messages.module'
import { PushModule } from './push/push.module'
import { MediaModule } from './media/media.module'
import { UsersModule } from './users/users.module'
import { EmailModule } from './email/email.module'

const PUBLIC_PREFIXES = ['/api/auth/', '/api/push/vapid-public-key', '/api/media/']

@Injectable()
export class AuthTokenService {
  constructor(public jwt: JwtService) {}

  decodeUser(req: any): void {
    const auth = req.headers?.authorization || ''
    if (!auth.startsWith('Bearer ')) return
    const token = auth.slice(7)
    req.accessToken = token
    try {
      const payload: any = this.jwt.verify(token)
      req.user = { id: payload.sub, login: payload.login }
    } catch { void 0 }
  }
}

@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 240 }]),
    TypeOrmModule.forRoot({
      type: 'sqlite',
      database: process.env.DATABASE_PATH || 'data/maxandra.sqlite',
      entities: [__dirname + '/**/*.entity{.ts,.js}'],
      synchronize: true,
      logging: false,
    }),
    JwtModule.register({ secret: process.env.JWT_SECRET || 'dev-jwt-secret-change-in-prod', signOptions: { expiresIn: '15m' } }),
    UsersModule,
    AuthModule,
    ChatsModule,
    MessagesModule,
    PushModule,
    MediaModule,
    EmailModule,
  ],
  providers: [AuthTokenService],
})
export class AppModule implements NestModule {
  constructor(private tokens: AuthTokenService) {}

  configure(consumer: MiddlewareConsumer) {
    const decode = (req: any) => this.tokens.decodeUser(req)
    consumer
      .apply((req: any, res: any, next: any) => {
        const path = req.originalUrl || req.url
        decode(req)
        if (PUBLIC_PREFIXES.some(p => path.startsWith(p))) return next()
        decode(req)
        if (!req.user) {
          res.status(401).json({ statusCode: 401, message: 'Требуется авторизация', error: 'Unauthorized' })
          return
        }
        next()
      })
      .forRoutes('*')
  }
}
