let CACHE = 'maxandra-v2'
const LOGOS = [
  '/logos/cyan-256.webp', '/logos/cyan-512.webp',
  '/logos/violet-256.webp', '/logos/violet-512.webp',
  '/logos/mint-256.webp', '/logos/mint-512.webp',
  '/logos/amber-256.webp', '/logos/amber-512.webp',
]
const ASSETS = ['/', '/index.html', '/logo.png', ...LOGOS]

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS).catch(() => {})))
  self.skipWaiting()
})

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))))
  self.clients.claim()
})

self.addEventListener('push', (e) => {
  let data = {}
  try { data = e.data?.json() || {} } catch { try { data = { body: e.data?.text() } } catch {} }
  e.waitUntil(self.registration.showNotification(data.title || 'MAXandra', {
    body: data.body || '',
    icon: '/logo.png',
    badge: '/logo.png',
    tag: data.tag || 'maxandra',
    data: { chatId: data.chatId },
  }))
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const chatId = e.notification?.data?.chatId
  const url = chatId ? `/chats/${chatId}` : '/chats'
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const existing = list.find((c) => c.url.includes(self.location.origin) && 'focus' in c)
    if (existing) { existing.focus(); existing.navigate?.(url); return }
    return self.clients['openWindow'](url)
  }))
})

/**
 * IndexedDB helper — localStorage is not available in the service worker context,
 * so the offline message queue is shared via IndexedDB with the page script.
 */
var OFFLINE_DB = 'maxandra-offline'
var OFFLINE_STORE = 'outbox'
var PENDING_KEY = 'pending_messages'
var SHARE_DB = 'maxandra-share'
var SHARE_STORE = 'shares'
var SHARE_KEY = 'pending_share'

function openOfflineDb() {
  return new Promise(function (resolve, reject) {
    var req = indexedDB.open(OFFLINE_DB, 1)
    req.onupgradeneeded = function () {
      var db = req.result
      if (!db.objectStoreNames.contains(OFFLINE_STORE)) {
        db.createObjectStore(OFFLINE_STORE)
      }
    }
    req.onsuccess = function () { resolve(req.result) }
    req.onerror = function () { reject(req.error) }
  })
}

function openShareDb() {
  return new Promise(function (resolve, reject) {
    var req = indexedDB.open(SHARE_DB, 1)
    req.onupgradeneeded = function () {
      var db = req.result
      if (!db.objectStoreNames.contains(SHARE_STORE)) {
        db.createObjectStore(SHARE_STORE)
      }
    }
    req.onsuccess = function () { resolve(req.result) }
    req.onerror = function () { reject(req.error) }
  })
}

function readShare() {
  return openShareDb().then(function (db) {
    return new Promise(function (resolve) {
      var tx = db.transaction(SHARE_STORE, 'readonly')
      var store = tx.objectStore(SHARE_STORE)
      var req = store.get(SHARE_KEY)
      req.onsuccess = function () { resolve(req.result || null) }
      req.onerror = function () { resolve(null) }
    })
  }).catch(function () { return null })
}

function clearShare() {
  return openShareDb().then(function (db) {
    return new Promise(function (resolve) {
      var tx = db.transaction(SHARE_STORE, 'readwrite')
      var store = tx.objectStore(SHARE_STORE)
      var req = store.delete(SHARE_KEY)
      req.onsuccess = function () { resolve() }
      req.onerror = function () { resolve() }
    })
  }).catch(function () {})
}

function readToken() {
  try {
    return localStorage.getItem('maxandra.access') || localStorage.getItem('maxandra.refresh') || null
  } catch (e) { return null }
}

function readAccessToken() {
  try {
    return localStorage.getItem('maxandra.access') || null
  } catch (e) { return null }
}

function getPendingMessages() {
  return openOfflineDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(OFFLINE_STORE, 'readonly')
      var store = tx.objectStore(OFFLINE_STORE)
      var req = store.get(OFFLINE_KEY)
      req.onsuccess = function () { resolve(req.result || []) }
      req.onerror = function () { reject(req.error) }
    })
  }).catch(function () { return [] })
}

function clearPendingMessages() {
  return openOfflineDb().then(function (db) {
    return new Promise(function (resolve) {
      var tx = db.transaction(OFFLINE_STORE, 'readwrite')
      var store = tx.objectStore(OFFLINE_STORE)
      var req = store.put([], OFFLINE_KEY)
      req.onsuccess = function () { resolve() }
      req.onerror = function () { resolve() }
    })
  }).catch(function () {})
}

