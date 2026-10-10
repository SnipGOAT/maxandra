import { useEffect, useRef, useState } from 'react'
import { Icon } from '../common/Icon'
import { useI18n } from '../../i18n'
import { pauseOtherPlayers, registerPlayer, unregisterPlayer } from '../../lib/video'
import { SeekBar } from './SeekBar'

interface Props {
  media: {
    videoUrl: string
    thumbnailUrl?: string
    duration: number
    mime?: string
  }
  onClose: () => void
}

/** Полноэкранный просмотр видеосообщения с полноценной перемоткой. */
export function VideoPlayerModal({ media, onClose }: Props) {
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
    if (el) registerPlayer(el)
    return () => { if (el) unregisterPlayer(el) }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = videoRef.current
      if (e.key === 'Escape') { onClose(); return }
      if (!el) return
      if (e.key === ' ' || e.key === 'k') { e.preventDefault(); el.paused ? void el.play().catch(() => {}) : el.pause() }
      if (e.key === 'ArrowRight') { e.preventDefault(); el.currentTime = Math.min(el.currentTime + 5, el.duration || 0) }
      if (e.key === 'ArrowLeft') { e.preventDefault(); el.currentTime = Math.max(el.currentTime - 5, 0) }
      if (e.key === 'm') { el.muted = !el.muted; setMuted(el.muted) }    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    const sync = () => { setTime(el.currentTime); if (el.buffered.length) setBuffered(el.buffered.end(el.buffered.length - 1)) }
    const onMeta = () => { if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration) }
    const onPlay = () => { pauseOtherPlayers(el); setPlaying(true) }
    const onPause = () => setPlaying(false)
    const onEnd = () => { setPlaying(false); setTime(0) }
    const onError = () => { setFailed(true); setPlaying(false) }
    el.addEventListener('timeupdate', sync)
    el.addEventListener('progress', sync)
    el.addEventListener('loadedmetadata', onMeta)
    el.addEventListener('durationchange', onMeta)
    el.addEventListener('play', onPlay)
    el.addEventListener('pause', onPause)
    el.addEventListener('ended', onEnd)
    el.addEventListener('error', onError)
    return () => {
      el.removeEventListener('timeupdate', sync)
      el.removeEventListener('progress', sync)
      el.removeEventListener('loadedmetadata', onMeta)
      el.removeEventListener('durationchange', onMeta)
      el.removeEventListener('play', onPlay)
      el.removeEventListener('pause', onPause)
      el.removeEventListener('ended', onEnd)
      el.removeEventListener('error', onError)
    }
  }, [])

  const total = duration || media.duration || 0

  const seek = (seconds: number) => {
    const el = videoRef.current
    if (!el) return
    try { el.currentTime = Math.min(Math.max(seconds, 0), total); setTime(el.currentTime) } catch { /* ignore */ }
  }

  const togglePlay = () => {
    const el = videoRef.current
    if (!el) return
    if (el.paused) el.play().catch(() => setFailed(true))
    else el.pause()
  }

  const toggleMute = () => {
    const el = videoRef.current
    if (!el) return
    el.muted = !el.muted
    setMuted(el.muted)
  }

  return (
    <div className="modal-backdrop vplayer-backdrop" onClick={onClose}>
      <div className="vplayer" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('videoMessage')}>
        <div className="row gap-6 vplayer-head">
          <span className="page-title" style={{ fontSize: 17 }}>{t('videoMessage')}</span>
          <span className="spacer" />
          <button className="glass-btn" style={{ padding: 10 }} onClick={toggleMute} aria-label={muted ? t('unmute') : t('mute')}><Icon name={muted ? 'volumeOff' : 'volume'} /></button>
          <button className="glass-btn" style={{ padding: 10 }} onClick={onClose} aria-label={t('cancel')}><Icon name="close" /></button>
        </div>

        <div className="vplayer-stage">
          <video
            ref={videoRef}
            className="vplayer-video"
            src={media.videoUrl}
            poster={media.thumbnailUrl || undefined}
            playsInline
            preload="auto"
            onClick={togglePlay}
          />
          {!playing && !failed && <button className="vplayer-play" onClick={togglePlay} aria-label={t('play')}><Icon name="play" size={34} /></button>}
          {failed && <div className="vplayer-failed"><Icon name="alert" size={20} /> {t('videoUnavailable')}</div>}
        </div>

        <div className="vplayer-controls">
          <button className="glass-btn" style={{ padding: 12, borderRadius: 999 }} onClick={togglePlay} aria-label={playing ? t('pause') : t('play')}>
            <Icon name={playing ? 'pause' : 'play'} size={20} />
          </button>
          <div className="vplayer-seek">
            <SeekBar current={time} duration={total} buffered={buffered} onSeek={seek} label={t('seek')} />
          </div>
        </div>
      </div>
    </div>
  )
}
