import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { preview } from 'vite'
import { encodeShareHash } from '../src/share'
import type { Configuration } from '../src/store'

declare global {
  interface Window {
    __streamGridFakePlayers?: Array<{
      options: { events: { onAutoplayBlocked(): void }; playerVars: Record<string, number | string> }
      playVideo(): void
      muted: boolean
      volume: number
      destroyed: boolean
      pauseCalls: number
      playCalls: number
    }>
    __rejectNextFullscreen?: boolean
    __fullscreenExitStarted?: boolean
    __releaseFullscreenExit?: () => void
    __restoreStorageSetItem?: () => void
    __releaseConfigurationLock?: () => void
    __configurationLockEntered?: boolean
    __configurationLockCallbackCompleted?: boolean
    __holdNextConfigurationLock?: boolean
  }
}

async function acceptConsent(page: Page, language: 'zh-Hant' | 'en' = 'zh-Hant') {
  await page.getByTestId('language-select').selectOption(language)
  await page.getByRole('button', { name: language === 'en' ? 'Get started' : '開始使用' }).click()
  await expect(page.getByTestId('workspace')).toBeVisible()
}

async function mockYouTubeIframeApi(page: Page) {
  await page.addInitScript(() => {
    type FakeOptions = {
      videoId: string
      playerVars: Record<string, number | string>
      events: {
        onReady(event: { target: FakePlayer }): void
        onStateChange(event: { data: number }): void
        onError(event: { data: number }): void
      }
    }

    class FakePlayer {
      readonly options: FakeOptions
      readonly element: HTMLElement
      readonly iframe: HTMLIFrameElement
      muted = false
      volume = 100
      destroyed = false
      pauseCalls = 0
      playCalls = 0

      constructor(element: HTMLElement, options: FakeOptions) {
        this.element = element
        this.options = options
        const iframe = document.createElement('iframe')
        iframe.title = 'YouTube player'
        iframe.dataset.parentHash = location.hash
        iframe.dataset.testid = 'fake-youtube-frame'
        this.iframe = iframe
        element.replaceWith(iframe)
        const state = window as Window & { __streamGridFakePlayers?: FakePlayer[] }
        state.__streamGridFakePlayers ??= []
        state.__streamGridFakePlayers.push(this)
        queueMicrotask(() => options.events.onReady({ target: this }))
      }

      mute() {
        this.muted = true
      }

      unMute() {
        this.muted = false
      }

      setVolume(volume: number) {
        this.volume = volume
      }

      isMuted() {
        return this.muted
      }

      playVideo() {
        this.playCalls += 1
        this.options.events.onStateChange({ data: 1 })
      }

      pauseVideo() {
        this.pauseCalls += 1
        this.options.events.onStateChange({ data: 2 })
      }

      emitState(state: number) {
        this.options.events.onStateChange({ data: state })
      }

      emitError(code: number) {
        this.options.events.onError({ data: code })
      }

      destroy() {
        this.destroyed = true
        this.iframe.remove()
      }
    }

    const state = window as Window & { YT?: { Player: typeof FakePlayer } }
    state.YT = { Player: FakePlayer }
  })
}

async function mockFullscreen(page: Page) {
  await page.addInitScript(() => {
    let fullscreenElement: Element | null = null
    const state = window as Window & { __rejectNextFullscreen?: boolean }

    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => fullscreenElement,
    })
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
      configurable: true,
      writable: true,
      value(this: HTMLElement) {
        if (state.__rejectNextFullscreen) {
          state.__rejectNextFullscreen = false
          return Promise.reject(new DOMException('fullscreen denied', 'NotAllowedError'))
        }
        fullscreenElement = this
        document.dispatchEvent(new Event('fullscreenchange'))
        return Promise.resolve()
      },
    })
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      writable: true,
      value() {
        fullscreenElement = null
        document.dispatchEvent(new Event('fullscreenchange'))
        return Promise.resolve()
      },
    })
  })
}

async function dispatchPaste(page: Page, selector: string, value: string) {
  await page.evaluate(({ selector: targetSelector, value: text }) => {
    const target = document.querySelector<HTMLElement>(targetSelector)
    if (!target) throw new Error(`Missing paste target: ${targetSelector}`)
    const transfer = new DataTransfer()
    transfer.setData('text/plain', text)
    target.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: transfer }))
  }, { selector, value })
}

async function dispatchDrop(page: Page, selector: string, value: string) {
  await page.evaluate(({ selector: targetSelector, value: text }) => {
    const target = document.querySelector<HTMLElement>(targetSelector)
    if (!target) throw new Error(`Missing drop target: ${targetSelector}`)
    const transfer = new DataTransfer()
    transfer.setData('text/uri-list', text)
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer }))
  }, { selector, value })
}

const shareSnapshotSource: Configuration = {
  version: 1,
  id: 'shared-source',
  name: '來源配置',
  layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
  slots: ['stream-share-first', null, 'stream-share-second', null],
  streams: {
    'stream-share-first': { id: 'stream-share-first', videoId: 'dQw4w9WgXcQ', name: '分享第一路' },
    'stream-share-second': { id: 'stream-share-second', videoId: 'aaaaaaaaaaa', name: '分享第二路' },
  },
  primarySlot: 2,
  overflow: [],
}
const shareHash = encodeShareHash(shareSnapshotSource)

for (const base of ['/', '/StreamBuffet/']) {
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
      await expect(page.getByRole('heading', { name: 'StreamBuffet' })).toBeVisible()
      await expect(page.getByTestId('stream-grid')).toHaveCSS('display', 'grid')
      await expect(page.locator('header [data-testid=settings-toggle]')).toHaveAttribute('aria-expanded', 'false')
      await expect(page.locator('footer').getByTestId('policy-entry')).toBeVisible()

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
        expect.objectContaining({ src: './icons/streambuffet-192.png', sizes: '192x192', type: 'image/png' }),
        expect.objectContaining({ src: './icons/streambuffet-512.png', sizes: '512x512', type: 'image/png' }),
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
  await mockYouTubeIframeApi(page)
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

    await page.getByTestId('settings-toggle').click()
    await page.getByLabel('欄').selectOption('3')
    await page.getByRole('button', { name: '關閉設定' }).click()
    await expect(page.getByTestId('watch-toolbar')).toBeHidden()
    for (const [index, name] of [[1, '第二格'], [2, '第三格'], [3, '第四格'], [4, '第五格'], [5, '第六格']] as const) {
      const slot = page.getByTestId(`grid-slot-${index + 1}`)
      await slot.getByLabel('YouTube 網址').fill(`https://www.youtube.com/live/${String(index).padStart(11, '0')}`)
      await slot.getByLabel('名稱').fill(name)
      await slot.getByRole('button', { name: '加入這格' }).click()
    }
    await page.getByTestId('settings-toggle').click()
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

test('頁首收折串流欄位保留草稿，問號支援雙語與鍵盤關閉', async ({ page }) => {
  const server = await preview({ configFile: false, base: '/', preview: { host: '127.0.0.1', port: 0 } })
  try {
    await page.goto(server.resolvedUrls!.local[0]!)
    await acceptConsent(page)
    const header = page.locator('header')
    const edit = header.getByTestId('edit-mode-toggle')
    const name = page.getByTestId('grid-slot-1').getByLabel('名稱')
    await expect(header).toContainText('多場直播，一眼掌握')
    await name.fill('草稿')
    await edit.click()
    await expect(page.locator('.slot-form:visible')).toHaveCount(0)
    await expect(edit).toHaveAccessibleName('編輯串流網址與名稱')
    await edit.click()
    await expect(name).toHaveValue('草稿')
    await expect(edit).toHaveAccessibleName('收起串流網址與名稱')
    await edit.click()
    await page.keyboard.press('A')
    await expect(page.getByTestId('grid-slot-1').getByLabel('YouTube 網址')).toBeFocused()
    const help = page.locator('#shortcut-help')
    const toggle = header.getByRole('button', { name: '快捷鍵與使用說明' })
    await expect(help).toBeHidden()
    await header.getByTestId('settings-toggle').click()
    await toggle.click()
    await expect(help).toBeVisible()
    await expect(help.locator('kbd')).toHaveCount(7)
    await expect(help).toContainText('200 × 200 px')
    await page.keyboard.press('Escape')
    await expect(help).toBeHidden()
    await expect(page.getByTestId('watch-toolbar')).toBeVisible()
    await header.getByTestId('settings-toggle').click()
    await toggle.click()
    await page.locator('.brand-title').click()
    await expect(help).toBeHidden()
    await page.getByTestId('language-select').selectOption('en')
    await page.setViewportSize({ width: 320, height: 480 })
    await header.getByRole('button', { name: 'Shortcuts and tips' }).click()
    await expect(help).toContainText('9 tiles')
    for (const element of [header, help]) {
      expect(await element.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    }
  } finally {
    await server.close()
  }
})

test('設定抽屜手動收折、快捷鍵與文字輸入邊界', async ({ page }) => {
  await mockYouTubeIframeApi(page)
  await mockFullscreen(page)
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

    const toolbar = page.getByTestId('watch-toolbar')
    await expect(toolbar).toBeHidden()
    await page.getByTestId('settings-toggle').click()
    await expect(toolbar).toContainText('配置')
    await expect(toolbar).toContainText('版面')
    await expect(toolbar).toContainText('音量')
    await expect(toolbar.getByTestId('edit-mode-toggle')).toHaveCount(0)
    await expect(toolbar).toContainText('分享')
    await expect(toolbar).toContainText('全螢幕')
    expect(await toolbar.locator('svg').count()).toBeGreaterThan(5)

    const firstSlot = page.getByTestId('grid-slot-1')
    const secondSlot = page.getByTestId('grid-slot-2')
    await firstSlot.getByLabel('YouTube 網址').fill('https://youtu.be/dQw4w9WgXcQ')
    await firstSlot.getByRole('button', { name: '加入這格' }).click()
    await secondSlot.getByLabel('YouTube 網址').fill('https://youtu.be/aaaaaaaaaaa')
    await secondSlot.getByRole('button', { name: '加入這格' }).click()
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.length ?? 0)).toBe(2)

    await page.locator('.brand-title').click()
    await page.keyboard.press('1')
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.muted))).toEqual([false, true])
    await expect(firstSlot).toHaveClass(/stream-slot-audio-active/)
    await page.keyboard.press('M')
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.muted))).toEqual([true, true])
    await page.keyboard.press('M')
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.muted))).toEqual([false, true])

    await page.keyboard.press('Shift+2')
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.getAttribute('data-fullscreen-stream-id') ?? null)).toBe('stream-aaaaaaaaaaa')
    await page.keyboard.press('Escape')
    await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()
    await page.keyboard.press('F')
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className ?? null)).toBe('grid-viewport')
    await page.keyboard.press('Escape')
    await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()

    const emptyUrl = page.getByTestId('grid-slot-3').getByLabel('YouTube 網址')
    await emptyUrl.fill('')
    await emptyUrl.focus()
    await page.keyboard.type('f')
    await expect(emptyUrl).toHaveValue('f')
    await page.keyboard.press('F')
    await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()
    await page.evaluate(() => {
      const editable = document.createElement('div')
      editable.setAttribute('contenteditable', '')
      editable.dataset.testid = 'contenteditable-shortcut-probe'
      document.body.append(editable)
      editable.focus()
    })
    await page.keyboard.press('F')
    await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()
    await page.locator('.brand-title').click()
    await page.keyboard.press('A')
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-input-kind') ?? null)).toBe('url')

    await page.locator('.brand-title').click()
    await page.keyboard.press('H')
    await expect(toolbar).toBeHidden()
    await page.keyboard.press('H')
    await expect(toolbar).not.toBeHidden()
    await page.mouse.move(24, 24)
    await page.waitForTimeout(3150)
    await expect(toolbar).toBeVisible()
    await page.keyboard.press('Escape')
    await page.mouse.move(120, 120)
    await expect(toolbar).toBeHidden()
    await expect(page.getByTestId('settings-toggle')).toBeFocused()
  } finally {
    await server.close()
  }
})

