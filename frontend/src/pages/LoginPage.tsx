import { FormEvent, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/useAuthStore'
import { rememberPreference } from '../lib/storage'
import { GlassButton, GlassInput } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'
import { Logo } from '../components/common/Logo'
import { GlassText } from '../components/common/GlassText'
import { LangSwitch } from '../components/common/LangSwitch'
import { RememberMe } from '../components/common/RememberMe'
import { Aurora } from '../components/common/Aurora'

export default function LoginPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const login = useAuthStore(s => s.login)
  const [loginVal, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [remember, setRemember] = useState(rememberPreference)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (!loginVal.trim() || !password) { setError(t('loginRequired')); return }
    setBusy(true)
    try {
      const res = await login(loginVal.trim(), password, remember)
      if (res.requiresTwoFactor) { nav('/2fa/verify', { replace: true }); return }
      nav('/chats', { replace: true })
    } catch (err: any) {
      setError(err?.response?.data?.message || t('invalidCredentials'))
    } finally { setBusy(false) }
  }

  return (
    <div className="app-shell liquid-shell">
    <Aurora />
      <div className="app-body auth-body">
        <form className="glass-panel modal auth-card" onSubmit={submit} style={{ width: 'min(420px,100%)' }}>
          <LangSwitch />
          <div className="col gap-6" style={{ alignItems: 'center', marginBottom: 18 }}>
            <Logo size={64} />
            <GlassText as="h1" className="page-title" style={{ fontSize: 26 }}>MAXandra</GlassText>
            <p className="page-sub">{t('login')}</p>
          </div>
          <div className="col gap-6">
            <GlassInput label={t('username')} value={loginVal} onChange={e => setLogin(e.target.value)} autoComplete="username" autoFocus />
            <div className="row gap-6">
              <GlassInput label={t('password')} type={show ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" />
              <button type="button" className="glass-btn" style={{ padding: '10px 12px', marginTop: 20 }} onClick={() => setShow(v => !v)} aria-label="toggle password">
                <Icon name={show ? 'eye' : 'eyeOff'} />
              </button>
            </div>
          </div>
          <RememberMe
            checked={remember}
            onChange={setRemember}
            label={t('rememberMe')}
            hint={remember ? t('rememberMeHint') : t('rememberMeOff')}
          />
          {error && <div className="text-faint" style={{ color: 'var(--danger)', marginTop: 10 }}>{error}</div>}
          <GlassButton type="submit" variant="primary" loading={busy} style={{ marginTop: 16, width: '100%' }}>{t('loginBtn')}</GlassButton>
          <p className="text-sm" style={{ textAlign: 'center', marginTop: 14, marginBottom: 0 }}>
            {t('noAccount')} <Link className="tap-target" to="/register">{t('register')}</Link>
          </p>
        </form>
      </div>
    </div>
  )
}
