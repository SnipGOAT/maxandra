import { HttpException, HttpStatus, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Not, Repository } from 'typeorm'
import { bus } from '../common/bus'
import { ChatsService } from '../chats/chats.service'
import { Message } from './entities/message.entity'

@Injectable()
export class MessagesService {
  constructor(
    @InjectRepository(Message) private messages: Repository<Message>,
    private chats: ChatsService,
  ) {}

  history(chatId: string, limit = 50, before?: string) {
    const take = Math.min(Number(limit) || 50, 200)
    const qb = this.messages.createQueryBuilder('m')
      .where('m.chatId = :chatId', { chatId })
      .andWhere('m.deletedAt IS NULL')
    if (before) qb.andWhere('m.createdAt < :before', { before: new Date(Number(before)) })
    return qb.orderBy('m.createdAt', 'DESC').take(take).getMany()
  }

  async send(chatId: string, userId: string, text: string, attachments?: string[]) {
    await this.chats.assertMember(chatId, userId)
    const msg = this.messages.create({ chatId, senderId: userId, text, attachments: attachments || [], status: 'sent' })
    await this.messages.save(msg)
    await this.chats.updateLastMessage(chatId, msg)
    bus.emit('message:new', { chatId, message: msg })
    return msg
  }

  async edit(chatId: string, userId: string, messageId: string, text: string) {
    const msg = await this.messages.findOne({ where: { id: messageId } })
    if (!msg || msg.chatId !== chatId) throw new HttpException('Сообщение не найдено', HttpStatus.NOT_FOUND)
    if (msg.senderId !== userId) throw new HttpException('Можно редактировать только свои сообщения', HttpStatus.FORBIDDEN)
    if (Date.now() - new Date(msg.createdAt).getTime() > 48 * 36e5) throw new HttpException('Прошло более 48 часов', HttpStatus.FORBIDDEN)
    msg.text = text
    msg.updatedAt = new Date()
    await this.messages.save(msg)
    if (msg.id === (await this.chats.chat(chatId))?.lastMessageId) await this.chats.updateLastMessage(chatId, msg)
    bus.emit('message:updated', { chatId, message: msg })
    return msg
  }

  async remove(chatId: string, userId: string, messageId: string, mode: 'me' | 'all') {
    const msg = await this.messages.findOne({ where: { id: messageId } })
    if (!msg || msg.chatId !== chatId) throw new HttpException('Сообщение не найдено', HttpStatus.NOT_FOUND)
    if (mode === 'all') {
      if (msg.senderId !== userId) throw new HttpException('Можно удалять только свои сообщения', HttpStatus.FORBIDDEN)
      if (Date.now() - new Date(msg.createdAt).getTime() > 48 * 36e5) throw new HttpException('Прошло более 48 часов', HttpStatus.FORBIDDEN)
      await this.messages.update({ id: messageId }, { deletedAt: new Date() })
      bus.emit('message:deleted', { chatId, messageId, deletedBy: userId, mode })
      const last = await this.messages.findOne({ where: { chatId }, order: { createdAt: 'DESC' } })
      if (last) await this.chats.updateLastMessage(chatId, last)
      return { message: 'Удалено для всех' }
    }
    bus.emit('message:deleted', { chatId, messageId, deletedBy: userId, mode })
    return { message: 'Удалено для вас' }
  }

  async markRead(chatId: string, userId: string) {
    await this.chats.assertMember(chatId, userId)
    await this.messages.update({ chatId, senderId: Not(userId), status: Not('read') }, { status: 'read' })
    bus.emit('message:read', { chatId, userId })
    return { message: 'ok' }
  }

  async setStatusByMessageId(messageId: string, userId: string, status: 'delivered' | 'read') {
    const m = await this.messages.findOne({ where: { id: messageId } })
    if (!m) throw new HttpException('Сообщение не найдено', HttpStatus.NOT_FOUND)
    await this.messages.update({ id: messageId }, { status })
    bus.emit('message:updated', { chatId: m.chatId, message: { ...m, status } })
    return { message: 'ok' }
  }

  async editByMessageId(messageId: string, userId: string, text: string) {
    const m = await this.messages.findOne({ where: { id: messageId } })
    if (!m) throw new HttpException('Сообщение не найдено', HttpStatus.NOT_FOUND)
    return this.edit(m.chatId, userId, messageId, text)
  }

  async removeByMessageId(messageId: string, userId: string, mode: 'me' | 'all') {
    const m = await this.messages.findOne({ where: { id: messageId } })
    if (!m) throw new HttpException('Сообщение не найдено', HttpStatus.NOT_FOUND)
    return this.remove(m.chatId, userId, messageId, mode)
  }

  unreadCount(chatId: string, userId: string) {
    return this.messages.count({ where: { chatId, senderId: Not(userId), status: Not('read') } as any })
  }
}
