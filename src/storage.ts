import { MAX_FIXED_STREAMS, MAX_LAYOUT_DIMENSION, type Configuration } from './store'

export type Language = 'zh-Hant' | 'en'
export type ConsentState = 'granted' | 'declined'
export type StorageError = 'unavailable' | 'corrupt'

export const STORAGE_VERSION = 1 as const
export const CONFIGURATIONS_KEY = 'streamgrid.configurations'
export const PREFERENCES_KEY = 'streamgrid.preferences'
export const SHARE_WORKSPACE_KEY = 'streamgrid.share-workspace'

export interface StoredConfigurations {
  version: typeof STORAGE_VERSION
  revision: number
  activeId: string
  configurations: Configuration[]
}

export interface StoredPreferences {
  version: typeof STORAGE_VERSION
  volume: number
  performanceWarningShown: boolean
}

export interface StoredShareWorkspace {
  version: typeof STORAGE_VERSION
  hash: string
  configuration: Configuration
}

export type StorageReadResult<T> = {
  value: T | null
  error?: StorageError
}

export type StorageWriteResult =
  | { ok: true }
  | { ok: false; error: StorageError }

const LANGUAGE_KEY = 'streamgrid.language'
const CONSENT_KEY = 'streamgrid.consent'

type RecordValue = Record<string, unknown>

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isPositiveInteger(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value > 0
}

function isLayoutMode(value: unknown): value is 'fixed' | 'auto' {
  return value === 'fixed' || value === 'auto'
}

function isLayoutVariant(value: unknown): value is 'grid' | 'one-plus-three' | 'one-plus-five' {
  return value === 'grid' || value === 'one-plus-three' || value === 'one-plus-five'
}

function getFixedLayoutCapacity(layout: RecordValue): number | null {
  const mode = layout.mode ?? 'fixed'
  if (mode === 'auto') return null
  const variant = layout.variant ?? 'grid'
  if (variant === 'one-plus-three') return 4
  if (variant === 'one-plus-five') return 6
  return Math.min(layout.rows as number * (layout.columns as number), MAX_FIXED_STREAMS)
}

function isConfiguration(value: unknown): value is Configuration {
  if (!isRecord(value)) return false
  if (value.version !== STORAGE_VERSION) return false
  if (typeof value.id !== 'string' || value.id.length === 0) return false
  if (typeof value.name !== 'string') return false
  if (!isRecord(value.layout)) return false
  if (!isPositiveInteger(value.layout.rows) || !isPositiveInteger(value.layout.columns)) return false
  if (value.layout.rows > MAX_LAYOUT_DIMENSION || value.layout.columns > MAX_LAYOUT_DIMENSION) return false
  if (value.layout.mode !== undefined && !isLayoutMode(value.layout.mode)) return false
  if (value.layout.variant !== undefined && !isLayoutVariant(value.layout.variant)) return false
  const layoutMode = value.layout.mode ?? 'fixed'
  const layoutVariant = value.layout.variant ?? 'grid'
  if (layoutMode === 'auto' && layoutVariant !== 'grid') return false
  if (layoutVariant === 'one-plus-three' && (layoutMode !== 'fixed' || value.layout.rows !== 3 || value.layout.columns !== 2)) return false
  if (layoutVariant === 'one-plus-five' && (layoutMode !== 'fixed' || value.layout.rows !== 3 || value.layout.columns !== 3)) return false
  if (!Array.isArray(value.slots) || !isRecord(value.streams)) return false
  if (value.primarySlot !== null && (!isFiniteNumber(value.primarySlot) || !Number.isInteger(value.primarySlot) || value.primarySlot < 0)) return false
  if (!Array.isArray(value.overflow)) return false

  const fixedCapacity = getFixedLayoutCapacity(value.layout)
  if (fixedCapacity !== null && value.slots.length < (value.layout.rows as number * (value.layout.columns as number))) return false
  const placedStreamIds = new Set<string>()
  const occupiedSlots = new Set<number>()
  for (const [slotIndex, slot] of value.slots.entries()) {
    if (slot !== null && typeof slot !== 'string') return false
    if (typeof slot === 'string') {
      if (fixedCapacity !== null && slotIndex >= fixedCapacity) return false
      if (!value.streams[slot] || placedStreamIds.has(slot)) return false
      placedStreamIds.add(slot)
      occupiedSlots.add(slotIndex)
    }
  }

  for (const [streamId, stream] of Object.entries(value.streams)) {
    if (!isRecord(stream)) return false
    if (stream.id !== streamId || typeof stream.videoId !== 'string' || stream.videoId.length === 0) return false
    if (stream.name !== undefined && typeof stream.name !== 'string') return false
  }

  const overflowSlots = new Set<number>()
  for (const entry of value.overflow) {
    if (!isRecord(entry)) return false
    if (typeof entry.streamId !== 'string' || !value.streams[entry.streamId]) return false
    if (!isFiniteNumber(entry.originalSlot) || !Number.isInteger(entry.originalSlot) || entry.originalSlot < 0) return false
    if (fixedCapacity === null || entry.originalSlot < fixedCapacity) return false
    if (entry.originalSlot >= value.slots.length || occupiedSlots.has(entry.originalSlot) || overflowSlots.has(entry.originalSlot)) return false
    if (placedStreamIds.has(entry.streamId)) return false
    placedStreamIds.add(entry.streamId)
    overflowSlots.add(entry.originalSlot)
  }

  if (placedStreamIds.size !== Object.keys(value.streams).length) return false
  if (value.primarySlot !== null && (
    value.primarySlot >= value.slots.length
    || (fixedCapacity !== null && value.primarySlot >= fixedCapacity)
    || value.slots[value.primarySlot] === null
  )) return false

  return true
}

