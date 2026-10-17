import { create } from 'zustand'
import { devtools, persist } from 'zustand/middleware'
import { usersApi } from '../lib/api'
import type { AppSettings, AutoDownload, PrivacyLevel } from '../lib/types'

export type { AppSettings, AutoDownload, PrivacyLevel }

const DEFAULTS: AppSettings = {
  sendOnEnter: true,
  showTyping: true,
  autoDownload: 'wifi',
  saveToGallery: false,
  fontSize: 'medium',
  bubbleStretch: false,
  privacyLastSeen: 'contacts',
  privacyProfilePhoto: 'contacts',
  privacyPhoneNumber: 'nobody',
  privacyMessages: 'contacts',
  privacyGroups: 'contacts',
  linkPreviews: true,
  glassFluidity: 1,
  dnd: false,
  soundNotifications: true,
  soundName: 'default',
  chatWallpaper: '',
  accentColor: '#5b8cff',
  themeSchedule: { enabled: false, start: '22:00', end: '08:00' },
  lockPin: '',
  lockEnabled: false,
  reducedMotion: false,
}

interface SettingsState {
  settings: AppSettings
  hydrated: boolean
  /** Подгрузить настройки с бэкенда (без вызова API при каждом изменении). */
  load: (settings: Partial<AppSettings>) => void
  /** Оптимистичное обновление с сохранением на бэкенде и откатом при ошибке. */
  update: (patch: Partial<AppSettings>) => Promise<void>
}

function deepMerge(target: any, source: any): any {
  const out: any = { ...target }
  for (const key of Object.keys(source || {})) {
    const srcVal = source[key]
    const tgtVal = target[key]
    if (
      srcVal &&
      typeof srcVal === 'object' &&
      !Array.isArray(srcVal) &&
      tgtVal &&
      typeof tgtVal === 'object' &&
      !Array.isArray(tgtVal)
    ) {
      out[key] = deepMerge(tgtVal, srcVal)
    } else {
      out[key] = srcVal
    }
  }
  return out
}

export const useSettingsStore = create<SettingsState>()(
  devtools(
    persist(
      (set, get) => ({
        settings: DEFAULTS,
        hydrated: false,
        load: (settings) => set((s) => ({ settings: deepMerge(s.settings, settings || {}), hydrated: true })),
        update: async (patch) => {
          const s = get()
          const prev = s.settings
          const next = { ...prev, ...patch }
          set({ settings: next })
          try {
            await usersApi.updateSettings(patch)
            return
          } catch (e) {
            set({ settings: prev })
            throw e
          }
        },
      }),
      { name: 'maxandra.settings', merge: (persisted, current) => deepMerge(current, persisted) },
    ),
  ),
)
