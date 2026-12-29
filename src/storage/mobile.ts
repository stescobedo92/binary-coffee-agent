import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { isIPv4 } from 'node:net'
import { z } from 'zod'
import type { Client } from '../core/application'
import { brand } from '../ui/icons'
import { terminalText } from '../core/project-tools'
import { safeText } from '../core/engine'

const answer = z.strictObject({
  choices: z.array(z.int().nonnegative()).max(100),
  text: z.string().max(8192).optional(),
})
const decision = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('reply'), id: z.string(), allow: z.boolean() }),
  z.strictObject({
    type: z.literal('answer'),
    id: z.string(),
    answers: z.array(answer).max(64).optional(),
  }),
])
const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    "default-src 'none'; img-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
}
const key = () => randomBytes(32).toString('base64url')
function matches(a: string, b: string) {
  return !!b && /^[a-zA-Z0-9_-]{43}$/.test(a) && timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

export function mobileState(app: Client) {
  const s = app.state
  const task = s.history.at(-1)?.tasks.at(-1)
  const p = s.permissions[0]
  const q = s.questions[0]
  const detail = p ? terminalText(p.details) : ''
  const files = p?.files?.slice(0, 8).map((c) => ({ file: c.file, patch: terminalText(c.patch) }))
  const complete =
    !!p &&
    detail === p.details &&
    files?.length === p.files?.length &&
    !files?.some((c, i) => c.patch !== p.files![i]!.patch)
  return {
    lang: s.lang,
    session: s.active,
    project: s.workspace,
    busy: s.busy,
    error: !!s.error,
    todos: s.todos.slice(0, 50).map((t) => ({ content: terminalText(t.content), status: t.status })),
    task: task && { name: task.name, status: task.status },
    files: s.changes.length,
    permission: p ? { id: p.id, action: p.action, details: detail, files, complete } : undefined,
    question: p ? undefined : q,
  }
}
export type PhoneState = ReturnType<typeof mobileState>
export type Pairing = { url: string; expires: number; paired: boolean; link?: string }
export type MobileConfig = { host?: string; cert?: string; key?: string }
export function mobileBridge(
  app: Client,
  config: MobileConfig = {
    host: process.env.BNCF_MOBILE_HOST,
    cert: process.env.BNCF_MOBILE_CERT,
    key: process.env.BNCF_MOBILE_KEY,
  },
) {
  let live:
    | {
        session: string
        server: Bun.Server<undefined>
        info: Pairing
        timer: ReturnType<typeof setTimeout>
      }
    | undefined
  let starting: symbol | undefined
  function stop() {
    if (!live) return
    clearTimeout(live.timer)
    void live.server.stop(true)
    live = undefined
  }
  function retain() {
    if (
      live &&
      (live.session !== app.state.active ||
        !app.state.options ||
        !app.state.canManageGit ||
        live.info.expires <= Date.now())
    )
      stop()
  }
  async function start(session: string) {
    if (
      live ||
      starting ||
      app.state.active !== session ||
      !app.state.canManageGit ||
      !app.state.options
    )
      throw Error('Unavailable')
    const attempt = Symbol()
    starting = attempt
    try {
      const host = config.host || '127.0.0.1'
      if (
        !isIPv4(host) ||
        !(/^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host) || host === '127.0.0.1')
      )
        throw Error('Private IP required')
      if (
        (host !== '127.0.0.1' || config.cert || config.key) &&
        (!config.cert || !config.key || !isAbsolute(config.cert) || !isAbsolute(config.key))
      )
        throw Error('TLS required')
      const tls =
        config.cert && config.key
          ? { cert: await readFile(config.cert), key: await readFile(config.key) }
          : undefined
      const dir = join(import.meta.dir, '../web')
      const bundle = await Bun.build({
        entrypoints: [join(dir, 'phone.ts')],
        target: 'browser',
        minify: true,
      })
      if (!bundle.success) throw Error('Unavailable')
      const script = await bundle.outputs[0]!.text()
      if (
        app.state.active !== session ||
        !app.state.options ||
        !app.state.canManageGit ||
        starting !== attempt
      )
        throw Error('Unavailable')
      let code = key(),
        token = '',
        attempts = 0,
        processing = false
      const deny = (status = 403) => new Response(null, { status, headers })
      const json = (data: unknown) => Response.json(data, { headers })
      const server = Bun.serve({
        hostname: host,
        port: 0,
        tls,
        development: false,
        maxRequestBodySize: 65536,
        async fetch(req, listener): Promise<Response> {
          const origin = listener.url.origin
          const path = new URL(req.url).pathname
          if (
            !live ||
            live.server !== listener ||
            req.headers.get('host') !== listener.url.host ||
            app.state.active !== session ||
            !app.state.options ||
            !app.state.canManageGit ||
            live.info.expires <= Date.now()
          )
            return deny()
          if (req.method === 'GET') {
            if (path === '/')
              return new Response(
                '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Binary Coffee</title><link rel="stylesheet" href="/phone.css"><main><h1>Binary Coffee</h1><div id="status"></div><section></section><p role="alert"></p></main><script src="/phone.js"></script>',
                { headers: { ...headers, 'Content-Type': 'text/html;charset=utf-8' } },
              )
            if (path === '/brand.png')
              return new Response(brand, { headers: { ...headers, 'Content-Type': 'image/png' } })
            if (path === '/phone.css')
              return new Response(Bun.file(join(dir, 'phone.css')), {
                headers: { ...headers, 'Content-Type': 'text/css' },
              })
            if (path === '/phone.js')
              return new Response(script, { headers: { ...headers, 'Content-Type': 'text/javascript' } })
            return deny()
          }
          if (
            req.method !== 'POST' ||
            req.headers.get('origin') !== origin ||
            req.headers.get('content-type') !== 'application/json'
          )
            return deny()
          const auth = req.headers.get('authorization') ?? ''
          if (!auth.startsWith('Bearer ')) return deny()
          if (path === '/pair') {
            if (++attempts > 10 || !matches(auth.slice(7), code)) return deny()
            code = ''
            token = key()
            live.info.paired = true
            live.info.expires = Date.now() + 30 * 60000
            clearTimeout(live.timer)
            live.timer = setTimeout(stop, 30 * 60000)
            return json({ token })
          }
          if (!matches(auth.slice(7), token)) return deny()
          if (path === '/state') return json(mobileState(app))
          if (path !== '/decision') return deny()
          const parsed = decision.safeParse(await req.json().catch(() => null))
          if (
            !parsed.success ||
            processing ||
            !live ||
            live.server !== listener ||
            app.state.active !== session ||
            !app.state.options ||
            !app.state.canManageGit ||
            live.info.expires <= Date.now()
          )
            return deny(409)
          const a = parsed.data
          const { permission, question } = mobileState(app)
          if (a.type === 'reply') {
            if (a.id !== permission?.id || (a.allow && !permission.complete)) return deny(409)
          } else {
            if (a.id !== question?.id) return deny(409)
            if (
              a.answers &&
              (a.answers.length !== question.fields.length ||
                a.answers.some(({ choices, text }, i) => {
                  const f = question.fields[i]!
                  const count = choices.length + Number(!!text?.trim())
                  return (
                    choices.some((n) => n >= f.options.length) ||
                    new Set(choices).size !== choices.length ||
                    (!f.multiple && count > 1) ||
                    (f.required && !count) ||
                    (!!text && (!f.custom || safeText(text) !== text))
                  )
                }))
            )
              return deny(400)
          }
          processing = true
          try {
            await app.dispatch(a, session)
            return json({ ok: true })
          } catch {
            return deny(409)
          } finally {
            processing = false
          }
        },
      })
      const info: Pairing = { url: server.url.origin, paired: false, expires: Date.now() + 3 * 60000 }
      live = { server, session, info, timer: setTimeout(stop, 3 * 60000) }
      return { ...info, link: info.url + '/#' + code }
    } finally {
      if (starting === attempt) starting = undefined
    }
  }
  return {
    start,
    stop() {
      starting = undefined
      stop()
    },
    retain,
    get active() {
      return !!live
    },
    status() {
      retain()
      return live?.info
    },
  }
}
