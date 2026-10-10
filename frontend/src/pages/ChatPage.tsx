import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/useAuthStore'
import { useChatStore } from '../store/useChatStore'
import { chatsApi, mediaApi, messagesApi, type Message, type VideoMedia } from '../lib/api'
import { blobToDataUrl, captureFrame, probeVideo } from '../lib/video'
import { GlassAvatar, GlassButton, Modal } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'
import { VideoMessageBubble } from '../components/chat/VideoMessageBubble'
import { VideoPlayerModal } from '../components/chat/VideoPlayerModal'
import { VideoRecorderModal } from '../components/chat/VideoRecorderModal'
import type { RecordedClip } from '../hooks/useVideoRecorder'
import { useSocketJoinChat, useSocketSendTyping } from '../hooks/useWebSocket'
import { timeShort } from '../lib/utils'

export default function ChatPage() {
  const { id, login } = useParams()
  const { t } = useI18n()
  const nav = useNavigate()
  const user = useAuthStore(s => s.user)
  const { messages, setActive, activeChatId, appendMessage, replaceMessage, removeMessage, loadMessages, typingUsers, members, setMembers, chats } = useChatStore()
  const sendTyping = useSocketSendTyping(activeChatId || undefined)
  useSocketJoinChat(activeChatId || undefined)
  const [text, setText] = useState('')
  const [chat, setChat] = useState<any>(null)
  const [oldest, setOldest] = useState<string | null>(null)
  const [oldestSeq, setOldestSeq] = useState<number | null>(null)
  const [menuFor, setMenuFor] = useState<Message | null>(null)
  const [editing, setEditing] = useState<Message | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const typingTimer = useRef<any>(null)

  useEffect(() => {
    if (login) {
      chatsApi.private(login).then(r => nav(`/chats/${r.data.id}`, { replace: true })).catch(() => nav('/chats', { replace: true }))
      return
    }
    if (!id) return
    setActive(id)
    loadChat(id)
  }, [id, login])

  const chatId = id || activeChatId

  async function loadChat(chatId: string) {
    try {
      const detail = await chatsApi.detail(chatId)
      setChat(detail.data)
      setMembers(chatId, detail.data.members || [])
      const msgs = await loadMessages(chatId)
      setOldest(msgs.length ? msgs[0].createdAt : null)
      setOldestSeq(msgs.length ? msgs[0].seq ?? null : null)
      messagesApi.markRead(chatId).catch(() => {})
      requestAnimationFrame(() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight }))
    } catch { nav('/chats', { replace: true }) }
  }

  useEffect(() => {
    if (messages.length) scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages.length])

  async function loadMore() {
    if (!chatId || !oldest || oldestSeq === null || oldestSeq === undefined) return
    const before = oldest.includes(' ') ? new Date(oldest.replace(' ', 'T') + 'Z').getTime().toString() : new Date(oldest).getTime().toString()
    const older = await loadMessages(chatId, before, oldestSeq)
    if (older.length) {
      setOldest(older[0].createdAt)
      setOldestSeq(older[0].seq ?? null)
    }
  }

  async function send() {
    const value = text.trim()
    if (!value || !chatId) return
    setText('')
    sendTyping(false)
    const { data } = await messagesApi.send(chatId, value)
    appendMessage(data)
  }

  const [savedId, setSavedId] = useState<string | null>(null)
  useEffect(() => { chatsApi.saved().then(r => setSavedId(r.data?.id || null)).catch(() => {}) }, [])

  const [recorderOpen, setRecorderOpen] = useState(false)
  const [videoSending, setVideoSending] = useState(false)
  const [composerError, setComposerError] = useState<string | null>(null)
  const [expandedVideo, setExpandedVideo] = useState<VideoMedia | null>(null)

  async function sendVideoMessage(clip: RecordedClip) {
    if (!chatId) return
    setComposerError(null)
    setVideoSending(true)
    try {
      const dataUrl = await blobToDataUrl(clip.blob, clip.mime)
      if (!dataUrl) throw new Error(t('sendFailed'))
      const { data: uploaded } = await mediaApi.uploadVideo(dataUrl)
      if (!uploaded?.url) throw new Error(t('sendFailed'))
      let thumbnailUrl: string | undefined
      const poster = clip.poster || (await captureFrame(clip.url))
      if (poster) {
        try { thumbnailUrl = (await mediaApi.upload(poster)).data.url } catch { thumbnailUrl = undefined }
      }
      const probe = await probeVideo(clip.url)
      const measured = probe.duration || clip.duration || 0
      const media: VideoMedia = {
        videoUrl: uploaded.url,
        thumbnailUrl,
        duration: Math.max(0.1, Math.round(measured * 10) / 10),
        width: probe.width || clip.width || undefined,
        height: probe.height || clip.height || undefined,
        size: uploaded.size,
        mime: uploaded.mime || clip.mime,
      }
      const { data } = await messagesApi.send(chatId, '', undefined, 'video', media)
      appendMessage(data)
      setRecorderOpen(false)
    } catch (e: any) {
      setComposerError(e?.message || t('sendFailed'))
      throw e
    } finally {
      setVideoSending(false)
    }
  }

  async function attachImage(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f || !chatId) return
    const base64 = await new Promise<string>((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(String(r.result))
      r.onerror = reject
      r.readAsDataURL(f)
    }).catch(() => '')
    if (!base64.startsWith('data:image')) return
    const { data } = await mediaApi.upload(base64).catch(() => ({ data: null } as any))
    if (!data?.url) return
    await messagesApi.send(chatId, `[image]${data.url}`)
  }

  const onTyping = (v: string) => {
    setText(v)
    sendTyping(true)
    clearTimeout(typingTimer.current)
    typingTimer.current = setTimeout(() => sendTyping(false), 1500)
  }

  const doDelete = async (mode: 'me' | 'all') => {
    if (!menuFor) return
    const id2 = menuFor.id
    setMenuFor(null)
    try { await messagesApi.remove(id2, mode) } catch {}
    removeMessage(id2, mode)
  }

  const saveEdit = async (m: Message, value: string) => {
    try { await messagesApi.edit(m.id, value); replaceMessage({ ...m, text: value, updatedAt: new Date().toISOString() }) } catch {}
    setEditing(null)
  }

  const otherMembers = (members[chatId || ''] || []).filter((m: any) => m.id !== user?.id)
  const presence = otherMembers[0] || null
  const typingNickname = typingUsers[chatId || '']
  const statusOf = (m: Message) => (m.senderId === user?.id ? m.status : undefined)
  const Checks = ({ s }: { s?: string }) => (
    <span className="checks" style={{ color: s === 'read' ? '#7fb0ff' : 'inherit' }}>
      {s === 'sent' || !s ? '✓' : <Icon name="checkDouble" size={13} />}
    </span>
  )

  return (
    <div className="page">
      <div className="glass-panel page-head">
        <button className="glass-btn" style={{ padding: 10 }} onClick={() => nav('/chats')} aria-label="back"><Icon name="arrowLeft" /></button>
        <GlassAvatar src={chat?.type === 'saved' ? undefined : presence?.avatarUrl} name={chat?.title || presence?.nickname || t('saved')} size={40} online />
        <div className="col gap-6" style={{ minWidth: 0 }}>
          <span className="page-title" style={{ fontSize: 16, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{chat?.type === 'saved' ? t('saved') : (chat?.title || presence?.nickname || presence?.login || '')}</span>
          <span className="page-sub">{typingNickname ? <span className="row gap-6" style={{ display: 'inline-flex' }}><span className="typing-dots"><span /><span /><span /></span>{t('typing')}</span> : (chat?.type === 'saved' ? t('savedDesc') : otherMembers.length ? `${otherMembers.length + 1} ${t('members')}` : '')}</span>
        </div>
        <span className="spacer" />
        {chat?.type === 'group' && <button className="glass-btn" style={{ padding: 10 }} onClick={loadMore} aria-label="members"><Icon name="users" /></button>}
      </div>

      <div className="scroll" ref={scrollRef}>
        <div className="messages">
          {oldest && messages.length >= 50 && <button className="text-sm tap-target" style={{ alignSelf: 'center', marginBottom: 8 }} onClick={loadMore}>{t('loadMore')}</button>}
          {!messages.length && <div className="center-empty"><Icon name="chat" size={38} /><p>{t('noMessages')}</p></div>}
          {messages.map(m => {
            const mine = m.senderId === user?.id
            const meta = <>{timeShort(m.createdAt)}{m.updatedAt ? ' • ' + t('edited') : ''}{mine && <Checks s={statusOf(m)} />}</>
            return (
              <div key={m.id} className={`msg-row ${mine ? 'out' : ''}`}>
                <div
                  className={`bubble ${mine ? 'out' : 'in'} ${m.type === 'video' && m.media ? 'video' : ''}`}
                  onContextMenu={e => { e.preventDefault(); setMenuFor(m) }}
                  onDoubleClick={() => mine && m.type !== 'video' && setEditing(m)}
                >
                  {chat?.type === 'group' && !mine && <div className="text-faint" style={{ marginBottom: 2 }}>{presence?.nickname || members[chatId || '']?.find((x: any) => x.id === m.senderId)?.nickname || '—'}</div>}
                  {m.type === 'video' && m.media
                    ? <VideoMessageBubble media={m.media} meta={meta} onExpand={() => m.media && setExpandedVideo(m.media)} />
                    : (
                      <>
                        <span>{m.text}</span>
                        <span style={{ fontSize: 10, opacity: 0.7, marginLeft: 8 }}>{timeShort(m.createdAt)}{m.updatedAt ? ' • ' + t('edited') : ''}</span>
                        {mine && <Checks s={statusOf(m)} />}
                      </>
                    )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <div className="glass-panel composer">
        <button className="glass-btn" style={{ padding: 10 }} onClick={() => document.getElementById('msg-file')?.click()} aria-label={t('uploadPhoto')}><Icon name="image" /></button>
        <input id="msg-file" type="file" accept="image/*" hidden onChange={attachImage} />
        <button
          className={`glass-btn ${videoSending ? 'loading' : ''}`}
          style={{ padding: 10 }}
          onClick={() => { setComposerError(null); setRecorderOpen(true) }}
          disabled={videoSending || !chatId}
          aria-label={t('recordVideo')}
        >
          <Icon name="video" />
        </button>
        <input
          className="glass-input"
          value={text}
          onChange={e => onTyping(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
          placeholder={videoSending ? t('videoSending') : t('messagePlaceholder')}
        />
        <GlassButton variant="primary" style={{ padding: '10px 14px' }} onClick={send} disabled={!text.trim()} aria-label={t('send')}>
          <Icon name="send" size={18} />
        </GlassButton>
      </div>

      {composerError && <div className="composer-error">{composerError}</div>}

      {menuFor && (
        <Modal title={t('deleteMessage')} onClose={() => setMenuFor(null)}>
          <div className="col gap-6">
            {menuFor.senderId === user?.id && <GlassButton onClick={() => { setEditing(menuFor); setMenuFor(null) }}><Icon name="edit" size={16} /> {t('editMessage')}</GlassButton>}
            <GlassButton onClick={() => doDelete('me')}><Icon name="trash" size={16} /> {t('deleteForMe')}</GlassButton>
            {menuFor.senderId === user?.id && chat?.type !== 'saved' && (
              <GlassButton variant="danger" onClick={() => doDelete('all')}><Icon name="trash" size={16} /> {t('deleteForAll')}</GlassButton>
            )}
            <GlassButton onClick={() => setMenuFor(null)}>{t('cancel')}</GlassButton>
          </div>
        </Modal>
      )}

      {editing && (
        <EditModal message={editing} onClose={() => setEditing(null)} onSave={saveEdit} />
      )}

      {recorderOpen && <VideoRecorderModal open onClose={() => setRecorderOpen(false)} onSend={sendVideoMessage} />}
      {expandedVideo && <VideoPlayerModal media={expandedVideo} onClose={() => setExpandedVideo(null)} />}
    </div>
  )
}

function EditModal({ message, onClose, onSave }: { message: Message; onClose: () => void; onSave: (m: Message, v: string) => void }) {
  const { t } = useI18n()
  const [value, setValue] = useState(message.text)
  return (
    <Modal title={t('editMessage')} onClose={onClose}>
      <input className="glass-input" value={value} onChange={e => setValue(e.target.value)} autoFocus />
      <div className="row gap-6" style={{ marginTop: 14 }}>
        <GlassButton variant="primary" style={{ flex: 1 }} onClick={() => onSave(message, value.trim() || message.text)}>{t('save')}</GlassButton>
        <GlassButton style={{ flex: 1 }} onClick={onClose}>{t('cancel')}</GlassButton>
      </div>
    </Modal>
  )
}
