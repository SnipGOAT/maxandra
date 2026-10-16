import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, IsNull, LessThan, Not, Repository } from 'typeorm'
import { bus } from '../common/bus'
import { MAX_FILES_PER_MESSAGE, normalizeFileMedia, normalizeVoiceMedia, type FileMedia, type VoiceMedia } from '../common/file-media'
import { normalizeVideoMedia, type VideoMedia } from '../common/video-media'
import { ChatsService } from '../chats/chats.service'
import { UsersService } from '../users/users.service'
import { withWriteLock } from '../common/write-lock'
import { Message, type MessageMedia, type MessageType } from './entities/message.entity'
import { MessageDeleted } from './entities/message-deleted.entity'
import { MessageReaction } from './entities/message-reaction.entity'

const MAX_TEXT = 4000
const MESSAGE_TYPES: MessageType[] = ['text', 'video', 'voice', 'file', 'image', 'emoji']
const LOCAL_MEDIA_URL = /^\/api\/media\/[\w.-]{1,120}$/

@Injectable()
export class MessagesService {
  constructor(
    @InjectRepository(Message) private messages: Repository<Message>,
    @InjectRepository(MessageDeleted) private messageDeleted: Repository<MessageDeleted>,
    @InjectRepository(MessageReaction) private reactions: Repository<MessageReaction>,
    private chats: ChatsService,
    private users: UsersService,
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
      .andWhere(qb => {
        const subQuery = qb.subQuery()
          .select('md.messageId')
          .from(MessageDeleted, 'md')
          .where('md.userId = :userId', { userId })
          .getQuery()
        return 'm.id NOT IN ' + subQuery
      })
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
      replyToMessageId: (r.m_replyToMessageId ?? r.replyToMessageId) || undefined,
      forwardToMessageId: (r.m_forwardToMessageId ?? r.forwardToMessageId) || undefined,
      scheduledAt: iso(r.m_scheduledAt ?? r.scheduledAt) || undefined,
      expiresAt: iso(r.m_expiresAt ?? r.expiresAt) || undefined,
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
    if (urls.length > MAX_FILES_PER_MESSAGE) throw new BadRequestException(`Не больше ${MAX_FILES_PER_MESSAGE} вложений`)
    for (const url of urls) {
      if (typeof url !== 'string' || !LOCAL_MEDIA_URL.test(url)) throw new BadRequestException('Некорректная ссылка на вложение')
    }
    return urls
  }

