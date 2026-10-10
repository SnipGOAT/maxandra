import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req } from '@nestjs/common'
import { IsString, MaxLength } from 'class-validator'
import { MessagesService } from './messages.service'

class SendDto { @IsString() @MaxLength(4000) text: string; attachments?: string[] }
class EditDto { @IsString() @MaxLength(4000) text: string }
class StatusDto { @IsString() status: string }

@Controller()
export class MessagesController {
  constructor(private messages: MessagesService) {}

  @Get('chats/:id/messages') history(@Param('id') id: string, @Query('limit') limit: string, @Query('before') before: string) {
    return this.messages.history(id, Number(limit) || 50, before)
  }

  @Post('chats/:id/messages') send(@Param('id') id: string, @Req() req: any, @Body() dto: SendDto) {
    return this.messages.send(id, req.user?.id, dto.text, dto.attachments)
  }

  @Post('chats/:id/read') read(@Param('id') id: string, @Req() req: any) { return this.messages.markRead(id, req.user?.id) }

  @Patch('messages/:id/status') setStatus(@Param('id') id: string, @Req() req: any, @Body() dto: StatusDto) {
    return this.messages.setStatusByMessageId(id, req.user?.id, dto.status === 'read' ? 'read' : 'delivered')
  }

  @Patch('messages/:id') edit(@Param('id') id: string, @Req() req: any, @Body() dto: EditDto) { return this.messages.editByMessageId(id, req.user?.id, dto.text) }

  @Delete('messages/:id') remove(@Param('id') id: string, @Req() req: any, @Query('mode') mode: string) {
    return this.messages.removeByMessageId(id, req.user?.id, mode === 'all' ? 'all' : 'me')
  }
}
