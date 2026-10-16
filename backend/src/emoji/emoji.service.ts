import * as fs from 'fs/promises'
import * as path from 'path'
import { Injectable, NotFoundException, BadRequestException, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { AnimatedEmoji } from './emoji.entity'
import type { CreateEmojiDto } from './emoji.controller'

const DATA_DIR = process.env.EMOJI_DATA_DIR || '/data'
const EMOJI_DIR = path.join(DATA_DIR, 'emoji')

/** Память как фолбэк, если /data недоступен для записи (например вне Docker). */
const MEMORY = new Map<string, Buffer>()
let fsWritable = true

const SEED: Array<{ shortcode: string; unicode: string; category: string; color: string }> = [
  { shortcode: 'fire', unicode: '🔥', category: 'emoji', color: '#ff5500' },
  { shortcode: 'heart', unicode: '❤️', category: 'emoji', color: '#ff0055' },
  { shortcode: 'laugh', unicode: '😂', category: 'emoji', color: '#ffaa00' },
  { shortcode: 'thumbsup', unicode: '👍', category: 'emoji', color: '#00aaff' },
  { shortcode: 'party', unicode: '🎉', category: 'emoji', color: '#ff00ff' },
  { shortcode: 'clap', unicode: '👏', category: 'emoji', color: '#00ff55' },
  { shortcode: 'wow', unicode: '😮', category: 'emoji', color: '#aa00ff' },
  { shortcode: 'cool', unicode: '😎', category: 'emoji', color: '#00ffff' },
]

const LOTTIE_TEMPLATE = (color: string) => JSON.stringify({
  v: '5.5.7', fr: 30, ip: 0, op: 60, w: 100, h: 100, nm: 'Emoji', ddd: 0, assets: [], layers: [{
    ddd: 0, ind: 1, ty: 4, nm: 'Emoji', sr: 1,
    ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [50, 50, 0] }, a: { a: 0, k: [50, 50, 0] }, s: { a: 0, k: [100, 100, 100] } },
    shapes: [{ ty: 'gr', it: [
      { ty: 'el', s: { a: 0, k: [80, 80] }, p: { a: 0, k: [50, 50] }, c: true },
      { ty: 'fl', c: { a: 0, k: [parseInt(color.slice(1, 3), 16) / 255, parseInt(color.slice(3, 5), 16) / 255, parseInt(color.slice(5, 7), 16) / 255, 1] }, o: { a: 0, k: 100 }, r: 1 },
    ] }],
  }], markers: [],
}, null, 2)

@Injectable()
export class EmojiService {
  private readonly logger = new Logger(EmojiService.name)

  constructor(@InjectRepository(AnimatedEmoji) private repo: Repository<AnimatedEmoji>) {}

  private filePath(shortcode: string): string {
    return path.join(EMOJI_DIR, `${shortcode}.json`)
  }

  private async ensureDir(): Promise<void> {
    try {
      await fs.mkdir(EMOJI_DIR, { recursive: true })
      fsWritable = true
    } catch {
      fsWritable = false
    }
  }

  private async writeLottie(shortcode: string, buffer: Buffer): Promise<void> {
    if (fsWritable) {
      try { await fs.writeFile(this.filePath(shortcode), buffer); return } catch { fsWritable = false }
    }
    MEMORY.set(shortcode, buffer)
  }

  private async readLottie(shortcode: string): Promise<Buffer> {
    if (fsWritable) {
      try { return await fs.readFile(this.filePath(shortcode)) } catch { fsWritable = false }
    }
    const buf = MEMORY.get(shortcode)
    if (buf) return buf
    throw new NotFoundException('Lottie-файл не найден')
  }

  async seed(): Promise<void> {
    await this.ensureDir()
    const count = await this.repo.count()
    if (count > 0) return
    for (const item of SEED) {
      const exists = await this.repo.findOneBy({ shortcode: item.shortcode })
      if (exists) continue
      await this.writeLottie(item.shortcode, Buffer.from(LOTTIE_TEMPLATE(item.color), 'utf-8'))
      const emoji = this.repo.create({
        shortcode: item.shortcode,
        unicodeFallback: item.unicode,
        jsonUrl: `/api/emoji/${item.shortcode}/lottie`,
        category: item.category,
        isAnimated: true,
      })
      await this.repo.save(emoji)
    }
    this.logger.log(`Seeded ${SEED.length} animated emoji`)
  }

  async list(category?: string): Promise<AnimatedEmoji[]> {
    await this.ensureDir()
    if (category) return this.repo.find({ where: { category }, order: { shortcode: 'ASC' } })
    return this.repo.find({ order: { category: 'ASC', shortcode: 'ASC' } })
  }

  async findOne(shortcode: string): Promise<AnimatedEmoji> {
    const emoji = await this.repo.findOneBy({ shortcode })
    if (!emoji) throw new NotFoundException('Эмодзи не найдено')
    return emoji
  }

  async lottie(shortcode: string): Promise<{ buffer: Buffer; mime: string }> {
    await this.findOne(shortcode)
    const buffer = await this.readLottie(shortcode)
    return { buffer, mime: 'application/json' }
  }

  async create(dto: CreateEmojiDto): Promise<AnimatedEmoji> {
    const shortcode = String(dto.shortcode || '').toLowerCase().replace(/[^a-z0-9_-]/g, '')
    if (!shortcode || shortcode.length > 64) throw new BadRequestException('Некорректный shortcode')
    if (await this.repo.findOneBy({ shortcode })) throw new BadRequestException('Эмодзи с таким shortcode уже существует')
    await this.ensureDir()
    if (dto.jsonBase64) {
      let buffer: Buffer
      try { buffer = Buffer.from(dto.jsonBase64, 'base64') }
      catch { throw new BadRequestException('Некорректный JSON анимации') }
      try { JSON.parse(buffer.toString('utf-8')) } catch { throw new BadRequestException('Некорректный JSON анимации') }
      await this.writeLottie(shortcode, buffer)
    } else {
      await this.writeLottie(shortcode, Buffer.from(LOTTIE_TEMPLATE('#ff5500'), 'utf-8'))
    }
    const emoji = this.repo.create({
      shortcode,
      unicodeFallback: dto.unicodeFallback || '',
      jsonUrl: `/api/emoji/${shortcode}/lottie`,
      category: dto.category || 'emoji',
      isAnimated: dto.isAnimated ?? true,
    })
    return this.repo.save(emoji)
  }

  async remove(shortcode: string): Promise<void> {
    const emoji = await this.findOne(shortcode)
    if (fsWritable) {
      try { await fs.unlink(this.filePath(shortcode)) } catch { /* file may already be missing */ }
    } else {
      MEMORY.delete(shortcode)
    }
    await this.repo.remove(emoji)
  }
}
