import { BadRequestException, Injectable, Logger } from '@nestjs/common'
import * as fs from 'fs'
import * as path from 'path'
import sharp from 'sharp'
import { ALLOWED_VIDEO_MIME, MAX_VIDEO_BYTES } from '../common/video-media'
import { MAX_AUDIO_BYTES, MAX_FILE_BYTES, MAX_IMAGE_BYTES, MIME_BY_EXT, isBlockedExt, safeFileName } from '../common/file-media'

// data:video/webm;base64,… а также data:video/webm;codecs="vp8,opus";base64,… (+ возможные переводы строк в base64)
const VIDEO_DATA_URL = /^data:(video\/[\w.+-]+)(?:;[^;]+)*;base64,([\s\S]+)$/
// data:image/png;base64,… (поддерживаются любые пробельные символы внутри base64)
const IMAGE_DATA_URL = /^data:(image\/[\w.+-]+)(?:;[^;]+)*;base64,([\s\S]+)$/i
// data:audio/webm;base64,… — запись голосовых сообщений
const AUDIO_DATA_URL = /^data:(audio\/[\w.+-]+)(?:;[^;]+)*;base64,([\s\S]+)$/i
// произвольный файл: data:<mime>;base64,… (mime может быть любым, в т.ч. application/octet-stream)
const ANY_DATA_URL = /^data:([\w.+-]+\/[\w.+-]+)?(?:;[^;]+)*;base64,([\s\S]+)$/i

/** Бренды ftyp, принадлежащие изображениям (ISO BMFF): не должны уходить в видео. */
const IMAGE_FTYP_BRANDS = ['avif', 'heic', 'heix', 'heim', 'heis', 'hevc', 'hevm', 'hevs', 'mif1', 'mif2', 'msf1']
/** Подмножество брендов, кодирующих HEVC/HEIF: имя .heic (браузеры не рендерят, но скачивание корректно). */
const HEIF_FTYP_BRANDS = IMAGE_FTYP_BRANDS.filter(b => b.startsWith('heic') || b.startsWith('heix') || b.startsWith('heim') || b.startsWith('heis') || b.startsWith('hevc') || b.startsWith('hevm') || b.startsWith('hevs') || b.startsWith('mif') || b.startsWith('msf'))
/** Бренды ftyp, принадлежащие аудио (m4a/m4b): остальные контейнеры — не аудио. */
const AUDIO_FTYP_BRANDS = ['m4a', 'm4b']

@Injectable()
export class MediaService {
  /** Каталог медиа: отдельный MEDIA_DIR, иначе рядом с базой (как было historically). */
  private dir = path.resolve(
    process.env.MEDIA_DIR ||
      (process.env.DATABASE_PATH ? path.join(path.dirname(process.env.DATABASE_PATH), 'media') : path.join(process.cwd(), 'data', 'media')),
  )

  private logger = new Logger(MediaService.name)

  constructor() {
    // Перенос каталога не откатывается автоматически: предупреждаем оператора,
    // если MEDIA_DIR указывает не туда, где лежит прежний медиа-контент.
    if (process.env.MEDIA_DIR && process.env.DATABASE_PATH) {
      const legacy = path.resolve(path.join(path.dirname(process.env.DATABASE_PATH), 'media'))
      if (this.dir !== legacy) {
        this.logger.warn(`MEDIA_DIR=${this.dir} отличается от каталога рядом с базой (${legacy}) — старые медиа будут отдавать 404, если каталог не предзаполнен`)
      }
    }
  }

