import { expect, test, vi } from 'vitest'
import {
  addStreamToConfig,
  changeLayout,
  createGridStore,
  getStreamCount,
  getPrimarySlot,
  removeStreamAtSlot,
  pauseAllPlayback,
  pausePlaybackExcept,
  reconcileNativeAudio,
  setAudioSource,
  setPlaybackVolume,
  swapSlots,
  setPrimarySlot,
  toggleAudioSource,
  type Configuration,
} from '../src/store'
import { createFakePlayer } from './fakePlayer'

function controlledPlayer(
  initialMuted: boolean,
  calls: string[],
  options: {
    throwOnMute?: boolean
    throwOnVolume?: boolean
    throwOnPause?: boolean
    throwOnReadMuted?: boolean
  } = {},
) {
  let muted = initialMuted
  return {
    player: {
      play: vi.fn(),
      pause: vi.fn(() => {
        if (options.throwOnPause) throw new Error('pause failed')
        calls.push('pause')
      }),
      setVolume: vi.fn((volume: number) => {
        if (options.throwOnVolume) throw new Error('volume failed')
        calls.push(`volume:${volume}`)
      }),
      setMuted: vi.fn((nextMuted: boolean) => {
        if (options.throwOnMute) throw new Error('mute failed')
        muted = nextMuted
        calls.push(`muted:${nextMuted}`)
      }),
      isMuted: vi.fn(() => {
        if (options.throwOnReadMuted) throw new Error('read muted failed')
        return muted
      }),
      destroy: vi.fn(),
    },
    get muted() {
      return muted
    },
  }
}

function muteOnlyPlayer(calls: string[]) {
  return {
    play: vi.fn(),
    pause: vi.fn(),
    setVolume: vi.fn(),
    setMuted: vi.fn((muted: boolean) => calls.push(`muted:${muted}`)),
    destroy: vi.fn(),
  }
}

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
      volume: 100,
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
    players: new Map(), playing: new Set(), audioSource: null, volume: 100,
  })
})

test('交換格位只交換位置，主格與串流識別跟著原串流', () => {
  const first = { id: 'stream-first', videoId: 'abcdefghijk', name: '第一路' }
  const second = { id: 'stream-second', videoId: 'lmnopqrstuv', name: '第二路' }
  const third = { id: 'stream-third', videoId: 'mnopqrstuvw', name: '第三路' }
  const config: Configuration = {
    id: 'grid', version: 1, name: '客廳',
    layout: { rows: 3, columns: 3, mode: 'fixed', variant: 'one-plus-five' },
    slots: [first.id, second.id, third.id, null, null, null],
    streams: { [first.id]: first, [second.id]: second, [third.id]: third },
    primarySlot: 0,
    overflow: [],
  }

  const selected = setPrimarySlot(config, 1)
  const swapped = swapSlots(selected, 1, 2)

  expect(getPrimarySlot(swapped)).toBe(2)
  expect(swapped.slots).toEqual([first.id, third.id, second.id, null, null, null])
  expect(swapped.streams[swapped.slots[2]!]!.videoId).toBe(second.videoId)
})

test('1+3 與 1+5 版面保留固定位置並把超額串流放入暫存', () => {
  const config = sixStreamConfig()
  const onePlusThree = changeLayout(config, {
    rows: 3,
    columns: 2,
    mode: 'fixed',
    variant: 'one-plus-three',
  })

  expect(onePlusThree.layout).toEqual({ rows: 3, columns: 2, mode: 'fixed', variant: 'one-plus-three' })
  expect(onePlusThree.slots.slice(0, 4)).toEqual(config.slots.slice(0, 4))
  expect(onePlusThree.overflow).toEqual([
    { streamId: 'stream-4', originalSlot: 4 },
    { streamId: 'stream-5', originalSlot: 5 },
  ])

  const onePlusFive = changeLayout(onePlusThree, {
    rows: 3,
    columns: 3,
    mode: 'fixed',
    variant: 'one-plus-five',
  })

  expect(onePlusFive.slots.slice(0, 6)).toEqual(config.slots)
  expect(onePlusFive.overflow).toEqual([])
})

