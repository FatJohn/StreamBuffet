import { createRoot } from 'react-dom/client'
import { closestCenter, DndContext, pointerWithin, useDraggable, useDroppable, type CollisionDetection, type DragEndEvent } from '@dnd-kit/core'
import {
  Crown,
  GripVertical,
  LayoutGrid,
  Maximize,
  Maximize2,
  Pause,
  Pencil,
  Plus,
  Settings2,
  Share2,
  Volume2,
  VolumeX,
} from 'lucide-react'
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { useStore } from 'zustand'
import {
  addStreamToConfig,
  changeLayout,
  getGridSlotCount,
  getLayoutMode,
  getLayoutVariant,
  getPrimarySlot,
  getStreamCount,
  MAX_FIXED_STREAMS,
  pauseAllPlayback,
  pausePlaybackExcept,
  reconcileNativeAudio,
  resetPlayback,
  removeStreamAtSlot,
  setAudioSource,
  setPrimarySlot,
  setPlaybackVolume,
  type Configuration,
  type LayoutMode,
  type LayoutVariant,
  toggleAudioSource,
  swapSlots,
  updateStreamAtSlot,
} from './store'
import { canonicalYouTubeUrl, parseYouTubeUrl } from './youtube'
import { createGridStore } from './store'
import {
  createPlayerRegistry,
  createYouTubePlayer,
  isEmbeddingBlockedError,
  type Player,
  type PlaybackState,
  type PlayerError,
} from './player'
import {
  clearStoredShareWorkspace,
  readStoredConsent,
  readStoredConfigurations,
  readStoredPreferences,
  readStoredShareWorkspace,
  writeStoredConsent,
  writeStoredConfigurations,
  writeStoredLanguage,
  writeStoredPreferences,
  writeStoredShareWorkspace,
  type ConsentState,
  type Language,
  type StoredConfigurations,
  type StoredShareWorkspace,
} from './storage'
import {
  configurationFromShare,
  encodeShareHash,
  parseShareHash,
  SHARE_WORKSPACE_ID,
  SHARE_WORKSPACE_NAME,
} from './share'
import './i18n'
import './style.css'

type Draft = { url: string; name: string }
type StorageNotice = 'language' | 'consent' | 'workspace-read' | 'workspace-write' | 'workspace-conflict' | 'share-read' | 'share-write'
type FullscreenTarget = 'grid' | { kind: 'stream'; streamId: string } | null
type FullscreenNotice = 'resume' | 'exit-failure' | null
type ConfigurationPersistenceResult = 'saved' | 'memory-only' | 'conflict'
type ConfigurationLockManager = {
  request<T>(name: string, callback: () => T | PromiseLike<T>): Promise<T>
}

const DEFAULT_CONFIGURATION_NAME = '預設配置'

function createDefaultConfiguration(): Configuration {
  return {
    version: 1,
    id: 'default',
    name: DEFAULT_CONFIGURATION_NAME,
    layout: { rows: 2, columns: 2, mode: 'fixed' },
    slots: [null, null, null, null],
    streams: {},
    primarySlot: null,
    overflow: [],
  }
}

function createBlankConfiguration(id: string, name: string): Configuration {
  return {
    ...createDefaultConfiguration(),
    id,
    name,
  }
}

function cloneConfiguration(config: Configuration, id: string, name: string): Configuration {
  return {
    ...config,
    id,
    name,
    layout: { ...config.layout },
    slots: [...config.slots],
    streams: Object.fromEntries(
      Object.entries(config.streams).map(([streamId, stream]) => [streamId, { ...stream }]),
    ),
    overflow: config.overflow.map(entry => ({ ...entry })),
  }
}

function nextConfigurationId(configurations: Configuration[]): string {
  let index = 1
  while (configurations.some(configuration => configuration.id === `configuration-${index}`)) index += 1
  return `configuration-${index}`
}

function configurationLabel(config: Configuration, t: (key: string) => string): string {
  if (config.id === SHARE_WORKSPACE_ID) return t('workspace.sharedWorkspace')
  return config.id === 'default' && config.name === DEFAULT_CONFIGURATION_NAME
    ? t('workspace.defaultName')
    : config.name
}

const storedConfigurations = readStoredConfigurations()
const storedPreferences = readStoredPreferences()
const fallbackConfiguration = createDefaultConfiguration()
const localConfigurations = storedConfigurations.value?.configurations ?? [fallbackConfiguration]
const localConfiguration = storedConfigurations.value
  ? localConfigurations.find(configuration => configuration.id === storedConfigurations.value?.activeId)
    ?? localConfigurations[0]
    ?? fallbackConfiguration
  : fallbackConfiguration
const initialConfigurationRevision = storedConfigurations.value?.revision ?? 0
const initialShareHash = typeof window === 'undefined' ? { kind: 'empty' as const } : parseShareHash(window.location.hash)
const storedShareWorkspace = initialShareHash.kind === 'valid'
  ? readStoredShareWorkspace(initialShareHash.hash)
  : { value: null as null, error: undefined }
const initialShareConfiguration = initialShareHash.kind === 'valid'
  ? storedShareWorkspace.value?.configuration
    ?? configurationFromShare(initialShareHash.snapshot, SHARE_WORKSPACE_ID, SHARE_WORKSPACE_NAME)
  : null
const initialShareWorkspace = initialShareHash.kind === 'valid' && initialShareConfiguration
  ? { hash: initialShareHash.hash, configuration: initialShareConfiguration }
  : null
const initialConfigurations = initialShareConfiguration
  ? [initialShareConfiguration, ...localConfigurations]
  : localConfigurations
const initialConfiguration = initialShareConfiguration ?? localConfiguration
const initialStorageNotice: StorageNotice | null = storedShareWorkspace.error
  ? 'share-read'
  : storedConfigurations.error || storedPreferences.error
    ? 'workspace-read'
    : null
const initialShareInputInvalid = initialShareHash.kind === 'invalid'

const grid = createGridStore(initialConfiguration, storedPreferences.value?.volume ?? 100)

type StreamFullscreenSession = {
  streamId: string
  priorPlaying: Set<string>
  priorAudioSource: string | null
  active: boolean
}

function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.matches('input, textarea, select') || target.isContentEditable
}

function slotIndexFromTarget(target: EventTarget | null): number | null {
  if (!(target instanceof Element)) return null
  const slot = target.closest<HTMLElement>('[data-slot-index]')
  const value = slot?.dataset.slotIndex
  if (value === undefined) return null
  const index = Number(value)
  return Number.isInteger(index) ? index : null
}

function linkFromTransfer(transfer: DataTransfer): string {
  const values = [transfer.getData('text/uri-list'), transfer.getData('text/plain')]
  for (const value of values) {
    const candidate = value
      .split(/\r?\n/)
      .map(line => line.trim())
      .find(line => line && !line.startsWith('#'))
    if (candidate) return candidate
  }
  return ''
}

function createDraft(config: Configuration, slotIndex: number): Draft {
  const streamId = config.slots[slotIndex]
  const stream = streamId ? config.streams[streamId] : undefined
  return {
    url: stream ? canonicalYouTubeUrl(stream.videoId) : '',
    name: stream?.name ?? '',
  }
}

function activeLanguage(language: string | undefined): Language {
  return language === 'en' ? 'en' : 'zh-Hant'
}

function getConfigurationLockManager(): ConfigurationLockManager | null {
  if (typeof navigator === 'undefined') return null
  return (navigator as { locks?: ConfigurationLockManager }).locks ?? null
}

function LanguageControl({ onStorageFailure }: { onStorageFailure: (notice: StorageNotice) => void }) {
  const { t, i18n } = useTranslation()
  const language = activeLanguage(i18n.resolvedLanguage ?? i18n.language)

  async function changeLanguage(nextLanguage: Language) {
    try {
      await i18n.changeLanguage(nextLanguage)
      if (!writeStoredLanguage(nextLanguage)) onStorageFailure('language')
    } catch {
      onStorageFailure('language')
    }
  }

  return (
    <label className="language-control">
      <span>{t('language.label')}</span>
      <select
        aria-label={t('language.label')}
        data-testid="language-select"
        value={language}
        onChange={event => void changeLanguage(event.target.value as Language)}
      >
        <option value="zh-Hant">{t('language.chinese')}</option>
        <option value="en">{t('language.english')}</option>
      </select>
    </label>
  )
}

