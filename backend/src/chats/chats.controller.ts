import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common'
import { ArrayMaxSize, IsArray, IsOptional, IsString, Length } from 'class-validator'
import { ChatsService } from './chats.service'

class PrivateDto { @IsString() @Length(1, 50) login: string }
class GroupDto {
  @IsOptional() @IsString() @Length(0, 100) title: string
  @IsOptional() @IsArray() @ArrayMaxSize(256) @IsString({ each: true }) @Length(36, 36, { each: true }) memberIds: string[]
}
class AddMemberDto { @IsString() @Length(36, 36) userId: string }

@Controller('chats')
export class ChatsController {
  constructor(private chats: ChatsService) {}

  @Get() list(@Req() req: any) { return this.chats.listForUser(req.user?.id) }

  @Get('saved') saved(@Req() req: any) { return this.chats.savedChatId(req.user?.id).then(id => ({ id })) }

  @Get(':id') detail(@Param('id') id: string, @Req() req: any) { return this.chats.detail(id, req.user?.id) }

  @Post('private') @HttpCode(HttpStatus.OK) privateChat(@Req() req: any, @Body() dto: PrivateDto) { return this.chats.privateChat(req.user?.id, dto.login) }

  @Post('group') @HttpCode(HttpStatus.OK) group(@Req() req: any, @Body() dto: GroupDto) { return this.chats.groupChat(req.user?.id, dto.memberIds || [], dto.title) }

  @Post(':id/members') @HttpCode(HttpStatus.OK) addMember(@Param('id') id: string, @Req() req: any, @Body() dto: AddMemberDto) {
    return this.chats.addMember(id, req.user?.id, dto.userId)
  }

  @Delete(':id/members/:userId') removeMember(@Param('id') id: string, @Param('userId') userId: string, @Req() req: any) {
    return this.chats.removeMember(id, req.user?.id, userId)
  }
}
