import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'
import { cn } from '../../lib/utils'

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'danger'
  loading?: boolean
}

export const GlassButton = forwardRef<HTMLButtonElement, Props>(
  ({ variant = 'default', className, loading, children, disabled, ...rest }, ref) => (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn('glass-btn', variant !== 'default' && variant, className)}
      {...rest}
    >
      {loading ? <span className="typing-dots"><span /><span /><span /></span> : children}
    </button>
  )
)
GlassButton.displayName = 'GlassButton'

export function GlassPanel({
  className,
  children,
  style,
  onClick,
}: {
  className?: string
  children: ReactNode
  style?: React.CSSProperties
  onClick?: () => void
}) {
  return (
    <div className={cn('glass-panel', className)} style={style} onClick={onClick}>
      {children}
    </div>
  )
}

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  error?: string
}

export const GlassInput = forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, className, ...rest }, ref) => (
    <label className="col gap-6" style={{ width: '100%' }}>
      {label && <span className="text-sm">{label}</span>}
      <input ref={ref} className={cn('glass-input', className)} {...rest} />
      {error && <span className="text-faint" style={{ color: 'var(--danger)' }}>{error}</span>}
    </label>
  )
)
GlassInput.displayName = 'GlassInput'

export function GlassAvatar({
  src,
  name,
  size = 48,
  online,
}: {
  src?: string
  name?: string
  size?: number
  online?: boolean
}) {
  return (
    <span
      className={cn('glass-avatar', online && 'online')}
      style={{ width: size, height: size, fontSize: size * 0.38 }}
    >
      {src ? <img src={src} alt="" /> : (name || '?').slice(0, 2).toUpperCase()}
    </span>
  )
}

interface SliderProps {
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  step?: number
  label?: string
  unit?: string
}

export function GlassSlider({ value, onChange, min = 0, max = 1, step = 0.01, label, unit }: SliderProps) {
  return (
    <div className="row gap-6" style={{ width: '100%', gap: 8 }}>
      {label && <span className="text-sm" style={{ flex: 'none', minWidth: 80 }}>{label}</span>}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={max > 1 ? value : Math.round(value * 100)}
        onChange={e => onChange(max > 1 ? parseFloat(e.target.value) : parseFloat(e.target.value) / 100)}
        className="glass-slider"
        style={{ flex: 1 }}
      />
      <span className="text-sm" style={{ flex: 'none', minWidth: 40, textAlign: 'right' }}>
        {max > 1 ? `${value}${unit || ''}` : `${Math.round(value * 100)}%`}
      </span>
    </div>
  )
}

export function Modal({
  title,
  children,
  onClose,
}: {
  title?: string
  children: ReactNode
  onClose: () => void
}) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="glass-panel modal" onClick={e => e.stopPropagation()}>
        {title && <h2 className="page-title" style={{ marginBottom: 14 }}>{title}</h2>}
        {children}
      </div>
    </div>
  )
}
