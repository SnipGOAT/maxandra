import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/useAuthStore'
import { useChatStore } from '../store/useChatStore'
import { useSettingsStore } from '../store/useSettingsStore'
import { useWebSocket } from '../hooks/useWebSocket'
import { getSocketAsync } from '../lib/socket'
import { chatsApi, messagesApi, type Chat, type Message } from '../lib/api'
import { timeShort, cn } from '../lib/utils'
import { GlassAvatar, GlassButton } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'
import { EmojiText } from '../components/emoji/EmojiText'

const MOBILE_BREAK = 768

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia(query).matches
  )
  useEffect(() => {
    const mq = window.matchMedia(query)
    const onChange = () => setMatches(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [query])
  return matches
}

export default function ChatsPage() {
  const { id } = useParams()
  const { t } = useI18n()
  const nav = useNavigate()
  const user = useAuthStore(s => s.user)
  const isMobile = useMediaQuery(`(max-width: ${MOBILE_BREAK}px)`)

  const {
    chats,
    messages,
    activeChatId,
    loadingChats,
    loaded,
    loadChats,
    setActive,
    setActiveChat,
    loadMessages,
    sendMessage,
    setReplyToMessageId,
    replyToMessageId,
  } = useChatStore()

  const sendOnEnter = useSettingsStore(s => s.settings.sendOnEnter)

  const [text, setText] = useState('')
  const [chat, setChat] = useState<Chat | null>(null)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  // Initialize WebSocket + load chats on mount
  useWebSocket()
  useEffect(() => {
    void getSocketAsync()
    if (!loaded) { void loadChats() }
  }, [loaded, loadChats])

  // Sync active chat from URL param
  useEffect(() => {
    if (!id) {
      setActive(null)
      return
    }
    setActiveChat(id)
    loadChat(id)
  }, [id, setActiveChat, setActive, loadChat])

  async function loadChat(chatId: string) {
    try {
      setLoadingMessages(true)
      const detail = await chatsApi.detail(chatId)
      setChat(detail.data)
      const msgs = await loadMessages(chatId)
      void msgs
    } catch {
      setChat(null)
    } finally {
      setLoadingMessages(false)
    }
  }

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    if (!scrollRef.current || !messages.length) return
    const el = scrollRef.current
    const isAtBottom = el.scrollHeight - el.scrollTop <= el.clientHeight + 60
    if (isAtBottom) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'auto' })
    }
  }, [messages.length])

  const currentChat = chats.find(c => c.id === activeChatId) || chat
  const sortedChats = useMemo(
    () => [...chats].sort((a, b) => {
      const ta = new Date(a.lastMessageAt || 0).getTime()
      const tb = new Date(b.lastMessageAt || 0).getTime()
      return tb - ta
    }),
    [chats]
  )
  const visibleChats = useMemo(
    () => (showArchived ? sortedChats : sortedChats.filter(c => !c.archived)),
    [sortedChats, showArchived]
  )

  const chatTitle = (c: Chat): string => {
    if (c.type === 'saved') return t('saved')
    return c.title || c.type === 'private' ? (user?.id === c.createdBy ? 'Вы' : '') : ''
  }

  const peer = currentChat?.type === 'private'
    ? (useChatStore.getState().members[activeChatId || ''] || []).find((m: any) => m.id !== user?.id)
    : null

  const displayName = currentChat?.type === 'saved'
    ? t('saved')
    : currentChat?.title || peer?.nickname || peer?.login || ''

  const isMuted = (c: Chat): boolean =>
    Boolean(c.mutedUntil && new Date(c.mutedUntil) > new Date())

  const handleBack = () => {
    setActive(null)
    nav('/chats', { replace: true })
  }

  const handleSend = async () => {
    const value = text.trim()
    if (!value || !activeChatId) return
    setText('')
    await sendMessage(activeChatId, value, { replyToMessageId: replyToMessageId || undefined })
    setReplyToMessageId(null)
  }

  const handleKeyPress = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && sendOnEnter) {
      e.preventDefault()
      void handleSend()
    }
  }

  const openChat = (c: Chat) => {
    setActiveChat(c.id)
    nav(`/chats/${c.id}`, { replace: true })
  }

  const showSidebar = !isMobile || !activeChatId
  const showChatView = !isMobile || Boolean(activeChatId)

  return (
    <div className="chat-layout">
      {/* ── Sidebar ── */}
      <aside className={`sidebar${showSidebar ? '' : ' hidden'}`}>
        <div className="sidebar-header">
          <GlassButton
            variant="primary"
            style={{ flex: 1 }}
            onClick={() => nav('/chats/new')}
          >
            <Icon name="plus" size={16} /> {t('newChat')}
          </GlassButton>
          <GlassButton onClick={() => setShowArchived(!showArchived)}>
            <Icon name={showArchived ? 'bookmark' : 'clock'} size={16} />
          </GlassButton>
          <GlassButton onClick={() => nav('/settings')}>
            <Icon name="settings" size={16} />
          </GlassButton>
        </div>

        <div className="chat-list">
          {loadingChats && !chats.length ? (
            <div className="center-empty">
              <div className="typing-dots"><span /><span /><span /></div>
            </div>
          ) : !visibleChats.length ? (
            <div className="center-empty">
              <Icon name="chat" size={42} />
              <h3>{t('noChats')}</h3>
            </div>
          ) : (
            visibleChats.map((c, i) => (
              <div
                key={c.id}
                className={cn(
                  'chat-list-item',
                  activeChatId === c.id && 'active',
                  isMuted(c) && 'muted'
                )}
                style={{ ['--i' as string]: String(Math.min(i, 8)) }}
                onClick={() => openChat(c)}
              >
                <div className="avatar">
                  <GlassAvatar
                    src={c.avatarUrl}
                    name={c.title || t('saved')}
                    size={48}
                    online={c.lastMessageType !== 'text' && !c.archived}
                  />
                </div>
                <div className="meta">
                  <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                    <span className="name">{c.title || t('saved')}</span>
                    {c.unreadCount && c.lastMessageSenderId !== user?.id && (
                      <span className="unread-badge">{c.unreadCount > 99 ? '99+' : c.unreadCount}</span>
                    )}
                    <span className="spacer" />
                    <span className="time">{timeShort(c.lastMessageAt)}</span>
                  </div>
                  <div className="preview">
                    <EmojiText text={c.lastMessageText || ''} />
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </aside>

      {/* ── Chat View ── */}
      {showChatView && (
        <div className="chat-view">
          {/* Chat header */}
          {/* Chat header */}
          <div className="chat-header">
            {isMobile && (
              <button
                className="glass-btn icon-btn chat-back-btn"
                onClick={handleBack}
                aria-label={t('back')}
              >
                <Icon name="arrowLeft" size={20} />
              </button>
            )}
            <GlassAvatar
              src={currentChat?.type === 'saved' ? undefined : (peer?.avatarUrl || currentChat?.avatarUrl)}
              name={displayName}
              size={42}
              online={Boolean(peer)}
            />
            <div className="col" style={{ minWidth: 0, flex: 1 }}>
              <span className="chat-title">{displayName}</span>
              {peer && (
                <span className="chat-subtitle">
                  {peer?.nickname || peer?.login || t('online')}
                </span>
              )}
            </div>
            <div className="header-actions">
              <button className="glass-btn icon-btn" aria-label={t('searchMessages')}>
                <Icon name="search" size={18} />
              </button>
              <button className="glass-btn icon-btn" aria-label={t('mute')}>
                <Icon name="bell" size={18} />
              </button>
              <button className="glass-btn icon-btn" aria-label="More">
                <Icon name="moreVertical" size={16} />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div className="scroll messages" ref={scrollRef}>
            {(!activeChatId || loadingMessages) ? (
              <div className="center-empty">
                <div className="typing-dots"><span /><span /><span /></div>
              </div>
            ) : !messages.length ? (
              <div className="empty-state">
                <div className="empty-icon">
                  <Icon name="chat" size={56} />
                </div>
                <h3>{t('noMessages')}</h3>
                <p>{t('messagePlaceholder')}</p>
              </div>
            ) : (
              <div className="messages-inner">
                {dayGroups(messages).map(group => (
                  <div key={group.day} className="day-group">
                    <div className="day-divider"><span>{group.label}</span></div>
                    {group.items.map(m => renderMessage(m))}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Reply preview */}
          {replyToMessageId && (
            <div className="reply-preview">
              <div className="reply-content">
                <span className="reply-label">{t('reply')}</span>
              </div>
              <button
                className="glass-btn icon-btn"
                onClick={() => setReplyToMessageId(null)}
                aria-label={t('cancel')}
              >
                <Icon name="close" size={14} />
              </button>
            </div>
          )}

          {/* Composer */}
          <div className="composer">
            <button
              className="glass-btn icon-btn"
              aria-label={t('attachFile')}
              disabled={!activeChatId}
            >
              <Icon name="paperclip" size={18} />
            </button>
            <div className="composer-input-wrap">
              <input
                className="glass-input"
                value={text}
                onChange={e => setText(e.target.value)}
                onKeyDown={handleKeyPress}
                placeholder={activeChatId ? t('messagePlaceholder') : 'Выберите чат'}
                disabled={!activeChatId || loadingMessages}
              />
            </div>
            <div className="composer-actions">
              <button
                className="glass-btn icon-btn"
                aria-label={t('emojiPicker')}
                disabled={!activeChatId}
              >
                <Icon name="smile" size={18} />
              </button>
              <GlassButton
                variant="primary"
                className="send-btn"
                onClick={handleSend}
                disabled={!activeChatId || !text.trim() || loadingMessages}
                aria-label={t('send') || 'Отправить'}
              >
                <Icon name="send" size={16} />
              </GlassButton>
            </div>
          </div>
        </div>
      )}
    </div>
  )

  function renderMessage(m: Message) {
    const mine = m.senderId === user?.id
    const ts = new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    const reply = m.replyToMessageId ? messages.find(msg => msg.id === m.replyToMessageId) : null

    return (
      <div
        key={m.id}
        className={cn('msg-row', mine ? 'out' : 'in')}
        data-message-id={m.id}
      >
        <div
          className={cn(
            'bubble',
            mine ? 'out' : 'in',
            m.type === 'voice' && 'voice-bubble',
            m.type === 'video' && 'video'
          )}
        >
          {reply && (
            <div className="reply-hint">
              <span className="reply-author">{reply.senderId === user?.id ? t('you') : ''}</span>
              <span className="reply-text">
                <EmojiText text={reply.text || ''} />
              </span>
            </div>
          )}
          {m.type === 'voice' && m.media && 'voice' in m.media && (
            <div className="voice-msg" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Icon name="mic" size={16} />
              <span>{Math.round((m.media as any).voice.duration)}s</span>
            </div>
          )}
          {m.text && (
            <div className="bubble-text">
              <EmojiText text={m.text} />
            </div>
          )}
          <div className="bubble-meta">
            <span className="msg-time">{ts}</span>
            {mine && (
              <span className={cn('checks', m.status === 'read' && 'read', m.status === 'error' && 'error')}>
                {m.status === 'sent' || !m.status ? '✓' : <Icon name="checkDouble" size={12} />}
              </span>
            )}
          </div>
        </div>
      </div>
    )
  }
}

function dayKey(iso: string): string {
  const d = new Date(iso.includes(' ') ? iso.replace(' ', 'T') + 'Z' : iso)
  return d.toISOString().slice(0, 10)
}

function dayLabel(key: string, lang: string): string {
  try {
    const d = new Date(key)
    const now = new Date()
    const yesterday = new Date(now)
    yesterday.setDate(yesterday.getDate() - 1)
    if (d.toDateString() === now.toDateString()) return 'Сегодня'
    if (d.toDateString() === yesterday.toDateString()) return 'Вчера'
    return d.toLocaleDateString(lang, { day: 'numeric', month: 'long' })
  } catch {
    return key
  }
}

function dayGroups(messages: Message[]) {
  const out: { day: string; label: string; items: Message[] }[] = []
  for (const m of messages) {
    const day = dayKey(m.createdAt)
    const last = out[out.length - 1]
    if (last && last.day === day) last.items.push(m)
    else out.push({ day, label: dayLabel(day, 'ru'), items: [m] })
  }
  return out
}