function isStoredConfigurations(value: unknown): value is StoredConfigurations {
  if (!isRecord(value) || value.version !== STORAGE_VERSION) return false
  if (
    !isFiniteNumber(value.revision)
    || !Number.isInteger(value.revision)
    || value.revision < 1
    || typeof value.activeId !== 'string'
    || !Array.isArray(value.configurations)
    || value.configurations.length === 0
  ) {
    return false
  }

  const ids = new Set<string>()
  for (const configuration of value.configurations) {
    if (!isConfiguration(configuration) || ids.has(configuration.id)) return false
    ids.add(configuration.id)
  }
  return ids.has(value.activeId)
}

function isStoredPreferences(value: unknown): value is StoredPreferences {
  return isRecord(value)
    && value.version === STORAGE_VERSION
    && isFiniteNumber(value.volume)
    && value.volume >= 0
    && value.volume <= 100
    && typeof value.performanceWarningShown === 'boolean'
}

function isStoredShareWorkspace(value: unknown): value is StoredShareWorkspace {
  return isRecord(value)
    && value.version === STORAGE_VERSION
    && typeof value.hash === 'string'
    && value.hash.length > 0
    && isConfiguration(value.configuration)
    && value.configuration.id === '__share__'
}

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null

  try {
    return window.localStorage
  } catch {
    return null
  }
}

