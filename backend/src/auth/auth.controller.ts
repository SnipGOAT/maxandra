import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, Req, UseGuards } from '@nestjs/common'
import {
  LoginDto,
  RefreshDto,
  RegisterDto,
  TwoFactorDisableDto,
  TwoFactorEnableDto,
  TwoFactorRecoveryDto,
  TwoFactorResetDto,
  TwoFactorValidateDto,
} from './dto/auth.dto'
import { AuthService } from './auth.service'
import { FailedAuthThrottleGuard } from '../common/guards/failed-auth-throttle.guard'

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Post('register') register(@Body() dto: RegisterDto) { return this.auth.register(dto) }

  // Пароль/код подбираются перебором — неудачные попытки ограничиваем, успешные нет
  @Post('login') @HttpCode(HttpStatus.OK) @UseGuards(FailedAuthThrottleGuard) login(@Body() dto: LoginDto) { return this.auth.login(dto) }

  @Post('2fa/setup') @HttpCode(HttpStatus.OK) setup(@Req() req: any) { return this.auth.setup2fa(req.user?.id) }

  @Get('2fa/qr') qr(@Query('url') url: string) { return this.auth.qr(url) }

  @Post('2fa/enable') @HttpCode(HttpStatus.OK) enable(@Req() req: any, @Body() dto: TwoFactorEnableDto) { return this.auth.enable2fa(req.user?.id, dto.secret, dto.code) }

  @Post('2fa/validate') @HttpCode(HttpStatus.OK) @UseGuards(FailedAuthThrottleGuard) validate(@Body() dto: TwoFactorValidateDto) { return this.auth.validate2fa(dto) }

  @Post('2fa/disable') @HttpCode(HttpStatus.OK) @UseGuards(FailedAuthThrottleGuard) disable(@Req() req: any, @Body() dto: TwoFactorDisableDto) { return this.auth.disable2fa(req.user?.id, dto.code) }

  @Post('2fa/recovery') @HttpCode(HttpStatus.OK) @UseGuards(FailedAuthThrottleGuard) recovery(@Body() dto: TwoFactorRecoveryDto) { return this.auth.requestRecovery(dto.email) }

  @Post('2fa/reset') @HttpCode(HttpStatus.OK) @UseGuards(FailedAuthThrottleGuard) reset(@Body() dto: TwoFactorResetDto) { return this.auth.reset2fa(dto.token) }

  @Post('refresh') @HttpCode(HttpStatus.OK) @UseGuards(FailedAuthThrottleGuard) refresh(@Body() dto: RefreshDto) { return this.auth.refresh(dto.refreshToken) }

  @Post('logout') @HttpCode(HttpStatus.OK) logout(@Body('refreshToken') refreshToken: string) { return this.auth.logout(refreshToken) }
}
