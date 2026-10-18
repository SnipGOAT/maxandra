export type PrivacyLevel = 'everyone' | 'contacts' | 'nobody'
export type AutoDownload = 'always' | 'wifi' | 'never'

export interface AppSettings {
  sendOnEnter: boolean
  showTyping: boolean
  autoDownload: AutoDownload
  saveToGallery: boolean
  fontSize: 'small' | 'medium' | 'large'
  bubbleStretch: boolean
  privacyLastSeen: PrivacyLevel
  privacyProfilePhoto: PrivacyLevel
  privacyPhoneNumber: PrivacyLevel
  privacyMessages: PrivacyLevel
  privacyGroups: PrivacyLevel
  linkPreviews: boolean
  glassFluidity: number
  dnd: boolean
  soundNotifications: boolean
  soundName: string
  chatWallpaper: string
  accentColor: string
  themeSchedule: { enabled: boolean; start: string; end: string }
  lockPin: string
  lockEnabled: boolean
  reducedMotion: boolean
}

export interface AuthUser {
  id: string
  login: string
  email: string
  nickname?: string
  avatarUrl?: string
  birthDate?: string
  phone?: string
  status?: string
   isTwoFactorEnabled?: boolean
   e2ePublicKey?: string | null
   createdAt?: string
  settings?: AppSettings
}

export type MessageType = 'text' | 'video' | 'voice' | 'file' | 'image' | 'emoji'

export interface Chat {
  id: string
  type: 'private' | 'group' | 'saved' | 'channel'
  title?: string
  avatarUrl?: string
  description?: string
  isPrivate?: boolean
  createdBy?: string
  lastMessageId?: string
  lastMessageText?: string
  lastMessageType?: MessageType
  /** Код подписи вложения для превью (ключ i18n) и её деталь: count/имя файла. */
  lastMessageLabel?: string
  lastMessageDetail?: string
  /** true — lastMessageText служебный, false — подпись автора, null — обычный текст. */
  lastMessageIsService?: boolean
  lastMessageAt?: string
  lastMessageSenderId?: string
  lastReadMessageId?: string
  unreadCount?: number
  /** Архивирован для текущего пользователя — скрыт из основного списка. */
  archived?: boolean
  /** Автоудаление сообщений чата через N секунд (null — выключено). */
  autoDeleteAfter?: number
  /** Глушение уведомлений до этой даты (null — не глушить, ISO). */
  mutedUntil?: string | null
}

export interface VideoMedia {
  videoUrl: string
  thumbnailUrl?: string
  duration: number
  width?: number
  height?: number
  size?: number
  mime?: string
}

export interface VoiceMedia {
  voiceUrl: string
  duration: number
  waveform: number[]
  size: number
  mime: string
}

export interface FileMedia {
  url: string
  name: string
  size: number
  mime: string
}

export type MessageMedia =
  | VideoMedia
  | { kind: 'voice'; voice: VoiceMedia }
  | { kind: 'image' | 'file'; files: FileMedia[] }

export interface Message {
  id: string
  chatId: string
  senderId: string
   text: string | null
   ciphertext?: string | null
   iv?: string | null
  status: 'pending' | 'sent' | 'delivered' | 'read' | 'error'
  type: MessageType
  attachments?: string[]
  media?: MessageMedia | null
  /** ID сообщения, на которое отвечает это сообщение (реплай). */
  replyToMessageId?: string
  /** ID исходного сообщения при пересылке (forward). */
  forwardToMessageId?: string
  /** Таймер самоликвидации (ISO). */
  expiresAt?: string
  /** Время отложенной отправки (ISO). */
  scheduledAt?: string
  /** Снимок целевого сообщения реплая (отправляется бэкендом в message:new). */
  replied?: { id: string; text: string; senderId: string; type: MessageType }
  /** Снимок пересылаемого сообщения (отправляется бэкендом в message:new). */
  forwarded?: { id: string; text: string; senderId: string; type: MessageType }
  /** Реакции на сообщение: emoji -> count, и propria реакция пользователя. */
  reactions?: Record<string, { count: number; mine: boolean }>
  createdAt: string
  updatedAt?: string
  editedAt?: string | null
  deletedAt?: string
  /** Монотонный курсор пагинации (доступен в ответе истории) */
  seq?: number
}

export type FolderType = 'private' | 'group' | 'saved' | 'channel'

export interface Folder {
  id: string
  userId?: string
  name: string
  color: string
  chatIds: string[]
  types: FolderType[]
  position: number
  createdAt?: string
}
