import { useMemo } from 'react'
import { EmojiBubble } from './EmojiBubble'
import { parseEmoji, type EmojiPart } from '../../lib/emoji'

interface Props {
  text: string
  size?: number
}

/** Рендерит текст с встроенными анимированными эмодзи вместо plain span. */
export function EmojiText({ text, size = 15 }: Props) {
  const parts: EmojiPart[] = useMemo(() => parseEmoji(text), [text])
  return (
    <span className="emoji-text" style={{ lineHeight: 1.4 }}>
      {parts.map((part, i) =>
        part.type === 'emoji'
          ? <EmojiBubble key={i} shortcode={part.shortcode} unicode={part.unicode} size={size} />
          : <span key={i}>{part.text}</span>
      )}
    </span>
  )
}
