import { createRoot } from 'react-dom/client'
import { useRef, useState, type FormEvent } from 'react'
import { useStore } from 'zustand'
import {
  addStreamToConfig,
  changeLayout,
  getGridSlotCount,
  getLayoutMode,
  getStreamCount,
  MAX_FIXED_STREAMS,
  type Configuration,
  type LayoutMode,
  updateStreamAtSlot,
} from './store'
import { canonicalYouTubeUrl, parseYouTubeUrl } from './youtube'
import { createGridStore } from './store'
import './style.css'

const grid = createGridStore({
  version: 1,
  id: 'default',
  name: '預設配置',
  layout: { rows: 2, columns: 2, mode: 'fixed' },
  slots: [null, null, null, null],
  streams: {},
  primarySlot: null,
  overflow: [],
})

type Draft = { url: string; name: string }

function createDraft(config: Configuration, slotIndex: number): Draft {
  const streamId = config.slots[slotIndex]
  const stream = streamId ? config.streams[streamId] : undefined
  return {
    url: stream ? canonicalYouTubeUrl(stream.videoId) : '',
    name: stream?.name ?? '',
  }
}

function errorMessage(error: 'duplicate' | 'fixed-limit' | 'missing-slot'): string {
  switch (error) {
    case 'duplicate':
      return '這部影片已在其他格，請使用不同的 YouTube 網址。'
    case 'fixed-limit':
      return '固定版面最多保留六路，未新增第七路。'
    case 'missing-slot':
      return '這個格位目前沒有可更新的串流。'
  }
}

