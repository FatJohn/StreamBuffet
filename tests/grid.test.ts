import { expect, test, vi } from 'vitest'
import { createGridStore, type Configuration } from '../src/store'
import { createFakePlayer } from './fakePlayer'

test('換位保留串流實例，重開配置不帶入播放狀態', () => {
  const stream = { id: 'stream-a', videoId: 'abcdefghijk' }
  const config: Configuration = {
    id: 'grid', version: 1, name: '客廳',
    layout: { rows: 1, columns: 2 },
    slots: [stream.id, null], streams: { [stream.id]: stream },
    primarySlot: null, overflow: [],
  }
  const grid = createGridStore(config)
  const onState = vi.fn()
  const player = createFakePlayer(stream.videoId, { onState, onError: vi.fn() })
  player.play()
  grid.setState({
    playback: {
      players: new Map([[stream.id, player]]),
      playing: new Set([stream.id]),
      audioSource: stream.id,
    },
  })

  const moved = { ...config, slots: [null, stream.id] }
  const expected = structuredClone(moved)
  grid.setState({ config: moved })
  const { config: saved, playback } = grid.getState()
  expect(playback.players.get(saved.slots[1]!)).toBe(player)
  player.pause()
  expect(onState.mock.calls).toEqual([['playing'], ['paused']])
  expect(JSON.parse(JSON.stringify(saved))).toEqual(expected)
  expect(createGridStore(saved).getState().playback).toEqual({
    players: new Map(), playing: new Set(), audioSource: null,
  })
})
