import type { VideoMedia } from '../lib/types'

export const MAX_VIDEO_SECONDS = 60

/** Приоритет кодеков: mp4 (Safari/iOS) → webm (Chrome/Android/Firefox). */
const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4;codecs=avc1',
]

export function pickRecorderMime(): string | null {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') return null
  for (const mime of MIME_CANDIDATES) {
    try { if (MediaRecorder.isTypeSupported(mime)) return mime } catch { /* ignore */ }
  }
  return null
}

/** `video/webm;codecs="vp8,opus"` → `video/webm` (MediaRecorder часто добавляет кодеки). */
export function baseMime(mime: string): string {
  return String(mime || '').split(';')[0].trim() || 'video/webm'
}

export function isRecordingSupported(): boolean {
  return typeof window !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== 'undefined' &&
    !!pickRecorderMime()
}

export function formatDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  const total = Math.round(safe)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

/** Blob → data URL с принудительным MIME (MediaRecorder иногда отдаёт пустой type). */
export function blobToDataUrl(blob: Blob, mime: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => {
      const result = String(r.result || '')
      const base64 = result.includes(',') ? result.split(',')[1] : ''
      resolve(base64 ? `data:${mime};base64,${base64}` : '')
    }
    r.onerror = () => reject(new Error('read-failed'))
    r.readAsDataURL(blob)
  })
}

export interface VideoProbe { duration: number; width: number; height: number }

/** Достаёт метаданные из blob-URL; обходит Infinity-duration у webm от MediaRecorder. */
export function probeVideo(src: string): Promise<VideoProbe> {
  return new Promise((resolve) => {
    const el = document.createElement('video')
    el.preload = 'metadata'
    el.muted = true
    el.playsInline = true
    const done = (duration: number, width = 0, height = 0) => { el.removeAttribute('src'); resolve({ duration, width, height }) }
    const finalize = () => {
      const d = el.duration
      if (!Number.isFinite(d) || d <= 0) { done(0, el.videoWidth, el.videoHeight); return }
      if (d > MAX_VIDEO_SECONDS + 1) { done(MAX_VIDEO_SECONDS, el.videoWidth, el.videoHeight); return }
      done(d, el.videoWidth, el.videoHeight)
    }
    el.onloadedmetadata = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) { finalize(); return }
      // Известный обход для webm без cues: просим "конец" файла, ждём пересчёт duration
      el.currentTime = 1e101
      el.ontimeupdate = () => {
        el.ontimeupdate = null
        el.currentTime = 0
        finalize()
      }
    }
    el.onerror = () => done(0)
    el.src = src
    el.load()
  })
}

/** Кадр из видео (постер видеосообщения). */
export function captureFrame(src: string, maxSize = 360, atTime = 0.1): Promise<string> {
  return new Promise((resolve) => {
    const el = document.createElement('video')
    el.preload = 'auto'
    el.muted = true
    el.playsInline = true
    el.crossOrigin = 'anonymous'
    let settled = false
    const finish = (value: string) => { if (!settled) { settled = true; el.removeAttribute('src'); resolve(value) } }
    const draw = () => {
      try {
        const w = el.videoWidth, h = el.videoHeight
        if (!w || !h) { finish(''); return }
        const scale = Math.min(1, maxSize / Math.max(w, h))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(w * scale))
        canvas.height = Math.max(1, Math.round(h * scale))
        const ctx = canvas.getContext('2d')
        if (!ctx) { finish(''); return }
        ctx.drawImage(el, 0, 0, canvas.width, canvas.height)
        finish(canvas.toDataURL('image/jpeg', 0.72))
      } catch { finish('') }
    }
    el.onloadeddata = () => {
      const target = Math.min(atTime, Math.max(0, (Number.isFinite(el.duration) ? el.duration : 1) - 0.05))
      try { el.currentTime = target } catch { draw(); return }
      el.onseeked = draw
    }
    el.onerror = () => finish('')
    el.src = src
    el.load()
  })
}

const players = new Set<HTMLVideoElement>()

export function registerPlayer(el: HTMLVideoElement | null) {
  if (!el) return
  players.add(el)
}

export function unregisterPlayer(el: HTMLVideoElement | null) {
  if (!el) return
  players.delete(el)
  try { el.pause() } catch { /* ignore */ }
}

/** В чате одновременно звучит только одно видео (как в телеграме). */
export function pauseOtherPlayers(current?: HTMLVideoElement | null) {
  players.forEach(p => {
    if (p !== current && !p.paused) { try { p.pause() } catch { /* ignore */ } }
  })
}

export const videoMediaLabel = (m: VideoMedia) => `${formatDuration(m.duration)}`
