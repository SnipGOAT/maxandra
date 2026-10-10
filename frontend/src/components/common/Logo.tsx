import { useThemeStore } from '../../store/useThemeStore'
import { LOGO_GLOW, logoPngFallback, logoPngSources, logoWebpSources, type ResolvedTheme } from '../../lib/themes'

interface LogoProps {
  size?: number
  /** плавающая анимация + блик (отключается для мелких превью) */
  animated?: boolean
  /** принудительный логотип темы — для превью в настройках */
  theme?: ResolvedTheme
}

export function Logo({ size = 44, animated = true, theme }: LogoProps) {
  const resolvedTheme = useThemeStore(s => s.resolved)
  const resolved = theme ?? resolvedTheme

  const inner = Math.round(size * 0.86)
  const radius = Math.round(size * 0.28)
  // превью чужой темы должно светиться её цветом
  const glow = theme ? { ['--logo-glow' as string]: LOGO_GLOW[theme] } : undefined

  // ключ пересоздаёт <picture> при смене темы и перезапускает анимацию появления
  const media = (
    <picture key={resolved} className={animated ? 'logo-media logo-glow' : 'logo-media'} style={{ display: 'block', lineHeight: 0 }}>
      <source type="image/webp" srcSet={logoWebpSources(resolved)} />
      <img
        src={logoPngFallback(resolved)}
        srcSet={logoPngSources(resolved)}
        width={inner}
        height={inner}
        alt={theme ? '' : 'MAXandra'}
        aria-hidden={theme ? true : undefined}
        draggable={false}
        decoding="async"
        style={{ objectFit: 'contain', pointerEvents: 'none', display: 'block', width: inner, height: inner }}
      />
    </picture>
  )

  return (
    <span
      className={animated ? 'logo-wrap' : 'logo-static'}
      style={{ width: size, height: size, display: 'inline-block', flex: 'none', verticalAlign: 'middle', ...glow }}
    >
      <span className="logo-bloom" style={{ borderRadius: radius + 4 }} aria-hidden="true" />
      {media}
      {animated && <span className="logo-shine" style={{ borderRadius: radius }} aria-hidden="true" />}
    </span>
  )
}
