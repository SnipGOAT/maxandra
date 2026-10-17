import { createCipheriv, createDecipheriv, randomBytes } from 'crypto'

const RAW_KEY = process.env.TWO_FACTOR_SECRET_KEY
if (!RAW_KEY) throw new Error('TWO_FACTOR_SECRET_KEY is required but not set')
const KEY = Buffer.from(RAW_KEY.padEnd(32, '0').slice(0, 32), 'utf8')

export function encrypt(text: string): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', KEY, iv)
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()])
  const tag = c.getAuthTag()
  return [iv.toString('base64'), tag.toString('base64'), enc.toString('base64')].join('.')
}

export function decrypt(payload: string): string {
  const [ivB, tagB, dataB] = payload.split('.')
  const d = createDecipheriv('aes-256-gcm', KEY, Buffer.from(ivB, 'base64'))
  d.setAuthTag(Buffer.from(tagB, 'base64'))
  return Buffer.concat([d.update(Buffer.from(dataB, 'base64')), d.final()]).toString('utf8')
}
