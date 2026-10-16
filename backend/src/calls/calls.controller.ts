import { Body, Controller, Delete, Get, Param, Post, Req } from '@nestjs/common'
import { CallsService } from './calls.service'

@Controller('calls')
export class CallsController {
  constructor(private calls: CallsService) {}

  @Get() list(@Req() req: any) {
    return this.calls.list(req.user?.id)
  }

  @Post() create(@Req() req: any, @Body() dto: any) {
    return this.calls.create({ ...dto, callerId: req.user?.id })
  }

  @Post(':id/end') end(@Param('id') id: string, @Req() req: any) {
    return this.calls.end(id, req.user?.id)
  }
}
