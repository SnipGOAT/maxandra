import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

@Entity('call_records')
export class CallRecord {
  @PrimaryGeneratedColumn('uuid') id: string

  @Index() @Column({ length: 36 }) chatId: string

  @Index() @Column({ length: 36 }) callerId: string

  @Column({ length: 10 }) type: 'audio' | 'video'

  @Column({ length: 12, default: 'completed' }) status: 'ongoing' | 'completed' | 'missed'

  @Column() startedAt: Date

  @Column({ type: 'datetime', nullable: true }) endedAt: Date

  @Column({ default: 0 }) duration: number
}
