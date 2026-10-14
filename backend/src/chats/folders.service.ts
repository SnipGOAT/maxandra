import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { Folder } from './entities/folder.entity'

export const MAX_FOLDERS = 20
export const FOLDER_COLORS = ['#5b8cff', '#8b5cf6', '#10b981', '#f59e0b', '#ef4444', '#06b6d4', '#ec4899']
export const FOLDER_TYPES = ['private', 'group', 'saved'] as const
const MAX_NAME = 40
const MAX_FOLDER_CHATS = 200

export interface FolderDto {
  name?: string
  color?: string
  chatIds?: string[]
  types?: string[]
  position?: number
}

@Injectable()
export class FoldersService {
  constructor(@InjectRepository(Folder) private folders: Repository<Folder>) {}

  async list(userId: string): Promise<Folder[]> {
    const rows = await this.folders.find({ where: { userId }, order: { position: 'ASC', createdAt: 'ASC' } })
    return rows.map(f => this.normalize(f))
  }

  async create(userId: string, dto: FolderDto = {}): Promise<Folder> {
    const existing = await this.folders.countBy({ userId })
    if (existing >= MAX_FOLDERS) throw new HttpException(`Не больше ${MAX_FOLDERS} папок`, HttpStatus.BAD_REQUEST)
    const folder = this.folders.create({
      userId,
      name: this.cleanName(dto?.name),
      color: this.cleanColor(dto?.color),
      chatIds: this.cleanIds(dto?.chatIds),
      types: this.cleanTypes(dto?.types),
      position: existing,
    })
    return this.normalize(await this.folders.save(folder))
  }

  async update(userId: string, id: string, dto: FolderDto = {}): Promise<Folder> {
    const folder = await this.own(userId, id)
    const patch: Partial<Folder> = {}
    if (dto?.name !== undefined) patch.name = this.cleanName(dto.name)
    if (dto?.color !== undefined) patch.color = this.cleanColor(dto.color)
    if (dto?.chatIds !== undefined) patch.chatIds = this.cleanIds(dto.chatIds)
    if (dto?.types !== undefined) patch.types = this.cleanTypes(dto.types)
    if (dto?.position !== undefined) patch.position = Math.max(0, Math.min(MAX_FOLDERS - 1, Math.round(Number(dto.position) || 0)))
    await this.folders.update({ id }, patch)
    return this.normalize({ ...folder, ...patch })
  }

  async remove(userId: string, id: string) {
    const result = await this.folders.delete({ id, userId })
    if (!result.affected) throw new NotFoundException('Папка не найдена')
    // позиции пересчитываем, чтобы не образовывались «дыры» после удаления
    const rows = await this.folders.find({ where: { userId }, order: { position: 'ASC', createdAt: 'ASC' } })
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].position !== i) await this.folders.update({ id: rows[i].id }, { position: i })
    }
    return { message: 'Папка удалена' }
  }

  private own(userId: string, id: string) {
    return this.folders.findOne({ where: { id, userId } }).then(f => {
      if (!f) throw new NotFoundException('Папка не найдена')
      return f
    })
  }

  private cleanName(value: unknown): string {
    const name = String(value ?? '').trim().slice(0, MAX_NAME)
    if (!name) throw new BadRequestException('Название папки обязательно')
    return name
  }

  /** Не передан — цвет по умолчанию; передан, но неизвестен — отказ, а не молчаливая
   *  подмена: иначе палитра на клиенте способена расходиться с сервером без следа. */
  private cleanColor(value: unknown): string {
    if (value === undefined || value === null || value === '') return FOLDER_COLORS[0]
    const color = String(value).toLowerCase()
    if (!FOLDER_COLORS.includes(color)) throw new BadRequestException('Неизвестный цвет папки')
    return color
  }

  private cleanIds(value: unknown): string[] {
    if (!Array.isArray(value)) return []
    const unique = Array.from(new Set(value.filter(v => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v))))
    if (unique.length > MAX_FOLDER_CHATS) throw new BadRequestException(`Не больше ${MAX_FOLDER_CHATS} чатов в папке`)
    return unique
  }

  private cleanTypes(value: unknown): string[] {
    if (!Array.isArray(value)) return []
    return Array.from(new Set(value.filter(v => FOLDER_TYPES.includes(v as any)))) as string[]
  }

  private normalize(f: Folder): Folder {
    return {
      ...f,
      color: f.color || FOLDER_COLORS[0],
      chatIds: Array.isArray(f.chatIds) ? f.chatIds : [],
      types: Array.isArray(f.types) ? f.types : [],
    }
  }
}
