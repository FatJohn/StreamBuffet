import {
  getGridSlotCount,
  getLayoutMode,
  getLayoutVariant,
  getPrimarySlot,
  MAX_FIXED_STREAMS,
  MAX_LAYOUT_DIMENSION,
  type Configuration,
  type LayoutMode,
  type LayoutVariant,
} from './store'

export const SHARE_VERSION = 1 as const
export const SHARE_HASH_PREFIX = 'share/v1/'
export const MAX_SHARE_HASH_LENGTH = 4096
export const MAX_SHARE_SLOTS = 9
export const MAX_SHARE_NAME_LENGTH = 80
export const SHARE_WORKSPACE_ID = '__share__'
export const SHARE_WORKSPACE_NAME = '分享工作區'

const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/

export type ShareSlot = { videoId: string; name: string } | null

export interface ShareSnapshot {
  version: typeof SHARE_VERSION
  layout: {
    rows: number
    columns: number
    mode: LayoutMode
    variant: LayoutVariant
  }
  slots: ShareSlot[]
  primarySlot: number | null
}

export type ShareHashResult =
  | { kind: 'empty' }
  | { kind: 'invalid'; reason: 'malformed' | 'overlong' | 'unknown-version' }
  | { kind: 'valid'; hash: string; snapshot: ShareSnapshot }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  const actual = Object.keys(value).sort()
  return actual.length === keys.length && actual.every((key, index) => key === keys.slice().sort()[index])
}

function isPositiveDimension(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isInteger(value)
    && value >= 1
    && value <= MAX_LAYOUT_DIMENSION
}

function fixedSlotCount(layout: ShareSnapshot['layout']): number {
  if (layout.variant === 'one-plus-three') return 4
  if (layout.variant === 'one-plus-five') return 6
  return layout.rows * layout.columns
}

function validateSnapshot(value: unknown): value is ShareSnapshot {
  if (!isRecord(value) || !hasExactKeys(value, ['layout', 'primarySlot', 'slots', 'version'])) return false
  if (value.version !== SHARE_VERSION || !isRecord(value.layout)) return false
  if (!hasExactKeys(value.layout, ['columns', 'mode', 'rows', 'variant'])) return false

  const layout = value.layout
  if (!isPositiveDimension(layout.rows) || !isPositiveDimension(layout.columns)) return false
  if (layout.mode !== 'fixed' && layout.mode !== 'auto') return false
  if (layout.variant !== 'grid' && layout.variant !== 'one-plus-three' && layout.variant !== 'one-plus-five') return false
  if (layout.mode === 'auto' && layout.variant !== 'grid') return false
  if (layout.variant === 'one-plus-three' && (layout.mode !== 'fixed' || layout.rows !== 3 || layout.columns !== 2)) return false
  if (layout.variant === 'one-plus-five' && (layout.mode !== 'fixed' || layout.rows !== 3 || layout.columns !== 3)) return false

  if (!Array.isArray(value.slots) || value.slots.length < 1 || value.slots.length > MAX_SHARE_SLOTS) return false
  if (layout.mode === 'fixed' && value.slots.length !== fixedSlotCount(layout as ShareSnapshot['layout'])) return false

  const videoIds = new Set<string>()
  let streamCount = 0
  for (const slot of value.slots) {
    if (slot === null) continue
    if (!isRecord(slot) || !hasExactKeys(slot, ['name', 'videoId'])) return false
    if (typeof slot.videoId !== 'string' || !VIDEO_ID_PATTERN.test(slot.videoId)) return false
    if (videoIds.has(slot.videoId)) return false
    if (typeof slot.name !== 'string' || slot.name.length > MAX_SHARE_NAME_LENGTH) return false
    videoIds.add(slot.videoId)
    streamCount += 1
  }
  if (streamCount > MAX_SHARE_SLOTS || streamCount > MAX_FIXED_STREAMS && layout.mode === 'fixed') return false

  if (value.primarySlot !== null) {
    if (typeof value.primarySlot !== 'number' || !Number.isInteger(value.primarySlot)) return false
    if (value.primarySlot < 0 || value.primarySlot >= value.slots.length || value.slots[value.primarySlot] === null) return false
  }

  return true
}

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function decodeBase64Url(value: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) return null
  try {
    const padded = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - value.length % 4) % 4)
    const binary = atob(padded)
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0))
    return new TextDecoder().decode(bytes)
  } catch {
    return null
  }
}

