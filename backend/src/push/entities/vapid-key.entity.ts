import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm'

@Entity('vapid_keys')
export class VapidKey {
  @PrimaryGeneratedColumn() id: number

  @Column({ length: 255 }) publicKey: string

  @Column({ length: 255 }) privateKey: string

  @CreateDateColumn() createdAt: Date
}
