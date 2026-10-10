import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/useAuthStore'
import { useChatStore } from '../store/useChatStore'
import { chatsApi, type Chat } from '../lib/api'
import { GlassAvatar, GlassButton } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'
import { initials, timeShort } from '../lib/utils'

type Filter = 'all' | 'private' | 'group' | 'saved'

export default function ChatsPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const user = useAuthStore(s => s.user)
  const { chats, loadChats, loadingChats } = useChatStore()
  const [filter, setFilter] = useState<Filter>('all')

  useEffect(() => { loadChats() }, [])

  const sorted = useMemo(() => {
    const list = filter === 'all' ? chats : chats.filter(c => c.type === filter)
    return [...list].sort((a, b) => new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime())
  }, [chats, filter])

  const title = (c: Chat) => c.type === 'saved' ? t('saved') : (c.title && c.type === 'group' ? c.title : c.type === 'private' ? 'Личный чат' : c.title || t('chats'))

  const open = (c: Chat) => {
    if (c.type === 'private') nav(`/chats/${c.id}`)
    else nav(`/chats/${c.id}`)
  }

  const preview = (c: Chat) => {
    if (c.lastMessageType === 'video') return <span className="row gap-6" style={{ display: 'inline-flex' }}><Icon name="video" size={13} />{t('videoMessage')}</span>
    return c.lastMessageText
  }

  const filters: Filter[] = ['all', 'private', 'group', 'saved']

  return (
    <div className="page">
      <div className="glass-panel page-head">
        <h1 className="page-title">{t('chats')}</h1>
        <span className="spacer" />
        <GlassButton variant="primary" style={{ padding: '10px 14px' }} onClick={() => nav('/chats/new')}>
          <Icon name="plus" size={18} /> {t('newChat')}
        </GlassButton>
      </div>
      <div className="row gap-6" style={{ padding: '10px 14px 4px', flexWrap: 'wrap' }}>
        {filters.map(f => (
          <button key={f} className={`glass-btn ${filter === f ? 'primary' : ''}`} style={{ padding: '7px 14px', fontSize: 13 }} onClick={() => setFilter(f)}>
            {t(f as any)}
          </button>
        ))}
      </div>
      <div className="scroll">
        <div className="list">
          {loadingChats && !chats.length && <div className="center-empty"><div className="typing-dots"><span /><span /><span /></div></div>}
          {!loadingChats && !sorted.length && (
            <div className="center-empty">
              <Icon name="chat" size={42} />
              <h2 style={{ fontSize: 17 }}>{t('noChats')}</h2>
              <GlassButton variant="primary" onClick={() => nav('/chats/new')}><Icon name="plus" size={16} /> {t('newChat')}</GlassButton>
            </div>
          )}
          {sorted.map(c => (
            <div key={c.id} className="chat-item" onClick={() => open(c)}>
              <GlassAvatar src={c.type === 'saved' ? undefined : c.avatarUrl} name={c.type === 'saved' ? t('saved') : title(c)} size={50} />
              <div className="meta">
                <div className="row">
                  <span className="name">{title(c)}</span>
                  <span className="time">{timeShort(c.lastMessageAt)}</span>
                </div>
                <div className="preview">{c.lastMessageText || c.lastMessageType === 'video' ? <>{c.lastMessageSenderId === user?.id ? `${t('you')}: ` : ''}{preview(c)}</> : (c.type === 'saved' ? t('savedDesc') : '')}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export async function openOrCreatePrivate(login: string) { return chatsApi.private(login) }

export function useInitials() { return initials }
