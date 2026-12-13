import { createStore } from 'zustand/vanilla'
import type { Player } from './player'

export type StreamId = string
type SlotIndex = number
type Stream = { id: StreamId; videoId: string; name?: string }

export interface Configuration {
  version: 1
  id: string
  name: string
  layout: { rows: number; columns: number }
  slots: (StreamId | null)[]
  streams: Record<StreamId, Stream>
  primarySlot: SlotIndex | null
  overflow: { streamId: StreamId; originalSlot: SlotIndex }[]
}

interface Playback {
  players: Map<StreamId, Player>
  playing: Set<StreamId>
  audioSource: StreamId | null
}

export function createGridStore(config: Configuration) {
  return createStore<{ config: Configuration; playback: Playback }>(() => ({
    config,
    playback: { players: new Map(), playing: new Set(), audioSource: null },
  }))
}
