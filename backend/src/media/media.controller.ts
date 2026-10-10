import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Res } from '@nestjs/common'
import { IsString } from 'class-validator'
import * as fs from 'fs'
import * as path from 'path'
import { MediaService } from './media.service'

class UploadDto { @IsString() image: string }

@Controller('media')
export class MediaController {
  constructor(private media: MediaService) {}

  @Post('upload') @HttpCode(HttpStatus.OK) upload(@Body() dto: UploadDto) {
    return this.media.upload(dto.image)
  }

  @Get(':name') file(@Param('name') name: string, @Res() res: any) {
    const file = path.join((this.media as any).dir, path.basename(name))
    if (!fs.existsSync(file)) { res.status(404).json({ message: 'Not found' }); return }
    res.setHeader('Cache-Control', 'public, max-age=31536000')
    res.sendFile(file)
  }
}