function removePendingMessage(tmpId) {
  return openOfflineDb().then(function (db) {
    return new Promise(function (resolve) {
      var tx = db.transaction(OFFLINE_STORE, 'readwrite')
      var store = tx.objectStore(OFFLINE_STORE)
      var req = store.get(OFFLINE_KEY)
      req.onsuccess = function () {
        var current = req.result || []
        var updated = current.filter(function (m) { return m.tmpId !== tmpId })
        var putReq = store.put(updated, OFFLINE_KEY)
        putReq.onsuccess = function () { resolve() }
        putReq.onerror = function () { resolve() }
      }
    })
  }).catch(function () {})
}

self.addEventListener('sync', function (event) {
  if (event.tag === 'maxandra-sync-messages') {
    event.waitUntil(
      (async function () {
        var BASE = (self.location.origin || '').replace(/\/$/, '')
        var token = readAccessToken()
        if (!token) { await clearPendingMessages(); return }

        var messages = await getPendingMessages()
        if (!messages.length) return

        var sent = []
        for (var i = 0; i < messages.length; i++) {
          var msg = messages[i]
          try {
            var res = await fetch(BASE + '/api/chats/' + msg.chatId + '/messages', {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'authorization': 'Bearer ' + token,
              },
              body: JSON.stringify({
                text: msg.text,
                attachments: msg.attachments,
                type: msg.type || 'text',
                media: msg.media || null,
                replyToMessageId: msg.replyToMessageId,
                scheduledAt: msg.scheduledAt,
                forwardToMessageId: msg.forwardToMessageId,
                expiresAt: msg.expiresAt,
                ciphertext: msg.ciphertext || null,
                iv: msg.iv || null,
              }),
            })
            if (res.ok) {
              sent.push(msg.tmpId)
              await removePendingMessage(msg.tmpId)
            } else {
              if (res.status === 401) { await clearPendingMessages(); return }
              break
            }
          } catch (err) {
            break
          }
        }

        // Уведомляем открытые вкладки о доставленных сообщениях
        var clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
        for (var j = 0; j < clients.length; j++) {
          clients[j].postMessage({ type: 'maxandra:sync-sent', sent: sent })
        }
      })()
    )
  }
})

self.addEventListener('message', function (event) {
  try {
    var data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data
    if (data && data.type === 'maxandra:clear-offline-messages') {
      clearPendingMessages()
      event.waitUntil(Promise.resolve())
    }
  } catch (e) { void 0 }
})

/**
 * Web Share Target API: перехват POST /share от OS, сохранение FormData в IndexedDB,
 * редирект на GET /share?sharing=true для загрузки вкладки.
 */
self.addEventListener('fetch', function (event) {
  var url = new URL(event.request.url)
  if (url.pathname === '/share' && event.request.method === 'POST') {
    event.respondWith(
      (async function () {
        var formData
        try { formData = await event.request.formData() } catch { formData = null }
        if (formData) {
          var share = {
            title: formData.get('title') || '',
            text: formData.get('text') || '',
            url: formData.get('url') || '',
            files: [],
          }
          try {
            var fileEntries = formData.getAll('files')
            for (var i = 0; i < fileEntries.length; i++) {
              var entry = fileEntries[i]
              if (entry && typeof entry.arrayBuffer === 'function') {
                var buf = await entry.arrayBuffer()
                var fileObj = await entry.slice(0, entry.size).text().catch(function () { return '' })
                share.files.push({
                  name: entry.name || 'file',
                  type: entry.type || '',
                  size: entry.size || buf.byteLength,
                  base64: buf ? btoa(String.fromCharCode.apply(null, new Uint8Array(buf))) : '',
                })
              } else {
                share.files.push({
                  name: entry ? entry.name || 'file' : 'file',
                  type: entry ? (entry.type || '') : '',
                  size: entry ? (entry.size || 0) : 0,
                  base64: '',
                })
              }
            }
          } catch (e) { void 0 }
          try {
            var db = await openShareDb()
            var tx = db.transaction(SHARE_STORE, 'readwrite')
            tx.objectStore(SHARE_STORE).put(share, SHARE_KEY)
            await tx.complete || Promise.resolve(tx.complete)
          } catch (e) { void 0 }
        }
        return Response.redirect(self.location.origin + '/share?sharing=true', 303)
      })()
    )
  }
})
