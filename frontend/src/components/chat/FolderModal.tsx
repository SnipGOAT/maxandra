import { useState } from 'react'
import { GlassAvatar, GlassButton, Modal } from '../common/Glass'
import { Icon } from '../common/Icon'
import { useI18n } from '../../i18n'
import { cn } from '../../lib/utils'
import type { Chat, Folder, FolderType } from '../../lib/types'

const COLORS = ['#5b8cff', '#8b5cf6', '#10b981', '#f59e0b', '#ef4444', '#06b6d4', '#ec4899']
const TYPES: FolderType[] = ['private', 'group', 'saved']

interface Props {
  folder: Folder | null
  chats: Chat[]
  onClose: () => void
  onSave: (dto: { name: string; color: string; chatIds: string[]; types: FolderType[] }) => void | Promise<void>
  onDelete?: (id: string) => void | Promise<void>
}

/** Создание и редактирование пользовательской папки чатов. */
export function FolderModal({ folder, chats, onClose, onSave, onDelete }: Props) {
  const { t } = useI18n()
  const [name, setName] = useState(folder?.name || '')
  const [color, setColor] = useState(folder?.color || COLORS[0])
  const [types, setTypes] = useState<FolderType[]>(folder?.types || [])
  const [chatIds, setChatIds] = useState<string[]>(folder?.chatIds || [])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Заголовки чатов: название группы, имя собеседника у личных (заполняет бэкенд)
  const chatTitle = (c: Chat) => c.type === 'saved' ? t('saved') : c.title || t('chats')

  function toggleChat(id: string) {
    setChatIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  async function submit() {
    if (!name.trim()) { setError(t('folderNameRequired')); return }
    setSaving(true)
    setError(null)
    try { await onSave({ name: name.trim(), color, chatIds, types }) } catch (e: any) { setError(e?.message || t('error')) } finally { setSaving(false) }
  }

  return (
    <Modal title={folder ? t('editFolder') : t('newFolder')} onClose={onClose}>
      <div className="col gap-6">
        <input
          className="glass-input"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder={t('folderName')}
          maxLength={40}
          autoFocus
        />
        {error && <span className="text-faint" style={{ color: 'var(--danger)' }}>{error}</span>}

        <span className="text-sm">{t('folderColor')}</span>
        <div className="row gap-6" style={{ flexWrap: 'wrap' }}>
          {COLORS.map(c => (
            <button
              key={c}
              className={cn('color-dot', color === c && 'active')}
              style={{ background: c }}
              onClick={() => setColor(c)}
              aria-label={c}
            />
          ))}
        </div>

        <span className="text-sm">{t('folderAutoTypes')}</span>
        <div className="row gap-6" style={{ flexWrap: 'wrap' }}>
          {TYPES.map(tp => (
            <button key={tp} className={cn('glass-btn', types.includes(tp) && 'primary')} style={{ padding: '7px 14px', fontSize: 13 }} onClick={() => setTypes(prev => prev.includes(tp) ? prev.filter(x => x !== tp) : [...prev, tp])}>
              {t(tp === 'private' ? 'personal' : tp === 'group' ? 'groups' : 'saved')}
            </button>
          ))}
        </div>

        <span className="text-sm">{t('folderChats')}</span>
        <div className="folder-chat-list">
          {chats.map(c => {
            const selected = chatIds.includes(c.id)
            return (
              <button key={c.id} className={cn('folder-chat', selected && 'selected')} onClick={() => toggleChat(c.id)}>
                <GlassAvatar src={c.avatarUrl} name={chatTitle(c)} size={34} />
                <span className="folder-chat-name">{chatTitle(c)}</span>
                <span className="folder-chat-check">{selected ? <Icon name="check" size={16} /> : null}</span>
              </button>
            )
          })}
          {!chats.length && <span className="text-faint">{t('noChats')}</span>}
        </div>

        <div className="row gap-6">
          <GlassButton variant="primary" style={{ flex: 1 }} onClick={() => void submit()} loading={saving}>{t('save')}</GlassButton>
          {folder && onDelete && (
            <GlassButton variant="danger" style={{ flex: 1 }} onClick={() => void onDelete(folder.id)}><Icon name="trash" size={16} /> {t('deleteFolder')}</GlassButton>
          )}
          <GlassButton style={{ flex: 1 }} onClick={onClose}>{t('cancel')}</GlassButton>
        </div>
      </div>
    </Modal>
  )
}
