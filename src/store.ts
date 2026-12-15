import { createStore } from 'zustand/vanilla'
import type { Player } from './player'

export type StreamId = string
export type SlotIndex = number
export type LayoutMode = 'fixed' | 'auto'
export type LayoutVariant = 'grid' | 'one-plus-three' | 'one-plus-five'
export type Stream = { id: StreamId; videoId: string; name?: string }

export const MAX_FIXED_STREAMS = 6
export const MAX_LAYOUT_DIMENSION = 3

export type Layout = {
  rows: number
  columns: number
  mode?: LayoutMode
  variant?: LayoutVariant
}

export interface Configuration {
  version: 1
  id: string
  name: string
  layout: Layout
  slots: (StreamId | null)[]
  streams: Record<StreamId, Stream>
  primarySlot: SlotIndex | null
  overflow: { streamId: StreamId; originalSlot: SlotIndex }[]
}

export type ConfigChange =
  | { config: Configuration; changed: true }
  | { config: Configuration; changed: false; error: 'duplicate' | 'fixed-limit' | 'missing-slot' }

function clampDimension(value: number): number {
  return Math.max(1, Math.min(MAX_LAYOUT_DIMENSION, Math.trunc(value)))
}

export function getLayoutMode(layout: Layout): LayoutMode {
  return layout.mode ?? 'fixed'
}

export function getLayoutVariant(layout: Layout): LayoutVariant {
  return layout.variant ?? 'grid'
}

export function getLayoutCapacity(layout: Layout): number {
  return clampDimension(layout.rows) * clampDimension(layout.columns)
}

function getStreamCapacity(layout: Layout): number {
  switch (getLayoutVariant(layout)) {
    case 'one-plus-three':
      return 4
    case 'one-plus-five':
      return 6
    case 'grid':
    default:
      return Math.min(getLayoutCapacity(layout), MAX_FIXED_STREAMS)
  }
}

export function getGridSlotCount(config: Configuration): number {
  if (getLayoutVariant(config.layout) !== 'grid') return getStreamCapacity(config.layout)
  if (getLayoutMode(config.layout) === 'fixed') return getLayoutCapacity(config.layout)
  return Math.max(1, config.slots.length, Object.keys(config.streams).length + 1)
}

export function getStreamCount(config: Configuration): number {
  return Object.keys(config.streams).length
}

function nextStreamId(videoId: string): StreamId {
  return `stream-${videoId}`
}

function hasVideo(config: Configuration, videoId: string, exceptStreamId?: StreamId): boolean {
  return Object.values(config.streams).some(
    stream => stream.videoId === videoId && stream.id !== exceptStreamId,
  )
}

function withOverflow(
  slots: (StreamId | null)[],
  streams: Record<StreamId, Stream>,
  layout: Layout,
): { slots: (StreamId | null)[]; overflow: Configuration['overflow'] } {
  const mode = getLayoutMode(layout)
  const capacity = mode === 'fixed' ? getStreamCapacity(layout) : Infinity
  const nextSlots = [...slots]
  const overflow: Configuration['overflow'] = []

  nextSlots.forEach((streamId, index) => {
    if (streamId && streams[streamId] && index >= capacity) {
      nextSlots[index] = null
      overflow.push({ streamId, originalSlot: index })
    }
  })

  return { slots: nextSlots, overflow }
}

function normalizedLayout(layout: { rows: number; columns: number; mode: LayoutMode; variant?: LayoutVariant }): Layout {
  const mode = layout.mode
  const variant = mode === 'auto' ? 'grid' : layout.variant ?? 'grid'
  if (variant === 'one-plus-three') return { rows: 3, columns: 2, mode: 'fixed', variant }
  if (variant === 'one-plus-five') return { rows: 3, columns: 3, mode: 'fixed', variant }
  return { rows: clampDimension(layout.rows), columns: clampDimension(layout.columns), mode }
}