  async upload(imageBase64: string): Promise<{ url: string; mime: string }> {
    if (!imageBase64 || typeof imageBase64 !== 'string' || !imageBase64.startsWith('data:image')) throw new BadRequestException('Ожидается data:image')
    const m = imageBase64.match(IMAGE_DATA_URL)
    if (!m) throw new BadRequestException('Некорректный формат')
    const buffer = this.decode(m[2])
    if (!buffer.length) throw new BadRequestException('Пустой файл')
    if (buffer.length > MAX_IMAGE_BYTES) throw new BadRequestException(`Файл слишком большой (макс ${Math.floor(MAX_IMAGE_BYTES / 1024 / 1024)} МБ)`)
    await fs.promises.mkdir(this.dir, { recursive: true })
    // Файл на диск пишем сразу с временным именем, а расширение выбираем по ФАКТУ
    // закодированных байтов (info.format): из заявленного MIME получались `.svgxml`
    // и прочие неиграбельные имена, которые потом раздавались как octet-stream.
    const name = this.fileName('tmp')
    const file = path.join(this.dir, name)
    try {
      // сначала убеждаемся, что это действительно изображение, и приводим его к разумному размеру
      const info = await sharp(buffer).resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).toFile(file)
      // Имя должно соответствовать байтам. sharp сообщает AVIF/HEIC как 'heif' и пишет
      // файл во входном формате, поэтому опираемся на заявленный подтип (клиент принудительно
      // выставляет его по расширению), затем на формат декодера: иначе avif/tiff получали
      // имя .jpg при чужих байтах и молча ломались под nosniff.
      const declared = (m[1].split('/')[1] || '').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 8)
      const decoded = (info?.format || '').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 8)
      // Главны байты: decoded проверяется раньше declared, иначе JPEG с заголовком
      // image/png сохранялся бы как .png, а image/mp4 вообще дал бы видео-расширение.
      // Допускаем только image/* — иначе заявленный подтип мог присвоить .mp4/.pdf.
      const isImageExt = (e: string) => !!e && (MIME_BY_EXT[e] || '').startsWith('image/')
      let finalExt: string
      if (decoded === 'heif') {
        // sharp сообщает AVIF и HEIC одинаково ('heif'); различаем их по бренду
        // из байтов — заявленный подтип здесь намеренно не читается
        finalExt = this.heifBrandExt(this.ftypBrand(buffer))
      } else {
        const imageExt = [decoded, declared].find(isImageExt) || 'jpeg'
        finalExt = imageExt === 'jpeg' ? 'jpg' : imageExt
      }
      const finalName = this.fileName(finalExt)
      // mime по фактическому расширению (а не по заголовку запроса)
      await fs.promises.rename(file, path.join(this.dir, finalName))
      return { url: `/api/media/${finalName}`, mime: MIME_BY_EXT[finalExt] || 'image/jpeg' }
    } catch {
      // не изображение (или неподдерживаемый формат) — не пишем мусор на диск
      await fs.promises.rm(file, { force: true }).catch(() => undefined)
      throw new BadRequestException('Не удалось обработать изображение')
    }
  }

  /** Сохраняет записанное видеосообщение (webm/mp4) как есть — метаданные приходят от клиента. */
  async uploadVideo(videoBase64: string): Promise<{ url: string; size: number; ext: string; mime: string }> {
    if (!videoBase64 || typeof videoBase64 !== 'string' || !videoBase64.startsWith('data:video')) throw new BadRequestException('Ожидается data:video')
    const m = videoBase64.match(VIDEO_DATA_URL)
    if (!m) throw new BadRequestException('Некорректный формат видео')
    if (m[2].length * 3 / 4 > MAX_VIDEO_BYTES + 8) throw new BadRequestException(`Видео слишком большое (макс ${Math.floor(MAX_VIDEO_BYTES / 1024 / 1024)} МБ)`)
    const buffer = this.decode(m[2])
    if (!buffer.length) throw new BadRequestException('Пустой видеофайл')
    // Формат определяем по сигнатуре файла, а не по заголовку data:URL — иначе расширение может не совпасть с содержимым
    const mime = this.detectVideoMime(buffer)
    if (!mime) throw new BadRequestException('Неподдерживаемый формат видео')
    await fs.promises.mkdir(this.dir, { recursive: true })
    const name = this.fileName(ALLOWED_VIDEO_MIME[mime])
    await fs.promises.writeFile(path.join(this.dir, name), buffer)
    return { url: `/api/media/${name}`, size: buffer.length, ext: ALLOWED_VIDEO_MIME[mime], mime }
  }

  /** Голосовое сообщение: сохраняем запись как есть, формат определяем по сигнатуре. */
  async uploadAudio(audioBase64: string): Promise<{ url: string; size: number; ext: string; mime: string }> {
    if (!audioBase64 || typeof audioBase64 !== 'string' || !audioBase64.startsWith('data:audio')) throw new BadRequestException('Ожидается data:audio')
    const m = audioBase64.match(AUDIO_DATA_URL)
    if (!m) throw new BadRequestException('Некорректный формат аудио')
    if (m[2].length * 3 / 4 > MAX_AUDIO_BYTES + 8) throw new BadRequestException(`Аудио слишком большое (макс ${Math.floor(MAX_AUDIO_BYTES / 1024 / 1024)} МБ)`)
    const buffer = this.decode(m[2])
    if (!buffer.length) throw new BadRequestException('Пустой аудиофайл')
    const mime = this.detectAudioMime(buffer)
    if (!mime) throw new BadRequestException('Неподдерживаемый аудиоформат')
    await fs.promises.mkdir(this.dir, { recursive: true })
    const ext = this.extFor(mime)
    const name = this.fileName(ext)
    await fs.promises.writeFile(path.join(this.dir, name), buffer)
    return { url: `/api/media/${name}`, size: buffer.length, ext, mime }
  }

  /** Произвольный файл (документ, архив, apk…): сохраняем как есть, но запрещаем исполняемые форматы. */
  async uploadFile(fileBase64: string, originalName?: string): Promise<{ url: string; size: number; name: string; mime: string }> {
    if (!fileBase64 || typeof fileBase64 !== 'string' || !fileBase64.startsWith('data:')) throw new BadRequestException('Ожидается data:<mime>')
    const m = fileBase64.match(ANY_DATA_URL)
    if (!m) throw new BadRequestException('Некорректный формат файла')
    // сначала оцениваем размер по длине base64: иначе 140 МБ тела дают ~105 МБ Buffer до отказа
    if (m[2].length * 3 / 4 > MAX_FILE_BYTES + 8) throw new BadRequestException(`Файл слишком большой (макс ${Math.floor(MAX_FILE_BYTES / 1024 / 1024)} МБ)`)
    const buffer = this.decode(m[2])
    if (!buffer.length) throw new BadRequestException('Пустой файл')
    const meta = safeFileName(originalName || 'file', 'bin')
    // MPEG-TS: браузеры отдают .ts как video/mp2t, а .ts есть в BLOCKED_EXT ради
    // TypeScript-исходников — контейнер переименовываем в .m2ts, но только если байты
    // действительно TS (иначе .ts с типом video/mp2t открывал бы переименование для
    // любого файла, включая TS-исходник)
    const tsVideo = (meta.ext === 'ts' || meta.ext === 'mts') && (m[1] || '').startsWith('video/') && this.isMpegTs(buffer)
    if (isBlockedExt(meta.ext) && !tsVideo) throw new BadRequestException(`Формат .${meta.ext} загружать нельзя`)
    // Расширение выбираем по сигнатуре файла: медиа-контейнеры (видео/аудио/фото) должны
    // сохранять играбельное расширение даже когда оно редкое (.flv, .wmv, .3g2…),
    // иначе браузер получит application/octet-stream и не сможет воспроизвести файл в чате.
    const knownExt = MIME_BY_EXT[meta.ext] ? meta.ext : ''
    const brand = this.ftypBrand(buffer)
    let ext: string
    // объявленный video/* сильнее HEIF-бренда: av01/mif1 встречаются и у видео
    const brandIsImage = !!brand && IMAGE_FTYP_BRANDS.some(b => brand.startsWith(b))
      && !((m[1] || '').startsWith('video/') && !brand!.startsWith('avif'))
    if (brandIsImage) {
      // ISO-контейнер изображения: имя определяем по бренду из байтов и игнорируем
      // заявленный тип и имя файла — иначе video/mp4 + 'x.mp4' давали бы .mp4
      ext = tsVideo ? 'm2ts' : this.heifBrandExt(brand)
    } else {
      let sniffed = this.detectVideoMime(buffer) || this.detectAudioMime(buffer) || (m[1]?.startsWith('image/') ? m[1] : null)
      // аудио-бренд в ISO-контейнере: видео-сниффер называет видео любой ftyp,
      // поэтому m4a-документ становился .mp4 — понижаем до аудио
      if (sniffed === 'video/mp4' && brand && AUDIO_FTYP_BRANDS.some(b => brand.startsWith(b))) sniffed = 'audio/mp4'
      ext = (sniffed ? this.extFor(sniffed) : '') || knownExt || 'bin'
    }
    if (tsVideo && ext !== 'm2ts') ext = 'm2ts'
    // имя на диске не должно быть ни заблокированным, ни нераздаваемым расширением
    // (здесь проверяется уже ВЫЧИСЛЕННОЕ ext, а не только имя клиента)
    if (isBlockedExt(ext) || !MIME_BY_EXT[ext]) ext = 'bin'
    await fs.promises.mkdir(this.dir, { recursive: true })
    const name = this.fileName(ext)
    await fs.promises.writeFile(path.join(this.dir, name), buffer)
    const baseName = meta.name.replace(/\.[^.]+$/, '') || 'file'
    // mime отвечает за фактически сохранённое расширение, а не за заголовок запроса
    return { url: `/api/media/${name}`, size: buffer.length, name: `${baseName}.${ext}`, mime: MIME_BY_EXT[ext] || 'application/octet-stream' }
  }

  /**
   * Единое отображение HEIF-брендов на расширение — общая ветка для upload()
   * и uploadFile(), чтобы .heic-файлы не расходились на два разных исхода.
   */
  private heifBrandExt(brand: string | null): 'heic' | 'avif' {
    if (brand && HEIF_FTYP_BRANDS.some(b => brand.startsWith(b))) return 'heic'
    return 'avif'
  }

  /**
   * Проверка сигнатуры MPEG-TS: синхробайт 0x47 в начале каждого 188-байтного
   * пакета. Нужен, чтобы переименование .ts → .m2ts не открывалось объявленным
   * типом video/mp2t для произвольных байтов.
   */
  private isMpegTs(buf: Buffer): boolean {
    if (buf.length < 188 * 2) return false
    for (let i = 0; i < 3; i++) if (buf[i * 188] !== 0x47) return false
    return true
  }

  /** Бренд из box 'ftyp' (ISO BMFF) или null. */
  private ftypBrand(buf: Buffer): string | null {
    if (buf.length < 12 || buf.subarray(4, 8).toString('latin1') !== 'ftyp') return null
    return buf.subarray(8, 12).toString('latin1').toLowerCase()
  }

  /** Определяет формат видео по сигнатуре файла (webm — EBML, mp4/mov — box с 'ftyp'). */
  private detectVideoMime(buf: Buffer): string | null {
    if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'video/webm'
    if (buf.length >= 8 && buf.subarray(4, 8).toString('latin1') === 'ftyp') {
      const major = buf.subarray(8, 12).toString('latin1').toLowerCase()
      // ISO-контейнеры изображений (AVIF/HEIC/HEIF) тоже содержат ftyp: относить их
      // к видео — значит сохранить фото как .mp4 и раздать video/mp4
      if (IMAGE_FTYP_BRANDS.some(brand => major.startsWith(brand))) return null
      return major === 'qt  ' || major === 'moov' ? 'video/quicktime' : 'video/mp4'
    }
    const head = buf.length >= 4 ? buf.subarray(0, 4).toString('latin1') : ''
    if (head === 'moov' || head === 'skip' || head === 'wide' || head === 'free') return 'video/quicktime'
    return null
  }

  /** Определяет формат аудио по сигнатуре: mp3 (ID3/кадр), m4a/aac (ftyp), ogg, wav, flac, webm. */
  private detectAudioMime(buf: Buffer): string | null {
    if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'audio/webm'
    // m4a/aac в ISO-контейнере — только для аудио-брендов: иначе MP4 в /media/audio
    // сохранялся бы как .m4a (в uploadFile это экранировал видео-сниффер, здесь — нет)
    if (buf.length >= 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp') {
      const brand = buf.subarray(8, 12).toString('latin1').toLowerCase()
      return AUDIO_FTYP_BRANDS.some(b => brand.startsWith(b)) ? 'audio/mp4' : null
    }
    if (buf.subarray(0, 3).toString('latin1') === 'ID3') return 'audio/mpeg'
    // ADTS (AAC): sync 0xFF 0xF1..0xF9 и нулевые биты layer — отличаем от MPEG-кадра,
    // у которого layer != 00 (0xFB и т.п.). Без этого различия .aac уходил как .mp3,
    // а .mp3 — как .aac.
    if (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xf0) === 0xf0 && (buf[1] & 0x06) === 0) return 'audio/aac'
    if (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'audio/mpeg'
    if (buf.subarray(0, 4).toString('latin1') === 'OggS') return 'audio/ogg'
    if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WAVE') return 'audio/wav'
    if (buf.subarray(0, 4).toString('latin1') === 'fLaC') return 'audio/flac'
    return null
  }

  /** Путь к файлу на диске по публичному URL (`/api/media/<name>`). */
  filePath(name: string): string | null {
    const base = path.basename(String(name || ''))
    if (base !== String(name) || base.includes('..')) return null
    const file = path.join(this.dir, base)
    return file.startsWith(this.dir + path.sep) ? file : null
  }

  /** MIME по расширению файла (для корректного воспроизведения/скачивания). */
  static mimeFor(name: string): string | null {
    const ext = path.extname(String(name || '')).slice(1).toLowerCase()
    return MIME_BY_EXT[ext] || null
  }

  /**
   * Расширение для MIME. Для значений с несколькими ключами (video/mp2t ← m2ts/mts,
   * image/jpeg ← jpg/jpeg) важен выбор, а не порядок ключей в таблице: иначе вставка
   * нового синонима молча меняла бы расширение всех загрузок этого типа.
   */
  private static readonly EXT_PREFERENCE: Record<string, string> = {
    'image/jpeg': 'jpg', 'image/png': 'png', 'video/mp2t': 'm2ts', 'video/mpeg': 'mpg',
    'video/3gpp': '3gp', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg',
  }

  /** Расширение для MIME: сперва предпочтительное, затем таблица, затем остаток от типа. */
  private extFor(mime: string): string {
    return MediaService.EXT_PREFERENCE[mime]
      || Object.keys(MIME_BY_EXT).find(k => MIME_BY_EXT[k] === mime)
      || (mime.split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '').slice(0, 8)
      || 'bin'
  }

  /** Base64 → Buffer. Декодер Node сам игнорирует пробельные символы, поэтому копировать строку не нужно. */
  private decode(base64: unknown): Buffer {
    return Buffer.from(String(base64 ?? ''), 'base64')
  }

  private fileName(ext: string): string {
    const safe = String(ext).replace(/[^\w]/g, '').slice(0, 8) || 'bin'
    return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${safe}`
  }
}
