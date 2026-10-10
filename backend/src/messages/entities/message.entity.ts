import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

@Entity('messages'
)
export class Message {
  @PrimaryGeneratedColumn('uuid') id: string

  @Index() @Column({ length: 36 }) chatId: string

  @Column({ length: 36 }) senderId: string

  @Column({ type: 'text' }) text: string

  @Column({ length: 10, default: 'sent' }) status: 'sent' | 'delivered' | 'read'

  @Column({ type: 'simple-json', nullable: true }) attachments: string[]

  @CreateDateColumn() createdAt: Date

  @Column({ type: 'datetime', nullable: true }) updatedAt: Date

  @Column({ type: 'datetime', nullable: true }) deletedAt: Date
}
