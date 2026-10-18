import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuthStore } from '../store/useAuthStore'
import { useChatStore } from '../store/useChatStore'
import { Logo } from '../components/common/Logo'
import { Aurora } from '../components/common/Aurora'
import { GlassText } from '../components/common/GlassText'

export default function SplashPage() {
  const nav = useNavigate()
  const user = useAuthStore(s => s.user)

  useEffect(() => {
    useAuthStore.getState().init()
    const timer = setTimeout(() => {
      if (user) {
        void useChatStore.getState().loadChats()
        nav('/chats', { replace: true })
      } else {
        nav('/login', { replace: true })
      }
    }, 1200)
    return () => clearTimeout(timer)
  }, [user, nav])

  return (
    <div className="app-shell">
      <Aurora />
      <div
        className="app-main"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 24,
        }}
      >
        <Logo size={100} />
        <GlassText as="h1" style={{ fontSize: 32 }}>
          MAXandra
        </GlassText>
        <div className="typing-dots">
          <span />
          <span />
          <span />
        </div>
      </div>
    </div>
  )
}
