import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm'

@Entity('fcm_tokens')
export class FcmToken {
  @Index({ unique: true }) @PrimaryColumn({ length: 255 }) token: string

  @Column({ length: 36 }) userId: string

  @Column({ length: 20, default: 'android' }) platform: string

  @CreateDateColumn() updatedAt: Date
}
