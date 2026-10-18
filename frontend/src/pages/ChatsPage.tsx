import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/useAuthStore'
import { useChatStore } from '../store/useChatStore'
import { foldersApi, chatsApi, type Chat, type Folder, type FolderType } from '../lib/api'
import { mediaPreviewKey } from '../lib/media'
import { GlassAvatar, GlassButton } from '../components/common/Glass'
import { Icon } from '../components/common/Icon'
import { FoldersBar, type SystemFolder } from '../components/chat/FoldersBar'
import { FolderModal } from '../components/chat/FolderModal'
import { timeShort } from '../lib/utils'

export default function ChatsPage() {
  const { t } = useI18n()
  const nav = useNavigate()
  const user = useAuthStore(s => s.user)
  const { chats, loadChats, loadingChats } = useChatStore()
  const [folder, setFolder] = useState<SystemFolder | string>('all')
  const [folders, setFolders] = useState<Folder[]>([])
  const [editing, setEditing] = useState<Folder | null>(null)
  const [creating, setCreating] = useState(false)
  const [viewArchived, setViewArchived] = useState(false)

  useEffect(() => { loadChats() }, [])
  useEffect(() => { foldersApi.list().then(r => setFolders(r.data)).catch(() => {}) }, [])

  const refreshFolders = async () => {
    const { data } = await foldersApi.list().catch(() => ({ data: [] as Folder[] }))
    setFolders(data)
  }

  const visible = useMemo(() => {
    const base = folder === 'all' || folders.some(f => f.id === folder)
      ? chats
      : chats.filter(c => c.type === folder)
    // архив: показываем только архивные или только активные чаты
    const filtered = viewArchived ? base.filter(c => Boolean(c.archived)) : base.filter(c => !Boolean(c.archived))
    if (folder === 'all' || !folders.some(f => f.id === folder)) return filtered
    const active = folders.find(f => f.id === folder)!
    return filtered.filter(c => folderMatches(active, c))
  }, [chats, folder, folders, viewArchived])

  const sorted = useMemo(
    () => [...visible].sort((a, b) => new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime()),
    [visible],
  )

  // Заголовки чатов: название группы, имя собеседника у личных (заполняет бэкенд)
  const title = (c: Chat) => c.type === 'saved' ? t('saved') : c.title || t('chats')

  const open = (c: Chat) => nav(`/chats/${c.id}`)

  const toggleArchive = async (c: Chat) => {
    try {
      if (c.archived) await chatsApi.unarchive(c.id)
      else await chatsApi.archive(c.id)
      setChatsArchived(c.id, !c.archived)
    } catch {}
  }

  const setChatsArchived = (id: string, archived: boolean) => {
    useChatStore.setState(state => {
      return {
        chats: state.chats.map(chat => {
          if (chat.id === id) return { ...chat, archived: archived }
          return chat
        }),
      }
    })
  }

  const preview = (c: Chat) => {
    const parts = previewParts(c)
    const icon = parts.icon || 'file'
    if (parts.kind === 'caption') return <span className="row gap-6" style={{ display: 'inline-flex' }}>{c.lastMessageType !== 'text' ? <Icon name={icon} size={13} /> : null}{parts.text}</span>
    if (parts.kind === 'label') return <span className="row gap-6" style={{ display: 'inline-flex' }}><Icon name={icon} size={13} />{t(parts.labelKey as any)}{parts.detail}</span>
    return <>{parts.text}</>
  }

  return (
    <div className="page" style={{ height: '100%', flex: 1, display: 'flex', flexDirection: 'column' }}>
      <div className="mac-glass-panel sidebar-header" style={{ '--glass-fluidity': 1 } as any}>
        <h1 className="page-title" style={{ fontSize: 22, fontWeight: 700 }}>{t('chats')}</h1>
        <span className="spacer" />
        <div className="sidebar-header-actions" style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="glass-btn icon-btn capsule"
            onClick={() => nav('/chats/new')}
            aria-label={t('newChat')}
            style={{ padding: '10px 14px' }}
          >
            <Icon name="plus" size={18} /> {t('newChat')}
          </button>
          <button
            type="button"
            className="glass-btn icon-btn capsule"
            onClick={() => setViewArchived(!viewArchived)}
            aria-label={viewArchived ? t('chatsActive') : t('chatsArchived')}
            style={{ padding: '10px 14px' }}
          >
            <Icon name={viewArchived ? 'chat' : 'clock'} size={16} />
            {viewArchived ? t('chatsActive') : t('chatsArchived')}
          </button>
        </div>
      </div>

      <FoldersBar
        folders={folders}
        active={folder}
        onSelect={setFolder}
        onCreate={() => setCreating(true)}
        onEdit={setEditing}
        onDelete={async id => {
          await foldersApi.remove(id)
          setFolder(prev => (prev === id ? 'all' : prev))
          await refreshFolders()
        }}
      />

      <div className="scroll" style={{ '--glass-fluidity': 0.8 } as any}>
        <div className="list">
          {loadingChats && !chats.length && <div className="center-empty"><div className="typing-dots"><span /><span /><span /></div></div>}
          {!loadingChats && !sorted.length && (
            <div className="center-empty">
              <Icon name="chat" size={42} />
              <h2 style={{ fontSize: 17 }}>{folder === 'all' || folders.some(f => f.id === folder) ? t('noChats') : t('folderEmpty')}</h2>
              <GlassButton variant="primary" onClick={() => folder === 'all' ? nav('/chats/new') : setFolder('all')}>
                <Icon name={folder === 'all' ? 'plus' : 'chat'} size={16} /> {folder === 'all' ? t('newChat') : t('allChats')}
              </GlassButton>
            </div>
          )}
          {sorted.map((c, i) => (
            <div key={c.id} className={`chat-item${isMuted(c.mutedUntil) ? ' muted' : ''}`} style={{ ['--i' as string]: String(Math.min(i, 8)) }} onClick={() => open(c)}>
              <GlassAvatar src={c.type === 'saved' ? undefined : c.avatarUrl} name={c.type === 'saved' ? t('saved') : title(c)} size={50} />
              <div className="meta">
                <div className="row">
                  <span className="name">{title(c)}</span>
                  {isMuted(c.mutedUntil) && <Icon name="bellOff" size={10} style={{ opacity: 0.5, marginRight: 4 }} />}
                  <span className="time">{timeShort(c.lastMessageAt)}</span>
                </div>
                <div className="preview">
                  {c.lastMessageText || c.lastMessageType && c.lastMessageType !== 'text' ? (
                    <>{c.lastMessageSenderId === user?.id ? `${t('you')}: ` : ''}{preview(c)}</>
                  ) : (c.type === 'saved' ? t('savedDesc') : '')}
                </div>
              </div>
              {!!c.unreadCount && c.lastMessageSenderId !== user?.id && <span className="unread-badge">{c.unreadCount > 99 ? '99+' : c.unreadCount}</span>}
              <button className="glass-btn icon-btn" onClick={e => { e.stopPropagation(); toggleArchive(c) }} aria-label={c.archived ? t('unarchiveChat') : t('archiveChat')}>
                <Icon name="bookmark" size={15} />
              </button>
            </div>
          ))}
        </div>
      </div>

      {(creating || editing) && (
        <FolderModal
          folder={editing}
          chats={chats}
          onClose={() => { setCreating(false); setEditing(null) }}
          onSave={async dto => {
            if (editing) await foldersApi.update(editing.id, dto)
            else await foldersApi.create(dto)
            await refreshFolders()
            setCreating(false)
            setEditing(null)
          }}
          onDelete={async id => {
            await foldersApi.remove(id)
            setFolder(prev => (prev === id ? 'all' : prev))
            await refreshFolders()
            setEditing(null)
          }}
        />
      )}
    </div>
  )
}

