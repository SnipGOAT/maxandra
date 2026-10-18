import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useI18n } from '../i18n'
import { usersApi } from '../lib/api'
import { GlassAvatar, GlassButton, GlassInput, Modal } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'
import { initials } from '../lib/utils'

export default function NewChatPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<any[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [groupOpen, setGroupOpen] = useState(false)
  const [groupName, setGroupName] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [channelOpen, setChannelOpen] = useState(false)
  const [channelName, setChannelName] = useState('')
  const [channelPrivate, setChannelPrivate] = useState(false)

  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); setError(''); return }
    const h = setTimeout(async () => {
      try {
        const { data } = await usersApi.search(q.trim())
        setResults(data)
        setError(data.length ? '' : t('userNotFound'))
      } catch { setError(t('error')) }
    }, 300)
    return () => clearTimeout(h)
  }, [q])

  const openChat = async (login: string) => {
    setBusy(true)
    try {
      const { data } = await usersApi.search('') // noop keeps session warm
      void data
      const { chatsApi } = await import('../lib/api')
      const r = await chatsApi.private(login)
      await refreshChats()
      nav(`/chats/${r.data.id}`, { replace: true })
    } catch { setError(t('userNotFound')) } finally { setBusy(false) }
  }

  const users = useMemo(() => results, [results])
  const refreshChats = async () => { const { useChatStore } = await import('../store/useChatStore'); await useChatStore.getState().loadChats() }

  return (
    <div className="page">
      <div className="mac-glass-panel page-head" style={{ '--glass-fluidity': 1 } as any}>
        <button className="glass-btn" style={{ padding: 10 }} onClick={() => nav('/chats')} aria-label="back"><Icon name="arrowLeft" /></button>
        <h1 className="page-title">{t('newChat')}</h1>
        <span className="spacer" />
        <GlassButton style={{ padding: '8px 12px' }} onClick={() => setGroupOpen(true)}><Icon name="users" size={16} /> {t('makeGroup')}</GlassButton>
        <GlassButton style={{ padding: '8px 12px' }} onClick={() => setChannelOpen(true)}><Icon name="globe" size={16} /> {t('makeChannel')}</GlassButton>
      </div>
      <div style={{ padding: '10px 14px' }}>
        <GlassInput value={q} onChange={e => setQ(e.target.value)} placeholder={t('searchPlaceholder')} autoFocus />
      </div>
      {error && <div className="text-faint" style={{ padding: '0 18px', color: 'var(--danger)' }}>{error}</div>}
      <div className="scroll" style={{ '--glass-fluidity': 0.8 } as any}>        <div className="list">
          {users.map(u => (
            <div key={u.id} className="chat-item" onClick={() => openChat(u.login)}>
              <GlassAvatar src={u.avatarUrl} name={u.nickname || u.login} size={46} />
              <div className="meta">
                <div className="name">{u.nickname || u.login}</div>
                <div className="preview">@{u.login}{u.status ? ` • ${u.status}` : ''}</div>
              </div>
              <Icon name="chat" size={18} />
            </div>
          ))}
          {q.trim().length >= 2 && !users.length && !error && <div className="center-empty"><div className="typing-dots"><span /><span /><span /></div></div>}
        </div>
      </div>
      {groupOpen && (
        <Modal title={t('makeGroup')} onClose={() => setGroupOpen(false)}>
          <div className="col gap-6">
            <GlassInput value={groupName} onChange={e => setGroupName(e.target.value)} placeholder={t('groupName')} />
            <GlassInput value={q} onChange={e => setQ(e.target.value)} placeholder={t('searchPlaceholder')} />
            <div className="list" style={{ maxHeight: 220, overflow: 'auto' }}>
              {users.map(u => (
                <div key={u.id} className={`chat-item ${selected.includes(u.id) ? 'active' : ''}`} style={selected.includes(u.id) ? { background: 'rgba(91,140,255,0.25)' } : {}} onClick={() => setSelected(s => s.includes(u.id) ? s.filter(x => x !== u.id) : [...s, u.id])}>
                  <GlassAvatar src={u.avatarUrl} name={u.nickname || u.login} size={38} />
                  <div className="meta"><div className="name">{u.nickname || u.login}</div></div>
                  {selected.includes(u.id) && <Icon name="check" size={16} />}
                </div>
              ))}
            </div>
            <GlassButton variant="primary" onClick={async () => {
              const { chatsApi } = await import('../lib/api')
              const r = await chatsApi.group(selected, groupName || t('makeGroup'))
              await refreshChats()
              nav(`/chats/${r.data.id}`, { replace: true })
            }}>{t('save')} ({selected.length})</GlassButton>
          </div>
        </Modal>
      )}
      {channelOpen && (
        <Modal title={t('makeChannel')} onClose={() => setChannelOpen(false)}>
          <div className="col gap-6">
            <GlassInput value={channelName} onChange={e => setChannelName(e.target.value)} placeholder={t('channelName')} />
            <div className="row gap-8" style={{ alignItems: 'center' }}>
              <span style={{ fontSize: 14 }}>{t('channelPrivate')}</span>
              <label className="toggle-switch">
                <input type="checkbox" checked={channelPrivate} onChange={e => setChannelPrivate(e.target.checked)} />
                <span className="toggle-slider" />
              </label>
            </div>
            <GlassButton variant="primary" onClick={async () => {
              const { chatsApi } = await import('../lib/api')
              const r = await chatsApi.channel(channelName || t('makeChannel'), channelPrivate)
              await refreshChats()
              setChannelOpen(false)
              nav(`/chats/${r.data.id}`, { replace: true })
            }}>{t('create')}</GlassButton>
          </div>
        </Modal>
      )}
    </div>
  )
}

export { initials }
