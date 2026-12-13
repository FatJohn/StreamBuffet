import { expect, test, type Page } from '@playwright/test'
import { preview } from 'vite'

async function acceptConsent(page: Page, language: 'zh-Hant' | 'en' = 'zh-Hant') {
  await page.getByTestId('language-select').selectOption(language)
  await page.getByRole('button', { name: language === 'en' ? 'Agree and continue' : '同意並繼續' }).click()
  await expect(page.getByTestId('workspace')).toBeVisible()
}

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
      await acceptConsent(page)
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

test('逐格輸入網址、判重並在縮放時保留原位置', async ({ page }) => {
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    const unexpected: string[] = []
    await page.route('**/*', route => {
      const request = route.request().url()
      if (request.startsWith(url)) return route.continue()
      unexpected.push(request)
      return route.abort()
    })
    await page.goto(url)
    await acceptConsent(page)
    await page.setViewportSize({ width: 320, height: 480 })
    const firstRect = await page.getByTestId('grid-slot-1').evaluate(element => {
      const rect = element.getBoundingClientRect()
      return { width: rect.width, height: rect.height }
    })
    expect(firstRect.width).toBeGreaterThanOrEqual(200)
    expect(firstRect.height).toBeGreaterThanOrEqual(200)
    expect(await page.getByTestId('stream-grid').evaluate(element => getComputedStyle(element).gap)).toBe('0px')
    expect(await page.locator('.grid-viewport').evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)

    const firstSlot = page.getByTestId('grid-slot-1')
    const secondSlot = page.getByTestId('grid-slot-2')
    await firstSlot.getByLabel('YouTube 網址').fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    await firstSlot.getByLabel('名稱').fill('第一格')
    await firstSlot.getByRole('button', { name: '加入這格' }).click()
    await expect(firstSlot.getByLabel('名稱')).toHaveValue('第一格')

    await secondSlot.getByLabel('YouTube 網址').fill('https://youtu.be/dQw4w9WgXcQ')
    await secondSlot.getByRole('button', { name: '加入這格' }).click()
    await expect(secondSlot).toContainText('這部影片已在其他格')
    await expect(firstSlot.getByLabel('名稱')).toHaveValue('第一格')

    await secondSlot.getByLabel('YouTube 網址').fill('not a youtube url')
    await secondSlot.getByRole('button', { name: '加入這格' }).click()
    await expect(secondSlot).toContainText('請輸入有效的 YouTube')
    await expect(firstSlot.getByLabel('名稱')).toHaveValue('第一格')

    await page.getByLabel('欄').selectOption('3')
    for (const [index, name] of [[1, '第二格'], [2, '第三格'], [3, '第四格'], [4, '第五格'], [5, '第六格']] as const) {
      const slot = page.getByTestId(`grid-slot-${index + 1}`)
      await slot.getByLabel('YouTube 網址').fill(`https://www.youtube.com/live/${String(index).padStart(11, '0')}`)
      await slot.getByLabel('名稱').fill(name)
      await slot.getByRole('button', { name: '加入這格' }).click()
    }
    await expect(page.getByText('已加入 6 路')).toBeVisible()

    await page.getByLabel('欄').selectOption('2')
    await expect(page.getByRole('region', { name: '待恢復串流' })).toContainText('第五格')
    await expect(page.getByRole('region', { name: '待恢復串流' })).toContainText('第六格')
    await page.getByLabel('欄').selectOption('3')
    await expect(page.getByRole('region', { name: '待恢復串流' })).toHaveCount(0)
    expect(unexpected).toEqual([])
  } finally {
    await server.close()
  }
})