test('貼上與拖入連結填入指定或第一空格，滿格不覆寫', async ({ page }) => {
  await mockYouTubeIframeApi(page)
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

    const firstSlot = page.getByTestId('grid-slot-1')
    const secondSlot = page.getByTestId('grid-slot-2')
    const thirdSlot = page.getByTestId('grid-slot-3')
    const fourthSlot = page.getByTestId('grid-slot-4')
    await dispatchPaste(page, '[data-testid="grid-slot-1"]', 'https://youtu.be/bbbbbbbbbbb')
    await expect(firstSlot.getByLabel('YouTube 網址')).toHaveValue('https://www.youtube.com/watch?v=bbbbbbbbbbb')
    await dispatchDrop(page, '[data-testid="grid-slot-2"]', 'https://youtu.be/ccccccccccc')
    await expect(secondSlot.getByLabel('YouTube 網址')).toHaveValue('https://www.youtube.com/watch?v=ccccccccccc')

    await firstSlot.getByRole('button', { name: '加入這格' }).click()
    await secondSlot.getByRole('button', { name: '加入這格' }).click()
    await page.getByTestId('settings-toggle').click()
    await expect(page.getByText('已加入 2 路')).toBeVisible()

    await dispatchPaste(page, '.grid-viewport', 'https://example.com/not-youtube')
    await expect(page.getByTestId('link-import-notice')).toContainText('請輸入有效的 YouTube')
    await dispatchPaste(page, '.grid-viewport', 'https://youtu.be/ddddddddddd')
    await expect(thirdSlot.getByLabel('YouTube 網址')).toHaveValue('https://www.youtube.com/watch?v=ddddddddddd')
    await dispatchDrop(page, '[data-testid="grid-slot-4"]', 'https://youtu.be/eeeeeeeeeee')
    await expect(fourthSlot.getByLabel('YouTube 網址')).toHaveValue('https://www.youtube.com/watch?v=eeeeeeeeeee')

    await thirdSlot.getByRole('button', { name: '加入這格' }).click()
    await fourthSlot.getByRole('button', { name: '加入這格' }).click()
    await expect(page.getByText('已加入 4 路')).toBeVisible()

    await dispatchPaste(page, '.grid-viewport', 'https://youtu.be/ffffffffff1')
    await expect(page.getByTestId('link-import-notice')).toContainText('沒有空白格位')
    await expect(firstSlot.getByLabel('YouTube 網址')).toHaveValue('https://www.youtube.com/watch?v=bbbbbbbbbbb')
  } finally {
    await server.close()
  }
})

test('主副版面交換格位不重載播放器且音源跟隨原串流', async ({ page }) => {
  await mockYouTubeIframeApi(page)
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

    for (let index = 0; index < 4; index += 1) {
      const slot = page.getByTestId(`grid-slot-${index + 1}`)
      await slot.getByLabel('YouTube 網址').fill(`https://youtu.be/${String(index).padStart(11, '0')}`)
      await slot.getByLabel('名稱').fill(`串流 ${index + 1}`)
      await slot.getByRole('button', { name: '加入這格' }).click()
    }
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.length ?? 0)).toBe(4)

    await page.getByTestId('settings-toggle').click()
    await page.getByLabel('主副版面').selectOption('one-plus-three')
    await expect(page.getByTestId('stream-grid')).toHaveClass(/stream-grid-one-plus-three/)
    await page.getByTestId('grid-slot-1').getByRole('button', { name: '啟用第 1 格聲音' }).click()
    await expect(page.getByRole('status').filter({ hasText: '目前聲音：串流 1' })).toBeVisible()

    await page.getByTestId('grid-slot-2').getByRole('button', { name: '設為第 2 格主格' }).click()
    await expect(page.getByTestId('grid-slot-2')).toHaveAttribute('data-primary', 'true')
    await expect(page.getByRole('status').filter({ hasText: '目前聲音：串流 1' })).toBeVisible()

    await swapFirstTwo(page)
    await expect(page.getByTestId('grid-slot-2').getByLabel('名稱')).toHaveValue('串流 1')
    await expect(page.getByTestId('grid-slot-1').getByLabel('名稱')).toHaveValue('串流 2')
    await expect(page.getByRole('status').filter({ hasText: '目前聲音：串流 1' })).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.length ?? 0)).toBe(4)

    await page.getByLabel('主副版面').selectOption('one-plus-five')
    for (const index of [4, 5]) {
      const slot = page.getByTestId(`grid-slot-${index + 1}`)
      await slot.getByLabel('YouTube 網址').fill(`https://youtu.be/${String(index).padStart(11, '0')}`)
      await slot.getByLabel('名稱').fill(`串流 ${index + 1}`)
      await slot.getByRole('button', { name: '加入這格' }).click()
    }
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.filter(player => !player.destroyed).length ?? 0)).toBe(6)

    await page.getByLabel('主副版面').selectOption('one-plus-three')
    await expect(page.getByRole('region', { name: '待恢復串流' })).toContainText('串流 5')
    await expect(page.getByRole('region', { name: '待恢復串流' })).toContainText('串流 6')
    await page.getByLabel('主副版面').selectOption('grid')
    await page.getByLabel('列').selectOption('2')
    await page.getByLabel('欄').selectOption('2')
    await expect(page.getByRole('region', { name: '待恢復串流' })).toContainText('串流 5')
    await page.getByLabel('欄').selectOption('3')
    await expect(page.getByRole('region', { name: '待恢復串流' })).toHaveCount(0)
    await expect(page.getByTestId('stream-grid').getByRole('textbox', { name: '名稱', exact: true })).toHaveCount(6)
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.filter(player => !player.destroyed).length ?? 0)).toBe(6)
  } finally {
    await server.close()
  }
})

test('自動排列加入第七路時只顯示一次效能提醒', async ({ page }) => {
  await mockYouTubeIframeApi(page)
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
    await page.getByTestId('settings-toggle').click()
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

test('播放器以穩定串流識別管理，替換與移除只處理對應實例', async ({ page }) => {
  await mockYouTubeIframeApi(page)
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

    const firstSlot = page.getByTestId('grid-slot-1')
    const secondSlot = page.getByTestId('grid-slot-2')
    await firstSlot.getByLabel('YouTube 網址').fill('https://youtu.be/dQw4w9WgXcQ')
    await firstSlot.getByRole('button', { name: '加入這格' }).click()
    await expect(firstSlot.getByTestId('player-host-1')).toBeVisible()
    await expect(firstSlot.getByTestId('player-host-1').locator('iframe')).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.length ?? 0)).toBe(1)
    expect(await page.evaluate(() => {
      const player = window.__streamGridFakePlayers?.[0]
      return player ? { vars: player.options.playerVars, muted: player.muted, volume: player.volume } : null
    })).toEqual({
      vars: expect.objectContaining({ autoplay: 0, controls: 1, playsinline: 1 }),
      muted: true,
      volume: 100,
    })

    await firstSlot.getByLabel('名稱').fill('改名不重建')
    await firstSlot.getByRole('button', { name: '更新這格' }).click()
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.length ?? 0)).toBe(1)

    await secondSlot.getByLabel('YouTube 網址').fill('https://youtu.be/aaaaaaaaaaa')
    await secondSlot.getByRole('button', { name: '加入這格' }).click()
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.length ?? 0)).toBe(2)

    await firstSlot.getByLabel('YouTube 網址').fill('https://youtu.be/bbbbbbbbbbb')
    await firstSlot.getByRole('button', { name: '更新這格' }).click()
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.length ?? 0)).toBe(3)
    await expect(firstSlot.getByTestId('player-host-1').locator('iframe')).toBeVisible()
    expect(await page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.destroyed))).toEqual([true, false, false])

    await firstSlot.getByRole('button', { name: '移除' }).click()
    await expect(firstSlot.getByLabel('YouTube 網址')).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.destroyed))).toEqual([true, false, true])
    await expect(secondSlot.getByTestId('player-host-2')).toBeVisible()
  } finally {
    await server.close()
  }
})

test('頁首播放與暫停只在點擊後執行，保留全域音量及唯一音源', async ({ page }) => {
  await mockYouTubeIframeApi(page)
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

    const firstSlot = page.getByTestId('grid-slot-1')
    const secondSlot = page.getByTestId('grid-slot-2')
    await firstSlot.getByLabel('YouTube 網址').fill('https://youtu.be/dQw4w9WgXcQ')
    await firstSlot.getByRole('button', { name: '加入這格' }).click()
    await secondSlot.getByLabel('YouTube 網址').fill('https://youtu.be/aaaaaaaaaaa')
    await secondSlot.getByRole('button', { name: '加入這格' }).click()
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.length ?? 0)).toBe(2)
    const playAll = page.locator('header').getByRole('button', { name: '全部播放' })
    const calls = () => page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.playCalls))
    expect(await calls()).toEqual([0, 0])
    await playAll.click()
    await expect(firstSlot).toContainText('播放中')
    await expect(secondSlot).toContainText('播放中')

    await page.getByTestId('settings-toggle').click()
    await page.getByLabel('全域音量').fill('37')
    await expect(page.getByLabel('全域音量')).toHaveValue('37')
    expect(await page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.volume))).toEqual([37, 37])

    await firstSlot.getByRole('button', { name: '啟用第 1 格聲音' }).click()
    await expect(firstSlot.getByRole('button', { name: '靜音第 1 格' })).toHaveAttribute('aria-pressed', 'true')
    expect(await page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.muted))).toEqual([false, true])

    await secondSlot.getByRole('button', { name: '啟用第 2 格聲音' }).click()
    expect(await page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.muted))).toEqual([true, false])
    await secondSlot.getByRole('button', { name: '靜音第 2 格' }).click()
    expect(await page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.muted))).toEqual([true, true])
    await expect(page.getByText('目前全靜音')).toBeVisible()

    await page.evaluate(() => {
      const players = window.__streamGridFakePlayers as unknown as Array<{ unMute(): void }>
      players[0]!.unMute()
    })
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.muted))).toEqual([false, true])
    await expect(firstSlot.getByRole('button', { name: '靜音第 1 格' })).toHaveAttribute('aria-pressed', 'true')

    await page.evaluate(() => {
      const players = window.__streamGridFakePlayers as unknown as Array<{ unMute(): void }>
      players[1]!.unMute()
    })
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.muted))).toEqual([true, false])

    const pauseAll = page.getByRole('button', { name: '全部暫停' })
    await expect(pauseAll).toBeEnabled()
    await pauseAll.click()
    await expect(firstSlot).toContainText('已暫停')
    await expect(secondSlot).toContainText('已暫停')
    expect(await page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.pauseCalls))).toEqual([1, 1])
    await expect(playAll).toBeEnabled()
    await playAll.click()
    await expect.poll(calls).toEqual([2, 2])
    await expect(pauseAll).toBeEnabled()
  } finally {
    await server.close()
  }
})

test('整面與單格全螢幕保留播放器、音源並提示逐格手動恢復', async ({ page }) => {
  await mockYouTubeIframeApi(page)
  await mockFullscreen(page)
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

    const firstSlot = page.getByTestId('grid-slot-1')
    const secondSlot = page.getByTestId('grid-slot-2')
    await firstSlot.getByLabel('YouTube 網址').fill('https://youtu.be/dQw4w9WgXcQ')
    await firstSlot.getByRole('button', { name: '加入這格' }).click()
    await secondSlot.getByLabel('YouTube 網址').fill('https://youtu.be/aaaaaaaaaaa')
    await secondSlot.getByRole('button', { name: '加入這格' }).click()
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.length ?? 0)).toBe(2)

    await page.evaluate(() => {
      const players = window.__streamGridFakePlayers as unknown as Array<{ playVideo(): void }>
      players[0]!.playVideo()
    })
    await firstSlot.getByRole('button', { name: '啟用第 1 格聲音' }).click()
    expect(await page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.muted))).toEqual([false, true])

    await page.getByTestId('settings-toggle').click()
    await page.getByTestId('fullscreen-grid').click()
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className ?? null)).toBe('grid-viewport')
    expect(await page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.pauseCalls))).toEqual([0, 0])
    await page.evaluate(() => document.exitFullscreen())
    await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()

    await secondSlot.getByRole('button', { name: '第 2 格全螢幕' }).click()
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.getAttribute('data-fullscreen-stream-id') ?? null)).toBe('stream-aaaaaaaaaaa')
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.pauseCalls))).toEqual([1, 0])
    expect(await page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.muted))).toEqual([true, false])
    expect(await page.evaluate(() => window.__streamGridFakePlayers?.map(player => player.playCalls))).toEqual([1, 0])

    await page.evaluate(() => document.exitFullscreen())
    await expect(page.getByTestId('fullscreen-notice')).toBeVisible()
    expect(await page.evaluate(() => window.__streamGridFakePlayers?.map(player => ({ muted: player.muted, destroyed: player.destroyed, playCalls: player.playCalls })))).toEqual([
      { muted: false, destroyed: false, playCalls: 1 },
      { muted: true, destroyed: false, playCalls: 0 },
    ])
    await expect(page.getByText('目前聲音：未命名串流')).toBeVisible()
  } finally {
    await server.close()
  }
})

