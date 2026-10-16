import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/useAuthStore'
import { useChatStore } from '../store/useChatStore'
import { chatsApi, mediaApi, messagesApi, type FileMedia, type Message, type VideoMedia } from '../lib/api'
import { blobToDataUrl, captureFrame, fileToDataUrl, probeVideo } from '../lib/video'
import {
  MAX_AUDIO_BYTES,
  MAX_FILE_BYTES,
  MAX_FILES_PER_MESSAGE,
  MAX_IMAGE_BYTES,
  MAX_MEDIA_DURATION_SECONDS,
  attachmentKind,
  filesOf,
  imageMimeForExt,
  isImageMedia,
  videoOf,
  voiceOf,
} from '../lib/media'
import { GlassAvatar, GlassButton, Modal } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'
import { VideoMessageBubble } from '../components/chat/VideoMessageBubble'
import { VideoPlayerModal } from '../components/chat/VideoPlayerModal'
import { VideoRecorderModal } from '../components/chat/VideoRecorderModal'
import { VoiceMessageBubble } from '../components/chat/VoiceMessageBubble'
import { VoiceRecorderModal } from '../components/chat/VoiceRecorderModal'
import { FileAttachment } from '../components/chat/FileAttachment'
import { ImageAttachment, ImageLightbox } from '../components/chat/ImageAttachment'
import type { RecordedClip } from '../hooks/useVideoRecorder'
import type { VoiceClip } from '../hooks/useVoiceRecorder'
import { useSocketJoinChat, useSocketSendTyping, useWebSocket } from '../hooks/useWebSocket'
import { useCall } from '../hooks/useCall'
import { CallButton } from '../components/call/CallButton'
import { IncomingCallModal } from '../components/call/IncomingCallModal'
import { ActiveCall } from '../components/call/ActiveCall'
import { timeShort } from '../lib/utils'
import { useSettingsStore } from '../store/useSettingsStore'