/**
 * Что показывать в превью чата: подпись автора, метку вложения или обычный текст.
 * Служебный текст отличаем явным флагом от бэкенда; для строк без флага (легаси,
 * созданных до появления lastMessageIsService) — сверкой с русскими подписями.
 */
function isMuted(mutedUntil?: string | null): boolean { return Boolean(mutedUntil && new Date(mutedUntil) > new Date()) }

export function previewParts(c: Chat): { kind: 'caption' | 'label' | 'text'; text: string; icon?: string; labelKey?: string; detail?: string } {  const type = c.lastMessageType || 'text'
  const icon = type === 'video' ? 'video' : type === 'voice' ? 'mic' : type === 'image' ? 'image' : 'file'
  // SQLite отдаёт boolean как 0/1 — приводим к три-state, иначе флаг не сработает
  const isService = c.lastMessageIsService == null ? null : Boolean(c.lastMessageIsService)
  const serviceText = isService === true || (isService == null && isBackendLabel(c.lastMessageText))
  const authored = c.lastMessageText && !serviceText ? c.lastMessageText : ''
  if (authored) return { kind: 'caption', text: authored, icon }
  if (c.lastMessageLabel) {
    return { kind: 'label', text: '', icon, labelKey: c.lastMessageLabel, detail: c.lastMessageDetail ? ` · ${c.lastMessageDetail}` : '' }
  }
  if (type !== 'text') {
    const labelKey = mediaPreviewKey(type) || ''
    return { kind: 'label', text: '', icon, labelKey, detail: '' }
  }
  return { kind: 'text', text: c.lastMessageText || '' }
}

/** Чат попадает в папку, если добавлен вручную или подходит по типу. */
export function folderMatches(folder: Folder, chat: Pick<Chat, 'id' | 'type'>): boolean {
  const ids = Array.isArray(folder.chatIds) ? folder.chatIds : []
  const types = Array.isArray(folder.types) ? folder.types : []
  if (ids.includes(chat.id)) return true
  if (chat.type && (types as FolderType[]).includes(chat.type)) return true
  return false
}

/**
 * Служебные подписи, которые бэкенд реально пишет в lastMessageText (см. mediaPreviewLabel
 * и VIDEO_PREVIEW_FALLBACK). Нужны ТОЛЬКО для строк, сохранённых до появления
 * lastMessageIsService: совпадение только по точному тексту или «подпись · деталь».
 * 'Видеосообщение' сознательно отсутствует — для видео всегда пишется '[videomessage]'
 * (см. updateLastMessage: видео исключено из ветки медиа-подписей).
 */
const BACKEND_LABELS = ['Голосовое сообщение', 'Фото', 'Файл', '[videomessage]']

function isBackendLabel(text?: string): boolean {
  if (!text) return false
  return BACKEND_LABELS.some(l => text === l || text.startsWith(`${l} · `))
}
