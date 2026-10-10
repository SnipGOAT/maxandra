import * as fs from 'fs'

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

let credential: any = null
try { credential = loadCredential() } catch (e) { console.error('FIREBASE_SERVICE_ACCOUNT parse error:', (e as any)?.message) }

let admin: any = null
try { admin = require('firebase-admin') } catch { void 0 }

export const firebaseReady = Boolean(admin && credential)

export function getFirebase() {
  if (!firebaseReady) return null
  if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(credential) })
  return admin
}