  async send(chatId: string, userId: string, text: string, attachments?: string[], type?: string, media?: any, replyToMessageId?: string, scheduledAt?: string, forwardToMessageId?: string, expiresAt?: string) {
    await this.chats.assertMember(chatId, userId)
    // Блокировка: если кто-то из собеседников заблокировал другого — отправка запрещена
    const memberIds = await this.chats.memberIds(chatId)
    for (const otherId of memberIds) {
      if (otherId !== userId) await this.users.assertCanMessage(userId, otherId)
    }
    const msgType = MESSAGE_TYPES.includes(type as MessageType) ? (type as MessageType) : 'text'
    const caption = typeof text === 'string' ? text.slice(0, MAX_TEXT) : ''
    let videoMedia: VideoMedia | null = null
    let voiceMedia: VoiceMedia | null = null
    let fileMedia: FileMedia[] = []
    let messageMedia: MessageMedia | null = null
    const files = this.normalizeAttachments(attachments)
    if (msgType === 'video') {
      videoMedia = normalizeVideoMedia(media)
      messageMedia = videoMedia
    } else if (msgType === 'voice') {
      voiceMedia = normalizeVoiceMedia(media, files)
      if (!voiceMedia) throw new BadRequestException('Некорректное голосовое сообщение')
      messageMedia = { kind: 'voice', voice: voiceMedia }
    } else if (msgType === 'file' || msgType === 'image') {
      fileMedia = normalizeFileMedia(media, files)
      if (!fileMedia.length) throw new BadRequestException('Нет загруженных файлов')
      messageMedia = { kind: msgType, files: fileMedia }
    } else if (!caption.trim()) {
      throw new HttpException('Пустое сообщение', HttpStatus.BAD_REQUEST)
    }
    let scheduled: Date | null = null
    if (scheduledAt) {
      const d = new Date(scheduledAt)
      if (Number.isNaN(d.getTime())) throw new BadRequestException('Некорректное время отправки')
      scheduled = d
    }
    let expires: Date | null = null
    if (expiresAt) {
      const d = new Date(expiresAt)
      if (Number.isNaN(d.getTime()) || d.getTime() <= Date.now()) throw new BadRequestException('Некорректное время самоликвидации')
      expires = d
    }
    // валидация целевого сообщения реплая: должно быть в том же чате
    let replied: { id: string; text: string; senderId: string; type: MessageType } | null = null
    if (replyToMessageId) {
      const target = await this.messages.findOne({ where: { id: replyToMessageId, chatId } })
      if (!target) throw new BadRequestException('Сообщение для реплая не найдено в этом чате')
      replied = { id: target.id, text: target.text, senderId: target.senderId, type: target.type }
    }
    // валидация пересылаемого сообщения: должно быть в том же чате
    let forwardSnapshot: { id: string; text: string; senderId: string; type: MessageType } | null = null
    if (forwardToMessageId) {
      const target = await this.messages.findOne({ where: { id: forwardToMessageId, chatId, deletedAt: IsNull() } })
      if (!target) throw new BadRequestException('Сообщение для пересылки не найдено в этом чате')
      forwardSnapshot = { id: target.id, text: target.text, senderId: target.senderId, type: target.type }
    }
    const status: 'sent' | 'scheduled' = scheduled && scheduled.getTime() > Date.now() ? 'scheduled' : 'sent'
    return withWriteLock(async () => {
      const msg = this.messages.create({ chatId, senderId: userId, text: caption, attachments: files, type: msgType, media: messageMedia, status, replyToMessageId, forwardToMessageId, scheduledAt: scheduled || undefined, expiresAt: expires || undefined })
      await this.messages.save(msg)
      await this.chats.updateLastMessage(chatId, msg)
      if (status === 'sent') {
        bus.emit('message:new', { chatId, message: { ...msg, replied, forwarded: forwardSnapshot } })
      }
      return msg
    })
  }

