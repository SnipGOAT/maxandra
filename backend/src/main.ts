import { ValidationPipe } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
require('dotenv').config({ path: ['.env', '../.env'] })
import { AppModule } from './app.module'
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter'

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn'] })
  app.setGlobalPrefix('api')
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }))
  app.useGlobalFilters(new AllExceptionsFilter())
  app.enableCors({ origin: true, credentials: true })
  const port = process.env.PORT || 3000
  await app.listen(port, '0.0.0.0')
  console.log(`MAXandra backend listening on ${port}`)
}
bootstrap()
