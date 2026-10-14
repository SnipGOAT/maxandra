import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, IsNull, Not, Repository } from 'typeorm'
import { Chat, ChatMember } from './entities'
import { mediaPreviewLabel, mediaPreviewParts } from '../common/file-media'
import { Message, type MessageType } from '../messages/entities/message.entity'
import { VIDEO_PREVIEW_FALLBACK } from '../common/video-media'
import { withWriteLock } from '../common/write-lock'
import { User } from '../users/entities/user.entity'

const MAX_GROUP_MEMBERS = 256

@Injectable()
export class ChatsService {
  constructor(
    @InjectRepository(Chat) private chats: Repository<Chat>,
    @InjectRepository(ChatMember) private members: Repository<ChatMember>,
    @InjectRepository(Message) private messages: Repository<Message>,
  ) {}

  async assertMember(chatId: string, userId: string) {
    if (!chatId || !userId) throw new HttpException('Нет доступа к чату', HttpStatus.FORBIDDEN)
    const m = await this.members.findOne({ where: { chatId, userId } })
    if (!m) throw new HttpException('Нет доступа к чату', HttpStatus.FORBIDDEN)
    return m
  }

  memberRecord(chatId: string, userId: string) { return this.members.findOne({ where: { chatId, userId } }) }

  /** Столбцы превью, добавленные вместе с папками и вложениями. */
  private static readonly PREVIEW_COLUMNS = ['c.lastMessageLabel AS lastMessageLabel', 'c.lastMessageDetail AS lastMessageDetail', 'c.lastMessageIsService AS lastMessageIsService']

  /**
   * Доступность столбцов превью, проверенная один раз на процесс. synchronize
   * добавляет их на старте; если ALTER не удался, состояние не меняется до
   * перезапуска — поэтому проверяем один раз, а не на каждый запрос.
   */
  private previewColumnsOk: boolean | null = null

  private async previewColumnsAvailable(): Promise<boolean> {
    if (this.previewColumnsOk != null) return this.previewColumnsOk
    try {
      await this.chats.query('SELECT lastMessageLabel FROM chats LIMIT 1')
      this.previewColumnsOk = true
    } catch {
      this.previewColumnsOk = false
      new Logger('ChatsService').warn('Столбцы превью чата (lastMessageLabel/Detail/IsService) отсутствуют: превью деградировано, запись превью пропускается')
    }
    return this.previewColumnsOk
  }

  async listForUser(userId: string) {
    const baseColumns = ['cm.chatId AS id', 'cm.lastReadMessageId AS lastReadMessageId', 'c.type AS type', 'c.title AS title',
      'c.avatarUrl AS avatarUrl', 'c.createdBy AS createdBy', 'c.lastMessageId AS lastMessageId',
      'c.lastMessageText AS lastMessageText', 'c.lastMessageType AS lastMessageType', 'c.lastMessageAt AS lastMessageAt', 'c.lastMessageSenderId AS lastMessageSenderId']
    // Схему переносит synchronize; если новые столбцы ещё не появились (сбои ALTER,
    // частичный откат), список чатов должен работать без них, а не падать целиком.
    const hasColumns = await this.previewColumnsAvailable()
    const rows = hasColumns
      ? await this.chatRows(userId, [...baseColumns, ...ChatsService.PREVIEW_COLUMNS])
      : (await this.chatRows(userId, baseColumns)).map(c => ({ ...c, lastMessageLabel: null, lastMessageDetail: null, lastMessageIsService: null }))
    const chats = rows.sort((a, b) => new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime())
    await this.fillPrivateTitles(chats, userId)
    const unread = await this.unreadCounts(userId)
    // raw-запрос отдаёт boolean как 0/1 — нормализуем до JSON true/false
    return chats.map(c => ({
      ...c,
      lastMessageIsService: c.lastMessageIsService == null ? null : !!c.lastMessageIsService,
      unreadCount: unread[c.id] || 0,
    }))
  }

  private chatRows(userId: string, columns: string[]) {
    return this.members.createQueryBuilder('cm')
      .leftJoin(Chat, 'c', 'c.id = cm.chatId')
      .select(columns)
      .where('cm.userId = :userId', { userId })
      .getRawMany()
  }

  /** У личных чатов нет названия — показываем имя собеседника (как в списке диалогов). */
  private async fillPrivateTitles(chats: any[], userId: string) {
    const privateIds = chats.filter(c => c.type === 'private' && !c.title).map(c => c.id)
    if (!privateIds.length) return
    const rows = await this.members.createQueryBuilder('cm')
      .innerJoin('users', 'u', 'u.id = cm.userId')
      .where('cm.chatId IN (:...ids)', { ids: privateIds })
      .select(['cm.chatId AS chatId', 'cm.userId AS userId', 'u.nickname AS nickname', 'u.login AS login', 'u.avatarUrl AS avatarUrl'])
      .getRawMany()
    const byChat = new Map<string, string>()
    for (const r of rows) {
      if (r.userId === userId) continue
      byChat.set(r.chatId, r.nickname || r.login || '')
    }
    for (const c of chats) {
      if (c.type !== 'private' || c.title) continue
      const name = byChat.get(c.id)
      if (name) c.title = name
    }
  }

