import { SHARE_WORKSPACE_ID } from './share'
import { isValidConfiguration, type Language } from './storage'
import type { Configuration } from './store'

export const BACKUP_VERSION = 1 as const

export interface BackupPreferences {
  language: Language
  volume: number
  performanceWarningShown: boolean
}

export interface BackupFile {
  version: typeof BACKUP_VERSION
  activeId: string
  configurations: Configuration[]
  preferences: BackupPreferences
}

export type BackupParseError = 'malformed' | 'unknown-version' | 'invalid'

export type BackupParseResult =
  | { ok: true; value: BackupFile }
  | { ok: false; error: BackupParseError }

export interface MergedBackup {
  configurations: Configuration[]
  activeId: string
}

type RecordValue = Record<string, unknown>

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactKeys(value: RecordValue, keys: string[]): boolean {
  const actual = Object.keys(value).sort()
  const expected = [...keys].sort()
  return actual.length === expected.length && actual.every((key, index) => key === expected[index])
}

function hasRequiredAndAllowedKeys(
  value: RecordValue,
  required: string[],
  optional: string[] = [],
): boolean {
  const allowed = new Set([...required, ...optional])
  return required.every(key => Object.hasOwn(value, key))
    && Object.keys(value).every(key => allowed.has(key))
}

function isLanguage(value: unknown): value is Language {
  return value === 'zh-Hant' || value === 'en'
}

function isStrictConfiguration(value: unknown): value is Configuration {
  if (!isRecord(value) || !hasExactKeys(value, [
    'id',
    'layout',
    'name',
    'overflow',
    'primarySlot',
    'slots',
    'streams',
    'version',
  ])) return false
  if (!isRecord(value.layout) || !hasRequiredAndAllowedKeys(value.layout, ['columns', 'rows'], ['mode', 'variant'])) return false
  if (!isRecord(value.streams) || !Array.isArray(value.overflow)) return false

  for (const stream of Object.values(value.streams)) {
    if (!isRecord(stream) || !hasRequiredAndAllowedKeys(stream, ['id', 'videoId'], ['name'])) return false
  }
  for (const entry of value.overflow) {
    if (!isRecord(entry) || !hasExactKeys(entry, ['originalSlot', 'streamId'])) return false
  }

  return isValidConfiguration(value)
}

function validateBackup(value: unknown): value is BackupFile {
  if (!isRecord(value) || !hasExactKeys(value, ['activeId', 'configurations', 'preferences', 'version'])) return false
  if (value.version !== BACKUP_VERSION || typeof value.activeId !== 'string' || !Array.isArray(value.configurations)) return false
  if (value.configurations.length === 0 || !isRecord(value.preferences)) return false
  if (!hasExactKeys(value.preferences, ['language', 'performanceWarningShown', 'volume'])) return false

  const preferences = value.preferences
  if (!isLanguage(preferences.language)) return false
  if (
    typeof preferences.volume !== 'number'
    || !Number.isFinite(preferences.volume)
    || preferences.volume < 0
    || preferences.volume > 100
    || typeof preferences.performanceWarningShown !== 'boolean'
  ) return false

  const ids = new Set<string>()
  for (const configuration of value.configurations) {
    if (
      !isStrictConfiguration(configuration)
      || configuration.id === SHARE_WORKSPACE_ID
      || ids.has(configuration.id)
    ) return false
    ids.add(configuration.id)
  }
  return ids.has(value.activeId)
}

export function createBackupFile(
  configurations: Configuration[],
  activeId: string,
  preferences: BackupPreferences,
): BackupFile {
  const value: BackupFile = {
    version: BACKUP_VERSION,
    activeId,
    configurations,
    preferences,
  }
  if (!validateBackup(value)) throw new Error('cannot create invalid backup')
  return value
}

export function parseBackupText(text: string): BackupParseResult {
  try {
    const parsed: unknown = JSON.parse(text)
    if (!isRecord(parsed) || !Object.hasOwn(parsed, 'version')) return { ok: false, error: 'malformed' }
    if (parsed.version !== BACKUP_VERSION) return { ok: false, error: 'unknown-version' }
    return validateBackup(parsed)
      ? { ok: true, value: parsed }
      : { ok: false, error: 'invalid' }
  } catch {
    return { ok: false, error: 'malformed' }
  }
}

function cloneConfigurationWithId(configuration: Configuration, id: string): Configuration {
  return {
    ...configuration,
    id,
    layout: { ...configuration.layout },
    slots: [...configuration.slots],
    streams: Object.fromEntries(
      Object.entries(configuration.streams).map(([streamId, stream]) => [streamId, { ...stream }]),
    ),
    overflow: configuration.overflow.map(entry => ({ ...entry })),
  }
}

function nextImportedId(preferredId: string, usedIds: Set<string>): string {
  if (!usedIds.has(preferredId)) return preferredId

  let suffix = 1
  let candidate = `${preferredId}-imported`
  while (usedIds.has(candidate)) {
    suffix += 1
    candidate = `${preferredId}-imported-${suffix}`
  }
  return candidate
}

export function mergeBackup(
  existingConfigurations: Configuration[],
  existingActiveId: string,
  backup: BackupFile,
  reservedIds: ReadonlySet<string> = new Set(),
): MergedBackup {
  const usedIds = new Set([
    ...existingConfigurations.map(configuration => configuration.id),
    ...reservedIds,
  ])
  const importedIds = new Map<string, string>()
  const importedConfigurations = backup.configurations.map(configuration => {
    const id = nextImportedId(configuration.id, usedIds)
    usedIds.add(id)
    importedIds.set(configuration.id, id)
    return cloneConfigurationWithId(configuration, id)
  })

  return {
    configurations: [...existingConfigurations, ...importedConfigurations],
    activeId: importedIds.get(backup.activeId) ?? existingActiveId,
  }
}

