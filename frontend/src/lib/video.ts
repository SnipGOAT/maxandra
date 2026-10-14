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
export function fileToDataUrl(file: Blob, mime?: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result || ''))
    r.onerror = () => reject(new Error('read-failed'))
    r.readAsDataURL(file)
  }).then(url => {
    const type = mime || (file as File).type
    if (!type || url.startsWith(`data:${type};`)) return url
    // подменяем только префикс: повторная склейка base64 создала бы вторую копию файла в памяти
    return url.replace(/^data:[^;,]*;/, `data:${type};`)
  })
}

/** Совместимая обёртка: пустой blob → пустая строка (вызывающий код бросает ошибку). */
export function blobToDataUrl(blob: Blob, mime: string): Promise<string> {
  if (!blob || blob.size === 0) return Promise.resolve('')
  return fileToDataUrl(blob, mime)
}

/**
 * Ждёт метаданные медиа-элемента. Обходит Infinity-duration у webm от MediaRecorder
 * (просим «конец» файла, ждём пересчёт). Всегда завершается по тайм-ауту —
 * без этого await мог бы зависнуть навсегда и заблокировать композер.
 */
export function probeElementDuration(el: HTMLMediaElement, timeout = 6000): Promise<number> {
  return new Promise(resolve => {
    let settled = false
    const timer = window.setTimeout(() => finish(0), timeout)
    const finish = (value: number) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      el.removeAttribute('src')
      resolve(value)
    }
    const readDuration = () => {
      const d = el.duration
      if (Number.isFinite(d) && d > 0) finish(d)
      else if (d !== Infinity) finish(0)
      else {
        try { el.currentTime = 1e101 } catch { finish(0) }
      }
    }
    el.onloadedmetadata = readDuration
    el.ondurationchange = readDuration
    el.ontimeupdate = () => { if (Number.isFinite(el.duration) && el.duration > 0) finish(el.duration) }
    el.onerror = () => finish(0)
  })
}

export interface VideoProbe { duration: number; width: number; height: number }

/** Достаёт метаданные из URL; длительность ограничена потолком maxSeconds.
 *  Потолок обязателен: запись с камеры (MAX_VIDEO_SECONDS) и видео из галереи
 *  (MAX_MEDIA_DURATION_SECONDS) ограничены по-разному, и дефолт здесь вводил бы в заблуждение. */
export function probeVideo(src: string, maxSeconds: number, timeout = 6000): Promise<VideoProbe> {
  return new Promise(resolve => {
    const el = document.createElement('video')
    el.preload = 'metadata'
    el.muted = true
    el.playsInline = true
    // Единственный таймер — внутри probeElementDuration: он же гарантирует
    // завершение за timeout и отсоединяет src при любом исходе. Infinity здесь
    // недопустим: он приводится к 0/1 мс и обрывал бы загрузку метаданных.
    probeElementDuration(el, timeout).then(d => {
      resolve({ duration: d > maxSeconds + 1 ? maxSeconds : d, width: el.videoWidth, height: el.videoHeight })
    })
    el.src = src
    el.load()
  })
}

/** Кадр из видео (постер видеосообщения). */
export function captureFrame(src: string, maxSize = 360, atTime = 0.1, timeout = 3000): Promise<string> {
  return new Promise((resolve) => {
    const el = document.createElement('video')
    // metadata, а не auto: иначе браузер буферизует всё видео ради одного кадра
    el.preload = 'metadata'
    el.muted = true
    el.playsInline = true
    el.crossOrigin = 'anonymous'
    let settled = false
    const finish = (value: string) => { if (!settled) { settled = true; window.clearTimeout(timer); el.removeAttribute('src'); resolve(value) } }
    // loadeddata не гарантирован (Safari грузит данные только при play) — без тайм-аута
    // предпросмотр вложения завис бы навсегда и заблокировал композер
    const timer = window.setTimeout(() => finish(''), timeout)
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
