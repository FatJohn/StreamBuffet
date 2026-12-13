export type PlaybackState = 'idle' | 'buffering' | 'playing' | 'paused' | 'ended'

export interface Player {
  play(): void
  pause(): void
  setVolume(volume: number): void
  setMuted(muted: boolean): void
  destroy(): void
}

export type CreatePlayer = (
  videoId: string,
  events: {
    onState(state: PlaybackState): void
    onError(error: Error): void
  },
) => Player
