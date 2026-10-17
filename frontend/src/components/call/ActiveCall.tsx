import { useI18n } from '../../i18n'
import { useCallback, useEffect, useRef } from 'react'
import { Icon } from '../common/Icon'
import { GlassButton, GlassPanel } from '../common/Glass'

interface ActiveCallProps {
  peerName: string
  callType: 'audio' | 'video'
  isMuted: boolean
  isCameraOff: boolean
  localStream: MediaStream | null
  remoteStream: MediaStream | null
  onToggleMute: () => void
  onToggleCamera: () => void
  onEnd: () => void
}

export function ActiveCall({ peerName, callType, isMuted, isCameraOff, localStream, remoteStream, onToggleMute, onToggleCamera, onEnd }: ActiveCallProps) {
  const { t } = useI18n()
  const label = callType === 'video' ? t('callVideo') : t('callAudio')
  const hasRemote = !!remoteStream
  const remoteRef = useRef<HTMLVideoElement | null>(null)
  const localRef = useRef<HTMLVideoElement | null>(null)

  const attachStream = useCallback((el: HTMLVideoElement | null, stream: MediaStream | null) => {
    if (el) el.srcObject = stream
  }, [])

  useEffect(() => { attachStream(remoteRef.current, remoteStream) }, [remoteStream, attachStream])
  useEffect(() => { attachStream(localRef.current, localStream) }, [localStream, attachStream])

  return (
    <div className="app-shell" style={{ position: 'relative' }}>
      <div className="app-body" style={{ height: '100%', width: '100%' }}>
        <div className="call-overlay">
          <div className="call-video-frame">
            {hasRemote && remoteStream && (
              <video
                ref={remoteRef}
                autoPlay
                playsInline
                className="call-video"
              />
            )}
            {!hasRemote && (
              <div className="call-placeholder">
                <Icon name={callType === 'video' ? 'video' : 'phone'} size={48} style={{ color: 'var(--text-secondary)' }} />
                <span className="text-secondary">{t('callConnecting')}</span>
              </div>
            )}
            {localStream && callType === 'video' && (
              <div className="call-local-video">
                <video
                  ref={localRef}
                  autoPlay
                  playsInline
                  muted
                  className="call-video"
                />
              </div>
            )}
          </div>

          <div className="call-info">
            <div className="call-name">{peerName}</div>
            <span className="call-label">{label}</span>
          </div>

          <div className="call-controls">
            <GlassButton onClick={onToggleMute} className="call-control-btn" style={{ width: 56, height: 56, borderRadius: '50%', padding: 0 }}>
              <Icon name={isMuted ? 'micOff' : 'mic'} size={22} style={{ color: isMuted ? 'var(--danger)' : 'currentColor' }} />
            </GlassButton>
            {callType === 'video' && (
              <GlassButton onClick={onToggleCamera} className="call-control-btn" style={{ width: 56, height: 56, borderRadius: '50%', padding: 0 }}>
                <Icon name={isCameraOff ? 'camera' : 'camera'} size={22} style={{ color: isCameraOff ? 'var(--danger)' : 'currentColor' }} />
              </GlassButton>
            )}
            <GlassButton variant="danger" onClick={onEnd} className="call-control-btn" style={{ width: 64, height: 64, borderRadius: '50%', padding: 0 }}>
              <Icon name="close" size={22} />
            </GlassButton>
          </div>
        </div>
      </div>
    </div>
  )
}
