import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

@Entity('blocked_users')
@Index(['userId', 'blockedUserId'], { unique: true })
export class BlockedUser {
  @PrimaryGeneratedColumn('uuid') id: string

  @Index() @Column({ length: 36 }) userId: string

  @Index() @Column({ length: 36 }) blockedUserId: string

  @CreateDateColumn() createdAt: Date
}
