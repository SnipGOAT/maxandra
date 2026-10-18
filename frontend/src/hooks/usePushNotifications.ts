import { useCallback, useEffect, useState } from 'react'
import { pushApi } from '../lib/api'
import { base64ToUint8Array } from '../lib/utils'
import { detectSystem } from '../lib/platform'
import { useChatStore } from '../store/useChatStore'

type Platform = 'web' | 'android'

const DEEP_LINK_RE = /^maxandra:\/\/chat\/(.+)/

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
            listener?.remove?.()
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

  /* --- Нативные слушатели: клик по пушу и внешние диплинки --- */
  useEffect(() => {
    let cleanupFns: Array<() => void> = []

    function openChat(chatId: string | undefined) {
      if (!chatId) return
      useChatStore.getState().setActiveChat(chatId)
    }

    void import('@capacitor/app').then((mod: any) => {
      const App = mod.App

      /* Deep links (maxandra://chat/123) */
      const urlOpen = App.addListener('appUrlOpen', (event: any) => {
        const url = (event?.url || '').toString()
        const match = url.match(DEEP_LINK_RE)
        if (match) openChat(decodeURIComponent(match[1]))
      })

      /* Push notification click → открыть чат */
      void import('@capacitor/push-notifications').then((pushMod: any) => {
        const PushNotifications = pushMod.PushNotifications
        const action = PushNotifications.addListener('pushNotificationActionPerformed', (action: any) => {
          const chatId = action?.notification?.data?.chatId
          openChat(chatId)
        })
        cleanupFns.push(() => urlOpen?.remove?.(), () => action?.remove?.())
      }).catch(() => { cleanupFns.push(() => urlOpen?.remove?.()) })
    }).catch(() => { void 0 })

    return () => { cleanupFns.forEach(fn => typeof fn === 'function' && fn()) }
  }, [])

  useEffect(() => {
    if (typeof Notification !== 'undefined') setState(Notification.permission as any)
  }, [])

  return { state, enable, disable }
}
