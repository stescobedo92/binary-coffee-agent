import { join } from 'node:path'
import { brand, iconSource } from '../ui/icons'
import type { Client } from '../core/application'
import type { TabAction, ViewState } from '../core/workspace'
import { gitRequest } from '../core/git'
import { gitActions } from '../storage/git-actions'
import { preferences, scheduleAction } from '../storage/preferences'
import { deskRequest, githubActions } from '../storage/github'
import { previewer } from '../storage/preview'
import { studio, studioRequest } from '../storage/studio'
import { imageInput, imageLimit, maxImageInput } from '../core/images'

export function validAction(value: unknown): value is TabAction {
  if (!value || typeof value !== 'object' || !('type' in value)) return false
  const a = value as Record<string, unknown>
  switch (a.type) {
    case 'inspectEdit':
    case 'toggleLine':
    case 'decideEdit': {
      if (typeof a.id !== 'string' || !/^[0-9a-f-]{36}$/.test(a.id)) return false
      if (a.type === 'toggleLine')
        return (
          Number.isSafeInteger(a.line) &&
          (a.group === undefined || a.group === 'block' || a.group === 'all')
        )
      if (a.type === 'inspectEdit') return true
      return (
        a.confirmed === true &&
        Array.isArray(a.rejected) &&
        a.rejected.length <= 8000 &&
        a.rejected.every(Number.isSafeInteger)
      )
    }
    case 'compact':
    case 'resume':
      return a.confirmed === true
    case 'autoCompact':
      return typeof a.enabled === 'boolean'
    case 'fallback':
      return a.confirmed === true && typeof a.value === 'string' && a.value.length <= 512
    case 'forgetRule':
      return (
        (a.scope === 'session' || a.scope === 'project') &&
        typeof a.key === 'string' &&
        /^[a-f0-9]{64}$/.test(a.key)
      )
    case 'symbols':
      return typeof a.query === 'string' && a.query.length <= 200 && !/[\x00-\x1f]/.test(a.query)
    case 'debug':
      return (
        a.file === undefined ||
        (typeof a.file === 'string' &&
          a.file.length <= 1024 &&
          !!a.file.trim() &&
          !/[\x00-\x1f]/.test(a.file))
      )
    case 'configure':
      return preferences.safeParse(a.options).success
    case 'schedule':
      return scheduleAction.safeParse(value).success
    case 'openProject':
      return a.choice === 'trust' || a.choice === 'restricted' || a.choice === 'quit'
    case 'activate':
    case 'cancelAuth':
    case 'resumeQueue':
      return true
    case 'attach':
      return imageInput(a.uri)
    case 'detach':
    case 'unqueue':
    case 'steer':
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
        (a.steer === undefined || a.steer === true) &&
        typeof a.text === 'string' &&
        a.text.length <= 64000 &&
        (a.imageIDs === undefined ||
          (Array.isArray(a.imageIDs) &&
            a.imageIDs.length <= imageLimit &&
            a.imageIDs.every((id) => typeof id === 'string' && id.length === 36))) &&
        (a.skill === undefined || typeof a.skill === 'string')
      )
    case 'reply':
      return (
        typeof a.id === 'string' &&
        typeof a.allow === 'boolean' &&
        (a.remember === undefined || (a.allow && (a.remember === 'session' || a.remember === 'project')))
      )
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
    case 'restore':
      return typeof a.id === 'string' && /^[0-9a-f-]{36}$/.test(a.id) && a.confirmed === true
    case 'worktree':
      return a.confirmed === true
    case 'team':
      return typeof a.goal === 'string' && !!a.goal.trim() && a.goal.length <= 4000
    case 'verification':
    case 'verify':
      return (
        (a.type === 'verification' && (a.value === 'off' || a.value === 'fix')) ||
        a.value === 'both' ||
        a.value === 'tests' ||
        a.value === 'review'
      )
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
    "default-src 'none'; img-src 'self' blob:; style-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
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
  const styleNonce = crypto.randomUUID()
  // xterm 6 creates a separate, empty then populated scrollbar style on
  // window.document outside documentOverride. Pin just those two static rules.
  const scrollbarStyles =
    "'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=' 'sha256-MzKrSIqJ4QBH9QkLSwzxg7eU+GKCEAxSP2mkIiQGhEk='"
  const pageHeaders = {
    ...headers,
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': headers['Content-Security-Policy'].replace(
      "style-src 'self'",
      "style-src 'self' 'nonce-" + styleNonce + "' " + scrollbarStyles,
    ),
  }
  const html = (await Bun.file(join(root, 'index.html')).text()).replace(
    '<link rel="stylesheet" href="/xterm.css"',
    '<link nonce="' + styleNonce + '" rel="stylesheet" href="/xterm.css"',
  )
  const gitLocks = new Set<string>()
  const git = gitActions(() => app.state, gitLocks)
  const github = githubActions(() => app.state, gitLocks)
  const preview = previewer()
  const tools = studio(app)
  let revision = 0
  const off = app.subscribe(() => revision++)
  // Completed turns, catalogs and file lists can dwarf a streamed token.
  // Reuse them only when the requesting client has the exact same base.
  type Base = Pick<
    ViewState,
    | 'models'
    | 'skills'
    | 'agents'
    | 'changes'
    | 'connections'
    | 'consoleRecords'
    | 'options'
    | 'symbols'
    | 'summary'
  >
  let base:
    | (Base & { revision: number; turn: ViewState['history'][number]; trackedFiles?: string[] })
    | undefined
  const json = (previous?: string | null) => {
    const {
      history,
      models,
      skills,
      agents,
      changes,
      connections,
      trackedFiles,
      consoleRecords,
      options,
      symbols,
      summary,
      ...live
    } = app.state
    const turn = history.at(-1)
    const partial =
      base &&
      turn &&
      previous === String(base.revision) &&
      turn === base.turn &&
      base.models === models &&
      base.skills === skills &&
      base.agents === agents &&
      base.changes === changes &&
      base.trackedFiles === trackedFiles &&
      base.connections === connections &&
      base.consoleRecords === consoleRecords &&
      base.symbols === symbols &&
      base.summary === summary &&
      base.options === options
    base = turn
      ? {
          revision,
          turn,
          models,
          skills,
          agents,
          changes,
          connections,
          trackedFiles,
          consoleRecords,
          symbols,
          summary,
          options,
        }
      : undefined
    // Changes are immutable between replacements of the session's changes array.
    // Do not retransmit large patches on every token.
    if (partial)
      return Response.json(
        { revision, partial: true, state: { ...live, history: [{ ...turn, changes: undefined }] } },
        { headers },
      )
    return Response.json(
      {
        revision,
        state: {
          ...live,
          history,
          models,
          skills,
          agents,
          changes,
          connections,
          consoleRecords,
          symbols,
          summary,
          options,
        },
        files: trackedFiles ?? files,
        motion,
      },
      { headers },
    )
  }
  const forbidden = () => new Response(null, { status: 403, headers })
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    maxRequestBodySize: (maxImageInput * 4) / 3 + 1024,
    async fetch(req, server) {
      const url = new URL(req.url)
      const origin = req.headers.get('origin')
      if (req.headers.get('host') !== server.url.host || (origin && origin !== server.url.origin))
        return forbidden()
      const path = url.pathname
      if (req.method === 'GET') {
        if (path === '/') return new Response(html, { headers: pageHeaders })
        if (path === '/app.css') return new Response(Bun.file(join(root, 'app.css')), { headers })
        if (path === '/xterm.css')
          return new Response(Bun.file(join(root, '../../node_modules/@xterm/xterm/css/xterm.css')), {
            headers,
          })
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
      if (req.method === 'GET' && /^\/image\/[a-f0-9-]{36}$/.test(path)) {
        if (req.headers.get('x-bncf-session') !== app.state.active) return forbidden()
        const uri = app.image(path.slice(7))
        if (!imageInput(uri)) return new Response(null, { status: 404, headers })
        return new Response(Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64'), {
          headers: { ...headers, 'Content-Type': uri.slice(5, uri.indexOf(';')) },
        })
      }
      if (path === '/state' && req.method === 'GET') {
        if (url.searchParams.get('v') === String(revision))
          return new Response(null, { status: 204, headers })
        return json(req.headers.get('x-bncf-base'))
      }
      if (
        (path === '/action' || path === '/git' || path === '/desk' || path === '/studio') &&
        req.method === 'POST' &&
        origin === server.url.origin &&
        req.headers.get('content-type') === 'application/json'
      ) {
        const action = await req.json().catch(() => null)
        const source = req.headers.get('x-bncf-session')
        const state = app.state
        if (!source || source !== state.active) return new Response(null, { status: 409, headers })
        if (path === '/studio') {
          if (state.startup || !state.options || !state.canManageGit) return forbidden()
          const parsed = studioRequest.safeParse(action)
          if (!parsed.success) return new Response(null, { status: 400, headers })
          return Response.json(await tools.run(source, parsed.data), { headers })
        }
        if (path === '/desk') {
          if (state.startup || !state.options || !state.canManageGit) return forbidden()
          const parsed = deskRequest.safeParse(action)
          if (!parsed.success) return new Response(null, { status: 400, headers })
          const a = parsed.data
          const result =
            a.action === 'preview'
              ? await preview.capture(a.url, server.url.port, a.lossless)
              : await github(a)
          return Response.json(result, { headers })
        }
        if (path === '/git') {
          if (!gitRequest(action)) return new Response(null, { status: 400, headers })
          return Response.json(await git(action), { headers })
        }
        if (!validAction(action)) return new Response(null, { status: 400, headers })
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
      tools.stop()
      preview.stop()
      off()
      void server.stop(true)
    },
  }
}
