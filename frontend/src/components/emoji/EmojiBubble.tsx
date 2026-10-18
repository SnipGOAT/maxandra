import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useLottie } from 'lottie-react'
import { useEmojiAnimation } from '../../hooks/useEmoji'
import { registerEmoji, setEmojiVisible } from '../../lib/emojiRenderer'

interface Props {
  shortcode: string
  unicode: string
  size?: number
}

export function EmojiBubble({ shortcode, unicode, size = 32 }: Props) {
  const instanceId = `${shortcode}:${useId()}`
  const container = useRef<HTMLDivElement | null>(null)
  const { data: animation, error } = useEmojiAnimation(shortcode)
  const lottie = useLottie({ src: animation, loop: true, autoplay: false, renderer: 'svg' })

  useEffect(() => {
    const obs = new IntersectionObserver((entries) => {
      setEmojiVisible(instanceId, entries[0].isIntersecting)
    }, { threshold: 0, rootMargin: '100px' })
    if (container.current) obs.observe(container.current)
    return () => obs.disconnect()
  }, [instanceId])

  useEffect(() => {
    const unregister = registerEmoji(instanceId, { play: lottie.play, pause: lottie.pause })
    return unregister
  }, [instanceId, lottie.play, lottie.pause])

  const setRef = useCallback((node: HTMLDivElement | null) => {
    lottie.setDisplayRef(node)
    container.current = node
  }, [lottie.setDisplayRef])

  if (error || !animation) {
    return (
      <span className="emoji-fallback" aria-label={unicode} style={{ fontSize: size, lineHeight: 1 }}>
        {unicode}
      </span>
    )
  }

  return (
    <span className="emoji-wrap" style={{ fontSize: size, lineHeight: 1 }}>
      <div className="emoji-bubble" ref={setRef} style={{ width: size, height: size, display: 'inline-block' }}>
        <div style={{ width: '100%', height: '100%' }} />
      </div>
    </span>
  )
}
