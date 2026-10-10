import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useI18n } from '../i18n'
import { usersApi } from '../lib/api'
import { GlassAvatar, GlassButton } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'

export default function ContactsPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const [contacts, setContacts] = useState<any[]>([])
  const [q, setQ] = useState('')
  const [results, setResults] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  const load = async () => {
    setLoading(true)
    try { const { data } = await usersApi.contacts(); setContacts(data) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); return }
    const h = setTimeout(() => usersApi.search(q.trim()).then(r => setResults(r.data)).catch(() => {}), 300)
    return () => clearTimeout(h)
  }, [q])

  const contactIds = useMemo(() => new Set(contacts.map(c => c.id)), [contacts])
  const open = (login: string) => nav(`/chats/dm/${login}`)

  const row = (u: any, isContact: boolean) => (
    <div key={u.id} className="chat-item">
      <GlassAvatar src={u.avatarUrl} name={u.nickname || u.login} size={46} />
      <div className="meta">
        <div className="name">{u.nickname || u.login}</div>
        <div className="preview">@{u.login}{u.status ? ` • ${u.status}` : ''}</div>
      </div>
      {isContact ? (
        <>
          <GlassButton style={{ padding: '8px 10px' }} onClick={() => open(u.login)}><Icon name="chat" size={16} /></GlassButton>
          <GlassButton variant="danger" style={{ padding: '8px 10px' }} onClick={async () => { await usersApi.removeContact(u.id).catch(() => {}); load() }}><Icon name="close" size={16} /></GlassButton>
        </>
      ) : (
        <GlassButton variant="primary" style={{ padding: '8px 12px' }} onClick={async () => { await usersApi.addContact(u.id).catch(() => {}); load() }}>
          <Icon name="plus" size={16} /> {t('addContact')}
        </GlassButton>
      )}
    </div>
  )

  return (
    <div className="page">
      <div className="glass-panel page-head">
        <h1 className="page-title">{t('contacts')}</h1>
      </div>
      <div style={{ padding: '10px 14px' }}>
        <input className="glass-input" value={q} onChange={e => setQ(e.target.value)} placeholder={t('searchPlaceholder')} />
      </div>
      <div className="scroll">
        <div className="list">
          {loading && <div className="center-empty"><div className="typing-dots"><span /><span /><span /></div></div>}
          {!loading && !q && !contacts.length && <div className="center-empty"><Icon name="users" size={40} /><p>{t('noContacts')}</p></div>}
          {!q && contacts.map(c => row(c, true))}
          {q.trim().length >= 2 && results.map(u => row(u, contactIds.has(u.id)))}
        </div>
      </div>
    </div>
  )
}
