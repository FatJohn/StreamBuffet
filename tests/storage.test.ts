import { afterEach, expect, test, vi } from 'vitest'
import {
  CONFIGURATION_LOCK_NAME,
  CONFIGURATIONS_KEY,
  PREFERENCES_KEY,
  readStoredConfigurations,
  readStoredPreferences,
  readStoredShareWorkspace,
  clearStoredShareWorkspace,
  SHARE_WORKSPACE_KEY,
  writeStoredConfigurations,
  writeStoredPreferences,
  writeStoredLanguageWithLock,
  writeStoredWorkspace,
  writeStoredShareWorkspace,
  type StoredConfigurations,
} from '../src/storage'

function createMemoryStorage() {
  const values = new Map<string, string>()
  return {
    values,
    storage: {
      getItem: vi.fn((key: string) => values.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => values.set(key, value)),
      removeItem: vi.fn((key: string) => { values.delete(key) }),
    } as unknown as Storage,
  }
}

function configurationRecord(): StoredConfigurations {
  return {
    version: 1,
    revision: 1,
    activeId: 'default',
    configurations: [{
      version: 1,
      id: 'default',
      name: '預設配置',
      layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
      slots: ['stream-first', null, null, null, null],
      streams: {
        'stream-first': { id: 'stream-first', videoId: 'dQw4w9WgXcQ', name: '第一路' },
        'stream-second': { id: 'stream-second', videoId: 'aaaaaaaaaaa', name: '暫存路' },
      },
      primarySlot: 0,
      overflow: [{ streamId: 'stream-second', originalSlot: 4 }],
    }],
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

test('配置與偏好以 version 1 round-trip，且讀回時驗證結構', () => {
  const { storage, values } = createMemoryStorage()
  vi.stubGlobal('window', { localStorage: storage })
  const configurations = configurationRecord()

  expect(writeStoredConfigurations(configurations)).toEqual({ ok: true })
  expect(writeStoredPreferences({ version: 1, volume: 42, performanceWarningShown: true })).toEqual({ ok: true })
  expect(JSON.parse(values.get(CONFIGURATIONS_KEY) ?? '')).toMatchObject({ version: 1, activeId: 'default' })
  expect(JSON.parse(values.get(PREFERENCES_KEY) ?? '')).toEqual({
    version: 1,
    volume: 42,
    performanceWarningShown: true,
  })
  expect(readStoredConfigurations()).toEqual({ value: configurations })
  expect(readStoredPreferences()).toEqual({
    value: { version: 1, volume: 42, performanceWarningShown: true },
  })
})

test('JSON 損壞或 schema 版本不符時回報 corrupt，不把資料當成配置使用', () => {
  const { storage } = createMemoryStorage()
  vi.stubGlobal('window', { localStorage: storage })
  storage.setItem(CONFIGURATIONS_KEY, '{not-json')
  expect(readStoredConfigurations()).toEqual({ value: null, error: 'corrupt' })

  storage.setItem(CONFIGURATIONS_KEY, JSON.stringify({ ...configurationRecord(), version: 2 }))
  expect(readStoredConfigurations()).toEqual({ value: null, error: 'corrupt' })

  const duplicated = configurationRecord()
  duplicated.configurations[0]!.slots = ['stream-first', 'stream-first', null, null]
  storage.setItem(CONFIGURATIONS_KEY, JSON.stringify(duplicated))
  expect(readStoredConfigurations()).toEqual({ value: null, error: 'corrupt' })

  const duplicateOverflow = configurationRecord()
  duplicateOverflow.configurations[0]!.overflow.push({ streamId: 'stream-first', originalSlot: 5 })
  storage.setItem(CONFIGURATIONS_KEY, JSON.stringify(duplicateOverflow))
  expect(readStoredConfigurations()).toEqual({ value: null, error: 'corrupt' })

  const collidingOverflow = configurationRecord()
  collidingOverflow.configurations[0]!.streams['stream-third'] = {
    id: 'stream-third',
    videoId: 'bbbbbbbbbbb',
  }
  collidingOverflow.configurations[0]!.overflow.push({ streamId: 'stream-third', originalSlot: 4 })
  storage.setItem(CONFIGURATIONS_KEY, JSON.stringify(collidingOverflow))
  expect(readStoredConfigurations()).toEqual({ value: null, error: 'corrupt' })

  const outOfRange = configurationRecord()
  outOfRange.configurations[0]!.layout = { rows: 1, columns: 1, mode: 'fixed', variant: 'grid' }
  outOfRange.configurations[0]!.slots = ['stream-first', 'stream-second']
  outOfRange.configurations[0]!.overflow = []
  outOfRange.configurations[0]!.primarySlot = 1
  storage.setItem(CONFIGURATIONS_KEY, JSON.stringify(outOfRange))
  expect(readStoredConfigurations()).toEqual({ value: null, error: 'corrupt' })
})

test('localStorage 讀寫失敗時回報 unavailable，呼叫端可維持記憶體操作', () => {
  const storage = {
    getItem: vi.fn(() => { throw new Error('storage unavailable') }),
    setItem: vi.fn(() => { throw new Error('storage unavailable') }),
  } as unknown as Storage
  vi.stubGlobal('window', { localStorage: storage })

  expect(readStoredConfigurations()).toEqual({ value: null, error: 'unavailable' })
  expect(writeStoredConfigurations(configurationRecord())).toEqual({ ok: false, error: 'unavailable' })
  expect(writeStoredPreferences({ version: 1, volume: 100, performanceWarningShown: false }))
    .toEqual({ ok: false, error: 'unavailable' })
})

test('配置、偏好與語言的合併保存失敗時回復已寫入的配置且不誤報 partial', () => {
  const { storage, values } = createMemoryStorage()
  vi.stubGlobal('window', { localStorage: storage })
  const previous = configurationRecord()
  const previousPreferences = { version: 1 as const, volume: 35, performanceWarningShown: false }
  storage.setItem('streamgrid.language', 'zh-Hant')
  expect(writeStoredWorkspace({
    configurations: previous,
    preferences: previousPreferences,
    language: 'zh-Hant',
  })).toEqual({ ok: true })

  const setItem = storage.setItem as unknown as {
    mockImplementation(implementation: (key: string, value: string) => void): void
  }
  setItem.mockImplementation((key: string, value: string) => {
    if (key === PREFERENCES_KEY) throw new Error('preferences unavailable')
    values.set(key, value)
  })
  const next = { ...previous, revision: previous.revision + 1 }
  expect(writeStoredWorkspace({
    configurations: next,
    preferences: { ...previousPreferences, volume: 88 },
    language: 'en',
  })).toEqual({ ok: false, error: 'unavailable' })
  expect(values.get(CONFIGURATIONS_KEY)).toBe(JSON.stringify(previous))
  expect(values.get(PREFERENCES_KEY)).toBe(JSON.stringify(previousPreferences))
  expect(values.get('streamgrid.language')).toBe('zh-Hant')
})

test('合併保存 rollback 失敗時明確回報儲存狀態不確定', () => {
  const { storage, values } = createMemoryStorage()
  vi.stubGlobal('window', { localStorage: storage })
  const previous = configurationRecord()
  const next = { ...previous, revision: previous.revision + 1 }
  const previousPreferences = { version: 1 as const, volume: 35, performanceWarningShown: false }
  values.set(CONFIGURATIONS_KEY, JSON.stringify(previous))
  values.set(PREFERENCES_KEY, JSON.stringify(previousPreferences))
  values.set('streamgrid.language', 'zh-Hant')

  const setItem = storage.setItem as unknown as {
    mockImplementation(implementation: (key: string, value: string) => void): void
  }
  setItem.mockImplementation((key, value) => {
    if (key === PREFERENCES_KEY) throw new Error('preferences unavailable')
    if (key === CONFIGURATIONS_KEY && value === JSON.stringify(previous)) throw new Error('rollback unavailable')
    values.set(key, value)
  })

  expect(writeStoredWorkspace({
    configurations: next,
    preferences: { ...previousPreferences, volume: 88 },
    language: 'en',
  })).toEqual({ ok: false, error: 'partial' })
  expect(values.get(CONFIGURATIONS_KEY)).toBe(JSON.stringify(next))
})

test('合併保存讀取舊值失敗時不開始寫入或清除資料', () => {
  const { storage, values } = createMemoryStorage()
  vi.stubGlobal('window', { localStorage: storage })
  const previous = configurationRecord()
  const previousPreferences = { version: 1 as const, volume: 35, performanceWarningShown: false }
  values.set(CONFIGURATIONS_KEY, JSON.stringify(previous))
  values.set(PREFERENCES_KEY, JSON.stringify(previousPreferences))
  values.set('streamgrid.language', 'zh-Hant')

  const getItem = storage.getItem as unknown as {
    mockImplementation(implementation: (key: string) => string | null): void
  }
  getItem.mockImplementation(key => {
    if (key === PREFERENCES_KEY) throw new Error('preferences unavailable')
    return values.get(key) ?? null
  })
  const setItem = storage.setItem as unknown as { mockClear(): void }
  const removeItem = storage.removeItem as unknown as { mockClear(): void }
  setItem.mockClear()
  removeItem.mockClear()

  expect(writeStoredWorkspace({
    configurations: { ...previous, revision: previous.revision + 1 },
    preferences: { ...previousPreferences, volume: 88 },
    language: 'en',
  })).toEqual({ ok: false, error: 'unavailable' })
  expect(setItem).not.toHaveBeenCalled()
  expect(removeItem).not.toHaveBeenCalled()
  expect(values.get(CONFIGURATIONS_KEY)).toBe(JSON.stringify(previous))
  expect(values.get(PREFERENCES_KEY)).toBe(JSON.stringify(previousPreferences))
  expect(values.get('streamgrid.language')).toBe('zh-Hant')
})

test('語言偏好使用工作區 lock 且不改配置 revision，避免覆寫同期工作區變更', async () => {
  const { storage, values } = createMemoryStorage()
  const request = vi.fn(async (name: string, callback: () => boolean) => {
    expect(name).toBe(CONFIGURATION_LOCK_NAME)
    return callback()
  })
  vi.stubGlobal('window', { localStorage: storage })
  vi.stubGlobal('navigator', { locks: { request } })
  const previous = configurationRecord()
  values.set(CONFIGURATIONS_KEY, JSON.stringify(previous))
  values.set('streamgrid.language', 'zh-Hant')

  await expect(writeStoredLanguageWithLock('en')).resolves.toBe(true)
  expect(request).toHaveBeenCalledTimes(1)
  expect(JSON.parse(values.get(CONFIGURATIONS_KEY) ?? '{}')).toMatchObject({ revision: 1, activeId: 'default' })
  expect(values.get('streamgrid.language')).toBe('en')
})

test('過期語言寫入在取得工作區 lock 前被取消', async () => {
  const { storage, values } = createMemoryStorage()
  let current = true
  const request = vi.fn(async (name: string, callback: () => boolean) => {
    expect(name).toBe(CONFIGURATION_LOCK_NAME)
    current = false
    return callback()
  })
  vi.stubGlobal('window', { localStorage: storage })
  vi.stubGlobal('navigator', { locks: { request } })

  await expect(writeStoredLanguageWithLock('en', () => current)).resolves.toBe(true)
  expect(request).toHaveBeenCalledTimes(1)
  expect(values.get('streamgrid.language')).toBeUndefined()
})

test('分享暫存工作區以 sessionStorage round-trip，且只清除相同 hash', () => {
  const { storage: localStorage } = createMemoryStorage()
  const { storage: sessionStorage, values } = createMemoryStorage()
  vi.stubGlobal('window', { localStorage, sessionStorage })
  const configuration = {
    ...configurationRecord().configurations[0]!,
    id: '__share__',
    name: '分享工作區',
  }
  const stored = { version: 1 as const, hash: '#share/v1/test', configuration }

  expect(writeStoredShareWorkspace(stored)).toEqual({ ok: true })
  expect(JSON.parse(values.get(SHARE_WORKSPACE_KEY) ?? '')).toEqual(stored)
  expect(readStoredShareWorkspace(stored.hash)).toEqual({ value: stored })
  expect(readStoredShareWorkspace('#share/v1/other')).toEqual({ value: null })
  expect(clearStoredShareWorkspace('#share/v1/other')).toBe(true)
  expect(values.has(SHARE_WORKSPACE_KEY)).toBe(true)
  expect(clearStoredShareWorkspace(stored.hash)).toBe(true)
  expect(values.has(SHARE_WORKSPACE_KEY)).toBe(false)

  sessionStorage.setItem(SHARE_WORKSPACE_KEY, '{not-json')
  expect(readStoredShareWorkspace(stored.hash)).toEqual({ value: null, error: 'corrupt' })
})
