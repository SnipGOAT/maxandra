import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Post, Req } from '@nestjs/common'
import { IsOptional, IsString, Length } from 'class-validator'
import { PushService } from './push.service'

class TokenDto { @IsString() @Length(1, 255) token: string; @IsOptional() @IsString() @Length(1, 20) platform?: string }

@Controller('push')
export class PushController {
  constructor(private push: PushService) {}

  @Get('vapid-public-key') vapidKey() { return this.push.vapidPublicKey() }

  @Post('subscribe') @HttpCode(HttpStatus.OK) subscribe(@Req() req: any, @Body() body: any) { return this.push.subscribe(req.user?.id, body) }

  @Delete('subscribe') unsubscribe(@Req() req: any) { return this.push.unsubscribe(req.user?.id) }

  @Post('token') @HttpCode(HttpStatus.OK) addToken(@Req() req: any, @Body() dto: TokenDto) { return this.push.addToken(req.user?.id, dto.token, dto.platform) }

  @Delete('token') removeToken(@Req() req: any, @Body('token') token: string) { return this.push.removeToken(req.user?.id, token) }
}
