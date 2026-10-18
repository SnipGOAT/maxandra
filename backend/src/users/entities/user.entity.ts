import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm'

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid') id: string

  @Index({ unique: true }) @Column({ length: 20 }) login: string

  @Column({ nullable: true, length: 20 }) phone: string

  @Index({ unique: true }) @Column({ length: 255 }) email: string

  @Column({ length: 255 }) passwordHash: string

  @Column({ length: 50, nullable: true }) nickname: string

  @Column({ length: 500, nullable: true }) avatarUrl: string

  @Column({ length: 10, nullable: true }) birthDate: string

  @Column({ length: 100, nullable: true }) status: string

  @Column({ default: false }) isTwoFactorEnabled: boolean

  @Column({ type: 'text', nullable: true }) twoFactorSecret: string

  @Column({ type: 'json', nullable: true }) twoFactorRecoveryCodes: string[]

  /** Не беспокоить: отключает push-уведомления о новых сообщениях. */
  @Column({ default: false }) dnd: boolean

   /** Приватность номера телефона: everyone | contacts | nobody. */
   @Column({ length: 10, default: 'contacts' }) privacyPhoneNumber: string

   @Column({ type: 'text', nullable: true }) e2ePublicKey: string | null

  /** Настройки приложения (хранятся целиком как JSON). */
  @Column({ type: 'json', nullable: true }) settings: any

  @CreateDateColumn() createdAt: Date

  @UpdateDateColumn() updatedAt: Date
}
