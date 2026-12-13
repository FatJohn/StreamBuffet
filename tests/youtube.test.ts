import { expect, test } from 'vitest'
import { canonicalYouTubeUrl, parseYouTubeUrl } from '../src/youtube'

test('解析 watch、youtu.be 與 live 網址為同一 video ID', () => {
  const videoId = 'dQw4w9WgXcQ'
  expect(parseYouTubeUrl(`https://www.youtube.com/watch?v=${videoId}&list=demo`)).toBe(videoId)
  expect(parseYouTubeUrl(`https://youtu.be/${videoId}?si=demo`)).toBe(videoId)
  expect(parseYouTubeUrl(`https://www.youtube.com/live/${videoId}?feature=share`)).toBe(videoId)
  expect(canonicalYouTubeUrl(videoId)).toBe(`https://www.youtube.com/watch?v=${videoId}`)
})

test('無效或非 YouTube 網址不會被解析', () => {
  expect(parseYouTubeUrl('not a URL')).toBeNull()
  expect(parseYouTubeUrl('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull()
  expect(parseYouTubeUrl('https://www.youtube.com/watch?v=short')).toBeNull()
  expect(parseYouTubeUrl('https://www.youtube.com/live/')).toBeNull()
  expect(parseYouTubeUrl('ftp://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull()
  expect(parseYouTubeUrl('file://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull()
})
