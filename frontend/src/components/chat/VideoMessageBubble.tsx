import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../common/Icon'
import { useI18n } from '../../i18n'
import { formatDuration, pauseOtherPlayers, registerPlayer, unregisterPlayer } from '../../lib/video'
import { SeekBar } from './SeekBar'

interface Props {
  media: {
    videoUrl: string
    thumbnailUrl?: string
    duration: number
    width?: number
    height?: number
    size?: number
    mime?: string
  }
  meta?: ReactNode
  onExpand?: () => void
}

/**
 * Видеосообщение в чате: закруглённый квадрат с постером, воспроизведением и перемоткой.
 */
export function VideoMessageBubble({ media, meta, onExpand }: Props) {
  const { t } = useI18n()
  const videoRef = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(media.duration || 0)
  const [buffered, setBuffered] = useState(0)
  const [muted, setMuted] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    registerPlayer(el)
    return () => unregisterPlayer(el)
  }, [])

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    const onTime = () => { setTime(el.currentTime); if (el.buffered.length) setBuffered(el.buffered.end(el.buffered.length - 1)) }
    const onMeta = () => { if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration) }
    const onEnd = () => { setPlaying(false); setTime(0); el.currentTime = 0 }
    const onPlay = () => { pauseOtherPlayers(el); setPlaying(true) }
    const onPause = () => setPlaying(false)
    const onError = () => { setFailed(true); setPlaying(false) }
    el.addEventListener('timeupdate', onTime)
    el.addEventListener('progress', onTime)
    el.addEventListener('loadedmetadata', onMeta)
    el.addEventListener('durationchange', onMeta)
    el.addEventListener('ended', onEnd)
    el.addEventListener('play', onPlay)
    el.addEventListener('pause', onPause)
    el.addEventListener('error', onError)
    return () => {
      el.removeEventListener('timeupdate', onTime)
      el.removeEventListener('progress', onTime)
      el.removeEventListener('loadedmetadata', onMeta)
      el.removeEventListener('durationchange', onMeta)
      el.removeEventListener('ended', onEnd)
      el.removeEventListener('play', onPlay)
      el.removeEventListener('pause', onPause)
      el.removeEventListener('error', onError)
    }
  }, [])

  const togglePlay = () => {
    const el = videoRef.current
    if (!el) return
    if (el.paused) { el.play().catch(() => setFailed(true)) } else el.pause()
  }

  const seek = (seconds: number) => {
    const el = videoRef.current
    if (!el) return
    try { el.currentTime = Math.min(Math.max(seconds, 0), duration || el.duration || 0); setTime(el.currentTime) } catch { /* ignore */ }
  }

  const toggleMute = () => {
    const el = videoRef.current
    if (!el) return
    el.muted = !el.muted
    setMuted(el.muted)
  }

  const total = duration || media.duration || 0

  return (
    <div className={`vnote ${playing ? 'playing' : ''}`} style={{ ['--size' as string]: 'min(248px, 64vw)' }}>
      <video
        ref={videoRef}
        className="vnote-video"
        src={media.videoUrl}
        poster={media.thumbnailUrl || undefined}
        playsInline
        preload="metadata"
        onClick={togglePlay}
      />

      {!playing && !failed && (
        <button className="vnote-play" onClick={togglePlay} aria-label={t('play')}><Icon name="play" size={26} /></button>
      )}

      {failed ? (
        <div className="vnote-failed"><Icon name="alert" size={18} /> {t('videoUnavailable')}</div>
      ) : (
        <>
          <div className="vnote-overlay" onClick={togglePlay}>
            <span className="vnote-overlay-left">
              <span className="vnote-time">{formatDuration(playing ? time : total)}</span>
              {meta && <span className="vnote-meta">{meta}</span>}
            </span>
            <span className="vnote-actions">
              <button className="vnote-chip" onClick={e => { e.stopPropagation(); toggleMute() }} aria-label={muted ? t('unmute') : t('mute')}><Icon name={muted ? 'volumeOff' : 'volume'} size={14} /></button>
              {onExpand && <button className="vnote-chip" onClick={e => { e.stopPropagation(); onExpand() }} aria-label={t('expandVideo')}><Icon name="expand" size={14} /></button>}
            </span>
          </div>
          <div className="vnote-seek" onPointerDown={e => e.stopPropagation()}>
            <SeekBar current={playing ? time : 0} duration={total} buffered={buffered} onSeek={seek} compact label={t('seek')} />
          </div>
        </>
      )}
    </div>
  )
}
