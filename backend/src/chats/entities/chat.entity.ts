import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

@Entity('chats')
export class Chat {
  @PrimaryGeneratedColumn('uuid') id: string

  @Index() @Column({ length: 10 }) type: 'private' | 'group' | 'saved'

  @Column({ length: 100, nullable: true }) title: string

  @Column({ length: 50, nullable: true }) avatarUrl: string

  @Column({ length: 36, nullable: true }) createdBy: string

  @Column({ length: 36, nullable: true }) lastMessageId: string

  @Column({ length: 200, nullable: true }) lastMessageText: string

  @Column({ length: 10, default: 'text' }) lastMessageType: 'text' | 'video'

  @Column({ type: 'datetime', nullable: true }) lastMessageAt: Date

  @Column({ length: 36, nullable: true }) lastMessageSenderId: string

  @CreateDateColumn() createdAt: Date
}
