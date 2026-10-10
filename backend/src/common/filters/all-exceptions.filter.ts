import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common'

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private log = new Logger('Exceptions')

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp()
    const res = ctx.getResponse()
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR
    const raw = exception instanceof HttpException ? exception.getResponse() : { message: 'Internal server error' }
    const body: any = typeof raw === 'string' ? { message: raw } : raw
    const message = typeof body === 'string' ? body : (body.message || 'Error')
    if (status >= 500) {
      // 500-е не должны проходить молча: без лога диагностировать продакшен невозможно
      this.log.error(`${(exception as any)?.message || exception}`, (exception as any)?.stack)
    }
    res.status(status).json({ statusCode: status, message, error: body })
  }
}
