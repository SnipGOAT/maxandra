import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

@Entity('refresh_tokens')
export class RefreshToken {
  @PrimaryGeneratedColumn('uuid') id: string

  @Index() @Column({ length: 36 }) userId: string

  @Column({ length: 255 }) tokenHash: string

  @Column() expiresAt: Date

  @Column({ type: 'datetime', nullable: true }) revokedAt: Date

  @Column({ type: 'text', nullable: true }) userAgent: string

  @Column({ type: 'text', nullable: true }) ip: string

  @Column({ type: 'text', nullable: true }) deviceLabel: string

  @CreateDateColumn() createdAt: Date
}
