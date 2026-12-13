import { expect, test } from '@playwright/test'
import { preview } from 'vite'

for (const base of ['/', '/StreamGrid/']) {
  test(`${base} 載入本機靜態入口與安裝資產，不連第三方`, async ({ page, request }) => {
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

      await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', './favicon.svg')
      await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', './manifest.webmanifest')
      await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#111113')

      const manifestUrl = new URL('./manifest.webmanifest', url).href
      const manifestResponse = await request.get(manifestUrl)
      expect(manifestResponse.ok()).toBe(true)
      expect(manifestResponse.headers()['content-type']).toContain('manifest+json')
      const manifest = await manifestResponse.json()
      expect(manifest.display).toBe('standalone')
      expect(new URL(manifest.start_url, manifestUrl).pathname).toBe(base)
      expect(new URL(manifest.scope, manifestUrl).pathname).toBe(base)
      expect(manifest.icons).toEqual([
        expect.objectContaining({ src: './icons/streamgrid-192.png', sizes: '192x192', type: 'image/png' }),
        expect.objectContaining({ src: './icons/streamgrid-512.png', sizes: '512x512', type: 'image/png' }),
      ])

      const faviconResponse = await request.get(new URL('./favicon.svg', url).href)
      expect(faviconResponse.ok()).toBe(true)
      expect(faviconResponse.headers()['content-type']).toContain('image/svg+xml')
      for (const icon of manifest.icons) {
        const iconUrl = new URL(icon.src, manifestUrl).href
        const iconResponse = await request.get(iconUrl)
        expect(iconResponse.ok()).toBe(true)
        expect(iconResponse.headers()['content-type']).toContain('image/png')
        const dimensions = await page.evaluate(async source => {
          const image = new Image()
          image.src = source
          await image.decode()
          return { width: image.naturalWidth, height: image.naturalHeight }
        }, iconUrl)
        expect(`${dimensions.width}x${dimensions.height}`).toBe(icon.sizes)
      }
      expect(unexpected).toEqual([])
    } finally {
      await server.close()
    }
  })
}
