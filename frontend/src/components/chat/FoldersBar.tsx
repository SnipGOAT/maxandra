import { Icon } from '../common/Icon'
import { useI18n } from '../../i18n'
import { cn } from '../../lib/utils'
import type { Folder } from '../../lib/types'

export type SystemFolder = 'all' | 'private' | 'group' | 'saved'

interface Props {
  folders: Folder[]
  active: SystemFolder | string
  onSelect: (value: SystemFolder | string) => void
  onCreate: () => void
  onEdit: (folder: Folder) => void
  onDelete?: (id: string) => void
}

/** Строка папок: системные (все/личные/группы/избранное) + пользовательские. */
export function FoldersBar({ folders, active, onSelect, onCreate, onEdit, onDelete }: Props) {
  const { t } = useI18n()
  const system: { id: SystemFolder; label: string }[] = [
    { id: 'all', label: t('allChats') },
    { id: 'private', label: t('personal') },
    { id: 'group', label: t('groups') },
    { id: 'saved', label: t('saved') },
  ]
  return (
    <div className="folders-bar" role="tablist" aria-label={t('folders')}>
      {system.map(s => (
        <button
          key={s.id}
          role="tab"
          aria-selected={active === s.id}
          className={cn('folder-chip', active === s.id && 'active')}
          onClick={() => onSelect(s.id)}
        >
          {s.label}
        </button>
      ))}
      {folders.map(f => (
        <button
          key={f.id}
          role="tab"
          aria-selected={active === f.id}
          className={cn('folder-chip custom', active === f.id && 'active')}
          onClick={() => onSelect(f.id)}
          onContextMenu={e => { e.preventDefault(); onEdit(f) }}
          title={t('editFolder')}
        >
          <i className="folder-dot" style={{ background: f.color }} />
          {f.name}
          {onDelete && (
            <button
              type="button"
              aria-label={t('deleteFolder')}
              title={t('deleteFolder')}
              onClick={e => { e.stopPropagation(); onDelete(f.id) }}
              className="folder-delete"
            >
              <Icon name="trash" size={12} />
            </button>
          )}
        </button>
      ))}
      <button className="folder-chip add" onClick={onCreate} aria-label={t('newFolder')} title={t('newFolder')}>
        <Icon name="folderPlus" size={16} />
      </button>
    </div>
  )
}