function parseVersionedFragment(fragment: string): { version: string; payload: string } | null {
  const match = /^share\/v([^/]+)\/(.*)$/.exec(fragment)
  if (match) return { version: match[1]!, payload: match[2]! }

  const legacyShape = /^share=v([^\.]+)\.(.*)$/.exec(fragment)
  return legacyShape ? { version: legacyShape[1]!, payload: legacyShape[2]! } : null
}

function snapshotFromConfiguration(config: Configuration): ShareSnapshot {
  // Auto layout renders an extra input after the last stream.
  const slotCount = getLayoutMode(config.layout) === 'auto'
    ? Math.max(1, config.slots.length)
    : getGridSlotCount(config)
  if (slotCount > MAX_SHARE_SLOTS) throw new Error('share snapshot exceeds slot limit')

  const slots = Array.from({ length: slotCount }, (_, slotIndex) => {
    const streamId = config.slots[slotIndex]
    const stream = streamId ? config.streams[streamId] : undefined
    return stream
      ? { videoId: stream.videoId, name: stream.name ?? '' }
      : null
  })
  const snapshot: ShareSnapshot = {
    version: SHARE_VERSION,
    layout: {
      rows: config.layout.rows,
      columns: config.layout.columns,
      mode: getLayoutMode(config.layout),
      variant: getLayoutVariant(config.layout),
    },
    slots,
    primarySlot: getPrimarySlot(config),
  }
  if (!validateSnapshot(snapshot)) throw new Error('configuration cannot be shared')
  return snapshot
}

export function encodeShareHash(config: Configuration): string {
  return `#${SHARE_HASH_PREFIX}${encodeBase64Url(JSON.stringify(snapshotFromConfiguration(config)))}`
}

export function parseShareHash(hash: string): ShareHashResult {
  if (!hash) return { kind: 'empty' }
  if (hash.length > MAX_SHARE_HASH_LENGTH) return { kind: 'invalid', reason: 'overlong' }

  const fragment = hash.startsWith('#') ? hash.slice(1) : hash
  if (!fragment.startsWith('share')) return { kind: 'empty' }
  const versioned = parseVersionedFragment(fragment)
  if (!versioned) return { kind: 'invalid', reason: 'malformed' }
  if (versioned.version !== String(SHARE_VERSION)) return { kind: 'invalid', reason: 'unknown-version' }
  if (!versioned.payload) return { kind: 'invalid', reason: 'malformed' }

  const decoded = decodeBase64Url(versioned.payload)
  if (!decoded || decoded.length > MAX_SHARE_HASH_LENGTH) return { kind: 'invalid', reason: 'malformed' }

  try {
    const parsed: unknown = JSON.parse(decoded)
    if (!validateSnapshot(parsed)) return { kind: 'invalid', reason: 'malformed' }
    return { kind: 'valid', hash: hash.startsWith('#') ? hash : `#${hash}`, snapshot: parsed }
  } catch {
    return { kind: 'invalid', reason: 'malformed' }
  }
}

export function configurationFromShare(
  snapshot: ShareSnapshot,
  id = SHARE_WORKSPACE_ID,
  name = SHARE_WORKSPACE_NAME,
): Configuration {
  if (!validateSnapshot(snapshot)) throw new Error('invalid share snapshot')

  const streams: Configuration['streams'] = {}
  const slots = snapshot.slots.map(slot => {
    if (!slot) return null
    const streamId = `stream-${slot.videoId}`
    streams[streamId] = { id: streamId, videoId: slot.videoId, name: slot.name }
    return streamId
  })
  return {
    version: 1,
    id,
    name,
    layout: { ...snapshot.layout },
    slots,
    streams,
    primarySlot: snapshot.primarySlot,
    overflow: [],
  }
}

export function isShareSnapshot(value: unknown): value is ShareSnapshot {
  return validateSnapshot(value)
}
