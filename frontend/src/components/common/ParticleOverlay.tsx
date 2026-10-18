import { useEffect, useRef, useCallback, forwardRef, useImperativeHandle } from 'react'

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  ttl: number
  size: number
  char: string
  alpha: number
  lastT: number
}

interface PendingExplosion {
  x: number
  y: number
  emoji: string
}

const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches
const PARTICLE_COUNT = 18
const GRAVITY = 0.4
const TTL_MIN = 1000
const TTL_MAX = 1500

export interface ParticleOverlayHandle {
  burst: (x: number, y: number, emoji: string) => void
}

const _ParticleOverlay = forwardRef<ParticleOverlayHandle>((_, ref) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const explosionsRef = useRef<Particle[][]>([])
  const rafRef = useRef<number | null>(null)
  const pendingRef = useRef<PendingExplosion[]>([])

  useImperativeHandle(ref, () => ({
    burst: (x: number, y: number, emoji: string) => {
      pendingRef.current.push({ x, y, emoji })
    },
  }), [])

  useEffect(() => {
    if (REDUCED) return

    const canvas = canvasRef.current
    if (!canvas) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const parent = canvas.parentElement
    if (!parent) return

    parent.style.position = 'relative'

    const onResize = () => {
      canvas.width = parent.offsetWidth
      canvas.height = parent.offsetHeight
    }
    onResize()
    window.addEventListener('resize', onResize)

    let lastTime = 0
    const tick = (now: number) => {
      if (!canvasRef.current || !ctx) return

      while (pendingRef.current.length > 0) {
        const { x, y, emoji } = pendingRef.current.shift()!
        const chars = Array.from(emoji)
        if (!chars.length) continue
        const particles: Particle[] = []
        for (let i = 0; i < PARTICLE_COUNT; i++) {
          const angle = (Math.PI * 2 * i) / PARTICLE_COUNT + (Math.random() - 0.5) * 0.5
          const speed = 2 + Math.random() * 4
          particles.push({
            x,
            y,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 2,
            life: 0,
            ttl: TTL_MIN + Math.random() * (TTL_MAX - TTL_MIN),
            size: 12 + Math.random() * 6,
            char: chars[Math.floor(Math.random() * chars.length)],
            alpha: 1,
            lastT: now,
          })
        }
        explosionsRef.current.push(particles)
      }

      if (explosionsRef.current.length === 0) {
        rafRef.current = requestAnimationFrame(tick)
        lastTime = now
        return
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height)

      explosionsRef.current = explosionsRef.current.filter((pts) => {
        const dt = now - lastTime
        let alive = 0
        for (const p of pts) {
          p.vy += GRAVITY
          p.x += p.vx
          p.y += p.vy
          p.life += dt
          p.lastT = now
          p.alpha = Math.max(0, 1 - p.life / p.ttl)
          if (p.life < p.ttl) alive++
        }

        if (alive === 0) return false

        for (const p of pts) {
          if (p.life >= p.ttl) continue
          ctx.font = `${p.size}px serif`
          ctx.textAlign = 'center'
          ctx.globalAlpha = p.alpha
          ctx.fillStyle = '#fff'
          ctx.fillText(p.char, p.x, p.y)
        }
        return true
      })

      ctx.globalAlpha = 1
      lastTime = now
      rafRef.current = requestAnimationFrame(tick)
    }

    rafRef.current = requestAnimationFrame(tick)

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  return <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 10 }} />
})

export const ParticleOverlay = _ParticleOverlay