function streamPositions(config: Configuration): Map<StreamId, SlotIndex> {
  const positions = new Map<StreamId, SlotIndex>()
  config.slots.forEach((streamId, slot) => {
    if (streamId && config.streams[streamId] && !positions.has(streamId)) positions.set(streamId, slot)
  })
  for (const entry of [...config.overflow].sort((a, b) => a.originalSlot - b.originalSlot)) {
    if (config.streams[entry.streamId] && !positions.has(entry.streamId)) {
      positions.set(entry.streamId, entry.originalSlot)
    }
  }
  let nextPosition = config.slots.length
  for (const streamId of Object.keys(config.streams)) {
    if (!positions.has(streamId)) positions.set(streamId, nextPosition++)
  }
  return positions
}

function placeAt(slots: (StreamId | null)[], streamId: StreamId, preferredSlot: SlotIndex): void {
  while (slots.length <= preferredSlot) slots.push(null)
  if (slots[preferredSlot] === null) {
    slots[preferredSlot] = streamId
    return
  }
  const emptySlot = slots.findIndex(slot => slot === null)
  if (emptySlot >= 0) slots[emptySlot] = streamId
  else slots.push(streamId)
}

function normalizeSlots(
  config: Configuration,
  layout: Layout,
): { slots: (StreamId | null)[]; overflow: Configuration['overflow']; primarySlot: SlotIndex | null } {
  const fixed = getLayoutMode(layout) === 'fixed'
  const capacity = fixed ? getStreamCapacity(layout) : Infinity
  const minimumSlots = fixed ? getLayoutCapacity(layout) : config.slots.length
  const slots: (StreamId | null)[] = Array.from(
    { length: Math.max(config.slots.length, minimumSlots) },
    () => null,
  )
  const placed = new Set<StreamId>()

  config.slots.forEach((streamId, slot) => {
    if (!streamId || !config.streams[streamId] || slot >= capacity || placed.has(streamId)) return
    slots[slot] = streamId
    placed.add(streamId)
  })

  const positions = [...streamPositions(config)].sort((a, b) => a[1] - b[1])
  const overflow: Configuration['overflow'] = []
  for (const [streamId, preferredSlot] of positions) {
    if (placed.has(streamId)) continue
    if (!fixed) {
      placeAt(slots, streamId, preferredSlot)
      placed.add(streamId)
      continue
    }
    if (preferredSlot < capacity && slots[preferredSlot] === null) {
      slots[preferredSlot] = streamId
      placed.add(streamId)
      continue
    }
    overflow.push({ streamId, originalSlot: preferredSlot })
  }

  const primarySlot = config.primarySlot !== null
    && config.primarySlot < capacity
    && Boolean(slots[config.primarySlot])
    ? config.primarySlot
    : getLayoutVariant(layout) !== 'grid'
      ? slots.findIndex(streamId => streamId !== null)
      : null

  return {
    slots,
    overflow: overflow.sort((a, b) => a.originalSlot - b.originalSlot),
    primarySlot: primarySlot === -1 ? null : primarySlot,
  }
}

export function changeLayout(
  config: Configuration,
  layout: { rows: number; columns: number; mode: LayoutMode; variant?: LayoutVariant },
): Configuration {
  const nextLayout = normalizedLayout(layout)
  const normalized = normalizeSlots(config, nextLayout)
  return {
    ...config,
    layout: nextLayout,
    slots: normalized.slots,
    primarySlot: normalized.primarySlot,
    overflow: normalized.overflow,
  }
}

export function getPrimarySlot(config: Configuration): SlotIndex | null {
  const capacity = getStreamCapacity(config.layout)
  if (
    config.primarySlot !== null
    && config.primarySlot >= 0
    && config.primarySlot < capacity
    && Boolean(config.slots[config.primarySlot])
  ) return config.primarySlot
  if (getLayoutVariant(config.layout) === 'grid') return null
  const firstStream = config.slots.findIndex((streamId, slot) => slot < capacity && streamId !== null)
  return firstStream === -1 ? null : firstStream
}

export function setPrimarySlot(config: Configuration, slot: SlotIndex): Configuration {
  if (slot < 0 || slot >= getStreamCapacity(config.layout) || !config.slots[slot]) return config
  return { ...config, primarySlot: slot }
}

