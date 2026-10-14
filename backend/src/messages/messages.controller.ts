import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, Req } from '@nestjs/common'
import { ArrayMaxSize, IsArray, IsIn, IsObject, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator'
import { MessagesService } from './messages.service'

class SendDto {
  @IsString() @MaxLength(4000) text: string
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(128, { each: true }) attachments?: string[]
  @IsOptional() @IsIn(['text', 'video', 'voice', 'file', 'image']) type?: string
  @IsOptional() @IsObject() media?: any
}
class EditDto { @IsString() @MaxLength(4000) text: string }
class StatusDto { @IsIn(['read', 'delivered']) status: string }
class ReadDto { @IsOptional() @IsUUID() lastMessageId?: string }

@Controller()
export class MessagesController {
  constructor(private messages: MessagesService) {}

  @Get('chats/:id/messages') history(@Param('id') id: string, @Req() req: any, @Query('limit') limit: string, @Query('before') before: string, @Query('beforeSeq') beforeSeq: string) {
    return this.messages.history(id, req.user?.id, Number(limit) || 50, before, beforeSeq)
  }

  @Post('chats/:id/messages') send(@Param('id') id: string, @Req() req: any, @Body() dto: SendDto) {
    return this.messages.send(id, req.user?.id, dto.text, dto.attachments, dto.type, dto.media)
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
}
