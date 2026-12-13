import { expect, test, vi } from 'vitest'
import {
  createPlayerRegistry,
  isEmbeddingBlockedError,
  type Player,
} from '../src/player'

function trackedFactory(created: Array<{ videoId: string; player: Player }>) {
  return (videoId: string): Player => {
    const player: Player = {
      play: vi.fn(),
      pause: vi.fn(),
      setVolume: vi.fn(),
      setMuted: vi.fn(),
      destroy: vi.fn(),
    }
    created.push({ videoId, player })
    return player
  }
}

test('同一 stream id 的改名與換位不重建，替換只銷毀該串流', () => {
  const created: Array<{ videoId: string; player: Player }> = []
  const registry = createPlayerRegistry(trackedFactory(created))
  const events = { onState: vi.fn(), onError: vi.fn() }

  const first = registry.ensure('stream-first', 'abcdefghijk', events)
  expect(registry.ensure('stream-first', 'abcdefghijk', events)).toBe(first)
  expect(created).toHaveLength(1)

  const other = registry.ensure('stream-other', 'lmnopqrstuv', events)
  const replacement = registry.ensure('stream-first', 'mnopqrstuvw', events)

  expect(replacement).not.toBe(first)
  expect(first.destroy).toHaveBeenCalledTimes(1)
  expect(other.destroy).not.toHaveBeenCalled()
  expect(registry.get('stream-first')).toBe(replacement)
})

test('移除與過時 cleanup 不會銷毀另一個同 ID 的新實例', () => {
  const created: Array<{ videoId: string; player: Player }> = []
  const registry = createPlayerRegistry(trackedFactory(created))
  const events = { onState: vi.fn(), onError: vi.fn() }

  const oldPlayer = registry.ensure('stream-first', 'abcdefghijk', events)
  const newPlayer = registry.ensure('stream-first', 'mnopqrstuvw', events)
  registry.release('stream-first', oldPlayer)

  expect(newPlayer.destroy).not.toHaveBeenCalled()
  registry.release('stream-first', newPlayer)
  expect(newPlayer.destroy).toHaveBeenCalledTimes(1)
  expect(registry.get('stream-first')).toBeUndefined()
})

test('YouTube 101 與 150 錯誤被辨識為禁止嵌入', () => {
  expect(isEmbeddingBlockedError({ name: 'Error', message: 'blocked', code: 101 })).toBe(true)
  expect(isEmbeddingBlockedError({ name: 'Error', message: 'blocked', code: 150 })).toBe(true)
  expect(isEmbeddingBlockedError({ name: 'Error', message: 'failed', code: 100 })).toBe(false)
})
