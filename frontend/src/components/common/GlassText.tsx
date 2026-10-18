import { memo, type CSSProperties, type ReactNode } from 'react'
import { cn } from '../../lib/utils'

const GRADIENT: Record<string, string> = {
  dark: 'linear-gradient(135deg, #2dd3b2 0%, #2ec1ce 50%, #2dd3b2 100%)',
  light: 'linear-gradient(135deg, #0d9488 0%, #0e8a7a 50%, #0d9488 100%)',
  violet: 'linear-gradient(135deg, #c084fc 0%, #a855f7 50%, #c084fc 100%)',
  mint: 'linear-gradient(135deg, #34d399 0%, #2ab7a0 50%, #34d399 100%)',
  amber: 'linear-gradient(135deg, #fb9216 0%, #ea580c 50%, #fb9216 100%)',
}

type GlassTextProps = {
  as?: 'h1' | 'h2' | 'h3' | 'p' | 'span' | 'div'
  className?: string
  style?: CSSProperties
  children: ReactNode
}

export const GlassText = memo(function GlassText({ as = 'span', className, style, children }: GlassTextProps) {
  const theme = document.documentElement.dataset.theme || 'dark'
  const gradient = GRADIENT[theme as keyof typeof GRADIENT] || GRADIENT.dark

  const content = (
    <span
      className={cn('glass-text', className)}
      style={{
        background: gradient,
        WebkitBackgroundClip: 'text',
        backgroundClip: 'text',
        color: 'transparent',
        WebkitTextFillColor: 'transparent',
        ...style,
      } as CSSProperties}
    >
      {children}
    </span>
  )

  switch (as) {
    case 'h1': return <h1 style={{ display: 'inline-block' }}>{content}</h1>
    case 'h2': return <h2 style={{ display: 'inline-block' }}>{content}</h2>
    case 'h3': return <h3 style={{ display: 'inline-block' }}>{content}</h3>
    case 'p': return <p style={{ display: 'inline-block' }}>{content}</p>
    case 'div': return <div>{content}</div>
    default: return content
  }
})
