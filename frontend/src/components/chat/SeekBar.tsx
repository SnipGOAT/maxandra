import { useCallback, useRef } from 'react'
import { formatDuration } from '../../lib/video'

interface Props {
  current: number
  duration: number
  buffered?: number
  onSeek: (seconds: number) => void
  compact?: boolean
  label?: string
}

/** Полноценная перемотка: тап и перетаскивание по треку (как в телеграме). */
export function SeekBar({ current, duration, buffered = 0, onSeek, compact, label }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)
  const total = duration > 0 ? duration : 0
  const ratio = total ? Math.min(Math.max(current / total, 0), 1) : 0
  const bufferedRatio = total ? Math.min(Math.max(buffered / total, 0), 1) : 0

  const seekFromEvent = useCallback((clientX: number) => {
    const el = ref.current
    if (!el || !total) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const next = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1)
    onSeek(next * total)
  }, [onSeek, total])

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    const el = ref.current
    if (!el || !total) return
    draggingRef.current = true
    try { el.setPointerCapture(e.pointerId) } catch { /* синтетические/мобильные события */ }
    seekFromEvent(e.clientX)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return
    seekFromEvent(e.clientX)
  }

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return
    draggingRef.current = false
    const el = ref.current
    if (el) { try { el.releasePointerCapture(e.pointerId) } catch { /* ignore */ } }
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!total) return
    const step = e.shiftKey ? 10 : 5
    if (e.key === 'ArrowRight') { e.preventDefault(); onSeek(Math.min(current + step, total)) }
    if (e.key === 'ArrowLeft') { e.preventDefault(); onSeek(Math.max(current - step, 0)) }
    if (e.key === 'Home') { e.preventDefault(); onSeek(0) }
    if (e.key === 'End') { e.preventDefault(); onSeek(total) }
  }

  return (
    <div className={`seekbar ${compact ? 'compact' : ''}`}>
      <div
        ref={ref}
        className="seekbar-track"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={Math.round(total)}
        aria-valuenow={Math.round(current)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onKeyDown={onKeyDown}
      >
        <i className="seekbar-buffered" style={{ width: `${bufferedRatio * 100}%` }} />
        <i className="seekbar-fill" style={{ width: `${ratio * 100}%` }} />
        <i className="seekbar-thumb" style={{ left: `${ratio * 100}%` }} />
      </div>
      {!compact && <div className="seekbar-time"><span>{formatDuration(current)}</span><span>{formatDuration(total)}</span></div>}
    </div>
  )
}
