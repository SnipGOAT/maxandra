/** Распознавание :shortcode: в тексте сообщения и сопоставление с unicode-фолбэком. */

export const EMOJI_RE = /:([a-z0-9_-]{2,64}):/g

/** Статичные фолбэки, если бэкенд ещё не отдал метаданные эмодзи. */
const UNICODE: Record<string, string> = {
  fire: '🔥', heart: '❤️', laugh: '😂', thumbsup: '👍', party: '🎉',
  clap: '👏', wow: '😮', cool: '😎', smile: '🙂', sad: '😢', angry: '😠',
  love: '😍', wow2: '😲', haha: '😆', cry: '😭', kiss: '😘', hi: '👋',
}

export type EmojiPart = { type: 'text'; text: string } | { type: 'emoji'; shortcode: string; unicode: string }

export function parseEmoji(text: string): EmojiPart[] {
  const parts: EmojiPart[] = []
  let lastIndex = 0
  EMOJI_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = EMOJI_RE.exec(text))) {
    if (match.index > lastIndex) parts.push({ type: 'text', text: text.slice(lastIndex, match.index) })
    parts.push({ type: 'emoji', shortcode: match[1], unicode: UNICODE[match[1]] || match[1] })
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < text.length) parts.push({ type: 'text', text: text.slice(lastIndex) })
  return parts.length ? parts : [{ type: 'text', text }]
}

export function unicodeFor(shortcode: string): string {
  return UNICODE[shortcode] || shortcode
}