test('拒絕單格全螢幕時不改變播放與音源狀態', async ({ page }) => {
  await mockYouTubeIframeApi(page)
  await mockFullscreen(page)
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

    const firstSlot = page.getByTestId('grid-slot-1')
    const secondSlot = page.getByTestId('grid-slot-2')
    await firstSlot.getByLabel('YouTube 網址').fill('https://youtu.be/dQw4w9WgXcQ')
    await firstSlot.getByRole('button', { name: '加入這格' }).click()
    await secondSlot.getByLabel('YouTube 網址').fill('https://youtu.be/aaaaaaaaaaa')
    await secondSlot.getByRole('button', { name: '加入這格' }).click()
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.length ?? 0)).toBe(2)
    await page.evaluate(() => {
      const player = window.__streamGridFakePlayers?.[0] as unknown as { playVideo(): void }
      player.playVideo()
    })
    await firstSlot.getByRole('button', { name: '啟用第 1 格聲音' }).click()

    await page.evaluate(() => {
      window.__rejectNextFullscreen = true
    })
    await secondSlot.getByRole('button', { name: '第 2 格全螢幕' }).click()
    await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()
    expect(await page.evaluate(() => ({
      muted: window.__streamGridFakePlayers?.map(player => player.muted),
      pauseCalls: window.__streamGridFakePlayers?.map(player => player.pauseCalls),
      playCalls: window.__streamGridFakePlayers?.map(player => player.playCalls),
    }))).toEqual({ muted: [false, true], pauseCalls: [0, 0], playCalls: [1, 0] })
    await expect(page.getByTestId('fullscreen-notice')).toHaveCount(0)
  } finally {
    await server.close()
  }
})

test('等待、結束與錯誤只影響原格，禁止嵌入可前往 YouTube', async ({ page }) => {
  await mockYouTubeIframeApi(page)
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

    const firstSlot = page.getByTestId('grid-slot-1')
    const secondSlot = page.getByTestId('grid-slot-2')
    await firstSlot.getByLabel('YouTube 網址').fill('https://youtu.be/dQw4w9WgXcQ')
    await firstSlot.getByRole('button', { name: '加入這格' }).click()
    await secondSlot.getByLabel('YouTube 網址').fill('https://youtu.be/aaaaaaaaaaa')
    await secondSlot.getByRole('button', { name: '加入這格' }).click()
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.length ?? 0)).toBe(2)

    await page.evaluate(() => {
      const player = window.__streamGridFakePlayers?.[0] as unknown as { emitState(state: number): void }
      player.emitState(3)
    })
    await expect(firstSlot).toContainText('載入中')
    await expect(secondSlot).toContainText('等待你使用播放器控制項')

    await page.evaluate(() => {
      const player = window.__streamGridFakePlayers?.[0] as unknown as { emitState(state: number): void }
      player.emitState(0)
    })
    await expect(firstSlot).toContainText('已結束')
    await expect(firstSlot).toHaveCount(1)

    await page.evaluate(() => {
      const player = window.__streamGridFakePlayers?.[0] as unknown as { emitError(code: number): void }
      player.emitError(100)
    })
    await expect(firstSlot).toContainText('播放器載入失敗')
    await firstSlot.getByRole('button', { name: '重試載入' }).click()
    await expect.poll(() => page.evaluate(() => window.__streamGridFakePlayers?.length ?? 0)).toBe(3)
    await expect(firstSlot.getByTestId('player-host-1').locator('iframe')).toBeVisible()

    await page.evaluate(() => {
      const player = window.__streamGridFakePlayers?.[2] as unknown as { emitError(code: number): void }
      player.emitError(150)
    })
    await expect(firstSlot).toContainText('禁止嵌入播放器')
    await expect(firstSlot.getByRole('link', { name: '前往 YouTube 播放' })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')

    await page.evaluate(() => {
      const player = window.__streamGridFakePlayers?.[1] as unknown as { emitState(state: number): void }
      player.emitState(1)
    })
    await expect(secondSlot).toContainText('播放中')
    await expect(secondSlot).toHaveCount(1)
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
    await page.goto(new URL(shareHash, url).href)
    await expect(page.getByTestId('consent-gate')).toBeVisible()
    await expect(page.getByTestId('workspace')).toHaveCount(0)
    await page.getByTestId('language-select').selectOption('en')
    await page.getByRole('button', { name: 'Not now' }).click()
    await expect(page.getByTestId('consent-gate')).toContainText('Players are off')
    await expect(page.getByTestId('workspace')).toHaveCount(0)
    expect(unexpected).toEqual([])
  } finally {
    await server.close()
  }
})

test('分享連結使用獨立暫存工作區，編輯重整保留且另存不覆寫原配置', async ({ page }) => {
  await mockYouTubeIframeApi(page)
  await page.addInitScript(() => {
    if (sessionStorage.getItem('share-local-seeded')) return
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
    localStorage.setItem('streamgrid.configurations', JSON.stringify({
      version: 1,
      revision: 7,
      activeId: 'default',
      configurations: [{
        version: 1,
        id: 'default',
        name: '球賽配置',
        layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
        slots: ['stream-basketball', null, null, null],
        streams: {
          'stream-basketball': { id: 'stream-basketball', videoId: 'bbbbbbbbbbb', name: '球賽原件' },
        },
        primarySlot: null,
        overflow: [],
      }],
    }))
    sessionStorage.setItem('share-local-seeded', '1')
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(new URL(shareHash, url).href)
    await expect(page.getByTestId('workspace')).toBeVisible()
    await page.getByTestId('settings-toggle').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('__share__')
    await expect(page.getByTestId('grid-slot-1').getByLabel('名稱')).toHaveValue('分享第一路')
    await expect(page.getByTestId('grid-slot-2').getByLabel('名稱')).toHaveValue('')
    const beforeLocalStorage = await page.evaluate(() => localStorage.getItem('streamgrid.configurations'))

    await page.getByTestId('grid-slot-1').getByLabel('名稱').fill('改過的分享路')
    await page.getByTestId('grid-slot-1').getByRole('button', { name: '更新這格' }).click()
    await page.reload()
    await page.getByTestId('settings-toggle').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('__share__')
    await expect(page.getByTestId('grid-slot-1').getByLabel('名稱')).toHaveValue('改過的分享路')
    expect(await page.evaluate(() => localStorage.getItem('streamgrid.configurations'))).toBe(beforeLocalStorage)

    await page.getByTestId('save-share-configuration').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('configuration-1')
    await expect(page.getByTestId('grid-slot-1').getByLabel('名稱')).toHaveValue('改過的分享路')
    expect(await page.evaluate(() => location.hash)).toBe('')
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('streamgrid.configurations') ?? '{}') as {
      revision?: number
      activeId?: string
      configurations?: Array<{ id: string; name: string; streams: Record<string, { name?: string }> }>
    })
    expect(stored.revision).toBe(8)
    expect(stored.activeId).toBe('configuration-1')
    expect(stored.configurations?.map(configuration => configuration.id)).toEqual(['default', 'configuration-1'])
    expect(stored.configurations?.[0]?.name).toBe('球賽配置')
    expect(Object.values(stored.configurations?.[0]?.streams ?? {})[0]?.name).toBe('球賽原件')

    await page.reload()
    await page.getByTestId('settings-toggle').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('configuration-1')
    await page.getByTestId('share-configuration').click()
    await expect(page.getByTestId('share-link')).toHaveValue(/#share\/v1\//)
  } finally {
    await server.close()
  }
})

test('其他 browser context 可由分享 hash 重建，且不讀取本機配置', async ({ browser }) => {
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  const context = await browser.newContext()
  const page = await context.newPage()
  try {
    await mockYouTubeIframeApi(page)
    await page.addInitScript(() => {
      localStorage.setItem('streamgrid.consent', 'granted')
      localStorage.setItem('streamgrid.language', 'zh-Hant')
    })
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.route('**/*', route => {
      if (route.request().url().startsWith(url)) return route.continue()
      return route.abort()
    })
    await page.goto(new URL(shareHash, url).href)

    await expect(page.getByTestId('workspace')).toBeVisible()
    await page.getByTestId('settings-toggle').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('__share__')
    await expect(page.getByTestId('grid-slot-1').getByLabel('名稱')).toHaveValue('分享第一路')
    await expect(page.getByTestId('grid-slot-3').getByLabel('名稱')).toHaveValue('分享第二路')
    expect(await page.evaluate(() => localStorage.getItem('streamgrid.configurations'))).toBeNull()
  } finally {
    await context.close()
    await server.close()
  }
})

test('無效分享輸入只提示，不改既有本機配置', async ({ page }) => {
  await mockYouTubeIframeApi(page)
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
    localStorage.setItem('streamgrid.configurations', JSON.stringify({
      version: 1,
      revision: 3,
      activeId: 'default',
      configurations: [{
        version: 1,
        id: 'default',
        name: '球賽配置',
        layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
        slots: ['stream-basketball', null, null, null],
        streams: {
          'stream-basketball': { id: 'stream-basketball', videoId: 'bbbbbbbbbbb', name: '球賽原件' },
        },
        primarySlot: null,
        overflow: [],
      }],
    }))
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(new URL('#share/v2/not-a-snapshot', url).href)
    await expect(page.getByTestId('workspace')).toBeVisible()
    const before = await page.evaluate(() => localStorage.getItem('streamgrid.configurations'))
    await expect(page.getByTestId('link-import-notice')).toContainText('分享連結無效')
    await page.getByTestId('settings-toggle').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('default')
    await expect(page.getByTestId('grid-slot-1').getByLabel('名稱')).toHaveValue('球賽原件')
    expect(await page.evaluate(() => localStorage.getItem('streamgrid.configurations'))).toBe(before)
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
      ['en-US', 'en', 'Watch multiple streams together'],
      ['zh-TW', 'zh-Hant', '一個畫面，追多場直播'],
    ] as const) {
      const context = await browser.newContext({ locale })
      const page = await context.newPage()
      await page.goto(url)
      await expect(page.getByTestId('language-select')).toHaveValue(language)
      await expect(page.getByTestId('consent-gate')).toContainText(expectedCopy)
      const notice = page.getByTestId('consent-gate')
      const policy = notice.getByTestId('policy-document')
      await expect(policy).toBeHidden()
      await expect(notice.getByRole('link')).toHaveAttribute('href', 'https://www.youtube.com/t/terms')
      await expect(notice.locator('.consent-choice')).toContainText(language === 'en' ? 'agree to the Privacy Policy' : '同意隱私政策')
      await notice.locator('summary').click()
      await expect(policy).toBeVisible()
      await expect(policy.getByRole('link', { name: 'GitHub Issues' })).toBeVisible()
      await notice.locator('summary').click()
      expect(await page.evaluate(() => localStorage.getItem('streamgrid.consent'))).toBeNull()
      await expect(page.getByTestId('workspace')).toHaveCount(0)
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
    await expect(page.getByTestId('consent-gate')).toContainText('Watch multiple streams together')
    await page.getByRole('button', { name: 'Get started' }).click()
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
    await page.getByTestId('settings-toggle').click()
    await expect(page.getByLabel('Layout mode')).toBeVisible()

    const trigger = page.getByTestId('policy-entry')
    const dialog = page.getByRole('dialog', { name: 'Terms and Privacy Policy' })
    await trigger.scrollIntoViewIfNeeded()
    const gridBox = await page.getByTestId('stream-grid').boundingBox()
    await trigger.click()
    await expect(dialog).toBeVisible()
    expect(await page.getByTestId('stream-grid').boundingBox()).toEqual(gridBox)
    await expect(dialog).toContainText('Posts are public.')
    await expect(dialog.getByRole('link', { name: 'GitHub Issues' })).toHaveAttribute('href', 'https://github.com/FatJohn/StreamBuffet/issues')
    await dialog.getByRole('heading', { name: 'Privacy Policy', exact: true }).click()
    await page.keyboard.press('H')
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(trigger).toBeFocused()
    await expect(page.getByLabel('Layout mode')).toBeVisible()
    await trigger.click()
    await page.mouse.click(5, 5)
    await expect(dialog).toBeHidden()
    await page.getByTestId('settings-toggle').click()
    await page.setViewportSize({ width: 320, height: 480 })
    await trigger.click()
    await dialog.getByTestId('policy-document').evaluate(node => { node.scrollTop = node.scrollHeight })
    await dialog.getByRole('button', { name: 'Dismiss' }).click()
    await expect(dialog).toBeHidden()

    await page.reload()
    await expect(page.getByTestId('consent-gate')).toHaveCount(0)
    await expect(page.getByTestId('language-select')).toHaveValue('en')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await page.getByTestId('settings-toggle').click()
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
    await page.getByRole('button', { name: 'Get started' }).click()
    await expect(page.getByTestId('workspace')).toBeVisible()
    await expect(page.locator('.storage-notice')).toContainText('consent choice could not be saved')
  } finally {
    await server.close()
  }
})

