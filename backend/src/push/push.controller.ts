import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Post, Req } from '@nestjs/common'
import { IsString, Length } from 'class-validator'
import { PushService } from './push.service'

class TokenDto { @IsString() token: string; @IsString() platform: string }

@Controller('push')
export class PushController {
  constructor(private push: PushService) {}

  @Get('vapid-public-key') vapidKey() { return this.push.vapidPublicKey() }

  @Post('subscribe') @HttpCode(HttpStatus.OK) subscribe(@Req() req: any, @Body() body: any) { return this.push.subscribe(req.user?.id, body) }

  @Delete('subscribe') unsubscribe(@Req() req: any) { return this.push.unsubscribe(req.user?.id) }

  @Post('token') @HttpCode(HttpStatus.OK) addToken(@Req() req: any, @Body() dto: TokenDto) { return this.push.addToken(req.user?.id, dto.token, dto.platform) }

  @Delete('token') removeToken(@Req() req: any, @Body('token') token: string) { return this.push.removeToken(token) }
}
