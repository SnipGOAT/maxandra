import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useI18n, availableLangs, type TKey } from '../i18n'
import { useAuthStore } from '../store/useAuthStore'
import { useThemeStore } from '../store/useThemeStore'
import { THEMES, type ThemeName } from '../lib/themes'
import { authApi } from '../lib/api'
import { resetSocket } from '../lib/socket'
import { GlassAvatar, GlassButton, GlassInput, Modal } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'
import { Logo } from '../components/common/Logo'
import { GlassText } from '../components/common/GlassText'
import { usePushNotifications } from '../hooks/usePushNotifications'

const THEME_LABEL: Record<ThemeName, TKey> = {
  dark: 'themeDark',
  light: 'themeLight',
  violet: 'themeViolet',
  mint: 'themeMint',
  amber: 'themeAmber',
  system: 'themeSystem',
}

export default function SettingsPage() {
  const { t, lang, setLang } = useI18n()
  const nav = useNavigate()
  const user = useAuthStore(s => s.user)
  const theme = useThemeStore(s => s.theme)
  const setTheme = useThemeStore(s => s.setTheme)
  const push = usePushNotifications()
  const [disableOpen, setDisableOpen] = useState(false)
  const [code, setCode] = useState('')
  const [msg, setMsg] = useState('')

  const row = (icon: string, label: string, onClick: () => void, right?: React.ReactNode) => (
    <div className="chat-item" onClick={onClick}>
      <span style={{ width: 38, display: 'inline-flex', justifyContent: 'center' }}><Icon name={icon} /></span>
      <div className="meta"><div className="name" style={{ fontWeight: 500, fontSize: 14 }}>{label}</div></div>
      {right}
      <Icon name="arrowLeft" size={16} className="text-faint" />
    </div>
  )

  return (
    <div className="page">
      <div className="glass-panel page-head"><h1 className="page-title">{t('settings')}</h1></div>
      <div className="scroll" style={{ padding: 14 }}>
        <div className="glass-panel" style={{ padding: 10 }}>
          <div className="chat-item" onClick={() => nav('/profile')}>
            <GlassAvatar src={user?.avatarUrl} name={user?.nickname || user?.login} size={46} />
            <div className="meta"><div className="name">{user?.nickname || user?.login}</div><div className="preview">@{user?.login}</div></div>
            <Icon name="arrowLeft" size={16} className="text-faint" />
          </div>
        </div>

        <div className="glass-panel" style={{ padding: 10, marginTop: 12 }}>
          <h2 className="page-title" style={{ fontSize: 14, padding: '8px 10px 4px' }}>{t('settingsSecurity')}</h2>
          {!user?.isTwoFactorEnabled
            ? row('shield', t('twoFactorEnable'), () => nav('/2fa/setup'))
            : row('shield', t('twoFactor'), () => setDisableOpen(true), <span className="badge">ON</span>)}
        </div>

        <div className="glass-panel" style={{ padding: 10, marginTop: 12 }}>
          <h2 className="page-title" style={{ fontSize: 14, padding: '8px 10px 4px' }}>{t('settingsNotifications')}</h2>
          {push.state === 'granted'
            ? row('bell', t('disablePush'), () => push.disable(), <span className="badge" style={{ color: 'var(--success)' }}>{t('pushEnabled')}</span>)
            : row('bell', t('enablePush'), () => push.enable(), push.state === 'denied' ? <span className="text-faint">{t('pushBlocked')}</span> : undefined)}
        </div>

        <div className="glass-panel" style={{ padding: 10, marginTop: 12 }}>
          <h2 className="page-title" style={{ fontSize: 14, padding: '8px 10px 4px' }}>{t('settingsTheme')}</h2>
          <div className="theme-grid">
            {THEMES.map(th => (
              <button
                key={th}
                className={`glass-btn theme-card ${theme === th ? 'primary' : ''}`}
                onClick={() => setTheme(th)}
                aria-pressed={theme === th}
              >
                {th === 'system'
                  ? <span className="theme-card-icon"><Icon name="settings" size={20} /></span>
                  : <Logo size={30} theme={th} animated={false} />}
                <span>{t(THEME_LABEL[th])}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="glass-panel" style={{ padding: 10, marginTop: 12 }}>
          <h2 className="page-title" style={{ fontSize: 14, padding: '8px 10px 4px' }}>{t('settingsLanguage')}</h2>
          <div className="row gap-6" style={{ padding: '6px 10px 10px' }}>
            {availableLangs.map(l => (
              <button key={l.code} className={`glass-btn ${lang === l.code ? 'primary' : ''}`} style={{ padding: '8px 14px', fontSize: 13 }} onClick={() => setLang(l.code)}>
                <Icon name="globe" size={15} /> {l.label}
              </button>
            ))}
          </div>
        </div>

        <div className="glass-panel" style={{ padding: 10, marginTop: 12 }}>
          <GlassButton variant="danger" style={{ width: '100%' }} onClick={async () => { resetSocket(); await useAuthStore.getState().logout(); nav('/login', { replace: true }) }}>
            <Icon name="logout" size={16} /> {t('settingsLogout')}
          </GlassButton>
        </div>
        <p className="text-faint" style={{ textAlign: 'center', padding: '16px 0 26px' }}>
          <GlassText as="span" style={{ fontSize: 12 }}>MAXandra</GlassText> v1.0
        </p>
      </div>

      {disableOpen && (
        <Modal title={t('twoFactor')} onClose={() => setDisableOpen(false)}>
          <p className="text-sm">{t('twoFactorCode')}</p>
          <GlassInput value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" placeholder="••••••" style={{ marginTop: 10, letterSpacing: '0.4em' }} />
          {msg && <p className="text-faint" style={{ color: msg.includes('✓') ? 'var(--success)' : 'var(--danger)' }}>{msg}</p>}
          <div className="row gap-6" style={{ marginTop: 14 }}>
            <GlassButton variant="danger" style={{ flex: 1 }} disabled={code.length !== 6} onClick={async () => {
              try { await authApi.disable2fa(code); setMsg(t('twoFactorDisabled') + ' ✓'); useAuthStore.getState().init(); setTimeout(() => setDisableOpen(false), 1200) }
              catch (e: any) { setMsg(e?.response?.data?.message || t('twoFactorInvalid')) }
            }}>{t('twoFactorDisable2fa')}</GlassButton>
            <GlassButton style={{ flex: 1 }} onClick={() => setDisableOpen(false)}>{t('cancel')}</GlassButton>
          </div>
        </Modal>
      )}
    </div>
  )
}
