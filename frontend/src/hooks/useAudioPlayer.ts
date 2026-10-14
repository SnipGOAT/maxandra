import { useCallback, useEffect, useRef, useState } from 'react'

interface PlayerState {
  playing: boolean
  time: number
  duration: number
  failed: boolean
}

/** Управление HTMLAudioElement: play/pause/seek с состоянием для UI. */
export function useAudioPlayer(src: string, initialDuration = 0) {
  const ref = useRef<HTMLAudioElement>(null)
  const [state, setState] = useState<PlayerState>({ playing: false, time: 0, duration: initialDuration, failed: false })

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onTime = () => setState(s => ({ ...s, time: el.currentTime }))
    const onMeta = () => { if (Number.isFinite(el.duration) && el.duration > 0) setState(s => ({ ...s, duration: el.duration })) }
    const onPlay = () => setState(s => ({ ...s, playing: true, failed: false }))
    const onPause = () => setState(s => ({ ...s, playing: false }))
    const onEnd = () => setState(s => ({ ...s, playing: false, time: 0 }))
    const onError = () => setState(s => ({ ...s, playing: false, failed: true }))
    el.addEventListener('timeupdate', onTime)
    el.addEventListener('loadedmetadata', onMeta)
    el.addEventListener('durationchange', onMeta)
    el.addEventListener('play', onPlay)
    el.addEventListener('pause', onPause)
    el.addEventListener('ended', onEnd)
    el.addEventListener('error', onError)
    return () => {
      el.removeEventListener('timeupdate', onTime)
      el.removeEventListener('loadedmetadata', onMeta)
      el.removeEventListener('durationchange', onMeta)
      el.removeEventListener('play', onPlay)
      el.removeEventListener('pause', onPause)
      el.removeEventListener('ended', onEnd)
      el.removeEventListener('error', onError)
    }
  }, [])

  const play = useCallback(() => {
    const el = ref.current
    if (!el) return
    el.play().catch(() => setState(s => ({ ...s, failed: true, playing: false })))
  }, [])

  const toggle = useCallback(() => {
    const el = ref.current
    if (!el) return
    if (el.paused) play()
    else el.pause()
  }, [play])

  const seek = useCallback((seconds: number) => {
    const el = ref.current
    if (!el) return
    try {
      el.currentTime = Math.max(0, Math.min(seconds, Number.isFinite(el.duration) && el.duration > 0 ? el.duration : seconds))
      setState(s => ({ ...s, time: el.currentTime }))
    } catch { /* ignore */ }
  }, [])

  useEffect(() => {
    setState(s => ({ ...s, duration: initialDuration || s.duration, time: 0, playing: false, failed: false }))
  }, [src, initialDuration])

  return { ref, ...state, play, toggle, seek }
}
