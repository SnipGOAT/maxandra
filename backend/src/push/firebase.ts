import * as fs from 'fs'

const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_PATH && fs.existsSync(process.env.FIREBASE_SERVICE_ACCOUNT_PATH)
  ? fs.readFileSync(process.env.FIREBASE_SERVICE_ACCOUNT_PATH, 'utf8')
  : process.env.FIREBASE_SERVICE_ACCOUNT) || ''

let credential: any = null
try { if (raw) credential = JSON.parse(raw) } catch { void 0 }

let admin: any = null
try { admin = require('firebase-admin') } catch { void 0 }

export const firebaseReady = Boolean(admin && credential)

export function getFirebase() {
  if (!firebaseReady) return null
  if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(credential) })
  return admin
}
