import { expect, test, vi } from 'vitest'
import {
  addStreamToConfig,
  changeLayout,
  createGridStore,
  getStreamCount,
  removeStreamAtSlot,
  type Configuration,
} from '../src/store'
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

function sixStreamConfig(mode: 'fixed' | 'auto' = 'fixed'): Configuration {
  const streams = Object.fromEntries(Array.from({ length: 6 }, (_, index) => {
    const id = `stream-${index}`
    return [id, { id, videoId: `video-${String(index).padStart(7, '0')}`, name: `第 ${index + 1} 路` }]
  }))
  return {
    id: 'grid', version: 1, name: '客廳',
    layout: { rows: 2, columns: 3, mode },
    slots: Object.keys(streams), streams,
    primarySlot: null, overflow: [],
  }
}

test('固定版面縮放時保留超額格位，放大後依原位置恢復', () => {
  const config = sixStreamConfig()
  const shrunk = changeLayout(config, { rows: 2, columns: 2, mode: 'fixed' })

  expect(shrunk.slots.slice(0, 4)).toEqual(config.slots.slice(0, 4))
  expect(shrunk.overflow).toEqual([
    { streamId: 'stream-4', originalSlot: 4 },
    { streamId: 'stream-5', originalSlot: 5 },
  ])
  expect(getStreamCount(shrunk)).toBe(6)

  const expanded = changeLayout(shrunk, { rows: 2, columns: 3, mode: 'fixed' })
  expect(expanded.slots.slice(0, 6)).toEqual(config.slots)
  expect(expanded.overflow).toEqual([])
})

test('固定六路不接受第七路，且拒絕時不改動配置', () => {
  const config = sixStreamConfig()
  const result = addStreamToConfig(config, 'new-video', '第七路')

  expect(result).toEqual({ config, changed: false, error: 'fixed-limit' })
})

test('縮小後新增串流不會覆蓋尚未恢復的原位置', () => {
  const full = sixStreamConfig()
  const five: Configuration = {
    ...full,
    slots: [...full.slots.slice(0, 5), null],
    streams: Object.fromEntries(Object.entries(full.streams).slice(0, 5)),
  }
  const shrunk = changeLayout(five, { rows: 2, columns: 2, mode: 'fixed' })
  const result = addStreamToConfig(shrunk, 'new-video', '第六路')

  expect(result.changed).toBe(true)
  if (result.changed) {
    expect(result.config.overflow).toEqual([
      { streamId: 'stream-4', originalSlot: 4 },
      { streamId: 'stream-new-video', originalSlot: 5 },
    ])
  }
})

test('自動排列可加入第七路並保留一次性效能提醒所需的數量訊號', () => {
  const config = sixStreamConfig('auto')
  const result = addStreamToConfig(config, 'new-video', '第七路')

  expect(result.changed).toBe(true)
  if (result.changed) {
    expect(getStreamCount(result.config)).toBe(7)
    expect(result.config.overflow).toEqual([])
  }
})

test('不同網址解析出的同一影片不會新增第二格', () => {
  const config: Configuration = {
    id: 'grid', version: 1, name: '客廳',
    layout: { rows: 2, columns: 2, mode: 'fixed' },
    slots: [null, null, null, null], streams: {},
    primarySlot: null, overflow: [],
  }
  const first = addStreamToConfig(config, 'dQw4w9WgXcQ', '第一格', 0)
  expect(first.changed).toBe(true)
  if (!first.changed) return

  const duplicate = addStreamToConfig(first.config, 'dQw4w9WgXcQ', '重複', 1)
  expect(duplicate).toEqual({ config: first.config, changed: false, error: 'duplicate' })
})

test('移除串流只清除指定格位與對應的保存項目', () => {
  const first = { id: 'stream-first', videoId: 'abcdefghijk', name: '第一路' }
  const second = { id: 'stream-second', videoId: 'lmnopqrstuv', name: '第二路' }
  const config: Configuration = {
    id: 'grid', version: 1, name: '客廳',
    layout: { rows: 1, columns: 2 },
    slots: [first.id, second.id], streams: { [first.id]: first, [second.id]: second },
    primarySlot: 0,
    overflow: [{ streamId: second.id, originalSlot: 3 }],
  }

  const result = removeStreamAtSlot(config, 0)

  expect(result.changed).toBe(true)
  if (!result.changed) return
  expect(result.config.slots).toEqual([null, second.id])
  expect(result.config.streams).toEqual({ [second.id]: second })
  expect(result.config.primarySlot).toBeNull()
  expect(result.config.overflow).toEqual([{ streamId: second.id, originalSlot: 3 }])
})