function App() {
  const config = useStore(grid, state => state.config)
  const [drafts, setDrafts] = useState<Record<number, Draft>>({})
  const [errors, setErrors] = useState<Record<number, string>>({})
  const [performanceWarning, setPerformanceWarning] = useState(false)
  const performanceWarningShown = useRef(false)
  const mode = getLayoutMode(config.layout)
  const slotCount = getGridSlotCount(config)
  const streamCount = getStreamCount(config)

  function draftFor(slotIndex: number): Draft {
    return drafts[slotIndex] ?? createDraft(config, slotIndex)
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

  function submitSlot(event: FormEvent<HTMLFormElement>, slotIndex: number) {
    event.preventDefault()
    const draft = draftFor(slotIndex)
    const videoId = parseYouTubeUrl(draft.url)
    if (!videoId) {
      setErrors(current => ({ ...current, [slotIndex]: '請輸入有效的 YouTube watch、youtu.be 或 live 網址。' }))
      return
    }

    const streamId = config.slots[slotIndex]
    const result = streamId
      ? updateStreamAtSlot(config, slotIndex, videoId, draft.name)
      : addStreamToConfig(config, videoId, draft.name, slotIndex)

    if (!result.changed) {
      setErrors(current => ({ ...current, [slotIndex]: errorMessage(result.error) }))
      return
    }

    grid.setState({ config: result.config })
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
    }
  }

  function updateLayout(field: 'rows' | 'columns' | 'mode', value: string) {
    const nextLayout = {
      rows: field === 'rows' ? Number(value) : config.layout.rows,
      columns: field === 'columns' ? Number(value) : config.layout.columns,
      mode: (field === 'mode' ? value : mode) as LayoutMode,
    }
    grid.setState({ config: changeLayout(config, nextLayout) })
    setErrors({})
  }

  const gridStyle = mode === 'auto'
    ? { gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }
    : { gridTemplateColumns: `repeat(${config.layout.columns}, minmax(200px, 1fr))` }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1 className="brand-title">
            <svg aria-hidden="true" viewBox="0 0 20 20" className="brand-mark">
              <path d="M0 0h9v9H0zM11 0h9v9h-9zM0 11h9v9H0zM11 11h9v9h-9z" />
            </svg>
            StreamGrid
          </h1>
          <p className="brand-subtitle">本機排列 YouTube 串流</p>
        </div>
        <span className="layout-summary">
          {config.name} · {config.layout.columns} × {config.layout.rows} · {mode === 'fixed' ? '固定' : '自動排列'}
        </span>
      </header>

      <main className="app-main">
        <section className="toolbar" aria-label="版面設定">
          <div className="toolbar-fields">
            <label>
              版面模式
              <select aria-label="版面模式" value={mode} onChange={event => updateLayout('mode', event.target.value)}>
                <option value="fixed">固定版面</option>
                <option value="auto">自動排列</option>
              </select>
            </label>
            <label>
              列
              <select aria-label="列" value={config.layout.rows} onChange={event => updateLayout('rows', event.target.value)}>
                {[1, 2, 3].map(value => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label>
              欄
              <select aria-label="欄" value={config.layout.columns} onChange={event => updateLayout('columns', event.target.value)}>
                {[1, 2, 3].map(value => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
          </div>
          <p className="toolbar-status" aria-live="polite">
            已加入 {streamCount} 路{mode === 'fixed' ? `／固定上限 ${MAX_FIXED_STREAMS} 路` : ''}
          </p>
        </section>

        {performanceWarning && (
          <div className="notice notice-warning" role="alert" data-testid="performance-warning">
            已超過六路串流，較多格位可能影響裝置效能。
            <button type="button" onClick={() => setPerformanceWarning(false)}>關閉提醒</button>
          </div>
        )}

        <p className="grid-hint" role="status">每格至少 200 × 200px；視窗較小時可捲動。網址只在本機解析，尚未建立播放器。</p>

        <div className="grid-viewport">
          <div className="stream-grid" data-testid="stream-grid" style={gridStyle}>
            {Array.from({ length: slotCount }, (_, slotIndex) => {
              const streamId = config.slots[slotIndex]
              const stream = streamId ? config.streams[streamId] : undefined
              const draft = draftFor(slotIndex)
              const blocked = mode === 'fixed' && slotIndex >= MAX_FIXED_STREAMS
              const urlId = `url-${slotIndex}`
              const nameId = `name-${slotIndex}`
              return (
                <article className={`stream-slot${blocked ? ' stream-slot-blocked' : ''}`} data-testid={`grid-slot-${slotIndex + 1}`} key={slotIndex}>
                  <div className="slot-heading">
                    <span>第 {slotIndex + 1} 格</span>
                    {stream && <span className="slot-state">已加入</span>}
                  </div>
                  {blocked ? (
                    <p className="slot-blocked-message">固定版面最多六格可加入串流。</p>
                  ) : (
                    <form className="slot-form" onSubmit={event => submitSlot(event, slotIndex)}>
                      <label htmlFor={urlId}>YouTube 網址</label>
                      <input
                        id={urlId}
                        name={urlId}
                        type="text"
                        inputMode="url"
                        placeholder="watch、youtu.be 或 live"
                        value={draft.url}
                        onChange={event => updateDraft(slotIndex, 'url', event.target.value)}
                        autoComplete="off"
                      />
                      <label htmlFor={nameId}>名稱</label>
                      <input
                        id={nameId}
                        name={nameId}
                        type="text"
                        placeholder="例如：台北"
                        value={draft.name}
                        onChange={event => updateDraft(slotIndex, 'name', event.target.value)}
                        maxLength={80}
                      />
                      <button type="submit">{stream ? '更新這格' : '加入這格'}</button>
                      {errors[slotIndex] && <p className="slot-error" role="alert">{errors[slotIndex]}</p>}
                    </form>
                  )}
                </article>
              )
            })}
          </div>
        </div>

        {config.overflow.length > 0 && (
          <section className="overflow-panel" aria-label="待恢復串流">
            <h2>待恢復串流</h2>
            <p>目前格位較少，以下項目保留原位置；擴大版面後會恢復，不會建立暫存播放器。</p>
            <ul>
              {config.overflow.map(entry => (
                <li key={entry.streamId}>
                  第 {entry.originalSlot + 1} 格：{config.streams[entry.streamId]?.name ?? '未命名串流'}
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
