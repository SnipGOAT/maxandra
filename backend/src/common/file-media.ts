/** Максимальные размеры и длительности вложений (единственный источник для сервера и клиента). */
export const MAX_FILE_BYTES = 100 * 1024 * 1024
export const MAX_AUDIO_BYTES = 32 * 1024 * 1024
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024
export const MAX_VOICE_SECONDS = 3600
export const MAX_FILES_PER_MESSAGE = 10
export const MAX_VOICE_WAVEFORM_BARS = 128

/** MIME по расширению — используется и при скачивании файлов, и при нормализации вложений. */
export const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', tiff: 'image/tiff', tif: 'image/tiff', heif: 'image/heif', bmp: 'image/bmp', ico: 'image/x-icon', heic: 'image/heic',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
  avi: 'video/x-msvideo', m4v: 'video/x-m4v', '3gp': 'video/3gpp', '3g2': 'video/3gpp2', m2ts: 'video/mp2t', mts: 'video/mp2t',
  mpg: 'video/mpeg', mpeg: 'video/mpeg', mpe: 'video/mpeg', wmv: 'video/x-ms-wmv', asf: 'video/x-ms-asf',
  flv: 'video/x-flv', vob: 'video/dvd', divx: 'video/divx', ogv: 'video/ogg', rm: 'application/vnd.rn-realmedia', rmvb: 'application/vnd.rn-realmedia-vbr',
  ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', mp3: 'audio/mpeg', m4a: 'audio/mp4',
  aac: 'audio/aac', wav: 'audio/wav', weba: 'audio/webm', amr: 'audio/amr', flac: 'audio/flac',
  pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', json: 'application/json',
  xml: 'text/xml', md: 'text/markdown', rtf: 'application/rtf',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed',
  gz: 'application/gzip', tar: 'application/x-tar', bz2: 'application/x-bzip2',
  apk: 'application/vnd.android.package-archive', dmg: 'application/x-apple-diskimage',
  epub: 'application/epub+zip',
}

/** Расширения, которые нельзя прикреплять: исполняемый/активный контент и разметка. */
export const BLOCKED_EXT = [
  'html', 'htm', 'xhtml', 'svg', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'php', 'phtml',
  'exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'sh', 'bash', 'dll', 'jar', 'vbs', 'ps1', 'app',
  'msc', 'reg', 'lnk', 'iso',
]

export function isBlockedExt(ext: string): boolean {
  return BLOCKED_EXT.includes(String(ext || '').toLowerCase())
}

/** Безопасное имя файла: чистим путь, ограничиваем длину, сохраняем расширение. */
export function safeFileName(name: unknown, fallbackExt = 'bin'): { name: string; ext: string } {
  const raw = String(name ?? '')
  const ext = (raw.includes('.') ? raw.split('.').pop() : fallbackExt).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8)
  const base = raw.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}._ -]/gu, '').replace(/\.{2,}/g, '.').trim().slice(0, 120) || 'file'
  return { name: ext ? `${base}.${ext}` : base, ext: ext || 'bin' }
}

const isLocalUrl = (v: unknown): v is string => typeof v === 'string' && v.startsWith('/api/media/') && !v.includes('..') && v.length < 200

const boundedSize = (v: unknown, max: number) => Math.max(0, Math.min(Number(v) || 0, max))

/** Голосовое сообщение: ссылка обязана быть среди загруженных вложений этого же сообщения. */
export function normalizeVoiceMedia(media: any, attachments: string[] | undefined): VoiceMedia | null {
  const voiceUrl = typeof media?.voice?.voiceUrl === 'string' ? media.voice.voiceUrl.trim() : ''
  if (!isLocalUrl(voiceUrl) || !(attachments || []).includes(voiceUrl)) return null
  const duration = Math.max(0, Math.min(Number(media?.voice?.duration) || 0, MAX_VOICE_SECONDS))
  if (duration <= 0) return null
  const waveform = Array.isArray(media?.voice?.waveform)
    ? media.voice.waveform.slice(0, MAX_VOICE_WAVEFORM_BARS).map((v: unknown) => Math.max(0.02, Math.min(1, Number(v) || 0)))
    : []
  const rawMime = typeof media?.voice?.mime === 'string' ? media.voice.mime : ''
  return {
    voiceUrl,
    duration,
    waveform,
    size: boundedSize(media?.voice?.size, MAX_AUDIO_BYTES),
    mime: rawMime.startsWith('audio/') && rawMime.length < 100 ? rawMime : 'audio/webm',
  }
}

/** Файлы изображений/документов: до 10 вложений, ссылки только из вложений этого сообщения. */
export function normalizeFileMedia(media: any, attachments: string[] | undefined): FileMedia[] {
  const files = Array.isArray(media?.files) ? media.files : []
  const local = new Set(attachments || [])
  const result: FileMedia[] = []
  for (const f of files.slice(0, MAX_FILES_PER_MESSAGE)) {
    const url = typeof f?.url === 'string' ? f.url.trim() : ''
    if (!isLocalUrl(url) || !local.has(url)) continue
    const meta = safeFileName(f?.name, url.split('.').pop() || 'bin')
    const rawMime = typeof f?.mime === 'string' ? f.mime : ''
    const extMime = meta.ext ? MIME_BY_EXT[meta.ext] : undefined
    const blocked = isBlockedExt(meta.ext)
    const mime = rawMime.length < 100 && !blocked ? (extMime || rawMime) : (extMime || 'application/octet-stream')
    // Заблокированное расширение не должно оставаться в имени: клиент предлагает его
    // как имя скачиваемого файла (download={f.name}), а .exe/.svg/.html там неуместны.
    const name = blocked ? `${meta.name.replace(/\.[^.]+$/, '') || 'file'}.bin` : meta.name
    result.push({ url, name, size: boundedSize(f?.size, MAX_FILE_BYTES), mime })
  }
  return result
}

export interface VoiceMedia {
  voiceUrl: string
  duration: number
  waveform: number[]
  size: number
  mime: string
}

export interface FileMedia {
  url: string
  name: string
  size: number
  mime: string
}

/**
 * Код подписи и деталь для превью чата. Коды совпадают с ключами i18n на фронтенде,
 * поэтому клиенту не нужно парсить русский текст из lastMessageText.
 */
export function mediaPreviewParts(type: string, media: any): { label: string; detail?: string } | null {
  if (type === 'video') return { label: 'videoMessage' }
  if (type === 'voice') return { label: 'voiceMessage' }
  if (type === 'image') {
    const count = Array.isArray(media?.files) ? media.files.length : 0
    return count > 1 ? { label: 'photo', detail: String(count) } : { label: 'photo' }
  }
  if (type === 'file') {
    const name = Array.isArray(media?.files) ? media.files[0]?.name : undefined
    return name ? { label: 'file', detail: String(name).slice(0, 200) } : { label: 'file' }
  }
  return null
}

/** Подпись для превью чата, когда сообщение не текстовое. */
export function mediaPreviewLabel(type: string, media: any): string | null {
  const parts = mediaPreviewParts(type, media)
  if (!parts) return null
  if (type === 'video') return 'Видеосообщение'
  if (type === 'voice') return 'Голосовое сообщение'
  if (type === 'image') return parts.detail ? `Фото · ${parts.detail}` : 'Фото'
  return parts.detail ? `Файл · ${parts.detail}` : 'Файл'
}
