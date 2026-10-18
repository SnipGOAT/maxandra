import { test, expect } from '@playwright/test'

test.describe('Fresh Liquid Glass frontend', () => {
  test('keeps the sign-in card visible on desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/login')
    console.log('AUTH_LAYOUT_DEBUG', JSON.stringify(await page.evaluate(() => {
      const rect = (selector: string) => {
        const element = document.querySelector(selector)
        if (!element) return null
        const box = element.getBoundingClientRect()
        const style = getComputedStyle(element)
        return { top: box.top, left: box.left, width: box.width, height: box.height, maxHeight: style.maxHeight, display: style.display, position: style.position, margin: style.margin, transform: style.transform, overflow: style.overflow }
      }
      return { viewport: [innerWidth, innerHeight], root: rect('#root'), shell: rect('.app-shell'), body: rect('.auth-body'), card: rect('.auth-card') }
    })))
    const card = page.locator('.auth-card')
    await expect(card).toBeVisible()
    const metrics = await page.evaluate(() => ({
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      documentWidth: document.documentElement.scrollWidth,
      documentHeight: document.documentElement.scrollHeight,
      card: document.querySelector('.auth-card')?.getBoundingClientRect().toJSON(),
    }))
    expect(metrics.documentWidth).toBeLessThanOrEqual(metrics.viewportWidth + 1)
    expect(metrics.documentHeight).toBeLessThanOrEqual(metrics.viewportHeight + 1)
    expect(metrics.card?.left).toBeGreaterThanOrEqual(-1)
    expect(metrics.card?.right).toBeLessThanOrEqual(metrics.viewportWidth + 1)
    expect(metrics.card?.top).toBeGreaterThanOrEqual(-1)
  })

  test('fits the sign-in card on a narrow mobile screen', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 })
    await page.goto('/login')
    const card = page.locator('.auth-card')
    await expect(card).toBeVisible()
    const metrics = await page.evaluate(() => ({
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      card: document.querySelector('.auth-card')?.getBoundingClientRect().toJSON(),
    }))
    expect(metrics.documentWidth).toBeLessThanOrEqual(metrics.viewportWidth + 1)
    expect(metrics.card?.left).toBeGreaterThanOrEqual(-1)
    expect(metrics.card?.right).toBeLessThanOrEqual(metrics.viewportWidth + 1)
  })

  test('switches language without a page reload', async ({ page }) => {
    await page.goto('/login')
    const heading = page.locator('.auth-card .page-sub')
    const initialText = await heading.textContent()
    await page.getByRole('button', { name: 'English' }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(heading).not.toHaveText(initialText || '')
    await expect(page.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: 'Русский' }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru')
    await expect(heading).toHaveText(initialText || '')
  })

  test('authenticated navigation, language buttons and menu are clickable', async ({ page }) => {
    page.on('pageerror', error => console.log('APP_PAGE_ERROR', error.message))
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url())
      let payload: unknown = []
      if (url.pathname.endsWith('/users/me/settings')) {
        payload = {
          sendOnEnter: true, showTyping: true, autoDownload: 'wifi', saveToGallery: false,
          fontSize: 'medium', bubbleStretch: false, privacyLastSeen: 'contacts',
          privacyProfilePhoto: 'contacts', privacyPhoneNumber: 'nobody', privacyMessages: 'contacts',
          privacyGroups: 'contacts', linkPreviews: true, glassFluidity: 1, dnd: false,
          soundNotifications: true, soundName: 'default', chatWallpaper: '',
          accentColor: '#8bd8d2', themeSchedule: { enabled: false, start: '22:00', end: '08:00' },
          lockPin: '', lockEnabled: false, reducedMotion: false,
        }
      }
      if (url.pathname.endsWith('/users/me')) {
        payload = { id: 'visual-test-user', login: 'visual_test', nickname: 'Visual Test', avatarUrl: null }
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) })
    })
    await page.goto('/login')
    await page.evaluate(() => {
      const user = JSON.stringify({
        id: 'visual-test-user',
        login: 'visual_test',
        nickname: 'Visual Test',
        avatarUrl: null,
      })
      for (const storage of [localStorage, sessionStorage]) {
        storage.setItem('maxandra.lang', 'ru')
        storage.setItem('maxandra.access', 'visual-test-access-token')
        storage.setItem('maxandra.refresh', 'visual-test-refresh-token')
        storage.setItem('maxandra.remember', '1')
        storage.setItem('maxandra.user', user)
      }
    })
    await page.goto('/chats')
    console.log('AUTH_SHELL_DEBUG', JSON.stringify(await page.evaluate(() => ({
      url: location.href,
      token: localStorage.getItem('maxandra.access'),
      sessionToken: sessionStorage.getItem('maxandra.access'),
      title: document.title,
      html: document.querySelector('#root')?.innerHTML.slice(0, 900),
    }))))
    await expect(page).toHaveURL(/\/chats$/)
    await expect(page.locator('.app-sidebar')).toBeVisible()
    await page.getByRole('button', { name: 'English' }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await page.getByRole('button', { name: 'Русский' }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru')

    await page.getByRole('button', { name: 'Настройки' }).click()
    await expect(page.locator('#account-menu')).toBeVisible()
    await page.getByRole('menuitem', { name: 'Настройки', exact: true }).click()
    await expect(page).toHaveURL(/\/settings$/)
    await expect(page.locator('.app-sidebar')).toBeVisible()
  })
})
