import { useI18n } from '../../i18n'
import { Icon } from '../common/Icon'
import { GlassButton } from '../common/Glass'

interface CallButtonProps {
  chatId: string
  peerId: string
  peerName: string
  callType: 'audio' | 'video'
  onCallStart: () => void
}

export function CallButton({ chatId, peerId, peerName, callType, onCallStart }: CallButtonProps) {
  const { t } = useI18n()
  const label = callType === 'video' ? t('callVideo') : t('callAudio')
  const icon = callType === 'video' ? 'video' : 'phone'
  return (
    <GlassButton variant="primary" onClick={() => onCallStart()} style={{ padding: '8px 14px', gap: 6 }}>
      <Icon name={icon} size={16} />
      <span>{label}</span>
    </GlassButton>
  )
}