test('配置可新增、改名、複製、切換、刪除並在重開後還原', async ({ browser }) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  await mockYouTubeIframeApi(page)
  await mockFullscreen(page)
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('streamgrid-corruption-seeded')) {
      localStorage.setItem('streamgrid.configurations', '{not-json')
      sessionStorage.setItem('streamgrid-corruption-seeded', '1')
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
    await page.getByTestId('language-select').selectOption('zh-Hant')
    await expect(page.locator('.storage-notice')).toContainText('資料損壞')
    await acceptConsent(page)

    const firstSlot = page.getByTestId('grid-slot-1')
    await firstSlot.getByLabel('YouTube 網址').fill('https://youtu.be/dQw4w9WgXcQ')
    await firstSlot.getByLabel('名稱').fill('原件串流')
    await firstSlot.getByRole('button', { name: '加入這格' }).click()
    await page.getByTestId('settings-toggle').click()
    await page.getByLabel('主副版面').selectOption('one-plus-three')
    await firstSlot.getByRole('button', { name: '設為第 1 格主格' }).click()

    await page.getByTestId('configuration-name').fill('主配置')
    await page.getByTestId('rename-configuration').click()
    await expect(page.getByTestId('configuration-name')).toHaveValue('主配置')
    await page.getByLabel('全域音量').fill('42')

    await page.getByTestId('duplicate-configuration').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('configuration-1')
    await expect(page.getByTestId('configuration-name')).toHaveValue('主配置 副本')
    await page.getByTestId('configuration-name').fill('副本配置')
    await page.getByTestId('rename-configuration').click()
    await page.getByTestId('grid-slot-1').getByLabel('名稱').fill('副本串流')
    await page.getByTestId('grid-slot-1').getByRole('button', { name: '更新這格' }).click()

    await page.getByTestId('configuration-select').selectOption('default')
    await expect(page.getByTestId('configuration-name')).toHaveValue('主配置')
    await expect(page.getByTestId('grid-slot-1').getByLabel('名稱')).toHaveValue('原件串流')

    await page.getByTestId('new-configuration').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('configuration-2')
    await page.getByTestId('configuration-name').fill('待刪配置')
    await page.getByTestId('rename-configuration').click()
    await expect(page.getByTestId('configuration-select').locator('option')).toHaveCount(3)
    await page.getByTestId('delete-configuration').click()
    await expect(page.getByTestId('configuration-select').locator('option')).toHaveCount(2)
    await page.getByTestId('configuration-select').selectOption('default')
    await page.getByTestId('new-configuration').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('configuration-3')
    await page.getByTestId('delete-configuration').click()
    await expect(page.getByTestId('configuration-select').locator('option')).toHaveCount(2)
    await page.getByTestId('configuration-select').selectOption('default')

    await page.getByTestId('grid-slot-1').getByRole('button', { name: '啟用第 1 格聲音' }).click()
    await expect(page.getByRole('status').filter({ hasText: '目前聲音：原件串流' })).toBeVisible()
    await page.getByTestId('fullscreen-grid').click()
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className ?? null)).toBe('grid-viewport')
    await expect(page.getByTestId('language-select')).toBeEnabled()
    await page.getByTestId('language-select').selectOption('en')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect.poll(() => page.evaluate(() => localStorage.getItem('streamgrid.language'))).toBe('en')

    await page.reload()
    await expect(page.getByTestId('workspace')).toBeVisible()
    await page.getByTestId('settings-toggle').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('default')
    await expect(page.getByTestId('configuration-name')).toHaveValue('主配置')
    await expect(page.getByTestId('stream-grid')).toHaveClass(/stream-grid-one-plus-three/)
    await expect(page.getByTestId('grid-slot-1')).toHaveAttribute('data-primary', 'true')
    await expect(page.getByTestId('grid-slot-1').getByLabel('Name')).toHaveValue('原件串流')
    await expect(page.getByLabel('Global volume')).toHaveValue('42')
    await expect(page.getByRole('status').filter({ hasText: 'All audio muted' })).toBeVisible()
    expect(await page.evaluate(() => document.fullscreenElement)).toBeNull()
    expect(await page.evaluate(() => window.__streamGridFakePlayers?.every(player => player.muted))).toBe(true)
  } finally {
    await context.close()
    await server.close()
  }
})

test('單獨切換版面後重開仍還原版面', async ({ page }) => {
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await acceptConsent(page)
    await page.getByTestId('settings-toggle').click()
    await page.getByLabel('主副版面').selectOption('one-plus-three')
    await expect(page.getByTestId('stream-grid')).toHaveClass(/stream-grid-one-plus-three/)
    await expect.poll(() => page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('streamgrid.configurations') ?? '{}') as {
        configurations?: Array<{ layout?: { variant?: string } }>
      }
      return stored.configurations?.[0]?.layout?.variant ?? null
    })).toBe('one-plus-three')

    await page.reload()
    await expect(page.getByTestId('workspace')).toBeVisible()
    await expect(page.getByTestId('stream-grid')).toHaveClass(/stream-grid-one-plus-three/)
  } finally {
    await server.close()
  }
})

test('配置切換無法退出全螢幕時保留狀態並顯示提示', async ({ page }) => {
  await mockFullscreen(page)
  await page.addInitScript(() => {
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      writable: true,
      value: () => Promise.reject(new DOMException('exit denied', 'NotAllowedError')),
    })
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await acceptConsent(page)
    await page.getByTestId('settings-toggle').click()
    await page.getByTestId('fullscreen-grid').click()
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className ?? null)).toBe('grid-viewport')

    await page.getByTestId('new-configuration').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('default')
    await expect(page.getByTestId('fullscreen-notice')).toContainText('配置尚未切換')
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className ?? null)).toBe('grid-viewport')
  } finally {
    await server.close()
  }
})

test('舊分頁自動保存時不覆寫另一分頁的新配置', async ({ browser }) => {
  const context = await browser.newContext()
  const firstPage = await context.newPage()
  const secondPage = await context.newPage()
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await firstPage.goto(url)
    await acceptConsent(firstPage)
    await secondPage.goto(url)
    await expect(secondPage.getByTestId('workspace')).toBeVisible()

    await firstPage.getByTestId('settings-toggle').click()
    await firstPage.getByTestId('new-configuration').click()
    await expect(firstPage.getByTestId('configuration-select')).toHaveValue('configuration-1')

    await secondPage.getByTestId('settings-toggle').click()
    await secondPage.getByTestId('configuration-name').fill('舊分頁改名')
    await secondPage.getByTestId('rename-configuration').click()
    await expect(secondPage.locator('.storage-notice')).toContainText('其他分頁更新')
    await expect(secondPage.getByTestId('configuration-select')).toHaveValue('default')
    await expect.poll(() => secondPage.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('streamgrid.configurations') ?? '{}') as { configurations?: { id: string }[] }
      return stored.configurations?.map(configuration => configuration.id) ?? []
    })).toEqual(['default', 'configuration-1'])
  } finally {
    await context.close()
    await server.close()
  }
})

test('同時自動保存時一方衝突且不靜默覆寫', async ({ browser }) => {
  const context = await browser.newContext()
  const firstPage = await context.newPage()
  const secondPage = await context.newPage()
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await firstPage.goto(url)
    await acceptConsent(firstPage)
    await secondPage.goto(url)
    await expect(secondPage.getByTestId('workspace')).toBeVisible()

    await firstPage.getByTestId('settings-toggle').click()
    await secondPage.getByTestId('settings-toggle').click()
    await Promise.all([
      firstPage.getByTestId('configuration-name').fill('第一分頁改名'),
      secondPage.getByTestId('configuration-name').fill('第二分頁改名'),
    ])
    await Promise.all([
      firstPage.getByTestId('rename-configuration').click(),
      secondPage.getByTestId('rename-configuration').click(),
    ])

    await expect.poll(async () => (
      await Promise.all([
        firstPage.locator('.storage-notice').count(),
        secondPage.locator('.storage-notice').count(),
      ])
    ).reduce((total, count) => total + count, 0)).toBe(1)
    const stored = await firstPage.evaluate(() => JSON.parse(
      localStorage.getItem('streamgrid.configurations') ?? '{}',
    ) as { revision?: number; configurations?: { name: string }[] })
    expect(stored.revision).toBe(1)
    expect(['第一分頁改名', '第二分頁改名']).toContain(stored.configurations?.[0]?.name)
  } finally {
    await context.close()
    await server.close()
  }
})

test('同分頁等待保存時不遺失下一筆配置變更', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
    const locks = navigator.locks
    const originalRequest = locks.request.bind(locks)
    let release: (() => void) | undefined
    const gate = new Promise<void>(resolve => { release = resolve })
    let first = true
    const state = window as Window
    state.__releaseConfigurationLock = release
    locks.request = ((name: string, callback: () => unknown) => originalRequest(name, async () => {
      if (first) {
        first = false
        state.__configurationLockEntered = true
        await gate
      }
      return callback()
    })) as typeof locks.request
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('workspace')).toBeVisible()
    const firstSlot = page.getByTestId('grid-slot-1')
    await firstSlot.getByLabel('YouTube 網址').fill('https://youtu.be/dQw4w9WgXcQ')
    await firstSlot.getByRole('button', { name: '加入這格' }).click()
    await expect.poll(() => page.evaluate(() => Boolean(window.__configurationLockEntered))).toBe(true)

    await page.getByTestId('settings-toggle').click()
    await page.getByLabel('主副版面').selectOption('one-plus-three')
    await page.evaluate(() => window.__releaseConfigurationLock?.())
    await expect(page.getByTestId('stream-grid')).toHaveClass(/stream-grid-one-plus-three/)
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem('streamgrid.configurations')
      if (!raw) return null
      return JSON.parse(raw).configurations[0].layout.variant as string
    })).toBe('one-plus-three')
  } finally {
    await server.close()
  }
})

test('配置切換等待保存時保留同期配置編輯', async ({ page }) => {
  await mockYouTubeIframeApi(page)
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
    const locks = navigator.locks
    const originalRequest = locks.request.bind(locks)
    const state = window as Window
    locks.request = ((name: string, callback: () => unknown) => originalRequest(name, async () => {
      if (state.__holdNextConfigurationLock) {
        state.__holdNextConfigurationLock = false
        state.__configurationLockEntered = true
        await new Promise<void>(resolve => { state.__releaseConfigurationLock = resolve })
      }
      return callback()
    })) as typeof locks.request
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('workspace')).toBeVisible()

    const firstSlot = page.getByTestId('grid-slot-1')
    await firstSlot.getByLabel('YouTube 網址').fill('https://youtu.be/dQw4w9WgXcQ')
    await firstSlot.getByLabel('名稱').fill('原始')
    await firstSlot.getByRole('button', { name: '加入這格' }).click()
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem('streamgrid.configurations')
      if (!raw) return null
      return JSON.parse(raw).configurations[0].streams['stream-dQw4w9WgXcQ'].name as string
    })).toBe('原始')

    await page.getByTestId('settings-toggle').click()
    await page.getByTestId('new-configuration').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('configuration-1')
    await page.getByTestId('configuration-select').selectOption('default')
    await expect(page.getByTestId('configuration-select')).toHaveValue('default')

    await page.evaluate(() => { window.__holdNextConfigurationLock = true })
    await page.getByTestId('configuration-select').selectOption('configuration-1')
    await expect.poll(() => page.evaluate(() => Boolean(window.__configurationLockEntered))).toBe(true)

    await firstSlot.getByLabel('名稱').fill('同期編輯')
    await firstSlot.getByRole('button', { name: '更新這格' }).click()
    await page.evaluate(() => window.__releaseConfigurationLock?.())

    await expect(page.getByTestId('configuration-select')).toHaveValue('configuration-1')
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem('streamgrid.configurations')
      if (!raw) return null
      const stored = JSON.parse(raw) as {
        configurations?: Array<{ streams: Record<string, { name?: string }> }>
      }
      return stored.configurations?.[0]?.streams['stream-dQw4w9WgXcQ']?.name ?? null
    })).toBe('同期編輯')

    await page.getByTestId('configuration-select').selectOption('default')
    await expect(page.getByTestId('grid-slot-1').getByLabel('名稱')).toHaveValue('同期編輯')
  } finally {
    await server.close()
  }
})

test('工作區載入後切換語言仍可保存下一筆配置變更', async ({ page }) => {
  await mockYouTubeIframeApi(page)
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('workspace')).toBeVisible()
    const firstSlot = page.getByTestId('grid-slot-1')
    await firstSlot.getByLabel('YouTube 網址').fill('https://youtu.be/dQw4w9WgXcQ')
    await firstSlot.getByRole('button', { name: '加入這格' }).click()
    await expect.poll(() => page.evaluate(() => localStorage.getItem('streamgrid.configurations'))).not.toBeNull()

    await page.getByTestId('language-select').selectOption('en')
    await expect(page.getByTestId('language-select')).toHaveValue('en')
    await page.getByTestId('settings-toggle').click()
    await page.getByTestId('configuration-name').fill('After language')
    await page.getByTestId('rename-configuration').click()
    await expect.poll(() => page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('streamgrid.configurations') ?? '{}') as {
        configurations?: Array<{ name: string }>
      }
      return stored.configurations?.[0]?.name ?? null
    })).toBe('After language')
  } finally {
    await server.close()
  }
})

