import { create } from 'zustand'
import { devtools, persist } from 'zustand/middleware'

export type PrivacyLevel = 'everyone' | 'contacts' | 'nobody'
export type AutoDownload = 'always' | 'wifi' | 'never'

export interface AppSettings {
  sendOnEnter: boolean
  showTyping: boolean
  autoDownload: AutoDownload
  saveToGallery: boolean
  fontSize: 'small' | 'medium' | 'large'
  bubbleStretch: boolean
  privacyLastSeen: PrivacyLevel
  privacyProfilePhoto: PrivacyLevel
  privacyPhoneNumber: PrivacyLevel
  privacyMessages: PrivacyLevel
  privacyGroups: PrivacyLevel
  linkPreviews: boolean
  glassFluidity: number
  dnd: boolean
  soundNotifications: boolean
  soundName: string
  chatWallpaper: string
  accentColor: string
  themeSchedule: { enabled: boolean; start: string; end: string }
  lockPin: string
  lockEnabled: boolean
}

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
}

interface SettingsState {
  settings: AppSettings
  update: (patch: Partial<AppSettings>) => void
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
      (set) => ({
        settings: DEFAULTS,
        update: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
      }),
      { name: 'maxandra.settings', merge: (persisted, current) => deepMerge(current, persisted) },
    ),
  ),
)