export function swapSlots(config: Configuration, from: SlotIndex, to: SlotIndex): Configuration {
  if (from === to || from < 0 || to < 0 || from >= config.slots.length || to >= config.slots.length) return config
  const slots = [...config.slots]
  const streamId = slots[from] ?? null
  const targetStreamId = slots[to] ?? null
  slots[from] = targetStreamId
  slots[to] = streamId
  const primarySlot = getPrimarySlot(config)
  return {
    ...config,
    slots,
    primarySlot: primarySlot === from ? to : primarySlot === to ? from : config.primarySlot,
  }
}

export function addStreamToConfig(
  config: Configuration,
  videoId: string,
  name: string,
  preferredSlot?: SlotIndex,
): ConfigChange {
  if (hasVideo(config, videoId)) return { config, changed: false, error: 'duplicate' }

  const mode = getLayoutMode(config.layout)
  const streamCount = getStreamCount(config)
  if (mode === 'fixed' && streamCount >= MAX_FIXED_STREAMS) {
    return { config, changed: false, error: 'fixed-limit' }
  }

  const slotCount = mode === 'fixed'
    ? Math.min(getLayoutCapacity(config.layout), MAX_FIXED_STREAMS)
    : Math.max(1, config.slots.length, streamCount)
  const reservedSlots = new Set(config.overflow.map(entry => entry.originalSlot))
  const slot = preferredSlot !== undefined && preferredSlot < slotCount
    ? preferredSlot
    : config.slots.findIndex((streamId, index) => index < slotCount && streamId === null && !reservedSlots.has(index))
  const firstUnreservedEmptySlot = config.slots.findIndex(
    (streamId, index) => streamId === null && !reservedSlots.has(index),
  )
  const targetSlot = slot >= 0
    ? slot
    : firstUnreservedEmptySlot >= 0
      ? firstUnreservedEmptySlot
      : config.slots.length
  const streamId = nextStreamId(videoId)
  const slots = [...config.slots]
  while (slots.length <= targetSlot) slots.push(null)
  slots[targetSlot] = streamId

  const nextConfig: Configuration = {
    ...config,
    slots,
    streams: {
      ...config.streams,
      [streamId]: { id: streamId, videoId, name: name.trim() || '未命名串流' },
    },
  }
  const normalized = withOverflow(nextConfig.slots, nextConfig.streams, nextConfig.layout)
  const overflow = [...config.overflow, ...normalized.overflow]
    .filter((entry, index, entries) => entries.findIndex(item => item.streamId === entry.streamId) === index)
    .sort((a, b) => a.originalSlot - b.originalSlot)
  return {
    config: { ...nextConfig, slots: normalized.slots, overflow },
    changed: true,
  }
}

export function updateStreamAtSlot(
  config: Configuration,
  slot: SlotIndex,
  videoId: string,
  name: string,
): ConfigChange {
  const streamId = config.slots[slot]
  if (!streamId || !config.streams[streamId]) {
    return { config, changed: false, error: 'missing-slot' }
  }
  if (hasVideo(config, videoId, streamId)) return { config, changed: false, error: 'duplicate' }

  return {
    config: {
      ...config,
      streams: {
        ...config.streams,
        [streamId]: { ...config.streams[streamId], videoId, name: name.trim() || '未命名串流' },
      },
    },
    changed: true,
  }
}

export function removeStreamFromConfig(config: Configuration, streamId: StreamId): ConfigChange {
  if (!config.streams[streamId]) {
    return { config, changed: false, error: 'missing-slot' }
  }

  const streams = { ...config.streams }
  delete streams[streamId]

  return {
    config: {
      ...config,
      slots: config.slots.map(currentStreamId => currentStreamId === streamId ? null : currentStreamId),
      streams,
      primarySlot: config.primarySlot !== null && config.slots[config.primarySlot] === streamId
        ? null
        : config.primarySlot,
      overflow: config.overflow.filter(entry => entry.streamId !== streamId),
    },
    changed: true,
  }
}

