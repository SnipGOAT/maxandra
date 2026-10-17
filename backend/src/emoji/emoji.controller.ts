import { Body, Controller, Delete, Get, Param, Post, Query, Req, Res, BadRequestException } from '@nestjs/common'
import { Response } from 'express'
import { EmojiService } from './emoji.service'
import { IsOptional, IsString, IsBoolean } from 'class-validator'

export class CreateEmojiDto {
  @IsString() shortcode: string
  @IsString() unicodeFallback: string
  @IsString() @IsOptional() category?: string
  @IsBoolean() @IsOptional() isAnimated?: boolean
  @IsString() @IsOptional() jsonBase64?: string
}

@Controller('emoji')
export class EmojiController {
  constructor(private emoji: EmojiService) {}

  @Get() list(@Query('category') category?: string) { return this.emoji.list(category) }
  @Get(':shortcode') getOne(@Param('shortcode') shortcode: string) { return this.emoji.findOne(shortcode) }

  @Get(':shortcode/lottie') async lottie(@Param('shortcode') shortcode: string, @Res() res: Response) {
    const { buffer, mime } = await this.emoji.lottie(shortcode)
    res.set('Content-Type', mime)
    res.set('Cache-Control', 'public, max-age=86400, immutable')
    return res.send(buffer)
  }

  @Post() create(@Req() req: any, @Body() dto: CreateEmojiDto) {
    if (!req.user) throw new BadRequestException('Требуется авторизация')
    if (!this.isAdmin(req.user.id)) throw new BadRequestException('Недостаточно прав')
    return this.emoji.create(dto)
  }

  @Delete(':shortcode') remove(@Req() req: any, @Param('shortcode') shortcode: string) {
    if (!req.user) throw new BadRequestException('Требуется авторизация')
    if (!this.isAdmin(req.user.id)) throw new BadRequestException('Недостаточно прав')
    return this.emoji.remove(shortcode)
  }

  private isAdmin(userId: string): boolean {
    return String(process.env.ADMIN_USER_IDS || '').split(',').map(v => v.trim()).filter(Boolean).includes(userId)
  }
}
