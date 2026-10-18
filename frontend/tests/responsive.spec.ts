import { test, expect } from '@playwright/test'

test.describe('Liquid Glass responsive shell', () => {
  test('keeps the sign-in surface inside the desktop viewport', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/login')
    await expect(page.locator('.liquid-shell')).toBeVisible()
    await expect(page.locator('.auth-card')).toBeVisible()
    const metrics = await page.evaluate(() => ({
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      card: document.querySelector('.auth-card')?.getBoundingClientRect().toJSON(),
    }))
    expect(metrics.documentWidth).toBeLessThanOrEqual(metrics.viewportWidth + 1)
    expect(metrics.card?.width).toBeLessThanOrEqual(metrics.viewportWidth)
  })

  test('keeps the sign-in surface usable on a narrow phone', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 })
    await page.goto('/login')
    await expect(page.locator('.liquid-shell')).toBeVisible()
    await expect(page.locator('.auth-card')).toBeVisible()
    const metrics = await page.evaluate(() => ({
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      card: document.querySelector('.auth-card')?.getBoundingClientRect().toJSON(),
    }))
    expect(metrics.documentWidth).toBeLessThanOrEqual(metrics.viewportWidth + 1)
    expect(metrics.card?.left).toBeGreaterThanOrEqual(-1)
    expect((metrics.card?.right ?? Infinity)).toBeLessThanOrEqual(metrics.viewportWidth + 1)
  })

  test('loads the glass material and responsive navigation rules', async ({ page }) => {
    await page.goto('/login')
    await expect(page.locator('.auth-card')).toHaveCSS('backdrop-filter', /blur/)
    const hasResponsiveNavigationRules = await page.evaluate(() =>
      Array.from(document.styleSheets).some(sheet => {
        try {
          return Array.from(sheet.cssRules).some(rule => rule.cssText.includes('.liquid-nav'))
        } catch {
          return false
        }
      }),
    )
    expect(hasResponsiveNavigationRules).toBe(true)
    // The app's shared Icon component uses MorphIcon from morphicons/react.
    await expect(page.locator('.auth-card svg').first()).toBeVisible()
  })
})
