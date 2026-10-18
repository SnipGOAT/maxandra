/**
 * Headless background runner для MAXandra.
 * Работает в изолированном контексте без доступа к DOM window.
 * Слушает silent push от FCM, делает фоновый fetch к API
 * и сохраняет зашифрованные сообщения в нативное хранилище.
 */

self.addEventListener('silentNotification', (event) => {
  const apiBase = 'https://api.maxandra.local'
  const storageKey = 'background_messages'

  event.waitUntil(
    (async () => {
      try {
        const token = await getToken()
        if (!token) return

        const res = await fetch(`${apiBase}/api/messages/undelivered`, {
          headers: { Authorization: `Bearer ${token}` },
        })

        if (!res.ok) return

        const messages = await res.json()

        if (Array.isArray(messages) && messages.length > 0) {
          const existing = await getStored(storageKey)
          const merged = [...existing, ...messages]
          await setStored(storageKey, merged)
        }
      } catch (e) {
        void e
      }
    })()
  )

  event.resolve()
})

function getToken() {
  if (typeof self !== 'undefined' && self.localStorage) {
    return self.localStorage.getItem('auth_token') || ''
  }
  return ''
}

function getStored(key) {
  if (typeof self !== 'undefined' && self.localStorage) {
    const raw = self.localStorage.getItem(key)
    return raw ? JSON.parse(raw) : []
  }
  return []
}

function setStored(key, value) {
  if (typeof self !== 'undefined' && self.localStorage) {
    self.localStorage.setItem(key, JSON.stringify(value))
  }
}
