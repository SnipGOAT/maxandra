import { BadRequestException, HttpException, HttpStatus, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, IsNull, Not, Repository } from 'typeorm'
import { bus } from '../common/bus'
import { normalizeVideoMedia, type VideoMedia } from '../common/video-media'
import { ChatsService } from '../chats/chats.service'
import { withWriteLock } from '../common/write-lock'
import { Message } from './entities/message.entity'

const MAX_ATTACHMENTS = 10
const LOCAL_MEDIA_URL = /^\/api\/media\/[\w.-]{1,120}$/

@Injectable()
export class MessagesService {
  constructor(
    @InjectRepository(Message) private messages: Repository<Message>,
    private chats: ChatsService,
  ) {}

  /** История доступна только участникам чата — иначе идентификаторы чатов подбирались бы перебором. */
  async history(chatId: string, userId: string, limit = 50, before?: string, beforeSeq?: string) {
    await this.chats.assertMember(chatId, userId)
    const take = Math.min(Math.max(Number(limit) || 50, 1), 200)
    // SQLite хранит datetime строкой "YYYY-MM-DD HH:mm:ss" (UTC, без миллисекунд), поэтому порядок
    // внутри секунды задаёт монотонный rowid, иначе сообщения перемешивались, а курсор «съезжал».
    const qb = this.messages.createQueryBuilder('m')
      .where('m.chatId = :chatId', { chatId })
      .andWhere('m.deletedAt IS NULL')
    if (before !== undefined && before !== null && before !== '') {
      const ts = Number(before)
      if (!Number.isFinite(ts) || ts <= 0) throw new BadRequestException('Некорректный параметр before')
      // createdAt в SQLite — строка "YYYY-MM-DD HH:MM:SS" (UTC, без миллисекунд), поэтому курсор
      // сравниваем в том же формате: Date сериализовался бы как "...:SS.000" и не совпал бы ни с чем
      const cursor = this.dbDate(ts)
      if (beforeSeq !== undefined && beforeSeq !== null && beforeSeq !== '') {
        const seq = Number(beforeSeq)
        if (!Number.isInteger(seq) || seq < 0) throw new BadRequestException('Некорректный параметр beforeSeq')
        qb.andWhere('(m.createdAt < :before OR (m.createdAt = :before AND m.rowid < :seq))', { before: cursor, seq })
      } else {
        qb.andWhere('m.createdAt < :before', { before: cursor })
      }
    }
    return qb
      .addSelect('m.rowid', 'seq')
      .orderBy('m.createdAt', 'DESC')
      .addOrderBy('m.rowid', 'DESC')
      .take(take)
      .getRawMany()
      .then(rows => rows.map(r => this.mapMessage(r)))
  }

  /** Дата в формате хранения SQLite (UTC, "YYYY-MM-DD HH:MM:SS") — иначе строковое сравнение не совпадает. */
  private dbDate(ms: number): string {
    return new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
  }

