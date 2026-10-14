import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

/** Пользовательская папка чатов (аналог папок телеграма). */
@Entity('chat_folders')
@Index(['userId', 'position'])
export class Folder {
  @PrimaryGeneratedColumn('uuid') id: string

  @Index() @Column({ length: 36 }) userId: string

  @Column({ length: 40 }) name: string

  /** Цвет метки папки из палитры FOLDER_COLORS. Nullable: SQLite-ребuild при добавлении
   *  столбца NOT NULL без default падает на непустой таблице — сервис всегда подставляет цвет. */
  @Column({ length: 9, nullable: true }) color: string

  /** id чатов, добавленных в папку вручную. */
  @Column({ type: 'simple-json', nullable: true }) chatIds: string[]

  /** Типы чатов, попадающие в папку автоматически: private / group / saved. */
  @Column({ type: 'simple-json', nullable: true }) types: string[]

  @Column({ type: 'integer', default: 0 }) position: number

  @CreateDateColumn() createdAt: Date
}
