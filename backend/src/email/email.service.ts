import { Injectable, Logger } from '@nestjs/common'
import * as nodemailer from 'nodemailer'

@Injectable()
export class EmailService {
  private transporter: nodemailer.Transporter | null = null
  private log = new Logger('EmailService')
  get enabled(): boolean { return Boolean(this.transporter) }

  onModuleInit() {
    const { MAIL_HOST, MAIL_PORT, MAIL_USER, MAIL_PASS } = process.env
    if (MAIL_HOST && MAIL_PORT) {
      this.transporter = nodemailer.createTransport({
        host: MAIL_HOST,
        port: Number(MAIL_PORT),
        secure: Number(MAIL_PORT) === 465,
        auth: MAIL_USER ? { user: MAIL_USER, pass: MAIL_PASS } : undefined,
      })
      this.log.log('SMTP transport ready')
    } else {
      this.log.warn('SMTP not configured — emails are logged only')
    }
  }

  private async send(to: string, subject: string, html: string) {
    if (!this.transporter) {
      this.log.log(`[DEV EMAIL] SMTP not configured — to=${to} subject=${subject}`)
      return
    }
    await this.transporter.sendMail({ from: process.env.MAIL_FROM || 'MAXandra <no-reply@maxandra.local>', to, subject, html })
  }

  async sendSafe(to: string, subject: string, html: string) {
    try { await this.send(to, subject, html) }
    catch (e: any) { this.log.error(`SMTP send failed: ${e?.code || e?.responseCode || ''} ${e?.message}`) }
  }

  async send2faResetSafe(to: string, link: string) {
    try { await this.send2faReset(to, link) }
    catch (e: any) { this.log.error(`SMTP send failed (2fa reset): ${e?.code || e?.responseCode || ''} ${e?.message}`) }
  }

  async send2faReset(to: string, link: string) {
    return this.send(to, 'MAXandra — сброс двухфакторной аутентификации',
      `<div style="font-family:sans-serif;padding:24px">
        <h2>Сброс 2FA в MAXandra</h2>
        <p>Вы запросили отключение двухфакторной аутентификации. Перейдите по ссылке (действительна 15 минут):</p>
        <p><a href="${link}" style="display:inline-block;padding:12px 24px;background:#5b8cff;color:#fff;border-radius:12px;text-decoration:none">Отключить 2FA</a></p>
        <p style="color:#888">Если вы не запрашивали сброс, проигнорируйте письмо.</p>
      </div>`)
  }
}