export function removeStreamAtSlot(config: Configuration, slot: SlotIndex): ConfigChange {
  const streamId = config.slots[slot]
  if (!streamId) return { config, changed: false, error: 'missing-slot' }
  return removeStreamFromConfig(config, streamId)
}

export interface Playback {
  players: Map<StreamId, Player>
  playing: Set<StreamId>
  audioSource: StreamId | null
  pendingAudio?: { target: StreamId; players: ReadonlyMap<StreamId, Player>; expires: number }
  volume: number
}

export function clampPlaybackVolume(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round(Math.max(0, Math.min(100, value)))
}

function tryPlayerOperation(operation: () => void): boolean {
  try {
    operation()
    return true
  } catch {
    return false
  }
}

export function setPlaybackVolume(playback: Playback, volume: number): Playback {
  const nextVolume = clampPlaybackVolume(volume)
  for (const player of playback.players.values()) {
    tryPlayerOperation(() => player.setVolume(nextVolume))
  }
  return { ...playback, volume: nextVolume }
}

type MuteResult = 'ok' | 'pending' | 'failed'

function mutePlayerAndObserve(
  streamId: StreamId,
  player: Player,
  observed: Map<StreamId, boolean>,
): MuteResult {
  const before = readMuted(player)
  if (before === true) {
    observed.set(streamId, true)
    return 'ok'
  }

  if (!tryPlayerOperation(() => player.setMuted(true))) {
    if (before === false) observed.set(streamId, false)
    else observed.delete(streamId)
    return 'failed'
  }

  const after = readMuted(player)
  if (after === null) observed.delete(streamId)
  else observed.set(streamId, after)
  if (after === null) return 'failed'
  return after ? 'ok' : 'pending'
}

function mutePlayersExcept(
  playback: Playback,
  exceptStreamId: StreamId | null,
  observed: Map<StreamId, boolean>,
): MuteResult {
  let result: MuteResult = 'ok'
  for (const [streamId, player] of playback.players) {
    if (streamId === exceptStreamId) continue
    const current = mutePlayerAndObserve(streamId, player, observed)
    if (current === 'failed' || result === 'ok') result = current
  }
  return result
}

export function setAudioSource(playback: Playback, streamId: StreamId | null): Playback {
  if (playback.pendingAudio) playback = { ...playback, pendingAudio: undefined }
  const nextAudioSource = streamId && playback.players.has(streamId) ? streamId : null
  const observed = new Map<StreamId, boolean>()
  const othersMuted = mutePlayersExcept(playback, nextAudioSource, observed)

  if (othersMuted !== 'ok') {
    // A newly selected native source may already be audible. Mute it too when
    // the hand-off cannot be made safe, but keep the previous state uncommitted.
    if (nextAudioSource && nextAudioSource !== playback.audioSource) {
      const player = playback.players.get(nextAudioSource)
      if (player) mutePlayerAndObserve(nextAudioSource, player, observed)
    }
    // The iframe may still report the old state immediately after mute().
    // Wait for confirmation in the existing 250 ms poll, never unmute on timeout.
    if (othersMuted === 'pending' && nextAudioSource && playback.audioSource &&
        nextAudioSource !== playback.audioSource &&
        observed.get(playback.audioSource) === false) {
      return {
        ...playback,
        pendingAudio: { target: nextAudioSource, players: playback.players, expires: Date.now() + 1000 },
      }
    }
    return { ...playback }
  }

  if (nextAudioSource) {
    const player = playback.players.get(nextAudioSource)
    if (!player) return { ...playback }
    if (!tryPlayerOperation(() => player.setVolume(playback.volume))) {
      mutePlayerAndObserve(nextAudioSource, player, observed)
      return { ...playback, audioSource: null }
    }
    if (!tryPlayerOperation(() => player.setMuted(false))) {
      mutePlayerAndObserve(nextAudioSource, player, observed)
      return { ...playback, audioSource: null }
    }
  }

  return { ...playback, audioSource: nextAudioSource }
}

export function toggleAudioSource(playback: Playback, streamId: StreamId): Playback {
  const nextAudioSource = playback.audioSource === streamId ? null : streamId
  return setAudioSource(playback, nextAudioSource)
}

