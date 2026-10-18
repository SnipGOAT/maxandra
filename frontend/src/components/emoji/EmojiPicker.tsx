import { useMemo, useRef, useState } from 'react'
import { useI18n } from '../../i18n'
import { useEmojiList } from '../../hooks/useEmoji'
import { EmojiBubble } from './EmojiBubble'
import { GlassButton, Modal } from '../common/Glass'
import { Icon } from '../common/Icon'
import { cn } from '../../lib/utils'

interface Props {
  open: boolean
  onClose: () => void
  onSelect: (shortcode: string) => void
}

const CATEGORIES = ['emoji', 'activity', 'objects', 'symbols', 'flags']

const CAT_LABELS: Record<string, string> = {
  emoji: 'Эмодзи', activity: 'Активность', objects: 'Объекты',
  symbols: 'Символы', flags: 'Флаги',
}

export function EmojiPicker({ open, onClose, onSelect }: Props) {
  const { t } = useI18n()
  const { data: emoji, error } = useEmojiList()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const byCategory = useMemo(() => {
    const list = Array.isArray(emoji) ? emoji : []
    return CATEGORIES.reduce((acc, c) => {
      acc[c] = list.filter(e => e.category === c)
      return acc
    }, {} as Record<string, any[]>)
  }, [emoji])

  const filtered = useMemo(() => {
    const q = query.toLowerCase()
    return Object.values(byCategory).flat().filter(e => {
      const matchCat = !category || e.category === category
      const matchText = !q || String(e.shortcode).includes(q) || String(e.unicodeFallback || '').includes(q)
      return matchCat && matchText
    })
  }, [byCategory, query, category])

  return (
    <Modal title={t('emojiPicker')} onClose={onClose}>
      <div className="row gap-6" style={{ display: 'flex' }}>
        <div className="emoji-picker-sidebar">
          <input
            className="glass-input"
            ref={searchRef}
            autoFocus
            placeholder={t('emojiSearch')}
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
          <div className="emoji-categories" style={{ marginTop: 10 }}>
            {CATEGORIES.map(c => (
              <button
                key={c}
                className={cn('emoji-cat', category === c && 'active')}
                onClick={() => setCategory(category === c ? null : c)}
              >
                {CAT_LABELS[c] || c}
              </button>
            ))}
          </div>
        </div>
        <div className="emoji-picker-grid">
          {filtered.length === 0 && <span className="text-faint">{t('emojiNoneFound')}</span>}
          {filtered.map(e => (
            <button
              key={e.shortcode}
              className="emoji-item"
              onClick={() => { onSelect(e.shortcode); onClose() }}
              title={e.unicodeFallback || e.shortcode}
              onMouseEnter={() => setPreview(e.shortcode)}
            >
              <EmojiBubble shortcode={e.shortcode} unicode={e.unicodeFallback || e.shortcode} size={40} />
              <div className="emoji-label" style={{ fontSize: 12, marginTop: 4 }}>{e.unicodeFallback || ':' + e.shortcode + ':'}</div>
            </button>
          ))}
        </div>
        <div className="emoji-picker-preview">
          <div className="emoji-preview-title">{t('emojiPreview')}</div>
          <div className="emoji-preview-bubble">
            {preview ? <EmojiBubble shortcode={preview} unicode={preview} size={72} /> : <span className="text-faint">{t('emojiPickOne')}</span>}
          </div>
        </div>
      </div>
    </Modal>
  )
}
