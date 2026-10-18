import { FormEvent, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useI18n, availableLangs } from '../i18n'
import { useAuthStore } from '../store/useAuthStore'
import { useThemeStore } from '../store/useThemeStore'
import { rememberPreference } from '../lib/storage'
import { GlassButton, GlassInput } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'
import { Logo } from '../components/common/Logo'
import { Aurora } from '../components/common/Aurora'
import { GlassText } from '../components/common/GlassText'
import { LangSwitch } from '../components/common/LangSwitch'
import { THEMES } from '../lib/themes'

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
    if (!loginVal.trim() || !password) {
      setError(t('loginRequired'))
      return
    }
    setBusy(true)
    try {
      const res = await login(loginVal.trim(), password, remember)
      if (res.requiresTwoFactor) {
        nav('/2fa/verify', { replace: true })
        return
      }
      nav('/chats', { replace: true })
    } catch (err: any) {
      setError(err?.response?.data?.message || t('invalidCredentials'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="app-shell">
      <Aurora />
      <div className="app-body auth-body">
        <form
          className="glass-panel auth-card"
          onSubmit={submit}
        >
          <LangSwitch />

          <div className="col gap-12" style={{ alignItems: 'center' }}>
            <Logo size={80} />
            <GlassText as="h1" className="page-title" style={{ fontSize: 28 }}>
              MAXandra
            </GlassText>
            <p className="page-sub">{t('login')}</p>
          </div>

          <div className="col gap-12">
            <GlassInput
              label={t('username')}
              value={loginVal}
              onChange={e => setLogin(e.target.value)}
              autoComplete="username"
              autoFocus
            />
            <div className="row gap-6">
              <GlassInput
                label={t('password')}
                type={show ? 'text' : 'password'}
                value={password}
                onChange={e => setPassword(e.target.value)}
                autoComplete="current-password"
              />
              <button
                type="button"
                className="glass-btn icon-btn"
                style={{ marginTop: 20 }}
                onClick={() => setShow(v => !v)}
                aria-label="toggle password"
              >
                <Icon name={show ? 'eyeOff' : 'eye'} size={18} />
              </button>
            </div>
          </div>

          <label className="row gap-6" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={remember}
              onChange={e => setRemember(e.target.checked)}
              style={{ width: 16, height: 16, cursor: 'pointer' }}
            />
            <span className="text-sm">{t('rememberMe')}</span>
          </label>

          {error && (
            <div className="text-faint" style={{ color: 'var(--danger)' }}>
              {error}
            </div>
          )}

          <GlassButton type="submit" variant="primary" loading={busy} style={{ width: '100%' }}>
            {t('loginBtn')}
          </GlassButton>

          <p className="text-sm" style={{ textAlign: 'center' }}>
            {t('noAccount')}{' '}
            <Link className="tap-target" to="/register">
              {t('register')}
            </Link>
          </p>

          <div className="row gap-6" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
            {THEMES.filter(t => t !== 'system').map(themeName => (
              <button
                key={themeName}
                type="button"
                className="glass-btn icon-btn"
                onClick={() => useThemeStore.getState().setTheme(themeName)}
                aria-label={themeName}
              >
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    background: themeName === 'dark' ? '#04141a' :
                      themeName === 'light' ? '#e6f4f5' :
                      themeName === 'violet' ? '#120a20' :
                      themeName === 'mint' ? '#05170f' :
                      themeName === 'amber' ? '#1a1006' : '#04141a',
                  }}
                />
              </button>
            ))}
          </div>
        </form>
      </div>
    </div>
  )
}
