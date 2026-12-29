import { join } from 'node:path'
import { brand, iconSource } from '../ui/icons'
import type { Client } from '../core/application'
import type { TabAction } from '../core/workspace'

export function validAction(value: unknown): value is TabAction {
  if (!value || typeof value !== 'object' || !('type' in value)) return false
  const a = value as Record<string, unknown>
  switch (a.type) {
    case 'openProject':
      return a.choice === 'trust' || a.choice === 'restricted' || a.choice === 'quit'
    case 'activate':
    case 'cancelAuth':
    case 'resumeQueue':
      return true
    case 'unqueue':
      return typeof a.id === 'string' && a.id.length === 36
    case 'auth':
      return (
        typeof a.id === 'string' &&
        (a.secret === undefined || (typeof a.secret === 'string' && a.secret.length <= 8192))
      )
    case 'draft':
      return typeof a.text === 'string' && a.text.length <= 64000
    case 'mcp':
      return typeof a.server === 'string' && typeof a.connect === 'boolean'
    case 'send':
      return (
        typeof a.text === 'string' &&
        a.text.length <= 64000 &&
        (a.skill === undefined || typeof a.skill === 'string')
      )
    case 'reply':
      return typeof a.id === 'string' && typeof a.allow === 'boolean'
    case 'answer':
      return (
        typeof a.id === 'string' &&
        (a.answers === undefined ||
          (Array.isArray(a.answers) &&
            a.answers.length <= 64 &&
            a.answers.every(
              (x) =>
                x &&
                Array.isArray(x.choices) &&
                x.choices.every(Number.isSafeInteger) &&
                (x.text === undefined || (typeof x.text === 'string' && x.text.length <= 8192)),
            )))
      )
    case 'model':
    case 'agent':
    case 'lang':
      return typeof a.value === 'string'
    case 'effort':
      return typeof a.value === 'string' && a.value.length > 0 && a.value.length <= 128
    case 'mode':
      return typeof a.value === 'string' && ['ask', 'agent', 'auto', 'bypass'].includes(a.value)
    case 'delete':
      return typeof a.id === 'string' && /^[1-9]\d{0,14}$/.test(a.id) && a.confirmed === true
    case 'select':
    case 'close':
      return typeof a.id === 'string'
    case 'new':
    case 'cancel':
      return true
    default:
      return false
  }
}

const headers = {
  'Content-Security-Policy':
    "default-src 'none'; img-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
}
export const unknownIcon =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2 21 7v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10" stroke="#01cd6a" fill="none" stroke-width="2"/></svg>'

export async function serve(app: Client, files: string[], motion: boolean) {
  const root = import.meta.dir
  const bundle = await Bun.build({
    entrypoints: [join(root, 'client.ts')],
    target: 'browser',
    minify: true,
  })
  if (!bundle.success) throw new Error(bundle.logs.map((log) => log.message).join('\n'))
  const token = crypto.randomUUID()
  let revision = 0
  const off = app.subscribe(() => revision++)
  const json = () => Response.json({ revision, state: app.state, files, motion }, { headers })
  const forbidden = () => new Response(null, { status: 403, headers })
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    maxRequestBodySize: 300000,
    async fetch(req, server) {
      const url = new URL(req.url)
      const origin = req.headers.get('origin')
      if (req.headers.get('host') !== server.url.host || (origin && origin !== server.url.origin))
        return forbidden()
      const path = url.pathname
      if (req.method === 'GET') {
        if (path === '/') return new Response(Bun.file(join(root, 'index.html')), { headers })
        if (path === '/app.css') return new Response(Bun.file(join(root, 'app.css')), { headers })
        if (path === '/app.js')
          return new Response(bundle.outputs[0], {
            headers: { ...headers, 'Content-Type': 'text/javascript' },
          })
        if (path === '/brand.png')
          return new Response(brand, { headers: { ...headers, 'Content-Type': 'image/png' } })
        if (path.startsWith('/icon/')) {
          const svg = iconSource(path.slice(6), url.searchParams.has('light')) ?? unknownIcon
          return new Response(svg, {
            headers: {
              ...headers,
              'Content-Type': 'image/svg+xml',
              'Cache-Control': 'private, max-age=3600',
            },
          })
        }
      }
      if (req.headers.get('authorization') !== 'Bearer ' + token) return forbidden()
      if (path === '/state' && req.method === 'GET') {
        if (url.searchParams.get('v') === String(revision))
          return new Response(null, { status: 204, headers })
        return json()
      }
      if (
        path === '/action' &&
        req.method === 'POST' &&
        origin === server.url.origin &&
        req.headers.get('content-type') === 'application/json'
      ) {
        const action = await req.json().catch(() => null)
        if (!validAction(action)) return new Response(null, { status: 400, headers })
        const source = req.headers.get('x-bncf-session')
        if (!source || source !== app.state.active) return new Response(null, { status: 409, headers })
        await app.dispatch(action, source)
        if (action.type === 'draft') return new Response(null, { status: 204, headers })
        return json()
      }
      return forbidden()
    },
  })
  return {
    url: server.url.href + '#' + token,
    stop() {
      off()
      void server.stop(true)
    },
  }
}
