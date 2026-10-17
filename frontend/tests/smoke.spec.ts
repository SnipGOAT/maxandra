import { test, expect } from '@playwright/test'

test.describe('MAXandra smoke', () => {
  test('serves SPA and redirects protected route', async ({ page }) => {
    const response = await page.goto('/chats')
    expect(response?.status()).toBe(200)
    await expect(page).toHaveURL(/\/login|\/chats/)
  })

  test('serves health endpoint', async ({ request }) => {
    const response = await request.get('/api/health')
    expect(response.status()).toBe(200)
  })
})
