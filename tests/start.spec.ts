import { expect, test } from '@playwright/test'
import { preview } from 'vite'

for (const base of ['/', '/StreamGrid/']) {
  test(`${base} 載入本機靜態入口與樣式，不連第三方`, async ({ page }) => {
    const server = await preview({
      configFile: false,
      base,
      preview: { host: '127.0.0.1', port: 0 },
    })
    try {
      const url = new URL(base, server.resolvedUrls!.local[0]!).href
      console.log(url)
      const unexpected: string[] = []
      await page.route('**/*', route => {
        const request = route.request().url()
        if (request.startsWith(url)) return route.continue()
        unexpected.push(request)
        return route.abort()
      })
      await page.goto(url)
      await expect(page.getByRole('heading', { name: 'StreamGrid' })).toBeVisible()
      await expect(page.getByRole('main')).toHaveCSS('display', 'grid')
      expect(unexpected).toEqual([])
    } finally {
      await server.close()
    }
  })
}
