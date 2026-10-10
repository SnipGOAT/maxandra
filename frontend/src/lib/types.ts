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
  createdAt?: string
}

export interface Chat {
  id: string
  type: 'private' | 'group' | 'saved'
  title?: string
  avatarUrl?: string
  createdBy?: string
  lastMessageId?: string
  lastMessageText?: string
  lastMessageType?: 'text' | 'video'
  lastMessageAt?: string
  lastMessageSenderId?: string
  lastReadMessageId?: string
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

export interface Message {
  id: string
  chatId: string
  senderId: string
  text: string
  status: 'sent' | 'delivered' | 'read'
  type: 'text' | 'video'
  attachments?: string[]
  media?: VideoMedia | null
  createdAt: string
  updatedAt?: string
  deletedAt?: string
  /** Монотонный курсор пагинации (доступен в ответе истории) */
  seq?: number
}