test('同意延遲期間會重新讀取另一分頁的最新配置', async ({ browser }) => {
  const context = await browser.newContext()
  const consentPage = await context.newPage()
  const writerPage = await context.newPage()
  await mockYouTubeIframeApi(consentPage)
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await consentPage.goto(url)
    await expect(consentPage.getByTestId('consent-gate')).toBeVisible()
    await writerPage.goto(url)
    await writerPage.evaluate(() => {
      const emptyConfiguration = (id: string, name: string) => ({
        version: 1 as const,
        id,
        name,
        layout: { rows: 2, columns: 2, mode: 'fixed' as const, variant: 'grid' as const },
        slots: [null, null, null, null],
        streams: {},
        primarySlot: null,
        overflow: [],
      })
      localStorage.setItem('streamgrid.configurations', JSON.stringify({
        version: 1,
        revision: 2,
        activeId: 'default',
        configurations: [
          emptyConfiguration('default', '預設配置'),
          emptyConfiguration('other-tab', '另一分頁'),
        ],
      }))
    })

    await acceptConsent(consentPage)
    await consentPage.getByTestId('backup-file-input').setInputFiles({
      name: 'delayed-consent.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        version: 1,
        activeId: 'default',
        configurations: [{
          version: 1,
          id: 'default',
          name: '匯入配置',
          layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
          slots: ['stream-imported', null, null, null],
          streams: { 'stream-imported': { id: 'stream-imported', videoId: 'aaaaaaaaaaa', name: '匯入串流' } },
          primarySlot: null,
          overflow: [],
        }],
        preferences: { language: 'zh-Hant', volume: 100, performanceWarningShown: false },
      })),
    })
    await expect(consentPage.getByTestId('configuration-select')).toHaveValue('default-imported')
    await expect.poll(() => consentPage.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('streamgrid.configurations') ?? '{}') as {
        revision?: number
        configurations?: Array<{ id: string }>
      }
      return { revision: stored.revision, ids: stored.configurations?.map(configuration => configuration.id) }
    })).toEqual({ revision: 3, ids: ['default', 'other-tab', 'default-imported'] })
  } finally {
    await context.close()
    await server.close()
  }
})

test('舊分頁切換語言後匯入不覆寫另一分頁的新配置', async ({ browser }) => {
  const context = await browser.newContext()
  const firstPage = await context.newPage()
  const secondPage = await context.newPage()
  await context.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await firstPage.goto(url)
    await expect(firstPage.getByTestId('workspace')).toBeVisible()
    await firstPage.getByTestId('settings-toggle').click()
    await firstPage.getByTestId('new-configuration').click()
    await expect(firstPage.getByTestId('configuration-select')).toHaveValue('configuration-1')
    await expect.poll(() => firstPage.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('streamgrid.configurations') ?? '{}') as { revision?: number }
      return stored.revision ?? null
    })).toBe(1)

    await secondPage.goto(url)
    await expect(secondPage.getByTestId('workspace')).toBeVisible()
    await secondPage.getByTestId('settings-toggle').click()
    await secondPage.getByTestId('new-configuration').click()
    await expect(secondPage.getByTestId('configuration-select')).toHaveValue('configuration-2')
    await expect.poll(() => secondPage.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('streamgrid.configurations') ?? '{}') as {
        revision?: number
        configurations?: Array<{ id: string }>
      }
      return { revision: stored.revision ?? null, ids: stored.configurations?.map(configuration => configuration.id) ?? [] }
    })).toEqual({ revision: 2, ids: ['default', 'configuration-1', 'configuration-2'] })

    await firstPage.getByTestId('language-select').selectOption('en')
    await expect(firstPage.getByTestId('language-select')).toHaveValue('en')
    await expect.poll(() => firstPage.evaluate(() => localStorage.getItem('streamgrid.language'))).toBe('en')

    await secondPage.getByTestId('language-select').selectOption('en')
    await secondPage.getByTestId('language-select').selectOption('zh-Hant')
    await expect.poll(() => secondPage.evaluate(() => localStorage.getItem('streamgrid.language'))).toBe('zh-Hant')

    await firstPage.getByTestId('backup-file-input').setInputFiles({
      name: 'stale-tab.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        version: 1,
        activeId: 'default',
        configurations: [{
          version: 1,
          id: 'default',
          name: '舊分頁匯入',
          layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
          slots: ['stream-imported', null, null, null],
          streams: { 'stream-imported': { id: 'stream-imported', videoId: 'aaaaaaaaaaa', name: '匯入串流' } },
          primarySlot: null,
          overflow: [],
        }],
        preferences: { language: 'zh-Hant', volume: 100, performanceWarningShown: false },
      })),
    })
    await expect(firstPage.locator('.storage-notice')).toContainText('Local configuration changed in another tab')
    await expect.poll(() => firstPage.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('streamgrid.configurations') ?? '{}') as {
        revision?: number
        configurations?: Array<{ id: string }>
      }
      return { revision: stored.revision ?? null, ids: stored.configurations?.map(configuration => configuration.id) ?? [] }
    })).toEqual({ revision: 2, ids: ['default', 'configuration-1', 'configuration-2'] })
    await expect.poll(() => firstPage.evaluate(() => localStorage.getItem('streamgrid.language'))).toBe('zh-Hant')
  } finally {
    await context.close()
    await server.close()
  }
})

test('配置刪除等待保存時不讓同期編輯復活已刪配置', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
    const locks = navigator.locks
    const originalRequest = locks.request.bind(locks)
    const state = window as Window
    locks.request = ((name: string, callback: () => unknown) => originalRequest(name, async () => {
      if (state.__holdNextConfigurationLock) {
        state.__holdNextConfigurationLock = false
        state.__configurationLockEntered = true
        await new Promise<void>(resolve => { state.__releaseConfigurationLock = resolve })
      }
      return callback()
    })) as typeof locks.request
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('workspace')).toBeVisible()

    await page.getByTestId('settings-toggle').click()
    await page.getByTestId('new-configuration').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('configuration-1')
    await page.getByTestId('configuration-name').fill('待刪配置')
    await page.getByTestId('rename-configuration').click()
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem('streamgrid.configurations')
      if (!raw) return null
      return JSON.parse(raw).configurations[1]?.name as string | undefined
    })).toBe('待刪配置')

    await page.evaluate(() => { window.__holdNextConfigurationLock = true })
    await page.getByTestId('delete-configuration').click()
    await expect.poll(() => page.evaluate(() => Boolean(window.__configurationLockEntered))).toBe(true)

    await page.getByTestId('configuration-name').fill('同期刪除')
    await page.getByTestId('rename-configuration').click()
    await page.evaluate(() => window.__releaseConfigurationLock?.())

    await expect(page.getByTestId('configuration-select').locator('option')).toHaveCount(1)
    await expect(page.getByTestId('configuration-select')).toHaveValue('default')
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem('streamgrid.configurations')
      if (!raw) return null
      const stored = JSON.parse(raw) as { activeId?: string; configurations?: Array<{ id: string }> }
      return { activeId: stored.activeId, ids: stored.configurations?.map(configuration => configuration.id) }
    })).toEqual({ activeId: 'default', ids: ['default'] })
  } finally {
    await server.close()
  }
})

test('配置刪除僅記憶體生效後恢復儲存仍維持有效 activeId', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('workspace')).toBeVisible()
    await page.getByTestId('settings-toggle').click()
    await page.getByTestId('new-configuration').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('configuration-1')
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem('streamgrid.configurations')
      if (!raw) return null
      return JSON.parse(raw).activeId as string
    })).toBe('configuration-1')

    await page.evaluate(() => {
      const originalSetItem = Storage.prototype.setItem
      const state = window as Window
      let failNextConfigurationWrite = true
      state.__restoreStorageSetItem = () => {
        Storage.prototype.setItem = originalSetItem
      }
      Storage.prototype.setItem = function setItem(key: string, value: string) {
        if (key === 'streamgrid.configurations' && failNextConfigurationWrite) {
          failNextConfigurationWrite = false
          throw new Error('configuration storage unavailable')
        }
        originalSetItem.call(this, key, value)
      }
    })
    await page.getByTestId('delete-configuration').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('default')
    await expect(page.getByTestId('configuration-select').locator('option')).toHaveCount(1)
    await expect(page.locator('.storage-notice')).toContainText('無法儲存')

    await page.evaluate(() => window.__restoreStorageSetItem?.())
    await page.getByTestId('configuration-name').fill('刪除後保存')
    await page.getByTestId('rename-configuration').click()
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem('streamgrid.configurations')
      if (!raw) return null
      const stored = JSON.parse(raw) as { activeId?: string; configurations?: Array<{ id: string; name: string }> }
      return {
        activeId: stored.activeId,
        configurations: stored.configurations?.map(configuration => ({ id: configuration.id, name: configuration.name })),
      }
    })).toEqual({
      activeId: 'default',
      configurations: [{ id: 'default', name: '刪除後保存' }],
    })
  } finally {
    await server.close()
  }
})

test('未持久化刪除後匯入相同 ID 會保留 tombstone 邊界', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('workspace')).toBeVisible()
    await page.getByTestId('settings-toggle').click()
    await page.getByTestId('new-configuration').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('configuration-1')

    await page.evaluate(() => {
      const originalSetItem = Storage.prototype.setItem
      const state = window as Window
      state.__restoreStorageSetItem = () => { Storage.prototype.setItem = originalSetItem }
      Storage.prototype.setItem = function setItem(key: string, value: string) {
        if (key === 'streamgrid.configurations') throw new Error('configuration storage unavailable')
        originalSetItem.call(this, key, value)
      }
    })
    await page.getByTestId('delete-configuration').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('default')
    await page.evaluate(() => window.__restoreStorageSetItem?.())

    await page.getByTestId('backup-file-input').setInputFiles({
      name: 'same-id-after-delete.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        version: 1,
        activeId: 'configuration-1',
        configurations: [{
          version: 1,
          id: 'configuration-1',
          name: '重新匯入',
          layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
          slots: ['stream-first', null, null, null],
          streams: { 'stream-first': { id: 'stream-first', videoId: 'aaaaaaaaaaa', name: '重新匯入串流' } },
          primarySlot: null,
          overflow: [],
        }],
        preferences: { language: 'zh-Hant', volume: 100, performanceWarningShown: false },
      })),
    })
    await expect(page.getByTestId('configuration-select')).toHaveValue('configuration-1-imported')
    await expect(page.getByTestId('configuration-select').locator('option')).toHaveCount(2)
    await expect.poll(() => page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('streamgrid.configurations') ?? '{}') as {
        activeId?: string
        configurations?: Array<{ id: string }>
      }
      return { activeId: stored.activeId, ids: stored.configurations?.map(configuration => configuration.id) }
    })).toEqual({ activeId: 'configuration-1-imported', ids: ['default', 'configuration-1-imported'] })
  } finally {
    await server.close()
  }
})

test('配置讀取失敗時不覆寫既有儲存', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.configurations', JSON.stringify({
      version: 1,
      revision: 7,
      activeId: 'default',
      configurations: [{
        version: 1,
        id: 'default',
        name: '既有配置',
        layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
        slots: [null, null, null, null],
        streams: {},
        primarySlot: null,
        overflow: [],
      }],
    }))
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('workspace')).toBeVisible()
    const before = await page.evaluate(() => localStorage.getItem('streamgrid.configurations'))
    await page.evaluate(() => {
      const originalGetItem = Storage.prototype.getItem
      Object.defineProperty(window, '__streamGridRestoreGetItem', {
        configurable: true,
        value: originalGetItem,
      })
      Storage.prototype.getItem = function getItem(key: string) {
        if (key === 'streamgrid.configurations') throw new Error('configuration read unavailable')
        return originalGetItem.call(this, key)
      }
    })

    await page.getByTestId('settings-toggle').click()
    await page.getByTestId('new-configuration').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('configuration-1')
    await expect(page.locator('.storage-notice')).toContainText('could not be saved')

    const after = await page.evaluate(() => {
      const restoreGetItem = (window as Window & { __streamGridRestoreGetItem?: Storage['getItem'] }).__streamGridRestoreGetItem
      if (restoreGetItem) Storage.prototype.getItem = restoreGetItem
      return localStorage.getItem('streamgrid.configurations')
    })
    expect(after).toBe(before)
  } finally {
    await server.close()
  }
})

test('配置儲存失敗時仍可在記憶體新增配置並顯示提示', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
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
    await expect(page.getByTestId('workspace')).toBeVisible()
    await page.getByTestId('settings-toggle').click()
    await page.getByTestId('new-configuration').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('configuration-1')
    await expect(page.locator('.storage-notice')).toContainText('could not be saved')
    await expect(page.getByTestId('configuration-select').locator('option')).toHaveCount(2)
  } finally {
    await server.close()
  }
})

