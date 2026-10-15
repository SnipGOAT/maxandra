import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req } from '@nestjs/common'
import { IsOptional, IsString, Length, Matches } from 'class-validator'
import { UsersService } from './users.service'

class UpdateMeDto {
  @IsOptional() @IsString() @Length(2, 50) nickname?: string
  @IsOptional() @IsString() @Matches(/^(\d{4}-\d{2}-\d{2})?$/, { message: 'Дата рождения должна быть в формате ГГГГ-ММ-ДД' }) birthDate?: string
  @IsOptional() @IsString() @Length(0, 100) status?: string
  @IsOptional() @IsString() @Matches(/^(\/api\/media\/[\w.-]{1,120})?$/, { message: 'Некорректная ссылка на аватар' }) avatarUrl?: string
  @IsOptional() @IsString() @Matches(/^\+?[0-9]{7,15}$/, { message: 'Некорректный номер телефона' }) phone?: string
}
class PasswordDto {
  @IsString() currentPassword: string
  @IsString() @Length(8, 100) newPassword: string
}
class AddContactDto {
  @IsString() @Length(1, 64) contactId: string
}

@Controller('users')
export class UsersController {
  constructor(private users: UsersService) {}

  @Get('me') me(@Req() req: any) { return this.users.findById(req.user?.id).then(u => this.users.sanitize(u)) }

  @Patch('me') async updateMe(@Req() req: any, @Body() dto: UpdateMeDto) {
    await this.users.updateMe(req.user?.id, dto as any)
    const updated = await this.users.findById(req.user?.id)
    return this.users.sanitize(updated)
  }

  @Patch('me/password') password(@Req() req: any, @Body() dto: PasswordDto) {
    return this.users.changePassword(req.user?.id, dto.currentPassword, dto.newPassword)
  }

  @Get('search') async search(@Query('q') q: string, @Req() req: any) {
    const rows = await this.users.search(q || '', req.user?.id)
    return rows.map(r => this.users.sanitize(r))
  }

  @Get('contacts') contacts(@Req() req: any) { return this.users.listContacts(req.user?.id) }

  @Post('contacts') addContact(@Req() req: any, @Body() dto: AddContactDto) {
    return this.users.addContact(req.user?.id, dto.contactId)
  }

  @Delete('contacts/:id') removeContact(@Req() req: any, @Param('id') id: string) { return this.users.removeContact(req.user?.id, id) }
}