function PolicyDocument() {
  const { t } = useTranslation()

  return (
    <article className="policy-document" data-testid="policy-document">
      <section>
        <h2>{t('policy.termsTitle')}</h2>
        <p>
          {t('policy.termsBeforeLink')}{' '}
          <a href={t('policy.youtubeTerms')} target="_blank" rel="noreferrer">
            {t('policy.termsLink')}
          </a>{' '}
          {t('policy.termsAfterLink')}
        </p>
      </section>

      <section>
        <h2>{t('policy.privacyTitle')}</h2>
        <h3>{t('policy.p1Label')}</h3>
        <p>{t('policy.p1')}</p>
        <h3>{t('policy.p2Label')}</h3>
        <p>
          {t('policy.p2BeforeLink')}{' '}
          <a href={t('policy.googlePrivacy')} target="_blank" rel="noreferrer">
            {t('policy.p2Link')}
          </a>
          {t('policy.p2AfterLink')}
        </p>
        <h3>{t('policy.p3Label')}</h3>
        <p>{t('policy.p3')}</p>
        <h3>{t('policy.p4Label')}</h3>
        <p>{t('policy.p4')}</p>
        <h3>{t('policy.p5Label')}</h3>
        <p>{t('policy.p5')}</p>
        <h3>{t('policy.p6Label')}</h3>
        <p>{t('policy.p6')}</p>
      </section>

      <section>
        <h2>{t('policy.choiceTitle')}</h2>
        <p>{t('policy.choice')}</p>
      </section>
    </article>
  )
}

function AppHeader({
  showPolicy,
  onStorageFailure,
}: {
  showPolicy: boolean
  onStorageFailure: (notice: StorageNotice) => void
}) {
  const { t } = useTranslation()
  const config = useStore(grid, state => state.config)
  const mode = getLayoutMode(config.layout)

  return (
    <header className="app-header">
      <div>
        <h1 className="brand-title">
          <svg aria-hidden="true" viewBox="0 0 20 20" className="brand-mark">
            <path d="M0 0h9v9H0zM11 0h9v9h-9zM0 11h9v9H0zM11 11h9v9h-9z" />
          </svg>
          StreamGrid
        </h1>
        <p className="brand-subtitle">{t('brand.subtitle')}</p>
      </div>
      <div className="header-actions">
        {showPolicy && (
          <span className="layout-summary">
            {t('workspace.layoutSummary', {
              name: configurationLabel(config, t),
              columns: config.layout.columns,
              rows: config.layout.rows,
              mode: mode === 'fixed' ? t('workspace.fixedLayout') : t('workspace.autoLayout'),
            })}
          </span>
        )}
        <LanguageControl onStorageFailure={onStorageFailure} />
        {showPolicy && (
          <details className="policy-entry" data-testid="policy-entry">
            <summary>{t('policy.entry')}</summary>
            <PolicyDocument />
          </details>
        )}
      </div>
    </header>
  )
}

function ConsentGate({
  declined,
  onConsent,
}: {
  declined: boolean
  onConsent: (consent: ConsentState) => void
}) {
  const { t } = useTranslation()

  return (
    <main className="consent-main" data-testid="consent-gate">
      <section className="consent-card" aria-labelledby="consent-title">
        <h2 id="consent-title">{t('consent.title')}</h2>
        <p className="consent-intro">{t('consent.intro')}</p>
        <PolicyDocument />
        <div className="consent-choice">
          <p>{t('policy.choice')}</p>
          <div className="consent-actions">
            <button type="button" className="consent-agree" onClick={() => onConsent('granted')}>
              {t('consent.agree')}
            </button>
            <button type="button" className="consent-decline" onClick={() => onConsent('declined')}>
              {t('consent.decline')}
            </button>
          </div>
          {declined && <p className="consent-declined" role="status">{t('consent.declined')}</p>}
        </div>
      </section>
    </main>
  )
}

function playerStateLabel(t: (key: string) => string, state: PlaybackState): string {
  switch (state) {
    case 'buffering':
      return t('workspace.playerBuffering')
    case 'playing':
      return t('workspace.playerPlaying')
    case 'paused':
      return t('workspace.playerPaused')
    case 'ended':
      return t('workspace.playerEnded')
    case 'idle':
    default:
      return t('workspace.playerWaiting')
  }
}

function setGridPlayer(streamId: string, player: Player): void {
  grid.setState(state => ({
    playback: {
      ...state.playback,
      players: new Map(state.playback.players).set(streamId, player),
    },
  }))
}

function clearGridPlayer(streamId: string, player: Player): void {
  grid.setState(state => {
    if (state.playback.players.get(streamId) !== player) return state
    const players = new Map(state.playback.players)
    players.delete(streamId)
    const playing = new Set(state.playback.playing)
    playing.delete(streamId)
    return {
      playback: {
        ...state.playback,
        players,
        playing,
        audioSource: state.playback.audioSource === streamId ? null : state.playback.audioSource,
      },
    }
  })
}

function setGridPlaybackState(streamId: string, state: PlaybackState): void {
  grid.setState(current => {
    const playing = new Set(current.playback.playing)
    if (state === 'playing') playing.add(streamId)
    else playing.delete(streamId)
    return { playback: { ...current.playback, playing } }
  })
}

function StreamPlayer({
  onPointerEnter,
  stream,
  slotIndex,
  registry,
}: {
  onPointerEnter?: () => void
  stream: Configuration['streams'][string]
  slotIndex: number
  registry: ReturnType<typeof createPlayerRegistry>
}) {
  const { t } = useTranslation()
  const hostRef = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<PlaybackState>('idle')
  const [error, setError] = useState<PlayerError | null>(null)
  const [autoplayBlocked, setAutoplayBlocked] = useState(false)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let active = true
    const player = registry.ensure(stream.id, stream.videoId, {
      onState(nextState) {
        if (!active) return
        setState(nextState)
        setError(null)
        setAutoplayBlocked(false)
        setGridPlaybackState(stream.id, nextState)
      },
      onError(nextError) {
        if (!active) return
        setError(nextError)
        setAutoplayBlocked(false)
        setGridPlaybackState(stream.id, 'paused')
      },
      onAutoplayBlocked() {
        if (!active) return
        setAutoplayBlocked(true)
      },
    })

    setGridPlayer(stream.id, player)
    const playback = grid.getState().playback
    try {
      player.setVolume(playback.volume)
    } catch {
      // The ready callback and the next user action can retry this control.
    }
    try {
      player.setMuted(playback.audioSource !== stream.id)
    } catch {
      // Keep mounting the slot; a failed control must not break the grid.
    }
    const host = hostRef.current
    const mountPoint = host ? document.createElement('div') : null
    if (host && mountPoint) {
      host.appendChild(mountPoint)
      player.mount?.(mountPoint)
    }

    return () => {
      active = false
      registry.release(stream.id, player)
      clearGridPlayer(stream.id, player)
      if (mountPoint && host?.contains(mountPoint)) host.removeChild(mountPoint)
    }
  }, [registry, retry, stream.id, stream.videoId])

  const blocked = error !== null && isEmbeddingBlockedError(error)
  const status = error
    ? blocked ? t('workspace.playerEmbeddingBlocked') : t('workspace.playerLoadFailed')
    : autoplayBlocked
      ? t('workspace.playerAutoplayBlocked')
      : playerStateLabel(t, state)

  return (
    <div className="player-region">
      <div className="player-host" data-testid={`player-host-${slotIndex + 1}`} onPointerEnter={onPointerEnter}>
        <div ref={hostRef} />
      </div>
      <p className={`player-status${error || autoplayBlocked ? ' player-status-error' : ''}`} role="status">
        {status}
      </p>
      {blocked ? (
        <a
          className="player-youtube-link"
          href={canonicalYouTubeUrl(stream.videoId)}
          target="_blank"
          rel="noreferrer"
        >
          {t('workspace.openOnYouTube')}
        </a>
      ) : (error || autoplayBlocked) ? (
        <button type="button" className="player-retry" onClick={() => setRetry(value => value + 1)}>
          {t('workspace.retryPlayer')}
        </button>
      ) : null}
    </div>
  )
}

