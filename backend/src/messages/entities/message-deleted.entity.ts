import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm'

@Entity('message_deleted')
export class MessageDeleted {
  @PrimaryColumn({ length: 36 })
  messageId: string

  @PrimaryColumn({ length: 36 })
  userId: string

  @CreateDateColumn()
  deletedAt: Date
}