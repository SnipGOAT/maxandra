import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm'

@Entity('chat_members')
@Index(['chatId', 'userId'], { unique: true })
export class ChatMember {
  @PrimaryColumn({ length: 36 }) chatId: string

  @PrimaryColumn({ length: 36 }) userId: string

  @Column({ length: 10, default: 'member' }) role: 'admin' | 'member' | 'owner'

  @Column({ type: 'text', nullable: true }) lastReadMessageId: string

  /** Порядковый номер (rowid) последнего прочитанного сообщения — точный счётчик непрочитанных. */
  @Column({ type: 'integer', nullable: true }) lastReadSeq: number

  /** Момент последнего прочтения чата. */
  @Column({ type: 'datetime', nullable: true }) lastReadAt: Date

  @CreateDateColumn() joinedAt: Date
}
