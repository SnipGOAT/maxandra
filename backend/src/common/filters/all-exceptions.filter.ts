import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common'

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp()
    const res = ctx.getResponse()
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR
    const body: any = exception instanceof HttpException ? exception.getResponse() : { message: 'Internal server error' }
    const message = typeof body === 'string' ? body : body.message || 'Error'
    res.status(status).json({ statusCode: status, message, error: body })
  }
}
