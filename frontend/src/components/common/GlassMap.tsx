import { useEffect, useRef, useState, useCallback } from 'react'

interface Props {
  center: { lat: number; lng: number } | null
  peers: PeerLocation[]
}

export interface PeerLocation {
  userId: string
  lat: number
  lng: number
  nickname: string
  avatarUrl?: string
}

let MGL: any
try { MGL = require('maplibre-gl') } catch { void 0 }

export function GlassMap({ center, peers }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<any>(null)
  const markersRef = useRef<Map<string, any>>(new Map())
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    if (!MGL) return

    const map = new MGL.Map({
      container: containerRef.current,
      style: 'https://tiles.openfreemap.org/styles/dark',
      center: center ? [center.lng, center.lat] : [37.6156, 55.7533],
      zoom: 13,
      antialias: true,
    })

    mapRef.current = map

    map.on('load', () => {
      if (center) {
        map.setCenter([center.lng, center.lat])
        map.setZoom(15)
      }
      setReady(true)
    })

    return () => {
      markersRef.current.forEach(m => m.remove())
      markersRef.current.clear()
      map.remove()
      mapRef.current = null
    }
  }, [])

  const updateMarkers = useCallback(() => {
    if (!mapRef.current || !ready) return

    for (const p of peers) {
      const existing = markersRef.current.get(p.userId)
      if (existing) {
        existing.setLngLat([p.lng, p.lat])
      } else {
        const el = document.createElement('div')
        el.className = 'glass-marker'
        el.dataset.userId = p.userId

        const avatar = document.createElement('div')
        avatar.className = 'glass-avatar'
        avatar.textContent = p.nickname?.[0]?.toUpperCase() || '?'
        if (p.avatarUrl) {
          avatar.style.backgroundImage = `url(${p.avatarUrl})`
          avatar.style.backgroundSize = 'cover'
          avatar.style.backgroundPosition = 'center'
        }
        el.appendChild(avatar)

        const dot = document.createElement('span')
        dot.className = 'online-dot'
        el.appendChild(dot)

        const marker = new MGL.Marker({ element: el, anchor: 'center' }).setLngLat([p.lng, p.lat])
        marker.addTo(mapRef.current)
        markersRef.current.set(p.userId, marker)
      }
    }

    for (const [id, marker] of markersRef.current) {
      if (!peers.some(p => p.userId === id)) {
        marker.remove()
        markersRef.current.delete(id)
      }
    }
  }, [peers, ready])

  useEffect(() => { updateMarkers() }, [updateMarkers])
  useEffect(() => {
    if (!mapRef.current || !center) return
    mapRef.current.flyTo({ center: [center.lng, center.lat], zoom: 15 }, { duration: 800 })
  }, [center])

  return (
    <div ref={containerRef} className="glass-panel map-container" style={{ '--glass-fluidity': 0.6 } as any}>
      {!ready && <div className="map-loading">Инициализация карты…</div>}
    </div>
  )
}
