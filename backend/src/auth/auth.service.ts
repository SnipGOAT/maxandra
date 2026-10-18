import { HttpException, HttpStatus, Injectable } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { InjectRepository } from '@nestjs/typeorm'
import { IsNull, LessThan, Repository } from 'typeorm'
import * as bcrypt from 'bcrypt'
import * as qrcode from 'qrcode'
import * as speakeasy from 'speakeasy'
import { EmailService } from '../email/email.service'
import { UsersService } from '../users/users.service'
import { User } from '../users/entities/user.entity'
import { encrypt, decrypt } from './crypto.util'
import { LoginDto, RegisterDto, TwoFactorValidateDto, JwtPayload } from './dto/auth.dto'
import { RefreshToken } from './entities/refresh-token.entity'

function extractIp(req: any): string {
  const fwd = req?.headers?.['x-forwarded-for']
  if (fwd) {
    const first = String(fwd).split(',')[0]?.trim()
    if (first) return first
  }
  return req?.socket?.remoteAddress || req?.connection?.remoteAddress || ''
}

function extractUserAgent(req: any): string {
  return req?.headers?.['user-agent'] || ''
}

@Injectable()
export class AuthService {
  constructor(
    private users: UsersService,
    private jwt: JwtService,
    private email: EmailService,
    @InjectRepository(RefreshToken) private refreshRepo: Repository<RefreshToken>,
  ) {}

   private sign(req: any, user: User) {
    const accessToken = this.jwt.sign({ sub: user.id, login: user.login }, { expiresIn: '15m' })
    const refreshToken = this.jwt.sign({ sub: user.id, type: 'refresh' }, { expiresIn: '7d' })
    // hash refresh-токена в БД позволяет отозвать конкретную сессию при logout или смене пароля
    const ip = extractIp(req)
    const ua = extractUserAgent(req)
    this.refreshRepo.save({ userId: user.id, tokenHash: bcrypt.hashSync(refreshToken, 4), expiresAt: new Date(Date.now() + 7 * 864e5), userAgent: ua, ip }).catch(() => undefined)
    // просроченные сессии не копим
    this.refreshRepo.delete({ expiresAt: LessThan(new Date()) }).catch(() => undefined)
    return { accessToken, refreshToken }
  }

  private sanitize(u: User) {
    const { passwordHash, twoFactorSecret, twoFactorRecoveryCodes, ...rest } = u as any
    return rest
  }

  /** Проверка JWT-токена доступа. Выбрасывает, если токен недействителен или истек. */
  verifyToken(token: string): JwtPayload {
    try {
      return this.jwt.verify(token) as JwtPayload
    } catch (e) {
      throw new HttpException('Недействительный или истекший токен', HttpStatus.UNAUTHORIZED)
    }
  }

  /** Простейшее определение устройства по user-agent для отображения в списке сессий */
  private deviceLabel(ua: string): string {
    if (!ua) return 'Unknown'
    if (/android/i.test(ua)) return /Mobile/i.test(ua) ? 'Android' : 'Android Tablet'
    if (/iPad/i.test(ua)) return 'iPad'
    if (/iPhone/i.test(ua)) return 'iPhone'
    if (/Macintosh|Macintosh/i.test(ua)) return 'Mac'
    if (/Windows/i.test(ua)) return 'Windows'
    if (/Linux/i.test(ua)) return 'Linux'
    if (/iOS|iPod/i.test(ua)) return 'iOS'
    if (/Mobile|Android|iP(hone|od)/i.test(ua)) return 'Mobile'
    return 'Desktop'
  }

  async listSessions(userId: string) {
    const rows = await this.refreshRepo.find({ where: { userId, revokedAt: IsNull() }, order: { createdAt: 'DESC' } })
    return rows
      .filter(r => new Date(r.expiresAt).getTime() >= Date.now())
      .map(r => ({
        id: r.id,
        userAgent: r.userAgent,
        ip: r.ip,
        deviceLabel: r.deviceLabel || (r.userAgent ? this.deviceLabel(r.userAgent) : 'Unknown'),
        createdAt: r.createdAt,
        expiresAt: r.expiresAt,
        current: false,
      }))
  }

