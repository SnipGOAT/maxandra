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
        <div style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 16,
          zIndex: 10,
          background: 'rgba(4, 8, 18, 0.85)',
        }}>
          <div style={{
            width: hasRemote ? 320 : 200,
            height: hasRemote ? 240 : 200,
            borderRadius: 24,
            overflow: 'hidden',
            background: '#05070d',
            border: '1px solid rgba(255,255,255,0.14)',
            position: 'relative',
          }}>
            {hasRemote && remoteStream && (
              <video
                ref={remoteRef}
                autoPlay
                playsInline
                style={{ width: '100%', height: '100%', objectFit: 'cover' } as React.CSSProperties}
              />
            )}
            {!hasRemote && (
              <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                <Icon name={callType === 'video' ? 'video' : 'phone'} size={48} style={{ color: 'var(--text-secondary)' }} />
                <span style={{ fontSize: 14, color: 'var(--text-secondary)' }}>{t('callConnecting')}</span>
              </div>
            )}
            {localStream && callType === 'video' && (
              <div style={{
                position: 'absolute',
                right: 10,
                bottom: 10,
                width: 100,
                height: 75,
                borderRadius: 12,
                overflow: 'hidden',
                border: '2px solid rgba(255,255,255,0.3)',
                background: '#000',
              }}>
                <video
                  ref={localRef}
                  autoPlay
                  playsInline
                  muted
                  style={{ width: '100%', height: '100%', objectFit: 'cover' } as React.CSSProperties}
                />
              </div>
            )}
          </div>

          <div style={{ color: 'var(--text-primary)', fontSize: 18, fontWeight: 600 }}>{peerName}</div>
          <span style={{ fontSize: 14, color: 'var(--text-secondary)' }}>{label}</span>

          <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
            <GlassButton onClick={onToggleMute} style={{ width: 56, height: 56, borderRadius: '50%', padding: 0 }}>
              <Icon name={isMuted ? 'micOff' : 'mic'} size={22} style={{ color: isMuted ? 'var(--danger)' : 'currentColor' }} />
            </GlassButton>
            {callType === 'video' && (
              <GlassButton onClick={onToggleCamera} style={{ width: 56, height: 56, borderRadius: '50%', padding: 0 }}>
                <Icon name={isCameraOff ? 'camera' : 'camera'} size={22} style={{ color: isCameraOff ? 'var(--danger)' : 'currentColor' }} />
              </GlassButton>
            )}
            <GlassButton variant="danger" onClick={onEnd} style={{ width: 64, height: 64, borderRadius: '50%', padding: 0 }}>
              <Icon name="close" size={22} />
            </GlassButton>
          </div>
        </div>
      </div>
    </div>
  )
}