test('JSON 備份可匯出、合併匯入並拒絕無效檔案', async ({ page }) => {
  await mockYouTubeIframeApi(page)
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await acceptConsent(page)
    await page.getByTestId('settings-toggle').click()
    await page.getByLabel('欄').selectOption('3')

    for (const [index, videoId] of [
      'dQw4w9WgXcQ',
      'aaaaaaaaaaa',
      'bbbbbbbbbbb',
      'ccccccccccc',
      'ddddddddddd',
      'eeeeeeeeeee',
    ].entries()) {
      const slot = page.getByTestId(`grid-slot-${index + 1}`)
      await slot.getByLabel('YouTube 網址').fill(`https://youtu.be/${videoId}`)
      await slot.getByLabel('名稱').fill(`串流 ${index + 1}`)
      await slot.getByRole('button', { name: '加入這格' }).click()
    }

    await page.getByLabel('主副版面').selectOption('one-plus-five')
    await page.getByTestId('grid-slot-2').getByRole('button', { name: '設為第 2 格主格' }).click()
    await page.getByLabel('主副版面').selectOption('one-plus-three')
    await page.getByLabel('全域音量').fill('42')
    await expect(page.getByRole('region', { name: '待恢復串流' })).toContainText('串流 5')
    await expect(page.getByRole('region', { name: '待恢復串流' })).toContainText('串流 6')

    const downloadPromise = page.waitForEvent('download')
    await page.getByTestId('export-backup').click()
    const download = await downloadPromise
    const downloadPath = await download.path()
    if (!downloadPath) throw new Error('Backup download path was not available')
    const backupText = await readFile(downloadPath, 'utf8')
    const backup = JSON.parse(backupText) as {
      version: number
      activeId: string
      configurations: Array<{
        id: string
        name: string
        layout: { variant?: string }
        overflow: Array<{ streamId: string; originalSlot: number }>
        slots: Array<string | null>
        primarySlot: number | null
        streams: Record<string, { videoId: string }>
      }>
      preferences: { volume: number }
      consent?: unknown
    }
    expect(backup.version).toBe(1)
    expect(backup.activeId).toBe('default')
    expect(backup.configurations).toHaveLength(1)
    expect(backup.configurations[0]?.layout.variant).toBe('one-plus-three')
    expect(backup.configurations[0]?.overflow.map(entry => entry.originalSlot)).toEqual([4, 5])
    expect(backup.preferences.volume).toBe(42)
    expect(backup.consent).toBeUndefined()

    await page.getByTestId('backup-file-input').setInputFiles(downloadPath)
    await expect(page.getByTestId('configuration-select')).toHaveValue('default-imported')
    await expect(page.getByTestId('configuration-select').locator('option')).toHaveCount(2)
    await expect(page.getByTestId('configuration-name')).toHaveValue('預設配置')
    await expect(page.getByTestId('grid-slot-1').getByLabel('名稱')).toHaveValue('串流 1')
    await expect(page.getByRole('region', { name: '待恢復串流' })).toContainText('串流 5')

    const afterImport = await page.evaluate(() => ({
      configurations: localStorage.getItem('streamgrid.configurations'),
      preferences: localStorage.getItem('streamgrid.preferences'),
      language: localStorage.getItem('streamgrid.language'),
      consent: localStorage.getItem('streamgrid.consent'),
    }))
    const stored = JSON.parse(afterImport.configurations ?? '{}') as {
      activeId?: string
      configurations?: Array<{
        id: string
        name: string
        layout: { variant?: string }
        overflow: Array<{ originalSlot: number }>
      }>
    }
    expect(stored.activeId).toBe('default-imported')
    expect(stored.configurations?.map(configuration => configuration.name)).toEqual(['預設配置', '預設配置'])
    expect(stored.configurations?.[1]?.layout.variant).toBe('one-plus-three')
    expect(stored.configurations?.[1]?.overflow.map(entry => entry.originalSlot)).toEqual([4, 5])
    expect(JSON.parse(afterImport.preferences ?? '{}').volume).toBe(42)
    expect(afterImport.consent).toBe('granted')

    await page.getByTestId('backup-file-input').setInputFiles({
      name: 'unsupported.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ ...backup, version: 2 })),
    })
    await expect(page.getByTestId('link-import-notice')).toContainText('版本不支援')
    expect(await page.evaluate(() => ({
      configurations: localStorage.getItem('streamgrid.configurations'),
      preferences: localStorage.getItem('streamgrid.preferences'),
      language: localStorage.getItem('streamgrid.language'),
      consent: localStorage.getItem('streamgrid.consent'),
    }))).toEqual(afterImport)

    const invalid = structuredClone(backup)
    const firstStream = Object.values(invalid.configurations[0]?.streams ?? {})[0]
    if (!firstStream) throw new Error('Backup did not contain a stream')
    firstStream.videoId = 'bad-video'
    await page.getByTestId('backup-file-input').setInputFiles({
      name: 'invalid.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(invalid)),
    })
    await expect(page.getByTestId('link-import-notice')).toContainText('非法配置或影片資料')
    expect(await page.evaluate(() => ({
      configurations: localStorage.getItem('streamgrid.configurations'),
      preferences: localStorage.getItem('streamgrid.preferences'),
      language: localStorage.getItem('streamgrid.language'),
      consent: localStorage.getItem('streamgrid.consent'),
    }))).toEqual(afterImport)

    const empty = structuredClone(backup)
    const emptyConfiguration = empty.configurations[0]
    if (!emptyConfiguration) throw new Error('Backup did not contain a configuration')
    emptyConfiguration.slots = emptyConfiguration.slots.map(() => null)
    emptyConfiguration.streams = {}
    emptyConfiguration.primarySlot = null
    emptyConfiguration.overflow = []
    await page.getByTestId('backup-file-input').setInputFiles({
      name: 'empty.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(empty)),
    })
    await expect(page.getByTestId('configuration-select')).toHaveValue('default-imported-2')
    await expect(page.getByTestId('configuration-select').locator('option')).toHaveCount(3)
    const afterEmptyImport = await page.evaluate(() => ({
      configurations: localStorage.getItem('streamgrid.configurations'),
      preferences: localStorage.getItem('streamgrid.preferences'),
      language: localStorage.getItem('streamgrid.language'),
      consent: localStorage.getItem('streamgrid.consent'),
    }))
    const storedAfterEmptyImport = JSON.parse(afterEmptyImport.configurations ?? '{}') as {
      configurations?: Array<{ id: string; streams: Record<string, unknown> }>
    }
    expect(storedAfterEmptyImport.configurations).toHaveLength(3)
    expect(storedAfterEmptyImport.configurations?.[2]?.streams).toEqual({})
    expect(afterEmptyImport.preferences).toBe(afterImport.preferences)
    expect(afterEmptyImport.language).toBe(afterImport.language)
    expect(afterEmptyImport.consent).toBe(afterImport.consent)
  } finally {
    await server.close()
  }
})

test('JSON 匯入等待保存時不覆寫同期配置編輯', async ({ page }) => {
  await mockYouTubeIframeApi(page)
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
    const locks = navigator.locks
    const originalRequest = locks.request.bind(locks)
    const state = window as Window
    locks.request = ((name: string, callback: () => unknown) => originalRequest(name, async () => {
      if (state.__holdNextConfigurationLock) {
        state.__holdNextConfigurationLock = false
        state.__configurationLockEntered = true
        await new Promise<void>(resolve => { state.__releaseConfigurationLock = resolve })
      }
      try {
        return await callback()
      } finally {
        state.__configurationLockCallbackCompleted = true
      }
    })) as typeof locks.request
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('workspace')).toBeVisible()

    const firstSlot = page.getByTestId('grid-slot-1')
    await firstSlot.getByLabel('YouTube 網址').fill('https://youtu.be/dQw4w9WgXcQ')
    await firstSlot.getByLabel('名稱').fill('原始')
    await firstSlot.getByRole('button', { name: '加入這格' }).click()
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem('streamgrid.configurations')
      if (!raw) return null
      return JSON.parse(raw).configurations[0].streams['stream-dQw4w9WgXcQ'].name as string
    })).toBe('原始')

    await page.getByTestId('settings-toggle').click()
    await page.getByLabel('全域音量').fill('42')
    const downloadPromise = page.waitForEvent('download')
    await page.getByTestId('export-backup').click()
    const download = await downloadPromise
    const downloadPath = await download.path()
    if (!downloadPath) throw new Error('Backup download path was not available')

    await page.evaluate(() => { window.__holdNextConfigurationLock = true })
    await page.getByTestId('backup-file-input').setInputFiles(downloadPath)
    await expect.poll(() => page.evaluate(() => Boolean(window.__configurationLockEntered))).toBe(true)
    await expect(page.getByTestId('language-select')).toBeDisabled()

    await firstSlot.getByLabel('名稱').fill('同期編輯')
    await firstSlot.getByRole('button', { name: '更新這格' }).click()
    await page.getByLabel('全域音量').fill('55')
    await page.evaluate(() => window.__releaseConfigurationLock?.())

    await expect(page.getByTestId('configuration-select')).toHaveValue('default-imported')
    await expect(page.getByTestId('language-select')).toBeEnabled()
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem('streamgrid.configurations')
      if (!raw) return null
      const stored = JSON.parse(raw) as {
        activeId?: string
        configurations?: Array<{ streams: Record<string, { name?: string }> }>
      }
      return {
        count: stored.configurations?.length ?? null,
        name: stored.configurations?.[0]?.streams['stream-dQw4w9WgXcQ']?.name ?? null,
        activeId: stored.activeId ?? null,
      }
    })).toEqual({ count: 2, name: '同期編輯', activeId: 'default-imported' })
    await expect.poll(() => page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('streamgrid.preferences') ?? '{}') as { volume?: number }
      return stored.volume ?? null
    })).toBe(55)
    const stored = await page.evaluate(() => JSON.parse(
      localStorage.getItem('streamgrid.configurations') ?? '{}',
    ) as { configurations?: Array<{ streams: Record<string, { name?: string }> }> })
    expect(stored.configurations?.[0]?.streams['stream-dQw4w9WgXcQ']?.name).toBe('同期編輯')
    await page.reload()
    await page.getByTestId('settings-toggle').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('default-imported')
  } finally {
    await server.close()
  }
})

test('JSON 匯入等待退出全螢幕時保留同期配置編輯', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
    let fullscreenElement: Element | null = null
    const state = window as Window
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => fullscreenElement,
    })
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
      configurable: true,
      writable: true,
      value(this: HTMLElement) {
        fullscreenElement = this
        document.dispatchEvent(new Event('fullscreenchange'))
        return Promise.resolve()
      },
    })
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      writable: true,
      value() {
        state.__fullscreenExitStarted = true
        return new Promise<void>(resolve => {
          state.__releaseFullscreenExit = () => {
            fullscreenElement = null
            document.dispatchEvent(new Event('fullscreenchange'))
            resolve()
          }
        })
      },
    })
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('workspace')).toBeVisible()

    const firstSlot = page.getByTestId('grid-slot-1')
    await firstSlot.getByLabel('YouTube 網址').fill('https://youtu.be/dQw4w9WgXcQ')
    await firstSlot.getByLabel('名稱').fill('原始')
    await firstSlot.getByRole('button', { name: '加入這格' }).click()
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem('streamgrid.configurations')
      if (!raw) return null
      return JSON.parse(raw).configurations[0].streams['stream-dQw4w9WgXcQ'].name as string
    })).toBe('原始')

    await page.getByTestId('settings-toggle').click()
    await page.getByTestId('fullscreen-grid').click()
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className ?? null)).toBe('grid-viewport')
    await page.getByTestId('backup-file-input').setInputFiles({
      name: 'fullscreen.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        version: 1,
        activeId: 'default',
        configurations: [{
          version: 1,
          id: 'default',
          name: '備份配置',
          layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
          slots: ['stream-first', null, null, null],
          streams: { 'stream-first': { id: 'stream-first', videoId: 'aaaaaaaaaaa', name: '備份串流' } },
          primarySlot: null,
          overflow: [],
        }],
        preferences: { language: 'zh-Hant', volume: 100, performanceWarningShown: false },
      })),
    })
    await expect.poll(() => page.evaluate(() => Boolean(window.__fullscreenExitStarted))).toBe(true)

    await firstSlot.getByLabel('名稱').fill('同期編輯')
    await firstSlot.getByRole('button', { name: '更新這格' }).click()
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem('streamgrid.configurations')
      if (!raw) return null
      return JSON.parse(raw).configurations[0].streams['stream-dQw4w9WgXcQ'].name as string
    })).toBe('同期編輯')
    await page.evaluate(() => window.__releaseFullscreenExit?.())

    await expect(page.getByTestId('configuration-select')).toHaveValue('default-imported')
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem('streamgrid.configurations')
      if (!raw) return null
      const stored = JSON.parse(raw) as {
        configurations?: Array<{ streams: Record<string, { name?: string }> }>
      }
      return {
        count: stored.configurations?.length ?? null,
        name: stored.configurations?.[0]?.streams['stream-dQw4w9WgXcQ']?.name ?? null,
      }
    })).toEqual({ count: 2, name: '同期編輯' })
  } finally {
    await server.close()
  }
})

