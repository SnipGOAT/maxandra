import type { CSSProperties, ReactNode } from 'react'
import { cn } from '../../lib/utils'

interface GlassTextProps {
  children: ReactNode
  className?: string
  style?: CSSProperties
  /** элемент-обёртка: span по умолчанию, h1 для заголовков страниц */
  as?: 'span' | 'h1' | 'h2' | 'div'
}

/** Собирает plain-текст из детей — нужен для data-text эффектов блика */
function flatten(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(flatten).join('')
  return ''
}

/**
 * Брендовый шрифт с эффектом liquid glass: градиентная заливка цветами темы,
 * спекулярная подсветка и блик, пробегающий по буквам (как у логотипа).
 */
export function GlassText({ children, className, style, as = 'span' }: GlassTextProps) {
  const text = flatten(children)
  const Tag = as as any
  return (
    <Tag className={cn('glass-text', className)} data-text={text} style={style}>
      {children}
    </Tag>
  )
}
