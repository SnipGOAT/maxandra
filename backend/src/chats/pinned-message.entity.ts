import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

@Entity('pinned_messages')
export class PinnedMessage {
  @PrimaryGeneratedColumn('uuid') id: string

  @Index() @Column({ length: 36 }) chatId: string

  @Column({ length: 36, unique: true }) messageId: string

  @Column({ length: 36 }) pinnedBy: string

  @CreateDateColumn() pinnedAt: Date
}
