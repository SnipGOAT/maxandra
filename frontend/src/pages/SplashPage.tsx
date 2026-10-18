import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useI18n } from '../i18n'
import { Logo } from '../components/common/Logo'
import { GlassText } from '../components/common/GlassText'
import { onSessionExpired, usersApi } from '../lib/api'
import { hasSession } from '../lib/storage'
import { getSocketAsync } from '../lib/socket'
import { Aurora } from '../components/common/Aurora'

/** сколько минимум живёт заставка, чтобы анимация не мигала */
const MIN_SPLASH_MS = 2000
/** сколько ждём проверку сессии, прежде чем отпустить без неё */
const CHECK_TIMEOUT_MS = 5000
/** длительность плавного ухода заставки */
const LEAVE_MS = 340

const sleep = (ms: number) => new Promise<void>(res => setTimeout(res, ms))

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(fallback), ms)
    promise.then(
      v => { clearTimeout(timer); resolve(v) },
      () => { clearTimeout(timer); resolve(fallback) },
    )
  })
}

/**
 * Стартовый экран мессенджера: логотип проявляется из света, появляется
 * название MAXandra, под ним — кружок загрузки и «Подключаемся…».
 *
 * Дальше решаем, куда идти:
 *  • на устройстве есть сохранённый вход (и нажата «Запомнить меня») → чаты;
 *  • входа нет → страница входа.
 */
export default function SplashPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const [dots, setDots] = useState(1)
  const [leaving, setLeaving] = useState(false)
  const expiredRef = useRef(false)

  // истёкшую сессию обрабатывает lib/api (чистит хранилище и уведомляет) —
  // здесь только реагируем на это, не дублируя политику
  useEffect(() => onSessionExpired(() => { expiredRef.current = true }), [])

  useEffect(() => {
    // «Подключаемся», «Подключаемся…», «Подключаемся…» — точки появляются по очереди
    const dotsTimer = window.setInterval(() => setDots(d => (d % 3) + 1), 420)

    let cancelled = false
    const timers: number[] = []

    const resolveTarget = async (): Promise<string> => {
      if (!hasSession()) return '/login'
      try {
        await usersApi.me()
        return '/chats'
      } catch (err: any) {
        const status = err?.response?.status
        if (status === 401 || status === 403) return '/login'
        // сети нет или сервер не ответил: вход сохранён, страницы сами повторят запрос
        return '/chats'
      }
    }

    const run = async () => {
      const startedAt = Date.now()
      const target = await withTimeout(resolveTarget(), CHECK_TIMEOUT_MS, hasSession() ? '/chats' : '/login')
      // если сессия уже признана недействительной — не задерживаем пользователя
      const wait = expiredRef.current ? 0 : MIN_SPLASH_MS - (Date.now() - startedAt)
      // заставка не исчезает раньше, чем отыграет анимация
      if (wait > 0) await sleep(wait)
      if (cancelled) return
      if (target === '/chats') void getSocketAsync().catch(() => {})
      setLeaving(true)
      timers.push(window.setTimeout(() => {
        if (!cancelled) nav(target, { replace: true })
      }, LEAVE_MS))
    }

    void run()

    return () => {
      cancelled = true
      window.clearInterval(dotsTimer)
      timers.forEach(window.clearTimeout)
    }
  }, [nav])

  return (
    <div className={`app-shell liquid-shell splash ${leaving ? 'leaving' : ''}`} aria-busy="true">
    <Aurora />
      <div className="splash-stage">
        <div className="splash-logo">
          <span className="splash-orb" aria-hidden="true" />
          <Logo size={132} />
        </div>
        <GlassText as="h1" className="splash-title">MAXandra</GlassText>
        <div className="splash-loader" aria-hidden="true">
          <svg viewBox="0 0 50 50" className="splash-spinner">
            <circle className="splash-track" cx="25" cy="25" r="20" />
            <circle className="splash-arc" cx="25" cy="25" r="20" />
          </svg>
        </div>
        <p className="splash-status">
          {t('connecting')}
          <span className="splash-dots" aria-hidden="true">{'.'.repeat(dots)}</span>
        </p>
      </div>
    </div>
  )
}
