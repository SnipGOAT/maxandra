import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, Repository } from 'typeorm'
import { CallRecord } from './call.entity'
import { ChatsService } from '../chats/chats.service'

@Injectable()
export class CallsService {
  constructor(
    @InjectRepository(CallRecord) private calls: Repository<CallRecord>,
    private chats: ChatsService,
  ) {}

  async list(userId: string) {
    const myChats = (await this.calls.manager.query('SELECT chatId FROM chat_members WHERE userId = ?', [userId])).map((r: any) => r.chatId)
    if (!myChats.length) return []
    return this.calls.find({ where: [{ callerId: userId }, { chatId: In(myChats) }], order: { startedAt: 'DESC' }, take: 100 })
  }

  async create(dto: { chatId: string; callerId: string; type: 'audio' | 'video'; status?: 'ongoing' | 'completed' | 'missed'; startedAt?: string; endedAt?: string; duration?: number }) {
    await this.chats.assertMember(dto.chatId, dto.callerId)
    if (dto.type !== 'audio' && dto.type !== 'video') throw new ForbiddenException('Некорректный тип звонка')
    const startedAt = dto.startedAt ? new Date(dto.startedAt) : new Date()
    if (Number.isNaN(startedAt.getTime())) throw new ForbiddenException('Некорректная дата звонка')
    const status = dto.status || 'completed'
    if (!['ongoing', 'completed', 'missed'].includes(status)) throw new ForbiddenException('Некорректный статус звонка')
    return this.calls.save(this.calls.create({
      chatId: dto.chatId,
      callerId: dto.callerId,
      type: dto.type,
      status,
      startedAt,
      endedAt: dto.endedAt ? new Date(dto.endedAt) : undefined,
      duration: Math.max(0, Number(dto.duration) || 0),
    }))
  }

  async end(callId: string, userId: string) {
    const call = await this.calls.findOne({ where: { id: callId } })
    if (!call) throw new NotFoundException('Звонок не найден')
    if (call.callerId !== userId) throw new ForbiddenException('Нельзя завершить чужой звонок')
    call.endedAt = new Date()
    call.status = 'completed'
    call.duration = Math.floor((call.endedAt.getTime() - new Date(call.startedAt).getTime()) / 1000)
    return this.calls.save(call)
  }

  /** Помечает звонок завершенным без привязки к пользователю — используется при очистке пустой комнаты */
  async complete(callId: string) {
    const call = await this.calls.findOne({ where: { id: callId } })
    if (!call || call.status === 'completed') return null
    call.endedAt = new Date()
    call.status = 'completed'
    call.duration = Math.floor((call.endedAt.getTime() - new Date(call.startedAt).getTime()) / 1000)
    return this.calls.save(call)
  }

  /** Проверяет, является ли пользователь инициатором (создателем) звонка */
  async isInitiator(callId: string, userId: string): Promise<boolean> {
    const call = await this.calls.findOne({ where: { id: callId } })
    return !!call && call.callerId === userId
  }
}
