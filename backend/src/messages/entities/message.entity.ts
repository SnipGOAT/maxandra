import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'
import type { FileMedia, VoiceMedia } from '../../common/file-media'
import { VideoMedia } from '../../common/video-media'

export type MessageType = 'text' | 'video' | 'voice' | 'file' | 'image' | 'emoji'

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

   @Column({ type: 'text', nullable: true }) text: string | null

   @Column({ length: 10, default: 'text' }) type: MessageType

   @Column({ length: 10, default: 'sent' }) status: 'sent' | 'delivered' | 'read' | 'scheduled'

   @Column({ type: 'text', nullable: true }) ciphertext: string | null

   @Column({ type: 'text', nullable: true }) iv: string | null

  @Column({ type: 'json', nullable: true }) attachments: string[]

  @Column({ type: 'json', nullable: true }) media: MessageMedia | null

  @Column({ type: 'datetime', nullable: true }) scheduledAt: Date

  @CreateDateColumn() createdAt: Date

   @Column({ type: 'datetime', nullable: true }) updatedAt: Date

   @Column({ type: 'datetime', nullable: true }) editedAt: Date

  @Column({ type: 'datetime', nullable: true }) deletedAt: Date

  /** ID сообщения, на которое отвечает это сообщение (реплай). */
  @Column({ length: 36, nullable: true }) replyToMessageId: string

  /** Исходное сообщение при пересылке (forward). */
  @Column({ length: 36, nullable: true }) forwardToMessageId: string

  /** Таймер самоликвидации: момент удаления сообщения у всех. */
  @Column({ type: 'datetime', nullable: true }) expiresAt: Date
}
