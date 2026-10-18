import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, Req } from '@nestjs/common'
import { ArrayMaxSize, IsArray, IsIn, IsObject, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator'
import { MessagesService } from './messages.service'

class SendDto {
  @IsOptional() @IsString() @MaxLength(4000) text?: string
  @IsOptional() @IsString() ciphertext?: string
  @IsOptional() @IsString() iv?: string
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(128, { each: true }) attachments?: string[]
  @IsOptional() @IsIn(['text', 'video', 'voice', 'file', 'image', 'emoji']) type?: string
  @IsOptional() @IsObject() media?: any
  /** ID сообщения, на которое отвечаем (реплай). */
  @IsOptional() @IsUUID() replyToMessageId?: string
  /** ID исходного сообщения при пересылке (forward). */
  @IsOptional() @IsUUID() forwardToMessageId?: string
  /** Время отложенной отправки (ISO). Если в будущем — сообщение сохраняется со статусом «запланировано» и доставляется позже. */
  @IsOptional() @IsString() scheduledAt?: string
  /** Таймер самоликвидации (ISO). После истечения сообщение удаляется у всех. */
  @IsOptional() @IsString() expiresAt?: string
}
class EditDto { @IsString() @MaxLength(4000) text: string }
class StatusDto { @IsIn(['read', 'delivered']) status: string }
class ReadDto { @IsOptional() @IsUUID() lastMessageId?: string }
class ReactionDto { @IsString() @Length(1, 16) emoji: string }
class ExpireAtDto { @IsString() expiresAt: string }

@Controller()
export class MessagesController {
  constructor(private messages: MessagesService) {}

  @Get('chats/:id/messages') history(@Param('id') id: string, @Req() req: any, @Query('limit') limit: string, @Query('before') before: string, @Query('beforeSeq') beforeSeq: string) {
    return this.messages.history(id, req.user?.id, Number(limit) || 50, before, beforeSeq)
  }

  @Get('chats/:id/messages/search') search(@Param('id') id: string, @Req() req: any, @Query('q') q: string, @Query('limit') limit: string) {
    return this.messages.search(id, req.user?.id, q, Number(limit) || 50)
  }

  @Post('chats/:id/messages') send(@Param('id') id: string, @Req() req: any, @Body() dto: SendDto) {
    return this.messages.send(id, req.user?.id, dto.text, dto.ciphertext, dto.iv, dto.attachments, dto.type, dto.media, dto.replyToMessageId, dto.scheduledAt, dto.forwardToMessageId, dto.expiresAt)
  }

  @Post('chats/:id/read') @HttpCode(HttpStatus.OK) read(@Param('id') id: string, @Req() req: any, @Body() dto: ReadDto) {
    return this.messages.markRead(id, req.user?.id, dto?.lastMessageId)
  }

  @Get('chats/:id/unread') unread(@Param('id') id: string, @Req() req: any) {
    return this.messages.unreadCount(id, req.user?.id).then(count => ({ count }))
  }

  @Patch('messages/:id/status') setStatus(@Param('id') id: string, @Req() req: any, @Body() dto: StatusDto) {
    return this.messages.setStatusByMessageId(id, req.user?.id, dto.status === 'read' ? 'read' : 'delivered')
  }

  @Patch('messages/:id') edit(@Param('id') id: string, @Req() req: any, @Body() dto: EditDto) { return this.messages.editByMessageId(id, req.user?.id, dto.text) }

  @Delete('messages/:id') remove(@Param('id') id: string, @Req() req: any, @Query('mode') mode: string) {
    return this.messages.removeByMessageId(id, req.user?.id, mode === 'all' ? 'all' : 'me')
  }

  @Post('messages/:id/reaction') @HttpCode(HttpStatus.OK) reaction(@Param('id') id: string, @Req() req: any, @Body() dto: ReactionDto) {
    return this.messages.addReaction(id, req.user?.id, dto.emoji)
  }

  @Delete('messages/:id/reaction') @HttpCode(HttpStatus.OK) unReaction(@Param('id') id: string, @Req() req: any) {
    return this.messages.removeReaction(id, req.user?.id)
  }

  @Post('messages/:id/expire-at') @HttpCode(HttpStatus.OK) expireAt(@Param('id') id: string, @Req() req: any, @Body() dto: ExpireAtDto) {
    return this.messages.setExpireAt(id, req.user?.id, dto.expiresAt)
  }

  @Get('messages/scheduled') scheduled(@Req() req: any) {
    return this.messages.listScheduled(req.user?.id)
  }

  @Delete('messages/scheduled/:id') cancelScheduled(@Param('id') id: string, @Req() req: any) {
    return this.messages.cancelScheduled(id, req.user?.id)
  }
}
