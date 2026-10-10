import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

@Entity('push_subscriptions')
export class PushSubscription {
  @PrimaryGeneratedColumn('uuid') id: string

  @Column({ length: 36 }) userId: string

  @Index({ unique: true }) @Column({ length: 500 }) endpoint: string

  @Column({ length: 255 }) p256dh: string

  @Column({ length: 255 }) auth: string

  @Column({ length: 300, nullable: true }) userAgent: string

  @CreateDateColumn() createdAt: Date
}
