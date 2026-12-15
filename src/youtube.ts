const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/

export function isYouTubeVideoId(value: string): boolean {
  return VIDEO_ID_PATTERN.test(value)
}

export function parseYouTubeUrl(value: string): string | null {
  const input = value.trim()
  if (!input) return null

  let url: URL
  try {
    url = new URL(input.includes('://') ? input : `https://${input}`)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null

  const hostname = url.hostname.toLowerCase().replace(/^www\./, '')
  let videoId: string | null = null

  if (hostname === 'youtu.be') {
    videoId = url.pathname.split('/').filter(Boolean)[0] ?? null
  } else if (hostname === 'youtube.com' || hostname === 'm.youtube.com') {
    if (url.pathname === '/watch') {
      videoId = url.searchParams.get('v')
    } else if (url.pathname.startsWith('/live/')) {
      videoId = url.pathname.split('/').filter(Boolean)[1] ?? null
    }
  }

  return videoId && isYouTubeVideoId(videoId) ? videoId : null
}

export function canonicalYouTubeUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`
}
