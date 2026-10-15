import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/useAuthStore'
import { useThemeStore } from '../store/useThemeStore'
import { mediaApi, usersApi } from '../lib/api'
import { GlassAvatar, GlassButton, GlassInput } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'
import { usePushNotifications } from '../hooks/usePushNotifications'

export default function ProfilePage() {
  const { t } = useI18n()
  const user = useAuthStore(s => s.user)
  const setUser = useAuthStore(s => s.setUser)
  const [form, setForm] = useState({ nickname: '', status: '', birthDate: '' })
  const [saving, setSaving] = useState(false)
  const [ok, setOk] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' })
  const [pwMsg, setPwMsg] = useState('')

  useEffect(() => {
    if (user) setForm({ nickname: user.nickname || '', status: user.status || '', birthDate: user.birthDate || '' })
  }, [user])

  const save = async () => {
    setSaving(true)
    setOk('')
    try {
      const { data } = await usersApi.updateMe(form)
      setUser(data)
      setOk(t('savedProfile'))
    } finally { setSaving(false) }
  }

  const upload = async (file?: File) => {
    if (!file) return
    const base64 = await new Promise<string>(res => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(file) })
    const { data } = await mediaApi.upload(base64)
    const { data: updated } = await usersApi.updateMe({ avatarUrl: data.url })
    setUser(updated)
  }

  const changePw = async () => {
    setPwMsg('')
    try { await usersApi.changePassword(pw); setPwMsg(t('passwordChanged')); setPw({ currentPassword: '', newPassword: '' }) }
    catch (e: any) { setPwMsg(e?.response?.data?.message || t('error')) }
  }

  return (
    <div className="page">
      <div className="mac-glass-panel page-head" style={{ '--glass-fluidity': 1 } as any}><h1 className="page-title">{t('myProfile')}</h1></div>
      <div className="scroll" style={{ '--glass-fluidity': 0.8, padding: 14 } as any}>
        <div className="glass-panel" style={{ padding: 18, display: 'flex', gap: 16, alignItems: 'center' }}>
          <div style={{ position: 'relative' }}>
            <GlassAvatar src={user?.avatarUrl} name={user?.nickname || user?.login} size={84} online />
            <button className="glass-btn" style={{ position: 'absolute', right: -6, bottom: -6, padding: 8, borderRadius: '50%' }} onClick={() => fileRef.current?.click()} aria-label={t('uploadPhoto')}>
              <Icon name="camera" size={14} />
            </button>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={e => upload(e.target.files?.[0] || undefined)} />
          </div>
          <div className="col gap-6" style={{ minWidth: 0, flex: 1 }}>
            <div className="row gap-6">
              <span className="page-title" style={{ fontSize: 18 }}>{user?.nickname || user?.login}</span>
              <span className="badge">@{user?.login}</span>
            </div>
            <p className="text-sm" style={{ margin: 0 }}>{user?.email}</p>
            <p className="text-faint" style={{ margin: 0 }}>{t('loginImmutable')}</p>
          </div>
        </div>

        <div className="glass-panel" style={{ padding: 18, marginTop: 14 }}>
          <h2 className="page-title" style={{ fontSize: 16, marginBottom: 10 }}>{t('settingsProfile')}</h2>
          <div className="col gap-6">
            <GlassInput label={t('nickname')} value={form.nickname} onChange={e => setForm(f => ({ ...f, nickname: e.target.value }))} />
            <GlassInput label={t('status')} value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))} placeholder={t('statusPlaceholder')} />
            <GlassInput label={t('birthDate')} type="date" value={form.birthDate} onChange={e => setForm(f => ({ ...f, birthDate: e.target.value }))} />
            <div className="row gap-6">
              <GlassButton variant="primary" loading={saving} onClick={save}>{t('save')}</GlassButton>
              {ok && <span className="badge">{ok}</span>}
            </div>
          </div>
        </div>

        <div className="glass-panel" style={{ padding: 18, marginTop: 14 }}>
          <h2 className="page-title" style={{ fontSize: 16, marginBottom: 10 }}>{t('changePassword')}</h2>
          <div className="col gap-6">
            <GlassInput label={t('currentPassword')} type="password" value={pw.currentPassword} onChange={e => setPw(p => ({ ...p, currentPassword: e.target.value }))} />
            <GlassInput label={t('newPassword')} type="password" value={pw.newPassword} onChange={e => setPw(p => ({ ...p, newPassword: e.target.value }))} />
            <div className="row gap-6">
              <GlassButton onClick={changePw} disabled={!pw.currentPassword || pw.newPassword.length < 8}>{t('save')}</GlassButton>
              {pwMsg && <span className="text-faint">{pwMsg}</span>}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
