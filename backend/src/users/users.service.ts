import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { Chat } from '../chats/entities/chat.entity'
import { ChatMember } from '../chats/entities/chat-member.entity'
import { Contact } from './entities/contact.entity'
import { User } from './entities/user.entity'

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User) private users: Repository<User>,
    @InjectRepository(Contact) private contacts: Repository<Contact>,
    @InjectRepository(Chat) private chats: Repository<Chat>,
    @InjectRepository(ChatMember) private members: Repository<ChatMember>,
  ) {}

  repo() { return this.users }

  async create(data: Partial<User>): Promise<User> {
    const user = this.users.create(data)
    const saved = await this.users.save(user)
    const chat = this.chats.create({ type: 'saved', createdBy: saved.id })
    chat.title = 'Избранное'
    await this.chats.save(chat)
    await this.members.save({ chatId: chat.id, userId: saved.id, role: 'owner' })
    return saved
  }

  findById(id: string) { return this.users.findOne({ where: { id } }) }

  sanitize(u: any) {
    if (!u) return u
    const { passwordHash, twoFactorSecret, twoFactorRecoveryCodes, ...rest } = u
    return rest
  }
  findByLogin(login: string) { return this.users.findOne({ where: { login } }) }
  findByEmail(email: string) { return this.users.findOne({ where: { email } }) }
  search(q: string, excludeId?: string) {
    const like = `%${q}%`
    return this.users.createQueryBuilder('u')
      .where('(u.login LIKE :like OR u.nickname LIKE :like)', { like })
      .andWhere(excludeId ? 'u.id != :id' : '1=1', { id: excludeId })
      .limit(30).getMany()
  }
  save(user: User) { return this.users.save(user) }

  async updateMe(id: string, dto: Partial<User>) {
    const patch: any = {}
    if (dto.nickname !== undefined) patch.nickname = dto.nickname
    if (dto.birthDate !== undefined) patch.birthDate = dto.birthDate
    if (dto.status !== undefined) patch.status = dto.status
    if (dto.avatarUrl !== undefined) patch.avatarUrl = dto.avatarUrl
    await this.users.update({ id }, patch)
  }

  async changePassword(id: string, currentPassword: string, newPassword: string) {
    const bcrypt = require('bcrypt')
    const user = await this.findById(id)
    if (!user || !bcrypt.compareSync(currentPassword, user.passwordHash)) throw new Error('Неверный текущий пароль')
    await this.users.update({ id }, { passwordHash: bcrypt.hashSync(newPassword, 10) })
    return { message: 'Пароль изменён' }
  }

  listContacts(ownerId: string) {
    return this.contacts.createQueryBuilder('c')
      .leftJoin(User, 'u', 'u.id = c.contactId')
      .select(['c.contactId AS id', 'c.nickname AS nickname', 'u.login AS login', 'u.nickname AS userNickname', 'u.avatarUrl AS avatarUrl', 'u.status AS status'])
      .where('c.ownerId = :ownerId', { ownerId })
      .getRawMany()
  }
  addContact(ownerId: string, contactId: string) { return this.contacts.save({ ownerId, contactId }) }
  async removeContact(ownerId: string, contactId: string) { await this.contacts.delete({ ownerId, contactId }) }
}
