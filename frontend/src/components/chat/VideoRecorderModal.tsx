import { useEffect, useRef, useState } from 'react'
import { Icon } from '../common/Icon'
import { useI18n } from '../../i18n'
import { MAX_VIDEO_SECONDS, formatDuration } from '../../lib/video'
import { useVideoRecorder, type RecordedClip, type RecorderError } from '../../hooks/useVideoRecorder'

interface Props {
  open: boolean
  onClose: () => void
  onSend: (clip: RecordedClip) => void | Promise<void>
}

const RING_R = 30
const RING_C = 2 * Math.PI * RING_R

export function VideoRecorderModal({ open, onClose, onSend }: Props) {
  const { t } = useI18n()
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const sentRef = useRef(false)
  const rec = useVideoRecorder({ onAutoStop: clip => void send(clip) })

  useEffect(() => {
    sentRef.current = false
    setSending(false)
    setSendError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!open) return null

  const progress = Math.min(rec.elapsed / MAX_VIDEO_SECONDS, 1)
  const remaining = Math.max(0, MAX_VIDEO_SECONDS - rec.elapsed)
  const { phase, clip } = rec

  async function send(video: RecordedClip) {
    if (sentRef.current) return
    sentRef.current = true
    setSending(true)
    setSendError(null)
    try {
      await onSend(video)
    } catch (e: any) {
      sentRef.current = false
      setSendError(e?.message || t('error'))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="modal-backdrop vrec-backdrop" onClick={phase === 'recorded' ? undefined : onClose}>
      <div className="glass-panel modal vrec" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('videoMessage')}>
        <div className="row gap-6 vrec-head">
          <button className="glass-btn" style={{ padding: 10 }} onClick={onClose} aria-label={t('cancel')}><Icon name="close" /></button>
          <span className="page-title" style={{ fontSize: 17 }}>{t('videoMessage')}</span>
          <span className="spacer" />
          <button className="glass-btn" style={{ padding: 10 }} onClick={rec.flipCamera} aria-label={t('flipCamera')}><Icon name="flip" /></button>
          <button className={`glass-btn ${rec.muted ? 'danger' : ''}`} style={{ padding: 10 }} onClick={rec.toggleMute} aria-label={rec.muted ? t('unmute') : t('mute')}><Icon name={rec.muted ? 'micOff' : 'mic'} /></button>
        </div>

        <div className="vrec-stage">
          <div className="vrec-frame">
            {clip ? (
              <video className="vrec-video" src={clip.url} poster={clip.poster || undefined} playsInline controls />
            ) : (
              <>
                <video className="vrec-video" ref={rec.attachPreview} playsInline muted />
                <i className="vrec-frame-ring" style={{ ['--p' as string]: String(progress) }} />
              </>
            )}
            {!clip && phase === 'recording' && <span className="vrec-live-dot" aria-hidden="true" />}
            {!clip && phase === 'starting' && <span className="vrec-hint">{t('cameraStarting')}</span>}
          </div>
        </div>

        <div className="col gap-6 vrec-controls">
          <div className="row gap-6" style={{ justifyContent: 'center' }}>
            {clip ? (
              <>
                <button className="glass-btn tap-target" style={{ borderRadius: 999 }} onClick={rec.retake} aria-label={t('retake')}><Icon name="refresh" /></button>
                <button className="glass-btn primary" style={{ padding: '14px 22px', borderRadius: 999 }} onClick={() => void send(clip)} disabled={sending} aria-label={t('send')}>
                  {sending ? t('sending') : <Icon name="send" size={20} />}
                </button>
              </>
            ) : phase === 'recording' ? (
              <button className="vrec-stop" onClick={() => void rec.stopRecording(false)} aria-label={t('stopRecording')}><i /></button>
            ) : (
              <button className="vrec-record" onClick={() => void rec.record()} disabled={phase === 'starting'} aria-label={t('recordVideo')}>
                <svg className="vrec-progress" viewBox="0 0 72 72" aria-hidden="true">
                  <circle className="vrec-progress-track" cx="36" cy="36" r={RING_R} />
                  <circle className="vrec-progress-bar" cx="36" cy="36" r={RING_R} style={{ strokeDasharray: RING_C, strokeDashoffset: RING_C * (1 - progress) }} />
                </svg>
                <i />
              </button>
            )}
          </div>
          <div className="vrec-timer">
            {phase === 'recording'
              ? <><b>{formatDuration(rec.elapsed)}</b><span> · {t('recordLeft')} {formatDuration(remaining)}</span></>
              : clip ? <span>{formatDuration(clip.duration)}</span>
                : <span>{t('recordHint')}</span>}
          </div>
          {rec.error && <div className="vrec-error">{recorderError(rec.error, t)}<button className="text-sm" style={{ color: 'var(--accent)', marginLeft: 8 }} onClick={() => { rec.setError(null); rec.restart() }}>{t('retry')}</button></div>}
          {sendError && <div className="vrec-error">{sendError}</div>}
        </div>
      </div>
    </div>
  )
}

function recorderError(err: RecorderError, t: (k: any) => string) {
  switch (err) {
    case 'denied': return t('cameraDenied')
    case 'nocamera': return t('cameraNotFound')
    case 'busy': return t('cameraBusy')
    case 'unsupported': return t('recorderUnsupported')
    default: return t('recorderFailed')
  }
}