test('自動排列加入第七路時只顯示一次效能提醒', async ({ page }) => {
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.route('**/*', route => {
      if (route.request().url().startsWith(url)) return route.continue()
      return route.abort()
    })
    await page.goto(url)
    await acceptConsent(page)
    await page.getByLabel('版面模式').selectOption('auto')

    for (let index = 0; index < 7; index += 1) {
      const slot = page.getByTestId(`grid-slot-${index + 1}`)
      await slot.getByLabel('YouTube 網址').fill(`https://youtu.be/${String(index).padStart(11, '0')}`)
      await slot.getByLabel('名稱').fill(`串流 ${index + 1}`)
      await slot.getByRole('button', { name: '加入這格' }).click()
    }

    await expect(page.getByTestId('performance-warning')).toBeVisible()
    await page.getByTestId('performance-warning').getByRole('button', { name: '關閉提醒' }).click()
    await expect(page.getByTestId('performance-warning')).toHaveCount(0)
    await expect(page.getByText('已加入 7 路')).toBeVisible()
  } finally {
    await server.close()
  }
})

test('尚未同意時開啟分享入口也不送出 YouTube 請求', async ({ page }) => {
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    const unexpected: string[] = []
    await page.route('**/*', route => {
      const request = route.request().url()
      if (request.startsWith(url)) return route.continue()
      unexpected.push(request)
      return route.abort()
    })
    await page.goto(new URL('#share', url).href)
    await expect(page.getByTestId('consent-gate')).toBeVisible()
    await expect(page.getByTestId('workspace')).toHaveCount(0)
    await page.getByTestId('language-select').selectOption('en')
    await page.getByRole('button', { name: 'Decline' }).click()
    await expect(page.getByTestId('consent-gate')).toContainText('You declined')
    await expect(page.getByTestId('workspace')).toHaveCount(0)
    expect(unexpected).toEqual([])
  } finally {
    await server.close()
  }
})

test('依瀏覽器偏好選擇首次使用語言', async ({ browser }) => {
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    for (const [locale, language, expectedCopy] of [
      ['en-US', 'en', 'Before you start'],
      ['zh-TW', 'zh-Hant', '首次使用告知'],
    ] as const) {
      const context = await browser.newContext({ locale })
      const page = await context.newPage()
      await page.goto(url)
      await expect(page.getByTestId('language-select')).toHaveValue(language)
      await expect(page.getByTestId('consent-gate')).toContainText(expectedCopy)
      await context.close()
    }
  } finally {
    await server.close()
  }
})

test('localStorage 讀取失敗時仍可顯示告知並在記憶體中同意', async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.getItem = () => {
      throw new Error('storage unavailable')
    }
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('consent-gate')).toBeVisible()
    await page.getByTestId('language-select').selectOption('en')
    await expect(page.getByTestId('consent-gate')).toContainText('Before you start')
    await page.getByRole('button', { name: 'Agree and continue' }).click()
    await expect(page.getByTestId('workspace')).toBeVisible()
  } finally {
    await server.close()
  }
})

test('語言偏好可保留，且同意後可重新查閱兩語政策', async ({ page }) => {
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await acceptConsent(page, 'en')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByLabel('Layout mode')).toBeVisible()

    await page.getByTestId('policy-entry').locator('summary').click()
    await expect(page.getByTestId('policy-entry')).toContainText('Privacy Policy')
    await expect(page.getByTestId('policy-entry')).toContainText('Public contact details are still required before publication.')

    await page.reload()
    await expect(page.getByTestId('consent-gate')).toHaveCount(0)
    await expect(page.getByTestId('language-select')).toHaveValue('en')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByLabel('Layout mode')).toBeVisible()
  } finally {
    await server.close()
  }
})

test('同意與語言儲存失敗時仍可在本次工作階段使用', async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new Error('storage unavailable')
    }
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await page.getByTestId('language-select').selectOption('en')
    await expect(page.locator('.storage-notice')).toContainText('could not be saved')
    await page.getByRole('button', { name: 'Agree and continue' }).click()
    await expect(page.getByTestId('workspace')).toBeVisible()
    await expect(page.locator('.storage-notice')).toContainText('consent choice could not be saved')
  } finally {
    await server.close()
  }
})
