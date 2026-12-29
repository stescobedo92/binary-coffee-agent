import { Workspace, type TabAction, type ViewState } from '../core/workspace'
import { DemoEngine, demoFiles, demoModel, seedDemo } from '../engines/demo'

interface Snapshot {
  state: ViewState
  revision: number
  files: string[]
  motion: boolean
}
interface Transport {
  live: boolean
  icon(id: string, light: boolean): string
  snapshot(rev: number, source: string, action?: TabAction): Promise<Snapshot | undefined>
}

export function connect(): Transport {
  const assets = document.getElementById('demo-icons')
  if (location.protocol === 'file:' && assets) return offline(JSON.parse(assets.textContent ?? '{}'))
  const token = location.hash.slice(1) || sessionStorage.getItem('bncf') || ''
  history.replaceState(null, '', '/')
  sessionStorage.setItem('bncf', token)
  return {
    live: true,
    icon: (id, light) => '/icon/' + encodeURIComponent(id) + (light ? '?light' : ''),
    async snapshot(rev, source, action) {
      const res = await fetch(action ? '/action' : '/state?v=' + rev, {
        method: action ? 'POST' : 'GET',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          'X-Bncf-Session': source,
        },
        keepalive: action?.type === 'draft' && action.text.length <= 14000,
        body: action ? JSON.stringify(action) : undefined,
      })
      if (res.status === 204 || res.status === 409) return
      if (!res.ok) throw Error('Session unavailable')
      return (await res.json()) as Snapshot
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
    icon: (id, light) => (icons[id] ?? icons.custom!)[light ? 1 : 0]!,
    async snapshot(_, source, action) {
      await ready
      if (action) await app.dispatch(action, source)
      return { state: app.state, revision: ++revision, files: demoFiles, motion: true }
    },
  }
}
