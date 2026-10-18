import { useEffect, useRef } from 'react'

export function Aurora() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const c = canvas
    const context = ctx

    let time = 0
    let animationId: number

    function resize() {
      c.width = window.innerWidth
      c.height = window.innerHeight
    }

    function getAccent(): [number, number, number] {
      const raw = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2dd3b2'
      const h = raw.replace('#', '')
      let r: number, g: number, b: number
      if (h.length === 3) {
        r = parseInt(h[0] + h[0], 16)
        g = parseInt(h[1] + h[1], 16)
        b = parseInt(h[2] + h[2], 16)
      } else {
        r = parseInt(h.slice(0, 2), 16)
        g = parseInt(h.slice(2, 4), 16)
        b = parseInt(h.slice(4, 6), 16)
      }
      return [r, g, b]
    }

    function animate() {
      animationId = requestAnimationFrame(animate)
      time += 0.006

      const w = c.width
      const h = c.height
      const [r, g, b] = getAccent()

      context.clearRect(0, 0, w, h)

      for (let i = 0; i < 3; i++) {
        const phase = time * 0.3 + i * 2.2
        const amplitude = 90 + i * 50
        const frequency = 0.0009 + i * 0.0003
        const baseline = h * (0.28 + i * 0.16)

        const gradient = context.createLinearGradient(0, baseline - amplitude, 0, baseline + amplitude)
        gradient.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0)`)
        gradient.addColorStop(0.5, `rgba(${r}, ${g}, ${b}, 0.12)`)
        gradient.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`)

        context.fillStyle = gradient
        context.beginPath()
        context.moveTo(0, baseline)
        for (let x = 0; x <= w; x += 10) {
          const yOffset = Math.sin(x * frequency + phase) * amplitude
          context.lineTo(x, baseline + yOffset)
        }
        context.lineTo(w, h)
        context.lineTo(0, h)
        context.closePath()
        context.fill()
      }
    }

    resize()
    window.addEventListener('resize', resize)
    animationId = requestAnimationFrame(animate)

    return () => {
      cancelAnimationFrame(animationId)
      window.removeEventListener('resize', resize)
    }
  }, [])

  return <canvas ref={canvasRef} className="aurora-webgl" />
}
