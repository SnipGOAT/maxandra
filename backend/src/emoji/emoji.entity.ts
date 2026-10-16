import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm'

@Entity('animated_emoji')
export class AnimatedEmoji {
  @PrimaryGeneratedColumn('uuid') id: string

  @Column({ length: 64, unique: true }) shortcode: string

  @Column({ length: 16 }) unicodeFallback: string

  @Column({ type: 'text' }) jsonUrl: string

  @Column({ type: 'text', nullable: true }) previewUrl?: string

  @Column({ length: 32 }) category: string

  @Column({ default: true }) isAnimated: boolean

  @CreateDateColumn() createdAt: Date
}
