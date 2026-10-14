import { useEffect, useState } from 'react'
import { Icon } from '../common/Icon'
import { useI18n } from '../../i18n'
import { useAudioPlayer } from '../../hooks/useAudioPlayer'
import { formatDuration } from '../../lib/video'
import { formatFileSize } from '../../lib/media'
import { Waveform } from './Waveform'
import type { VoiceMedia } from '../../lib/types'

interface Props {
  voice: VoiceMedia
  out?: boolean
  meta?: React.ReactNode
}

/**
 * Голосовое сообщение в чате: круглая кнопка воспроизведения, waveform с прогрессом
 * и перемоткой, длительность и размер файла.
 */
export function VoiceMessageBubble({ voice, out, meta }: Props) {
  const { t } = useI18n()
  const player = useAudioPlayer(voice.voiceUrl, voice.duration)
  const [playedOnce, setPlayedOnce] = useState(false)

  useEffect(() => { if (player.playing) setPlayedOnce(true) }, [player.playing])

  const total = player.duration || voice.duration || 0
  const time = player.playing || playedOnce ? player.time : 0

  return (
    <div className={`voice ${out ? 'out' : 'in'}`}>
      <button
        className="voice-btn"
        onClick={player.toggle}
        aria-label={player.playing ? t('pause') : t('play')}
        disabled={player.failed}
      >
        <Icon name={player.playing ? 'pause' : 'play'} size={18} />
      </button>
      <div className="voice-body">
        <Waveform
          waveform={voice.waveform}
          progress={total ? time / total : 0}
          onSeek={ratio => player.seek(ratio * total)}
          label={t('seek')}
          className="voice-wave"
        />
        <div className="voice-meta">
          <span className="voice-time">
            {player.failed ? t('audioUnavailable') : formatDuration(player.playing ? player.time : (playedOnce ? player.time : total))}
          </span>
          <span className="voice-dot">·</span>
          <span>{formatFileSize(voice.size)}</span>
          {meta && <>{' '}<span className="voice-dot">·</span>{meta}</>}
        </div>
      </div>
      {/* preload="none": иначе каждое голосовое сообщение тянуло бы метаданные при рендере */}
      <audio ref={player.ref} src={voice.voiceUrl} preload="none" />
    </div>
  )
}
