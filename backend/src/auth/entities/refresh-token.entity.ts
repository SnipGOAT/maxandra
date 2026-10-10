import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

@Entity('refresh_tokens')
export class RefreshToken {
  @PrimaryGeneratedColumn('uuid') id: string

  @Index() @Column({ length: 36 }) userId: string

  @Column({ length: 255 }) tokenHash: string

  @Column() expiresAt: Date

  @Column({ type: 'datetime', nullable: true }) revokedAt: Date

  @CreateDateColumn() createdAt: Date
}
