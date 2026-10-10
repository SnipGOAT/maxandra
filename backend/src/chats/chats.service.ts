import { HttpException, HttpStatus, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { Chat, ChatMember } from './entities'

@Injectable()
export class ChatsService {
  constructor(
    @InjectRepository(Chat) private chats: Repository<Chat>,
    @InjectRepository(ChatMember) private members: Repository<ChatMember>,
  ) {}

  async assertMember(chatId: string, userId: string) {
    const m = await this.members.findOne({ where: { chatId, userId } })
    if (!m) throw new HttpException('Нет доступа к чату', HttpStatus.FORBIDDEN)
    return m
  }

  async listForUser(userId: string) {
    const rows = await this.members.createQueryBuilder('cm')
      .leftJoin(Chat, 'c', 'c.id = cm.chatId')
      .select(['cm.chatId AS id', 'cm.lastReadMessageId AS lastReadMessageId', 'c.type AS type', 'c.title AS title',
        'c.avatarUrl AS avatarUrl', 'c.createdBy AS createdBy', 'c.lastMessageId AS lastMessageId',
        'c.lastMessageText AS lastMessageText', 'c.lastMessageAt AS lastMessageAt', 'c.lastMessageSenderId AS lastMessageSenderId'])
      .where('cm.userId = :userId', { userId })
      .getRawMany()
    return rows.sort((a, b) => new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime())
  }

  async savedChatId(userId: string) {
    const m = await this.members.createQueryBuilder('cm')
      .leftJoin(Chat, 'c', 'c.id = cm.chatId')
      .where('cm.userId = :userId AND c.type = :type', { userId, type: 'saved' })
      .select(['cm.chatId AS id'])
      .getRawOne()
    return m?.id
  }

  async detail(chatId: string, userId: string) {
    await this.assertMember(chatId, userId)
    const chat = await this.chats.findOne({ where: { id: chatId } })
    const members = await this.members.createQueryBuilder('cm')
      .leftJoin('users', 'u', 'u.id = cm.userId')
      .where('cm.chatId = :chatId', { chatId })
      .select(['cm.userId AS id', 'cm.role AS role', 'u.login AS login', 'u.nickname AS nickname', 'u.avatarUrl AS avatarUrl'])
      .getRawMany()
    return { ...chat, members }
  }

  async privateChat(userId: string, otherLogin: string) {
    const other = await this.members.manager.findOne('User', { where: { login: otherLogin } } as any) as any
    if (!other) throw new HttpException('Пользователь не найден', HttpStatus.NOT_FOUND)
    if (other.id === userId) throw new HttpException('Нельзя создать чат с собой', HttpStatus.BAD_REQUEST)
    const myRows = await this.members.find({ where: { userId } })
    for (const row of myRows) {
      const chat = await this.chats.findOne({ where: { id: row.chatId, type: 'private' } })
      if (!chat) continue
      const members = await this.members.find({ where: { chatId: chat.id } })
      const ids = members.map(m => m.userId)
      if (ids.length === 2 && ids.includes(other.id)) return { id: chat.id }
    }
    const chat = this.chats.create({ type: 'private', createdBy: userId })
    await this.chats.save(chat)
    await this.members.save([
      { chatId: chat.id, userId, role: 'member' },
      { chatId: chat.id, userId: other.id, role: 'member' },
    ])
    return { id: chat.id }
  }

  async groupChat(userId: string, memberIds: string[], title: string) {
    const chat = this.chats.create({ type: 'group', createdBy: userId, title: title || 'Новая группа' })
    await this.chats.save(chat)
    const ids = Array.from(new Set([userId, ...memberIds.filter(Boolean)]))
    await this.members.save(ids.map(id => ({ chatId: chat.id, userId: id, role: id === userId ? 'owner' : 'member' })))
    return { id: chat.id }
  }

  async addMember(chatId: string, userId: string, newUserId: string) {
    const chat = await this.chats.findOne({ where: { id: chatId } })
    if (!chat || chat.type === 'saved') throw new HttpException('Действие недоступно', HttpStatus.FORBIDDEN)
    await this.assertMember(chatId, userId)
    await this.members.save({ chatId, userId: newUserId, role: 'member' })
    return { message: 'Участник добавлен' }
  }

  async removeMember(chatId: string, userId: string, targetId: string) {
    const chat = await this.chats.findOne({ where: { id: chatId } })
    if (chat?.type === 'saved') throw new HttpException('Избранное нельзя удалить', HttpStatus.FORBIDDEN)
    if (userId !== targetId) await this.assertMember(chatId, userId)
    await this.members.delete({ chatId, userId: targetId })
    return { message: 'Участник удалён' }
  }

  async updateLastMessage(chatId: string, message: { id: string; text: string; senderId: string; createdAt: Date }) {
    await this.chats.update({ id: chatId }, {
      lastMessageId: message.id,
      lastMessageText: message.text.slice(0, 200),
      lastMessageAt: message.createdAt,
      lastMessageSenderId: message.senderId,
    })
  }

  chat(chatId: string) { return this.chats.findOne({ where: { id: chatId } }) }

  memberIds(chatId: string) { return this.members.find({ where: { chatId } }).then(rows => rows.map(r => r.userId)) }
}