  /** Число непрочитанных сообщений по каждому чату пользователя (одним запросом). */
  async unreadCounts(userId: string): Promise<Record<string, number>> {
    const rows = await this.members.createQueryBuilder('cm')
      .select('cm.chatId', 'chatId')
      .addSelect('COUNT(m.id)', 'unread')
      .innerJoin('messages', 'm', 'm.chatId = cm.chatId AND m.deletedAt IS NULL AND m.senderId != :userId', { userId })
      .where('cm.userId = :userId', { userId })
      // отметка чтения (rowid) точнее времени: createdAt в SQLite хранит секунды.
      // Для записей без отметки (старые чаты) откатываемся к статусу сообщений.
      .andWhere('((cm.lastReadSeq IS NOT NULL AND m.rowid > cm.lastReadSeq) OR (cm.lastReadSeq IS NULL AND m.status != \'read\'))')
      .groupBy('cm.chatId')
      .getRawMany()
    const map: Record<string, number> = {}
    for (const r of rows) map[r.chatId] = Number(r.unread) || 0
    return map
  }

  async unreadCount(chatId: string, userId: string) {
    await this.assertMember(chatId, userId)
    const member = await this.memberRecord(chatId, userId)
    if (member?.lastReadSeq) {
      const rows = await this.messages.query('SELECT COUNT(*) AS c FROM messages WHERE chatId = ? AND deletedAt IS NULL AND senderId != ? AND rowid > ?', [chatId, userId, member.lastReadSeq])
      return Number(rows?.[0]?.c || 0)
    }
    return this.messages.count({ where: { chatId, senderId: Not(userId), deletedAt: IsNull(), status: Not('read') } })
  }

  async setLastRead(chatId: string, userId: string, messageId?: string, seq?: number | null) {
    const patch: Partial<ChatMember> = { lastReadAt: new Date() }
    if (messageId) patch.lastReadMessageId = messageId
    if (seq !== undefined && seq !== null) patch.lastReadSeq = seq
    await this.members.update({ chatId, userId }, patch)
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
      .innerJoin('users', 'u', 'u.id = cm.userId')
      .where('cm.chatId = :chatId', { chatId })
      .select(['cm.userId AS id', 'cm.role AS role', 'u.login AS login', 'u.nickname AS nickname', 'u.avatarUrl AS avatarUrl'])
      .getRawMany()
    return { ...chat, members }
  }

  async privateChat(userId: string, otherLogin: string) {
    const other = await this.members.manager.getRepository(User).findOne({ where: { login: String(otherLogin || '') } })
    if (!other) throw new HttpException('Пользователь не найден', HttpStatus.NOT_FOUND)
    if (other.id === userId) throw new HttpException('Нельзя создать чат с собой', HttpStatus.BAD_REQUEST)
    return withWriteLock(async () => {
      // существующий приватный чат ищем без перебора всех чатов пользователя
      const myRows = await this.members.find({ where: { userId }, select: { chatId: true } })
      const chatIds = myRows.map(m => m.chatId)
      if (chatIds.length) {
        const shared = await this.members.findOne({ where: { chatId: In(chatIds), userId: other.id } })
        if (shared) {
          const chat = await this.chats.findOne({ where: { id: shared.chatId, type: 'private' } })
          if (chat) return { id: chat.id }
        }
      }
      const chat = this.chats.create({ type: 'private', createdBy: userId })
      const savedChat = await this.chats.save(chat)
      try {
        await this.members.save([
          { chatId: savedChat.id, userId, role: 'member' },
          { chatId: savedChat.id, userId: other.id, role: 'member' },
        ])
      } catch (e) {
        await this.chats.delete({ id: savedChat.id }).catch(() => undefined)
        throw e
      }
      return { id: savedChat.id }
    })
  }

  async groupChat(userId: string, memberIds: string[], title: string) {
    const requested = Array.from(new Set((memberIds || []).filter(Boolean)))
    const ids = Array.from(new Set([userId, ...requested]))
    if (ids.length > MAX_GROUP_MEMBERS) throw new HttpException(`В группе не может быть больше ${MAX_GROUP_MEMBERS} участников`, HttpStatus.BAD_REQUEST)
    const found = await this.members.manager.getRepository(User).find({ where: { id: In(ids) } })
    const known = new Set(found.map(u => u.id))
    if (!known.has(userId)) throw new HttpException('Не авторизован', HttpStatus.UNAUTHORIZED)
    if (ids.some(id => !known.has(id))) throw new HttpException('Некоторые участники не найдены', HttpStatus.BAD_REQUEST)
    return withWriteLock(async () => {
      const chat = this.chats.create({ type: 'group', createdBy: userId, title: String(title || '').slice(0, 100) || 'Новая группа' })
      const savedChat = await this.chats.save(chat)
      try {
        await this.members.save(ids.map(id => ({ chatId: savedChat.id, userId: id, role: id === userId ? 'owner' : 'member' })))
      } catch (e) {
        await this.chats.delete({ id: savedChat.id }).catch(() => undefined)
        throw e
      }
      return { id: savedChat.id }
    })
  }

