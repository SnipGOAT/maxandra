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
  constructor(@InjectRepository(Message) private messages: Repository<Message>, @InjectRepository(MessageDeleted) private messageDeleted: Repository<MessageDeleted>, @InjectRepository(MessageReaction) private reactions: Repository<MessageReaction>, private chats: ChatsService, private users: UsersService) {}

  async history(chatId: string, userId: string, limit = 50, before?: string, beforeSeq?: string) {
    await this.chats.assertMember(chatId, userId)
    const take = Math.min(Math.max(Number(limit) || 50, 1), 200)
    const qb = this.messages.createQueryBuilder('m').where('m.chatId = :chatId', { chatId }).andWhere('m.deletedAt IS NULL').andWhere(q => 'm.id NOT IN ' + q.subQuery().select('md.messageId').from(MessageDeleted, 'md').where('md.userId = :userId', { userId }).getQuery())
    if (before) { const ts = Number(before); if (!Number.isFinite(ts) || ts <= 0) throw new BadRequestException('Некорректный параметр before'); const cursor = new Date(ts).toISOString().slice(0, 19).replace('T', ' '); const seq = beforeSeq ? Number(beforeSeq) : null; qb.andWhere(seq !== null ? '(m.createdAt < :before OR (m.createdAt = :before AND m.rowid < :seq))' : 'm.createdAt < :before', { before: cursor, ...(seq !== null ? { seq } : {}) }) }
    return qb.addSelect('m.rowid', 'seq').orderBy('m.createdAt', 'DESC').addOrderBy('m.rowid', 'DESC').take(take).getRawMany().then(rows => rows.map(r => this.mapMessage(r)))
  }
  private mapMessage(r: any) { const json = (v: any) => { if (v == null) return null; if (typeof v !== 'string') return v; try { return JSON.parse(v) } catch { return null } }; const iso = (v: any) => { if (v == null) return null; if (v instanceof Date) return v.toISOString(); const s = String(v); return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s) ? new Date(s.replace(' ', 'T') + 'Z').toISOString() : s }; return { id: r.m_id ?? r.id, chatId: r.m_chatId ?? r.chatId, senderId: r.m_senderId ?? r.senderId, text: r.m_text ?? r.text, ciphertext: r.m_ciphertext ?? r.ciphertext, iv: r.m_iv ?? r.iv, type: r.m_type ?? r.type, status: r.m_status ?? r.status, attachments: json(r.m_attachments ?? r.attachments) || [], media: json(r.m_media ?? r.media), replyToMessageId: r.m_replyToMessageId ?? r.replyToMessageId, forwardToMessageId: r.m_forwardToMessageId ?? r.forwardToMessageId, scheduledAt: iso(r.m_scheduledAt ?? r.scheduledAt), expiresAt: iso(r.m_expiresAt ?? r.expiresAt), createdAt: iso(r.m_createdAt ?? r.createdAt), updatedAt: iso(r.m_updatedAt ?? r.updatedAt), editedAt: iso(r.m_editedAt ?? r.editedAt), deletedAt: iso(r.m_deletedAt ?? r.deletedAt), seq: Number(r.seq ?? 0) || undefined } }
  async seqOf(id: string) { const r = await this.messages.query('SELECT rowid AS seq FROM messages WHERE id = ? LIMIT 1', [id]); return r?.[0]?.seq ?? null }
  private normalizeAttachments(a?: string[]) { if (a == null) return []; if (!Array.isArray(a)) throw new BadRequestException('Некорректные вложения'); if (a.length > 10 || a.some(u => typeof u !== 'string' || !LOCAL_MEDIA_URL.test(u))) throw new BadRequestException('Некорректные вложения'); return a.filter(Boolean) }

   async send(chatId: string, userId: string, text?: string, ciphertext?: string, iv?: string, attachments?: string[], type?: string, media?: any, replyToMessageId?: string, scheduledAt?: string, forwardToMessageId?: string, expiresAt?: string) {
     await this.chats.assertMember(chatId, userId)
     const chat = await this.chats.chat(chatId)
     if (chat?.type === 'channel') {
       const member = await this.chats.memberRecord(chatId, userId)
       if (member?.role === 'subscriber') throw new ForbiddenException('Подписчики не могут писать в канал')
     }
     if (!(chat?.type === 'group' && ciphertext)) for (const id of await this.chats.memberIds(chatId)) if (id !== userId) await this.users.assertCanMessage(userId, id)
    const msgType = MESSAGE_TYPES.includes(type as MessageType) ? type as MessageType : 'text'; const plain = typeof text === 'string' ? text.slice(0, MAX_TEXT) : ''; const files = this.normalizeAttachments(attachments); let messageMedia: MessageMedia | null = null
    if (msgType === 'video') messageMedia = normalizeVideoMedia(media); else if (msgType === 'voice') { const v = normalizeVoiceMedia(media, files); if (!v) throw new BadRequestException('Некорректное голосовое сообщение'); messageMedia = { kind: 'voice', voice: v } } else if (msgType === 'file' || msgType === 'image') { const f = normalizeFileMedia(media, files); if (!f.length) throw new BadRequestException('Нет загруженных файлов'); messageMedia = { kind: msgType, files: f }      } else if (!plain.trim() && !ciphertext && !forwardToMessageId) throw new HttpException('Пустое сообщение', HttpStatus.BAD_REQUEST)
    const date = (v?: string) => { if (!v) return null; const d = new Date(v); if (Number.isNaN(d.getTime())) throw new BadRequestException('Некорректная дата'); return d }; const scheduled = date(scheduledAt); const expires = date(expiresAt); if (expires && expires.getTime() <= Date.now()) throw new BadRequestException('Некорректное время самоликвидации')
    if (replyToMessageId && !(await this.messages.findOne({ where: { id: replyToMessageId, chatId } }))) throw new BadRequestException('Сообщение для реплая не найдено в этом чате')
    let forwarded: any = null; if (forwardToMessageId) { const target = await this.messages.findOne({ where: { id: forwardToMessageId, deletedAt: IsNull() } }); if (!target) throw new BadRequestException('Сообщение для пересылки не найдено'); await this.chats.assertMember(target.chatId, userId); forwarded = { id: target.id, text: target.text, senderId: target.senderId, type: target.type } }
    const status: 'sent' | 'scheduled' = scheduled && scheduled > new Date() ? 'scheduled' : 'sent'
    return withWriteLock(async () => { const msg = this.messages.create({ chatId, senderId: userId, text: plain || null, ciphertext, iv, attachments: files, type: msgType, media: messageMedia, status, replyToMessageId, forwardToMessageId, scheduledAt: scheduled || undefined, expiresAt: expires || undefined }); await this.messages.save(msg); if (status === 'sent') { await this.chats.updateLastMessage(chatId, msg); bus.emit('message:new', { chatId, message: { ...msg, forwarded } }) }; return msg })
  }
  async edit(chatId: string, userId: string, id: string, text: string) { const msg = await this.messages.findOne({ where: { id } }); if (!msg || msg.chatId !== chatId) throw new NotFoundException('Сообщение не найдено'); await this.chats.assertMember(chatId, userId); if (msg.senderId !== userId) throw new ForbiddenException('Можно редактировать только свои сообщения'); if (msg.type === 'video' || msg.type === 'voice') throw new ForbiddenException('Медиа нельзя редактировать'); if (!text?.trim()) throw new BadRequestException('Пустое сообщение'); if (Date.now() - new Date(msg.createdAt).getTime() > 48 * 36e5) throw new ForbiddenException('Прошло более 48 часов'); msg.text = text; msg.editedAt = new Date(); msg.updatedAt = new Date(); await this.messages.save(msg); bus.emit('message:updated', { chatId, message: { ...msg, editedAt: msg.editedAt?.toISOString() ?? null } }); return msg }
  async remove(chatId: string, userId: string, id: string, mode: 'me' | 'all') { const msg = await this.messages.findOne({ where: { id } }); if (!msg || msg.chatId !== chatId) throw new NotFoundException('Сообщение не найдено'); await this.chats.assertMember(chatId, userId); if (mode === 'all') { if (msg.senderId !== userId) throw new ForbiddenException('Можно удалять только свои сообщения'); await this.messages.update({ id }, { deletedAt: new Date() }); const visible = await this.messages.createQueryBuilder('m').where('m.chatId = :chatId AND m.deletedAt IS NULL', { chatId }).orderBy('m.createdAt', 'DESC').addOrderBy('m.rowid', 'DESC').getOne(); if (visible) await this.chats.updateLastMessage(chatId, visible); else await this.chats.clearLastMessage(chatId); bus.emit('message:deleted', { chatId, messageId: id, deletedBy: userId, mode }); return { message: 'Удалено для всех' } } await this.messageDeleted.insert({ messageId: id, userId, deletedAt: new Date() }).catch(() => {}); bus.emit('message:deleted', { chatId, messageId: id, deletedBy: userId, mode }); return { message: 'Удалено для вас' } }
  async markRead(chatId: string, userId: string, lastMessageId?: string) {
    await this.chats.assertMember(chatId, userId)
    const markerId = lastMessageId || (await this.messages.createQueryBuilder('m').where('m.chatId = :chatId', { chatId }).orderBy('m.createdAt', 'DESC').addOrderBy('m.rowid', 'DESC').getOne())?.id || ''
    const unread = await this.messages.find({ where: { chatId, senderId: Not(userId), deletedAt: IsNull() } })
    await this.messages.createQueryBuilder().update(Message).set({ status: 'read' }).where('chatId = :chatId', { chatId }).andWhere('senderId != :userId', { userId }).andWhere('deletedAt IS NULL').execute()
    if (markerId) await this.chats.setLastRead(chatId, userId, markerId, await this.seqOf(markerId))
    bus.emit('message:read', { chatId, userId, lastMessageId: markerId, messageIds: unread.map(m => m.id) })
    return { message: 'ok', lastReadMessageId: markerId }
  }

  async setStatusByMessageId(id: string, userId: string, status: 'delivered' | 'read') {
    const m = await this.messages.findOne({ where: { id } })
    if (!m) throw new NotFoundException('Сообщение не найдено')
    await this.chats.assertMember(m.chatId, userId)
    await this.messages.update({ id }, { status })
    bus.emit('message:updated', { chatId: m.chatId, message: { ...m, status } })
    return { message: 'ok' }
  }

  async editByMessageId(id: string, userId: string, text: string) { const m = await this.messages.findOne({ where: { id } }); if (!m) throw new NotFoundException('Сообщение не найдено'); return this.edit(m.chatId, userId, id, text) }
  async removeByMessageId(id: string, userId: string, mode: 'me' | 'all') { const m = await this.messages.findOne({ where: { id } }); if (!m) throw new NotFoundException('Сообщение не найдено'); return this.remove(m.chatId, userId, id, mode) }
  async search(chatId: string, userId: string, q: string, limit = 50) { await this.chats.assertMember(chatId, userId); const query = String(q || '').trim(); if (!query) return []; try { const rows = await this.messages.query(`SELECT m.* FROM messages_fts f JOIN messages m ON m.rowid=f.rowid WHERE messages_fts MATCH ? AND m.chatId=? AND m.deletedAt IS NULL ORDER BY m.createdAt DESC LIMIT ?`, [query + '*', chatId, Math.min(Math.max(Number(limit) || 50, 1), 200)]); return rows.map((r: any) => this.mapMessage(r)) } catch { return [] } }
  findByIds(ids: string[]) { return !ids?.length ? Promise.resolve([]) : this.messages.find({ where: { id: In(ids) } }) }
  async processScheduled() { const due = await this.messages.find({ where: { status: 'scheduled' } }); let n = 0; for (const m of due.filter(x => x.scheduledAt && new Date(x.scheduledAt) <= new Date())) { m.status = 'sent'; m.scheduledAt = undefined; await this.messages.save(m); await this.chats.updateLastMessage(m.chatId, m); bus.emit('message:new', { chatId: m.chatId, message: m }); n++ } return n }
  async processAutoDelete() { let n = 0; for (const c of await this.chats.getAutoDeleteChats()) { const r = await this.messages.update({ chatId: c.id, createdAt: LessThan(new Date(Date.now() - c.autoDeleteAfter! * 1000)), deletedAt: IsNull() }, { deletedAt: new Date() }); n += r.affected || 0 } return n }
  async deleteSecretChatMessages(chatId: string) { const c = await this.chats.chat(chatId); if (!c || c.type !== 'secret') return 0; return (await this.messages.delete({ chatId })).affected || 0 }
  async ensureFts5() { await this.messages.query(`CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(text, content='', content_rowid='rowid')`); await this.messages.query(`DROP TRIGGER IF EXISTS messages_ai`); await this.messages.query(`DROP TRIGGER IF EXISTS messages_ad`); await this.messages.query(`DROP TRIGGER IF EXISTS messages_au`); await this.messages.query(`CREATE TRIGGER messages_ai AFTER INSERT ON messages WHEN NEW.deletedAt IS NULL BEGIN INSERT INTO messages_fts(rowid,text) VALUES(NEW.rowid,NEW.text); END`); await this.messages.query(`CREATE TRIGGER messages_ad AFTER DELETE ON messages WHEN OLD.deletedAt IS NULL BEGIN INSERT INTO messages_fts(messages_fts,rowid,text) VALUES('delete',OLD.rowid,OLD.text); END`); await this.messages.query(`CREATE TRIGGER messages_au AFTER UPDATE ON messages BEGIN INSERT INTO messages_fts(messages_fts,rowid,text) SELECT 'delete',OLD.rowid,OLD.text WHERE OLD.deletedAt IS NULL; INSERT INTO messages_fts(rowid,text) SELECT NEW.rowid,NEW.text WHERE NEW.deletedAt IS NULL; END`); await this.messages.query(`INSERT OR IGNORE INTO messages_fts(rowid,text) SELECT m.rowid,m.text FROM messages m WHERE m.deletedAt IS NULL`) }
  async processExpiredSecrets() { const now = new Date(); const r = await this.messages.update({ expiresAt: LessThan(now), deletedAt: IsNull() }, { deletedAt: now }); return r.affected || 0 }
  async setExpireAt(id: string, userId: string, expiresAt: string) { const m = await this.messages.findOne({ where: { id, deletedAt: IsNull() } }); if (!m) throw new NotFoundException('Сообщение не найдено'); if (m.senderId !== userId) throw new ForbiddenException('Можно ставить таймер только на свои сообщения'); const d = new Date(expiresAt); if (Number.isNaN(d.getTime()) || d <= new Date()) throw new BadRequestException('Некорректное время самоликвидации'); await this.messages.update({ id }, { expiresAt: d }); return { messageId: id, expiresAt: d.toISOString() } }
  async addReaction(id: string, userId: string, emoji: string) { const m = await this.messages.findOne({ where: { id, deletedAt: IsNull() } }); if (!m) throw new NotFoundException('Сообщение не найдено'); await this.chats.assertMember(m.chatId, userId); const old = await this.reactions.findOne({ where: { messageId: id, userId } }); if (old) { old.emoji = emoji; await this.reactions.save(old) } else await this.reactions.save(this.reactions.create({ messageId: id, userId, emoji })); bus.emit('message:reaction', { chatId: m.chatId, messageId: id, userId, emoji }); return { messageId: id, emoji } }
  async removeReaction(id: string, userId: string) { const m = await this.messages.findOne({ where: { id } }); if (!m) throw new NotFoundException('Сообщение не найдено'); await this.chats.assertMember(m.chatId, userId); await this.reactions.delete({ messageId: id, userId }); return { messageId: id, removed: true } }
  async listScheduled(userId: string) { return this.messages.find({ where: { senderId: userId, status: 'scheduled' }, order: { scheduledAt: 'ASC' } }) }
  async cancelScheduled(id: string, userId: string) { const m = await this.messages.findOne({ where: { id } }); if (!m) throw new NotFoundException('Сообщение не найдено'); if (m.senderId !== userId) throw new ForbiddenException('Нельзя отменить чужое отложенное сообщение'); if (m.status !== 'scheduled') throw new BadRequestException('Сообщение уже отправлено'); await this.messages.delete({ id }); return { messageId: id, removed: true } }
  unreadCount(chatId: string, userId: string) { return this.chats.unreadCount(chatId, userId) }

  async findUndelivered(userId: string): Promise<Message[]> {
    const chatIds = await this.chats.userChatIds(userId)
    if (!chatIds.length) return []
    return this.messages.find({
      where: { chatId: In(chatIds), senderId: Not(userId), status: 'sent', deletedAt: IsNull() },
      order: { createdAt: 'ASC' },
    })
  }

  async markDelivered(messageIds: string[]): Promise<number> {
    if (!messageIds.length) return 0
    const result = await this.messages.update({ id: In(messageIds) }, { status: 'delivered' })
    return result.affected || 0
  }
}
