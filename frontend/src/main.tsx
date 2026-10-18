import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/index.css'
import { I18nProvider } from './i18n'
import { App } from './App'
import { useAuthStore } from './store/useAuthStore'
import { useChatStore, processOfflineMessages } from './store/useChatStore'

function Boot() {
  useEffect(() => {
    useAuthStore.getState().init()
    useChatStore.getState().loadChats().catch(() => void 0)
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {})
      navigator.serviceWorker.addEventListener('message', (event) => {
        const data = event.data
        if (data?.type === 'maxandra:sync-sent') {
          const tmpIds: string[] = data.sent || []
          tmpIds.forEach(id => useChatStore.getState().replacePendingMessage(id, { status: 'delivered' }))
        }
      })
    }
    if (navigator.onLine) { void processOfflineMessages() }
    const onOnline = () => { void processOfflineMessages() }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [])

  return (
    <I18nProvider>
      <App />
    </I18nProvider>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Boot />
  </StrictMode>,
)