test('JSON 匯入儲存失敗時明確顯示僅記憶體匯入', async ({ page }) => {
  await mockYouTubeIframeApi(page)
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('workspace')).toBeVisible()

    const firstSlot = page.getByTestId('grid-slot-1')
    await firstSlot.getByLabel('YouTube 網址').fill('https://youtu.be/dQw4w9WgXcQ')
    await firstSlot.getByLabel('名稱').fill('原始')
    await firstSlot.getByRole('button', { name: '加入這格' }).click()
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem('streamgrid.configurations')
      if (!raw) return null
      return JSON.parse(raw).configurations[0].streams['stream-dQw4w9WgXcQ'].name as string
    })).toBe('原始')
    const beforeFailure = await page.evaluate(() => localStorage.getItem('streamgrid.configurations'))

    await page.evaluate(() => {
      const originalSetItem = Storage.prototype.setItem
      const state = window as Window
      state.__restoreStorageSetItem = () => { Storage.prototype.setItem = originalSetItem }
      Storage.prototype.setItem = function setItem(key: string, value: string) {
        if (key === 'streamgrid.configurations') throw new Error('storage unavailable')
        originalSetItem.call(this, key, value)
      }
    })
    await page.getByTestId('settings-toggle').click()
    await page.getByTestId('backup-file-input').setInputFiles({
      name: 'valid.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        version: 1,
        activeId: 'default',
        configurations: [{
          version: 1,
          id: 'default',
          name: '預設配置',
          layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
          slots: ['stream-first', null, null, null],
          streams: { 'stream-first': { id: 'stream-first', videoId: 'dQw4w9WgXcQ', name: '第一路' } },
          primarySlot: null,
          overflow: [],
        }],
        preferences: { language: 'zh-Hant', volume: 100, performanceWarningShown: false },
      })),
    })
    await expect(page.getByTestId('link-import-notice')).toContainText('無法儲存')
    await expect(page.locator('.storage-notice')).toContainText('無法儲存')
    await expect(page.getByTestId('configuration-select').locator('option')).toHaveCount(2)
    expect(await page.evaluate(() => localStorage.getItem('streamgrid.configurations'))).toBe(beforeFailure)

    await page.evaluate(() => window.__restoreStorageSetItem?.())
    await page.getByTestId('configuration-name').fill('復原後保存')
    await page.getByTestId('rename-configuration').click()
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem('streamgrid.configurations')
      if (!raw) return null
      const stored = JSON.parse(raw) as { configurations?: Array<{ name: string }> }
      return stored.configurations?.map(configuration => configuration.name) ?? null
    })).toEqual(['預設配置', '復原後保存'])
  } finally {
    await server.close()
  }
})

test('JSON 匯入僅記憶體生效後，後續保存會補回偏好', async ({ browser }) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  await mockYouTubeIframeApi(page)
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: 'localhost', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('workspace')).toBeVisible()

    await page.evaluate(() => {
      const originalSetItem = Storage.prototype.setItem
      const state = window as Window
      state.__restoreStorageSetItem = () => { Storage.prototype.setItem = originalSetItem }
      Storage.prototype.setItem = function setItem(key: string, value: string) {
        if (key === 'streamgrid.configurations') throw new Error('storage unavailable')
        originalSetItem.call(this, key, value)
      }
    })
    await page.getByTestId('settings-toggle').click()
    await page.getByTestId('backup-file-input').setInputFiles({
      name: 'preferences-recovery.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        version: 1,
        activeId: 'default',
        configurations: [{
          version: 1,
          id: 'default',
          name: '匯入配置',
          layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
          slots: ['stream-first', null, null, null],
          streams: { 'stream-first': { id: 'stream-first', videoId: 'aaaaaaaaaaa', name: '匯入串流' } },
          primarySlot: null,
          overflow: [],
        }],
        preferences: { language: 'en', volume: 42, performanceWarningShown: true },
      })),
    })
    await expect(page.getByTestId('configuration-select')).toHaveValue('default-imported')
    await expect(page.getByTestId('language-select')).toHaveValue('en')

    await page.evaluate(() => window.__restoreStorageSetItem?.())
    await page.getByTestId('configuration-name').fill('Recovered')
    await page.getByTestId('rename-configuration').click()
    await expect.poll(() => page.evaluate(() => ({
      language: localStorage.getItem('streamgrid.language'),
      preferences: JSON.parse(localStorage.getItem('streamgrid.preferences') ?? '{}') as { volume?: number; performanceWarningShown?: boolean },
    }))).toEqual({
      language: 'en',
      preferences: { version: 1, volume: 42, performanceWarningShown: true },
    })
  } finally {
    await context.close()
    await server.close()
  }
})

test('JSON 匯入記憶體生效後不覆寫後來的語言偏好', async ({ page }) => {
  await mockYouTubeIframeApi(page)
  await page.addInitScript(() => {
    // A child iframe must not reset the language after the simulated external edit.
    if (window !== window.top) return
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'en')
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('workspace')).toBeVisible()
    await page.evaluate(() => {
      const originalSetItem = Storage.prototype.setItem
      const state = window as Window
      state.__restoreStorageSetItem = () => { Storage.prototype.setItem = originalSetItem }
      Storage.prototype.setItem = function setItem(key: string, value: string) {
        if (key === 'streamgrid.configurations') throw new Error('storage unavailable')
        originalSetItem.call(this, key, value)
      }
    })
    await page.getByTestId('settings-toggle').click()
    await page.getByTestId('backup-file-input').setInputFiles({
      name: 'language-recovery.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        version: 1,
        activeId: 'default',
        configurations: [{
          version: 1,
          id: 'default',
          name: '匯入配置',
          layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
          slots: ['stream-imported', null, null, null],
          streams: { 'stream-imported': { id: 'stream-imported', videoId: 'aaaaaaaaaaa', name: '匯入串流' } },
          primarySlot: null,
          overflow: [],
        }],
        preferences: { language: 'en', volume: 42, performanceWarningShown: false },
      })),
    })
    await expect(page.getByTestId('configuration-select')).toHaveValue('default-imported')
    await page.evaluate(() => {
      window.__restoreStorageSetItem?.()
      localStorage.setItem('streamgrid.language', 'zh-Hant')
    })
    await page.getByRole('slider', { name: 'Global volume' }).fill('55')
    await expect.poll(() => page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('streamgrid.preferences') ?? '{}') as { volume?: number }
      return stored.volume ?? null
    })).toBe(55)
    await expect.poll(() => page.evaluate(() => localStorage.getItem('streamgrid.language'))).toBe('zh-Hant')
    await page.getByTestId('configuration-name').fill('Language race')
    await page.getByTestId('rename-configuration').click()
    await expect.poll(() => page.evaluate(() => localStorage.getItem('streamgrid.language'))).toBe('zh-Hant')
  } finally {
    await server.close()
  }
})

test('JSON 匯入儲存失敗後仍保留等待中的同期配置編輯', async ({ page }) => {
  await mockYouTubeIframeApi(page)
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
    const locks = navigator.locks
    const originalRequest = locks.request.bind(locks)
    const state = window as Window
    locks.request = ((name: string, callback: () => unknown) => originalRequest(name, async () => {
      if (state.__holdNextConfigurationLock) {
        state.__holdNextConfigurationLock = false
        state.__configurationLockEntered = true
        await new Promise<void>(resolve => { state.__releaseConfigurationLock = resolve })
      }
      return callback()
    })) as typeof locks.request
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('workspace')).toBeVisible()

    const firstSlot = page.getByTestId('grid-slot-1')
    await firstSlot.getByLabel('YouTube 網址').fill('https://youtu.be/dQw4w9WgXcQ')
    await firstSlot.getByLabel('名稱').fill('原始')
    await firstSlot.getByRole('button', { name: '加入這格' }).click()
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem('streamgrid.configurations')
      if (!raw) return null
      return JSON.parse(raw).configurations[0].streams['stream-dQw4w9WgXcQ'].name as string
    })).toBe('原始')

    await page.evaluate(() => {
      const originalSetItem = Storage.prototype.setItem
      let failNextConfigurationWrite = true
      Storage.prototype.setItem = function setItem(key: string, value: string) {
        if (key === 'streamgrid.configurations' && failNextConfigurationWrite) {
          failNextConfigurationWrite = false
          throw new Error('configuration storage unavailable')
        }
        originalSetItem.call(this, key, value)
      }
    })
    await page.evaluate(() => { window.__holdNextConfigurationLock = true })
    await page.getByTestId('settings-toggle').click()
    await page.getByTestId('backup-file-input').setInputFiles({
      name: 'memory-only-race.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        version: 1,
        activeId: 'default',
        configurations: [{
          version: 1,
          id: 'default',
          name: '匯入配置',
          layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
          slots: ['stream-imported', null, null, null],
          streams: { 'stream-imported': { id: 'stream-imported', videoId: 'aaaaaaaaaaa', name: '匯入串流' } },
          primarySlot: null,
          overflow: [],
        }],
        preferences: { language: 'zh-Hant', volume: 100, performanceWarningShown: false },
      })),
    })
    await expect.poll(() => page.evaluate(() => Boolean(window.__configurationLockEntered))).toBe(true)

    await firstSlot.getByLabel('名稱').fill('同期失敗後編輯')
    await firstSlot.getByRole('button', { name: '更新這格' }).click()
    await page.evaluate(() => window.__releaseConfigurationLock?.())

    await expect(page.getByTestId('configuration-select')).toHaveValue('default-imported')
    await expect(page.getByTestId('link-import-notice')).toContainText('無法儲存')
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem('streamgrid.configurations')
      if (!raw) return null
      const stored = JSON.parse(raw) as {
        activeId?: string
        configurations?: Array<{ id: string; name: string; streams: Record<string, { name?: string }> }>
      }
      return {
        activeId: stored.activeId ?? null,
        ids: stored.configurations?.map(configuration => configuration.id) ?? [],
        firstName: stored.configurations?.[0]?.streams['stream-dQw4w9WgXcQ']?.name ?? null,
      }
    })).toEqual({
      activeId: 'default-imported',
      ids: ['default', 'default-imported'],
      firstName: '同期失敗後編輯',
    })
  } finally {
    await server.close()
  }
})

test('JSON 匯入等待 Web Lock 時不覆寫後來的偏好', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
    const locks = navigator.locks
    const originalRequest = locks.request.bind(locks)
    const state = window as Window
    locks.request = ((name: string, callback: () => unknown) => originalRequest(name, async () => {
      if (state.__holdNextConfigurationLock) {
        state.__holdNextConfigurationLock = false
        state.__configurationLockEntered = true
        await new Promise<void>(resolve => { state.__releaseConfigurationLock = resolve })
      }
      return callback()
    })) as typeof locks.request
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('workspace')).toBeVisible()
    await page.getByTestId('settings-toggle').click()
    await page.getByLabel('全域音量').fill('25')
    await expect.poll(() => page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('streamgrid.preferences') ?? '{}') as { volume?: number }
      return stored.volume ?? null
    })).toBe(25)

    await page.evaluate(() => { window.__holdNextConfigurationLock = true })
    await page.getByTestId('backup-file-input').setInputFiles({
      name: 'preferences-race.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        version: 1,
        activeId: 'default',
        configurations: [{
          version: 1,
          id: 'default',
          name: '匯入配置',
          layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
          slots: ['stream-imported', null, null, null],
          streams: { 'stream-imported': { id: 'stream-imported', videoId: 'aaaaaaaaaaa', name: '匯入串流' } },
          primarySlot: null,
          overflow: [],
        }],
        preferences: { language: 'zh-Hant', volume: 42, performanceWarningShown: false },
      })),
    })
    await expect.poll(() => page.evaluate(() => Boolean(window.__configurationLockEntered))).toBe(true)
    await page.evaluate(() => {
      const preferences = JSON.parse(localStorage.getItem('streamgrid.preferences') ?? '{}') as Record<string, unknown>
      localStorage.setItem('streamgrid.preferences', JSON.stringify({ ...preferences, volume: 77 }))
    })
    await page.evaluate(() => window.__releaseConfigurationLock?.())

    await expect(page.getByTestId('configuration-select')).toHaveValue('default-imported')
    await expect.poll(() => page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('streamgrid.preferences') ?? '{}') as { volume?: number }
      return stored.volume ?? null
    })).toBe(77)
  } finally {
    await server.close()
  }
})

test('一般配置 partial rollback 時顯示儲存狀態不確定', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('workspace')).toBeVisible()
    await page.getByTestId('settings-toggle').click()
    await page.getByTestId('new-configuration').click()
    await expect(page.getByTestId('configuration-select')).toHaveValue('configuration-1')
    const previous = await page.evaluate(() => localStorage.getItem('streamgrid.configurations'))
    if (!previous) throw new Error('Expected a stored configuration before partial rollback test')

    await page.evaluate(previousValue => {
      const originalSetItem = Storage.prototype.setItem
      let firstWrite = true
      Storage.prototype.setItem = function setItem(key: string, value: string) {
        if (key === 'streamgrid.configurations' && firstWrite) {
          firstWrite = false
          originalSetItem.call(this, key, value)
          throw new Error('write failed after mutation')
        }
        if (key === 'streamgrid.configurations' && value === previousValue) {
          throw new Error('rollback failed')
        }
        originalSetItem.call(this, key, value)
      }
    }, previous)

    await page.getByTestId('configuration-name').fill('不確定配置')
    await page.getByTestId('rename-configuration').click()
    await expect(page.locator('.storage-notice')).toContainText('儲存狀態不確定')
  } finally {
    await server.close()
  }
})

