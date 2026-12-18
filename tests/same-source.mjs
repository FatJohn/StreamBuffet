// Local, opt-in diagnostic only. No test entry point in the production bundle.
import { build, preview } from 'vite'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { resolve } from 'node:path'

const id = process.argv[2]
if (!/^[\w-]{11}$/.test(id ?? '')) throw new Error('Usage: node tests/same-source.mjs VIDEO_ID')
await mkdir('.worktrees', { recursive: true })
const outDir = await mkdtemp(resolve('.worktrees/same-source-'))

function monitor(Player, host, options, videoId) {
  const player = new Player(host, { ...options, videoId })
  const players = window.__sameSourcePlayers ??= new Set()
  players.add(player)
  if (players.size === 1) {
    const timer = setInterval(() => {
      const samples = []
      for (const p of players) {
        if (!p.getIframe()?.isConnected) {
          players.delete(p)
          continue
        }
        const state = p.getPlayerState?.()
        const muted = p.isMuted?.()
        const time = Math.floor(p.getCurrentTime?.() ?? 0)
        samples.push([state ?? '?', muted === true ? 'M' : muted === false ? 'U' : '?', time].join('/'))
      }
      document.title = 'SG probe ' + samples.join(' ')
      if (!players.size) clearInterval(timer)
    }, 500)
  }
  return player
}

const base = '/StreamBuffet/'
const serverOptions = { base, build: { outDir } }
await build({
  ...serverOptions,
  plugins: [{
    name: 'same-source-diagnostic',
    enforce: 'pre',
    transform(code, file) {
      if (file !== resolve('src/player.ts')) return
      const call = 'new api.Player(container, {'
      if (code.split(call).length !== 2) throw new Error('Check player adapter before probing')
      return code.replace(call, 'probePlayer(api.Player, container, {') +
        '\nfunction probePlayer(Player, host, options) { return (' + monitor.toString() +
        ')(Player, host, options, ' + JSON.stringify(id) + ') }'
    },
  }],
})
const server = await preview({ ...serverOptions, preview: { host: '127.0.0.1', port: 0 } })
const root = new URL(base, server.resolvedUrls.local[0])
for (const n of [4, 6, 9]) {
  const snapshot = {
    version: 1,
    layout: { mode: n === 9 ? 'auto' : 'fixed', variant: 'grid', rows: 2, columns: n === 4 ? 2 : 3 },
    slots: Array.from({ length: n }, (_, i) => ({ videoId: 'testSlot00' + i, name: 'Probe ' + (i + 1) })),
    primarySlot: null,
  }
  console.log(n, root.href + '#share/v1/' + Buffer.from(JSON.stringify(snapshot)).toString('base64url'))
}
