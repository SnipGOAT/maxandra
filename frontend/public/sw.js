let CACHE = 'maxandra-v2'
const LOGOS = [
  '/logos/cyan-256.webp', '/logos/cyan-512.webp',
  '/logos/violet-256.webp', '/logos/violet-512.webp',
  '/logos/mint-256.webp', '/logos/mint-512.webp',
  '/logos/amber-256.webp', '/logos/amber-512.webp',
]
const ASSETS = ['/', '/index.html', '/logo.png', ...LOGOS]

self.addEventListener('install', (e: any) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS).catch(() => {})))
  self.skipWaiting()
})

self.addEventListener('activate', (e: any) => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))))
  self.clients.claim()
})

self.addEventListener('push', (e: any) => {
  let data: any = {}
  try { data = e.data?.json() || {} } catch { try { data = { body: e.data?.text() } } catch {} }
  e.waitUntil(self.registration.showNotification(data.title || 'MAXandra', {
    body: data.body || '',
    icon: '/logo.png',
    badge: '/logo.png',
    tag: data.tag || 'maxandra',
    data: { chatId: data.chatId },
  }))
})

self.addEventListener('notificationclick', (e: any) => {
  e.notification.close()
  const chatId = e.notification?.data?.chatId
  const url = chatId ? `/chats/${chatId}` : '/chats'
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list: any[]) => {
    const existing = list.find((c: any) => c.url.includes(self.location.origin) && 'focus' in c)
    if (existing) { existing.focus(); existing.navigate?.(url); return }
    return self.clients['openWindow'](url)
  }))
})
