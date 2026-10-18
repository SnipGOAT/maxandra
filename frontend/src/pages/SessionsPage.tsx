import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useI18n } from '../i18n'
import { authApi } from '../lib/api'
import { GlassPanel, GlassButton, Modal } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'
import { detectSystem, platformLabel } from '../lib/platform'

interface Session {
  id: string
  userAgent: string
  ip: string
  deviceLabel: string
  createdAt: string
  expiresAt: string
  current: boolean
}

export default function SessionsPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const [sessions, setSessions] = useState<Session[]>([])
  const [loading, setLoading] = useState(true)
  const [revoking, setRevoking] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState<Session | null>(null)
  const currentSystem = detectSystem()

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await authApi.sessions()
      setSessions(data || [])
    } catch { setSessions([]) }
    setLoading(false)
  }

  useEffect(() => { load() }, [])

  const revoke = async (session: Session) => {
    setRevoking(session.id)
    try {
      await authApi.revokeSession(session.id)
      setSessions(s => s.filter(s => s.id !== session.id))
    } catch { void 0 }
    setRevoking(null)
    setConfirmOpen(null)
  }

  const revokeAllOther = async () => {
    for (const s of sessions.filter(s => !s.current)) {
      try { await authApi.revokeSession(s.id) } catch { void 0 }
    }
    setSessions(s => s.filter(s => s.current))
    setConfirmOpen(null)
  }

  const timeAgo = (iso: string) => {
    if (!iso) return ''
    const d = new Date(iso.includes(' ') ? iso.replace(' ', 'T') + 'Z' : iso)
    const now = new Date()
    const diff = Math.floor((now.getTime() - d.getTime()) / 1000)
    if (diff < 60) return `${diff} ${t('sessionsLastActive').toLowerCase()}`
    if (diff < 3600) return `${Math.floor(diff / 60)} мин`
    if (diff < 86400) return `${Math.floor(diff / 3600)} ч`
    return `${Math.floor(diff / 86400)} дн`
  }

  return (
    <div className="page">
      <div className="mac-glass-panel page-head" style={{ '--glass-fluidity': 1 } as any}>
        <button className="glass-btn icon-btn" onClick={() => nav(-1)} aria-label={t('back')}><Icon name="arrowLeft" /></button>
        <h1 className="page-title">{t('sessionsTitle')}</h1>
        <span className="spacer" />
        <span className="system-badge">{platformLabel(currentSystem)}</span>
      </div>

      <div className="scroll" style={{ padding: 14 }}>
        {loading && (
          <div className="center-empty">
            <div className="typing-dots"><span /><span /><span /></div>
          </div>
        )}

        {!loading && sessions.length === 0 && (
          <div className="center-empty">
            <Icon name="monitor" size={42} />
            <p>{t('sessionsRevoke')}</p>
          </div>
        )}

        {!loading && sessions.map(s => (
          <div key={s.id} className="session-row">
              <div style={{ flex: 'none', display: 'inline-flex', width: 38, justifyContent: 'center' }}>
              <Icon name={s.current ? 'monitor' : 'smartphone'} size={22} />
            </div>
            <div className="session-info">
              <div className="session-device">
                {s.deviceLabel || platformLabel(currentSystem)}
                {s.current && <span className="session-current"> · {t('sessionsCurrent')}</span>}
              </div>
              <div className="session-detail">
                {s.ip || '—'} · {timeAgo(s.createdAt)}
              </div>
              {s.userAgent && (
                <div className="session-detail" style={{ maxWidth: '80%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {s.userAgent.slice(0, 100)}
                </div>
              )}
            </div>
            {!s.current && (
              <button
                className="glass-btn icon-btn"
                style={{ flex: 'none' }}
                disabled={revoking === s.id}
                aria-label={t('sessionsRevoke')}
                onClick={() => setConfirmOpen(s)}
              >
                {revoking === s.id
                  ? <span className="typing-dots"><span /><span /><span /></span>
                  : <Icon name="close" size={16} style={{ color: 'var(--danger)' }} />}
              </button>
            )}
          </div>
        ))}

        {!loading && sessions.length > 1 && sessions.some(s => !s.current) && (
          <GlassPanel style={{ marginTop: 14, padding: '12px 16px' }}>
            <GlassButton variant="danger" style={{ width: '100%' }} onClick={revokeAllOther}>
              <Icon name="logout" size={14} /> {t('sessionsRevokeAll')}
            </GlassButton>
          </GlassPanel>
        )}
      </div>

      {confirmOpen && (
        <Modal title={t('sessionsRevoke')} onClose={() => setConfirmOpen(null)}>
          <p className="text-sm">{t('sessionsRevoke')}</p>
          <div className="row gap-6" style={{ marginTop: 14 }}>
            <GlassButton variant="danger" style={{ flex: 1 }} onClick={() => revoke(confirmOpen)}>
              {t('sessionsRevoke')}
            </GlassButton>
            <GlassButton style={{ flex: 1 }} onClick={() => setConfirmOpen(null)}>
              {t('cancel')}
            </GlassButton>
          </div>
        </Modal>
      )}
    </div>
  )
}