  async edit(chatId: string, userId: string, messageId: string, text: string) {
    const msg = await this.messages.findOne({ where: { id: messageId } })
    if (!msg || msg.chatId !== chatId) throw new HttpException('Сообщение не найдено', HttpStatus.NOT_FOUND)
    await this.chats.assertMember(chatId, userId)
    if (msg.senderId !== userId) throw new HttpException('Можно редактировать только свои сообщения', HttpStatus.FORBIDDEN)
    if (msg.type === 'video' || msg.type === 'voice') throw new HttpException('Видео- и голосовое сообщение нельзя редактировать', HttpStatus.FORBIDDEN)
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
    // "delete for me" — сохраняем в отдельной таблице
    await this.messageDeleted.insert({ messageId, userId, deletedAt: new Date() }).catch(() => {})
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
    // Исключаем сообщения, удалённые для текущего пользователя
    const deletedSubQuery = this.messageDeleted.createQueryBuilder('md')
      .select('md.messageId')
      .where('md.userId = :userId', { userId })
      .getQuery()
    const deletedIds = await this.messageDeleted.find({ where: { userId }, select: ['messageId'] })
    const deletedIdList = deletedIds.map(d => d.messageId)
    const affected = await this.messages
      .createQueryBuilder('m')
      .where('m.chatId = :chatId', { chatId })
      .andWhere('m.senderId != :userId', { userId })
      .andWhere('m.status != :status', { status: 'read' })
      .andWhere('m.deletedAt IS NULL')
      .andWhere(deletedIdList.length > 0 ? 'm.id NOT IN (:...deletedIds)' : '1=1', { deletedIds: deletedIdList })
      .getMany()
    await this.messages
      .createQueryBuilder()
      .update(Message)
      .set({ status: 'read' })
      .where('chatId = :chatId', { chatId })
      .andWhere('senderId != :userId', { userId })
      .andWhere('status != :status', { status: 'read' })
      .andWhere('deletedAt IS NULL')
      .andWhere(deletedIdList.length > 0 ? 'id NOT IN (:...deletedIds)' : '1=1', { deletedIds: deletedIdList })
      .execute()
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

  async search(chatId: string, userId: string, q: string, limit = 50) {
    await this.chats.assertMember(chatId, userId)
    const take = Math.min(Math.max(Number(limit) || 50, 1), 200)
    const query = String(q || '').trim()
    if (!query) return []
    // FTS5 полнотекстовый поиск; если таблица ещё не создана — откат на LIKE.
    try {
      const rows = await this.messages.query(
        `SELECT m.*, f.rowid AS fts_rowid FROM messages_fts f JOIN messages m ON m.rowid = f.rowid WHERE f.rowid IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?) AND m.chatId = ? AND m.deletedAt IS NULL ORDER BY m.createdAt DESC, m.rowid DESC LIMIT ?`,
        [query + '*', chatId, take],
      )
      return rows.map((r: any) => this.mapMessage(r))
    } catch {
      const qb = this.messages.createQueryBuilder('m')
        .where('m.chatId = :chatId', { chatId })
        .andWhere('m.deletedAt IS NULL')
        .andWhere('m.text LIKE :q', { q: `%${query}%` })
        .addSelect('m.rowid', 'seq')
        .orderBy('m.createdAt', 'DESC')
        .addOrderBy('m.rowid', 'DESC')
        .take(take)
      return qb.getRawMany().then(rows => rows.map((r: any) => this.mapMessage(r)))
    }
  }
  findByIds(ids: string[]) {
    if (!Array.isArray(ids) || !ids.length) return Promise.resolve([])
    return this.messages.find({ where: { id: In(ids) } })
  }

  /** Доставляет запланированные сообщения, время отправки которых наступило. */
  async processScheduled() {
    const now = new Date()
    const due = await this.messages.find({ where: { status: 'scheduled' } })
    const toSend = due.filter(m => m.scheduledAt && new Date(m.scheduledAt).getTime() <= now.getTime())
    for (const msg of toSend) {
      msg.status = 'sent'
      msg.scheduledAt = undefined
      await this.messages.save(msg)
      await this.chats.updateLastMessage(msg.chatId, msg)
      bus.emit('message:new', { chatId: msg.chatId, message: msg })
    }
    return toSend.length
  }

  /** Удаляет сообщения, срок автоудаления которых истёк (createdAt + autoDeleteAfter <= now). */
  async processAutoDelete() {
    const chats = await this.chats.getAutoDeleteChats()
    const now = new Date()
    let removed = 0
    for (const chat of chats) {
      const cutoff = new Date(now.getTime() - chat.autoDeleteAfter! * 1000)
      const res = await this.messages.update(
        { chatId: chat.id, createdAt: LessThan(cutoff), deletedAt: IsNull() },
        { deletedAt: new Date() },
      )
      removed += res.affected || 0
    }
    return removed
  }

  /** Удаляет сообщения секретного чата после прочтения (секретные сообщения не хранятся постоянно). */
  async deleteSecretChatMessages(chatId: string): Promise<number> {
    const chat = await this.chats.chat(chatId)
    if (!chat || chat.type !== 'secret') return 0
    const res = await this.messages.delete({ chatId })
    return res.affected || 0
  }

  /** Создаёт FTS5-таблицу и триггеры синхронизации (внешний контент, только неудалённые). */
  async ensureFts5(): Promise<void> {
    await this.messages.query(`CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(text, content='', content_rowid='rowid')`)
    await this.messages.query(`CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages WHEN NEW.deletedAt IS NULL BEGIN INSERT INTO messages_fts(rowid, text) VALUES (NEW.rowid, NEW.text); END`)
    await this.messages.query(`CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN DELETE FROM messages_fts WHERE rowid = OLD.rowid; END`)
    await this.messages.query(`CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE ON messages BEGIN DELETE FROM messages_fts WHERE rowid = NEW.rowid; INSERT INTO messages_fts(rowid, text) SELECT NEW.rowid, NEW.text WHERE NEW.deletedAt IS NULL; END`)
    // заполняем уже существующие неудалённые сообщения
    await this.messages.query(`INSERT OR IGNORE INTO messages_fts(rowid, text) SELECT m.rowid, m.text FROM messages m WHERE m.deletedAt IS NULL`)
  }

  /** Удаляет сообщения, у которых наступил срок самоликвидации (expiresAt <= now). */
  async processExpiredSecrets(): Promise<number> {
    const now = new Date()
    const res = await this.messages.update(
      { expiresAt: LessThan(now), deletedAt: IsNull() },
      { deletedAt: now },
    )
    const affected = res.affected || 0
    if (affected) {
      const expired = await this.messages.find({ where: { expiresAt: LessThan(now), deletedAt: Not(IsNull()) } })
      for (const m of expired) {
        bus.emit('message:deleted', { chatId: m.chatId, messageId: m.id, deletedBy: m.senderId, mode: 'all' })
      }
    }
    return affected
  }

  /** Установить/сменить таймер самоликвидации существующего сообщения (только автор). */
  async setExpireAt(messageId: string, userId: string, expiresAt: string) {
    const msg = await this.messages.findOne({ where: { id: messageId, deletedAt: IsNull() } })
    if (!msg) throw new NotFoundException('Сообщение не найдено')
    if (msg.senderId !== userId) throw new ForbiddenException('Можно ставить таймер только на свои сообщения')
    const d = new Date(expiresAt)
    if (Number.isNaN(d.getTime()) || d.getTime() <= Date.now()) throw new BadRequestException('Некорректное время самоликвидации')
    await this.messages.update({ id: messageId }, { expiresAt: d })
    bus.emit('message:updated', { chatId: msg.chatId, message: { ...msg, expiresAt: d.toISOString() } })
    return { messageId, expiresAt: d.toISOString() }
  }

  /** Добавить/обновить реакцию на сообщение. */
  async addReaction(messageId: string, userId: string, emoji: string) {
    const msg = await this.messages.findOne({ where: { id: messageId, deletedAt: IsNull() } })
    if (!msg) throw new NotFoundException('Сообщение не найдено')
    await this.chats.assertMember(msg.chatId, userId)
    const existing = await this.reactions.findOne({ where: { messageId, userId } })
    if (existing) {
      existing.emoji = emoji
      await this.reactions.save(existing)
    } else {
      await this.reactions.save(this.reactions.create({ messageId, userId, emoji }))
    }
    bus.emit('message:reaction', { chatId: msg.chatId, messageId, userId, emoji })
    return { messageId, emoji }
  }

  /** Удалить свою реакцию. */
  async removeReaction(messageId: string, userId: string) {
    const msg = await this.messages.findOne({ where: { id: messageId } })
    if (!msg) throw new NotFoundException('Сообщение не найдено')
    await this.chats.assertMember(msg.chatId, userId)
    await this.reactions.delete({ messageId, userId })
    bus.emit('message:reaction', { chatId: msg.chatId, messageId, userId, emoji: null })
    return { messageId, removed: true }
  }

  /** Список своих запланированных сообщений (статус scheduled). */
  async listScheduled(userId: string) {
    return this.messages.find({ where: { senderId: userId, status: 'scheduled' }, order: { scheduledAt: 'ASC' } })
  }

  /** Отмена запланированного сообщения (только автор, пока не отправлено). */
  async cancelScheduled(messageId: string, userId: string) {
    const msg = await this.messages.findOne({ where: { id: messageId } })
    if (!msg) throw new NotFoundException('Сообщение не найдено')
    if (msg.senderId !== userId) throw new ForbiddenException('Нельзя отменить чужое отложенное сообщение')
    if (msg.status !== 'scheduled') throw new BadRequestException('Сообщение уже отправлено')
    await this.messages.delete({ id: messageId })
    return { messageId, removed: true }
  }

  unreadCount(chatId: string, userId: string) { return this.chats.unreadCount(chatId, userId) }
}