test('切換音源先靜音舊格、套用全域音量再解除新格；重按會全靜音', () => {
  const calls: string[] = []
  const first = controlledPlayer(false, calls)
  const second = controlledPlayer(true, calls)
  const playback = {
    players: new Map([
      ['stream-first', first.player],
      ['stream-second', second.player],
    ]),
    playing: new Set<string>(),
    audioSource: 'stream-first',
    volume: 65,
  }

  const switched = toggleAudioSource(playback, 'stream-second')

  expect(switched.audioSource).toBe('stream-second')
  expect(calls).toEqual(['muted:true', 'volume:65', 'muted:false'])
  expect(first.muted).toBe(true)
  expect(second.muted).toBe(false)

  const muted = toggleAudioSource(switched, 'stream-second')
  expect(muted.audioSource).toBeNull()
  expect(second.muted).toBe(true)
})

test('全域音量套用所有播放器，全部暫停涵蓋所有播放中格子', () => {
  const calls: string[] = []
  const first = controlledPlayer(true, calls)
  const second = controlledPlayer(true, calls)
  const playback = {
    players: new Map([
      ['stream-first', first.player],
      ['stream-second', second.player],
    ]),
    playing: new Set(['stream-first', 'stream-second']),
    audioSource: null,
    volume: 100,
  }

  const withVolume = setPlaybackVolume(playback, 37)
  expect(withVolume.volume).toBe(37)
  expect(calls).toEqual(['volume:37', 'volume:37'])

  const paused = pauseAllPlayback(withVolume)
  expect(paused.playing).toEqual(new Set())
  expect(calls.slice(-2)).toEqual(['pause', 'pause'])
})

test('單格全螢幕只暫停其他播放中格子，原本暫停與目標格不會播放', () => {
  const calls: string[] = []
  const first = controlledPlayer(true, calls)
  const target = controlledPlayer(false, calls)
  const paused = controlledPlayer(true, calls)
  const playback = {
    players: new Map([
      ['stream-first', first.player],
      ['stream-target', target.player],
      ['stream-paused', paused.player],
    ]),
    playing: new Set(['stream-first', 'stream-target']),
    audioSource: 'stream-first',
    volume: 100,
  }

  const focused = pausePlaybackExcept(playback, 'stream-target')

  expect(focused.playing).toEqual(new Set(['stream-target']))
  expect(first.player.pause).toHaveBeenCalledTimes(1)
  expect(target.player.pause).not.toHaveBeenCalled()
  expect(paused.player.pause).not.toHaveBeenCalled()
})

test('單格全螢幕有既有音源時切到目標，原先全靜音時維持全靜音', () => {
  const calls: string[] = []
  const first = controlledPlayer(false, calls)
  const target = controlledPlayer(true, calls)
  const playback = {
    players: new Map([
      ['stream-first', first.player],
      ['stream-target', target.player],
    ]),
    playing: new Set<string>(),
    audioSource: 'stream-first',
    volume: 100,
  }

  const focused = setAudioSource(playback, 'stream-target')
  expect(focused.audioSource).toBe('stream-target')
  expect(first.muted).toBe(true)
  expect(target.muted).toBe(false)

  const muted = setAudioSource({ ...focused, audioSource: null }, null)
  expect(muted.audioSource).toBeNull()
  expect(first.muted).toBe(true)
  expect(target.muted).toBe(true)
})