export default function ChatPage() {
  const { id, login } = useParams()
  const { t, lang } = useI18n()
  const nav = useNavigate()
  const user = useAuthStore(s => s.user)
  const { messages, setActive, activeChatId, appendMessage, replaceMessage, removeMessage, loadMessages, typingUsers, members, setMembers, chats, resetUnread } = useChatStore()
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
  const textRef = useRef('')

  useWebSocket()

  const peer = login ? null : (members[activeChatId || ''] || []).find((m: any) => m.id !== user?.id)
  const peerId = peer?.id || null
  const peerName = peer?.nickname || peer?.login || (chat?.type === 'saved' ? t('saved') : '')
  const canCall = Boolean(peerId && chat?.type === 'private')
  const call = useCall({ chatId: activeChatId || '', peerId: peerId || '', peerName, onCallEnded: () => {} })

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
      // Счётчик непрочитанного обнуляем локально: список чатов не перезагружается при
      // возврате. Сбрасываем только пока чат открыт и значение не менялось: иначе ответ
      // на старый запрос чтения затирал бы бейдж за сообщения, пришедшие после него
      // (в т.ч. восстановленные loadChats до того же числа).
      const unreadBefore = useChatStore.getState().chats.find(c => c.id === chatId)?.unreadCount
      messagesApi.markRead(chatId).then(() => {
        const state = useChatStore.getState()
        const stillOpen = state.activeChatId === chatId
        const unchanged = state.chats.find(c => c.id === chatId)?.unreadCount === unreadBefore
        if (stillOpen && unchanged) resetUnread(chatId)
      }).catch(() => {})
      requestAnimationFrame(() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight }))
    } catch { nav('/chats', { replace: true }) }
  }

  // держим снимок текста актуальным: он нужен, чтобы очистить только отправленную подпись
  useEffect(() => { textRef.current = text }, [text])

  // автоскролл вниз при новых сообщениях — мгновенно (auto), smooth тут только лаги
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !messages.length) return
    const isAtBottom = el.scrollHeight - el.scrollTop <= el.clientHeight + 40
    if (isAtBottom) el.scrollTo({ top: el.scrollHeight, behavior: 'auto' })
  }, [messages.length])

  // При уходе из чата сбрасываем активный чат: иначе список считает его «открытым»
  // и не обновляет счётчики непрочитанного для новых сообщений в нём.
  useEffect(() => () => setActive(null), [])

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
  const sendOnEnter = useSettingsStore(s => s.settings.sendOnEnter)
  useEffect(() => { chatsApi.saved().then(r => setSavedId(r.data?.id || null)).catch(() => {}) }, [])

  const [recorderOpen, setRecorderOpen] = useState(false)
  const [voiceOpen, setVoiceOpen] = useState(false)
  const [videoSending, setVideoSending] = useState(false)
  const [attaching, setAttaching] = useState(false)
  const [composerError, setComposerError] = useState<string | null>(null)
  const [expandedVideo, setExpandedVideo] = useState<VideoMedia | null>(null)
  const [lightbox, setLightbox] = useState<{ files: FileMedia[]; index: number } | null>(null)

  async function sendVideoMessage(clip: RecordedClip) {
    if (!chatId) return
    setComposerError(null)
    setVideoSending(true)
    try {
      await sendVideo({ blob: clip.blob, url: clip.url, mime: clip.mime, fallbackName: 'video-message', poster: clip.poster }, '')
      setRecorderOpen(false)
    } catch (e: any) {
      setComposerError(e?.message || t('sendFailed'))
      throw e
    } finally {
      setVideoSending(false)
    }
  }

  async function sendVoiceMessage(clip: VoiceClip) {
    if (!chatId) throw new Error(t('sendFailed'))
    setComposerError(null)
    if (clip.size > MAX_AUDIO_BYTES) throw new Error(t('audioTooLarge'))
    const dataUrl = await fileToDataUrl(clip.blob, clip.mime)
    if (!dataUrl.startsWith('data:audio')) throw new Error(t('sendFailed'))
    const { data: uploaded } = await mediaApi.uploadAudio(dataUrl)
    if (!uploaded?.url) throw new Error(t('sendFailed'))
    const { data } = await messagesApi.send(chatId, '', [uploaded.url], 'voice', {
      voice: { voiceUrl: uploaded.url, duration: clip.duration, waveform: clip.waveform, size: uploaded.size || clip.size, mime: uploaded.mime || clip.mime },
    })
    appendMessage(data)
    setVoiceOpen(false)
  }

  /**
   * Единый конвейер видеосообщения: запись с камеры и файл из галереи уходят
   * одним путём (постер → длительность → отправка с подписью).
   * `uploaded` можно передать уже загруженным файлом — тогда base64 не держится
   * в памяти до конца пакета вложений.
   */
  async function sendVideo(source: { blob?: Blob; dataUrl?: string; file?: File; uploaded?: { url: string; size: number; mime: string }; mime?: string; fallbackName?: string; url?: string; poster?: string }, caption: string) {
    if (!chatId) return
    const isBlob = !!source.blob
    let uploaded = source.uploaded
    if (!uploaded) {
      const dataUrl = source.dataUrl
        || (isBlob ? await blobToDataUrl(source.blob!, source.mime || 'video/webm') : await fileToDataUrl(source.file!))
      if (!dataUrl) throw new Error(t('sendFailed'))
      const { data } = await mediaApi.uploadFile(dataUrl, (source.file?.name || source.fallbackName || 'video'))
      if (!data?.url) throw new Error(t('sendFailed'))
      uploaded = data
    }
    if (!uploaded?.url) throw new Error(t('sendFailed'))
    // blob-запись обычно уже имеет object URL; если нет — создаём свой и обязательно освобождаем
    const ownedUrl = isBlob ? null : URL.createObjectURL(source.file!)
    const ownedBlobUrl = isBlob && !source.url ? URL.createObjectURL(source.blob!) : null
    const objectUrl = isBlob ? (source.url || ownedBlobUrl!) : ownedUrl!
    try {
      // постер и длительность считаем параллельно: последовательно они давали бы
      // до 11 с на одно видео и блокировали композер на Safari-пути
      const [poster, probe] = await Promise.all([
        (source.poster ? Promise.resolve(source.poster) : captureFrame(objectUrl)).catch(() => ''),
        probeVideo(objectUrl, MAX_MEDIA_DURATION_SECONDS),
      ])
      let thumbnailUrl: string | undefined
      if (poster) {
        try { thumbnailUrl = (await mediaApi.upload(poster)).data.url } catch { thumbnailUrl = undefined }
      }
      const media: VideoMedia = {
        videoUrl: uploaded.url,
        thumbnailUrl,
        duration: Math.max(0.1, probe.duration || 0.1),
        width: probe.width || undefined,
        height: probe.height || undefined,
        size: uploaded.size || (isBlob ? (source.blob as Blob).size : (source.file as File).size),
        mime: uploaded.mime || (source.file?.type || source.mime || 'video/mp4'),
      }
      const { data } = await messagesApi.send(chatId, caption, [uploaded.url], 'video', media)
      appendMessage(data)
    } finally {
      if (ownedUrl) URL.revokeObjectURL(ownedUrl)
      if (ownedBlobUrl) URL.revokeObjectURL(ownedBlobUrl)
    }
  }

  /** Прикрепление файлов любого типа: фото, видео (просмотр в чате) и документы. */
  async function attachFiles(list: FileList | null) {
    const picked = list ? Array.from(list).slice(0, MAX_FILES_PER_MESSAGE) : []
    if (!picked.length || !chatId) return
    setComposerError(null)
    setAttaching(true)
    const images: FileMedia[] = []
    const docs: FileMedia[] = []
    const videos: { file: File; uploaded: { url: string; size: number; mime: string } }[] = []
    let consumed = false
    // подпись достаётся только первому РЕАЛЬНО отправленному сообщению: расход
    // происходит после успешного await, поэтому сбой не съедает подпись
    const caption = textRef.current.trim()
    let pending: string | null = caption || null
    const takeCaption = () => pending ?? ''
    // во время отправки могли успеть набрать новый текст — стираем только снимок
    const clearCaption = () => { if (caption && textRef.current.trim() === caption) setText('') }
    try {
      for (const file of picked) {
        try {
          const kind = attachmentKind(file)
          // лимиты совпадают с путями загрузки бэкенда: фото 8 МБ, документы 100 МБ;
          // видео из галереи тоже уходит через /media/file, поэтому его лимит — файловый
          const limit = kind === 'image' ? MAX_IMAGE_BYTES : MAX_FILE_BYTES
          if (file.size > limit) {
            setComposerError(kind === 'image' ? t('imageTooLarge') : t('fileTooLarge'))
            continue
          }
          // кодируем один раз: dataUrl живёт только внутри итерации
          const dataUrl = await fileToDataUrl(file, kind === 'image' ? imageMimeForExt(file.name) : undefined)
          if (kind === 'image') {
            const { data } = await mediaApi.upload(dataUrl).catch(() => ({ data: null } as any))
            // mime берём из ответа (бэкенд считает его по фактическим байтам),
            // затем по расширению, затем по типу файла
            if (data?.url) images.push({ url: data.url, name: file.name || 'photo.jpg', size: file.size, mime: data.mime || imageMimeForExt(file.name) || file.type || 'image/jpeg' })
            else {
              // фото-маршрут не декодировал формат (bmp/heic…) — отправляем документом,
              // чтобы вложение не потерялось молча
              const fallback = await mediaApi.uploadFile(dataUrl, file.name).catch(() => ({ data: null } as any))
              if (fallback.data?.url) docs.push({ url: fallback.data.url, name: fallback.data.name || file.name, size: fallback.data.size || file.size, mime: fallback.data.mime || file.type || 'application/octet-stream' })
              else setComposerError(t('uploadFailed'))
            }
          } else if (kind === 'video') {
            // загружаем сразу и храним только результат: иначе base64 всех
            // выбранных видео держался бы в памяти до конца пакета
            const { data } = await mediaApi.uploadFile(dataUrl, file.name).catch(() => ({ data: null } as any))
            if (data?.url) videos.push({ file, uploaded: data })
            else setComposerError(t('uploadFailed'))
          } else {
            const { data } = await mediaApi.uploadFile(dataUrl, file.name).catch(() => ({ data: null } as any))
            if (data?.url) docs.push({ url: data.url, name: data.name || file.name, size: data.size || file.size, mime: data.mime || file.type || 'application/octet-stream' })
            else setComposerError(t('uploadFailed'))
          }
        } catch (e: any) {
          // сбой по одному файлу не должен отменять остальные вложения
          setComposerError(e?.message || t('uploadFailed'))
        }
      }
      // видео отправляем после цикла: порядок сообщений совпадает с порядком выбора,
      // и подпись не дублируется на каждом вложении
      for (const video of videos) {
        try {
          const used = takeCaption()
          await sendVideo({ file: video.file, uploaded: video.uploaded }, used)
          pending = null // подпись ушла — только теперь считаем её израсходованной
          consumed = true
        } catch (e: any) {
          setComposerError(e?.message || t('sendFailed'))
        }
      }
      if (images.length) {
        try {
          const used = takeCaption()
          const { data } = await messagesApi.send(chatId, used, images.map(f => f.url), 'image', { kind: 'image', files: images })
          appendMessage(data)
          pending = null
          consumed = true
        } catch (e: any) {
          setComposerError(e?.message || t('sendFailed'))
        }
      }
      if (docs.length) {
        try {
          const used = takeCaption()
          const { data } = await messagesApi.send(chatId, used, docs.map(f => f.url), 'file', { kind: 'file', files: docs })
          appendMessage(data)
          pending = null
          consumed = true
        } catch (e: any) {
          setComposerError(e?.message || t('sendFailed'))
        }
      }
    } catch (e: any) {
      setComposerError(e?.message || t('sendFailed'))
    } finally {
      // очистка в finally: иначе падение отправки оставляло бы подпись в композере
      if (consumed) clearCaption()
      setAttaching(false)
    }
  }

  const onTyping = (v: string) => {
    textRef.current = v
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
/** Галочка статуса — на уровне модуля, чтобы не перемонтировать поддерево каждого сообщения. */
function Checks({ s }: { s?: string }) {
  return (
    <span className="checks" style={{ color: s === 'read' ? '#7fb0ff' : 'inherit' }}>
      {s === 'sent' || !s ? '✓' : <Icon name="checkDouble" size={13} />}
    </span>
  )
}

  /**
   * Сообщения, сгруппированные по дням. Время и подпись дня считаем здесь один раз:
   * иначе каждый символ в композере пересчитывал бы timeShort/dayLabel для всей истории.
   */
  const grouped = useMemo(() => {
    const out: { day: string; label: string; items: { m: Message; time: string }[] }[] = []
    for (const m of messages) {
      const day = dayKey(m.createdAt)
      const last = out[out.length - 1]
      if (last && last.day === day) last.items.push({ m, time: timeShort(m.createdAt) })
      else out.push({ day, label: dayLabel(day, lang), items: [{ m, time: timeShort(m.createdAt) }] })
    }
    return out
  }, [messages, lang])

  const busy = videoSending || attaching

  return (
    <div className="page">
      <div className="mac-glass-panel page-head" style={{ '--glass-fluidity': 0.7 } as any}>
        <button className="glass-btn icon-btn" onClick={() => nav('/chats')} aria-label={t('back')}><Icon name="arrowLeft" /></button>
        <GlassAvatar src={chat?.type === 'saved' ? undefined : presence?.avatarUrl} name={chat?.title || presence?.nickname || t('saved')} size={40} online />
        <div className="col gap-6" style={{ minWidth: 0 }}>
          <span className="page-title">{chat?.type === 'saved' ? t('saved') : (chat?.title || presence?.nickname || presence?.login || '')}</span>
          <span className="page-sub">{typingNickname ? <span className="row gap-6" style={{ display: 'inline-flex' }}><span className="typing-dots"><span /><span /><span /></span>{t('typing')}</span> : (chat?.type === 'saved' ? t('savedDesc') : otherMembers.length ? `${otherMembers.length + 1} ${t('members')}` : '')}</span>
        </div>
        <span className="spacer" />
        {chat?.type === 'group' && <button className="glass-btn icon-btn" onClick={loadMore} aria-label={t('members')}><Icon name="users" /></button>}
        {canCall && (
          <>
            <CallButton chatId={activeChatId || ''} peerId={peerId} peerName={peerName} callType="audio" onCallStart={() => call.startCall('audio')} />
            <CallButton chatId={activeChatId || ''} peerId={peerId} peerName={peerName} callType="video" onCallStart={() => call.startCall('video')} />
          </>
        )}
      </div>

      <div className="scroll" ref={scrollRef} style={{ '--glass-fluidity': 0.5 } as any}>
        <div className="messages">
          {oldest && messages.length >= 50 && <button className="text-sm tap-target load-more" onClick={loadMore}>{t('loadMore')}</button>}
          {!messages.length && <div className="center-empty"><Icon name="chat" size={38} /><p>{t('noMessages')}</p></div>}
          {grouped.map(group => (
            <div key={group.day} className="day-group">
              <div className="day-divider"><span>{group.label}</span></div>
              {group.items.map(({ m, time }) => {
                const mine = m.senderId === user?.id
                const video = videoOf(m)
                const voice = voiceOf(m)
                const files = filesOf(m)
                const caption = m.text.trim()
                return (
                  <div key={m.id} className={`msg-row ${mine ? 'out' : ''}`}>
                    <div
                      className={`bubble ${mine ? 'out' : 'in'} ${m.type === 'video' && video ? 'video' : ''} ${m.type === 'voice' && voice ? 'voice-bubble' : ''}`}
                      onContextMenu={e => { e.preventDefault(); setMenuFor(m) }}
                      onDoubleClick={() => mine && m.type === 'text' && setEditing(m)}
                    >
                      {chat?.type === 'group' && !mine && (
                        <div className="text-faint bubble-author">
                          {members[chatId || '']?.find((x: any) => x.id === m.senderId)?.nickname || presence?.nickname || '—'}
                        </div>
                      )}
                      {video
                        ? <VideoMessageBubble media={video} meta={mine ? <Checks s={statusOf(m)} /> : undefined} onExpand={() => setExpandedVideo(video)} />
                        : voice
                          ? <VoiceMessageBubble voice={voice} out={mine} meta={mine ? <Checks s={statusOf(m)} /> : undefined} />
                          : m.type === 'image' && files.length
                            ? <ImageAttachment files={files} onOpen={i => setLightbox({ files: files.filter(isImageMedia), index: i })} />
                            : m.type === 'file' && files.length
                              ? <FileAttachment files={files} />
                              : <span className="bubble-text">{m.text}</span>}
                      {caption && m.type !== 'text' && <div className="bubble-caption">{m.text}</div>}
                      {m.type !== 'video' && m.type !== 'voice' && (
                        <span className="bubble-meta">{time}{m.updatedAt ? ` • ${t('edited')}` : ''}{mine && <Checks s={statusOf(m)} />}</span>
                      )}
                    </div>
                    <div className="msg-actions">
                      {mine && m.type === 'text' && (
                        <button className="msg-action" onClick={() => setEditing(m)} aria-label={t('editMessage')}><Icon name="edit" size={15} /></button>
                      )}
                      <button className="msg-action" onClick={() => setMenuFor(m)} aria-label={t('deleteMessage')}><Icon name="trash" size={15} /></button>
                    </div>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="mac-glass-panel composer" style={{ '--glass-fluidity': 0.7 } as any}>
        <button className="glass-btn icon-btn" onClick={() => document.getElementById('msg-file')?.click()} disabled={busy || !chatId} aria-label={t('attachFile')}><Icon name="paperclip" /></button>
        <input id="msg-file" type="file" accept="*/*" multiple hidden onChange={e => { const files = e.target.files; e.target.value = ''; void attachFiles(files) }} />
        <button className="glass-btn icon-btn media-btn" onClick={() => document.getElementById('msg-media')?.click()} disabled={busy || !chatId} aria-label={t('uploadPhoto')}><Icon name="image" /></button>
        <input id="msg-media" type="file" accept="image/*,video/*" multiple hidden onChange={e => { const files = e.target.files; e.target.value = ''; void attachFiles(files) }} />
        <button
          className={`glass-btn icon-btn ${videoSending ? 'loading' : ''}`}
          onClick={() => { setComposerError(null); setRecorderOpen(true) }}
          disabled={busy || !chatId}
          aria-label={t('recordVideo')}
        >
          <Icon name="video" />
        </button>
        <input
          className="glass-input"
          value={text}
          onChange={e => onTyping(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && sendOnEnter) { e.preventDefault(); send() } }}
          placeholder={videoSending ? t('videoSending') : attaching ? t('uploadingFile') : t('messagePlaceholder')}
        />
        {text.trim() ? (
          <button className="glass-btn primary icon-btn send-btn" onClick={send} aria-label={t('send')}>
            <Icon name="send" size={18} />
          </button>
        ) : (
          <button className="glass-btn primary icon-btn mic-btn" onClick={() => { setComposerError(null); setVoiceOpen(true) }} disabled={busy || !chatId} aria-label={t('recordVoice')}>
            <Icon name="mic" size={18} />
          </button>
        )}
      </div>

      {composerError && <div className="composer-error">{composerError}</div>}

      {menuFor && (
        <Modal title={t('deleteMessage')} onClose={() => setMenuFor(null)}>
          <div className="col gap-6">
            {menuFor.senderId === user?.id && menuFor.type === 'text' && <GlassButton onClick={() => { setEditing(menuFor); setMenuFor(null) }}><Icon name="edit" size={16} /> {t('editMessage')}</GlassButton>}
            <GlassButton onClick={() => doDelete('me')}><Icon name="trash" size={16} /> {t('deleteForMe')}</GlassButton>
            {menuFor.senderId === user?.id && chat?.type !== 'saved' && (
              <GlassButton variant="danger" onClick={() => doDelete('all')}><Icon name="trash" size={16} /> {t('deleteForAll')}</GlassButton>
            )}
            <GlassButton onClick={() => setMenuFor(null)}>{t('cancel')}</GlassButton>
          </div>
        </Modal>
      )}

      {editing && <EditModal message={editing} onClose={() => setEditing(null)} onSave={saveEdit} />}

      {recorderOpen && <VideoRecorderModal open onClose={() => setRecorderOpen(false)} onSend={sendVideoMessage} />}
      {voiceOpen && <VoiceRecorderModal open onClose={() => setVoiceOpen(false)} onSend={sendVoiceMessage} />}
      {expandedVideo && <VideoPlayerModal media={expandedVideo} onClose={() => setExpandedVideo(null)} />}
      {lightbox && (
        <ImageLightbox
          images={lightbox.files}
          index={lightbox.index}
          onClose={() => setLightbox(null)}
          onIndex={index => setLightbox(l => (l ? { ...l, index } : l))}
        />
      )}
      {call.state === 'incoming' && (
        <IncomingCallModal
          peerName={peerName || ''}
          callType={call.type === 'video' ? 'video' : 'audio'}
          onAccept={() => call.acceptCall()}
          onReject={() => call.rejectCall()}
        />
      )}
      {call.state === 'active' && (
        <ActiveCall
          peerName={peerName || ''}
          callType={call.type === 'video' ? 'video' : 'audio'}
          isMuted={call.isMuted}
          isCameraOff={call.isCameraOff}
          localStream={call.localStream}
          remoteStream={call.remoteStream}
          onToggleMute={call.toggleMute}
          onToggleCamera={call.toggleCamera}
          onEnd={call.endCall}
        />
      )}
    </div>
  )
}

function dayKey(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso.includes(' ') ? iso.replace(' ', 'T') + 'Z' : iso)
  return d.toDateString()
}

/** «Сегодня» / «Вчера» / дата в локали пользователя. */
function dayLabel(key: string, lang: string): string {
  if (!key) return ''
  const d = new Date(key)
  const now = new Date()
  const today = now.toDateString()
  const yesterday = new Date(now.getTime() - 864e5).toDateString()
  if (key === today) return lang === 'ru' ? 'Сегодня' : 'Today'
  if (key === yesterday) return lang === 'ru' ? 'Вчера' : 'Yesterday'
  return d.toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-US', { day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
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
