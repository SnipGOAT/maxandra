import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'
import type { FileMedia, VoiceMedia } from '../../common/file-media'
import { VideoMedia } from '../../common/video-media'

export type MessageType = 'text' | 'video' | 'voice' | 'file' | 'image'

/** Медиа сообщения: видео — плоский объект, остальные виды — с полем kind. */
export type MessageMedia =
  | VideoMedia
  | { kind: 'voice'; voice: VoiceMedia }
  | { kind: 'image' | 'file'; files: FileMedia[] }

@Entity('messages')
export class Message {
  @PrimaryGeneratedColumn('uuid') id: string

  @Index() @Column({ length: 36 }) chatId: string

  @Column({ length: 36 }) senderId: string

  @Column({ type: 'text' }) text: string

  @Column({ length: 10, default: 'text' }) type: MessageType

  @Column({ length: 10, default: 'sent' }) status: 'sent' | 'delivered' | 'read'

  @Column({ type: 'simple-json', nullable: true }) attachments: string[]

  @Column({ type: 'simple-json', nullable: true }) media: MessageMedia | null

  @CreateDateColumn() createdAt: Date

  @Column({ type: 'datetime', nullable: true }) updatedAt: Date

  @Column({ type: 'datetime', nullable: true }) deletedAt: Date
}
