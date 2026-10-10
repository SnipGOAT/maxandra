import LiquidGlass from 'liquid-glass-react'

export function Logo({ size = 44, animated = true }: { size?: number; animated?: boolean }) {
  return (
    <span className={animated ? 'logo-wrap' : ''} style={{ width: size, height: size, display: 'inline-flex', flex: 'none' }}>
      <LiquidGlass
        cornerRadius={size * 0.3}
        blurAmount={0.6}
        saturation={1.6}
        displacementScale={44}
        elasticity={0.35}
        mode="prominent"
        globalMousePos={{ x: 0, y: 0 }}
        style={{ width: size, height: size, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}
        className="logo-glow"
      >
        <img src="/logo.png" width={size * 0.62} height={size * 0.62} alt="MAXandra" style={{ objectFit: 'contain', pointerEvents: 'none' }} />
      </LiquidGlass>
    </span>
  )
}
