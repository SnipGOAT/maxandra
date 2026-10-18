import { useMemo } from 'react'
import { parseEmoji, type EmojiPart } from '../../lib/emoji'

export function EmojiText({ text, className }: { text: string; className?: string }) {
  const parts = useMemo<EmojiPart[]>(() => parseEmoji(text || ''), [text])
  const hasEmoji = parts.some(p => p.type === 'emoji')

  if (!hasEmoji) {
    return <span className={className}>{text}</span>
  }

  return (
    <span className={className}>
      {parts.map((part, i) =>
        part.type === 'emoji' ? (
          <span key={i} role="img" aria-label={part.shortcode}>
            {part.unicode}
          </span>
        ) : (
          <span key={i}>{part.text}</span>
        )
      )}
    </span>
  )
}
