import { useCallback, useEffect, useRef, useState } from 'react'

export function useActiveSpeaker(streams: Record<string, MediaStream | null>) {
  const [speaker, setSpeaker] = useState<string | null>(null)
  const [levels, setLevels] = useState<Record<string, number>>({})
  const ctxRef = useRef<AudioContext | null>(null)
  const anaRefs = useRef<Record<string, AnalyserNode>>({})
  const dataRefs = useRef<Record<string, Uint8Array>>({})
  const streamsRef = useRef(streams)
  streamsRef.current = streams

  useEffect(() => {
    const Ctor = window.AudioContext || (window as any).webkitAudioContext
    if (!Ctor) return
    const ctx = new Ctor()
    ctxRef.current = ctx
    const analysers: Record<string, AnalyserNode> = {}
    const datas: Record<string, Uint8Array> = {}
    for (const [id, stream] of Object.entries(streams)) {
      if (!stream) continue
      try {
        const ana = ctx.createAnalyser()
        ana.fftSize = 256
        ana.smoothingTimeConstant = 0.5
        const src = ctx.createMediaStreamSource(stream)
        src.connect(ana)
        analysers[id] = ana
        datas[id] = new Uint8Array(ana.frequencyBinCount)
      } catch {}
    }
    anaRefs.current = analysers
    dataRefs.current = datas
    let rafId: number
    const tick = () => {
      const next: Record<string, number> = {}
      let best: string | null = null
      let bestLvl = 0
      for (const [id, ana] of Object.entries(anaRefs.current)) {
        const d = dataRefs.current?.[id]
        if (!d) continue
        ana.getByteTimeDomainData(d)
        let sum = 0
        for (let i = 0; i < d.length; i++) { const v = d[i] - 128; sum += v * v }
        const lvl = Math.min(Math.sqrt(sum / d.length) / 128 * 2, 1)
        next[id] = lvl
        if (lvl > bestLvl) { bestLvl = lvl; best = id }
      }
      setLevels(next)
      setSpeaker(bestLvl > 0.12 ? best : null)
      rafId = requestAnimationFrame(tick)
    }
    tick()
    return () => {
      cancelAnimationFrame(rafId)
      for (const ana of Object.values(anaRefs.current)) { try { ana.disconnect() } catch {} }
      try { if (ctx.state !== 'closed') ctx.close() } catch {}
      anaRefs.current = {}; dataRefs.current = {}
    }
  }, [JSON.stringify(Object.keys(streams).sort())])

  return { speaker, levels }
}
