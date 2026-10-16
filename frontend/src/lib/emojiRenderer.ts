/**
 * Координатор воспроизведения анимированных эмодзи.
 *
 * Держит не более MAX_EMOJI_ANIMATIONS одновременно проигрывающихся анимаций
 * (по умолчанию 30), чтобы чат с множеством эмодзи не лагал, и ставит на паузу
 * оффскрин-экземпляры через IntersectionObserver (вызывается из компонента).
 */

export const MAX_EMOJI_ANIMATIONS = 30

type Controls = { play: () => void; pause: () => void }

const controls = new Map<string, Controls>()
const visible = new Set<string>()
const playing = new Set<string>()

function attemptFill() {
  while (playing.size > MAX_EMOJI_ANIMATIONS) {
    const id = playing.values().next().value
    if (id === undefined) break
    playing.delete(id)
    controls.get(id)?.pause()
  }
  for (const id of visible) {
    if (playing.has(id) || playing.size >= MAX_EMOJI_ANIMATIONS) continue
    const c = controls.get(id)
    if (!c) continue
    playing.add(id)
    c.play()
  }
}

/** Регистрирует экземпляр анимации. Возвращает функцию отмены регистрации. */
export function registerEmoji(id: string, c: Controls): () => void {
  controls.set(id, c)
  attemptFill()
  return () => {
    controls.delete(id)
    visible.delete(id)
    playing.delete(id)
    c.pause()
    attemptFill()
  }
}

/** Сообщает координатору, что экземпляр видим (в зоне IntersectionObserver). */
export function setEmojiVisible(id: string, v: boolean) {
  if (v) visible.add(id); else visible.delete(id)
  attemptFill()
}
