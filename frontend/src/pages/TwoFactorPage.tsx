import { FormEvent, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/useAuthStore'
import { GlassButton } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'
import { Logo } from '../components/common/Logo'
import { Aurora } from '../components/common/Aurora'

function CodeInput({ value, onChange, length = 6 }: { value: string; onChange: (v: string) => void; length?: number }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { ref.current?.focus() }, [])
  return (
    <input
      ref={ref}
      className="glass-input"
      style={{ letterSpacing: value ? '0.6em' : 'normal', textAlign: 'center', fontSize: 24, fontWeight: 700, padding: '14px 10px' }}
      inputMode="numeric"
      maxLength={length}
      value={value}
      onChange={e => onChange(e.target.value.replace(/\D/g, '').slice(0, length))}
      placeholder="••••••"
    />
  )
}

export default function TwoFactorPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const verify2fa = useAuthStore(s => s.verify2fa)
  const pendingRemember = useAuthStore(s => s.pendingRemember)
  const tempToken = useAuthStore(s => s.tempToken)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { if (!tempToken) nav('/login', { replace: true }) }, [tempToken])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (code.length !== 6) return
    setBusy(true)
    setError('')
    try {
      // выбор «Запомнить меня» сделан на странице входа и сохранён до ввода кода
      await verify2fa(code, pendingRemember)
      nav('/chats', { replace: true })
    } catch (err: any) {
      setError(err?.response?.data?.message || t('twoFactorInvalid'))
    } finally { setBusy(false) }
  }

  return (
    <div className="app-shell liquid-shell">
    <Aurora />
      <div className="app-body" style={{ alignItems: 'center', justifyContent: 'center', padding: 20 }}>
        <form className="glass-panel modal" onSubmit={submit} style={{ width: 'min(420px,100%)' }}>
          <div className="col gap-6" style={{ alignItems: 'center', marginBottom: 16 }}>
            <Logo size={56} animated={false} />
            <h1 className="page-title" style={{ fontSize: 21 }}>{t('twoFactor')}</h1>
          </div>
          <CodeInput value={code} onChange={setCode} />
          {error && <div className="text-faint" style={{ color: 'var(--danger)', marginTop: 10, textAlign: 'center' }}>{error}</div>}
          <GlassButton type="submit" variant="primary" loading={busy} disabled={code.length !== 6} style={{ marginTop: 14, width: '100%' }}>{t('verify')}</GlassButton>
          <div className="row gap-6" style={{ marginTop: 14 }}>
            <Link to="/login" className="text-sm tap-target">← {t('login')}</Link>
            <span className="spacer" />
            <Link to="/2fa/recovery" className="text-sm tap-target">{t('recoveryForget')}</Link>
          </div>
        </form>
      </div>
    </div>
  )
}

