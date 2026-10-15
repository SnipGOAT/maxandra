import { Controller, Get } from '@nestjs/common'
import { DataSource } from 'typeorm'
import { InjectDataSource } from '@nestjs/typeorm'

@Controller('health')
export class HealthController {
  constructor(@InjectDataSource() private dataSource: DataSource) {}

  @Get()
  async check() {
    const checks = {
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      database: 'unknown' as 'ok' | 'error' | 'unknown',
      memory: process.memoryUsage(),
    }

    try {
      await this.dataSource.query('SELECT 1')
      checks.database = 'ok'
    } catch {
      checks.database = 'error'
      checks.status = 'degraded'
    }

    return checks
  }

  @Get('live')
  live() {
    return { status: 'ok', timestamp: new Date().toISOString() }
  }

  @Get('ready')
  async ready() {
    try {
      await this.dataSource.query('SELECT 1')
      return { status: 'ok', timestamp: new Date().toISOString() }
    } catch {
      return { status: 'error', timestamp: new Date().toISOString() }
    }
  }
}