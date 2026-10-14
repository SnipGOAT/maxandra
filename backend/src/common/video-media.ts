import { BadRequestException } from '@nestjs/common'

/** Видео, выбранное из галереи, может быть длиннее минуты — ограничиваем только разумным потолком. */
export const MAX_MEDIA_DURATION_SECONDS = 12 * 3600
/** Лимит маршрута POST /media/video. Приложение отправляет видео через /media/file
 *  (лимит MAX_FILE_BYTES), поэтому эти ограничения касаются только утилит/скриптов:
 *  не изменяйте их, ожидая эффекта в мессенджере. */
export const MAX_VIDEO_BYTES = 32 * 1024 * 1024
export const ALLOWED_VIDEO_MIME: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
}

export const VIDEO_PREVIEW_FALLBACK = '[videomessage]'

export interface VideoMedia {
  videoUrl: string
  thumbnailUrl?: string
  duration: number
  width?: number
  height?: number
  size?: number
  mime?: string
}

const isLocalMediaUrl = (v: string) => v.startsWith('/api/media/') && !v.includes('..') && v.length < 200

function num(v: any): number | undefined {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : undefined
}

/**
 * Validates and normalizes a video payload coming from a client.
 * Throws BadRequestException on anything suspicious: only local `/api/media/…` URLs are allowed.
 */
export function normalizeVideoMedia(input: any): VideoMedia {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BadRequestException('Некорректные данные видеосообщения')
  const videoUrl = typeof input.videoUrl === 'string' ? input.videoUrl.trim() : ''
  if (!videoUrl || !isLocalMediaUrl(videoUrl)) throw new BadRequestException('Некорректная ссылка на видео')

  const rawDuration = num(input.duration)
  const duration = rawDuration === undefined ? 0 : Math.min(Math.round(rawDuration * 10) / 10, MAX_MEDIA_DURATION_SECONDS)
  if (!duration || duration <= 0) throw new BadRequestException('Не удалось определить длительность видео')

  const thumbnailUrl = typeof input.thumbnailUrl === 'string' && isLocalMediaUrl(input.thumbnailUrl.trim()) ? input.thumbnailUrl.trim() : undefined
  // mime может прийти и из галереи (avi, m4v, 3gp…) — принимаем любые video/*
  const mime = typeof input.mime === 'string' && /^video\/[\w.+-]{1,40}$/.test(input.mime) ? input.mime : undefined
  const size = num(input.size)
  const width = num(input.width)
  const height = num(input.height)

  return {
    videoUrl,
    thumbnailUrl,
    duration,
    mime,
    size: size !== undefined && size > 0 ? Math.round(size) : undefined,
    width: width && width > 0 ? Math.round(width) : undefined,
    height: height && height > 0 ? Math.round(height) : undefined,
  }
}
