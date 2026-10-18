import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, Req } from '@nestjs/common'
import { ArrayMaxSize, IsArray, IsOptional, IsString, Length, Matches } from 'class-validator'
import { ChatsService } from './chats.service'

class PrivateDto { @IsString() @Length(1, 50) login: string }
class GroupDto {
  @IsOptional() @IsString() @Length(0, 100) title: string
  @IsOptional() @IsArray() @ArrayMaxSize(256) @IsString({ each: true }) @Length(36, 36, { each: true }) memberIds: string[]
}
class UpdateGroupDto {
  @IsOptional() @IsString() @Length(0, 100) title: string
  @IsOptional() @IsString() @Length(0, 500) description: string
  @IsOptional() @IsString() @Matches(/^(\/api\/media\/[\w.-]{1,120})?$/, { message: 'Некорректная ссылка на аватар' }) avatarUrl: string
}
class ChannelDto {
  @IsOptional() @IsString() @Length(0, 100) title: string
  @IsOptional() isPrivate: boolean
}
class InviteTokenDto { @IsString() chatId: string }
class JoinInviteDto { @IsString() token: string }

class AddMemberDto { @IsString() @Length(36, 36) userId: string }

@Controller('chats')
export class ChatsController {
  constructor(private chats: ChatsService) {}

  @Get() list(@Req() req: any) { return this.chats.listForUser(req.user?.id) }

  @Get('saved') saved(@Req() req: any) { return this.chats.savedChatId(req.user?.id).then(id => ({ id })) }

  @Get(':id') detail(@Param('id') id: string, @Req() req: any) { return this.chats.detail(id, req.user?.id) }

  @Post('private') @HttpCode(HttpStatus.OK) privateChat(@Req() req: any, @Body() dto: PrivateDto) { return this.chats.privateChat(req.user?.id, dto.login) }

  @Post('group') @HttpCode(HttpStatus.OK) group(@Req() req: any, @Body() dto: GroupDto) { return this.chats.groupChat(req.user?.id, dto.memberIds || [], dto.title) }

  @Post('channel') @HttpCode(HttpStatus.OK) channel(@Req() req: any, @Body() dto: ChannelDto) { return this.chats.channelChat(req.user?.id, dto.title, dto.isPrivate) }

  @Patch(':id') updateGroup(@Param('id') id: string, @Req() req: any, @Body() dto: UpdateGroupDto) { return this.chats.updateChat(id, req.user?.id, dto) }

  @Post(':id/members') @HttpCode(HttpStatus.OK) addMember(@Param('id') id: string, @Req() req: any, @Body() dto: AddMemberDto) {
    return this.chats.addMember(id, req.user?.id, dto.userId)
  }

  @Delete(':id/members/:userId') removeMember(@Param('id') id: string, @Param('userId') userId: string, @Req() req: any) {
    return this.chats.removeMember(id, req.user?.id, userId)
  }

  @Post(':id/archive') @HttpCode(HttpStatus.OK) archive(@Param('id') id: string, @Req() req: any) {
    return this.chats.archiveChat(id, req.user?.id)
  }

  @Delete(':id/archive') @HttpCode(HttpStatus.OK) unarchive(@Param('id') id: string, @Req() req: any) {
    return this.chats.unarchiveChat(id, req.user?.id)
  }

  @Post(':id/mute') @HttpCode(HttpStatus.OK) mute(@Param('id') id: string, @Req() req: any, @Body() dto: { durationMs: number }) {
    return this.chats.muteChat(id, req.user?.id, Number(dto?.durationMs))
  }

  @Patch(':id/autodelete') @HttpCode(HttpStatus.OK) autoDelete(@Param('id') id: string, @Req() req: any, @Body() dto: { seconds?: number }) {
    return this.chats.setAutoDelete(id, req.user?.id, dto?.seconds === undefined ? null : Number(dto.seconds))
  }

  @Post('channel/invite-token') @HttpCode(HttpStatus.OK) inviteToken(@Body() dto: InviteTokenDto, @Req() req: any) {
    return this.chats.generateInviteToken(dto.chatId, req.user?.id).then(token => ({ token }))
  }

  @Post('channel/join-by-invite') @HttpCode(HttpStatus.OK) joinByInvite(@Req() req: any, @Body() dto: JoinInviteDto) {
    return this.chats.joinByInvite(dto.token, req.user?.id)
  }

  @Post('secret') @HttpCode(HttpStatus.OK) secretChat(@Req() req: any, @Body() dto: { memberId: string }) {
    return this.chats.secretChat(req.user?.id, dto.memberId)
  }

  @Get(':id/pinned') pinned(@Param('id') id: string, @Req() req: any) {
    return this.chats.getPinned(id, req.user?.id)
  }

  @Get(':id/export') exportChat(@Param('id') id: string, @Req() req: any, @Query('format') format: string) {
    return this.chats.exportChat(id, req.user?.id, format || 'json')
  }

  @Post(':id/pinned/:messageId') @HttpCode(HttpStatus.OK) pin(@Param('id') id: string, @Param('messageId') messageId: string, @Req() req: any) {
    return this.chats.pinMessage(id, req.user?.id, messageId)
  }

  @Delete(':id/pinned/:messageId') @HttpCode(HttpStatus.OK) unpin(@Param('id') id: string, @Param('messageId') messageId: string, @Req() req: any) {
    return this.chats.unpinMessage(id, req.user?.id, messageId)
  }
}
