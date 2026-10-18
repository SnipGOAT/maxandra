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
class E2eKeyDto { @IsOptional() @IsString() e2ePublicKey?: string | null }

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
    const viewerId = req.user?.id
    const out = []
    for (const r of rows) out.push(await this.users.sanitizeForViewer(r, viewerId))
    return out
  }

  @Get('contacts') contacts(@Req() req: any) { return this.users.listContacts(req.user?.id) }

  @Post('contacts') addContact(@Req() req: any, @Body() dto: AddContactDto) {
    return this.users.addContact(req.user?.id, dto.contactId)
  }

  @Delete('contacts/:id') removeContact(@Req() req: any, @Param('id') id: string) { return this.users.removeContact(req.user?.id, id) }

  @Patch('me/dnd') toggleDnd(@Req() req: any, @Body() dto: { dnd?: boolean }) {
    return this.users.toggleDnd(req.user?.id, Boolean(dto?.dnd))
  }

  @Get('me/settings') async getSettings(@Req() req: any) {
    const user = await this.users.findById(req.user?.id)
    return { settings: user?.settings }
  }

  @Patch('me/settings') async updateSettings(@Req() req: any, @Body() dto: any) {
    return this.users.updateSettings(req.user?.id, dto)
  }

  @Patch('me/e2e-key') async updateE2eKey(@Req() req: any, @Body() dto: E2eKeyDto) {
    await this.users.updateMe(req.user?.id, { e2ePublicKey: dto.e2ePublicKey })
    const user = await this.users.findById(req.user?.id)
    return { e2ePublicKey: user?.e2ePublicKey }
  }

  @Get(':id/e2e-key') async e2eKey(@Param('id') id: string, @Req() req: any) {
    const user = await this.users.findById(id)
    if (!user) return { e2ePublicKey: null }
    return { e2ePublicKey: user.e2ePublicKey }
  }

  @Get('blocked') blocked(@Req() req: any) { return this.users.listBlocked(req.user?.id) }

  @Post('block/:id') block(@Req() req: any, @Param('id') id: string) { return this.users.blockUser(req.user?.id, id) }

  @Delete('block/:id') unblock(@Req() req: any, @Param('id') id: string) { return this.users.unblockUser(req.user?.id, id) }
}
