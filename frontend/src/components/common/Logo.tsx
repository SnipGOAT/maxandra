import { useEffect, useRef } from 'react'
import { useThemeStore } from '../../store/useThemeStore'
import { logoPngSources, logoPngFallback, type ResolvedTheme } from '../../lib/themes'

const canvasSize = (theme: ResolvedTheme): number => {
  return 512
}

export function Logo({ size = 64 }: { size?: number }) {
  const resolved = useThemeStore(s => s.resolved)

  const pngSrc = `/logos/${resolved === 'light' ? 'cyan' : resolved}-512.png`
  const webpSrc = `/logos/${resolved === 'light' ? 'cyan' : resolved}-512.webp`

  return (
    <img
      src={pngSrc}
      srcSet={logoPngSources(resolved)}
      sizes={`${size}w`}
      alt="MAXandra"
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        filter: resolved === 'light'
          ? 'brightness(0.25) contrast(1.2) saturate(0.8)'
          : 'none',
      }}
      loading="eager"
      decoding="async"
    />
  )
}
