export type PlaybackState = 'idle' | 'buffering' | 'playing' | 'paused' | 'ended'

export interface PlayerError extends Error {
  readonly code?: number
  readonly embeddingBlocked?: boolean
}

export interface PlayerEvents {
  onState(state: PlaybackState): void
  onError(error: PlayerError): void
  onAutoplayBlocked?(): void
}

export interface Player {
  mount?(container: HTMLElement): void
  play(): void
  pause(): void
  setVolume(volume: number): void
  setMuted(muted: boolean): void
  isMuted?(): boolean
  destroy(): void
}

export type CreatePlayer = (videoId: string, events: PlayerEvents) => Player

type PlayerEntry = { videoId: string; player: Player }

export interface PlayerRegistry {
  ensure(streamId: string, videoId: string, events: PlayerEvents): Player
  release(streamId: string, player: Player): void
  get(streamId: string): Player | undefined
  destroyAll(): void
}

export function createPlayerRegistry(createPlayer: CreatePlayer): PlayerRegistry {
  const entries = new Map<string, PlayerEntry>()

  return {
    ensure(streamId, videoId, events) {
      const current = entries.get(streamId)
      if (current?.videoId === videoId) return current.player

      current?.player.destroy()
      const player = createPlayer(videoId, events)
      entries.set(streamId, { videoId, player })
      return player
    },

    release(streamId, player) {
      const current = entries.get(streamId)
      if (current?.player !== player) return
      entries.delete(streamId)
      player.destroy()
    },

    get(streamId) {
      return entries.get(streamId)?.player
    },

    destroyAll() {
      for (const { player } of entries.values()) player.destroy()
      entries.clear()
    },
  }
}

export class YouTubePlayerError extends Error implements PlayerError {
  readonly code?: number
  readonly embeddingBlocked: boolean

  constructor(message: string, code?: number) {
    super(message)
    this.name = 'YouTubePlayerError'
    this.code = code
    this.embeddingBlocked = code === 101 || code === 150
  }
}

export function isEmbeddingBlockedError(error: PlayerError): boolean {
  return error.embeddingBlocked === true || error.code === 101 || error.code === 150
}

interface YouTubePlayerInstance {
  mute(): void
  unMute(): void
  isMuted(): boolean
  setVolume(volume: number): void
  playVideo(): void
  pauseVideo(): void
  destroy(): void
}

interface YouTubeIframeApi {
  Player: new (
    element: HTMLElement,
    options: {
      videoId: string
      playerVars: Record<string, number | string>
      events: {
        onReady(event: { target: YouTubePlayerInstance }): void
        onStateChange(event: { data: number }): void
        onError(event: { data: number }): void
        onAutoplayBlocked?(): void
      }
    },
  ) => YouTubePlayerInstance
}

declare global {
  interface Window {
    YT?: YouTubeIframeApi
    onYouTubeIframeAPIReady?: () => void
  }
}

const IFRAME_API_URL = 'https://www.youtube.com/iframe_api'
const API_LOAD_TIMEOUT_MS = 15_000
let iframeApiPromise: Promise<YouTubeIframeApi> | null = null

function apiLoadError(message: string): YouTubePlayerError {
  return new YouTubePlayerError(message)
}

