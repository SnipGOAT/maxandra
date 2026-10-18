import { forwardRef, type CSSProperties } from 'react'
import { MorphIcon, type SpringPreset } from 'morphicons/react'
import { icons, type IconName } from './icons'

interface Props {
  name: IconName | string
  size?: number
  color?: string
  strokeWidth?: number
  spring?: SpringPreset
  className?: string
  label?: string
  style?: CSSProperties
}

export const Icon = forwardRef<any, Props>(({ name, size = 22, color = 'currentColor', strokeWidth = 2, spring = 'smooth', className, label, style }, ref) => {
  const d = icons[name] ?? icons.chat
  return (
    <MorphIcon
      ref={ref}
      icon={d}
      size={size}
      color={color}
      strokeWidth={strokeWidth}
      spring={spring}
      reducedMotion="user"
      className={className}
      label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      style={style}
    />
  )
})

export type MorphIconHandle = { morphTo: (icon: string, spring?: SpringPreset) => void; set: (icon: string) => void }
