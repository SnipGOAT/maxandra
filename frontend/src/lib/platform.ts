export type SystemPlatform = 'web' | 'android' | 'ios' | 'macos' | 'windows' | 'linux'

export interface PlatformInfo {
  system: SystemPlatform
  isNative: boolean
  isMobile: boolean
  userAgent: string
}

/**
 * Автоопределение платформы/системы: браузер (web), Android, iOS,
 * macOS, Windows, Linux. Учитывает как обычный браузер, так и
 * нативный Capacitor-слой (Android/iOS).
 */
export function detectSystem(): SystemPlatform {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const isCapacitor = typeof (window as any)?.Capacitor !== 'undefined' && (window as any).Capacitor.isNativePlatform()

  if (/iPad/i.test(ua) || /iPod/i.test(ua) || (/iPhone/i.test(ua) && isCapacitor)) return isCapacitor && /android/i.test(ua) ? 'android' : 'ios'
  if (isCapacitor && /android/i.test(ua)) return 'android'
  if (/android/i.test(ua) || (isCapacitor && /(android)/i.test(ua))) return 'android'
  if (/iPhone/i.test(ua)) return 'ios'
  if (/Macintosh/i.test(ua) || (isCapacitor && /iPhone OS/i.test(ua))) return 'macos'
  if (/Windows/i.test(ua)) return 'windows'
  if (/Linux/i.test(ua)) return 'linux'
  return 'web'
}

export function platformInfo(): PlatformInfo {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const isCapacitor = typeof (window as any)?.Capacitor !== 'undefined' && (window as any).Capacitor.isNativePlatform()
  const system = detectSystem()
  const isMobile = /android|iphone|ipod|ipad/i.test(ua) || system === 'android' || system === 'ios'
  return { system, isNative: !!isCapacitor, isMobile, userAgent: ua }
}

/**
 * Человекочитаемая метка платформы для UI (отображается в настройках сессий)
 */
export function platformLabel(system: SystemPlatform): string {
  switch (system) {
    case 'android': return 'Android'
    case 'ios': return 'iOS'
    case 'macos': return 'macOS'
    case 'windows': return 'Windows'
    case 'linux': return 'Linux'
    default: return 'Web'
  }
}
