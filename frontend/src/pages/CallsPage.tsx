import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useI18n } from '../i18n'
import { chatsApi, callsApi } from '../lib/api'
import { GlassButton, Modal } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'
import { cn } from '../lib/utils'

export default function CallsPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const [calls, setCalls] = useState<any[]>([])
  const [chatTitles, setChatTitles] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    Promise.all([
      callsApi.list().then(r => { if (!cancelled) setCalls(r.data || []) }),
      chatsApi.list().then(r => { if (!cancelled) { const map: Record<string, string> = {}; for (const c of r.data || []) map[c.id] = c.title || ''; setChatTitles(map) } }),
    ]).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  const titleFor = (chatId: string) => chatTitles[chatId] || chatId.slice(0, 8) + '…'
  const statusLabel = (s: string) => {
    if (s === 'missed') return t('callMissed')
    if (s === 'ongoing') return t('callOngoing')
    return t('callCompleted')
  }

  return (
    <div className="page">
      <div className="mac-glass-panel page-head" style={{ '--glass-fluidity': 1 } as any}>
        <button className="glass-btn icon-btn" onClick={() => nav(-1)} aria-label={t('back')}><Icon name="arrowLeft" /></button>
        <h1 className="page-title">{t('callHistory')}</h1>
        <span className="spacer" />
      </div>

      <div className="scroll" style={{ padding: 14 }}>
        {loading ? <div className="center-empty" style={{ paddingTop: 30 }}><p>{t('loading')}</p></div> : calls.length === 0 ? (
          <div className="center-empty"><Icon name="phone" size={44} /><p>{t('noCalls')}</p></div>
        ) : (
          calls.map(c => {
            const started = c.startedAt ? new Date(c.startedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
            const dur = c.duration ? `${Math.floor(c.duration / 60)}:${String(c.duration % 60).padStart(2, '0')}` : '0:00'
            const isMissed = c.status === 'missed'
            const callTypeColor = isMissed ? 'var(--danger)' : 'var(--accent-2)'
            const callTypeBg = isMissed ? 'rgba(255,80,80,0.15)' : 'rgba(80,180,255,0.15)'
            const callTypeBorder = isMissed ? 'rgba(255,80,80,0.35)' : 'rgba(80,180,255,0.35)'
            return (
              <div key={c.id} className="call-row">
                <div className="row gap-6" style={{ alignItems: 'center', flex: 1 }}>
                  <div className="call-type" style={{ background: callTypeBg, border: `1px solid ${callTypeBorder}` }}>
                    <Icon name={c.type === 'video' ? 'video' : 'phone'} size={18} style={{ color: callTypeColor }} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="name">{titleFor(c.chatId)}</div>
                    <div className="preview">{c.type === 'video' ? t('videoCall') : t('audioCall')} • {statusLabel(c.status)} • {dur}</div>
                  </div>
                  <div className="time">{started}</div>
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
