import { useCallback, useEffect, useRef, useState } from 'react'
import { normalizeWaveform } from '../lib/media'
import { MAX_VOICE_SECONDS } from '../lib/media'
import { probeElementDuration } from '../lib/video'

export type VoicePhase = 'idle' | 'recording' | 'recorded'
export type VoiceError = 'denied' | 'noaudio' | 'busy' | 'unsupported' | 'failed'

export interface VoiceClip {
  blob: Blob
  url: string
  mime: string
  duration: number
  waveform: number[]
  size: number
}

const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg', '']

function pickVoiceMime(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  for (const mime of MIME_CANDIDATES) {
    if (!mime) return ''
    try { if (MediaRecorder.isTypeSupported(mime)) return mime } catch { /* ignore */ }
  }
  return ''
}

const isVoiceRecordingSupported = () =>
  typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'

/** Определяет длительность аудио (в т.ч. webm без cues, где duration = Infinity). */
function probeAudioDuration(src: string, timeout = 4000): Promise<number> {
  return new Promise(resolve => {
    const el = document.createElement('audio')
    el.preload = 'metadata'
    probeElementDuration(el, timeout).then(resolve)
    el.src = src
  })
}

interface Options {
  /** Жёсткий предел длины записи (сек). По умолчанию — час. */
  maxSeconds?: number
}

/**
 * Запись голосового сообщения без лимита «минуты»: ограничение только по разумному
 * потолку (по умолчанию 3600 с). Во время записи собирает waveform по уровням звука.
 */
