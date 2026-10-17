import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, IsNull, Repository } from 'typeorm'
import { Chat } from '../chats/entities/chat.entity'
import { ChatMember } from '../chats/entities/chat-member.entity'
import { RefreshToken } from '../auth/entities/refresh-token.entity'
import { withWriteLock } from '../common/write-lock'
import { Contact } from './entities/contact.entity'
import { BlockedUser } from './entities/blocked-user.entity'
import { User } from './entities/user.entity'

const LOCAL_MEDIA_URL = /^\/api\/media\/[\w.-]{1,120}$/
const BIRTH_DATE = /^\d{4}-\d{2}-\d{2}$/
const PHONE = /^\+?[0-9]{7,15}$/

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User) private users: Repository<User>,
    @InjectRepository(Contact) private contacts: Repository<Contact>,
    @InjectRepository(Chat) private chats: Repository<Chat>,
    @InjectRepository(ChatMember) private members: Repository<ChatMember>,
    @InjectRepository(BlockedUser) private blocked: Repository<BlockedUser>,
    @InjectRepository(RefreshToken) private refreshTokens: Repository<RefreshToken>,
  ) {}

  repo() { return this.users }

  /** Пользователь + чат «Избранное» создаются под мьютексом записи: иначе остаётся «сирота» без избранного. */
  async create(data: Partial<User>): Promise<User> {
    return withWriteLock(async () => {
      const saved = await this.users.save(this.users.create(data))
      try {
        const chat = this.chats.create({ type: 'saved', createdBy: saved.id, title: 'Избранное' })
        const savedChat = await this.chats.save(chat)
        await this.members.save({ chatId: savedChat.id, userId: saved.id, role: 'owner' })
      } catch (e) {
        // компенсация: пользователь без «Избранного» не должен остаться в БД
        await this.users.delete({ id: saved.id }).catch(() => undefined)
        throw e
      }
      return saved
    })
  }

  findById(id: string) { return this.users.findOne({ where: { id } }) }

  sanitize(u: any, viewerId?: string): any {
    if (!u) return u
    const { passwordHash, twoFactorSecret, twoFactorRecoveryCodes, ...rest } = u
    //скрыть телефон для чужих зрителей при приватности nobody/contacts (без контактной проверки здесь — консервативно)
    if (viewerId && viewerId !== rest.id && (rest.privacyPhoneNumber === 'nobody' || rest.privacyPhoneNumber === 'contacts')) {
      rest.phone = undefined
    }
    return rest
  }

  /** Профиль с учётом приватности телефона и контактного статуса зрителя. */
  async sanitizeForViewer(u: any, viewerId: string): Promise<any> {
    const s = this.sanitize(u, viewerId)
    if (!viewerId || viewerId === s.id) return s
    if (s.privacyPhoneNumber !== 'contacts' || s.phone !== undefined) return s
    const isContact = await this.contacts.findOne({ where: { ownerId: viewerId, contactId: s.id } })
    if (!isContact) s.phone = undefined
    return s
  }

  findByLogin(login: string) { return this.users.findOne({ where: { login } }) }
  findByEmail(email: string) { return this.users.findOne({ where: { email } }) }
  async search(q: string, excludeId?: string) {
    const term = String(q || '').trim()
    // Слишком короткий запрос выдал бы всех пользователей подряд
    if (term.length < 2) return []
    const like = `%${term}%`
    return this.users.createQueryBuilder('u')
      .where('(u.login LIKE :like OR u.nickname LIKE :like)', { like })
      .andWhere(excludeId ? 'u.id != :id' : '1=1', { id: excludeId })
      .orderBy('u.login', 'ASC')
      .limit(30).getMany()
  }
  save(user: User) { return this.users.save(user) }

  async updateMe(id: string, dto: Partial<User>) {
    const patch: Partial<User> = {}
    if (dto.nickname !== undefined) patch.nickname = dto.nickname
    if (dto.birthDate !== undefined) {
      if (dto.birthDate === null || dto.birthDate === '') patch.birthDate = null as any
      else {
        if (!BIRTH_DATE.test(String(dto.birthDate))) throw new BadRequestException('Дата рождения должна быть в формате ГГГГ-ММ-ДД')
        patch.birthDate = String(dto.birthDate)
      }
    }
    if (dto.status !== undefined) patch.status = dto.status
    if (dto.phone !== undefined) {
      if (dto.phone === null || dto.phone === '') patch.phone = null as any
      else {
        if (!PHONE.test(String(dto.phone))) throw new BadRequestException('Некорректный номер телефона')
        patch.phone = String(dto.phone)
      }
    }
    if (dto.avatarUrl !== undefined) {
      if (dto.avatarUrl === null || dto.avatarUrl === '') patch.avatarUrl = null as any
      else {
        const url = String(dto.avatarUrl)
        if (!LOCAL_MEDIA_URL.test(url)) throw new BadRequestException('Некорректная ссылка на аватар')
        patch.avatarUrl = url
      }
    }
    if (!Object.keys(patch).length) throw new BadRequestException('Нет полей для обновления')
    const res = await this.users.update({ id }, patch as any)
    if (!res.affected) throw new NotFoundException('Пользователь не найден')
  }

  async changePassword(id: string, currentPassword: string, newPassword: string) {
    const bcrypt = require('bcrypt')
    if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 8) throw new BadRequestException('Новый пароль должен содержать минимум 8 символов')
    const user = await this.findById(id)
    if (!user || !bcrypt.compareSync(String(currentPassword || ''), user.passwordHash)) throw new HttpException('Неверный текущий пароль', HttpStatus.UNAUTHORIZED)
    await this.users.update({ id }, { passwordHash: bcrypt.hashSync(newPassword, 10) })
    // после смены пароля все активные сессии должны быть отозваны
    await this.refreshTokens.update({ userId: id, revokedAt: IsNull() }, { revokedAt: new Date() })
    return { message: 'Пароль изменён' }
  }

  listContacts(ownerId: string) {
    return this.contacts.createQueryBuilder('c')
      .innerJoin(User, 'u', 'u.id = c.contactId')
      .select(['c.contactId AS id', 'c.nickname AS nickname', 'u.login AS login', 'u.nickname AS userNickname', 'u.avatarUrl AS avatarUrl', 'u.status AS status'])
      .where('c.ownerId = :ownerId', { ownerId })
      .orderBy('c.createdAt', 'ASC')
      .getRawMany()
  }
  async addContact(ownerId: string, contactId: string) {
    if (!contactId) throw new BadRequestException('contactId обязателен')
    if (contactId === ownerId) throw new BadRequestException('Нельзя добавить самого себя')
    const exists = await this.users.findOne({ where: { id: contactId } })
    if (!exists) throw new NotFoundException('Пользователь не найден')
    const already = await this.contacts.findOne({ where: { ownerId, contactId } })
    if (already) return already
    try {
      return await this.contacts.save({ ownerId, contactId })
    } catch {
      // гонка между проверкой и вставкой не должна приводить к 500
      return await this.contacts.findOne({ where: { ownerId, contactId } })
    }
  }
  async removeContact(ownerId: string, contactId: string) {
    const res = await this.contacts.delete({ ownerId, contactId })
    return { message: 'Контакт удалён', removed: Boolean(res.affected) }
  }

  async listBlocked(userId: string) {
    const rows = await this.blocked.find({ where: { userId }, order: { createdAt: 'DESC' } })
    const blockedIds = rows.map(r => r.blockedUserId)
    if (!blockedIds.length) return []
    return this.users.find({ where: { id: In(blockedIds) } })
  }

  async blockUser(userId: string, targetId: string) {
    if (!targetId) throw new BadRequestException('userId обязателен')
    if (targetId === userId) throw new BadRequestException('Нельзя заблокировать самого себя')
    const target = await this.users.findOne({ where: { id: targetId } })
    if (!target) throw new NotFoundException('Пользователь не найден')
    const exists = await this.blocked.findOne({ where: { userId, blockedUserId: targetId } })
    if (exists) return exists
    return this.blocked.save({ userId, blockedUserId: targetId })
  }

  async unblockUser(userId: string, targetId: string) {
    const res = await this.blocked.delete({ userId, blockedUserId: targetId })
    return { message: 'Разблокировано', removed: Boolean(res.affected) }
  }

  async isBlocked(userId: string, targetId: string): Promise<boolean> {
    const row = await this.blocked.findOne({ where: { userId, blockedUserId: targetId } })
    return Boolean(row)
  }

  /** Запрет переписки, если кто-то заблокировал другого (в любую сторону). */
  async assertCanMessage(fromId: string, toId: string): Promise<void> {
    if (fromId === toId) return
    const blocked = await this.blocked.findOne({
      where: [
        { userId: fromId, blockedUserId: toId },
        { userId: toId, blockedUserId: fromId },
      ],
    })
    if (blocked) throw new HttpException('Вы не можете отправить сообщение этому пользователю', HttpStatus.FORBIDDEN)
  }

  async assertCanCall(fromId: string, toId: string): Promise<void> {
    await this.assertCanMessage(fromId, toId)
    const target = await this.findById(toId)
    if (!target) throw new NotFoundException('Пользователь не найден')
    if (target.dnd) throw new HttpException('Пользователь включил режим «Не беспокоить»', HttpStatus.FORBIDDEN)
  }

  async toggleDnd(userId: string, dnd: boolean) {
    const res = await this.users.update({ id: userId }, { dnd })
    if (!res.affected) throw new NotFoundException('Пользователь не найден')
    return { dnd }
  }

  /** Глубокое слияние патча с существующими настройками пользователя. */
  private mergeSettings(current: any, patch: any): any {
    const out = { ...current }
    for (const key of Object.keys(patch || {})) {
      const srcVal = patch[key]
      const tgtVal = out[key]
      if (
        srcVal &&
        typeof srcVal === 'object' &&
        !Array.isArray(srcVal) &&
        tgtVal &&
        typeof tgtVal === 'object' &&
        !Array.isArray(tgtVal)
      ) {
        out[key] = this.mergeSettings(tgtVal, srcVal)
      } else {
        out[key] = srcVal
      }
    }
    return out
  }

  async updateSettings(userId: string, patch: any) {
    const user = await this.findById(userId)
    if (!user) throw new NotFoundException('Пользователь не найден')
    const merged = this.mergeSettings(user.settings || {}, patch)
    const res = await this.users.update({ id: userId }, { settings: merged })
    if (!res.affected) throw new NotFoundException('Пользователь не найден')
    const updated = await this.findById(userId)
    return { settings: updated.settings }
  }
}
