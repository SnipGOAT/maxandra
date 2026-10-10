import { BadRequestException, Injectable, InternalServerErrorException } from '@nestjs/common'
import * as fs from 'fs'
import * as path from 'path'
import * as sharp from 'sharp'

@Injectable()
export class MediaService {
  private dir = path.join(process.env.DATABASE_PATH ? path.dirname(process.env.DATABASE_PATH) : path.join(process.cwd(), 'data'), 'media')

  async upload(imageBase64: string): Promise<{ url: string }> {
    if (!imageBase64 || !imageBase64.startsWith('data:image')) throw new BadRequestException('Ожидается data:image')
    const m = imageBase64.match(/^data:image\/(\w+);base64,(.+)$/)
    if (!m) throw new BadRequestException('Некорректный формат')
    const ext = m[1] === 'jpeg' ? 'jpg' : m[1]
    const buffer = Buffer.from(m[2], 'base64')
    if (buffer.length > 8 * 1024 * 1024) throw new BadRequestException('Файл слишком большой (макс 8 МБ)')
    fs.mkdirSync(this.dir, { recursive: true })
    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
    const file = path.join(this.dir, name)
    try {
      const pipeline = (sharp as any)(buffer).resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
      const info = await pipeline.toFile(file)
      if (info?.format === 'jpeg' && ext !== 'jpg') {
        fs.renameSync(file, file.replace(/\.\w+$/, '.jpg'))
        return { url: `/api/media/${path.basename(file).replace(/\.\w+$/, '.jpg')}` }
      }
    } catch (e) {
      fs.writeFileSync(file, buffer)
    }
    return { url: `/api/media/${name}` }
  }
}
