import { Body, Controller, Get, Head, HttpCode, HttpStatus, Param, Post, Res } from '@nestjs/common'
import { IsOptional, IsString } from 'class-validator'
import * as fs from 'fs'
import { MediaService } from './media.service'

class UploadDto { @IsString() image: string }
class UploadVideoDto { @IsString() video: string }
class UploadAudioDto { @IsString() audio: string }
class UploadFileDto {
  @IsString() file: string
  @IsOptional() @IsString() name?: string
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

  @Post('audio') @HttpCode(HttpStatus.OK) uploadAudio(@Body() dto: UploadAudioDto) {
    return this.media.uploadAudio(dto.audio)
  }

  @Post('file') @HttpCode(HttpStatus.OK) uploadFile(@Body() dto: UploadFileDto) {
    return this.media.uploadFile(dto.file, dto.name)
  }

  @Get(':name') file(@Param('name') name: string, @Res() res: any) { return this.sendFile(name, res) }

  @Head(':name') headFile(@Param('name') name: string, @Res() res: any) { return this.sendFile(name, res) }

  private sendFile(name: string, res: any) {
    const file = this.media.filePath(name)
    if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.status(404).json({ message: 'Not found' }); return }
    const mime = MediaService.mimeFor(name)
    if (mime) {
      res.setHeader('Content-Type', mime)
    } else {
      res.setHeader('Content-Type', 'application/octet-stream')
      // filename не указываем: клиент задаёт имя через download={f.name}
      // (со случайным именем файла на диске скачивание шло бы как <random>.bin)
      res.setHeader('Content-Disposition', 'attachment')
    }
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
    res.setHeader('Cache-Control', 'public, max-age=31536000')
    res.sendFile(file)
  }
}
