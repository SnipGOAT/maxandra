import { Body, Controller, Get, Head, HttpCode, HttpStatus, Param, Post, Res } from '@nestjs/common'
import { IsString } from 'class-validator'
import * as fs from 'fs'
import * as path from 'path'
import { MediaService } from './media.service'

class UploadDto { @IsString() image: string }
class UploadVideoDto { @IsString() video: string }

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
}

@Controller('media')
export class MediaController {
  constructor(private media: MediaService) {}

  @Post('upload') @HttpCode(HttpStatus.OK) upload(@Body() dto: UploadDto) {
    return this.media.upload(dto.image)
  }

  @Post('video') @HttpCode(HttpStatus.OK) uploadVideo(@Body() dto: UploadVideoDto) {
    return this.media.uploadVideo(dto.video)
  }

  @Get(':name') file(@Param('name') name: string, @Res() res: any) { return this.sendFile(name, res) }

  @Head(':name') headFile(@Param('name') name: string, @Res() res: any) { return this.sendFile(name, res) }

  private sendFile(name: string, res: any) {
    const file = this.media.filePath(name)
    if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.status(404).json({ message: 'Not found' }); return }
    const ext = path.extname(name).slice(1).toLowerCase()
    const mime = MIME_BY_EXT[ext]
    if (mime) res.setHeader('Content-Type', mime)
    res.setHeader('Cache-Control', 'public, max-age=31536000')
    res.sendFile(file)
  }
}
