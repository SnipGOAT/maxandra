import { useI18n } from '../../i18n'
import { Icon } from '../common/Icon'
import { GlassButton, Modal, GlassPanel } from '../common/Glass'

interface IncomingCallModalProps {
  peerName: string
  callType: 'audio' | 'video'
  onAccept: () => void
  onReject: () => void
}

export function IncomingCallModal({ peerName, callType, onAccept, onReject }: IncomingCallModalProps) {
  const { t } = useI18n()
  const label = callType === 'video' ? t('callVideo') : t('callAudio')
  const icon = callType === 'video' ? 'video' : 'phone'
  return (
    <Modal title={t('callIncoming')} onClose={onReject}>
      <GlassPanel style={{ padding: 26, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, minWidth: 280 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Icon name={icon} size={40} style={{ color: 'var(--accent)' }} />
          <span style={{ fontSize: 18, fontWeight: 700 }}>{peerName}</span>
        </div>
        <span style={{ fontSize: 15, color: 'var(--text-secondary)' }}>{label}</span>
        <div style={{ display: 'flex', gap: 10, width: '100%', justifyContent: 'center' }}>
          <GlassButton variant="danger" onClick={onReject} style={{ flex: 1, padding: '12px 20px' }}>
            <Icon name="close" size={16} /> {t('callReject')}
          </GlassButton>
          <GlassButton variant="primary" onClick={onAccept} style={{ flex: 1, padding: '12px 20px' }}>
            <Icon name="check" size={16} /> {t('callAccept')}
          </GlassButton>
        </div>
      </GlassPanel>
    </Modal>
  )
}