test('播放器控制失敗時仍繼續其他格，並保留未暫停的格子', () => {
  const calls: string[] = []
  const volumeFailure = controlledPlayer(true, calls, { throwOnVolume: true })
  const healthy = controlledPlayer(true, calls)
  const playback = {
    players: new Map([
      ['stream-failure', volumeFailure.player],
      ['stream-healthy', healthy.player],
    ]),
    playing: new Set(['stream-failure', 'stream-healthy']),
    audioSource: null,
    volume: 100,
  }

  setPlaybackVolume(playback, 37)
  expect(healthy.player.setVolume).toHaveBeenCalledWith(37)

  const pauseFailure = controlledPlayer(true, calls, { throwOnPause: true })
  const pauseHealthy = controlledPlayer(true, calls)
  const paused = pauseAllPlayback({
    ...playback,
    players: new Map([
      ['stream-failure', pauseFailure.player],
      ['stream-healthy', pauseHealthy.player],
    ]),
  })
  expect(pauseFailure.player.pause).toHaveBeenCalled()
  expect(pauseHealthy.player.pause).toHaveBeenCalled()
  expect(paused.playing).toEqual(new Set(['stream-failure']))
})

test('舊格靜音狀態不可讀時不提交原生或網站選取的新音源', () => {
  const calls: string[] = []
  const first = controlledPlayer(false, calls, { throwOnReadMuted: true })
  const second = controlledPlayer(false, calls)
  const playback = {
    players: new Map([
      ['stream-first', first.player],
      ['stream-second', second.player],
    ]),
    playing: new Set<string>(),
    audioSource: 'stream-first',
    volume: 100,
  }

  const result = reconcileNativeAudio(playback, new Map([
    ['stream-first', false],
    ['stream-second', true],
  ]))

  expect(result.playback.audioSource).toBe('stream-first')
  expect(first.player.setMuted).toHaveBeenCalledWith(true)
  expect(second.muted).toBe(true)

  const selected = setAudioSource(playback, 'stream-second')
  expect(selected.audioSource).toBe('stream-first')
  expect(second.player.setMuted).not.toHaveBeenCalledWith(false)
  expect(selected.pendingAudio).toBeUndefined()
})

test('所有播放器都無法讀取靜音狀態時仍保守地維持唯一音源或全靜音', () => {
  const calls: string[] = []
  const first = muteOnlyPlayer(calls)
  const second = muteOnlyPlayer(calls)
  const playback = {
    players: new Map([
      ['stream-first', first],
      ['stream-second', second],
    ]),
    playing: new Set<string>(),
    audioSource: 'stream-first',
    volume: 100,
  }

  const existingSource = reconcileNativeAudio(playback)
  expect(existingSource.playback.audioSource).toBe('stream-first')
  expect(first.setMuted).not.toHaveBeenCalled()
  expect(second.setMuted).toHaveBeenCalledWith(true)

  first.setMuted.mockClear()
  second.setMuted.mockClear()
  const noSource = reconcileNativeAudio({ ...playback, audioSource: null })
  expect(noSource.playback.audioSource).toBeNull()
  expect(first.setMuted).toHaveBeenCalledWith(true)
  expect(second.setMuted).toHaveBeenCalledWith(true)
})

test('舊音源無法靜音時不解除新音源', () => {
  const calls: string[] = []
  const first = controlledPlayer(false, calls, { throwOnMute: true })
  const second = controlledPlayer(true, calls)
  const playback = {
    players: new Map([
      ['stream-first', first.player],
      ['stream-second', second.player],
    ]),
    playing: new Set<string>(),
    audioSource: 'stream-first',
    volume: 100,
  }

  const result = toggleAudioSource(playback, 'stream-second')

  expect(result.audioSource).toBe('stream-first')
  expect(result.pendingAudio).toBeUndefined()
  expect(first.player.setMuted).toHaveBeenCalledWith(true)
  expect(second.player.setMuted).not.toHaveBeenCalledWith(false)
})

test('中途一格靜音失敗仍繼續嘗試其餘格子', () => {
  const calls: string[] = []
  const first = controlledPlayer(false, calls, { throwOnMute: true })
  const second = controlledPlayer(true, calls)
  const third = controlledPlayer(false, calls)
  const playback = {
    players: new Map([
      ['stream-first', first.player],
      ['stream-second', second.player],
      ['stream-third', third.player],
    ]),
    playing: new Set<string>(),
    audioSource: 'stream-first',
    volume: 100,
  }

  const result = toggleAudioSource(playback, 'stream-second')

  expect(result.audioSource).toBe('stream-first')
  expect(third.player.setMuted).toHaveBeenCalledWith(true)
  expect(second.player.setMuted).not.toHaveBeenCalledWith(false)
})

