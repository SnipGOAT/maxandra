import { useCallback, useEffect, useRef, useState } from 'react'
import { MAX_VIDEO_SECONDS, baseMime, isRecordingSupported, pickRecorderMime, probeVideo } from '../lib/video'

export type RecorderError = 'denied' | 'nocamera' | 'unsupported' | 'busy' | 'failed'
export type RecorderPhase = 'starting' | 'ready' | 'recording' | 'recorded'
export type Facing = 'user' | 'environment'

export interface RecordedClip {
  blob: Blob
  url: string
  mime: string
  duration: number
  width: number
  height: number
  poster: string
}

interface Options {
  onAutoStop?: (clip: RecordedClip) => void
}

const VIDEO_CONSTRAINTS = (facing: Facing): MediaStreamConstraints => ({
  video: { width: { ideal: 720 }, height: { ideal: 720 }, facingMode: facing },
  audio: true,
})

/**
 * Запись видеосообщения: камера + микрофон, лимит длительности 60 секунд.
 */
export function useVideoRecorder({ onAutoStop }: Options = {}) {
  const [phase, setPhase] = useState<RecorderPhase>('starting')
  const [error, setError] = useState<RecorderError | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [clip, setClip] = useState<RecordedClip | null>(null)
  const [muted, setMuted] = useState(false)
  const [facing, setFacing] = useState<Facing>('user')

  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const previewRef = useRef<HTMLVideoElement | null>(null)
  const tickRef = useRef<number | null>(null)
  const startRef = useRef<number>(0)
  const objectUrlRef = useRef<string | null>(null)
  const mountedRef = useRef(true)
  const facingRef = useRef<Facing>(facing)
  const onAutoStopRef = useRef(onAutoStop)
  onAutoStopRef.current = onAutoStop

  facingRef.current = facing

  const stopTracks = useCallback(() => {
    streamRef.current?.getTracks().forEach(t => { try { t.stop() } catch { /* ignore */ } })
    streamRef.current = null
  }, [])

  const clearTick = useCallback(() => {
    if (tickRef.current !== null) { window.clearInterval(tickRef.current); tickRef.current = null }
  }, [])

  const attachPreview = useCallback((el: HTMLVideoElement | null) => {
    previewRef.current = el
    if (!el) return
    el.muted = true
    el.playsInline = true
    const stream = streamRef.current
    if (stream && el.srcObject !== stream) {
      el.srcObject = stream
      el.play().catch(() => {})
    }
  }, [])

  const acquire = useCallback(async (face: Facing) => {
    setError(null)
    setPhase('starting')
    setElapsed(0)
    if (!isRecordingSupported()) { setError('unsupported'); setPhase('ready'); return }
    try {
      const stream = await navigator.mediaDevices.getUserMedia(VIDEO_CONSTRAINTS(face))
      if (!mountedRef.current) { stream.getTracks().forEach(t => t.stop()); return }
      streamRef.current = stream
      stream.getVideoTracks().forEach(t => { t.onended = () => { stopTracks(); if (mountedRef.current) setPhase('ready') } })
      attachPreview(previewRef.current)
      setPhase('ready')
    } catch (e: any) {
      const name = e?.name || ''
      if (name === 'NotAllowedError' || name === 'SecurityError') setError('denied')
      else if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') setError('nocamera')
      else if (name === 'NotReadableError') setError('busy')
      else setError('failed')
      setPhase('ready')
    }
  }, [attachPreview, stopTracks])

  const captureLivePoster = useCallback((): string => {
    const video = previewRef.current
    const stream = streamRef.current
    if (!video || !stream || !video.videoWidth) return ''
    try {
      const w = video.videoWidth, h = video.videoHeight
      const max = 360
      const scale = Math.min(1, max / Math.max(w, h))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(w * scale))
      canvas.height = Math.max(1, Math.round(h * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) return ''
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      return canvas.toDataURL('image/jpeg', 0.72)
    } catch { return '' }
  }, [])

  const stopRecording = useCallback(async (auto = false): Promise<RecordedClip | null> => {
    const rec = recorderRef.current
    if (!rec || rec.state === 'inactive') return null
    clearTick()
    const poster = captureLivePoster()
    const mime = baseMime(rec.mimeType || 'video/webm')
    const blob: Blob = await new Promise((resolve) => {
      rec.onstop = () => resolve(new Blob(chunksRef.current, { type: mime }))
      try { rec.stop() } catch { resolve(new Blob(chunksRef.current, { type: mime })) }
    })
    recorderRef.current = null
    stopTracks()
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    const url = URL.createObjectURL(blob)
    objectUrlRef.current = url
    // запись с камеры ограничена минутой — потолок указываем явно
    const info = await probeVideo(url, MAX_VIDEO_SECONDS)
    if (!mountedRef.current) { URL.revokeObjectURL(url); objectUrlRef.current = null; return null }
    const result: RecordedClip = { blob, url, mime, duration: info.duration, width: info.width, height: info.height, poster: poster || '' }
    setClip(result)
    setPhase('recorded')
    if (auto) onAutoStopRef.current?.(result)
    return result
  }, [captureLivePoster, clearTick, stopTracks])

  const record = useCallback(async () => {
    const stream = streamRef.current
    const mime = pickRecorderMime()
    if (!stream || !mime) { setError('unsupported'); return null }
    chunksRef.current = []
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1_600_000, audioBitsPerSecond: 128_000 })
    rec.ondataavailable = (e: BlobEvent) => { if (e.data?.size) chunksRef.current.push(e.data) }
    recorderRef.current = rec
    stream.getAudioTracks().forEach(t => { t.enabled = !muted })
    setElapsed(0)
    setPhase('recording')
    startRef.current = Date.now()
    rec.start(250)
    clearTick()
    tickRef.current = window.setInterval(() => {
      const sec = (Date.now() - startRef.current) / 1000
      setElapsed(Math.min(sec, MAX_VIDEO_SECONDS))
      if (sec >= MAX_VIDEO_SECONDS) void stopRecording(true)
    }, 100)
    return rec
  }, [clearTick, muted, stopRecording])

  const retake = useCallback(() => {
    if (objectUrlRef.current) { URL.revokeObjectURL(objectUrlRef.current); objectUrlRef.current = null }
    setClip(null)
    setElapsed(0)
    setPhase('starting')
    void acquire(facingRef.current)
  }, [acquire])

  const toggleMute = useCallback(() => {
    setMuted(prev => {
      const next = !prev
      streamRef.current?.getAudioTracks().forEach(t => { t.enabled = !next })
      return next
    })
  }, [])

  const flipCamera = useCallback(() => {
    const next: Facing = facingRef.current === 'user' ? 'environment' : 'user'
    setFacing(next)
    if (phase === 'recording') {
      // Запись останавливается и сохраняется — камера выключится, новая сторона применится при следующей записи
      void stopRecording(false)
      return
    }
    void acquire(next)
  }, [acquire, phase, stopRecording])

  const close = useCallback(() => {
    clearTick()
    const rec = recorderRef.current
    if (rec && rec.state !== 'inactive') { try { rec.onstop = null; rec.stop() } catch { /* ignore */ } }
    recorderRef.current = null
    stopTracks()
    if (objectUrlRef.current) { URL.revokeObjectURL(objectUrlRef.current); objectUrlRef.current = null }
    setClip(null)
    setElapsed(0)
  }, [clearTick, stopTracks])

  const restart = useCallback(() => void acquire(facingRef.current), [acquire])

  useEffect(() => {
    mountedRef.current = true
    void acquire(facingRef.current)
    return () => { mountedRef.current = false }
  }, [acquire])

  useEffect(() => () => {
    clearTick()
    const rec = recorderRef.current
    if (rec && rec.state !== 'inactive') { try { rec.onstop = null; rec.stop() } catch { /* ignore */ } }
    stopTracks()
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
  }, [clearTick, stopTracks])

  return { phase, error, elapsed, clip, muted, facing, attachPreview, record, stopRecording, retake, restart, toggleMute, flipCamera, close, setError }
}
