import { useCallback, useMemo, useRef } from 'react'
import { resampleWaveform } from '../../lib/media'
import { cn } from '../../lib/utils'

interface Props {
  waveform: number[]
  progress?: number
  onSeek?: (ratio: number) => void
  bars?: number
  className?: string
  label?: string
}

/** Волна waveform: тап/перетаскивание для перемотки, стрелки с клавиатуры. */
export function Waveform({ waveform, progress = 0, onSeek, bars, className, label }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const target = bars || 40
  // пустой waveform не должен оставлять пустое место — рисуем ровную линию;
  // результат мемоизируем: иначе он пересчитывается на каждый рендер и тик воспроизведения
  const data = useMemo(
    () => (waveform.length ? resampleWaveform(waveform, target) : Array.from({ length: target }, () => 0.08)),
    [waveform, target],
  )
  const ratio = Math.max(0, Math.min(1, progress))

  const seekFrom = useCallback((clientX: number) => {
    const el = ref.current
    if (!el || !onSeek) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    onSeek(Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)))
  }, [onSeek])

  return (
    <div
      ref={ref}
      className={cn('waveform', onSeek && 'waveform-interactive', className)}
      role={onSeek ? 'slider' : undefined}
      tabIndex={onSeek ? 0 : undefined}
      aria-label={label}
      aria-valuemin={onSeek ? 0 : undefined}
      aria-valuemax={onSeek ? 100 : undefined}
      aria-valuenow={onSeek ? Math.round(ratio * 100) : undefined}
      onPointerDown={e => {
        if (!onSeek) return
        e.preventDefault()
        e.stopPropagation()
        dragging.current = true
        try { ref.current?.setPointerCapture(e.pointerId) } catch { /* ignore */ }
        seekFrom(e.clientX)
      }}
      onPointerMove={e => { if (dragging.current) seekFrom(e.clientX) }}
      onPointerUp={() => { dragging.current = false }}
      onPointerCancel={() => { dragging.current = false }}
      onLostPointerCapture={() => { dragging.current = false }}
      onKeyDown={e => {
        if (!onSeek) return
        const step = e.shiftKey ? 0.2 : 0.05
        if (e.key === 'ArrowRight') { e.preventDefault(); onSeek(Math.min(1, ratio + step)) }
        if (e.key === 'ArrowLeft') { e.preventDefault(); onSeek(Math.max(0, ratio - step)) }
      }}
    >
      {data.map((level, i) => {
        const filled = (i + 0.5) / data.length <= ratio
        return <i key={i} className={cn('waveform-bar', filled && 'filled')} style={{ height: `${Math.max(8, level * 100)}%` }} />
      })}
    </div>
  )
}