  private mapMessage(r: any) {
    const json = (v: any) => {
      if (v === null || v === undefined) return null
      if (typeof v !== 'string') return v
      try { return JSON.parse(v) } catch { return null }
    }
    // SQLite хранит datetime строкой "YYYY-MM-DD HH:mm:ss" (UTC) — приводим к ISO, как и остальной API
    const iso = (v: any) => {
      if (v === null || v === undefined) return null
      if (v instanceof Date) return v.toISOString()
      const s = String(v)
      return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s) ? new Date(s.replace(' ', 'T') + 'Z').toISOString() : s
    }
    return {
      id: r.m_id ?? r.id,
      chatId: r.m_chatId ?? r.chatId,
      senderId: r.m_senderId ?? r.senderId,
      text: r.m_text ?? r.text,
      type: r.m_type ?? r.type,
      status: r.m_status ?? r.status,
      attachments: json(r.m_attachments ?? r.attachments) || [],
      media: json(r.m_media ?? r.media),
      createdAt: iso(r.m_createdAt ?? r.createdAt),
      updatedAt: iso(r.m_updatedAt ?? r.updatedAt),
      deletedAt: iso(r.m_deletedAt ?? r.deletedAt),
      // монотонный курсор для постраничной загрузки
      seq: Number(r.seq ?? 0) || undefined,
    }
  }

  /** Порядковый номер сообщения в таблице — используется как точный курсор пагинации. */
  async seqOf(messageId: string): Promise<number | null> {
    const row = await this.messages.query('SELECT rowid AS seq FROM messages WHERE id = ? LIMIT 1', [messageId])
    return row?.[0]?.seq ?? null
  }

  private normalizeAttachments(attachments?: string[]): string[] {
    if (attachments === undefined || attachments === null) return []
    if (!Array.isArray(attachments)) throw new BadRequestException('Некорректные вложения')
    const urls = attachments.filter(Boolean)
    if (urls.length > MAX_ATTACHMENTS) throw new BadRequestException(`Не больше ${MAX_ATTACHMENTS} вложений`)
    for (const url of urls) {
      if (typeof url !== 'string' || !LOCAL_MEDIA_URL.test(url)) throw new BadRequestException('Некорректная ссылка на вложение')
    }
    return urls
  }

  async send(chatId: string, userId: string, text: string, attachments?: string[], type?: 'text' | 'video', media?: any) {
    await this.chats.assertMember(chatId, userId)
    const msgType = type === 'video' ? 'video' : 'text'
    let videoMedia: VideoMedia | null = null
    const files = this.normalizeAttachments(attachments)
    if (msgType === 'video') {
      videoMedia = normalizeVideoMedia(media)
      text = ''
    } else {
      media = null
      if (typeof text !== 'string' || !text.trim()) throw new HttpException('Пустое сообщение', HttpStatus.BAD_REQUEST)
    }
    return withWriteLock(async () => {
      const msg = this.messages.create({ chatId, senderId: userId, text, attachments: files, type: msgType, media: videoMedia, status: 'sent' })
      await this.messages.save(msg)
      await this.chats.updateLastMessage(chatId, msg)
      bus.emit('message:new', { chatId, message: msg })
      return msg
    })
  }

  async edit(chatId: string, userId: string, messageId: string, text: string) {
    const msg = await this.messages.findOne({ where: { id: messageId } })
    if (!msg || msg.chatId !== chatId) throw new HttpException('Сообщение не найдено', HttpStatus.NOT_FOUND)
    await this.chats.assertMember(chatId, userId)
    if (msg.senderId !== userId) throw new HttpException('Можно редактировать только свои сообщения', HttpStatus.FORBIDDEN)
    if (msg.type === 'video') throw new HttpException('Видеосообщение нельзя редактировать', HttpStatus.FORBIDDEN)
    if (typeof text !== 'string' || !text.trim()) throw new HttpException('Пустое сообщение', HttpStatus.BAD_REQUEST)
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
    await this.chats.assertMember(chatId, userId)
    if (mode === 'all') {
      if (msg.senderId !== userId) throw new HttpException('Можно удалять только свои сообщения', HttpStatus.FORBIDDEN)
      if (Date.now() - new Date(msg.createdAt).getTime() > 48 * 36e5) throw new HttpException('Прошло более 48 часов', HttpStatus.FORBIDDEN)
      await this.messages.update({ id: messageId }, { deletedAt: new Date() })
      bus.emit('message:deleted', { chatId, messageId, deletedBy: userId, mode })
      // превью чата пересчитывается по последнему НЕ удалённому сообщению
      return withWriteLock(async () => {
        const visible = await this.newestVisible(chatId)
        if (visible) await this.chats.updateLastMessage(chatId, visible)
        else await this.chats.clearLastMessage(chatId)
        return { message: 'Удалено для всех' }
      })
    }
    bus.emit('message:deleted', { chatId, messageId, deletedBy: userId, mode })
    return { message: 'Удалено для вас' }
  }

  /** Действительно последнее сообщение чата: createdAt в SQLite хранит секунды, поэтому порядок задаёт rowid. */
  private newestVisible(chatId: string) {
    return this.messages.createQueryBuilder('m')
      .where('m.chatId = :chatId AND m.deletedAt IS NULL', { chatId })
      .orderBy('m.createdAt', 'DESC')
      .addOrderBy('m.rowid', 'DESC')
      .getOne()
  }

  /** Самое новое сообщение чата (включая удалённые) — отметка «прочитано». */
  private newestAny(chatId: string) {
    return this.messages.createQueryBuilder('m')
      .where('m.chatId = :chatId', { chatId })
      .orderBy('m.createdAt', 'DESC')
      .addOrderBy('m.rowid', 'DESC')
      .getOne()
  }

  /** Отмечает чат прочитанным: статусы сообщений + отметка чтения (сбрасывает «непрочитано» на всех устройствах). */
  async markRead(chatId: string, userId: string, lastMessageId?: string) {
    await this.chats.assertMember(chatId, userId)
    let markerId = lastMessageId || ''
    if (markerId) {
      const found = await this.messages.findOne({ where: { id: markerId, chatId } })
      if (!found) throw new HttpException('Сообщение не найдено', HttpStatus.NOT_FOUND)
    } else {
      markerId = (await this.newestAny(chatId))?.id || ''
    }
    const affected = await this.messages.find({ where: { chatId, senderId: Not(userId), status: Not('read'), deletedAt: IsNull() } })
    await this.messages.update({ chatId, senderId: Not(userId), status: Not('read'), deletedAt: IsNull() }, { status: 'read' })
    if (markerId) {
      const seq = await this.seqOf(markerId)
      await this.chats.setLastRead(chatId, userId, markerId, seq)
    }
    // остальные участники сразу видят, что сообщения прочитаны
    bus.emit('message:read', { chatId, userId, lastMessageId: markerId, messageIds: affected.map(m => m.id) })
    return { message: 'ok', lastReadMessageId: markerId }
  }

  async setStatusByMessageId(messageId: string, userId: string, status: 'delivered' | 'read') {
    const m = await this.messages.findOne({ where: { id: messageId } })
    if (!m) throw new HttpException('Сообщение не найдено', HttpStatus.NOT_FOUND)
    await this.chats.assertMember(m.chatId, userId)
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

  findByIds(ids: string[]) {
    if (!Array.isArray(ids) || !ids.length) return Promise.resolve([])
    return this.messages.find({ where: { id: In(ids) } })
  }

  unreadCount(chatId: string, userId: string) { return this.chats.unreadCount(chatId, userId) }
}
