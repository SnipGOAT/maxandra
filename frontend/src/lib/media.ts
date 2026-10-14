import type { FileMedia, Message, MessageMedia, MessageType, VideoMedia, VoiceMedia } from '../lib/types'

/** Лимиты совпадают с бэкендом (media.service.ts / common/file-media.ts). */
export const MAX_FILE_BYTES = 100 * 1024 * 1024
export const MAX_AUDIO_BYTES = 32 * 1024 * 1024
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024
export const MAX_FILES_PER_MESSAGE = 10
export const MAX_VOICE_SECONDS = 3600
/** Потолок длительности видео из галереи (как MAX_MEDIA_DURATION_SECONDS на бэкенде). */
export const MAX_MEDIA_DURATION_SECONDS = 12 * 3600

const VIDEO_EXT = /\.(mp4|webm|mov|mkv|avi|m4v|3gp|3g2|m2ts|mpg|mpe?g?|wmv|asf|flv|vob|divx|ogv|rm|rmvb)$/i

/**
 * Единственный источник для решения «фото / видео / документ» на клиенте.
 * Формат попадает в фото-маршрут, только если он здесь есть (то есть sharp его
 * декодирует) — иначе bmp/heic/tiff/ico уходили бы в фото-ветку, ломали пузырь
 * и получали лимит 8 МБ вместо файлового. Бэкенд хранит MIME_BY_EXT для раздачи;
 * этот набор определяет именно decodability, поэтому при добавлении формата
 * проверяйте оба конца: sharp должен читать формат, mimeFor() — уметь его раздать. */
const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
}

/** MIME по расширению именя файла — нужен, когда ОС не отдала file.type. */
export function imageMimeForExt(name?: string): string | undefined {
  const ext = String(name || '').split('.').pop()?.toLowerCase() || ''
  return IMAGE_MIME_BY_EXT[ext]
}

/**
 * Вид вложения: фото / видео / документ. Браузер нередко отдаёт пустой `file.type`
 * (особенно для редких расширений), поэтому опираемся ещё и на расширение —
 * иначе видео ушло бы документом вместо inline-просмотра в чате.
 */
export function attachmentKind(file: File): 'image' | 'video' | 'doc' {
  const name = file.name || ''
  // расширение решает первым: оно определяет decodable-формат фото-маршрута
  if (imageMimeForExt(name)) return 'image'
  if (VIDEO_EXT.test(name)) return 'video'
  const type = file.type || ''
  const subtype = type.split('/')[1] || ''
  // тип от ОС принимаем, только если подтип есть в таблице: иначе tiff/bmp/heic/ico
  // уходили бы в фото-маршрут, ломали пузырь и получали бы лимит 8 МБ вместо файлового
  if (type.startsWith('image/')) return IMAGE_MIME_BY_EXT[subtype] ? 'image' : 'doc'
  if (type.startsWith('video/')) return 'video'
  return 'doc'
}

/** 42134 → «42 КБ», 1.4 МБ и т.п. */
export function formatFileSize(bytes?: number): string {
  const size = Number(bytes) || 0
  if (size < 1024) return `${size} Б`
  const units = ['КБ', 'МБ', 'ГБ']
  let value = size / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++ }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}

export function fileExt(name: string): string {
  const ext = String(name || '').split('.').pop() || ''
  return /^[a-z0-9]{1,8}$/i.test(ext) ? ext.toLowerCase() : ''
}

function isImageUrl(url: string): boolean {
  return /\.(png|jpe?g|gif|webp|avif|bmp|heic|ico)(\?|$)/i.test(url)
}

/** Вложение действительно является изображением (по MIME или расширению). */
export function isImageMedia(f: FileMedia): boolean {
  return (f.mime || '').startsWith('image/') || isImageUrl(f.url)
}

/** Медиа сообщения: видео — плоский объект (обратная совместимость), остальные — с kind. */
export function voiceOf(m: Message): VoiceMedia | null {
  if (m.type !== 'voice') return null
  const media: MessageMedia | null | undefined = m.media
  if (!media || typeof media !== 'object') return null
  if ('kind' in media && media.kind === 'voice') return media.voice
  // ранний формат без kind
  const legacy = media as unknown as { voice?: VoiceMedia }
  return legacy.voice || null
}

export function filesOf(m: Message): FileMedia[] {
  if (m.type !== 'file' && m.type !== 'image') return []
  const media: MessageMedia | null | undefined = m.media
  if (!media || typeof media !== 'object') return []
  if ('kind' in media && (media.kind === 'image' || media.kind === 'file')) return media.files
  const legacy = media as unknown as { files?: FileMedia[] }
  return Array.isArray(legacy.files) ? legacy.files : []
}

export function videoOf(m: Message): VideoMedia | null {
  if (m.type !== 'video') return null
  const media: MessageMedia | null | undefined = m.media
  if (!media || typeof media !== 'object') return null
  if ('videoUrl' in media) return media as VideoMedia
  const legacy = media as unknown as { video?: VideoMedia }
  return legacy.video || null
}

/** Ключ подписи для превью списка чатов (медиа-сообщений без подписи). */
export function mediaPreviewKey(type: MessageType): 'videoMessage' | 'voiceMessage' | 'photo' | 'file' | null {
  if (type === 'video') return 'videoMessage'
  if (type === 'voice') return 'voiceMessage'
  if (type === 'image') return 'photo'
  if (type === 'file') return 'file'
  return null
}

/**
 * Подпись и деталь для превью — зеркало backend mediaPreviewParts
 * (backend/src/common/file-media.ts). Нужен живому превью по WS: без него
 * строка чата показывала бы «Фото»/«Файл» там, где после перезагрузки
 * отображается «Фото · 3»/«Файл · doc.pdf».
 */
export function mediaPreviewParts(m: { type?: MessageType; media?: any }): { label: string; detail?: string } | null {
  if (m.type === 'video') return { label: 'videoMessage' }
  if (m.type === 'voice') return { label: 'voiceMessage' }
  const files = filesOf(m as any)
  if (m.type === 'image') return files.length > 1 ? { label: 'photo', detail: String(files.length) } : { label: 'photo' }
  if (m.type === 'file') return files[0]?.name ? { label: 'file', detail: files[0].name.slice(0, 200) } : { label: 'file' }
  return null
}

/**
 * Уменьшает/увеличивает «лесенку» waveform до нужного числа столбцов,
 * беря пик в каждом бакете. Единственная реализация — используется и при
 * подготовке записи, и при отрисовке (Waveform), чтобы предпросмотр и
 * сообщение в чате рисовались одинаково.
 */
export function resampleWaveform(values: number[], bars: number, floor = 0.06): number[] {
  if (!values.length) return new Array(bars).fill(0.08)
  const step = values.length / bars
  const out: number[] = []
  for (let i = 0; i < bars; i++) {
    const from = Math.floor(i * step)
    const to = Math.max(from + 1, Math.floor((i + 1) * step))
    let peak = 0
    for (let j = from; j < to && j < values.length; j++) peak = Math.max(peak, values[j])
    out.push(Math.max(floor, Math.min(1, peak)))
  }
  return out
}

/** Готовит waveform записи к отправке: 48 столбцов с нормализацией уровней. */
export function normalizeWaveform(levels: number[], bars = 48): number[] {
  return resampleWaveform(levels, bars)
}
