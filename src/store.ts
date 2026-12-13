import { createStore } from 'zustand/vanilla'
import type { Player } from './player'

export type StreamId = string
export type SlotIndex = number
export type LayoutMode = 'fixed' | 'auto'
export type Stream = { id: StreamId; videoId: string; name?: string }

export const MAX_FIXED_STREAMS = 6
export const MAX_LAYOUT_DIMENSION = 3

export type Layout = { rows: number; columns: number; mode?: LayoutMode }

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

export function getLayoutCapacity(layout: Layout): number {
  return clampDimension(layout.rows) * clampDimension(layout.columns)
}

export function getGridSlotCount(config: Configuration): number {
  if (getLayoutMode(config.layout) === 'fixed') return getLayoutCapacity(config.layout)
  return Math.max(1, config.slots.length, Object.keys(config.streams).length + 1)
}

export function getStreamCount(config: Configuration): number {
  return Object.keys(config.streams).length
}

function streamIdsInOrder(config: Configuration): StreamId[] {
  const ids: StreamId[] = []
  const seen = new Set<StreamId>()

  for (const streamId of config.slots) {
    if (streamId && config.streams[streamId] && !seen.has(streamId)) {
      ids.push(streamId)
      seen.add(streamId)
    }
  }

  for (const entry of [...config.overflow].sort((a, b) => a.originalSlot - b.originalSlot)) {
    if (config.streams[entry.streamId] && !seen.has(entry.streamId)) {
      ids.push(entry.streamId)
      seen.add(entry.streamId)
    }
  }

  for (const streamId of Object.keys(config.streams)) {
    if (!seen.has(streamId)) ids.push(streamId)
  }

  return ids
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
  const capacity = mode === 'fixed' ? Math.min(getLayoutCapacity(layout), MAX_FIXED_STREAMS) : Infinity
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

export function changeLayout(
  config: Configuration,
  layout: { rows: number; columns: number; mode: LayoutMode },
): Configuration {
  const nextLayout: Layout = {
    rows: clampDimension(layout.rows),
    columns: clampDimension(layout.columns),
    mode: layout.mode,
  }
  const nextSlots = [...config.slots]
  const knownOverflow = new Map(config.overflow.map(entry => [entry.streamId, entry.originalSlot]))
  const capacity = nextLayout.mode === 'fixed'
    ? Math.min(getLayoutCapacity(nextLayout), MAX_FIXED_STREAMS)
    : Infinity

  for (let index = 0; index < nextSlots.length; index += 1) {
    const streamId = nextSlots[index]
    if (streamId && nextLayout.mode === 'fixed' && index >= capacity) {
      nextSlots[index] = null
      knownOverflow.set(streamId, index)
    }
  }

  const orderedOverflow = [...knownOverflow.entries()].sort((a, b) => a[1] - b[1])
  for (const [streamId, originalSlot] of orderedOverflow) {
    if (!config.streams[streamId]) continue
    const target = nextLayout.mode === 'auto' ? originalSlot : originalSlot
    if (target < capacity && nextSlots[target] === null) {
      nextSlots[target] = streamId
      knownOverflow.delete(streamId)
    } else if (nextLayout.mode === 'auto') {
      const appendAt = nextSlots.length
      nextSlots.push(streamId)
      knownOverflow.delete(streamId)
      knownOverflow.set(streamId, appendAt)
    }
  }

  for (const streamId of streamIdsInOrder({ ...config, slots: nextSlots, overflow: [] })) {
    if (nextSlots.includes(streamId)) continue
    if (nextLayout.mode === 'fixed') {
      knownOverflow.set(streamId, knownOverflow.get(streamId) ?? nextSlots.length)
      nextSlots.push(null)
    } else {
      nextSlots.push(streamId)
    }
  }

  const normalized = withOverflow(nextSlots, config.streams, nextLayout)
  const overflow = [...knownOverflow.entries()]
    .filter(([streamId]) => normalized.slots.includes(streamId) === false)
    .map(([streamId, originalSlot]) => ({ streamId, originalSlot }))

  return {
    ...config,
    layout: nextLayout,
    slots: normalized.slots,
    overflow: [...normalized.overflow, ...overflow]
      .filter((entry, index, entries) => entries.findIndex(item => item.streamId === entry.streamId) === index)
      .sort((a, b) => a.originalSlot - b.originalSlot),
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

function mutePlayerAndObserve(
  streamId: StreamId,
  player: Player,
  observed: Map<StreamId, boolean>,
): boolean {
  const before = readMuted(player)
  if (before === true) {
    observed.set(streamId, true)
    return true
  }

  if (!tryPlayerOperation(() => player.setMuted(true))) {
    if (before === false) observed.set(streamId, false)
    else observed.delete(streamId)
    return false
  }

  const after = readMuted(player)
  if (after === null) observed.delete(streamId)
  else observed.set(streamId, after)
  return after !== false
}

function mutePlayersExcept(
  playback: Playback,
  exceptStreamId: StreamId | null,
  observed: Map<StreamId, boolean>,
): boolean {
  let allMuted = true
  for (const [streamId, player] of playback.players) {
    if (streamId === exceptStreamId) continue
    if (!mutePlayerAndObserve(streamId, player, observed)) allMuted = false
  }
  return allMuted
}

export function setAudioSource(playback: Playback, streamId: StreamId | null): Playback {
  const nextAudioSource = streamId && playback.players.has(streamId) ? streamId : null
  const observed = new Map<StreamId, boolean>()
  const othersMuted = mutePlayersExcept(playback, nextAudioSource, observed)

  if (!othersMuted) {
    // A newly selected native source may already be audible. Mute it too when
    // the hand-off cannot be made safe, but keep the previous state uncommitted.
    if (nextAudioSource && nextAudioSource !== playback.audioSource) {
      const player = playback.players.get(nextAudioSource)
      if (player) mutePlayerAndObserve(nextAudioSource, player, observed)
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
  return { ...playback, playing: remaining }
}

export function pauseAllPlayback(playback: Playback): Playback {
  return pausePlaybackExcept(playback, null)
}

function readMuted(player: Player): boolean | null {
  if (!player.isMuted) return null
  try {
    return player.isMuted()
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
    if (!othersMuted) {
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

export function createGridStore(config: Configuration) {
  return createStore<{ config: Configuration; playback: Playback }>(() => ({
    config,
    playback: { players: new Map(), playing: new Set(), audioSource: null, volume: 100 },
  }))
}
