import { Workspace, type TabAction, type ViewState } from '../core/workspace'
import type { GitRequest, GitResult } from '../core/git'
import type { DeskRequest, DeskResult } from '../core/desk'
import { DemoEngine, demoFiles, demoModel, seedDemo } from '../engines/demo'

interface Snapshot {
  state: ViewState
  revision: number
  files: string[]
  motion: boolean
}
interface Transport {
  studio?: import('../storage/studio').StudioTransport
  desk?(session: string, request: DeskRequest): Promise<DeskResult>
  git?(session: string, request: GitRequest): Promise<GitResult>
  live: boolean
  image(session: string, id: string): Promise<Blob>
  icon(id: string, light: boolean): string
  snapshot(rev: number, source: string, action?: TabAction): Promise<Snapshot | undefined>
}

export function connect(): Transport {
  const assets = document.getElementById('demo-icons')
  if (location.protocol === 'file:' && assets) return offline(JSON.parse(assets.textContent ?? '{}'))
  const token = location.hash.slice(1) || sessionStorage.getItem('bncf') || ''
  history.replaceState(null, '', '/')
  sessionStorage.setItem('bncf', token)
  let cache: Snapshot | undefined
  return {
    live: true,
    async studio(session, request) {
      const res = await fetch('/studio', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          'X-Bncf-Session': session,
        },
        body: JSON.stringify(request),
      })
      if (!res.ok) throw Error('Unavailable')
      return res.json()
    },
    async desk(session, request) {
      const res = await fetch('/desk', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          'X-Bncf-Session': session,
        },
        body: JSON.stringify(request),
      })
      if (!res.ok) throw Error('Request unavailable')
      return res.json()
    },
    async git(session, request) {
      const res = await fetch('/git', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          'X-Bncf-Session': session,
        },
        body: JSON.stringify(request),
      })
      if (!res.ok) throw Error('Git unavailable')
      return await res.json()
    },
    async image(session, id) {
      const res = await fetch('/image/' + encodeURIComponent(id), {
        headers: {
          Authorization: 'Bearer ' + token,
          'X-Bncf-Session': session,
        },
      })
      if (!res.ok) throw Error('Image unavailable')
      return await res.blob()
    },
    icon: (id, light) => '/icon/' + encodeURIComponent(id) + (light ? '?light' : ''),
    async snapshot(rev, source, action) {
      const base =
        !action && cache?.revision === rev && cache.state.active === source && cache.state.busy
          ? cache
          : undefined
      const res = await fetch(action ? '/action' : '/state?v=' + rev, {
        method: action ? 'POST' : 'GET',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          'X-Bncf-Session': source,
          ...(base ? { 'X-Bncf-Base': String(rev) } : {}),
        },
        keepalive: action?.type === 'draft' && action.text.length <= 14000,
        body: action ? JSON.stringify(action) : undefined,
      })
      if (res.status === 204 || res.status === 409) return
      if (!res.ok) throw Error('Session unavailable')
      const data = await res.json()
      if (data.partial) {
        if (!base || data.state.active !== source) return
        const { models, skills, agents, changes, connections, history, consoleRecords, options } =
          base.state
        const turn = { ...data.state.history[0], changes: history.at(-1)?.changes }
        data.state = {
          ...data.state,
          symbols: base.state.symbols,
          summary: base.state.summary,
          consoleRecords,
          options,
          models,
          skills,
          agents,
          changes,
          connections,
          history: [...history.slice(0, -1), turn],
        }
        data.files = base.files
        data.motion = base.motion
      }
      if (!cache || cache.revision <= data.revision) cache = data
      return data as Snapshot
    },
  }
}

// Portable demonstration. Its session manager, markup and event handlers are the CLI's.
function offline(icons: Record<string, string[]>): Transport {
  const app = new Workspace(new DemoEngine(), { workspace: '~/atlas', branch: 'main' }, 'en', demoModel)
  const ready = (async () => {
    await seedDemo(app)
    for (const [model, text] of [
      ['openai/gpt-5.4', 'Review search logic'],
      ['google/gemini-2.5-pro', 'Validate filters'],
    ] as const) {
      await app.dispatch({ type: 'new' })
      await app.dispatch({ type: 'model', value: model })
      await app.dispatch({ type: 'send', text })
      await app.dispatch({ type: 'reply', id: app.state.permissions[0]!.id, allow: true })
    }
    await app.dispatch({ type: 'close', id: '3' })
    await app.dispatch({ type: 'select', id: '1' })
  })()
  let revision = 0
  return {
    live: false,
    async image(session, id) {
      const uri = session === app.state.active && app.image(id)
      if (!uri) throw Error('Image unavailable')
      return await (await fetch(uri)).blob()
    },
    icon: (id, light) => (icons[id] ?? icons.custom!)[light ? 1 : 0]!,
    async snapshot(_, source, action) {
      await ready
      if (action) await app.dispatch(action, source)
      return { state: app.state, revision: ++revision, files: demoFiles, motion: true }
    },
  }
}