export function useVoiceRecorder({ maxSeconds = MAX_VOICE_SECONDS }: Options = {}) {
  const [phase, setPhase] = useState<VoicePhase>('idle')
  const [error, setError] = useState<VoiceError | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [clip, setClip] = useState<VoiceClip | null>(null)
  const [levels, setLevels] = useState<number[]>([])

  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const levelsRef = useRef<number[]>([])
  const urlRef = useRef<string | null>(null)
  const tickRef = useRef<number | null>(null)
  const sampleRef = useRef<number | null>(null)
  const startRef = useRef(0)
  const mountedRef = useRef(true)
  const audioCtxRef = useRef<AudioContext | null>(null)

  const clearTimers = useCallback(() => {
    if (tickRef.current !== null) { window.clearInterval(tickRef.current); tickRef.current = null }
    if (sampleRef.current !== null) { window.clearInterval(sampleRef.current); sampleRef.current = null }
  }, [])

  const releaseStream = useCallback(() => {
    streamRef.current?.getTracks().forEach(t => { try { t.stop() } catch { /* ignore */ } })
    streamRef.current = null
  }, [])

  const closeAudioCtx = useCallback(() => {
    audioCtxRef.current?.close().catch(() => {})
    audioCtxRef.current = null
  }, [])

  const startSampling = useCallback((stream: MediaStream): MediaStream | null => {
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext
      if (!Ctx) return null
      const ctx: AudioContext = new Ctx()
      if (ctx.state === 'suspended') ctx.resume().catch(() => {})
      const source = ctx.createMediaStreamSource(stream)

      const compressor = ctx.createDynamicsCompressor()
      compressor.threshold.setValueAtTime(-24, ctx.currentTime)
      compressor.knee.setValueAtTime(30, ctx.currentTime)
      compressor.ratio.setValueAtTime(12, ctx.currentTime)
      compressor.attack.setValueAtTime(0.003, ctx.currentTime)
      compressor.release.setValueAtTime(0.25, ctx.currentTime)

      const destination = ctx.createMediaStreamDestination()
      source.connect(compressor)
      compressor.connect(destination)
      audioCtxRef.current = ctx

      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      compressor.connect(analyser)
      const buf = new Uint8Array(analyser.frequencyBinCount)
      sampleRef.current = window.setInterval(() => {
        analyser.getByteTimeDomainData(buf)
        let peak = 0
        for (let i = 0; i < buf.length; i++) {
          const v = Math.abs(buf[i] - 128) / 128
          if (v > peak) peak = v
        }
        levelsRef.current.push(Math.min(1, peak))
      }, 60)
      return destination.stream
    } catch {
      return null
    }
  }, [])

  const start = useCallback(async () => {
    if (!isVoiceRecordingSupported()) { setError('unsupported'); return null }
    setError(null)
    setLevels([])
    levelsRef.current = []
    setElapsed(0)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      if (!mountedRef.current) { stream.getTracks().forEach(t => t.stop()); return null }
      streamRef.current = stream
      const recordingStream = startSampling(stream)
      const mime = pickVoiceMime()
      const options: MediaRecorderOptions = mime
        ? { mimeType: mime, audioBitsPerSecond: 32_000 }
        : { audioBitsPerSecond: 32_000 }
      const rec = new MediaRecorder(recordingStream || stream, options)
      chunksRef.current = []
      rec.ondataavailable = (e: BlobEvent) => { if (e.data?.size) chunksRef.current.push(e.data) }
      recorderRef.current = rec
      setPhase('recording')
      startRef.current = Date.now()
      rec.start(250)
      clearTimers()
      tickRef.current = window.setInterval(() => {
        const sec = (Date.now() - startRef.current) / 1000
        setElapsed(Math.min(sec, maxSeconds))
        if (sec >= maxSeconds) void stop()
      }, 100)
      return rec
    } catch (e: any) {
      const name = e?.name || ''
      if (name === 'NotAllowedError' || name === 'SecurityError') setError('denied')
      else if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') setError('noaudio')
      else if (name === 'NotReadableError') setError('busy')
      else setError('failed')
      setPhase('idle')
      return null
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clearTimers, maxSeconds, startSampling])

  const stop = useCallback(async (): Promise<VoiceClip | null> => {
    const rec = recorderRef.current
    if (!rec || rec.state === 'inactive') return null
    clearTimers()
    const mime = rec.mimeType ? rec.mimeType.split(';')[0] : 'audio/webm'
    const blob: Blob = await new Promise(resolve => {
      rec.onstop = () => resolve(new Blob(chunksRef.current, { type: mime || 'audio/webm' }))
      try { rec.stop() } catch { resolve(new Blob(chunksRef.current, { type: mime || 'audio/webm' })) }
    })
    recorderRef.current = null
    closeAudioCtx()
    releaseStream()
    if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = null }
    const url = URL.createObjectURL(blob)
    urlRef.current = url
    const duration = await probeAudioDuration(url)
    if (!mountedRef.current) { URL.revokeObjectURL(url); urlRef.current = null; return null }
    const result: VoiceClip = {
      blob,
      url,
      mime: mime || 'audio/webm',
      duration: duration > 0 ? Math.round(duration * 10) / 10 : Math.max(0.1, Math.round((Date.now() - startRef.current) / 100) / 10),
      waveform: normalizeWaveform(levelsRef.current),
      size: blob.size,
    }
    setLevels(result.waveform)
    setClip(result)
    setPhase('recorded')
    return result
  }, [clearTimers, closeAudioCtx, releaseStream])

  /** Отмена записи: очищаем всё, ничего не отправляя. */
  const cancel = useCallback(() => {
    clearTimers()
    const rec = recorderRef.current
    if (rec && rec.state !== 'inactive') { try { rec.onstop = null; rec.stop() } catch { /* ignore */ } }
    recorderRef.current = null
    closeAudioCtx()
    releaseStream()
    if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = null }
    setClip(null)
    setLevels([])
    levelsRef.current = []
    setElapsed(0)
    setPhase('idle')
  }, [clearTimers, closeAudioCtx, releaseStream])

  const reset = useCallback(() => {
    if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = null }
    setClip(null)
    setLevels([])
    levelsRef.current = []
    setElapsed(0)
    setPhase('idle')
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearTimers()
      const rec = recorderRef.current
      if (rec && rec.state !== 'inactive') { try { rec.onstop = null; rec.stop() } catch { /* ignore */ } }
      closeAudioCtx()
      releaseStream()
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    }
  }, [clearTimers, closeAudioCtx, releaseStream])

  return { phase, error, elapsed, clip, levels, start, stop, cancel, reset, setError }
}
