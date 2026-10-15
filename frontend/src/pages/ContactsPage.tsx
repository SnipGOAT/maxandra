import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useI18n } from '../i18n'
import { usersApi } from '../lib/api'
import { GlassAvatar, GlassButton, GlassPanel } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'
import { detectSystem } from '../lib/platform'

interface Contact {
  id: string
  login: string
  nickname?: string
  avatarUrl?: string
  status?: string
}

export default function ContactsPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const [contacts, setContacts] = useState<Contact[]>([])
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Contact[]>([])
  const [loading, setLoading] = useState(true)
  const [phoneContacts, setPhoneContacts] = useState<Contact[]>([])
  const [phoneLoading, setPhoneLoading] = useState(false)

  const system = detectSystem()

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await usersApi.contacts()
      setContacts(data.map((c: any) => ({ id: c.id, login: c.login, nickname: c.nickname || c.userNickname, avatarUrl: c.avatarUrl, status: c.status })))
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const syncPhoneContacts = async () => {
    if (system !== 'android' && system !== 'ios') {
      alert(t('contactsPhoneDenied'))
      return
    }
    setPhoneLoading(true)
    try {
      let mod: any
      try {
        // @ts-ignore - плагин @capacitor/phonepe может отсутствовать в веб-сборке
        mod = await import('@capacitor/phonepe')
      } catch { mod = null }
      if (!mod) throw new Error('no plugin')
      const PhonePe = mod.PhonePe || mod.default
      const result = await PhonePe.listContacts({ cancelOnUserCancel: true })
      const list: Contact[] = (result?.contacts || []).map((c: any) => ({
        id: c.id || c.identifier,
        login: c.name || c.displayName || '',
        nickname: c.name || c.displayName || '',
      }))
      const matched: Contact[] = []
      for (const pc of list) {
        const searchName = pc.nickname || pc.login
        if (!searchName || searchName.length < 2) continue
        try {
          const { data } = await usersApi.search(searchName.slice(0, 2))
          const found = (data || []).find((u: any) => u.login === pc.login || u.nickname === pc.nickname)
          if (found) {
            const already = contacts.some(c => c.id === found.id)
            if (!already) {
              await usersApi.addContact(found.id).catch(() => {})
            }
            matched.push({ id: found.id, login: found.login, nickname: found.nickname, avatarUrl: found.avatarUrl, status: found.status })
          }
        } catch { void 0 }
      }
      setPhoneContacts(matched)
      load()
    } catch {
      alert(t('contactsPhoneDenied'))
    }
    setPhoneLoading(false)
  }

  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); return }
    const h = setTimeout(() => usersApi.search(q.trim()).then(r => setResults(r.data)).catch(() => {}), 300)
    return () => clearTimeout(h)
  }, [q])

  const contactIds = useMemo(() => new Set(contacts.map(c => c.id)), [contacts])
  const open = (login: string) => nav(`/chats/dm/${login}`)
  const addContact = async (u: Contact) => {
    await usersApi.addContact(u.id).catch(() => {})
    load()
  }
  const removeContact = async (u: Contact) => {
    await usersApi.removeContact(u.id).catch(() => {})
    load()
  }

  const row = (u: Contact, isContact: boolean) => (
    <div key={u.id} className="chat-item">
      <GlassAvatar src={u.avatarUrl} name={u.nickname || u.login} size={46} />
      <div className="meta">
        <div className="name">{u.nickname || u.login}</div>
        <div className="preview">@{u.login}{u.status ? ` • ${u.status}` : ''}</div>
      </div>
      {isContact ? (
        <>
          <GlassButton style={{ padding: '8px 10px' }} onClick={() => open(u.login)}><Icon name="chat" size={16} /></GlassButton>
          <GlassButton variant="danger" style={{ padding: '8px 10px' }} onClick={() => removeContact(u)}>
            <Icon name="close" size={16} />
          </GlassButton>
        </>
      ) : (
        <GlassButton variant="primary" style={{ padding: '8px 12px' }} onClick={() => addContact(u)}>
          <Icon name="plus" size={16} /> {t('addContact')}
        </GlassButton>
      )}
    </div>
  )

  return (
    <div className="page">
      <div className="mac-glass-panel page-head" style={{ '--glass-fluidity': 1 } as any}>
        <h1 className="page-title">{t('contacts')}</h1>
        <span className="spacer" />
        {(system === 'android' || system === 'ios') && (
          <button className="glass-btn icon-btn" onClick={syncPhoneContacts} disabled={phoneLoading} aria-label={t('contactsPhoneSync')}>
            {phoneLoading ? <span className="typing-dots"><span /><span /><span /></span> : <Icon name="download" size={18} />}
          </button>
        )}
      </div>

      <div style={{ padding: '10px 14px' }}>
        <input className="glass-input" value={q} onChange={e => setQ(e.target.value)} placeholder={t('searchPlaceholder')} />
      </div>

      {!q && phoneContacts.length > 0 && (
        <GlassPanel style={{ margin: '0 12px 8px', padding: '8px 12px' }}>
          <div className="text-sm" style={{ marginBottom: 6 }}>
            <Icon name="download" size={12} style={{ marginRight: 4 }} />
            {phoneContacts.length} {t('addContact') === 'Add to contacts' ? 'matched from phone' : 'найдено в телефоне'}
          </div>
        </GlassPanel>
      )}

      <div className="scroll" style={{ '--glass-fluidity': 0.8 } as any}>
        <div className="list">
          {loading && !contacts.length && !q && <div className="center-empty"><div className="typing-dots"><span /><span /><span /></div></div>}
          {!loading && !q && !contacts.length && <div className="center-empty"><Icon name="users" size={40} /><p>{t('noContacts')}</p></div>}
          {!q && contacts.map(c => row(c, true))}
          {q.trim().length >= 2 && results.map(u => row(u, contactIds.has(u.id)))}
          {q.trim().length >= 2 && !results.length && !loading && <div className="center-empty"><Icon name="search" size={32} /><p>{t('noContacts')}</p></div>}
        </div>
      </div>
    </div>
  )
}