function SlotDragHandle({ slotIndex, streamId }: { slotIndex: number; streamId: string }) {
  const { attributes, listeners, setActivatorNodeRef, setNodeRef, isDragging } = useDraggable({
    id: `drag-slot-${slotIndex}`,
    data: { slotIndex, streamId },
  })
  const { t } = useTranslation()
  const setHandleRef = (element: HTMLButtonElement | null) => {
    setNodeRef(element)
    setActivatorNodeRef(element)
  }

  return (
    <button
      ref={setHandleRef}
      type="button"
      className={`slot-drag-handle${isDragging ? ' slot-drag-handle-dragging' : ''}`}
      aria-label={t('workspace.dragSlot', { number: slotIndex + 1 })}
      {...listeners}
      {...attributes}
    >
      <GripVertical aria-hidden="true" size={16} strokeWidth={1.8} />
    </button>
  )
}

function DroppableSlot({
  audioSource,
  blocked,
  children,
  fullscreenStreamId,
  primary,
  slotRef,
  slotIndex,
  style,
}: {
  audioSource: boolean
  blocked: boolean
  children: ReactNode
  fullscreenStreamId?: string
  primary: boolean
  slotRef?: (element: HTMLElement | null) => void
  slotIndex: number
  style?: CSSProperties
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `drop-slot-${slotIndex}`,
    data: { slotIndex },
  })

  function setSlotRef(element: HTMLElement | null): void {
    setNodeRef(element)
    slotRef?.(element)
  }

  return (
    <article
      ref={setSlotRef}
      className={`stream-slot${audioSource ? ' stream-slot-audio-active' : ''}${blocked ? ' stream-slot-blocked' : ''}${primary ? ' stream-slot-primary' : ''}${isOver ? ' stream-slot-drop-target' : ''}`}
      data-testid={`grid-slot-${slotIndex + 1}`}
      data-slot-index={slotIndex}
      data-fullscreen-stream-id={fullscreenStreamId}
      data-primary={primary || undefined}
      style={style}
    >
      {children}
    </article>
  )
}

function slotLayoutStyle(
  variant: LayoutVariant,
  slotIndex: number,
  primarySlot: number | null,
  slotCount: number,
): CSSProperties | undefined {
  if (variant === 'grid') return undefined
  const mainSlot = primarySlot ?? 0
  if (slotIndex === mainSlot) {
    return variant === 'one-plus-three'
      ? { gridColumn: '1', gridRow: '1 / span 3' }
      : { gridColumn: '1 / span 2', gridRow: '1 / span 2' }
  }

  const secondaryIndex = Array.from({ length: slotCount }, (_, index) => index)
    .filter(index => index !== mainSlot)
    .indexOf(slotIndex)
  if (variant === 'one-plus-three') {
    return { gridColumn: '2', gridRow: String(secondaryIndex + 1) }
  }
  if (secondaryIndex < 2) {
    return { gridColumn: '3', gridRow: String(secondaryIndex + 1) }
  }
  return { gridColumn: String(secondaryIndex - 1), gridRow: '3' }
}

const collisionDetectionStrategy: CollisionDetection = args => {
  const pointerCollisions = pointerWithin(args)
  return pointerCollisions.length > 0 ? pointerCollisions : closestCenter(args)
}