function getSessionStorage(): Storage | null {
  if (typeof window === 'undefined') return null

  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

function readRaw(key: string): StorageReadResult<string> {
  const storage = getStorage()
  if (!storage) return { value: null, error: 'unavailable' }

  try {
    return { value: storage.getItem(key) }
  } catch {
    return { value: null, error: 'unavailable' }
  }
}

function writeRaw(key: string, value: unknown): StorageWriteResult {
  const storage = getStorage()
  if (!storage) return { ok: false, error: 'unavailable' }

  try {
    storage.setItem(key, JSON.stringify(value))
    return { ok: true }
  } catch {
    return { ok: false, error: 'unavailable' }
  }
}

function readSessionRaw(key: string): StorageReadResult<string> {
  const storage = getSessionStorage()
  if (!storage) return { value: null, error: 'unavailable' }

  try {
    return { value: storage.getItem(key) }
  } catch {
    return { value: null, error: 'unavailable' }
  }
}

function writeSessionRaw(key: string, value: unknown): StorageWriteResult {
  const storage = getSessionStorage()
  if (!storage) return { ok: false, error: 'unavailable' }

  try {
    storage.setItem(key, JSON.stringify(value))
    return { ok: true }
  } catch {
    return { ok: false, error: 'unavailable' }
  }
}

export function readStoredConfigurations(): StorageReadResult<StoredConfigurations> {
  const raw = readRaw(CONFIGURATIONS_KEY)
  if (raw.error) return { value: null, error: raw.error }
  if (raw.value === null) return { value: null }

  try {
    const parsed: unknown = JSON.parse(raw.value)
    return isStoredConfigurations(parsed)
      ? { value: parsed }
      : { value: null, error: 'corrupt' }
  } catch {
    return { value: null, error: 'corrupt' }
  }
}

export function writeStoredConfigurations(value: StoredConfigurations): StorageWriteResult {
  return writeRaw(CONFIGURATIONS_KEY, value)
}

export function readStoredPreferences(): StorageReadResult<StoredPreferences> {
  const raw = readRaw(PREFERENCES_KEY)
  if (raw.error) return { value: null, error: raw.error }
  if (raw.value === null) return { value: null }

  try {
    const parsed: unknown = JSON.parse(raw.value)
    return isStoredPreferences(parsed)
      ? { value: parsed }
      : { value: null, error: 'corrupt' }
  } catch {
    return { value: null, error: 'corrupt' }
  }
}

export function writeStoredPreferences(value: StoredPreferences): StorageWriteResult {
  return writeRaw(PREFERENCES_KEY, value)
}

export function readStoredShareWorkspace(hash: string): StorageReadResult<StoredShareWorkspace> {
  const raw = readSessionRaw(SHARE_WORKSPACE_KEY)
  if (raw.error) return { value: null, error: raw.error }
  if (raw.value === null) return { value: null }

  try {
    const parsed: unknown = JSON.parse(raw.value)
    if (!isStoredShareWorkspace(parsed)) return { value: null, error: 'corrupt' }
    return parsed.hash === hash ? { value: parsed } : { value: null }
  } catch {
    return { value: null, error: 'corrupt' }
  }
}

export function writeStoredShareWorkspace(value: StoredShareWorkspace): StorageWriteResult {
  return writeSessionRaw(SHARE_WORKSPACE_KEY, value)
}

export function clearStoredShareWorkspace(hash: string): boolean {
  const storage = getSessionStorage()
  if (!storage) return false

  try {
    const current = storage.getItem(SHARE_WORKSPACE_KEY)
    if (current === null) return true
    const parsed: unknown = JSON.parse(current)
    if (isStoredShareWorkspace(parsed) && parsed.hash === hash) storage.removeItem(SHARE_WORKSPACE_KEY)
    return true
  } catch {
    return false
  }
}

export function readStoredLanguage(): Language | null {
  try {
    const value = getStorage()?.getItem(LANGUAGE_KEY)
    return value === 'zh-Hant' || value === 'en' ? value : null
  } catch {
    return null
  }
}

export function writeStoredLanguage(language: Language): boolean {
  try {
    const storage = getStorage()
    if (!storage) return false
    storage.setItem(LANGUAGE_KEY, language)
    return true
  } catch {
    return false
  }
}

export function readStoredConsent(): ConsentState | null {
  try {
    const value = getStorage()?.getItem(CONSENT_KEY)
    return value === 'granted' || value === 'declined' ? value : null
  } catch {
    return null
  }
}

export function writeStoredConsent(consent: ConsentState): boolean {
  try {
    const storage = getStorage()
    if (!storage) return false
    storage.setItem(CONSENT_KEY, consent)
    return true
  } catch {
    return false
  }
}
