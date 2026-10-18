/**
 * IndexedDB helper for offline message queue (shared between page and service worker).
 * localStorage is not accessible in the service worker context, so we use IndexedDB.
 */
const DB_NAME = 'maxandra-offline'
const STORE_NAME = 'outbox'
const PENDING_KEY = 'pending_messages'
const SHARE_DB_NAME = 'maxandra-share'
const SHARE_STORE_NAME = 'shares'
const SHARE_KEY = 'pending_share'

let db: IDBDatabase | null = null
let openPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (db) return Promise.resolve(db)
  if (openPromise) return openPromise
  openPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const database = req.result
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME)
      }
    }
    req.onsuccess = () => {
      db = req.result
      openPromise = null
      resolve(db)
    }
    req.onerror = () => {
      openPromise = null
      reject(req.error)
    }
  })
  return openPromise
}

export interface PendingMessage {
  chatId: string
  senderId: string
  text: string | null
  ciphertext?: string | null
  iv?: string | null
  attachments?: string[]
  type?: string
  media?: any
  replyToMessageId?: string
  scheduledAt?: string
  forwardToMessageId?: string
  expiresAt?: string
  tmpId: string
  createdAt: string
}

export async function getPendingMessages(): Promise<PendingMessage[]> {
  const database = await openDb()
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_NAME, 'readonly')
    const store = tx.objectStore(STORE_NAME)
    const req = store.get(PENDING_KEY)
    req.onsuccess = () => resolve((req.result || []) as PendingMessage[])
    req.onerror = () => reject(req.error)
  })
}

export async function addPendingMessage(msg: PendingMessage): Promise<void> {
  const database = await openDb()
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const getReq = store.get(PENDING_KEY)
    getReq.onsuccess = () => {
      const current: PendingMessage[] = getReq.result || []
      const filtered = current.filter(m => m.tmpId !== msg.tmpId)
      filtered.push(msg)
      const putReq = store.put(filtered, PENDING_KEY)
      putReq.onsuccess = () => resolve()
      putReq.onerror = () => reject(putReq.error)
    }
    getReq.onerror = () => reject(getReq.error)
  })
}

export async function removePendingMessage(tmpId: string): Promise<void> {
  const database = await openDb()
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const getReq = store.get(PENDING_KEY)
    getReq.onsuccess = () => {
      const current: PendingMessage[] = getReq.result || []
      const updated = current.filter(m => m.tmpId !== tmpId)
      const putReq = store.put(updated, PENDING_KEY)
      putReq.onsuccess = () => resolve()
      putReq.onerror = () => reject(putReq.error)
    }
    getReq.onerror = () => reject(getReq.error)
  })
}

export async function clearPendingMessages(): Promise<void> {
  const database = await openDb()
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const req = store.clear()
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
  })
}

export interface SharedFile {
  name: string
  type: string
  size: number
  base64: string
}

export interface SharedContent {
  title: string
  text: string
  url: string
  files: SharedFile[]
}

let shareDb: IDBDatabase | null = null
let shareOpenPromise: Promise<IDBDatabase> | null = null

function openShareDb(): Promise<IDBDatabase> {
  if (shareDb) return Promise.resolve(shareDb)
  if (shareOpenPromise) return shareOpenPromise
  shareOpenPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(SHARE_DB_NAME, 1)
    req.onupgradeneeded = () => {
      const database = req.result
      if (!database.objectStoreNames.contains(SHARE_STORE_NAME)) {
        database.createObjectStore(SHARE_STORE_NAME)
      }
    }
    req.onsuccess = () => {
      shareDb = req.result
      shareOpenPromise = null
      resolve(shareDb)
    }
    req.onerror = () => {
      shareOpenPromise = null
      reject(req.error)
    }
  })
  return shareOpenPromise
}

export async function getSharedContent(): Promise<SharedContent | null> {
  try {
    const database = await openShareDb()
    return new Promise((resolve) => {
      const tx = database.transaction(SHARE_STORE_NAME, 'readonly')
      const store = tx.objectStore(SHARE_STORE_NAME)
      const req = store.get(SHARE_KEY)
      req.onsuccess = () => resolve((req.result || null) as SharedContent | null)
      req.onerror = () => resolve(null)
    })
  } catch {
    return null
  }
}

export async function clearSharedContent(): Promise<void> {
  try {
    const database = await openShareDb()
    await new Promise<void>((resolve) => {
      const tx = database.transaction(SHARE_STORE_NAME, 'readwrite')
      const store = tx.objectStore(SHARE_STORE_NAME)
      const req = store.delete(SHARE_KEY)
      req.onsuccess = () => resolve()
      req.onerror = () => resolve()
    })
  } catch { void 0 }
}
