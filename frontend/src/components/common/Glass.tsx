import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { cn } from '../../lib/utils'

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'danger'
  glass?: boolean
  loading?: boolean
}

export const GlassButton = forwardRef<HTMLButtonElement, Props>(({ variant = 'default', className, glass = true, children, loading, disabled, ...rest }, ref) => (
  <button ref={ref} disabled={disabled || loading} className={cn('glass-btn', variant !== 'default' && variant, className)} {...rest}>
    {loading ? <span className="typing-dots"><span /><span /><span /></span> : children}
  </button>
))

export function GlassPanel({ className, children, style, onClick }: { className?: string; children: ReactNode; style?: React.CSSProperties; onClick?: () => void }) {
  return (
    <div className={cn('glass-panel', className)} style={style} onClick={onClick}>
      {children}
    </div>
  )
}

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string
  error?: string
}

export const GlassInput = forwardRef<HTMLInputElement, InputProps>(({ label, error, className, ...rest }, ref) => (
  <label className="col gap-6" style={{ width: '100%' }}>
    {label && <span className="text-sm">{label}</span>}
    <input ref={ref} className={cn('glass-input', className)} {...rest} />
    {error && <span className="text-faint" style={{ color: 'var(--danger)' }}>{error}</span>}
  </label>
))

export function GlassAvatar({ src, name, size = 48, online }: { src?: string; name?: string; size?: number; online?: boolean }) {
  return (
    <span className="glass-avatar" style={{ width: size, height: size, fontSize: size * 0.38 }}>
      {src ? <img src={src} alt="" /> : (name || '?').slice(0, 2).toUpperCase()}
      {online && <i className="online-dot" />}
    </span>
  )
}

export function Modal({ title, children, onClose }: { title?: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="glass-panel modal" onClick={e => e.stopPropagation()}>
        {title && <h2 className="page-title" style={{ marginBottom: 14 }}>{title}</h2>}
        {children}
      </div>
    </div>
  )
}
