import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useI18n, type TKey } from '../i18n'
import { useAuthStore } from '../store/useAuthStore'
import { useThemeStore } from '../store/useThemeStore'
import { useSettingsStore, type AutoDownload, type PrivacyLevel } from '../store/useSettingsStore'
import { THEMES, type ThemeName } from '../lib/themes'
import { authApi, usersApi } from '../lib/api'
import { resetSocket } from '../lib/socket'
import { GlassAvatar, GlassButton, GlassInput, GlassPanel, Modal } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'
import { Logo } from '../components/common/Logo'
import { GlassText } from '../components/common/GlassText'
import { cn } from '../lib/utils'
import { usePushNotifications } from '../hooks/usePushNotifications'
import { detectSystem, platformLabel } from '../lib/platform'

const THEME_LABEL: Record<ThemeName, TKey> = {
  dark: 'themeDark',
  light: 'themeLight',
  violet: 'themeViolet',
  mint: 'themeMint',
  amber: 'themeAmber',
  system: 'themeSystem',
}

const PRIVACY_LABEL: Record<PrivacyLevel, string> = { everyone: 'Все', contacts: 'Контакты', nobody: 'Никто' }
const DOWNLOAD_LABEL: Record<AutoDownload, string> = { always: 'Всегда', wifi: 'Только по Wi-Fi', never: 'Никогда' }
const FONT_LABEL = { small: 'Маленький', medium: 'Средний', large: 'Большой' }

function GlassFluiditySlider({ value, onChange, t }: { value: number; onChange: (v: number) => void; t: (key: TKey) => string }) {
  return (
    <div className="settings-toggle" style={{ padding: '11px 12px' }}>
      <div>
        <div className="label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{t('settingsGlass')}</span>
          <span style={{ fontSize: 11, color: 'var(--text-faint)' }}>{Math.round(value * 100)}%</span>
        </div>
        <div className="desc">{t('settingsGlassDesc')}</div>
      </div>
      <input
        type="range"
        min="0"
        max="1"
        step="0.01"
        value={value}
        onChange={e => onChange(parseFloat(e.target.value))}
        style={{
          width: 140,
          height: 6,
          borderRadius: 3,
          background: 'rgba(255,255,255,0.15)',
          border: 'none',
          outline: 'none',
          cursor: 'pointer',
          appearance: 'none',
          marginLeft: 12,
        }}
      />
    </div>
  )
}

function SettingsToggle({ label, desc, value, onChange }: { label: string; desc?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="settings-toggle" onClick={() => onChange(!value)}>
      <div>
        <div className="label">{label}</div>
        {desc && <div className="desc">{desc}</div>}
      </div>
      <div className={cn('toggle-switch', value && 'active')} />
    </div>
  )
}

