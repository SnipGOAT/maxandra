import { IsEmail, IsOptional, IsString, Length, Matches, MinLength } from 'class-validator'

export interface JwtPayload {
  sub: string
  login?: string
  type?: 'refresh'
  purpose?: '2fa' | '2fa-reset'
  iat?: number
  exp?: number
}

export class RegisterDto {
  @IsString() @Length(3, 20) @Matches(/^[a-zA-Z0-9_]+$/) login: string

  @IsEmail() email: string

  @IsString() @MinLength(8) password: string

  @IsOptional() @IsString() @Length(2, 50) nickname?: string
}

export class LoginDto {
  @IsString() login: string

  @IsString() password: string
}

export class TwoFactorSetupDto {}
export class TwoFactorEnableDto {
  @IsString() @Length(6, 6) code: string
  @IsString() secret: string
}
export class TwoFactorValidateDto { @IsString() @Length(6, 6) code: string; @IsString() tempToken: string }
export class TwoFactorDisableDto { @IsString() @Length(6, 6) code: string }

export class TwoFactorRecoveryDto {
  @IsEmail() email: string
}

export class TwoFactorResetDto {
  @IsString() token: string
}

export class RefreshDto {
  @IsString() refreshToken: string
}
