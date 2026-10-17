import * as fs from 'fs'

// Ленивая загрузка: process.env может не быть заполнен на момент импорта модуля
// (main.ts вызывает dotenv.config() позже), поэтому читаем credential при первом
// реальном использовании и кэшируем. Ошибки парсинга логируем, но не падаем —
// FCM опционален, web-push (VAPID) работает автономно.
function loadCredential(): any {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_B64) {
    const b64 = process.env.FIREBASE_SERVICE_ACCOUNT_B64.trim().replace(/\s+/g, '')
    const json = Buffer.from(b64, 'base64').toString('utf8')
    if (!json.startsWith('{')) throw new Error('FIREBASE_SERVICE_ACCOUNT_B64 is not valid base64 JSON')
    return JSON.parse(json)
  }
  if (process.env.FIREBASE_SERVICE_ACCOUNT_PATH && fs.existsSync(process.env.FIREBASE_SERVICE_ACCOUNT_PATH)) {
    return JSON.parse(fs.readFileSync(process.env.FIREBASE_SERVICE_ACCOUNT_PATH, 'utf8'))
  }
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT.trim()
    try { return JSON.parse(raw) } catch { return JSON.parse(raw.replace(/\\n/g, '\n')) }
  }
  return null
}

let admin: any = null
try { admin = require('firebase-admin') } catch { void 0 }

let credential: any | null = null
let credentialError: string | null = null

export function isFirebaseReady(): boolean {
  if (!admin) return false
  if (credentialError) return false
  if (credential === null) {
    try { credential = loadCredential() } catch (e: any) {
      credentialError = (e as any)?.message || String(e)
      console.error('FIREBASE_SERVICE_ACCOUNT parse error:', credentialError)
      return false
    }
  }
  return Boolean(credential)
}

export function getFirebase() {
  if (!admin) return null
  if (credentialError) return null
  if (credential === null) {
    try { credential = loadCredential() } catch (e: any) {
      credentialError = (e as any)?.message || String(e)
      console.error('FIREBASE_SERVICE_ACCOUNT parse error:', credentialError)
      return null
    }
  }
  if (!credential) {
    console.warn('Firebase not configured: set FIREBASE_SERVICE_ACCOUNT_B64 / _PATH / _JSON to enable FCM push')
    return null
  }
  if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(credential) })
  return admin
}