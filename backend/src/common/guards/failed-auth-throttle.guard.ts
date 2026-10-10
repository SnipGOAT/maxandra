import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common'
import { ThrottlerException } from '@nestjs/throttler'

const WINDOW_MS = Number(process.env.AUTH_THROTTLE_WINDOW_MS || 60000)
const MAX_FAILURES = Number(process.env.AUTH_THROTTLE_LIMIT || 10)

/**
 * Считает только НЕУДАЧНЫЕ попытки (ответ 4xx/5xx): успешный вход сбрасывает счётчик,
 * поэтому легитимный пользователь не блокируется, а перебор пароля — да.
 */
@Injectable()
export class FailedAuthThrottleGuard implements CanActivate {
  private hits = new Map<string, { count: number; resetAt: number }>()

  constructor() {
    const timer = setInterval(() => this.prune(), WINDOW_MS)
    timer.unref?.()
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (MAX_FAILURES <= 0) return true
    const http = context.switchToHttp()
    const res = http.getResponse()
    if (!res?.once) return true

    const key = this.keyFor(http)
    const bucket = this.hits.get(key)
    if (bucket && bucket.resetAt > Date.now() && bucket.count >= MAX_FAILURES) {
      const retry = Math.max(1, Math.ceil((bucket.resetAt - Date.now()) / 1000))
      res.header?.('Retry-After', retry)
      throw new ThrottlerException(`Слишком много неудачных попыток. Повторите через ${retry} с.`)
    }

    let settled = false
    const onDone = () => {
      if (settled) return
      settled = true
      if ((res.statusCode || 0) >= 400) this.fail(key)
      else this.hits.delete(key)
    }
    res.once('finish', onDone)
    res.once('close', onDone)
    return true
  }

  private keyFor(http: any): string {
    const req = http.getRequest()
    const route = `${http.getClass?.().name || 'route'}.${http.getHandler?.().name || 'handler'}`
    const ip = req.ip || req.socket?.remoteAddress || 'unknown'
    const body = req.body || {}
    const who = String(body.login || body.email || body.tempToken || body.token || '')
    return `${route}|${ip}|${who.slice(0, 64)}`
  }

  private fail(key: string) {
    const now = Date.now()
    const bucket = this.hits.get(key)
    if (!bucket || bucket.resetAt <= now) this.hits.set(key, { count: 1, resetAt: now + WINDOW_MS })
    else bucket.count += 1
  }

  private prune() {
    const now = Date.now()
    for (const [key, bucket] of this.hits) if (bucket.resetAt <= now) this.hits.delete(key)
  }
}
