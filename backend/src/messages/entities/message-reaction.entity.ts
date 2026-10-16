import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

@Entity('message_reactions')
@Index(['messageId', 'userId'], { unique: true })
export class MessageReaction {
  @PrimaryGeneratedColumn('uuid') id: string

  @Index() @Column({ length: 36 }) messageId: string

  @Index() @Column({ length: 36 }) userId: string

  @Column({ length: 16 }) emoji: string

  @CreateDateColumn() createdAt: Date
}
