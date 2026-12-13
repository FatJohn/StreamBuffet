import { vi } from 'vitest'
import type { CreatePlayer } from '../src/player'

export const createFakePlayer: CreatePlayer = (_videoId, events) => ({
  play: vi.fn(() => events.onState('playing')),
  pause: vi.fn(() => events.onState('paused')),
  setVolume: vi.fn(),
  setMuted: vi.fn(),
  destroy: vi.fn(),
})
