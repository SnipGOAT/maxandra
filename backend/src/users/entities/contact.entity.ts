import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm'

@Entity('contacts')
@Index(['ownerId', 'contactId'], { unique: true })
export class Contact {
  @PrimaryColumn({ length: 36 }) ownerId: string

  @PrimaryColumn({ length: 36 }) contactId: string

  @Column({ length: 50, nullable: true }) nickname: string

  @CreateDateColumn() createdAt: Date
}
