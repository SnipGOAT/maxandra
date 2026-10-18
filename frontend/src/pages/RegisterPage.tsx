import { FormEvent, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useI18n } from '../i18n'
import { authApi } from '../lib/api'
import { rememberPreference } from '../lib/storage'
import { GlassButton, GlassInput } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'
import { Logo } from '../components/common/Logo'
import { GlassText } from '../components/common/GlassText'
import { LangSwitch } from '../components/common/LangSwitch'
import { RememberMe } from '../components/common/RememberMe'
import { useAuthStore } from '../store/useAuthStore'
import { Aurora } from '../components/common/Aurora'

export default function RegisterPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const [form, setForm] = useState({ login: '', nickname: '', email: '', password: '', confirm: '' })
  const [error, setError] = useState('')
  const [offer, setOffer] = useState<null | { login: string; password: string }>(null)
  const [remember, setRemember] = useState(rememberPreference)
  const [busy, setBusy] = useState(false)

  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }))
  const valid = /^[a-zA-Z0-9_]{3,20}$/.test(form.login) && form.email.includes('@') && form.password.length >= 8 && form.password === form.confirm

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (!valid) { setError(t('error')); return }
    setBusy(true)
    try {
      await authApi.register({ login: form.login, nickname: form.nickname || undefined, email: form.email, password: form.password })
      setOffer({ login: form.login, password: form.password })
    } catch (err: any) {
      setError(err?.response?.data?.message || t('error'))
    } finally { setBusy(false) }
  }

  const proceed = async (setup: boolean) => {
    if (!offer) return
    setBusy(true)
    try {
      // стор сам решит, куда положить сессию: запомнить на устройстве или только на эту сессию
      const res = await useAuthStore.getState().login(offer.login, offer.password, remember)
      if (res.requiresTwoFactor) { nav('/2fa/verify', { replace: true }); return }
      nav(setup ? '/2fa/setup' : '/chats', { replace: true })
    } catch (err: any) {
      setError(err?.response?.data?.message || t('error'))
    } finally { setBusy(false) }
  }

  if (offer) {
    return (
      <div className="app-shell liquid-shell">
      <Aurora />
        <div className="app-body auth-body">
          <div className="glass-panel modal auth-card" style={{ width: 'min(440px, 100%)' }}>
            <h1 className="page-title" style={{ fontSize: 22 }}>{t('twoFactorEnableOfferTitle')}</h1>
            <p className="text-sm">{t('twoFactorEnableOfferText')}</p>
            <div className="row gap-6" style={{ marginTop: 16 }}>
              <GlassButton variant="primary" onClick={() => proceed(true)} style={{ flex: 1 }}>{t('twoFactorEnable')}</GlassButton>
              <GlassButton onClick={() => proceed(false)} style={{ flex: 1 }}>{t('twoFactorSkip')}</GlassButton>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="app-shell liquid-shell">
    <Aurora />
      <div className="app-body auth-body">
        <form className="glass-panel modal auth-card" onSubmit={submit} style={{ width: 'min(440px,100%)' }}>
          <LangSwitch />
          <div className="col gap-6" style={{ alignItems: 'center', marginBottom: 18 }}>
            <Logo size={56} />
            <GlassText as="h1" className="page-title" style={{ fontSize: 23 }}>{t('register')} MAXandra</GlassText>
          </div>
          <div className="col gap-6">
            <GlassInput label={t('username')} value={form.login} onChange={e => set('login', e.target.value)} placeholder="anna_2026" autoFocus />
            <GlassInput label={`${t('nickname')} (${t('twoFactorSkip')})`} value={form.nickname} onChange={e => set('nickname', e.target.value)} />
            <GlassInput label={t('email')} type="email" value={form.email} onChange={e => set('email', e.target.value)} placeholder="anna@example.com" />
            <GlassInput label={t('password')} type="password" value={form.password} onChange={e => set('password', e.target.value)} />
            <GlassInput label={t('confirmPassword')} type="password" value={form.confirm} onChange={e => set('confirm', e.target.value)} error={form.confirm && form.confirm !== form.password ? '✗' : undefined} />
          </div>
          <RememberMe
            checked={remember}
            onChange={setRemember}
            label={t('rememberMe')}
            hint={remember ? t('rememberMeHint') : t('rememberMeOff')}
          />
          {error && <div className="text-faint" style={{ color: 'var(--danger)', marginTop: 10 }}>{error}</div>}
          <GlassButton type="submit" variant="primary" loading={busy} style={{ marginTop: 16, width: '100%' }}>{t('registerBtn')}</GlassButton>
          <p className="text-sm" style={{ textAlign: 'center', marginTop: 14, marginBottom: 0 }}>
            {t('haveAccount')} <Link className="tap-target" to="/login">{t('login')}</Link>
          </p>
        </form>
      </div>
    </div>
  )
}
