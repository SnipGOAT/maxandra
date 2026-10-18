import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

@Entity('chats')
export class Chat {
  @PrimaryGeneratedColumn('uuid') id: string

  @Index() @Column({ length: 10 }) type: 'private' | 'group' | 'saved' | 'secret' | 'channel'

  @Column({ type: 'boolean', default: false }) isPrivate: boolean

  @Column({ length: 100, nullable: true }) title: string

  @Column({ length: 50, nullable: true }) avatarUrl: string

  @Column({ length: 36, nullable: true }) createdBy: string

  @Column({ length: 36, nullable: true }) lastMessageId: string

  @Column({ length: 200, nullable: true }) lastMessageText: string

  @Column({ length: 10, default: 'text' }) lastMessageType: 'text' | 'video' | 'voice' | 'file' | 'image' | 'emoji'

  /** Код подписи вложения для превью чата ('photo' | 'file' | 'voiceMessage' | 'videoMessage'). */
  @Column({ length: 16, nullable: true }) lastMessageLabel: string

  /** Деталь подписи: количество фото или имя файла. */
  @Column({ length: 200, nullable: true }) lastMessageDetail: string

  /** true — lastMessageText является служебной подписью вложения, false — подпись автора.
   *  Явный флаг избавляет клиент от угадывания по русским строкам. */
  @Column({ type: 'boolean', nullable: true }) lastMessageIsService: boolean

  @Column({ type: 'datetime', nullable: true }) lastMessageAt: Date

   @Column({ length: 36, nullable: true }) lastMessageSenderId: string
   @Column({ length: 64, nullable: true }) inviteToken: string

  /** Не persisted: число непрочитанных сообщений, отдаётся списком чатов. */
  unreadCount?: number

  /** Автоудаление сообщений чата через N секунд после отправки (null — выключено). */
  @Column({ type: 'int', nullable: true }) autoDeleteAfter: number

  /** Описание группового чата. */
  @Column({ type: 'text', nullable: true }) description: string

  @CreateDateColumn() createdAt: Date
}
