import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/theme.css'
import { I18nProvider } from './i18n'
import { App } from './App'
import { reconnectSocket } from './hooks/useWebSocket'
import { useAuthStore } from './store/useAuthStore'

function Boot() {
  useEffect(() => {
    useAuthStore.getState().init()
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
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

void reconnectSocket
