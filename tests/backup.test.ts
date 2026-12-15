import { expect, test } from 'vitest'
import {
  BACKUP_VERSION,
  createBackupFile,
  mergeBackup,
  parseBackupText,
  type BackupFile,
} from '../src/backup'
import type { Configuration } from '../src/store'

function configuration(id: string, name: string, videoId = 'dQw4w9WgXcQ'): Configuration {
  return {
    version: 1,
    id,
    name,
    layout: { rows: 3, columns: 2, mode: 'fixed', variant: 'one-plus-three' },
    slots: ['stream-first', null, null, null, null, null],
    streams: {
      'stream-first': { id: 'stream-first', videoId, name: '第一路' },
      'stream-overflow': { id: 'stream-overflow', videoId: 'aaaaaaaaaaa', name: '暫存路' },
    },
    primarySlot: 0,
    overflow: [{ streamId: 'stream-overflow', originalSlot: 4 }],
  }
}

function backupFile(): BackupFile {
  return createBackupFile(
    [configuration('default', '球賽配置')],
    'default',
    { language: 'en', volume: 42, performanceWarningShown: true },
  )
}

test('備份 JSON round-trip 保留配置資料與偏好，但不含 revision 或 consent', () => {
  const backup = backupFile()
  const serialized = JSON.stringify(backup)
  const parsed = parseBackupText(serialized)

  expect(backup.version).toBe(BACKUP_VERSION)
  expect(serialized).not.toContain('revision')
  expect(serialized).not.toContain('consent')
  expect(parsed).toEqual({ ok: true, value: backup })
})

test('備份拒絕損壞 JSON、未知版本與非法影片 ID', () => {
  const backup = backupFile()
  expect(parseBackupText('{not-json')).toEqual({ ok: false, error: 'malformed' })
  expect(parseBackupText(JSON.stringify({ ...backup, version: 2 }))).toEqual({
    ok: false,
    error: 'unknown-version',
  })

  const invalid = structuredClone(backup)
  invalid.configurations[0]!.streams['stream-first']!.videoId = 'bad-video'
  expect(parseBackupText(JSON.stringify(invalid))).toEqual({ ok: false, error: 'invalid' })

  const duplicateVideo = structuredClone(backup)
  duplicateVideo.configurations[0]!.streams['stream-overflow']!.videoId = 'dQw4w9WgXcQ'
  expect(parseBackupText(JSON.stringify(duplicateVideo))).toEqual({ ok: false, error: 'invalid' })

  const empty = structuredClone(backup)
  empty.configurations[0]!.slots = [null, null, null, null, null, null]
  empty.configurations[0]!.streams = {}
  empty.configurations[0]!.primarySlot = null
  empty.configurations[0]!.overflow = []
  expect(parseBackupText(JSON.stringify(empty))).toEqual({ ok: true, value: empty })

  const inheritedStreamKey = structuredClone(backup)
  inheritedStreamKey.configurations[0]!.slots[0] = 'constructor'
  expect(parseBackupText(JSON.stringify(inheritedStreamKey))).toEqual({ ok: false, error: 'invalid' })

  const unknownConfigurationKey = structuredClone(backup)
  ;(unknownConfigurationKey.configurations[0] as Configuration & { unexpected?: boolean }).unexpected = true
  expect(parseBackupText(JSON.stringify(unknownConfigurationKey))).toEqual({ ok: false, error: 'invalid' })

  const unknownLayoutKey = structuredClone(backup)
  ;(unknownLayoutKey.configurations[0]!.layout as Configuration['layout'] & { unexpected?: boolean }).unexpected = true
  expect(parseBackupText(JSON.stringify(unknownLayoutKey))).toEqual({ ok: false, error: 'invalid' })

  const unknownStreamKey = structuredClone(backup)
  ;(unknownStreamKey.configurations[0]!.streams['stream-first'] as Configuration['streams'][string] & { unexpected?: boolean }).unexpected = true
  expect(parseBackupText(JSON.stringify(unknownStreamKey))).toEqual({ ok: false, error: 'invalid' })

  const unknownOverflowKey = structuredClone(backup)
  ;(unknownOverflowKey.configurations[0]!.overflow[0] as Configuration['overflow'][number] & { unexpected?: boolean }).unexpected = true
  expect(parseBackupText(JSON.stringify(unknownOverflowKey))).toEqual({ ok: false, error: 'invalid' })
})

test('匯入以唯一 ID 合併，同名配置與空格、主格、暫存均保留', () => {
  const backup = backupFile()
  const existing = configuration('default', '球賽配置', 'bbbbbbbbbbb')
  const merged = mergeBackup([existing], 'default', backup)

  expect(merged.activeId).toBe('default-imported')
  expect(merged.configurations.map(item => item.name)).toEqual(['球賽配置', '球賽配置'])
  expect(merged.configurations[0]).toEqual(existing)
  expect(merged.configurations[1]).toMatchObject({
    id: 'default-imported',
    slots: ['stream-first', null, null, null, null, null],
    primarySlot: 0,
    overflow: [{ streamId: 'stream-overflow', originalSlot: 4 }],
  })
})