  async revokeSession(userId: string, sessionId: string) {
    const res = await this.refreshRepo.update({ id: sessionId, userId, revokedAt: IsNull() }, { revokedAt: new Date() })
    if (!res.affected) throw new HttpException('Сессия не найдена или уже завершена', HttpStatus.NOT_FOUND)
    return { message: 'Сессия завершена' }
  }

  async register(dto: RegisterDto) {
    if (await this.users.findByLogin(dto.login)) throw new HttpException('Логин занят', HttpStatus.CONFLICT)
    if (await this.users.findByEmail(dto.email)) throw new HttpException('Email занят', HttpStatus.CONFLICT)
    const user = await this.users.create({
      login: dto.login,
      email: dto.email,
      passwordHash: bcrypt.hashSync(dto.password, 10),
      nickname: dto.nickname || dto.login,
    })
    return { user: this.sanitize(user), requiresTwoFactorSetup: false }
  }

  async login(req: any, dto: LoginDto) {
    const user = await this.users.findByLogin(dto.login)
    if (!user || !user.passwordHash || !bcrypt.compareSync(dto.password, user.passwordHash)) {
      throw new HttpException('Неверный логин или пароль', HttpStatus.UNAUTHORIZED)
    }
    if (user.isTwoFactorEnabled) {
      const tempToken = this.jwt.sign({ sub: user.id, purpose: '2fa' }, { expiresIn: '5m' })
      return { requiresTwoFactor: true, tempToken }
    }
    const tokens = this.sign(req, user)
    return { ...tokens, user: this.sanitize(user) }
  }

  async setup2fa(userId: string) {
    const user = await this.users.findById(userId)
    if (!user) throw new HttpException('Не авторизован', HttpStatus.UNAUTHORIZED)
    const secret = speakeasy.generateSecret({ name: `MAXandra:${user.login}`, length: 20 })
    return { secret: secret.base32, otpauthUrl: secret.otpauth_url }
  }

  async qr(url: string) {
    if (!url) throw new HttpException('url required', HttpStatus.BAD_REQUEST)
    return { qr: await qrcode.toDataURL(url) }
  }

