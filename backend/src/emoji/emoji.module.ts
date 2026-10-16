import { Module, OnModuleInit } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { EmojiController } from './emoji.controller'
import { EmojiService } from './emoji.service'
import { AnimatedEmoji } from './emoji.entity'

@Module({
  imports: [TypeOrmModule.forFeature([AnimatedEmoji])],
  controllers: [EmojiController],
  providers: [EmojiService],
  exports: [EmojiService],
})
export class EmojiModule implements OnModuleInit {
  constructor(private emoji: EmojiService) {}

  async onModuleInit() {
    await this.emoji.seed()
  }
}
