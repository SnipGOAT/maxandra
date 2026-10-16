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
    const myChats = await this.chats.memberIds === undefined
      ? []
      : (await this.calls.manager.query('SELECT chatId FROM chat_members WHERE userId = ?', [userId])).map((r: any) => r.chatId)
    const rows = await this.calls.find({
      where: [{ callerId: userId }, { chatId: In(myChats) }],
      order: { startedAt: 'DESC' },
      take: 100,
    })
    return rows
  }

  async create(dto: { chatId: string; callerId: string; type: 'audio' | 'video'; status?: 'ongoing' | 'completed' | 'missed'; startedAt?: string; endedAt?: string; duration?: number }) {
    const call = this.calls.create({
      chatId: dto.chatId,
      callerId: dto.callerId,
      type: dto.type,
      status: dto.status || 'completed',
      startedAt: dto.startedAt ? new Date(dto.startedAt) : new Date(),
      endedAt: dto.endedAt ? new Date(dto.endedAt) : undefined,
      duration: dto.duration || 0,
    })
    return this.calls.save(call)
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
}
