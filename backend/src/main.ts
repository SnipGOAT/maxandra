import { ValidationPipe } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
require('dotenv').config({ path: ['.env', '../.env'] })
import { AppModule } from './app.module'
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter'

async function bootstrap() {
  const expressJson = require('express').json
  const expressUrlencoded = require('express').urlencoded
  const app = await NestFactory.create(AppModule, { bodyParser: false, logger: ['error', 'warn'] })
  // Битый JSON и превышение лимита должны отдавать 400/413, а не 500 Internal server error
  const bodyError = (err: any, _req: any, res: any, next: any) => {
    if (res.headersSent) return next(err)
    if (err?.type === 'entity.too.large') { res.status(413).json({ statusCode: 413, message: 'Тело запроса слишком большое', error: 'Payload Too Large' }); return }
    if (err?.type === 'encoding.unsupported') { res.status(415).json({ statusCode: 415, message: 'Неподдерживаемая кодировка', error: 'Unsupported Media Type' }); return }
    if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) { res.status(400).json({ statusCode: 400, message: 'Некорректный JSON', error: 'Bad Request' }); return }
    res.status(400).json({ statusCode: 400, message: err?.message || 'Некорректный запрос', error: 'Bad Request' })
  }
  // Видеосообщения уходят base64 в JSON — сначала парсер с большим лимитом только для /media/video,
  // затем общий лимит для остальных маршрутов (фото 8 МБ + ~33% inflation base64).
  app.use('/api/media/video', expressJson({ limit: '40mb' }), bodyError)
  app.use(expressJson({ limit: '12mb' }), bodyError)
  app.use(expressUrlencoded({ limit: '1mb', extended: true }), bodyError)
  app.setGlobalPrefix('api')
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }))
  app.useGlobalFilters(new AllExceptionsFilter())
  app.enableCors({ origin: true, credentials: true })
  app.enableShutdownHooks()
  const port = process.env.PORT || 3000
  await app.listen(port, '0.0.0.0')
  console.log(`MAXandra backend listening on ${port}`)
}
bootstrap()
