import { useCallback, useEffect, useState } from 'react'
import { api, emojiApi } from '../lib/api'

/** Список анимированных эмодзи с бэкенда. */
export function useEmojiList(category?: string) {
  const [data, setData] = useState<any[]>([])
  const [error, setError] = useState<Error | null>(null)
  const load = useCallback(async () => {
    try { setData(await emojiApi.list(category).then(r => r.data || [])) }
    catch (e: any) { setError(e); setData([]) }
  }, [category])
  useEffect(() => { load() }, [load])
  return { data, error, reload: load }
}

/** Анимация одного эмодзи: загружает JSON один раз и кеширует по shortcode. */
const animationCache = new Map<string, Promise<{ data: any; unicode: string }>>()

export function useEmojiAnimation(shortcode: string) {
  const [data, setData] = useState<any | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [unicode, setUnicode] = useState<string>(shortcode)

  useEffect(() => {
    setData(null); setError(null)
    let promise = animationCache.get(shortcode)
    if (!promise) {
      promise = (async () => {
        const [meta, anim] = await Promise.all([
          emojiApi.get(shortcode).then(r => r.data || {}),
          api.get<any>(emojiApi.lottie(shortcode)).then(r => r.data),
        ])
        return { data: anim, unicode: meta?.unicodeFallback || shortcode }
      })()
      animationCache.set(shortcode, promise)
    }
    promise.then(({ data: anim, unicode: u }) => { setData(anim); setUnicode(u) })
      .catch((e: any) => { setError(e); setData(null) })
  }, [shortcode])

  return { data, error, unicode }
}