export function pausePlaybackExcept(playback: Playback, keepStreamId: StreamId | null): Playback {
  const remaining = new Set<StreamId>()
  for (const streamId of playback.playing) {
    if (streamId === keepStreamId) {
      remaining.add(streamId)
      continue
    }
    const player = playback.players.get(streamId)
    if (!player || !tryPlayerOperation(() => player.pause())) remaining.add(streamId)
  }
  return { ...playback, pendingAudio: undefined, playing: remaining }
}

export function pauseAllPlayback(playback: Playback): Playback {
  return pausePlaybackExcept(playback, null)
}

export function resetPlayback(playback: Playback): Playback {
  for (const player of playback.players.values()) {
    tryPlayerOperation(() => player.pause())
  }
  return {
    ...playback,
    pendingAudio: undefined,
    players: new Map(),
    playing: new Set(),
    audioSource: null,
  }
}

function readMuted(player: Player): boolean | null {
  if (!player.isMuted) return null
  try {
    const value = player.isMuted()
    return typeof value === 'boolean' ? value : null
  } catch {
    return null
  }
}

export function reconcileNativeAudio(
  playback: Playback,
  previousMuted: ReadonlyMap<StreamId, boolean> = new Map(),
): { playback: Playback; muted: Map<StreamId, boolean> } {
  const muted = new Map<StreamId, boolean>()
  const unmuted: StreamId[] = []
  const newlyUnmuted: StreamId[] = []

  for (const [streamId, player] of playback.players) {
    const isMuted = readMuted(player)
    if (isMuted === null) continue
    muted.set(streamId, isMuted)
    if (!isMuted) {
      unmuted.push(streamId)
      if (previousMuted.get(streamId) === true) newlyUnmuted.push(streamId)
    }
  }

  const pending = playback.pendingAudio
  if (pending) {
    const valid = pending.players === playback.players && Date.now() < pending.expires
    if (valid && muted.size === playback.players.size && unmuted.length === 0) {
      return { playback: setAudioSource(playback, pending.target), muted }
    }
    if (!valid || unmuted.some(id => id !== playback.audioSource)) {
      playback = { ...playback, pendingAudio: undefined }
    }
  }

  if (muted.size === 0) {
    // Without any readable state, keep the existing source as the only
    // allowed exception; with no source, force every player silent.
    mutePlayersExcept(playback, playback.audioSource, muted)
    return { playback, muted }
  }

  let nextAudioSource = playback.audioSource
  if (newlyUnmuted.length > 0) {
    nextAudioSource = newlyUnmuted.at(-1) ?? null
  } else if (nextAudioSource && muted.has(nextAudioSource)) {
    if (muted.get(nextAudioSource) === false) {
      nextAudioSource = unmuted.find(streamId => streamId !== nextAudioSource) ?? nextAudioSource
    } else {
      nextAudioSource = unmuted[0] ?? null
    }
  } else if (!nextAudioSource) {
    nextAudioSource = unmuted.at(-1) ?? null
  }

  if (nextAudioSource) {
    const othersMuted = mutePlayersExcept(playback, nextAudioSource, muted)
    if (othersMuted !== 'ok') {
      // Do not publish a new source until every other player accepted mute.
      // The selected player was already natively unmuted, so best-effort mute
      // it as well to avoid leaving two audible players after a failed handoff.
      if (nextAudioSource !== playback.audioSource) {
        const player = playback.players.get(nextAudioSource)
        if (player) mutePlayerAndObserve(nextAudioSource, player, muted)
      }
      return { playback, muted }
    }
  }

  return {
    playback: nextAudioSource === playback.audioSource
      ? playback
      : { ...playback, audioSource: nextAudioSource },
    muted,
  }
}

export function createGridStore(config: Configuration, volume = 100) {
  return createStore<{ config: Configuration; playback: Playback }>(() => ({
    config,
    playback: { players: new Map(), playing: new Set(), audioSource: null, volume: clampPlaybackVolume(volume) },
  }))
}
