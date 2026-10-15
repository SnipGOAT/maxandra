import { useCallback, useEffect, useState } from 'react'
import { pushApi } from '../lib/api'
import { base64ToUint8Array } from '../lib/utils'
import { detectSystem } from '../lib/platform'

type Platform = 'web' | 'android'

export function detectPlatform(): Platform {
  const system = detectSystem()
  return system === 'android' ? 'android' : 'web'
}

export function usePushNotifications() {
  const [state, setState] = useState<'unsupported' | 'default' | 'granted' | 'denied'>('default')

  const enableWeb = useCallback(async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) { setState('unsupported'); return false }
    const perm = await Notification.requestPermission()
    setState(perm as any)
    if (perm !== 'granted') return false
    const reg = await navigator.serviceWorker.ready
    const { publicKey } = await pushApi.vapidKey().then(r => r.data)
    if (!publicKey) return false
    const existing = await reg.pushManager.getSubscription()
    const sub = existing || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64ToUint8Array(publicKey) })
    await pushApi.subscribe({ endpoint: sub.endpoint, keys: { p256dh: sub.toJSON().keys?.p256dh, auth: sub.toJSON().keys?.auth }, userAgent: navigator.userAgent })
    return true
  }, [])

  const enableAndroid = useCallback(async () => {
    try {
      const { PushNotifications } = await import('@capacitor/push-notifications')
      return new Promise<boolean>(resolve => {
        PushNotifications.requestPermissions().then(async r => {
          if (r.receive !== 'granted') { resolve(false); return }
          await PushNotifications.register()
          const listener = await PushNotifications.addListener('registration', async (tok) => {
            await pushApi.addToken(tok.value, 'android')
            listener.remove()
            resolve(true)
          })
          setTimeout(() => resolve(false), 8000)
        })
      })
    } catch { return false }
  }, [])

  const enable = useCallback(async () => {
    return detectPlatform() === 'android' ? enableAndroid() : enableWeb()
  }, [enableAndroid, enableWeb])

  const disable = useCallback(async () => {
    try {
      if (detectPlatform() === 'web') {
        const reg = await navigator.serviceWorker.ready
        const sub = await reg.pushManager.getSubscription()
        if (sub) await sub.unsubscribe()
      } else {
        const { PushNotifications } = await import('@capacitor/push-notifications')
        await PushNotifications.removeAllListeners()
      }
    } catch { void 0 }
    await pushApi.unsubscribe().catch(() => {})
  }, [])

  useEffect(() => {
    if (typeof Notification !== 'undefined') setState(Notification.permission as any)
  }, [])

  return { state, enable, disable }
}