test('新音源解除靜音失敗時不提交新音源', () => {
  const calls: string[] = []
  const first = controlledPlayer(false, calls)
  const second = controlledPlayer(true, calls, { throwOnMute: true })
  const playback = {
    players: new Map([
      ['stream-first', first.player],
      ['stream-second', second.player],
    ]),
    playing: new Set<string>(),
    audioSource: 'stream-first',
    volume: 100,
  }

  const result = toggleAudioSource(playback, 'stream-second')

  expect(result.audioSource).toBeNull()
  expect(second.player.setMuted).toHaveBeenCalledWith(false)
  expect(first.muted).toBe(true)
})

test('原生解除靜音後下一次檢查會選新格並靜音舊格', () => {
  const calls: string[] = []
  const first = controlledPlayer(false, calls)
  const second = controlledPlayer(false, calls)
  const playback = {
    players: new Map([
      ['stream-first', first.player],
      ['stream-second', second.player],
    ]),
    playing: new Set<string>(),
    audioSource: 'stream-first',
    volume: 100,
  }

  const result = reconcileNativeAudio(playback, new Map([
    ['stream-first', false],
    ['stream-second', true],
  ]))

  expect(result.playback.audioSource).toBe('stream-second')
  expect(first.muted).toBe(true)
  expect(second.muted).toBe(false)
  expect(result.muted).toEqual(new Map([
    ['stream-first', true],
    ['stream-second', false],
  ]))
})

test('沒有既有音源時同次檢查看到多格解除靜音仍只保留最後一格', () => {
  const calls: string[] = []
  const first = controlledPlayer(false, calls)
  const second = controlledPlayer(false, calls)
  const playback = {
    players: new Map([
      ['stream-first', first.player],
      ['stream-second', second.player],
    ]),
    playing: new Set<string>(),
    audioSource: null,
    volume: 100,
  }

  const result = reconcileNativeAudio(playback, new Map([
    ['stream-first', true],
    ['stream-second', true],
  ]))

  expect(result.playback.audioSource).toBe('stream-second')
  expect(first.muted).toBe(true)
  expect(second.muted).toBe(false)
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

test.each(['confirmed', 'paused', 'replaced', 'expired', 'cancelled', 'unreadable'])(
  '舊格延遲回報靜音時的音源交接 %s',
  scenario => {
    const first = controlledPlayer(false, []).player
    const second = controlledPlayer(true, []).player
    first.setMuted.mockImplementation(() => {})
    const initial = {
      players: new Map([['a', first], ['b', second]]),
      playing: new Set(['a', 'b']),
      audioSource: 'a',
      volume: 50,
    }
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
    try {
      let next = setAudioSource(initial, 'b')
      next = reconcileNativeAudio(next).playback
      expect(second.setMuted).not.toHaveBeenCalledWith(false)
      if (scenario === 'paused') next = pauseAllPlayback(next)
      if (scenario === 'replaced') next = { ...next, players: new Map(next.players) }
      if (scenario === 'expired') clock.mockReturnValue(5000)
      if (scenario === 'cancelled') next = setAudioSource(next, null)
      first.isMuted.mockReturnValue(true)
      if (scenario === 'unreadable') first.isMuted.mockImplementation(() => { throw Error('no response') })
      const result = reconcileNativeAudio(next)
      if (scenario === 'confirmed') {
        expect(result.playback.audioSource).toBe('b')
        expect(second.setMuted).toHaveBeenCalledWith(false)
      } else {
        expect(second.setMuted).not.toHaveBeenCalledWith(false)
      }
    } finally {
      clock.mockRestore()
    }
  },
)
