import { createRoot } from 'react-dom/client'
import { useStore } from 'zustand'
import { createGridStore } from './store'
import './style.css'

const grid = createGridStore({
  version: 1,
  id: 'default',
  name: '預設配置',
  layout: { rows: 2, columns: 2 },
  slots: [null, null, null, null],
  streams: {},
  primarySlot: null,
  overflow: [],
})

function App() {
  const { name, layout } = useStore(grid, state => state.config)
  return (
    <div className="flex min-h-dvh flex-col bg-black text-zinc-50">
      <header className="flex items-center gap-5 border-b border-zinc-800 bg-[#111113] px-6 py-4">
        <h1 className="flex items-center gap-2 font-semibold tracking-tight">
          <svg aria-hidden="true" viewBox="0 0 20 20" className="size-5 fill-[#2DD4BF]">
            <path d="M0 0h9v9H0zM11 0h9v9h-9zM0 11h9v9H0zM11 11h9v9h-9z" />
          </svg>
          StreamGrid
        </h1>
        <span className="border-l border-zinc-800 pl-5 text-sm text-zinc-400">
          {name} · {layout.columns} × {layout.rows}
        </span>
      </header>
      <main className="grid grow place-items-center text-sm text-zinc-400">
        尚未加入串流
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
