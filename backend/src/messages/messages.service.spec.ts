import { BadRequestException } from '@nestjs/common'
import { MessagesService } from './messages.service'

describe('MessagesService', () => {
  const service = new MessagesService(
    { findOne: jest.fn(), create: jest.fn(), save: jest.fn(), update: jest.fn() } as any,
    {} as any,
    {} as any,
    { assertMember: jest.fn().mockResolvedValue(undefined), memberIds: jest.fn().mockResolvedValue([]) } as any,
    { assertCanMessage: jest.fn().mockResolvedValue(undefined) } as any,
  )

  it('rejects invalid self-destruct dates', async () => {
    await expect(service.setExpireAt('message', 'user', new Date(Date.now() - 1000).toISOString())).rejects.toBeInstanceOf(Error)
  })

  it('rejects empty non-forward messages', async () => {
    await expect(service.send('chat', 'user', '')).rejects.toBeInstanceOf(Error)
  })
})
