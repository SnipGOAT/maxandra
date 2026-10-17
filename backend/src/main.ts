import { ValidationPipe } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
require('dotenv').config({ path: ['.env', '../.env'] })
import { AppModule } from './app.module'
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter'

// Секреты — только через env. Хардкодированные дефолты запрещены: они делают
// production-эквивалентным любой запуск без настроек и открывают подмену токенов.
function requireSecret(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`${name} is required but not set`)
  return v
}

async function bootstrap() {
  requireSecret('JWT_SECRET')
  requireSecret('TWO_FACTOR_SECRET_KEY')
  const expressJson = require('express').json
  const expressUrlencoded = require('express').urlencoded
  const jwt = require('jsonwebtoken')
  const app = await NestFactory.create(AppModule, { bodyParser: false, logger: ['error', 'warn'] })
  // Битый JSON и превышение лимита должны отдавать 400/413, а не 500 Internal server error
  const bodyError = (err: any, _req: any, res: any, next: any) => {
    if (res.headersSent) return next(err)
    if (err?.type === 'entity.too.large') { res.status(413).json({ statusCode: 413, message: 'Тело запроса слишком большое', error: 'Payload Too Large' }); return }
    if (err?.type === 'encoding.unsupported') { res.status(415).json({ statusCode: 415, message: 'Неподдерживаемая кодировка', error: 'Unsupported Media Type' }); return }
    if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) { res.status(400).json({ statusCode: 400, message: 'Некорректный JSON', error: 'Bad Request' }); return }
    res.status(400).json({ statusCode: 400, message: err?.message || 'Некорректный запрос', error: 'Bad Request' })
  }
  // Дешёвая проверка ДО парсинга тела: иначе неавторизованный клиент заставляет
  // сервер буферизовать 140 МБ, прежде чем guard вернёт 401. Проверяем подпись токена,
  // а не только его форму: иначе precheck обходится строкой `Bearer aaa.bbb.ccc`.
  // JWT_SECRET здесь берётся из того же env, что и guard (app.module.ts) — иначе
  // предпроверка и guard расходились бы в понимании «авторизован».
  const JWT_SHAPE = /^Bearer\s+[\w-]+\.[\w-]+\.[\w-]+$/
  // Тот же секрет и фоллбек, что у guard (app.module.ts) — иначе предпроверка
  // и guard расходились бы в понимании «авторизован» при незаданном JWT_SECRET.
  const uploadSecret = process.env.JWT_SECRET
  const tokenIsValid = (header: string): boolean => {
    const token = header.replace(/^Bearer\s+/i, '')
    try {
      // алгоритм закреплён: guard подписывает HS256, и precheck не должен
      // зависеть от умолчаний библиотеки при смене формата секрета
      jwt.verify(token, uploadSecret, { algorithms: ['HS256'] })
      return true
    } catch { return false }
  }
  const requireAuthHeader = (req: any, res: any, next: any) => {
    if (req.method !== 'POST') { next(); return }
    const header = req.headers?.authorization
    if (typeof header !== 'string' || !JWT_SHAPE.test(header) || !tokenIsValid(header)) {
      res.status(401).json({ statusCode: 401, message: 'Требуется авторизация', error: 'Unauthorized' })
      return
    }
    next()
  }
  // Крупный парсер монтируем только для POST: у GET/HEAD тел нет, а парсер JSON
  // читал бы тело любого метода — это и был обход precheck.
  const bigJson = (limit: string) => (req: any, res: any, next: any) => {
    if (req.method !== 'POST') { next(); return }
    expressJson({ limit })(req, res, next)
  }
  // Общий парсер тоже не должен разбирать тела у методов без тела
  const jsonFor = (limit: string) => (req: any, res: any, next: any) => {
    if (req.method === 'GET' || req.method === 'HEAD') { next(); return }
    expressJson({ limit })(req, res, next)
  }
  // CORS поднимаем до медиа-маршрутов, чтобы preflight обрабатывался штатным middleware
  app.enableCors({ origin: true, credentials: true })
  // Крупные вложения уходят base64 в JSON — отдельные лимиты на медиа-маршруты:
  // фото 8 МБ, аудио 32 МБ (~44 МБ base64), видео 32 МБ (~44 МБ base64), файлы 100 МБ.
  app.use('/api/media/upload', requireAuthHeader, bigJson('12mb'), bodyError)
  app.use('/api/media/audio', requireAuthHeader, bigJson('48mb'), bodyError)
  app.use('/api/media/video', requireAuthHeader, bigJson('48mb'), bodyError)
  app.use('/api/media/file', requireAuthHeader, bigJson('140mb'), bodyError)
  app.use(jsonFor('12mb'), bodyError)
  app.use(expressUrlencoded({ limit: '1mb', extended: true }), bodyError)
  app.setGlobalPrefix('api')
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }))
  app.useGlobalFilters(new AllExceptionsFilter())
  app.enableShutdownHooks()
  const port = process.env.PORT || 3000
  // Слушаем на :: (IPv6 any). На Linux с dual-stack сокетами это принимает
  // и IPv6 ([::1]:3000), и IPv4 (127.0.0.1:3000) соединения, поэтому nginx
  // может проксировать и на localhost, и на [::1] без Connection refused.
  await app.listen(port, '::')
  console.log(`MAXandra backend listening on [::]:${port}`)
}
bootstrap()