  async enable2fa(userId: string, secret: string, code: string) {
    const user = await this.users.findById(userId)
    if (!user) throw new HttpException('Не авторизован', HttpStatus.UNAUTHORIZED)
    const ok = speakeasy.totp.verify({ secret, encoding: 'base32', token: code, window: 1 })
    if (!ok) throw new HttpException('Неверный код', HttpStatus.BAD_REQUEST)
    user.twoFactorSecret = encrypt(secret)
    user.isTwoFactorEnabled = true
    user.twoFactorRecoveryCodes = Array.from({ length: 10 }, () => bcrypt.hashSync(Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10), 10))
    await this.users.save(user)
    return { message: '2FA включена' }
  }

  async validate2fa(req: any, dto: TwoFactorValidateDto) {
    let payload: any
    try { payload = this.jwt.verify(dto.tempToken) } catch { throw new HttpException('tempToken истёк, войдите заново', HttpStatus.UNAUTHORIZED) }
    if (payload.purpose !== '2fa') throw new HttpException('Неверный токен', HttpStatus.UNAUTHORIZED)
    const user = await this.users.findById(payload.sub)
    if (!user || !user.twoFactorSecret) throw new HttpException('2FA не настроена', HttpStatus.BAD_REQUEST)
    if (!speakeasy.totp.verify({ secret: decrypt(user.twoFactorSecret), encoding: 'base32', token: dto.code, window: 1 })) {
      throw new HttpException('Неверный код', HttpStatus.BAD_REQUEST)
    }
    const tokens = this.sign(req, user)
    return { ...tokens, user: this.sanitize(user) }
  }

  async disable2fa(userId: string, code: string) {
    const user = await this.users.findById(userId)
    if (!user?.twoFactorSecret) throw new HttpException('2FA не включена', HttpStatus.BAD_REQUEST)
    if (!speakeasy.totp.verify({ secret: decrypt(user.twoFactorSecret), encoding: 'base32', token: code, window: 1 })) {
      throw new HttpException('Неверный код', HttpStatus.BAD_REQUEST)
    }
    user.isTwoFactorEnabled = false
    user.twoFactorSecret = null
    user.twoFactorRecoveryCodes = null
    await this.users.save(user)
    return { message: '2FA отключена' }
  }

  async requestRecovery(email: string) {
    const user = await this.users.findByEmail(email)
    if (user && this.email.enabled) {
      const token = this.jwt.sign({ sub: user.id, purpose: '2fa-reset' }, { expiresIn: '15m' })
      const base = process.env.PUBLIC_URL || 'https://maxandra.ru'
      await this.email.send2faResetSafe(user.email, `${base}/2fa/reset?token=${token}`)
    }
    return { message: 'Если аккаунт с таким email существует, письмо отправлено' }
  }

  async reset2fa(token: string) {
    let payload: any
    try { payload = this.jwt.verify(token) } catch { throw new HttpException('Ссылка недействительна или истекла', HttpStatus.BAD_REQUEST) }
    if (payload.purpose !== '2fa-reset') throw new HttpException('Неверный токен', HttpStatus.BAD_REQUEST)
    const user = await this.users.findById(payload.sub)
    if (!user) throw new HttpException('Пользователь не найден', HttpStatus.NOT_FOUND)
    user.isTwoFactorEnabled = false
    user.twoFactorSecret = null
    user.twoFactorRecoveryCodes = null
    await this.users.save(user)
    // сброс второго фактора — чувствительная операция, все активные сессии отзываем
    await this.refreshRepo.update({ userId: user.id, revokedAt: IsNull() }, { revokedAt: new Date() })
    return { message: '2FA отключена' }
  }

  /** Находит действующий refresh-токен в БД (по хешу) — отозванные и просроченные не подходят. */
  private async findActiveRefreshToken(userId: string, refreshToken: string): Promise<RefreshToken | null> {
    const rows = await this.refreshRepo.find({ where: { userId, revokedAt: IsNull() }, order: { createdAt: 'DESC' }, take: 200 })
    for (const row of rows) {
      if (new Date(row.expiresAt).getTime() < Date.now()) continue
      try {
        if (bcrypt.compareSync(refreshToken, row.tokenHash)) return row
      } catch { void 0 }
    }
    return null
  }

  async refresh(req: any, refreshToken: string) {
    if (typeof refreshToken !== 'string' || !refreshToken) throw new HttpException('Недействительный refresh token', HttpStatus.UNAUTHORIZED)
    let payload: any
    try { payload = this.jwt.verify(refreshToken) } catch { throw new HttpException('Недействительный refresh token', HttpStatus.UNAUTHORIZED) }
    if (payload.type !== 'refresh') throw new HttpException('Недействительный refresh token', HttpStatus.UNAUTHORIZED)
    const user = await this.users.findById(payload.sub)
    if (!user) throw new HttpException('Пользователь не найден', HttpStatus.UNAUTHORIZED)
    const stored = await this.findActiveRefreshToken(user.id, refreshToken)
    if (!stored) throw new HttpException('Сессия завершена, войдите заново', HttpStatus.UNAUTHORIZED)
    // ротация: старый refresh становится недействительным
    await this.refreshRepo.update({ id: stored.id }, { revokedAt: new Date() })
    return this.sign(req, user)
  }

  async logout(req: any, refreshToken: string) {
    if (!refreshToken || typeof refreshToken !== 'string') return { message: 'ok' }
    try {
      const payload: any = this.jwt.verify(refreshToken)
      const stored = payload.type === 'refresh' ? await this.findActiveRefreshToken(payload.sub, refreshToken) : null
      // отзываем конкретную сессию, а не все устройства пользователя
      if (stored) await this.refreshRepo.update({ id: stored.id, userAgent: extractUserAgent(req), ip: extractIp(req) }, { revokedAt: new Date() })
    } catch { void 0 }
    return { message: 'Выход выполнен' }
  }
}
