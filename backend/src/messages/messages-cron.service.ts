import { Injectable, Logger } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { MessagesService } from './messages.service'

@Injectable()
export class MessagesCronService {
  private readonly logger = new Logger(MessagesCronService.name)

  constructor(private readonly messagesService: MessagesService) {}

  @Cron('*/10 * * * * *')
  async handleMaintenance() {
    await this.messagesService.processScheduled().catch(err =>
      this.logger.warn(`processScheduled failed: ${err?.message}`)
    )
    await this.messagesService.processAutoDelete().catch(err =>
      this.logger.warn(`processAutoDelete failed: ${err?.message}`)
    )
    await this.messagesService.processExpiredSecrets().catch(err =>
      this.logger.warn(`processExpiredSecrets failed: ${err?.message}`)
    )
  }
}
