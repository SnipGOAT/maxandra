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

  // Build a flat list of all emojis, robust to missing category field
  const allEmojis = useMemo(() => {
    if (!Array.isArray(emoji)) return []
    return emoji
  }, [emoji])

  // Group by category — fall back to putting uncategorised emojis in "emoji"
  const byCategory = useMemo(() => {
    const acc: Record<string, any[]> = {}
    CATEGORIES.forEach(c => { acc[c] = [] })
    allEmojis.forEach(e => {
      const cat = CATEGORIES.includes(e.category) ? e.category : 'emoji'
      if (!acc[cat]) acc[cat] = []
      acc[cat].push(e)
    })
    return acc
  }, [allEmojis])

  // Filtered list — always returns something unless genuinely empty
  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim()
    let result: any[] = []
    if (category) {
      result = byCategory[category] || []
    } else {
      result = allEmojis
    }
    if (q) {
      result = result.filter(e => {
        const shortcode = String(e.shortcode || '').toLowerCase()
        const unicode = String(e.unicodeFallback || '').toLowerCase()
        const label = String(e.label || '').toLowerCase()
        return shortcode.includes(q) || unicode.includes(q) || label.includes(q)
      })
    }
    return result
  }, [byCategory, allEmojis, query, category])

  // Search across ALL emojis, not just current category
  const searchFiltered = useMemo(() => {
    const q = query.toLowerCase().trim()
    if (!q) return []
    return allEmojis.filter(e => {
      const shortcode = String(e.shortcode || '').toLowerCase()
      const unicode = String(e.unicodeFallback || '').toLowerCase()
      const label = String(e.label || '').toLowerCase()
      return shortcode.includes(q) || unicode.includes(q) || label.includes(q)
    })
  }, [allEmojis, query])

  const displayList = query.trim() ? searchFiltered : filtered
  const hasResults = displayList.length > 0

  return (
    <Modal title={t('emojiPicker')} onClose={onClose}>
      <div className="row gap-6" style={{ display: 'flex', height: '100%' }}>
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
          {!hasResults && <span className="text-faint">{t('emojiNoneFound')}</span>}
          {displayList.map(e => (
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