function Workspace({ onStorageFailure }: { onStorageFailure: (notice: StorageNotice) => void }) {
  const { t } = useTranslation()
  const config = useStore(grid, state => state.config)
  const playback = useStore(grid, state => state.playback)
  const playerRegistry = useRef(createPlayerRegistry(createYouTubePlayer)).current
  const [configurations, setConfigurations] = useState<Configuration[]>(() => initialConfigurations)
  const configurationsRef = useRef(configurations)
  const localConfigurationsRef = useRef(localConfigurations)
  const shareWorkspaceRef = useRef(initialShareWorkspace)
  const configurationRevision = useRef(initialConfigurationRevision)
  const configurationPersistenceQueue = useRef(Promise.resolve())
  const [configurationName, setConfigurationName] = useState(config.name)
  const [drafts, setDrafts] = useState<Record<number, Draft>>({})
  const [errors, setErrors] = useState<Record<number, string>>({})
  const [performanceWarning, setPerformanceWarning] = useState(false)
  const [fullscreenTarget, setFullscreenTarget] = useState<FullscreenTarget>(null)
  const [fullscreenNotice, setFullscreenNotice] = useState<FullscreenNotice>(null)
  const [toolbarVisible, setToolbarVisible] = useState(true)
  const [editMode, setEditMode] = useState(true)
  const [importNotice, setImportNotice] = useState<string | null>(() => (
    initialShareInputInvalid ? t('workspace.shareInvalid') : null
  ))
  const [shareLink, setShareLink] = useState<string | null>(null)
  const performanceWarningShown = useRef(storedPreferences.value?.performanceWarningShown ?? false)
  const previousMuted = useRef(new Map<string, boolean>())
  const gridViewportRef = useRef<HTMLDivElement>(null)
  const fullscreenSession = useRef<StreamFullscreenSession | null>(null)
  const configurationMutationInFlight = useRef(false)
  const toolbarHideTimer = useRef<number | null>(null)
  const lastAudioSource = useRef<string | null>(null)
  const slotRefs = useRef<Record<number, HTMLElement | null>>({})
  const urlInputRefs = useRef<Record<number, HTMLInputElement | null>>({})
  const mode = getLayoutMode(config.layout)
  const variant = getLayoutVariant(config.layout)
  const slotCount = getGridSlotCount(config)
  const streamCount = getStreamCount(config)
  const primarySlot = getPrimarySlot(config)
  const isTemporaryShareWorkspace = config.id === SHARE_WORKSPACE_ID

  function displayConfigurations(
    nextLocalConfigurations = localConfigurationsRef.current,
    nextShareWorkspace = shareWorkspaceRef.current,
  ): Configuration[] {
    return nextShareWorkspace
      ? [nextShareWorkspace.configuration, ...nextLocalConfigurations]
      : nextLocalConfigurations
  }

  function persistShareWorkspace(nextConfiguration: Configuration): void {
    const shareWorkspace = shareWorkspaceRef.current
    if (!shareWorkspace) return

    shareWorkspaceRef.current = { ...shareWorkspace, configuration: nextConfiguration }
    const result = writeStoredShareWorkspace({
      version: 1,
      hash: shareWorkspace.hash,
      configuration: nextConfiguration,
    } satisfies StoredShareWorkspace)
    if (!result.ok) onStorageFailure('share-write')
  }

  function leaveShareWorkspace(): void {
    const shareWorkspace = shareWorkspaceRef.current
    if (!shareWorkspace) return
    clearStoredShareWorkspace(shareWorkspace.hash)
    shareWorkspaceRef.current = null
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href)
      url.hash = ''
      window.history.replaceState(null, '', `${url.pathname}${url.search}`)
    }
  }

  async function persistConfigurationsNow(
    nextConfigurations: Configuration[],
    activeId: string,
  ): Promise<ConfigurationPersistenceResult> {
    const locks = getConfigurationLockManager()
    if (!locks) {
      onStorageFailure('workspace-write')
      return 'memory-only'
    }

    try {
      return await locks.request('streamgrid-configurations', async () => {
        const current = readStoredConfigurations()
        if (current.error === 'unavailable') {
          onStorageFailure('workspace-write')
          return 'memory-only'
        }
        if (current.error === 'corrupt' && configurationRevision.current > 0) {
          onStorageFailure('workspace-conflict')
          return 'conflict'
        }
        if (current.value && current.value.revision !== configurationRevision.current) {
          onStorageFailure('workspace-conflict')
          return 'conflict'
        }
        if (!current.value && !current.error && configurationRevision.current !== 0) {
          onStorageFailure('workspace-conflict')
          return 'conflict'
        }

        const revision = current.value?.revision ?? configurationRevision.current
        const result = writeStoredConfigurations({
          version: 1,
          revision: revision + 1,
          activeId,
          configurations: nextConfigurations,
        } satisfies StoredConfigurations)
        if (!result.ok) {
          onStorageFailure('workspace-write')
          return 'memory-only'
        }
        configurationRevision.current = revision + 1
        return 'saved'
      })
    } catch {
      onStorageFailure('workspace-write')
      return 'memory-only'
    }
  }

  function persistConfigurations(
    nextConfigurations: Configuration[],
    activeId: string,
  ): Promise<ConfigurationPersistenceResult> {
    const queued = configurationPersistenceQueue.current.then(() => (
      persistConfigurationsNow(nextConfigurations, activeId)
    ))
    configurationPersistenceQueue.current = queued.then(() => undefined, () => undefined)
    return queued
  }

  function persistPreferences(volume: number, warningShown = performanceWarningShown.current): void {
    const result = writeStoredPreferences({
      version: 1,
      volume,
      performanceWarningShown: warningShown,
    })
    if (!result.ok) onStorageFailure('workspace-write')
  }

  async function resetFullscreenState(): Promise<boolean> {
    if (document.fullscreenElement) {
      let timeoutId: number | null = null
      try {
        const exitResult = document.exitFullscreen().then(
          () => 'exited' as const,
          () => 'failed' as const,
        )
        const timeoutResult = new Promise<'timeout'>(resolve => {
          timeoutId = window.setTimeout(() => resolve('timeout'), 1000)
        })
        const outcome = await Promise.race([exitResult, timeoutResult])
        if (outcome !== 'exited' || document.fullscreenElement) {
          setFullscreenNotice('exit-failure')
          return false
        }
      } catch {
        setFullscreenNotice('exit-failure')
        return false
      } finally {
        if (timeoutId !== null) window.clearTimeout(timeoutId)
      }
    }

    fullscreenSession.current = null
    setFullscreenTarget(null)
    setFullscreenNotice(null)
    return true
  }

  async function commitLocalConfiguration(
    nextConfig: Configuration,
    nextLocalConfigurations: Configuration[],
    shouldResetPlayback: boolean,
    shouldLeaveShareWorkspace: boolean,
  ): Promise<boolean> {
    if (configurationMutationInFlight.current) return false
    configurationMutationInFlight.current = true
    try {
      if (shouldResetPlayback && !(await resetFullscreenState())) return false
      const persistenceResult = await persistConfigurations(nextLocalConfigurations, nextConfig.id)
      if (persistenceResult === 'conflict') return false
      if (shouldLeaveShareWorkspace && persistenceResult !== 'saved') return false
      localConfigurationsRef.current = nextLocalConfigurations
      if (shouldLeaveShareWorkspace) leaveShareWorkspace()
      configurationsRef.current = displayConfigurations(nextLocalConfigurations)
      setConfigurations(configurationsRef.current)
      if (shouldResetPlayback) {
        grid.setState(current => ({
          config: nextConfig,
          playback: resetPlayback(current.playback),
        }))
      } else {
        grid.setState({ config: nextConfig })
      }
      return true
    } finally {
      configurationMutationInFlight.current = false
    }
  }

  function updateActiveConfiguration(nextConfig: Configuration): void {
    if (nextConfig.id === SHARE_WORKSPACE_ID) {
      const shareWorkspace = shareWorkspaceRef.current
      if (!shareWorkspace) return
      shareWorkspaceRef.current = { ...shareWorkspace, configuration: nextConfig }
      configurationsRef.current = displayConfigurations()
      setConfigurations(configurationsRef.current)
      grid.setState({ config: nextConfig })
      persistShareWorkspace(nextConfig)
      return
    }

    const previousLocalConfigurations = localConfigurationsRef.current
    const nextLocalConfigurations = previousLocalConfigurations.map(configuration => (
      configuration.id === nextConfig.id ? nextConfig : configuration
    ))
    const previousConfigurations = configurationsRef.current
    const previousConfig = grid.getState().config
    localConfigurationsRef.current = nextLocalConfigurations
    configurationsRef.current = displayConfigurations(nextLocalConfigurations)
    setConfigurations(configurationsRef.current)
    grid.setState({ config: nextConfig })
    void persistConfigurations(nextLocalConfigurations, nextConfig.id).then(result => {
      if (result !== 'conflict' || grid.getState().config !== nextConfig) return
      localConfigurationsRef.current = previousLocalConfigurations
      configurationsRef.current = previousConfigurations
      setConfigurations(previousConfigurations)
      grid.setState({ config: previousConfig })
      setConfigurationName(previousConfig.name)
      setDrafts({})
      setErrors({})
    })
  }

  async function switchConfiguration(id: string): Promise<void> {
    const nextConfig = configurationsRef.current.find(configuration => configuration.id === id)
    if (!nextConfig || nextConfig.id === grid.getState().config.id) return
    if (nextConfig.id === SHARE_WORKSPACE_ID) {
      if (!(await resetFullscreenState())) return
      grid.setState(current => ({ config: nextConfig, playback: resetPlayback(current.playback) }))
    } else if (!(await commitLocalConfiguration(
      nextConfig,
      localConfigurationsRef.current,
      true,
      grid.getState().config.id === SHARE_WORKSPACE_ID,
    ))) return
    setConfigurationName(nextConfig.name)
    setDrafts({})
    setErrors({})
  }

  async function addConfiguration(): Promise<void> {
    const currentConfigurations = localConfigurationsRef.current
    const nextConfig = createBlankConfiguration(
      nextConfigurationId(currentConfigurations),
      t('workspace.newConfigurationName'),
    )
    if (!(await commitLocalConfiguration(
      nextConfig,
      [...currentConfigurations, nextConfig],
      true,
      grid.getState().config.id === SHARE_WORKSPACE_ID,
    ))) return
    setConfigurationName(nextConfig.name)
    setDrafts({})
    setErrors({})
  }

  async function duplicateConfiguration(): Promise<void> {
    const currentConfigurations = localConfigurationsRef.current
    const currentConfig = grid.getState().config
    const nextConfig = cloneConfiguration(
      currentConfig,
      nextConfigurationId(currentConfigurations),
      `${configurationLabel(currentConfig, t)} ${t('workspace.copySuffix')}`,
    )
    if (!(await commitLocalConfiguration(
      nextConfig,
      [...currentConfigurations, nextConfig],
      true,
      currentConfig.id === SHARE_WORKSPACE_ID,
    ))) return
    setConfigurationName(nextConfig.name)
    setDrafts({})
    setErrors({})
  }

  async function deleteConfiguration(): Promise<void> {
    const currentConfigurations = localConfigurationsRef.current
    if (currentConfigurations.length <= 1 || grid.getState().config.id === SHARE_WORKSPACE_ID) return
    const currentConfig = grid.getState().config
    const currentIndex = currentConfigurations.findIndex(configuration => configuration.id === currentConfig.id)
    const nextConfigurations = currentConfigurations.filter(configuration => configuration.id !== currentConfig.id)
    const nextConfig = nextConfigurations[Math.min(Math.max(currentIndex, 0), nextConfigurations.length - 1)]
    if (!nextConfig) return
    if (!(await commitLocalConfiguration(nextConfig, nextConfigurations, true, false))) return
    setConfigurationName(nextConfig.name)
    setDrafts({})
    setErrors({})
  }

  function renameConfiguration(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    const currentConfig = grid.getState().config
    const name = configurationName.trim()
    if (!name || name === currentConfig.name) return
    updateActiveConfiguration({ ...currentConfig, name })
    setConfigurationName(name)
  }

  async function saveShareConfiguration(): Promise<void> {
    if (grid.getState().config.id !== SHARE_WORKSPACE_ID) return
    const currentConfigurations = localConfigurationsRef.current
    const currentConfig = grid.getState().config
    const nextConfig = cloneConfiguration(
      currentConfig,
      nextConfigurationId(currentConfigurations),
      `${configurationLabel(currentConfig, t)} ${t('workspace.copySuffix')}`,
    )
    if (!(await commitLocalConfiguration(nextConfig, [...currentConfigurations, nextConfig], true, true))) return
    setConfigurationName(nextConfig.name)
    setDrafts({})
    setErrors({})
  }

  async function createShareLink(): Promise<void> {
    try {
      const url = new URL(window.location.href)
      url.hash = encodeShareHash(grid.getState().config)
      const link = url.href
      setShareLink(link)
      try {
        if (!navigator.clipboard?.writeText) {
          setImportNotice(t('workspace.shareLinkReady'))
        } else {
          await navigator.clipboard.writeText(link)
          setImportNotice(t('workspace.shareCopied'))
        }
      } catch {
        setImportNotice(t('workspace.shareLinkReady'))
      }
    } catch {
      setShareLink(null)
      setImportNotice(t('workspace.shareTooLarge'))
    }
  }

  function clearToolbarHideTimer(): void {
    if (toolbarHideTimer.current === null) return
    window.clearTimeout(toolbarHideTimer.current)
    toolbarHideTimer.current = null
  }

  function scheduleToolbarHide(): void {
    clearToolbarHideTimer()
    toolbarHideTimer.current = window.setTimeout(() => {
      toolbarHideTimer.current = null
      setToolbarVisible(false)
    }, 3000)
  }

  function revealToolbar(): void {
    setToolbarVisible(true)
    scheduleToolbarHide()
  }

  function toggleToolbar(): void {
    if (toolbarVisible) {
      clearToolbarHideTimer()
      setToolbarVisible(false)
      return
    }
    revealToolbar()
  }

  useEffect(() => {
    scheduleToolbarHide()
    const handleMouseMove = () => revealToolbar()
    window.addEventListener('mousemove', handleMouseMove)
    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      clearToolbarHideTimer()
    }
  }, [])

  useEffect(() => {
    if (playback.audioSource) lastAudioSource.current = playback.audioSource
  }, [playback.audioSource])

  useEffect(() => {
    const checkNativeAudio = () => {
      const currentPlayback = grid.getState().playback
      const result = reconcileNativeAudio(currentPlayback, previousMuted.current)
      previousMuted.current = result.muted
      if (result.playback !== currentPlayback) grid.setState({ playback: result.playback })
    }

    checkNativeAudio()
    const interval = window.setInterval(checkNativeAudio, 250)
    return () => window.clearInterval(interval)
  }, [])

  function activateStreamFullscreen(session: StreamFullscreenSession): void {
    if (session.active || fullscreenSession.current !== session) return

    const currentPlayback = grid.getState().playback
    const paused = pausePlaybackExcept(currentPlayback, session.streamId)
    const focused = setAudioSource(
      paused,
      session.priorAudioSource === null ? null : session.streamId,
    )
    session.active = true
    grid.setState({ playback: focused })
    setFullscreenTarget({ kind: 'stream', streamId: session.streamId })
  }

  function finishStreamFullscreen(session: StreamFullscreenSession): void {
    if (!session.active) return

    const currentPlayback = grid.getState().playback
    grid.setState({ playback: setAudioSource(currentPlayback, session.priorAudioSource) })
    fullscreenSession.current = null
    setFullscreenTarget(null)
    if ([...session.priorPlaying].some(streamId => streamId !== session.streamId)) {
      setFullscreenNotice('resume')
    }
  }

  useEffect(() => {
    function handleFullscreenChange() {
      const element = document.fullscreenElement
      if (element === gridViewportRef.current) {
        setFullscreenTarget('grid')
        return
      }

      const streamId = element?.getAttribute('data-fullscreen-stream-id')
      const session = fullscreenSession.current
      if (streamId && session?.streamId === streamId) {
        activateStreamFullscreen(session)
        return
      }

      if (!element) {
        if (session?.active) finishStreamFullscreen(session)
        else fullscreenSession.current = null
        setFullscreenTarget(null)
        return
      }

      setFullscreenTarget(null)
    }

    document.addEventListener('fullscreenchange', handleFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange)
  }, [])

  async function requestGridFullscreen() {
    const element = gridViewportRef.current
    if (!element?.requestFullscreen || document.fullscreenElement) return

    try {
      await element.requestFullscreen()
    } catch {
      // A denied request must leave playback and audio state untouched.
    }
  }

  async function requestStreamFullscreen(streamId: string, element: HTMLElement | null) {
    if (!element?.requestFullscreen || document.fullscreenElement || fullscreenSession.current) return

    const currentPlayback = grid.getState().playback
    const session: StreamFullscreenSession = {
      streamId,
      priorPlaying: new Set(currentPlayback.playing),
      priorAudioSource: currentPlayback.audioSource,
      active: false,
    }
    fullscreenSession.current = session
    setFullscreenNotice(null)

    try {
      await element.requestFullscreen()
    } catch {
      if (fullscreenSession.current === session) fullscreenSession.current = null
      return
    }

    if (fullscreenSession.current === session && document.fullscreenElement === element) {
      activateStreamFullscreen(session)
    }
  }

  useEffect(() => {
    function handleKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.repeat || isTextEntryTarget(event.target) || event.altKey || event.ctrlKey || event.metaKey) return

      const digit = /^Digit([1-9])$/.exec(event.code)
      if (digit) {
        const slotIndex = Number(digit[1]) - 1
        const streamId = config.slots[slotIndex]
        if (!streamId || !config.streams[streamId]) return
        event.preventDefault()
        if (event.shiftKey) {
          void requestStreamFullscreen(streamId, slotRefs.current[slotIndex] ?? null)
        } else {
          grid.setState({ playback: setAudioSource(grid.getState().playback, streamId) })
        }
        return
      }

      switch (event.key.toLowerCase()) {
        case 'h':
          event.preventDefault()
          toggleToolbar()
          return
        case 'm': {
          if (event.shiftKey) return
          const currentPlayback = grid.getState().playback
          const candidate = currentPlayback.audioSource
            ?? lastAudioSource.current
            ?? config.slots.find((streamId): streamId is string => Boolean(streamId && config.streams[streamId]))
            ?? null
          if (!candidate) return
          event.preventDefault()
          grid.setState({
            playback: currentPlayback.audioSource === candidate
              ? setAudioSource(currentPlayback, null)
              : setAudioSource(currentPlayback, candidate),
          })
          return
        }
        case 'f':
          event.preventDefault()
          if (document.fullscreenElement === gridViewportRef.current) void document.exitFullscreen()
          else void requestGridFullscreen()
          return
        case 'a': {
          event.preventDefault()
          const slotIndex = firstAvailableSlot()
          if (slotIndex === null) {
            setImportNotice(t('workspace.noEmptySlot'))
          } else {
            urlInputRefs.current[slotIndex]?.focus()
          }
          return
        }
        case 'escape':
          if (document.fullscreenElement) {
            event.preventDefault()
            void document.exitFullscreen()
          }
          return
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [config, toolbarVisible])

  function draftFor(slotIndex: number): Draft {
    return drafts[slotIndex] ?? createDraft(config, slotIndex)
  }

  function firstAvailableSlot(preferredSlot: number | null = null): number | null {
    const reservedSlots = new Set(config.overflow.map(entry => entry.originalSlot))
    const isAvailable = (slotIndex: number) => (
      !config.slots[slotIndex] && !reservedSlots.has(slotIndex)
    )
    if (preferredSlot !== null && preferredSlot >= 0 && preferredSlot < slotCount && isAvailable(preferredSlot)) {
      return preferredSlot
    }
    return Array.from({ length: slotCount }, (_, slotIndex) => slotIndex).find(isAvailable) ?? null
  }

  function importLink(rawUrl: string, eventTarget: EventTarget | null): void {
    const videoId = parseYouTubeUrl(rawUrl)
    if (!videoId) {
      setImportNotice(t('workspace.invalidUrl'))
      return
    }

    const slotIndex = firstAvailableSlot(slotIndexFromTarget(eventTarget))
    if (slotIndex === null) {
      setImportNotice(t('workspace.noEmptySlot'))
      return
    }

    const draft = draftFor(slotIndex)
    setDrafts(current => ({
      ...current,
      [slotIndex]: { ...draft, url: canonicalYouTubeUrl(videoId) },
    }))
    setErrors(current => {
      if (!current[slotIndex]) return current
      const next = { ...current }
      delete next[slotIndex]
      return next
    })
    setImportNotice(null)
    urlInputRefs.current[slotIndex]?.focus()
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>): void {
    if (isTextEntryTarget(event.target)) return
    const rawUrl = linkFromTransfer(event.clipboardData)
    if (!rawUrl) return
    event.preventDefault()
    importLink(rawUrl, event.target)
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>): void {
    if (!event.dataTransfer.types.includes('text/plain') && !event.dataTransfer.types.includes('text/uri-list')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    if (isTextEntryTarget(event.target)) return
    const rawUrl = linkFromTransfer(event.dataTransfer)
    if (!rawUrl) return
    event.preventDefault()
    importLink(rawUrl, event.target)
  }

  function updateDraft(slotIndex: number, field: keyof Draft, value: string) {
    const draft = draftFor(slotIndex)
    setDrafts(current => ({ ...current, [slotIndex]: { ...draft, [field]: value } }))
    setErrors(current => {
      if (!current[slotIndex]) return current
      const next = { ...current }
      delete next[slotIndex]
      return next
    })
  }

  function errorMessage(error: 'duplicate' | 'fixed-limit' | 'missing-slot'): string {
    switch (error) {
      case 'duplicate':
        return t('workspace.duplicate')
      case 'fixed-limit':
        return t('workspace.fixedLimitError')
      case 'missing-slot':
        return t('workspace.missingSlot')
    }
  }

  function submitSlot(event: FormEvent<HTMLFormElement>, slotIndex: number) {
    event.preventDefault()
    const currentConfig = grid.getState().config
    const draft = drafts[slotIndex] ?? createDraft(currentConfig, slotIndex)
    const videoId = parseYouTubeUrl(draft.url)
    if (!videoId) {
      setErrors(current => ({ ...current, [slotIndex]: t('workspace.invalidUrl') }))
      return
    }

    const streamId = currentConfig.slots[slotIndex]
    const result = streamId
      ? updateStreamAtSlot(currentConfig, slotIndex, videoId, draft.name)
      : addStreamToConfig(currentConfig, videoId, draft.name, slotIndex)

    if (!result.changed) {
      setErrors(current => ({ ...current, [slotIndex]: errorMessage(result.error) }))
      return
    }

    updateActiveConfiguration(result.config)
    setErrors(current => {
      const next = { ...current }
      delete next[slotIndex]
      return next
    })
    const savedStreamId = result.config.slots[slotIndex] ?? streamId
    setDrafts(current => ({
      ...current,
      [slotIndex]: {
        url: canonicalYouTubeUrl(videoId),
        name: savedStreamId ? result.config.streams[savedStreamId]?.name ?? draft.name : draft.name,
      },
    }))

    if (!performanceWarningShown.current && streamCount <= MAX_FIXED_STREAMS && getStreamCount(result.config) > MAX_FIXED_STREAMS) {
      performanceWarningShown.current = true
      setPerformanceWarning(true)
      persistPreferences(grid.getState().playback.volume, true)
    }
  }

  function removeSlot(slotIndex: number) {
    const result = removeStreamAtSlot(grid.getState().config, slotIndex)
    if (!result.changed) return

    updateActiveConfiguration(result.config)
    setDrafts(current => {
      const next = { ...current }
      delete next[slotIndex]
      return next
    })
    setErrors(current => {
      const next = { ...current }
      delete next[slotIndex]
      return next
    })
  }

  function updateLayout(field: 'rows' | 'columns' | 'mode', value: string) {
    const currentConfig = grid.getState().config
    const currentMode = getLayoutMode(currentConfig.layout)
    const currentVariant = getLayoutVariant(currentConfig.layout)
    const nextLayout = {
      rows: field === 'rows' ? Number(value) : currentConfig.layout.rows,
      columns: field === 'columns' ? Number(value) : currentConfig.layout.columns,
      mode: (field === 'mode' ? value : currentMode) as LayoutMode,
      variant: currentVariant,
    }
    updateActiveConfiguration(changeLayout(currentConfig, nextLayout))
    setErrors({})
  }

  function updateLayoutVariant(value: string) {
    const currentConfig = grid.getState().config
    const currentMode = getLayoutMode(currentConfig.layout)
    const nextVariant = value as LayoutVariant
    const dimensions = nextVariant === 'one-plus-three'
      ? { rows: 3, columns: 2 }
      : nextVariant === 'one-plus-five'
        ? { rows: 3, columns: 3 }
        : { rows: currentConfig.layout.rows, columns: currentConfig.layout.columns }
    updateActiveConfiguration(changeLayout(currentConfig, {
      ...dimensions,
      mode: nextVariant === 'grid' ? currentMode : 'fixed',
      variant: nextVariant,
    }))
    setErrors({})
  }

  function setPrimary(slotIndex: number) {
    updateActiveConfiguration(setPrimarySlot(grid.getState().config, slotIndex))
  }

  function handleDragEnd(event: DragEndEvent) {
    const from = event.active.data.current?.slotIndex
    const to = event.over?.data.current?.slotIndex
    if (typeof from !== 'number' || typeof to !== 'number' || from === to) return
    const nextConfig = swapSlots(grid.getState().config, from, to)
    updateActiveConfiguration(nextConfig)
    setDrafts(current => {
      const next = { ...current }
      const draft = next[from]
      const targetDraft = next[to]
      if (targetDraft) next[from] = targetDraft
      else delete next[from]
      if (draft) next[to] = draft
      else delete next[to]
      return next
    })
  }

  function pauseAll() {
    grid.setState({ playback: pauseAllPlayback(grid.getState().playback) })
  }

  function changeVolume(value: string) {
    const nextPlayback = setPlaybackVolume(grid.getState().playback, Number(value))
    grid.setState({ playback: nextPlayback })
    persistPreferences(nextPlayback.volume)
  }

  function toggleSlotAudio(streamId: string) {
    grid.setState({ playback: toggleAudioSource(grid.getState().playback, streamId) })
  }

  const gridStyle: CSSProperties = variant === 'one-plus-three'
    ? {
      gridTemplateColumns: 'minmax(400px, 2fr) minmax(200px, 1fr)',
      gridTemplateRows: 'repeat(3, minmax(200px, 1fr))',
    }
    : variant === 'one-plus-five'
      ? {
        gridTemplateColumns: 'repeat(3, minmax(200px, 1fr))',
        gridTemplateRows: 'repeat(3, minmax(200px, 1fr))',
      }
      : mode === 'auto'
        ? { gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }
        : { gridTemplateColumns: `repeat(${config.layout.columns}, minmax(200px, 1fr))` }

  return (
    <main className="app-main" data-testid="workspace" onMouseMove={revealToolbar}>
      <section
        className={`toolbar${toolbarVisible ? '' : ' toolbar-hidden'}`}
        aria-label={t('workspace.layoutSettings')}
        data-testid="watch-toolbar"
      >
        <div className="toolbar-section toolbar-section-config" aria-label={t('workspace.toolbarConfig')}>
          <div className="toolbar-section-title">
            <Settings2 aria-hidden="true" size={16} strokeWidth={1.8} />
            <span>{t('workspace.toolbarConfig')}</span>
          </div>
          <div className="configuration-manager">
            <label>
              {t('workspace.configuration')}
              <select
                aria-label={t('workspace.configuration')}
                data-testid="configuration-select"
                value={config.id}
              onChange={event => { void switchConfiguration(event.target.value) }}
              >
                {configurations.map(configuration => (
                  <option key={configuration.id} value={configuration.id}>
                    {configurationLabel(configuration, t)}
                  </option>
                ))}
              </select>
            </label>
            <form className="configuration-name-form" onSubmit={renameConfiguration}>
              <label htmlFor="configuration-name">{t('workspace.configurationName')}</label>
              <div className="configuration-name-actions">
                <input
                  id="configuration-name"
                  data-testid="configuration-name"
                  value={configurationName}
                  maxLength={80}
                  onChange={event => setConfigurationName(event.target.value)}
                />
                <button type="submit" className="toolbar-action" data-testid="rename-configuration">
                  {t('workspace.renameConfiguration')}
                </button>
              </div>
            </form>
            <div className="configuration-actions">
              <button type="button" className="toolbar-action" data-testid="new-configuration" onClick={addConfiguration}>
                {t('workspace.newConfiguration')}
              </button>
              <button type="button" className="toolbar-action" data-testid="duplicate-configuration" onClick={duplicateConfiguration}>
                {t('workspace.duplicateConfiguration')}
              </button>
              <button
                type="button"
                className="toolbar-action"
                data-testid="delete-configuration"
                disabled={localConfigurationsRef.current.length <= 1 || isTemporaryShareWorkspace}
                onClick={deleteConfiguration}
              >
                {t('workspace.deleteConfiguration')}
              </button>
              {isTemporaryShareWorkspace && (
                <button type="button" className="toolbar-action" data-testid="save-share-configuration" onClick={() => { void saveShareConfiguration() }}>
                  {t('workspace.saveShare')}
                </button>
              )}
            </div>
          </div>
          <span className="layout-summary">
            {t('workspace.layoutSummary', {
              name: configurationLabel(config, t),
              columns: config.layout.columns,
              rows: config.layout.rows,
              mode: mode === 'fixed' ? t('workspace.fixedLayout') : t('workspace.autoLayout'),
            })}
          </span>
        </div>

        <div className="toolbar-section toolbar-section-layout" aria-label={t('workspace.toolbarLayout')}>
          <div className="toolbar-section-title">
            <LayoutGrid aria-hidden="true" size={16} strokeWidth={1.8} />
            <span>{t('workspace.toolbarLayout')}</span>
          </div>
          <div className="toolbar-fields">
            <label>
              {t('workspace.layoutPreset')}
              <select aria-label={t('workspace.layoutPreset')} value={variant} onChange={event => updateLayoutVariant(event.target.value)}>
                <option value="grid">{t('workspace.equalGrid')}</option>
                <option value="one-plus-three">{t('workspace.onePlusThree')}</option>
                <option value="one-plus-five">{t('workspace.onePlusFive')}</option>
              </select>
            </label>
            <label>
              {t('workspace.layoutMode')}
              <select aria-label={t('workspace.layoutMode')} value={mode} onChange={event => updateLayout('mode', event.target.value)}>
                <option value="fixed">{t('workspace.fixedLayout')}</option>
                <option value="auto">{t('workspace.autoLayout')}</option>
              </select>
            </label>
            {variant === 'grid' && (
              <>
                <label>
                  {t('workspace.rows')}
                  <select aria-label={t('workspace.rows')} value={config.layout.rows} onChange={event => updateLayout('rows', event.target.value)}>
                    {[1, 2, 3].map(value => <option key={value} value={value}>{value}</option>)}
                  </select>
                </label>
                <label>
                  {t('workspace.columns')}
                  <select aria-label={t('workspace.columns')} value={config.layout.columns} onChange={event => updateLayout('columns', event.target.value)}>
                    {[1, 2, 3].map(value => <option key={value} value={value}>{value}</option>)}
                  </select>
                </label>
              </>
            )}
          </div>
        </div>

        <div className="toolbar-section toolbar-section-playback" aria-label={t('workspace.toolbarPlayback')}>
          <div className="toolbar-section-title">
            <Pause aria-hidden="true" size={16} strokeWidth={1.8} />
            <span>{t('workspace.toolbarPlayback')}</span>
          </div>
          <div className="playback-controls">
            <button
              type="button"
              className="pause-all toolbar-action"
              onClick={pauseAll}
              disabled={playback.playing.size === 0}
            >
              <Pause aria-hidden="true" size={15} strokeWidth={1.8} />
              <span>{t('workspace.pauseAll')}</span>
            </button>
          </div>
        </div>

        <div className="toolbar-section toolbar-section-volume" aria-label={t('workspace.toolbarVolume')}>
          <div className="toolbar-section-title">
            <Volume2 aria-hidden="true" size={16} strokeWidth={1.8} />
            <span>{t('workspace.toolbarVolume')}</span>
          </div>
          <label className="volume-control">
            <span>{t('workspace.volume')}</span>
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              value={playback.volume}
              aria-label={t('workspace.volume')}
              onChange={event => changeVolume(event.target.value)}
            />
            <output>{playback.volume}%</output>
          </label>
          <span className="audio-source-status" role="status">
            {playback.audioSource
              ? t('workspace.audioSource', { name: config.streams[playback.audioSource]?.name ?? t('workspace.unnamedStream') })
              : t('workspace.noAudioSource')}
          </span>
        </div>

        <div className="toolbar-section toolbar-section-edit" aria-label={t('workspace.toolbarEdit')}>
          <div className="toolbar-section-title">
            <Pencil aria-hidden="true" size={16} strokeWidth={1.8} />
            <span>{t('workspace.toolbarEdit')}</span>
          </div>
          <button
            type="button"
            className="toolbar-action"
            data-testid="edit-mode-toggle"
            aria-pressed={editMode}
            onClick={() => setEditMode(value => !value)}
          >
            <Pencil aria-hidden="true" size={15} strokeWidth={1.8} />
            <span>{editMode ? t('workspace.hideEditing') : t('workspace.showEditing')}</span>
          </button>
        </div>

        <div className="toolbar-section toolbar-section-share" aria-label={t('workspace.toolbarShare')}>
          <div className="toolbar-section-title">
            <Share2 aria-hidden="true" size={16} strokeWidth={1.8} />
            <span>{t('workspace.toolbarShare')}</span>
          </div>
          <button type="button" className="toolbar-action" data-testid="share-configuration" onClick={() => { void createShareLink() }}>
            <Share2 aria-hidden="true" size={15} strokeWidth={1.8} />
            <span>{t('workspace.toolbarShare')}</span>
          </button>
          {shareLink && (
            <label className="share-link-field">
              <span>{t('workspace.shareLink')}</span>
              <input data-testid="share-link" readOnly value={shareLink} onFocus={event => event.currentTarget.select()} />
            </label>
          )}
        </div>

        <div className="toolbar-section toolbar-section-fullscreen" aria-label={t('workspace.toolbarFullscreen')}>
          <div className="toolbar-section-title">
            <Maximize aria-hidden="true" size={16} strokeWidth={1.8} />
            <span>{t('workspace.toolbarFullscreen')}</span>
          </div>
          <button
            type="button"
            className="fullscreen-button toolbar-action"
            data-testid="fullscreen-grid"
            aria-pressed={fullscreenTarget === 'grid'}
            onClick={() => {
              if (document.fullscreenElement === gridViewportRef.current) void document.exitFullscreen()
              else void requestGridFullscreen()
            }}
          >
            <Maximize aria-hidden="true" size={15} strokeWidth={1.8} />
            <span>{t('workspace.fullscreenGrid')}</span>
          </button>
        </div>

        <p className="toolbar-status" aria-live="polite">
          {t('workspace.streamCount', { count: streamCount })}{mode === 'fixed' ? t('workspace.fixedLimit', { count: MAX_FIXED_STREAMS }) : ''}
        </p>
      </section>

      {importNotice && <p className="import-notice" role="alert" data-testid="link-import-notice">{importNotice}</p>}

      {performanceWarning && (
        <div className="notice notice-warning" role="alert" data-testid="performance-warning">
          {t('workspace.performanceWarning')}
          <button type="button" onClick={() => setPerformanceWarning(false)}>{t('workspace.closeNotice')}</button>
        </div>
      )}

      {fullscreenNotice && (
        <div className="notice" role="status" data-testid="fullscreen-notice">
          {fullscreenNotice === 'exit-failure' ? t('workspace.fullscreenExitFailure') : t('workspace.fullscreenResumeNotice')}
          <button type="button" onClick={() => setFullscreenNotice(null)}>{t('workspace.closeNotice')}</button>
        </div>
      )}

      <p className="grid-hint" role="status">{t('workspace.gridHint')}</p>

      <DndContext collisionDetection={collisionDetectionStrategy} onDragEnd={handleDragEnd}>
        <div
          className="grid-viewport"
          ref={gridViewportRef}
          onPaste={handlePaste}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
        >
          <div className={`stream-grid stream-grid-${variant}`} data-testid="stream-grid" style={gridStyle}>
          {Array.from({ length: slotCount }, (_, slotIndex) => {
            const streamId = config.slots[slotIndex]
            const stream = streamId ? config.streams[streamId] : undefined
            const draft = draftFor(slotIndex)
            const blocked = mode === 'fixed' && variant === 'grid' && slotIndex >= MAX_FIXED_STREAMS
            const urlId = `url-${slotIndex}`
            const nameId = `name-${slotIndex}`
            return (
              <DroppableSlot
                audioSource={playback.audioSource === stream?.id}
                blocked={blocked}
                fullscreenStreamId={stream?.id}
                primary={variant !== 'grid' && primarySlot === slotIndex}
                slotRef={element => { slotRefs.current[slotIndex] = element }}
                slotIndex={slotIndex}
                style={slotLayoutStyle(variant, slotIndex, primarySlot, slotCount)}
                key={`${config.id}:${stream?.id ?? `empty-${slotIndex}`}`}
              >
                <div className="slot-heading">
                  <span>{t('workspace.slot', { number: slotIndex + 1 })}</span>
                  {stream && (
                    <div className="slot-heading-actions">
                      <span className="slot-state">{t('workspace.joined')}</span>
                      <SlotDragHandle slotIndex={slotIndex} streamId={stream.id} />
                      {variant !== 'grid' && (
                        <button
                          type="button"
                          className="slot-primary-toggle"
                          aria-pressed={primarySlot === slotIndex}
                          aria-label={t('workspace.setPrimary', { number: slotIndex + 1 })}
                          onClick={() => setPrimary(slotIndex)}
                        >
                          <Crown aria-hidden="true" size={14} strokeWidth={1.8} />
                          <span>{primarySlot === slotIndex ? t('workspace.primary') : t('workspace.setPrimaryShort')}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="slot-fullscreen"
                        aria-pressed={typeof fullscreenTarget === 'object' && fullscreenTarget?.streamId === stream.id}
                        aria-label={t('workspace.fullscreenSlot', { number: slotIndex + 1 })}
                        onClick={event => {
                          const element = event.currentTarget.closest<HTMLElement>('[data-fullscreen-stream-id]')
                          void requestStreamFullscreen(stream.id, element)
                        }}
                      >
                        <Maximize2 aria-hidden="true" size={16} strokeWidth={1.8} />
                      </button>
                      <button
                        type="button"
                        className={`slot-audio-toggle${playback.audioSource === stream.id ? ' slot-audio-toggle-active' : ''}`}
                        aria-pressed={playback.audioSource === stream.id}
                        aria-label={playback.audioSource === stream.id
                          ? t('workspace.muteSlotAudio', { number: slotIndex + 1 })
                          : t('workspace.enableSlotAudio', { number: slotIndex + 1 })}
                        onClick={() => toggleSlotAudio(stream.id)}
                      >
                        {playback.audioSource === stream.id
                          ? <Volume2 aria-hidden="true" size={16} strokeWidth={1.8} />
                          : <VolumeX aria-hidden="true" size={16} strokeWidth={1.8} />}
                      </button>
                    </div>
                  )}
                </div>
                {blocked ? (
                  <p className="slot-blocked-message">{t('workspace.blocked')}</p>
                ) : (
                  <>
                    {stream && <StreamPlayer onPointerEnter={revealToolbar} stream={stream} slotIndex={slotIndex} registry={playerRegistry} />}
                    <form className="slot-form" hidden={!editMode} onSubmit={event => submitSlot(event, slotIndex)}>
                      <label htmlFor={urlId}>{t('workspace.youtubeUrl')}</label>
                      <input
                        id={urlId}
                        name={urlId}
                        type="text"
                        inputMode="url"
                        ref={element => { urlInputRefs.current[slotIndex] = element }}
                        data-input-kind="url"
                        placeholder={t('workspace.urlPlaceholder')}
                        value={draft.url}
                        onChange={event => updateDraft(slotIndex, 'url', event.target.value)}
                        autoComplete="off"
                      />
                      <label htmlFor={nameId}>{t('workspace.name')}</label>
                      <input
                        id={nameId}
                        name={nameId}
                        type="text"
                        placeholder={t('workspace.namePlaceholder')}
                        value={draft.name}
                        onChange={event => updateDraft(slotIndex, 'name', event.target.value)}
                        maxLength={80}
                      />
                      <div className="slot-actions">
                        <button type="submit">
                          {!stream && <Plus aria-hidden="true" size={15} strokeWidth={1.8} />}
                          <span>{stream ? t('workspace.update') : t('workspace.add')}</span>
                        </button>
                        {stream && (
                          <button type="button" className="slot-remove" onClick={() => removeSlot(slotIndex)}>
                            {t('workspace.remove')}
                          </button>
                        )}
                      </div>
                      {errors[slotIndex] && <p className="slot-error" role="alert">{errors[slotIndex]}</p>}
                    </form>
                  </>
                )}
              </DroppableSlot>
            )
          })}
          </div>
        </div>
      </DndContext>

      {config.overflow.length > 0 && (
        <section className="overflow-panel" aria-label={t('workspace.overflowTitle')}>
          <h2>{t('workspace.overflowTitle')}</h2>
          <p>{t('workspace.overflowDescription')}</p>
          <ul>
            {config.overflow.map(entry => (
              <li key={entry.streamId}>{t('workspace.overflowItem', {
                number: entry.originalSlot + 1,
                name: config.streams[entry.streamId]?.name ?? t('workspace.unnamedStream'),
              })}</li>
            ))}
          </ul>
        </section>
      )}
    </main>
  )
}

function App() {
  const { i18n, t } = useTranslation()
  const [consent, setConsent] = useState<ConsentState | 'unknown'>(() => readStoredConsent() ?? 'unknown')
  const [storageNotice, setStorageNotice] = useState<StorageNotice | null>(initialStorageNotice)
  const language = activeLanguage(i18n.resolvedLanguage ?? i18n.language)

  useEffect(() => {
    document.documentElement.lang = language
  }, [language])

  function handleConsent(nextConsent: ConsentState) {
    setConsent(nextConsent)
    if (!writeStoredConsent(nextConsent)) setStorageNotice('consent')
  }

  return (
    <div className="app-shell">
      <AppHeader showPolicy={consent === 'granted'} onStorageFailure={setStorageNotice} />
      {storageNotice && (
        <div className="storage-notice" role="status">
          <span>
            {storageNotice === 'language'
              ? t('consent.storageLanguageFailure')
              : storageNotice === 'consent'
                ? t('consent.storageConsentFailure')
                : storageNotice === 'workspace-read'
                  ? t('consent.storageWorkspaceReadFailure')
                  : storageNotice === 'workspace-conflict'
                    ? t('consent.storageWorkspaceConflict')
                  : storageNotice === 'share-read'
                    ? t('consent.storageShareReadFailure')
                    : storageNotice === 'share-write'
                      ? t('consent.storageShareFailure')
                      : t('consent.storageWorkspaceWriteFailure')}
          </span>
          <button type="button" onClick={() => setStorageNotice(null)}>{t('consent.dismissNotice')}</button>
        </div>
      )}
      {consent === 'granted' ? (
        <Workspace onStorageFailure={setStorageNotice} />
      ) : (
        <ConsentGate declined={consent === 'declined'} onConsent={handleConsent} />
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