export function loadYouTubeIframeApi(): Promise<YouTubeIframeApi> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(apiLoadError('YouTube IFrame API requires a browser.'))
  }

  if (window.location.hash) return Promise.reject(apiLoadError('Cannot embed with a URL fragment.'))
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (iframeApiPromise) return iframeApiPromise

  iframeApiPromise = new Promise<YouTubeIframeApi>((resolve, reject) => {
    let settled = false
    let timeout: ReturnType<typeof setTimeout> | undefined
    const previousReady = window.onYouTubeIframeAPIReady
    let script = document.querySelector<HTMLScriptElement>(`script[src="${IFRAME_API_URL}"]`)
    let createdScript = false

    const cleanup = () => {
      if (timeout) clearTimeout(timeout)
      if (script) {
        script.removeEventListener('load', onLoad)
        script.removeEventListener('error', onError)
      }
      if (window.onYouTubeIframeAPIReady === onReady) window.onYouTubeIframeAPIReady = previousReady
    }

    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      cleanup()
      if (error) {
        reject(error)
      } else if (window.YT?.Player) {
        resolve(window.YT)
      } else {
        reject(apiLoadError('YouTube IFrame API did not expose a player.'))
      }
    }

    const checkReady = () => {
      if (window.YT?.Player) finish()
    }

    const onLoad = () => checkReady()
    const onError = () => {
      if (createdScript) script?.remove()
      finish(apiLoadError('YouTube IFrame API failed to load.'))
    }
    const onReady = () => {
      try {
        previousReady?.()
      } catch {
        // A pre-existing callback must not prevent this app from checking YT.
      }
      checkReady()
    }

    window.onYouTubeIframeAPIReady = onReady
    if (script) {
      script.addEventListener('load', onLoad)
      script.addEventListener('error', onError)
    } else {
      const nextScript = document.createElement('script')
      script = nextScript
      createdScript = true
      nextScript.src = IFRAME_API_URL
      nextScript.async = true
      nextScript.addEventListener('load', onLoad)
      nextScript.addEventListener('error', onError)
      document.head.appendChild(nextScript)
    }

    timeout = setTimeout(() => {
      if (createdScript) script?.remove()
      finish(apiLoadError('YouTube IFrame API timed out.'))
    }, API_LOAD_TIMEOUT_MS)
    checkReady()
  }).catch(error => {
    iframeApiPromise = null
    throw error
  })

  return iframeApiPromise
}

function stateFromYouTube(value: number): PlaybackState {
  switch (value) {
    case 0:
      return 'ended'
    case 1:
      return 'playing'
    case 2:
      return 'paused'
    case 3:
      return 'buffering'
    case 5:
    default:
      return 'idle'
  }
}

function messageForYouTubeError(code: number): string {
  switch (code) {
    case 2:
      return 'YouTube rejected the video ID.'
    case 5:
      return 'The YouTube HTML5 player could not load.'
    case 100:
      return 'The YouTube video is unavailable.'
    case 101:
    case 150:
      return 'This video cannot be embedded.'
    case 153:
      return 'YouTube could not verify the embed request.'
    default:
      return 'YouTube could not load this video.'
  }
}

export const createYouTubePlayer: CreatePlayer = (videoId, events) => {
  let instance: YouTubePlayerInstance | null = null
  let mounted = false
  let destroyed = false
  let desiredMuted = true
  let desiredVolume = 100

  const player: Player = {
    mount(container) {
      if (mounted || destroyed) return
      mounted = true

      void loadYouTubeIframeApi()
        .then(api => {
          if (destroyed) return
          if (window.location.hash) throw apiLoadError('Cannot embed with a URL fragment.')
          instance = new api.Player(container, {
            videoId,
            playerVars: {
              autoplay: 0,
              controls: 1,
              playsinline: 1,
              ...(window.location.origin !== 'null' ? { origin: window.location.origin } : {}),
            },
            events: {
              onReady(event) {
                if (destroyed) return
                try {
                  event.target.setVolume(desiredVolume)
                  if (desiredMuted) event.target.mute()
                  else event.target.unMute()
                } catch (error) {
                  if (!destroyed) {
                    events.onError(error instanceof Error
                      ? error
                      : new YouTubePlayerError('YouTube player controls are unavailable.'))
                  }
                  return
                }
                events.onState('idle')
              },
              onStateChange(event) {
                if (!destroyed) events.onState(stateFromYouTube(event.data))
              },
              onError(event) {
                if (!destroyed) events.onError(new YouTubePlayerError(messageForYouTubeError(event.data), event.data))
              },
              onAutoplayBlocked() {
                if (!destroyed) events.onAutoplayBlocked?.()
              },
            },
          })
        })
        .catch(error => {
          if (!destroyed) {
            events.onError(error instanceof Error ? error : apiLoadError('YouTube IFrame API failed to load.'))
          }
        })
    },

    play() {
      instance?.playVideo()
    },

    pause() {
      instance?.pauseVideo()
    },

    setVolume(volume) {
      desiredVolume = Math.round(Math.max(0, Math.min(100, volume)))
      instance?.setVolume(desiredVolume)
    },

    setMuted(muted) {
      desiredMuted = muted
      if (muted) instance?.mute()
      else instance?.unMute()
    },

    isMuted() {
      return instance?.isMuted() ?? desiredMuted
    },

    destroy() {
      if (destroyed) return
      destroyed = true
      const current = instance
      instance = null
      try {
        current?.destroy()
      } catch {
        // The API may already have removed the iframe during navigation.
      }
    },
  }

  return player
}