export function TwoFactorSetupPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const [secret, setSecret] = useState<{ secret: string; otpauthUrl: string } | null>(null)
  const [qr, setQr] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const start = async () => {
    const { data } = await import('../lib/api').then(m => m.authApi.setup2fa())
    setSecret(data)
    const { data: q } = await import('../lib/api').then(m => m.authApi.qr(data.otpauthUrl))
    setQr(q.qr)
  }

  useEffect(() => { start().catch(() => setError(t('error'))) }, [])

  const enable = async (e: FormEvent) => {
    e.preventDefault()
    if (!secret || code.length !== 6) return
    setBusy(true)
    try {
      await import('../lib/api').then(m => m.authApi.enable2fa({ secret: secret.secret, code }))
      await useAuthStore.getState().logout().catch(() => {})
      nav('/login', { replace: true })
    } catch (err: any) {
      setError(err?.response?.data?.message || t('twoFactorInvalid'))
    } finally { setBusy(false) }
  }

  return (
    <div className="app-shell liquid-shell">
    <Aurora />
      <div className="app-body" style={{ alignItems: 'center', justifyContent: 'center', padding: 20 }}>
        <form className="glass-panel modal" onSubmit={enable} style={{ width: 'min(460px,100%)' }}>
          <div className="row gap-6" style={{ marginBottom: 14 }}>
            <button type="button" className="glass-btn" style={{ padding: 10 }} onClick={() => nav(-1)} aria-label="back"><Icon name="arrowLeft" /></button>
            <h1 className="page-title">{t('twoFactorSetup')}</h1>
          </div>
          {secret && (
            <div className="col gap-6" style={{ alignItems: 'center' }}>
              {qr && <img src={qr} width={180} height={180} alt="QR" style={{ borderRadius: 16, background: '#fff' }} />}
              <p className="text-sm" style={{ textAlign: 'center' }}>{t('twoFactorScan')}</p>
              <button type="button" className="text-sm row gap-6" onClick={() => navigator.clipboard?.writeText(secret.secret)}>
                <Icon name="copy" size={16} /> {t('copySecret')}
              </button>
              <CodeInput value={code} onChange={setCode} />
            </div>
          )}
          {error && <div className="text-faint" style={{ color: 'var(--danger)', marginTop: 10, textAlign: 'center' }}>{error}</div>}
          <GlassButton type="submit" variant="primary" loading={busy} disabled={code.length !== 6} style={{ marginTop: 14, width: '100%' }}>{t('twoFactorEnable')}</GlassButton>
        </form>
      </div>
    </div>
  )
}

export function TwoFactorRecoveryPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await import('../lib/api').then(m => m.authApi.recovery(email))
      setSent(true)
      setTimeout(() => nav('/login', { replace: true }), 2500)
    } finally { setBusy(false) }
  }

  return (
    <div className="app-shell liquid-shell">
    <Aurora />
      <div className="app-body" style={{ alignItems: 'center', justifyContent: 'center', padding: 20 }}>
        <form className="glass-panel modal" onSubmit={submit} style={{ width: 'min(440px,100%)' }}>
          <h1 className="page-title" style={{ fontSize: 21 }}>{t('recoveryTitle')}</h1>
          <p className="text-sm">{t('recoveryText')}</p>
          <label className="col gap-6" style={{ marginTop: 14 }}>
            <span className="text-sm">{t('email')}</span>
            <input className="glass-input" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="anna@example.com" required />
          </label>
          {sent && <div className="badge" style={{ marginTop: 12 }}>{t('recoverySent')}</div>}
          <GlassButton type="submit" variant="primary" loading={busy} style={{ marginTop: 14, width: '100%' }}>{t('emailResend')}</GlassButton>
          <div className="row" style={{ marginTop: 14 }}><Link to="/login" className="text-sm tap-target">← {t('login')}</Link></div>
        </form>
      </div>
    </div>
  )
}

export function TwoFactorResetPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const [status, setStatus] = useState<'working' | 'done' | 'error'>('working')
  const [message, setMessage] = useState('')

  useEffect(() => {
    const token = params.get('token')
    if (!token) { setStatus('error'); setMessage(t('resetInvalid')); return }
    import('../lib/api').then(m => m.authApi.reset(token))
      .then(r => { setStatus('done'); setMessage(r.data.message || t('resetDone')); setTimeout(() => nav('/login', { replace: true }), 2200) })
      .catch(err => { setStatus('error'); setMessage(err?.response?.data?.message || t('resetInvalid')) })
  }, [])

  return (
    <div className="app-shell liquid-shell">
    <Aurora />
      <div className="app-body" style={{ alignItems: 'center', justifyContent: 'center', padding: 20 }}>
        <div className="glass-panel modal" style={{ width: 'min(440px,100%)', textAlign: 'center' }}>
          <Logo size={52} animated={false} />
          <h1 className="page-title" style={{ marginTop: 12, fontSize: 21 }}>{status === 'done' ? 'MAXandra' : t('recoveryTitle')}</h1>
          <p className="text-sm">{message}</p>
          {status === 'error' && <GlassButton variant="primary" style={{ marginTop: 14 }} onClick={() => nav('/login', { replace: true })}>{t('login')}</GlassButton>}
        </div>
      </div>
    </div>
  )
}
