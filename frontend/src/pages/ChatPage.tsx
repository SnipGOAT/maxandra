import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/useAuthStore'
import { useChatStore } from '../store/useChatStore'
import { chatsApi, mediaApi, messagesApi, emojiApi, pinnedApi, usersApi, type FileMedia, type Message, type MessageType, type VideoMedia } from '../lib/api'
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
import { ParticleOverlay, type ParticleOverlayHandle } from '../components/common/ParticleOverlay'
import { GlassMap, type PeerLocation } from '../components/common/GlassMap'
import { deriveSharedKey, decryptMessage } from '../lib/crypto'
import { getPrivateKey } from '../store/useChatStore'
import { EmojiText } from '../components/emoji/EmojiText'
import { EmojiPicker } from '../components/emoji/EmojiPicker'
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
import { getSocket } from '../lib/socket'
import { useCall } from '../hooks/useCall'
import { CallButton } from '../components/call/CallButton'
import { timeShort } from '../lib/utils'
import { useSettingsStore } from '../store/useSettingsStore'

export default function ChatPage() {
  const { id, login } = useParams()
  const { t, lang } = useI18n()
  const nav = useNavigate()
  const user = useAuthStore(s => s.user)
  const { messages, setActive, activeChatId, appendMessage, replaceMessage, removeMessage, loadMessages, typingUsers, members, setMembers, chats, resetUnread, reactions, sendMessage, shareLocation, stopLocationSharing, setPeerLocation, removePeerLocation, locationSharing, peerLocations, triggerReactionRipple, muteChat, replyToMessageId, setReplyToMessageId } = useChatStore()
  const sendTyping = useSocketSendTyping(activeChatId || undefined)
  useSocketJoinChat(activeChatId || undefined)
  const [text, setText] = useState('')
  const [chat, setChat] = useState<any>(null)
  const [oldest, setOldest] = useState<string | null>(null)
  const [oldestSeq, setOldestSeq] = useState<number | null>(null)
  const [menuFor, setMenuFor] = useState<Message | null>(null)
  const [editing, setEditing] = useState<Message | null>(null)
  const [reactingFor, setReactingFor] = useState<string | null>(null)
  const [muteMenuOpen, setMuteMenuOpen] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const typingTimer = useRef<any>(null)
  const textRef = useRef('')
  const composerRef = useRef<HTMLInputElement>(null)
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false)

  const triggerReactionBurst = useCallback((messageId: string, emoji: string) => {
    triggerReactionRipple()
    if (!particleRef.current) return
    const el = document.querySelector(`[data-message-id="${messageId}"]`) as HTMLElement | null
    if (!el) return
    const rect = el.getBoundingClientRect()
    const container = el.parentElement?.parentElement
    if (!container) return
    const crect = container.getBoundingClientRect()
    particleRef.current.burst(
      rect.left + rect.width / 2 - crect.left,
      rect.top + rect.height / 2 - crect.top,
      emoji,
    )
  }, [triggerReactionRipple])

  useWebSocket()

  // Синхронизация реакций через WebSocket
  useEffect(() => {
    if (!activeChatId) return
    const socket = getSocket()
    if (!socket) return
    socket.on('message:reaction', (e: { chatId: string; messageId: string; userId: string; emoji: string | null }) => {
      if (e.chatId !== activeChatId || !e.emoji) return
      const state = useChatStore.getState()
      const byEmoji = { ...(state.reactions[e.messageId] || {}) }
      const cur = byEmoji[e.emoji] || { count: 0, mine: false }
      if (cur.mine) return // наше оптимистичное обновление уже применено
      byEmoji[e.emoji] = { count: cur.count + 1, mine: false }
      useChatStore.setState(s => ({ reactions: { ...s.reactions, [e.messageId]: byEmoji } }))
      triggerReactionBurst(e.messageId, e.emoji)
    })
    return () => {
      const s = getSocket()
      if (s) s.off('message:reaction')
    }
  }, [activeChatId, triggerReactionBurst])

  const chatId = id || activeChatId
  const peer = login ? null : (members[activeChatId || ''] || []).find((m: any) => m.id !== user?.id)
  const peerId = peer?.id || null
  const peerName = peer?.nickname || peer?.login || (chat?.type === 'saved' ? t('saved') : '')
  const canCall = Boolean(peerId && chat?.type === 'private')
  const locationBtn = locationSharing[chatId || ''] ? 'stop' as const : 'location' as const

  const myMember = (members[chatId || ''] || []).find((m: any) => m.id === user?.id)
  const myRole = myMember?.role as 'admin' | 'member' | 'owner' | 'subscriber' | undefined
  const isChannelSubscriber = Boolean(chat?.type === 'channel' && myRole === 'subscriber')
  const subscriberCount = (members[chatId || ''] || []).filter((m: any) => m.role !== 'owner').length

  useEffect(() => {
    if (!activeChatId) return
    const socket = getSocket()
    if (!socket) return

    socket.on('chat:location-start', (e: { chatId: string; userId: string }) => {
      if (e.chatId !== activeChatId) return
      void 0
    })

    socket.on('chat:location-update', async (e: { chatId: string; userId: string; ciphertext: string; iv: string }) => {
      if (e.chatId !== activeChatId) return
      const recipientId = peerId
      if (!recipientId) return
      try {
        const privKey = await getPrivateKey()
        if (!privKey) return
        const { data } = await usersApi.getE2eKey(recipientId)
        if (!data?.e2ePublicKey) return
        const shared = await deriveSharedKey(privKey, data.e2ePublicKey)
        const decrypted = await decryptMessage(e.ciphertext, e.iv, shared)
        const parsed = JSON.parse(decrypted) as { lat: number; lng: number }
        useChatStore.setState(s => ({
          peerLocations: { ...s.peerLocations, [activeChatId]: { userId: e.userId, lat: parsed.lat, lng: parsed.lng, nickname: peerName || '' } },
        }))
      } catch { void 0 }
    })

    socket.on('chat:location-stop', (e: { chatId: string; userId: string }) => {
      if (e.chatId !== activeChatId) return
      removePeerLocation(e.chatId)
    })

    return () => {
      const s = getSocket()
      if (s) {
        s.off('chat:location-start')
        s.off('chat:location-update')
        s.off('chat:location-stop')
      }
    }
  }, [activeChatId, peerId, peerName, removePeerLocation])

  const settings = useSettingsStore(s => s.settings)
  const call = useCall({ chatId: activeChatId || '', peerId: peerId || '', peerName, onCallEnded: () => {} })

  const audioCtxRef = useRef<AudioContext | null>(null)
  const playSound = useCallback(() => {
    if (!settings.soundNotifications) return
    try {
      const ctx = audioCtxRef.current || new (window.AudioContext || (window as any).webkitAudioContext)()
      audioCtxRef.current = ctx
      if (ctx.state === 'suspended') ctx.resume()
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = settings.soundName === 'chime' ? 'sine' : 'square'
      osc.frequency.setValueAtTime(settings.soundName === 'ding' ? 880 : settings.soundName === 'chime' ? 660 : 440, ctx.currentTime)
      gain.gain.setValueAtTime(0.1, ctx.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start()
      osc.stop(ctx.currentTime + 0.2)
    } catch { void 0 }
  }, [settings.soundNotifications, settings.soundName])

  const lastSoundMsgRef = useRef<string | null>(null)
  useEffect(() => {
    if (!messages.length) return
    const last = messages[messages.length - 1]
    if (last && last.senderId !== user?.id && last.id !== lastSoundMsgRef.current) {
      lastSoundMsgRef.current = last.id
      playSound()
    }
  }, [messages.length, playSound, user])

  useEffect(() => {
    if (login) {
      chatsApi.private(login).then(r => nav(`/chats/${r.data.id}`, { replace: true })).catch(() => nav('/chats', { replace: true }))
      return
    }
    if (!id) return
    setActive(id)
    loadChat(id)
  }, [id, login])

  async function loadChat(chatId: string) {
    try {
      const detail = await chatsApi.detail(chatId)
      setChat(detail.data)
      setMembers(chatId, detail.data.members || [])
      const pinned = detail.data.type === 'group'
        ? await pinnedApi.list(chatId).then((r: any) => r.data || []).catch(() => [] as any[])
        : []
      setPinned(pinned)
      setAutoDeleteSeconds(detail.data.autoDeleteAfter ?? null)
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
    await sendMessage(chatId, value, {
       replyToMessageId: replyToMessageId || undefined,
       scheduledAt: scheduleAt || undefined,
     })
     setReplyToMessageId(null)
    setScheduleAt(null)
  }

  async function toggleReaction(messageId: string, emoji: string) {
    const myId = user?.id
    if (!myId) return
    const state = useChatStore.getState()
    const cur = state.reactions[messageId]?.[emoji]
    const mine = cur ? cur.mine : false
    const prev = state.reactions[messageId]
    // оптимистичное обновление
    useChatStore.setState(s => {
      const byEmoji = { ...(s.reactions[messageId] || {}) }
      if (mine) {
        if (byEmoji[emoji]) byEmoji[emoji] = { count: Math.max(0, byEmoji[emoji].count - 1), mine: false }
        else delete byEmoji[emoji]
      } else {
        byEmoji[emoji] = { count: (byEmoji[emoji]?.count || 0) + 1, mine: true }
      }
      if (Object.keys(byEmoji).length === 0) delete s.reactions[messageId]
      return { reactions: { ...s.reactions, [messageId]: byEmoji } }
    })
    try {
      if (mine) await messagesApi.unReaction(messageId)
      else await messagesApi.reaction(messageId, emoji)
      triggerReactionBurst(messageId, emoji)
    } catch {
      useChatStore.setState({ reactions: prev ? { ...state.reactions, [messageId]: prev } : state.reactions })
    }
  }

  async function setMessageExpire(messageId: string) {
    if (!chatId) return
    const days = window.prompt(t('secretExpirePrompt') || 'Через сколько удалить? (час|день|неделя)', 'час')
    if (!days) return
    const multipliers: Record<string, number> = { час: 3600, день: 86400, неделя: 604800 }
    const sec = multipliers[days] || 3600
    const expiresAt = new Date(Date.now() + sec * 1000).toISOString()
    try {
      await messagesApi.expireAt(messageId, expiresAt)
      replaceMessage({ ...(messages.find(m => m.id === messageId) || {}), expiresAt } as any)
    } catch { void 0 }
  }

  async function forwardMessage(messageId: string) {
    const target = window.prompt(t('forwardToLogin') || 'Введите логин собеседника для пересылки')
    if (!target || !chatId) return
    try {
      const { data } = await chatsApi.private(target)
      const { data: msg } = await messagesApi.send(data.id, '', undefined, undefined, undefined, undefined, undefined, messageId)
      appendMessage(msg)
      nav(`/chats/${data.id}`)
    } catch { void 0 }
  }

  async function exportChat() {
    if (!chatId) return
    try {
      const { data } = await chatsApi.export(chatId, 'json')
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = data.filename || `chat-${chatId}.json`
      a.click()
      URL.revokeObjectURL(url)
    } catch { void 0 }
  }

  const insertEmoji = (shortcode: string) => {
    const input = composerRef.current
    const pos = input?.selectionStart ?? 0
    const end = input?.selectionEnd ?? pos
    const next = text.slice(0, pos) + `:${shortcode}:` + text.slice(end)
    setText(next)
    sendTyping(true)
    if (input) {
      input.focus()
      const finalPos = pos + `:${shortcode}:`.length
      requestAnimationFrame(() => input.setSelectionRange(finalPos, finalPos))
    }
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
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<Message[]>([])
  const [searching, setSearching] = useState(false)
  const [pinned, setPinned] = useState<any[]>([])
  const [scheduleAt, setScheduleAt] = useState<string | null>(null)
  const particleRef = useRef<ParticleOverlayHandle | null>(null)
  const [autoDeleteSeconds, setAutoDeleteSeconds] = useState<number | null>(null)

  const doSearch = async (q: string) => {
    if (!chatId || !q.trim()) { setSearchResults([]); setSearchQuery(q); return }
    setSearchQuery(q); setSearching(true)
    try { setSearchResults(await messagesApi.search(chatId, q).then(r => r.data || [])) }
    catch { setSearchResults([]) }
    finally { setSearching(false) }
  }

  const clearSearch = () => { setSearchQuery(''); setSearchResults([]); setSearching(false) }

  async function handleInviteLink() {
    if (!chatId || !chat) return
    try {
      const { data } = await chatsApi.channelInviteToken(chatId)
      const link = `maxandra://join-channel?token=${data.token}`
      await navigator.clipboard.writeText(link)
      alert(t('inviteLinkCopied'))
    } catch (err: any) {
      alert(err?.message || t('inviteLinkError'))
    }
  }

  const toggleSchedule = () => {
    if (scheduleAt) { setScheduleAt(null); return }
    const d = new Date(Date.now() + 5 * 60 * 1000)
    setScheduleAt(d.toISOString().slice(0, 16))
  }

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
    try { await messagesApi.edit(m.id, value); replaceMessage({ ...m, text: value, updatedAt: new Date().toISOString(), editedAt: new Date().toISOString() }) } catch {}
    setEditing(null)
  }

  const otherMembers = (members[chatId || ''] || []).filter((m: any) => m.id !== user?.id)
  const presence = otherMembers[0] || null
  const typingNickname = typingUsers[chatId || '']
  const statusOf = (m: Message) => (m.senderId === user?.id ? m.status : undefined)
  const isAdmin = chat?.type === 'group' && (members[chatId || ''] || []).some((m: any) => m.id === user?.id && (m.role === 'owner' || m.role === 'admin'))
/** Галочка статуса — на уровне модуля, чтобы не перемонтировать поддерево каждого сообщения. */
  function Checks({ s }: { s?: string }) {
    if (s === 'pending') return <span className="checks pending" title={t('sending')}>⏳</span>
    if (s === 'error') return <span className="checks error" title={t('sendFailed')}>⚠</span>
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
          <span className="page-sub">{chat?.type === 'channel' && isChannelSubscriber
      ? `${subscriberCount} ${subscriberCount === 1 ? t('subscriber') : t('subscribers')}`
      : (typingNickname ? <span className="row gap-6" style={{ display: 'inline-flex' }}><span className="typing-dots"><span /><span /><span /></span>{t('typing')}</span> : (chat?.type === 'saved' ? t('savedDesc') : otherMembers.length ? `${otherMembers.length + 1} ${t('members')}` : ''))}</span>
        </div>
        <span className="spacer" />
        {chat?.type === 'group' && <button className="glass-btn icon-btn" onClick={loadMore} aria-label={t('members')}><Icon name="users" /></button>}
         {canCall && (
           <>
             <CallButton chatId={activeChatId || ''} peerId={peerId} peerName={peerName} callType="audio" onCallStart={() => call.startCall('audio')} />
             <CallButton chatId={activeChatId || ''} peerId={peerId} peerName={peerName} callType="video" onCallStart={() => call.startCall('video')} />
           </>
         )}
         {chatId && chat?.type !== 'saved' && (
           <div style={{ position: 'relative' }}>
             <button
               className="glass-btn icon-btn"
               onClick={() => setMuteMenuOpen(!muteMenuOpen)}
               aria-label={t('mute')}
               title={t('mute')}
             >
               <Icon name={chatId && (chats.find(c => c.id === chatId)?.mutedUntil) && new Date(chats.find(c => c.id === chatId)!.mutedUntil!) > new Date() ? 'bellOff' : 'bell'} size={18} />
             </button>
             {muteMenuOpen && (
               <div className="mute-submenu mac-glass-panel" style={{ '--glass-fluidity': 0.8 } as any}>
                 <button className="glass-btn mute-option" onClick={async () => { setMuteMenuOpen(false); await muteChat(chatId, 3600 * 1000) }}><span>{t('mute1h')}</span></button>
                 <button className="glass-btn mute-option" onClick={async () => { setMuteMenuOpen(false); await muteChat(chatId, 8 * 3600 * 1000) }}><span>{t('mute8h')}</span></button>
                 <button className="glass-btn mute-option" onClick={async () => { setMuteMenuOpen(false); await muteChat(chatId, -1) }}><span>{t('muteForever')}</span></button>
               </div>
             )}
           </div>
         )}
        {chat?.type === 'channel' && myRole === 'owner' && (
          <button className="glass-btn icon-btn" onClick={handleInviteLink} aria-label={t('inviteLink')}>
            <Icon name="link" size={18} />
          </button>
        )}
        {chat?.type === 'group' && (
          <button className="glass-btn icon-btn" onClick={() => nav('/calls/group')} aria-label={t('callGroup')}>
            <Icon name="users" size={16} />
          </button>
        )}
        {searchQuery && (
          <button className="glass-btn icon-btn" onClick={clearSearch} aria-label={t('clearSearch')}>
            <Icon name="close" size={14} />
          </button>
        )}
        {chat?.type === 'group' && isAdmin && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{t('autoDelete')}</span>
            <select
              className="glass-input"
              value={autoDeleteSeconds == null ? 'off' : String(autoDeleteSeconds)}
              onChange={e => {
                const v = (e.target as HTMLSelectElement).value
                const seconds = v === 'off' ? null : Number(v)
                setAutoDeleteSeconds(seconds)
                chatsApi.autoDelete(chatId || '', seconds).catch(() => {})
              }}
              style={{ fontSize: 12, padding: '4px 8px', borderRadius: 6, background: 'var(--border-subtle)', border: 'none', color: 'inherit' }}
            >
              <option value="off">{t('autoDeleteOff')}</option>
              <option value="3600">{t('autoDeleteHour')}</option>
              <option value="86400">{t('autoDeleteDay')}</option>
              <option value="604800">{t('autoDeleteWeek')}</option>
            </select>
            <button className="glass-btn icon-btn" onClick={exportChat} aria-label={t('exportChat')}>
              <Icon name="download" size={14} />
            </button>
          </div>
        )}
      </div>

      {chatId && (
        <div className="search-bar">
          <input
            className="glass-input"
            value={searchQuery}
            onChange={e => setSearchQuery((e.target as HTMLInputElement).value)}
            onKeyDown={e => { if (e.key === 'Enter') doSearch((e.target as HTMLInputElement).value) }}
            placeholder={t('searchMessages')}
          />
          <button className="glass-btn icon-btn" onClick={() => doSearch(searchQuery)} aria-label={t('searchMessages')}>
            <Icon name="search" size={16} />
          </button>
          {searchQuery && <button className="glass-btn icon-btn" onClick={clearSearch} aria-label={t('clearSearch')}>
            <Icon name="close" size={14} />
          </button>}
        </div>
      )}

      <div
        className="scroll"
        ref={scrollRef}
        style={({ '--glass-fluidity': 0.5, backgroundImage: settings.chatWallpaper ? `url(${settings.chatWallpaper})` : 'none', backgroundSize: 'cover', backgroundPosition: 'center' } as any)}
        onDragOver={e => e.preventDefault()}
        onDragEnter={e => { e.preventDefault(); if (chat?.type !== 'saved') setIsDragging(true) }}
        onDragLeave={e => { e.preventDefault(); if (e.currentTarget.contains(e.relatedTarget as Node)) return; setIsDragging(false) }}
         onDrop={e => {
           e.preventDefault()
           setIsDragging(false)
           if (chatId) attachFiles(e.dataTransfer.files)
         }}
      >
        <ParticleOverlay ref={particleRef} />
        {isDragging && (
          <div className="drag-drop-overlay mac-glass-panel" style={{ '--glass-fluidity': 0.95 } as any}>
            <div className="drag-drop-content">
              <Icon name="upload" size={48} style={{ opacity: 0.7 }} />
              <span className="drag-drop-text">{t('dropFilesPrompt')}</span>
            </div>
          </div>
        )}
        <div className="messages">
          {oldest && messages.length >= 50 && !searchQuery && <button className="text-sm tap-target load-more" onClick={loadMore}>{t('loadMore')}</button>}
          {pinned.length > 0 && !searchQuery && (
            <div className="day-group pinned-section">
              <div className="day-divider"><span>{t('pinned')}</span></div>
              {pinned.map(p => {
                const m = p.message
                const mine = m.senderId === user?.id
                const video = videoOf(m)
                const voice = voiceOf(m)
                const files = filesOf(m)
                return (
                  <div key={m.id} className={`msg-row ${mine ? 'out' : ''} ${m.status === 'pending' ? 'pending' : ''} ${m.status === 'error' ? 'error' : ''} pinned-row`} data-message-id={m.id}>
                    <div
                      className={`bubble ${mine ? 'out' : 'in'} ${m.type === 'video' && video ? 'video' : ''} ${m.type === 'voice' && voice ? 'voice-bubble' : ''} pinned-bubble`}
                      onContextMenu={e => { e.preventDefault(); setMenuFor(m) }}
                    >
                      {video
                        ? <VideoMessageBubble media={video} meta={mine ? <Checks s={statusOf(m)} /> : undefined} onExpand={() => setExpandedVideo(video)} />
                        : voice
                          ? <VoiceMessageBubble voice={voice} out={mine} meta={mine ? <Checks s={statusOf(m)} /> : undefined} />
                          : m.type === 'image' && files.length
                            ? <ImageAttachment files={files} onOpen={i => setLightbox({ files: files.filter(isImageMedia), index: i })} />
                            : m.type === 'file' && files.length
                              ? <FileAttachment files={files} />
                              : <EmojiText text={m.text || ''} />}
                              {m.ciphertext && m.iv && <Icon name="lock" size={12} className="encrypted-icon" />}
                      <div className="msg-meta pinned-meta"><Checks s={statusOf(m)} /><span className="msg-time">{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span><span className="text-faint pinned-by">{t('pinnedBy')}</span></div>
                    </div>
                    <button className="glass-btn icon-btn" onClick={(e) => { e.stopPropagation(); pinnedApi.unpin(chatId || '', m.id).then(() => setPinned(pinned.filter(x => x.messageId !== m.id))).catch(() => {}) }} aria-label={t('unpin')}>
                      <Icon name="close" size={14} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
          {!messages.length && !searchQuery && <div className="center-empty"><Icon name="chat" size={38} /><p>{t('noMessages')}</p></div>}
          {searchQuery && searching && <div className="center-empty"><p>{t('searching')}</p></div>}
          {searchQuery && !searching && searchResults.length === 0 && <div className="center-empty"><Icon name="search" size={38} /><p>{t('noSearchResults')}</p></div>}
          {searchQuery && !searching && searchResults.length > 0 && (
            <div className="day-group">
              <div className="day-divider"><span>{t('searchResults')}</span></div>
              {searchResults.map(m => {
                const mine = m.senderId === user?.id
                const video = videoOf(m)
                const voice = voiceOf(m)
                const files = filesOf(m)
                return (
                  <div key={m.id} className={`msg-row ${mine ? 'out' : ''} ${m.status === 'pending' ? 'pending' : ''} ${m.status === 'error' ? 'error' : ''}`} data-message-id={m.id}>
                    <div
                      className={`bubble ${mine ? 'out' : 'in'} ${m.type === 'video' && video ? 'video' : ''} ${m.type === 'voice' && voice ? 'voice-bubble' : ''}`}
                      onContextMenu={e => { e.preventDefault(); setMenuFor(m) }}
                    >
                      {video
                        ? <VideoMessageBubble media={video} meta={mine ? <Checks s={statusOf(m)} /> : undefined} onExpand={() => setExpandedVideo(video)} />
                        : voice
                          ? <VoiceMessageBubble voice={voice} out={mine} meta={mine ? <Checks s={statusOf(m)} /> : undefined} />
                          : m.type === 'image' && files.length
                            ? <ImageAttachment files={files} onOpen={i => setLightbox({ files: files.filter(isImageMedia), index: i })} />
                            : m.type === 'file' && files.length
                              ? <FileAttachment files={files} />
                              : <EmojiText text={m.text || ''} />}
                              {m.ciphertext && m.iv && <Icon name="lock" size={12} className="encrypted-icon" />}
                      {m.replyToMessageId && <ReplyHint replied={m.replied} mine={mine} members={members[chatId || ''] || []} />}
                      {m.forwardToMessageId && <ForwardHint forwarded={m.forwarded} mine={mine} members={members[chatId || ''] || []} />}
                      <ReactionsRow message={m} mine={mine} onToggle={toggleReaction} />
                      <div className="msg-meta"><Checks s={statusOf(m)} /> <span className="msg-time">{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
          {!searchQuery && grouped.map(group => (
            <div key={group.day} className="day-group">
              <div className="day-divider"><span>{group.label}</span></div>
              {group.items.map(({ m, time }) => {
                const mine = m.senderId === user?.id
                const video = videoOf(m)
                const voice = voiceOf(m)
                const files = filesOf(m)
                const caption = m.text?.trim() || ''
                return (
                  <div key={m.id} className={`msg-row ${mine ? 'out' : ''} ${m.status === 'pending' ? 'pending' : ''} ${m.status === 'error' ? 'error' : ''}`} data-message-id={m.id}>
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
                              : <EmojiText text={m.text || ''} />}
                              {m.ciphertext && m.iv && <Icon name="lock" size={12} className="encrypted-icon" />}
                      {m.forwardToMessageId && <ForwardHint forwarded={m.forwarded} mine={mine} members={members[chatId || ''] || []} />}
                      <ReactionsRow message={m} mine={mine} onToggle={toggleReaction} />
                      {m.replyToMessageId && (
                        <ReplyHint replied={m.replied ?? findReplied(messages, m.replyToMessageId)} mine={mine} members={members[chatId || ''] || []} />
                      )}
                      {caption && m.type !== 'text' && m.type !== 'emoji' && <div className="bubble-caption">{caption}</div>}
                      {m.type !== 'video' && m.type !== 'voice' && (
                        <span className="bubble-meta">
                           {time}
                           {m.editedAt && (
                             <span className="edited-badge" title={t('edited')}>
                               <Icon name="edit" size={10} /> {t('edited')}
                             </span>
                           )}
                           {mine && <Checks s={statusOf(m)} />}
                         </span>
                      )}
                    </div>
                    <div className="msg-actions">
                      {mine && m.type === 'text' && (
                        <button className="msg-action" onClick={() => setEditing(m)} aria-label={t('editMessage')}><Icon name="edit" size={15} /></button>
                      )}
                       <button className="msg-action" onClick={() => setReplyToMessageId(m.id)} aria-label={t('reply')}>{m.id === replyToMessageId ? <Icon name="close" size={13} /> : <Icon name="reply" size={13} />}</button>
                      <button className="msg-action" onClick={(ev) => { ev.stopPropagation(); setReactingFor(m.id) }} aria-label={t('reaction')}>
                        <span style={{ fontSize: 13 }}>{Object.values(reactions[m.id] || {}).some(x => x.mine) ? '✓' : '+'}</span>
                      </button>
                      {reactingFor === m.id && (
                        <div className="reaction-picker">
                          {['👍','❤️','😂','🔥','👏','🎉','😮','😎'].map(emoji => (
                            <button key={emoji} className="msg-action" onClick={(ev) => { ev.stopPropagation(); toggleReaction(m.id, emoji); setReactingFor(null) }} style={{ padding: 4, fontSize: 18 }}>
                              {emoji}
                            </button>
                          ))}
                          <button className="msg-action" onClick={(ev) => { ev.stopPropagation(); setReactingFor(null) }} style={{ padding: 4, fontSize: 14 }}>✕</button>
                        </div>
                      )}
                      {mine && (
                        <button className="msg-action" onClick={() => setMessageExpire(m.id)} aria-label={m.expiresAt ? t('clearExpire') : t('setExpire')}>
                          <span style={{ fontSize: 13 }}>{m.expiresAt ? '⏳' : '⏱'}</span>
                        </button>
                      )}
                      {isAdmin && !pinned.some(p => p.messageId === m.id) && (
                        <button className="msg-action" onClick={() => pinnedApi.pin(chatId || '', m.id).then(() => pinnedApi.list(chatId || '').then((r: any) => setPinned(r.data || []))).catch(() => {})} aria-label={t('pin')}>
                          <Icon name="bookmark" size={13} />
                        </button>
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

      {peerLocations[chatId || ''] && chat?.type === 'private' && (
        <div className="location-map-wrapper">
          <GlassMap
            center={{ lat: peerLocations[chatId || '']!.lat, lng: peerLocations[chatId || '']!.lng }}
            peers={[peerLocations[chatId || '']!]}
          />
        </div>
      )}

      {!isChannelSubscriber && (
        <div className="mac-glass-panel composer" style={{ '--glass-fluidity': 0.7 } as any}>
        <button className="glass-btn icon-btn" onClick={() => document.getElementById('msg-file')?.click()} disabled={busy || !chatId} aria-label={t('attachFile')}><Icon name="paperclip" /></button>
        <input id="msg-file" type="file" accept="*/*" multiple hidden onChange={e => { const files = e.target.files; e.target.value = ''; void attachFiles(files) }} />
        <button className="glass-btn icon-btn media-btn" onClick={() => document.getElementById('msg-media')?.click()} disabled={busy || !chatId} aria-label={t('uploadPhoto')}><Icon name="image" /></button>
        <input id="msg-media" type="file" accept="image/*,video/*" multiple hidden onChange={e => { const files = e.target.files; e.target.value = ''; void attachFiles(files) }} />
        <button className="glass-btn icon-btn" onClick={() => setEmojiPickerOpen(true)} aria-label={t('emojiPicker')}>
          <Icon name="smile" size={18} />
        </button>
        <button className="glass-btn icon-btn" onClick={toggleSchedule} aria-label={t('schedule')}>
          <Icon name="clock" size={16} />
        </button>
        {scheduleAt && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              className="glass-input"
              type="datetime-local"
              value={scheduleAt}
              onChange={e => setScheduleAt((e.target as HTMLInputElement).value)}
              style={{ width: 170, padding: '8px 10px', fontSize: 13 }}
            />
            <button className="glass-btn icon-btn" onClick={() => setScheduleAt(null)} aria-label={t('clear')}>
              <Icon name="close" size={14} />
            </button>
          </div>
        )}
        {chat?.type === 'private' && peerId && (
          <button
            className={`glass-btn icon-btn ${locationBtn === 'stop' ? 'location-active' : ''}`}
            onClick={() => {
              const sharing = locationSharing[chatId || '']
              if (sharing) stopLocationSharing(chatId || '')
              else shareLocation(chatId || '')
            }}
            disabled={busy || !chatId}
            aria-label={locationBtn === 'stop' ? t('stopLocation') : t('shareLocation')}
            title={locationBtn === 'stop' ? t('stopLocation') : t('shareLocation')}
          >
            <Icon name="location" size={18} />
          </button>
        )}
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
          ref={composerRef}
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
      )}
      {isChannelSubscriber && (
        <div className="mac-glass-panel composer" style={{ '--glass-fluidity': 0.5 } as any}>
          <div style={{ padding: '12px 16px', textAlign: 'center', color: 'var(--text-secondary)' }}>
            {t('channelSubscriberNotice')}
          </div>
        </div>
      )}

      {replyToMessageId && (
         <ReplyPreviewBar message={messages.find(msg => msg.id === replyToMessageId)} members={members[chatId || ''] || []} onClear={() => setReplyToMessageId(null)} onFocus={() => composerRef.current?.focus()} />
      )}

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
      {emojiPickerOpen && (
        <EmojiPicker open onClose={() => setEmojiPickerOpen(false)} onSelect={insertEmoji} />
      )}
    </div>
  )
}

function findReplied(messages: Message[], id: string | undefined): Message | undefined {
  if (!id) return undefined
  return messages.find(m => m.id === id)
}

function memberNick(members: any[], senderId: string | undefined): string {
  if (!senderId) return ''
  const m = members.find((x: any) => x.id === senderId)
  return m?.nickname || m?.login || ''
}

function ReplyHint({ replied, mine, members }: { replied: { id: string; text: string | null; senderId: string; type: MessageType } | undefined; mine: boolean; members: any[] }) {
  const { t } = useI18n()
  if (!replied) return null
  const label = mine ? t('you') : memberNick(members, replied.senderId) || '-'
  const preview = String(replied.text || '').slice(0, 60)
  return (
    <div className="reply-hint">
      <span className="reply-label">{label}</span>
      <span className="reply-preview">{preview}</span>
    </div>
  )
}

function ReplyPreviewBar({ message, members, onClear, onFocus }: { message: Message | undefined; members: any[]; onClear: () => void; onFocus: () => void }) {
  const { t } = useI18n()
  if (!message) return null
  const author = memberNick(members, message.senderId) || message.senderId
  const preview = String(message.text || '').slice(0, 60)
  return (
    <div className="reply-preview-bar mac-glass-panel" style={{ '--glass-fluidity': 0.4 } as any} onClick={onFocus}>
      <Icon name="reply" size={14} />
      <div className="reply-preview-author">{author}</div>
      <div className="reply-preview-text" title={message.text || ''}>{preview}{String(message.text || '').length > 60 ? '…' : ''}</div>
      <button className="glass-btn icon-btn reply-clear" onClick={(e) => { e.stopPropagation(); onClear() }} aria-label={t('replyCancel')}>
        <Icon name="close" size={14} />
      </button>
    </div>
  )
}

function ForwardHint({ forwarded, mine, members }: { forwarded: { id: string; text: string; senderId: string; type: MessageType } | undefined; mine: boolean; members: any[] }) {
  const { t } = useI18n()
  if (!forwarded) return null
  const author = memberNick(members, forwarded.senderId) || forwarded.senderId
  return (
    <div className="forward-hint">
      <span className="forward-label">{t('forwardedFrom')}</span> <span className="forward-author">{author}</span>
    </div>
  )
}

function ReactionsRow({ message, mine, onToggle }: { message: Message; mine: boolean; onToggle: (messageId: string, emoji: string) => void }) {
  const { t } = useI18n()
  const reactions = message.reactions
  if (!reactions || Object.keys(reactions).length === 0) return null
  return (
    <div className="reactions-row">
      {Object.entries(reactions).map(([emoji, { count, mine: my }]) => (
        <button key={emoji} className="msg-action" onClick={() => onToggle(message.id, emoji)} style={{ padding: '2px 6px', fontSize: 12, borderRadius: 6 }}>
          {emoji} {count}{my ? ' ✓' : ''}
        </button>
      ))}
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
  const [value, setValue] = useState(message.text || '')
  return (
    <Modal title={t('editMessage')} onClose={onClose}>
      <input className="glass-input" value={value} onChange={e => setValue(e.target.value)} autoFocus />
      <div className="row gap-6" style={{ marginTop: 14 }}>
        <GlassButton variant="primary" style={{ flex: 1 }} onClick={() => onSave(message, value.trim() || message.text || '')}>{t('save')}</GlassButton>
        <GlassButton style={{ flex: 1 }} onClick={onClose}>{t('cancel')}</GlassButton>
      </div>
    </Modal>
  )
}