test('JSON 匯入等待 Web Lock 逾時後不在背景晚寫入', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('streamgrid.consent', 'granted')
    localStorage.setItem('streamgrid.language', 'zh-Hant')
    const locks = navigator.locks
    const originalRequest = locks.request.bind(locks)
    const state = window as Window
    locks.request = ((name: string, callback: () => unknown) => originalRequest(name, async () => {
      if (state.__holdNextConfigurationLock) {
        state.__holdNextConfigurationLock = false
        state.__configurationLockEntered = true
        await new Promise<void>(resolve => { state.__releaseConfigurationLock = resolve })
      }
      try {
        return await callback()
      } finally {
        state.__configurationLockCallbackCompleted = true
      }
    })) as typeof locks.request
  })
  const server = await preview({
    configFile: false,
    base: '/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!).href
    await page.goto(url)
    await expect(page.getByTestId('workspace')).toBeVisible()

    await page.evaluate(() => { window.__holdNextConfigurationLock = true })
    await page.getByTestId('settings-toggle').click()
    await page.getByTestId('backup-file-input').setInputFiles({
      name: 'lock-timeout.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        version: 1,
        activeId: 'default',
        configurations: [{
          version: 1,
          id: 'default',
          name: '預設配置',
          layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
          slots: ['stream-first', null, null, null],
          streams: { 'stream-first': { id: 'stream-first', videoId: 'dQw4w9WgXcQ', name: '第一路' } },
          primarySlot: null,
          overflow: [],
        }],
        preferences: { language: 'zh-Hant', volume: 100, performanceWarningShown: false },
      })),
    })
    await expect.poll(() => page.evaluate(() => Boolean(window.__configurationLockEntered))).toBe(true)
    await expect(page.getByTestId('link-import-notice')).toContainText('無法儲存', { timeout: 8000 })
    await expect(page.getByTestId('configuration-select').locator('option')).toHaveCount(2)

    await page.evaluate(() => window.__releaseConfigurationLock?.())
    await expect.poll(() => page.evaluate(() => Boolean(window.__configurationLockCallbackCompleted))).toBe(true)
    await expect.poll(() => page.evaluate(() => localStorage.getItem('streamgrid.configurations'))).toBeNull()
  } finally {
    await server.close()
  }
})

async function swapFirstTwo(page: Page) {
  const dragHandle = page.getByTestId('grid-slot-1').getByRole('button', { name: '拖曳第 1 格' })
  const dropTarget = page.getByTestId('grid-slot-2').getByRole('button', { name: '拖曳第 2 格' })
  const sourceBox = await dragHandle.boundingBox()
  const targetBox = await dropTarget.boundingBox()
  expect(sourceBox).not.toBeNull()
  expect(targetBox).not.toBeNull()
  if (!sourceBox || !targetBox) throw new Error('Could not measure drag source or target')
  await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + Math.min(targetBox.height / 2, 100), { steps: 12 })
  await page.mouse.up()
}

for (const count of [4, 6, 9]) {
  test(`桌面整合 ${count} 格：逐格播放、換位、備份與分享`, async ({ page, browser }) => {
    test.setTimeout(60000)
    await page.setViewportSize({ width: 1800, height: 1400 })
    await mockYouTubeIframeApi(page)
    const base = '/StreamBuffet/'
    const server = await preview({ configFile: false, base, preview: { host: '127.0.0.1', port: 0 } })
    try {
      const url = new URL(base, server.resolvedUrls!.local[0]!).href
      const external: string[] = []
      page.on('request', request => {
        if (new URL(request.url()).origin !== new URL(url).origin) external.push(request.url())
      })
      console.log(browser.version())
      await page.goto(url)
      await expect(page.getByTestId('consent-gate')).toBeVisible()
      expect(external).toEqual([])
      await acceptConsent(page)
      await page.getByTestId('settings-toggle').click()
      if (count === 9) await page.getByLabel('版面模式').selectOption('auto')
      else await page.getByLabel('欄').selectOption(String(count / 2))
      const slot = (i: number) => page.getByTestId(`grid-slot-${i}`)
      for (let i = 1; i <= count; i++) {
        await slot(i).getByLabel('YouTube 網址').fill(`https://youtu.be/${String(i).padStart(11, '0')}`)
        await slot(i).getByLabel('名稱').fill(`頻道 ${i}`)
        await slot(i).getByRole('button', { name: '加入這格' }).click()
        if (i === 7) await page.getByRole('button', { name: '關閉提醒' }).click()
      }
      const frames = page.getByTestId('fake-youtube-frame')
      const idle = async () => {
        await expect(frames).toHaveCount(count)
        expect(await page.evaluate(() => window.__streamGridFakePlayers?.every(p =>
          p.muted && p.playCalls === 0 && p.options.playerVars.autoplay === 0))).toBe(true)
      }
      await idle()
      if (count === 9) {
        const overflow = await frames.evaluateAll(nodes => nodes.map(node => {
          const frame = node.getBoundingClientRect()
          const slot = node.closest('.stream-slot')!.getBoundingClientRect()
          return Math.max(0, frame.right - slot.right, frame.bottom - slot.bottom)
        }))
        expect(Math.max(...overflow)).toBe(0)
      }
      await page.evaluate(() => window.__streamGridFakePlayers![0]!.options.events.onAutoplayBlocked())
      await expect(slot(1)).toContainText('瀏覽器阻止')
      await expect(page.getByText(/瀏覽器阻止/)).toHaveCount(1)
      for (let i = 0; i < count; i++) {
        await page.evaluate(index => window.__streamGridFakePlayers![index]!.playVideo(), i)
      }
      await expect(slot(1)).not.toContainText('瀏覽器阻止')
      const audible = () => page.evaluate(() => window.__streamGridFakePlayers?.flatMap((p, i) => p.muted ? [] : [i]))
      await slot(1).getByRole('button', { name: '啟用第 1 格聲音' }).click()
      await expect.poll(audible).toEqual([0])
      await slot(2).getByRole('button', { name: '第 2 格全螢幕' }).click()
      await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true)
      await expect.poll(audible).toEqual([1])
      expect(await page.evaluate(() => window.__streamGridFakePlayers?.map(p => p.pauseCalls)))
        .toEqual(Array.from({ length: count }, (_, i) => i === 1 ? 0 : 1))
      await page.evaluate(() => document.exitFullscreen())
      await expect(page.getByTestId('fullscreen-notice')).toBeVisible()
      await expect.poll(audible).toEqual([0])
      await swapFirstTwo(page)
      await expect(slot(2).getByLabel('名稱')).toHaveValue('頻道 1')
      await expect.poll(audible).toEqual([0])
      expect(await page.evaluate(() => window.__streamGridFakePlayers?.map(p => !p.destroyed && p.playCalls === 1)))
        .toEqual(Array(count).fill(true))

      await expect.poll(() => page.evaluate(() => {
        const data = JSON.parse(localStorage.getItem('streamgrid.configurations') ?? 'null')
        return data?.configurations[0].slots[1]
      })).toBe('stream-00000000001')
      await expect(frames).toHaveCount(count)
      await expect(frames.first()).toHaveAttribute('data-parent-hash', '')
      await page.reload()
      await idle()
      await expect(frames.last()).toHaveAttribute('data-parent-hash', '')
      await expect(slot(2).getByLabel('名稱')).toHaveValue('頻道 1')
      const download = page.waitForEvent('download', { timeout: 10000 })
      await page.getByTestId('settings-toggle').click()
      await page.getByTestId('export-backup').click()
      await page.getByTestId('backup-file-input').setInputFiles(await (await download).path())
      await expect(page.getByTestId('configuration-select')).toHaveValue('default-imported')
      await expect(frames).toHaveCount(count)
      await expect(slot(2).getByLabel('名稱')).toHaveValue('頻道 1')
      await page.getByTestId('share-configuration').click()
      await expect(page.getByTestId('share-link')).toBeVisible()
      const link = await page.getByTestId('share-link').inputValue()
      expect(link.startsWith(url + '#share/v1/')).toBe(true)
      const saved = () => page.evaluate(() => localStorage.getItem('streamgrid.configurations'))
      const before = await saved()
      expect(before).toBeTruthy()
      await page.goto('about:blank')
      await page.goto(link)
      await page.getByTestId('settings-toggle').click()
      await expect(page.getByTestId('configuration-select')).toHaveValue('__share__')
      await expect(frames).toHaveCount(count)
      await expect(frames.first()).toHaveAttribute('data-parent-hash', '')
      await page.reload()
      await idle()
      await expect(frames.last()).toHaveAttribute('data-parent-hash', '')
      for (let i = 1; i <= count; i++) {
        await expect(slot(i).getByLabel('名稱')).toHaveValue(`頻道 ${i <= 2 ? 3 - i : i}`)
      }
      await page.goto('about:blank')
      await page.goto(url + '#share/v2/broken')
      await expect(page.getByTestId('link-import-notice')).toContainText('分享連結無效')
      expect(await saved()).toBe(before)
      expect(external).toEqual([])
    } finally {
      await server.close()
    }
  })
}

test('分享隱私：檢查 iframe 與瀏覽器送出的嵌入請求', async ({ page, browser }) => {
  const live = process.env.STREAMGRID_REAL_YOUTUBE === '1'
  const base = '/StreamBuffet/'
  const server = await preview({ configFile: false, base, preview: { host: '127.0.0.1', port: 0 } })
  try {
    const url = new URL(base, server.resolvedUrls!.local[0]!)
    const requests: string[] = []
    const ids = Object.values(shareSnapshotSource.streams).map(stream => stream.videoId)
    const embeds = new Set<string>()
    const responses = new Set<string>()
    const inspect = (value: string) => {
      const target = new URL(value)
      const id = ids.find(item => target.pathname === '/embed/' + item)
      if (!id) return
      expect(target.searchParams.get('forigin')).toBe(url.href)
      expect(ids.some(other => other !== id && decodeURIComponent(value).includes(other))).toBe(false)
      embeds.add(id)
    }
    page.on('request', request => {
      if (new URL(request.url()).origin === url.origin) return
      requests.push([request.url(), JSON.stringify(request.headers()), request.postData() ?? ''].join(' '))
      inspect(request.url())
    })
    page.on('response', response => {
      const id = ids.find(item => new URL(response.url()).pathname === '/embed/' + item)
      if (id && response.ok()) responses.add(id)
    })
    if (!live) {
      await page.route('**/*', route => {
        const target = new URL(route.request().url())
        if (target.origin === url.origin) return route.continue()
        if (target.pathname === '/iframe_api') {
          return route.fulfill({ contentType: 'application/javascript', body: `
            window.YT = { Player: class {
              constructor(element, options) {
                const frame = document.createElement('iframe')
                frame.src = 'https://www.youtube.com/embed/' + options.videoId +
                  '?forigin=' + encodeURIComponent(location.href)
                element.replaceWith(frame)
              }
              destroy() {}
            }}
          ` })
        }
        return route.fulfill({ contentType: 'text/html', body: '<html></html>' })
      })
    }
    await page.goto(new URL(shareHash, url).href)
    await expect(page.getByTestId('consent-gate')).toBeVisible()
    expect(requests).toHaveLength(0)
    await acceptConsent(page)
    await expect.poll(() => responses.size, { timeout: 15000 }).toBe(ids.length)
    expect(embeds.size).toBe(ids.length)
    const frames = page.locator('.player-host iframe')
    await expect(frames).toHaveCount(ids.length)
    for (const frame of await frames.all()) inspect((await frame.getAttribute('src'))!)
    for (const request of requests) {
      let decoded = request
      for (let i = 0; i < 3; i++) {
        expect(decoded.includes(shareHash.slice(1)) || decoded.includes('分享第一路') ||
          decoded.includes('分享第二路') || ids.every(id => decoded.includes(id))).toBe(false)
        decoded = decoded.replace(/(?:%[\da-f]{2})+/gi, part => {
          try { return decodeURIComponent(part) } catch { return part }
        })
      }
    }
    console.log({ browser: browser.version(), live, requests: requests.length, embeds: embeds.size })
  } finally {
    await server.close()
  }
})

test('分享隱私：無法移除片段時禁止載入 API', async ({ page }) => {
  const server = await preview({ configFile: false, base: '/', preview: { host: '127.0.0.1', port: 0 } })
  try {
    const url = new URL('/', server.resolvedUrls!.local[0]!)
    const external: string[] = []
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === url.origin) return route.continue()
      external.push(route.request().url())
      return route.abort()
    })
    await page.addInitScript(() => {
      history.replaceState = () => { throw new DOMException('blocked', 'SecurityError') }
    })
    await page.goto(new URL(shareHash, url).href)
    await acceptConsent(page)
    await expect(page.getByText('播放器載入失敗')).toHaveCount(2)
    expect(await page.evaluate(() => location.hash)).toBe(shareHash)
    await expect(page.locator('.player-host iframe')).toHaveCount(0)
    expect(external).toEqual([])
  } finally {
    await server.close()
  }
})
