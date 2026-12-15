import { expect, test } from 'vitest'
import {
  configurationFromShare,
  encodeShareHash,
  MAX_SHARE_HASH_LENGTH,
  MAX_SHARE_NAME_LENGTH,
  parseShareHash,
  SHARE_HASH_PREFIX,
  type ShareSnapshot,
} from '../src/share'
import type { Configuration } from '../src/store'

function shareableConfiguration(): Configuration {
  return {
    version: 1,
    id: 'basketball',
    name: '球賽配置',
    layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
    slots: ['stream-first', null, 'stream-second', null],
    streams: {
      'stream-first': { id: 'stream-first', videoId: 'dQw4w9WgXcQ', name: '<b>主場</b>' },
      'stream-second': { id: 'stream-second', videoId: 'aaaaaaaaaaa', name: '客場' },
      'stream-overflow': { id: 'stream-overflow', videoId: 'bbbbbbbbbbb', name: '不分享的暫存路' },
    },
    primarySlot: 2,
    overflow: [{ streamId: 'stream-overflow', originalSlot: 4 }],
  }
}

function validSnapshot(): ShareSnapshot {
  return {
    version: 1,
    layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
    slots: [
      { videoId: 'dQw4w9WgXcQ', name: '第一路' },
      null,
      { videoId: 'aaaaaaaaaaa', name: '第二路' },
      null,
    ],
    primarySlot: 2,
  }
}

function encodeSnapshot(snapshot: ShareSnapshot): string {
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(snapshot))))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  return `#${SHARE_HASH_PREFIX}${encoded}`
}

test('分享 hash 只序列化可見影片、名稱、版面、主格與空格順序', () => {
  const hash = encodeShareHash(shareableConfiguration())
  expect(hash.startsWith(`#${SHARE_HASH_PREFIX}`)).toBe(true)

  const result = parseShareHash(hash)
  expect(result.kind).toBe('valid')
  if (result.kind !== 'valid') return

  expect(result.snapshot).toEqual({
    version: 1,
    layout: { rows: 2, columns: 2, mode: 'fixed', variant: 'grid' },
    slots: [
      { videoId: 'dQw4w9WgXcQ', name: '<b>主場</b>' },
      null,
      { videoId: 'aaaaaaaaaaa', name: '客場' },
      null,
    ],
    primarySlot: 2,
  })
  expect(JSON.stringify(result.snapshot)).not.toContain('volume')
  expect(JSON.stringify(result.snapshot)).not.toContain('audio')
  expect(JSON.stringify(result.snapshot)).not.toContain('overflow')
  expect(JSON.stringify(result.snapshot)).not.toContain('stream-overflow')
})

test('分享快照可重建串流識別，名稱保留為純文字資料', () => {
  const configuration = configurationFromShare(validSnapshot())

  expect(configuration.slots).toEqual([
    'stream-dQw4w9WgXcQ',
    null,
    'stream-aaaaaaaaaaa',
    null,
  ])
  expect(configuration.streams['stream-dQw4w9WgXcQ']?.name).toBe('第一路')
  expect(configuration.streams['stream-aaaaaaaaaaa']?.name).toBe('第二路')
  expect(configuration.overflow).toEqual([])
})

test('分享 hash 拒絕未知版本、非法 payload、超長輸入與超長名稱', () => {
  const hash = encodeShareHash(shareableConfiguration())
  expect(parseShareHash(hash.replace('/v1/', '/v2/'))).toEqual({
    kind: 'invalid',
    reason: 'unknown-version',
  })
  expect(parseShareHash(`${SHARE_HASH_PREFIX}not-base64`)).toEqual({
    kind: 'invalid',
    reason: 'malformed',
  })
  expect(parseShareHash(`#${'x'.repeat(MAX_SHARE_HASH_LENGTH + 1)}`)).toEqual({
    kind: 'invalid',
    reason: 'overlong',
  })

  const tooLongName = validSnapshot()
  tooLongName.slots[0] = { videoId: 'dQw4w9WgXcQ', name: 'x'.repeat(MAX_SHARE_NAME_LENGTH + 1) }
  expect(parseShareHash(encodeSnapshot(tooLongName))).toEqual({
    kind: 'invalid',
    reason: 'malformed',
  })

  const tooManySlots: ShareSnapshot = {
    ...validSnapshot(),
    layout: { rows: 3, columns: 3, mode: 'auto', variant: 'grid' },
    slots: Array.from({ length: 10 }, () => null),
    primarySlot: null,
  }
  expect(parseShareHash(encodeSnapshot(tooManySlots))).toEqual({
    kind: 'invalid',
    reason: 'malformed',
  })
})

test('非分享 hash 不影響一般入口', () => {
  expect(parseShareHash('')).toEqual({ kind: 'empty' })
  expect(parseShareHash('#settings')).toEqual({ kind: 'empty' })
  expect(parseShareHash('#share')).toEqual({ kind: 'invalid', reason: 'malformed' })
})

test('自動排列九路分享不計新增用空格，也不截斷第十路', () => {
  const snapshot: ShareSnapshot = {
    version: 1,
    layout: { rows: 3, columns: 3, mode: 'auto', variant: 'grid' },
    slots: Array.from({ length: 9 }, (_, i) => ({ videoId: String(i).padStart(11, '0'), name: String(i) })),
    primarySlot: null,
  }
  const config = configurationFromShare(snapshot)
  const result = parseShareHash(encodeShareHash(config))
  expect(result.kind === 'valid' && result.snapshot).toEqual(snapshot)
  config.slots.push('extra')
  config.streams.extra = { id: 'extra', videoId: 'aaaaaaaaaaa', name: '第十路' }
  expect(() => encodeShareHash(config)).toThrow(/slot limit/)
})
