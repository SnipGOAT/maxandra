import { useEffect, useState } from 'react'
import { Icon } from '../common/Icon'
import { useI18n } from '../../i18n'
import { useVoiceRecorder, type VoiceClip, type VoiceError } from '../../hooks/useVoiceRecorder'
import { VoicePreview } from './VoicePreview'
import { formatDuration } from '../../lib/video'
import { MAX_VOICE_SECONDS } from '../../lib/media'
import { Waveform } from './Waveform'

/** Ровная линия-заглушка: константа модуля, иначе каждый рендер создаёт
 *  новую ссылку и ломает мемоизацию столбцов в Waveform. */
const FLAT_WAVEFORM = new Array(48).fill(0.06)

interface Props {
  open: boolean
  onClose: () => void
  onSend: (clip: VoiceClip) => void | Promise<void>
}

/**
 * Запись голосового сообщения любой длины (до часа) с предпросмотром:
 * после остановки запись можно прослушать, перемотать и либо отправить, либо отклонить.
 */
export function VoiceRecorderModal({ open, onClose, onSend }: Props) {
  const { t } = useI18n()
  const rec = useVoiceRecorder({ maxSeconds: MAX_VOICE_SECONDS })
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const clip = rec.clip

  useEffect(() => {
    if (!open) rec.cancel()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  if (!open) return null
  const recording = rec.phase === 'recording'

  async function send() {
    if (!clip || sending) return
    setSending(true)
    setSendError(null)
    try {
      await onSend(clip)
    } catch (e: any) {
      setSendError(e?.message || t('sendFailed'))
    } finally {
      setSending(false)
    }
  }

  function discard() {
    // предпросмотр размонтируется вместе со сбросом записи — воспроизведение останавливается само
    rec.reset()
    onClose()
  }

  function cancelRecording() {
    rec.cancel()
    onClose()
  }

  return (
    <div className="modal-backdrop voice-backdrop" onClick={recording ? undefined : discard}>
      <div className="glass-panel modal voice-rec" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('voiceMessage')}>
        <div className="row gap-6 vrec-head">
          <button className="glass-btn" style={{ padding: 10 }} onClick={recording ? cancelRecording : discard} aria-label={t('cancel')}><Icon name="close" /></button>
          <span className="page-title" style={{ fontSize: 17 }}>{t('voiceMessage')}</span>
          <span className="spacer" />
          {clip && <span className="text-faint">{t('preview')}</span>}
        </div>

        <div className={`voice-stage ${recording ? 'recording' : ''}`}>
          {clip ? (
            <VoicePreview clip={clip} />
          ) : (
            <>
              <span className="voice-live-dot" aria-hidden="true" />
              <div className="voice-stage-body">
                <Waveform waveform={rec.levels.length ? rec.levels : FLAT_WAVEFORM} bars={56} className="voice-stage-wave live" />
                <div className="voice-stage-meta">
                  <span className="voice-timer">{formatDuration(rec.elapsed)}</span>
                  <span className="text-faint">{recording ? t('recordAnyLength') : t('tapToRecord')}</span>
                </div>
              </div>
            </>
          )}
        </div>

        {rec.error && <div className="vrec-error">{voiceError(rec.error, t)}</div>}
        {sendError && <div className="vrec-error">{sendError}</div>}

        <div className="row gap-6 voice-actions">
          {clip ? (
            <>
              <button className="glass-btn danger tap-target" style={{ borderRadius: 999, flex: 1 }} onClick={discard} aria-label={t('discard')}>
                <Icon name="trash" size={18} /> {t('discard')}
              </button>
              <button className="glass-btn primary tap-target" style={{ borderRadius: 999, flex: 2 }} onClick={() => void send()} disabled={sending} aria-label={t('send')}>
                {sending ? t('sending') : <><Icon name="send" size={18} /> {t('send')}</>}
              </button>
            </>
          ) : recording ? (
            <>
              <button className="glass-btn tap-target" style={{ borderRadius: 999, flex: 1 }} onClick={cancelRecording} aria-label={t('discard')}>
                <Icon name="trash" size={18} />
              </button>
              <button className="glass-btn primary tap-target" style={{ borderRadius: 999, flex: 2 }} onClick={() => void rec.stop()} aria-label={t('stopRecording')}>
                <Icon name="pause" size={18} /> {t('stopRecording')}
              </button>
            </>
          ) : (
            <button className="voice-record-btn" onClick={() => void rec.start()} disabled={!!rec.error} aria-label={t('recordVoice')}>
              <Icon name="mic" size={30} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function voiceError(err: VoiceError, t: (k: any) => string) {
  switch (err) {
    case 'denied': return t('micDenied')
    case 'noaudio': return t('micNotFound')
    case 'busy': return t('micBusy')
    case 'unsupported': return t('recorderUnsupported')
    default: return t('recorderFailed')
  }
}