function PrivacySelect({ label, value, onChange }: { label: string; value: PrivacyLevel; onChange: (v: PrivacyLevel) => void }) {
  const [open, setOpen] = useState(false)
  const labels: Record<PrivacyLevel, string> = { everyone: 'Все', contacts: 'Контакты', nobody: 'Никто' }
  return (
    <div className="settings-toggle" onClick={() => setOpen(true)}>
      <div className="label">{label}</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{labels[value]}</span>
        <Icon name="chevronRight" size={14} />
      </div>
      {open && (
        <Modal title={label} onClose={() => setOpen(false)}>
          <div className="col" style={{ gap: 6 }}>
            {(Object.keys(labels) as PrivacyLevel[]).map(k => (
              <button key={k} className={`chat-item ${value === k ? 'active' : ''}`} onClick={() => { onChange(k); setOpen(false) }}>
                <span style={{ flex: 1 }}>{labels[k]}</span>
                {value === k && <Icon name="check" size={16} style={{ color: 'var(--accent)' }} />}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  )
}

export default function SettingsPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const user = useAuthStore(s => s.user)
  const theme = useThemeStore(s => s.theme)
  const setTheme = useThemeStore(s => s.setTheme)
  const push = usePushNotifications()
  const settings = useSettingsStore(s => s.settings)
  const updateSettings = useSettingsStore(s => s.update)
  const loadSettings = useSettingsStore(s => s.load)
  const glassFluidity = useSettingsStore(s => s.settings.glassFluidity)
  const dnd = useSettingsStore(s => s.settings.dnd)
  const [disableOpen, setDisableOpen] = useState(false)
  const [code, setCode] = useState('')
  const [msg, setMsg] = useState('')
  const [sessionCount, setSessionCount] = useState(0)
  const [fontOpen, setFontOpen] = useState(false)
  const [downloadOpen, setDownloadOpen] = useState(false)

  const system = detectSystem()

  useEffect(() => {
    authApi.sessions().then(r => setSessionCount((r.data || []).length)).catch(() => setSessionCount(0))
  }, [])

  useEffect(() => {
    // настройки с бэкенда применяются сразу после загрузки профиля
    if (user?.settings) loadSettings(user.settings)
  }, [user?.settings, loadSettings])

  useEffect(() => {
    document.documentElement.style.setProperty('--glass-fluidity', String(glassFluidity))
  }, [glassFluidity])

  useEffect(() => {
    document.documentElement.style.setProperty('--accent', settings.accentColor)
  }, [settings.accentColor])

  useEffect(() => {
    document.documentElement.style.setProperty('--chat-wallpaper', settings.chatWallpaper || '')
  }, [settings.chatWallpaper])

  const row = (icon: string, label: string, onClick: () => void, right?: React.ReactNode) => (
    <div className="chat-item" onClick={onClick}>
      <span style={{ width: 38, display: 'inline-flex', justifyContent: 'center' }}><Icon name={icon} /></span>
      <div className="meta"><div className="name" style={{ fontWeight: 500, fontSize: 14 }}>{label}</div></div>
      {right}
      <Icon name="chevronRight" size={16} className="text-faint" />
    </div>
  )

  return (
    <div className="page">
      <div className="mac-glass-panel page-head" style={{ '--glass-fluidity': 1 } as any}>
        <h1 className="page-title">{t('settings')}</h1>
        <span className="spacer" />
        <span className="system-badge">{platformLabel(system)}</span>
      </div>

      <div className="scroll" style={{ padding: 14 }}>
        <GlassPanel>
          <div className="chat-item" onClick={() => nav('/profile')}>
            <GlassAvatar src={user?.avatarUrl} name={user?.nickname || user?.login} size={46} />
            <div className="meta"><div className="name">{user?.nickname || user?.login}</div><div className="preview">@{user?.login}</div></div>
            <Icon name="chevronRight" size={16} className="text-faint" />
          </div>
        </GlassPanel>

        <GlassPanel className="settings-section" style={{ marginTop: 12 }}>
          <div className="settings-section-title">{t('settingsSecurity')}</div>
          {!user?.isTwoFactorEnabled
            ? row('shield', t('twoFactorEnable'), () => nav('/2fa/setup'))
            : row('shield', t('twoFactor'), () => setDisableOpen(true), <span className="badge">ON</span>)}
        </GlassPanel>

        <GlassPanel className="settings-section" style={{ marginTop: 12 }}>
          <div className="settings-section-title">{t('settingsNotifications')}</div>
          <SettingsToggle label={t('settingsDnd')} desc={t('settingsDndDesc')} value={dnd} onChange={async v => {
            const prev = dnd
            try {
              await usersApi.toggleDnd(v)
              updateSettings({ dnd: v })
            } catch {
              updateSettings({ dnd: prev })
            }
          }} />
          {push.state === 'granted'
            ? row('bell', t('disablePush'), () => push.disable(), <span className="badge" style={{ color: 'var(--success)' }}>{t('pushEnabled')}</span>)
            : row('bell', t('enablePush'), () => push.enable(), push.state === 'denied' ? <span className="text-faint">{t('pushBlocked')}</span> : undefined)}
        </GlassPanel>

        <GlassPanel className="settings-section" style={{ marginTop: 12 }}>
          <div className="settings-section-title">{t('settingsPrivacy')}</div>
          <PrivacySelect label={t('privacyLastSeen')} value={settings.privacyLastSeen} onChange={v => updateSettings({ privacyLastSeen: v })} />
          <PrivacySelect label={t('privacyProfilePhoto')} value={settings.privacyProfilePhoto} onChange={v => updateSettings({ privacyProfilePhoto: v })} />
          <PrivacySelect label={t('privacyPhoneNumber')} value={settings.privacyPhoneNumber} onChange={v => updateSettings({ privacyPhoneNumber: v })} />
          <PrivacySelect label={t('privacyMessages')} value={settings.privacyMessages} onChange={v => updateSettings({ privacyMessages: v })} />
          <PrivacySelect label={t('privacyGroups')} value={settings.privacyGroups} onChange={v => updateSettings({ privacyGroups: v })} />
          <SettingsToggle label={t('privacyLinkPreviews')} desc="Предпросмотры ссылок в чатах" value={settings.linkPreviews} onChange={v => updateSettings({ linkPreviews: v })} />
        </GlassPanel>

        <GlassPanel className="settings-section" style={{ marginTop: 12 }}>
          <div className="settings-section-title">{t('settingsDataStorage')}</div>
          <div className="settings-toggle" onClick={() => setDownloadOpen(!downloadOpen)}>
            <div className="label">{t('dataAutoDownload')}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{DOWNLOAD_LABEL[settings.autoDownload]}</span>
              <Icon name="chevronRight" size={14} />
            </div>
            {downloadOpen && (
              <div style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 6, background: 'rgba(255,255,255,0.06)', borderRadius: 8 }}>
                {(Object.entries(DOWNLOAD_LABEL) as [AutoDownload, string][]).map(([key, label]) => (
                  <button key={key} className={`chat-item ${settings.autoDownload === key ? 'active' : ''}`} onClick={() => { updateSettings({ autoDownload: key }); setDownloadOpen(false) }}>
                    <span style={{ flex: 1 }}>{label}</span>
                    {settings.autoDownload === key && <Icon name="check" size={16} style={{ color: 'var(--accent)' }} />}
                  </button>
                ))}
              </div>
            )}
          </div>
          <SettingsToggle label={t('dataSaveToGallery')} value={settings.saveToGallery} onChange={v => updateSettings({ saveToGallery: v })} />
          <div className="settings-toggle" style={{ cursor: 'default' }}>
            <div className="label">{t('dataCacheSize')}</div>
            <span style={{ fontSize: 12, color: 'var(--text-faint)' }}>0 МБ</span>
          </div>
          <div className="settings-toggle" onClick={() => alert(t('dataClearCache'))}>
            <div className="label">{t('dataClearCache')}</div>
            <Icon name="trash" size={16} style={{ color: 'var(--danger)' }} />
          </div>
        </GlassPanel>

        <GlassPanel className="settings-section" style={{ marginTop: 12 }}>
          <div className="settings-section-title">{t('settingsChat')}</div>
          <SettingsToggle label={t('chatSendOnEnter')} desc={t('chatShiftEnter')} value={settings.sendOnEnter} onChange={v => updateSettings({ sendOnEnter: v })} />
          <SettingsToggle label={t('chatShowTyping')} value={settings.showTyping} onChange={v => updateSettings({ showTyping: v })} />
          <SettingsToggle label="Плотность пузырей" desc="Уменьшить анимацию" value={settings.bubbleStretch} onChange={v => updateSettings({ bubbleStretch: v })} />
          <div className="settings-toggle" onClick={() => setFontOpen(!fontOpen)}>
            <div className="label">{t('chatFontSize')}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{FONT_LABEL[settings.fontSize]}</span>
              <Icon name="chevronRight" size={14} />
            </div>
            {fontOpen && (
              <div style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 6, background: 'rgba(255,255,255,0.06)', borderRadius: 8 }}>
                {Object.entries(FONT_LABEL).map(([key, label]) => (
                  <button key={key} className={`chat-item ${settings.fontSize === key ? 'active' : ''}`} onClick={() => { updateSettings({ fontSize: key as any }); setFontOpen(false) }}>
                    <span style={{ flex: 1 }}>{label}</span>
                    {settings.fontSize === key && <Icon name="check" size={16} style={{ color: 'var(--accent)' }} />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </GlassPanel>

        <GlassPanel className="settings-section" style={{ marginTop: 12 }}>
          <div className="settings-section-title">{t('settingsTheme')}</div>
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
                  : <Logo size={30} theme={th as any} animated={false} />}
                <span>{t(THEME_LABEL[th])}</span>
              </button>
            ))}
          </div>
        </GlassPanel>

        <GlassPanel className="settings-section" style={{ marginTop: 12 }}>
          <div className="settings-section-title">{t('settingsAccentColor')}</div>
          <div className="row gap-6" style={{ flexWrap: 'wrap' }}>
            {['#5b8cff', '#8b5cf6', '#10b981', '#f59e0b', '#ef4444', '#06b6d4', '#ec4899'].map(c => (
              <button key={c} className={cn('color-dot', settings.accentColor === c && 'active')} style={{ background: c, boxShadow: settings.accentColor === c ? '0 0 0 2px #fff' : 'none' }} onClick={() => updateSettings({ accentColor: c })} />
            ))}
          </div>
        </GlassPanel>

        <GlassPanel className="settings-section" style={{ marginTop: 12 }}>
          <div className="settings-section-title">{t('settingsGlass')}</div>
          <GlassFluiditySlider value={glassFluidity} onChange={v => updateSettings({ glassFluidity: v })} t={t} />
        </GlassPanel>

        <GlassPanel className="settings-section" style={{ marginTop: 12 }}>
          <div className="settings-section-title">{t('settingsSound')}</div>
          <SettingsToggle label={t('soundNotifications')} desc={t('soundNotificationsDesc')} value={settings.soundNotifications} onChange={v => updateSettings({ soundNotifications: v })} />
          <div className="settings-toggle" style={{ cursor: 'default' }}>
            <div className="label">{t('soundMelody')}</div>
            <select value={settings.soundName} onChange={e => updateSettings({ soundName: e.target.value })} style={{ fontSize: 13, padding: '6px 10px', borderRadius: 6, background: 'rgba(255,255,255,0.1)', border: 'none', color: 'inherit', marginLeft: 10 }}>
              <option value="default">{t('soundDefault')}</option>
              <option value="ding">{t('soundDing')}</option>
              <option value="chime">{t('soundChime')}</option>
            </select>
          </div>
        </GlassPanel>

        <GlassPanel className="settings-section" style={{ marginTop: 12 }}>
          <div className="settings-section-title">{t('settingsWallpaper')}</div>
          <div className="settings-toggle" style={{ cursor: 'default' }}>
            <div className="label">{t('chatWallpaper')}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{settings.chatWallpaper ? t('wallpaperSet') : t('wallpaperDefault')}</span>
              <Icon name="chevronRight" size={14} />
            </div>
          </div>
          <div className="settings-toggle" onClick={() => updateSettings({ chatWallpaper: '' })}>
            <div className="label">{t('wallpaperRemove')}</div>
            <Icon name="trash" size={16} style={{ color: 'var(--danger)' }} />
          </div>
        </GlassPanel>

        <GlassPanel className="settings-section" style={{ marginTop: 12 }}>
          <div className="settings-section-title">{t('settingsThemeSchedule')}</div>
          <SettingsToggle label={t('themeScheduleEnabled')} desc={t('themeScheduleDesc')} value={settings.themeSchedule.enabled} onChange={v => updateSettings({ themeSchedule: { ...settings.themeSchedule, enabled: v } })} />
          <div className="settings-toggle" style={{ cursor: 'default' }}>
            <div className="label">{t('themeScheduleFrom')}</div>
            <input type="time" value={settings.themeSchedule.start} onChange={e => updateSettings({ themeSchedule: { ...settings.themeSchedule, start: e.target.value } })} style={{ fontSize: 13, padding: '6px 10px', borderRadius: 6, background: 'rgba(255,255,255,0.1)', border: 'none', color: 'inherit', marginLeft: 10 }} />
          </div>
          <div className="settings-toggle" style={{ cursor: 'default' }}>
            <div className="label">{t('themeScheduleTo')}</div>
            <input type="time" value={settings.themeSchedule.end} onChange={e => updateSettings({ themeSchedule: { ...settings.themeSchedule, end: e.target.value } })} style={{ fontSize: 13, padding: '6px 10px', borderRadius: 6, background: 'rgba(255,255,255,0.1)', border: 'none', color: 'inherit', marginLeft: 10 }} />
          </div>
        </GlassPanel>

        <GlassPanel className="settings-section" style={{ marginTop: 12 }}>
          <div className="settings-section-title">{t('settingsLock')}</div>
          <SettingsToggle label={t('lockEnabled')} desc={t('lockDesc')} value={settings.lockEnabled} onChange={async v => {
            if (v && !settings.lockPin) { setMsg(t('lockSetPin')); return }
            updateSettings({ lockEnabled: v })
          }} />
          {settings.lockEnabled || !!settings.lockPin && (
            <div className="settings-toggle">
              <div className="label">{t('lockPin')}</div>
              <input value={settings.lockPin} onChange={e => updateSettings({ lockPin: e.target.value.replace(/\D/g, '').slice(0, 6) })} inputMode="numeric" maxLength={6} placeholder="••••••" style={{ fontSize: 13, padding: '6px 10px', borderRadius: 6, background: 'rgba(255,255,255,0.1)', border: 'none', color: 'inherit', marginLeft: 10 }} />
            </div>
          )}
        </GlassPanel>

        <GlassPanel className="settings-section" style={{ marginTop: 12 }}>
          <div className="settings-section-title">{t('settingsSessions')}</div>
          <div className="chat-item" onClick={() => nav('/sessions')} style={{ cursor: 'pointer' }}>
            <span style={{ width: 38, display: 'inline-flex', justifyContent: 'center' }}><Icon name="monitor" /></span>
            <div className="meta">
              <div className="name">{t('settingsSessions')}</div>
              <div className="preview">{platformLabel(system)}</div>
            </div>
            <span className="system-badge">{sessionCount} {sessionCount === 1 ? 'сессия' : 'сессий'}</span>
            <Icon name="chevronRight" size={16} className="text-faint" />
          </div>
        </GlassPanel>

        <GlassPanel style={{ marginTop: 12, padding: 10 }}>
          <GlassButton variant="danger" style={{ width: '100%' }} onClick={async () => { resetSocket(); await useAuthStore.getState().logout(); nav('/login', { replace: true }) }}>
            <Icon name="logout" size={16} /> {t('settingsLogout')}
          </GlassButton>
        </GlassPanel>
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