  async addMember(chatId: string, userId: string, newUserId: string) {
    if (!newUserId) throw new HttpException('userId обязателен', HttpStatus.BAD_REQUEST)
    const chat = await this.chats.findOne({ where: { id: chatId } })
    if (!chat) throw new HttpException('Чат не найден', HttpStatus.NOT_FOUND)
    if (chat.type === 'saved') throw new HttpException('Действие недоступно', HttpStatus.FORBIDDEN)
    const requester = await this.assertMember(chatId, userId)
    if (chat.type === 'private') throw new HttpException('В личный чат нельзя добавлять участников', HttpStatus.FORBIDDEN)
    if (requester.role === 'member') throw new HttpException('Недостаточно прав', HttpStatus.FORBIDDEN)
    const user = await this.members.manager.getRepository(User).findOne({ where: { id: newUserId } })
    if (!user) throw new HttpException('Пользователь не найден', HttpStatus.NOT_FOUND)
    const existing = await this.members.findOne({ where: { chatId, userId: newUserId } })
    if (existing) return { message: 'Участник уже в чате' }
    try {
      await this.members.save({ chatId, userId: newUserId, role: 'member' })
    } catch {
      throw new HttpException('Участник уже в чате', HttpStatus.CONFLICT)
    }
    return { message: 'Участник добавлен' }
  }

  async removeMember(chatId: string, userId: string, targetId: string) {
    if (!targetId) throw new HttpException('userId обязателен', HttpStatus.BAD_REQUEST)
    const chat = await this.chats.findOne({ where: { id: chatId } })
    if (!chat) throw new HttpException('Чат не найден', HttpStatus.NOT_FOUND)
    if (chat.type === 'saved') throw new HttpException('Избранное нельзя удалить', HttpStatus.FORBIDDEN)
    const requester = await this.assertMember(chatId, userId)
    if (targetId !== userId) {
      // из личного чата нельзя удалять собеседника, в группе — только админ/владелец
      if (chat.type === 'private') throw new HttpException('Нельзя удалить участника личного чата', HttpStatus.FORBIDDEN)
      if (requester.role === 'member') throw new HttpException('Недостаточно прав', HttpStatus.FORBIDDEN)
    }
    await this.members.delete({ chatId, userId: targetId })
    return { message: 'Участник удалён' }
  }

  async updateLastMessage(chatId: string, message: { id: string; text: string; senderId: string; createdAt: Date; type?: MessageType; media?: any }) {
    const type = message.type || 'text'
    const caption = String(message.text ?? '').trim()
    // Код и деталь подписи отдаём отдельно: клиент переводит ключ, а не парсит русский текст.
    // Метку выставляем для любого медиа, а является ли текст в lastMessageText служебным,
    // говорим явным флагом — иначе подпись автора неотличима от подписи вложения.
    const parts = type === 'text' ? null : mediaPreviewParts(type, message.media)
    const label = type === 'text' ? null : mediaPreviewLabel(type, message.media)
    const hasMediaText = type !== 'text' && type !== 'video' && label !== null
    // у медиа-сообщений в превью показываем подпись (если есть) или обозначение вложения
    const text = caption
      ? String(message.text ?? '').slice(0, 200)
      : hasMediaText ? String(label).slice(0, 200) : (type === 'video' ? VIDEO_PREVIEW_FALLBACK : '')
    const isService = type === 'text' ? null : caption ? false : true
    const preview = await this.previewColumnsAvailable()
      ? { lastMessageLabel: parts?.label ?? null, lastMessageDetail: parts?.detail ?? null, lastMessageIsService: isService }
      : {}
    await this.chats.update({ id: chatId }, {
      lastMessageId: message.id,
      lastMessageText: text,
      lastMessageType: type,
      ...preview,
      lastMessageAt: message.createdAt,
      lastMessageSenderId: message.senderId,
    })
  }

  /** Сбрасывает превью чата, когда в нём не осталось сообщений. */
  async clearLastMessage(chatId: string) {
    const preview = await this.previewColumnsAvailable()
      ? { lastMessageLabel: null, lastMessageDetail: null, lastMessageIsService: null }
      : {}
    await this.chats.update({ id: chatId }, {
      lastMessageId: null,
      lastMessageText: null,
      lastMessageAt: null,
      lastMessageSenderId: null,
      lastMessageType: 'text',
      ...preview,
    })
  }

  chat(chatId: string) { return this.chats.findOne({ where: { id: chatId } }) }

  memberIds(chatId: string) { return this.members.find({ where: { chatId } }).then(rows => rows.map(r => r.userId)) }
}
