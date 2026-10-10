import { BadRequestException, Injectable } from '@nestjs/common'
import * as fs from 'fs'
import * as path from 'path'
import sharp from 'sharp'
import { ALLOWED_VIDEO_MIME, MAX_VIDEO_BYTES } from '../common/video-media'

const MAX_IMAGE_BYTES = 8 * 1024 * 1024

// data:video/webm;base64,… а также data:video/webm;codecs="vp8,opus";base64,… (+ возможные переводы строк в base64)
const VIDEO_DATA_URL = /^data:(video\/[\w.+-]+)(?:;[^;]+)*;base64,([\s\S]+)$/
// data:image/png;base64,… (поддерживаются любые пробельные символы внутри base64)
const IMAGE_DATA_URL = /^data:(image\/[\w.+-]+)(?:;[^;]+)*;base64,([\s\S]+)$/i

@Injectable()
export class MediaService {
  private dir = path.resolve(process.env.DATABASE_PATH ? path.join(path.dirname(process.env.DATABASE_PATH), 'media') : path.join(process.cwd(), 'data', 'media'))

  async upload(imageBase64: string): Promise<{ url: string }> {
    if (!imageBase64 || typeof imageBase64 !== 'string' || !imageBase64.startsWith('data:image')) throw new BadRequestException('Ожидается data:image')
    const m = imageBase64.match(IMAGE_DATA_URL)
    if (!m) throw new BadRequestException('Некорректный формат')
    const buffer = this.decode(m[2])
    if (!buffer.length) throw new BadRequestException('Пустой файл')
    if (buffer.length > MAX_IMAGE_BYTES) throw new BadRequestException('Файл слишком большой (макс 8 МБ)')
    fs.mkdirSync(this.dir, { recursive: true })
    const ext = (m[1].split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '').toLowerCase()
    const name = this.fileName(ext === 'jpeg' ? 'jpg' : ext)
    const file = path.join(this.dir, name)
    try {
      // сначала убеждаемся, что это действительно изображение, и приводим его к разумному размеру
      const info = await sharp(buffer).resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).toFile(file)
      if (info?.format === 'jpeg' && ext !== 'jpeg' && ext !== 'jpg') {
        const jpgName = name.replace(/\.\w+$/, '.jpg')
        fs.renameSync(file, path.join(this.dir, jpgName))
        return { url: `/api/media/${jpgName}` }
      }
    } catch (e: any) {
      // не изображение (или неподдерживаемый формат) — не пишем мусор на диск
      if (fs.existsSync(file)) fs.rmSync(file, { force: true })
      throw new BadRequestException('Не удалось обработать изображение')
    }
    return { url: `/api/media/${name}` }
  }

  /** Сохраняет записанное видеосообщение (webm/mp4) как есть — метаданные приходят от клиента. */
  async uploadVideo(videoBase64: string): Promise<{ url: string; size: number; ext: string; mime: string }> {
    if (!videoBase64 || typeof videoBase64 !== 'string' || !videoBase64.startsWith('data:video')) throw new BadRequestException('Ожидается data:video')
    const m = videoBase64.match(VIDEO_DATA_URL)
    if (!m) throw new BadRequestException('Некорректный формат видео')
    const buffer = this.decode(m[2])
    if (!buffer.length) throw new BadRequestException('Пустой видеофайл')
    if (buffer.length > MAX_VIDEO_BYTES) throw new BadRequestException(`Видео слишком большое (макс ${Math.floor(MAX_VIDEO_BYTES / 1024 / 1024)} МБ)`)
    // Формат определяем по сигнатуре файла, а не по заголовку data:URL — иначе расширение может не совпасть с содержимым
    const mime = this.detectVideoMime(buffer)
    if (!mime) throw new BadRequestException('Неподдерживаемый формат видео')
    fs.mkdirSync(this.dir, { recursive: true })
    const name = this.fileName(ALLOWED_VIDEO_MIME[mime])
    fs.writeFileSync(path.join(this.dir, name), buffer)
    return { url: `/api/media/${name}`, size: buffer.length, ext: ALLOWED_VIDEO_MIME[mime], mime }
  }

  /** Определяет формат видео по сигнатуре файла (webm — EBML, mp4/mov — box с 'ftyp'). */
  private detectVideoMime(buf: Buffer): string | null {
    if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'video/webm'
    if (buf.length >= 8 && buf.subarray(4, 8).toString('latin1') === 'ftyp') {
      const major = buf.subarray(8, 12).toString('latin1').toLowerCase()
      return major === 'qt  ' || major === 'moov' ? 'video/quicktime' : 'video/mp4'
    }
    const head = buf.length >= 4 ? buf.subarray(0, 4).toString('latin1') : ''
    if (head === 'moov' || head === 'skip' || head === 'wide' || head === 'free') return 'video/quicktime'
    return null
  }

  /** Путь к файлу на диске по публичному URL (`/api/media/<name>`). */
  filePath(name: string): string | null {
    const base = path.basename(String(name || ''))
    if (base !== String(name) || base.includes('..')) return null
    const file = path.join(this.dir, base)
    return file.startsWith(this.dir + path.sep) ? file : null
  }

  private decode(base64: string): Buffer {
    return Buffer.from(String(base64).replace(/\s/g, ''), 'base64')
  }

  private fileName(ext: string): string {
    const safe = String(ext).replace(/[^\w]/g, '').slice(0, 8) || 'bin'
    return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${safe}`
  }
}
