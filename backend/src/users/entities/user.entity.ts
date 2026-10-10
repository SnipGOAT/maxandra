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

  @Column({ type: 'simple-json', nullable: true }) twoFactorRecoveryCodes: string[]

  @CreateDateColumn() createdAt: Date

  @UpdateDateColumn() updatedAt: Date
}
