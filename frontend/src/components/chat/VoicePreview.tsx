import { Icon } from '../common/Icon'
import { useI18n } from '../../i18n'
import { useAudioPlayer } from '../../hooks/useAudioPlayer'
import { formatDuration } from '../../lib/video'
import { Waveform } from './Waveform'
import type { VoiceClip } from '../../hooks/useVoiceRecorder'

interface Props {
  clip: VoiceClip
}

/**
 * Предпросмотр записанного голосового сообщения: воспроизведение, перемотка,
 * длительность. Вынесен из модалки, чтобы его можно было отрендерить и проверить
 * изолированно (ранее отсутствие <audio> здесь ломало прослушивание молча).
 */
export function VoicePreview({ clip }: Props) {
  const { t } = useI18n()
  const player = useAudioPlayer(clip.url, clip.duration)

  return (
    <>
      <button className="voice-play" onClick={player.toggle} disabled={player.failed} aria-label={player.playing ? t('pause') : t('play')}>
        <Icon name={player.playing ? 'pause' : 'play'} size={24} />
      </button>
      <div className="voice-stage-body">
        <Waveform
          waveform={clip.waveform}
          progress={player.duration ? player.time / player.duration : 0}
          onSeek={ratio => player.seek(ratio * player.duration)}
          bars={56}
          label={t('seek')}
          className="voice-stage-wave"
        />
        <div className="voice-stage-meta">
          <span className="voice-timer">{formatDuration(player.failed ? clip.duration : player.playing || player.time > 0 ? player.time : clip.duration)}</span>
          {player.failed && <span className="text-faint">{t('audioUnavailable')}</span>}
        </div>
      </div>
      {/* элемент воспроизведения обязателен: без него play/перемотка предпросмотра — no-op */}
      <audio ref={player.ref} src={clip.url} preload="none" />
    </>
  )
}
