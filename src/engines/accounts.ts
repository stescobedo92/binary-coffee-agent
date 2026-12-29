import { authorizationUrl } from './browser'
import { providerName } from '../core/identity'
import type { OpenCode } from '@opencode/sdk'
import { validID, safeText, type Connection, type Emit } from '../core/engine'

// OpenCode can return an empty index while it starts its integrations.
// Use the same bounded wait for interactive sign-in and the login command.
export async function listIntegrations(
  sdk: OpenCode.Interface,
  location: { directory: string },
  startup?: AbortSignal,
) {
  const list = async () => (await sdk.integration.list({ location })).data
  let items = await list()
  if (startup) {
    for (let i = 0; !items.length && i < 40 && !startup.aborted; i++) {
      await Bun.sleep(125)
      if (!startup.aborted) items = await list()
    }
  }
  return items
}

interface Attempt {
  integrationID: string
  attemptID: string
  location: { directory: string }
}

// Only provider IDs, public method labels and user-facing challenges leave this
// adapter. OpenCode owns the credentials. Never echo raw SDK auth exceptions.
export class Accounts {
  private listRevision = 0
  private methods = new Map<string, Connection>()
  private attempt?: Attempt
  private generation = 0
  private timer?: ReturnType<typeof setTimeout>
  constructor(
    private sdk: OpenCode.Interface,
    private location: { directory: string },
    private emit: Emit,
    private refresh: () => Promise<void>,
  ) {}

  get usesChatGPT() {
    return this.methods.get('openai/chatgpt-token-sharing')?.active === true
  }

  async list(startup?: AbortSignal) {
    const version = ++this.listRevision
    const data = await listIntegrations(this.sdk, this.location, startup)
    if (startup?.aborted || version !== this.listRevision) return
    const entries: Connection[] = []
    for (const integration of data) {
      const { id: provider, name, connections } = integration
      if (!validID(provider)) continue
      for (const method of integration.methods) {
        if ((method.type !== 'key' && method.type !== 'oauth') || method.form) continue
        const kind = method.type
        const id = provider + '/' + (method.type === 'oauth' ? method.id : 'key')
        if (!validID(id)) continue
        const active =
          !integration.experimental?.status &&
          !(
            kind === 'oauth' &&
            provider === 'openai' &&
            method.id !== 'chatgpt-token-sharing' &&
            integration.methods.some(
              (other) => other.type === 'oauth' && other.id === 'chatgpt-token-sharing',
            )
          ) &&
          connections.some((c) => !c.status && (c.type === 'env' ? kind === 'key' : c.method === kind))
        entries.push({
          id,
          provider,
          name: providerName(provider, safeText(name)),
          method: method.type === 'oauth' ? safeText(method.label) : 'API',
          kind,
          active,
        })
      }
    }
    const priority = (c: Connection) =>
      (c.active ? -100 : 0) +
      (/legacy/i.test(c.method) ? 20 : 0) +
      (['openai', 'anthropic', 'google', 'xai', 'github-copilot', 'openrouter', 'opencode'].indexOf(
        c.provider,
      ) + 1 || 50)
    entries.sort(
      (a, b) =>
        priority(a) - priority(b) || a.name.localeCompare(b.name) || b.kind.localeCompare(a.kind),
    )
    this.methods = new Map(entries.map((c) => [c.id, c]))
    this.emit({ type: 'connections', items: entries })
  }

  async cancel() {
    clearTimeout(this.timer)
    this.generation++
    const attempt = this.attempt
    this.attempt = undefined
    if (attempt) await this.sdk.integration.oauth.cancel(attempt).catch(() => {})
  }
  async connect(id: string, secret?: string) {
    const entry = this.methods.get(id)
    if (!entry) throw Error('Unknown provider')
    const integrationID = entry.provider
    const location = this.location
    // A second click or Escape can arrive while a previous attempt is closing.
    const closing = secret === undefined ? this.cancel() : undefined
    const generation = this.generation
    if (closing) await closing
    if (generation !== this.generation) return
    if (entry.kind === 'key') {
      if (secret === undefined) return this.emit({ type: 'auth', prompt: { id, kind: 'key' } })
      if (!secret.trim() || secret.length > 8192) throw Error('Invalid key')
      await this.sdk.integration.connect.key({ integrationID, location, key: secret.trim() })
      await this.connected(entry, generation)
      return
    }
    const oauth = this.sdk.integration.oauth
    if (secret !== undefined) {
      if (!this.attempt || this.attempt.integrationID !== integrationID || !secret.trim())
        throw Error('No pending authorization')
      await oauth.complete({ ...this.attempt, code: secret.trim() })
      await this.connected(entry, generation)
      return
    }
    const { data } = await oauth.connect({
      location,
      integrationID,
      methodID: id.slice(integrationID.length + 1),
    })
    const attempt = { location, integrationID, attemptID: data.attemptID }
    if (this.generation !== generation || !authorizationUrl(data.url)) {
      await oauth.cancel(attempt).catch(() => {})
      if (this.generation !== generation) return
      throw Error('HTTPS required')
    }
    this.attempt = attempt
    this.emit({
      type: 'auth',
      prompt: {
        id,
        kind: data.mode === 'code' ? 'code' : 'browser',
        url: data.url,
        instructions: safeText([data.notice, data.instructions].filter(Boolean).join('\n')),
      },
    })
    if (data.mode !== 'auto') return
    const poll = async () => {
      if (this.attempt !== attempt) return
      try {
        const { data: status } = await oauth.status(attempt)
        if (this.attempt !== attempt) return
        if (status.status === 'complete') return await this.connected(entry, generation)
        if (status.status !== 'pending' || Date.now() > data.time.expires) throw Error('Sign-in expired')
        this.timer = setTimeout(poll, 1000)
      } catch {
        if (this.generation === generation) {
          await this.cancel()
          this.emit({ type: 'auth', error: true })
        }
      }
    }
    this.timer = setTimeout(poll, 900)
  }

  private async connected(entry: Connection, generation: number) {
    if (generation !== this.generation) return
    this.attempt = undefined
    await this.refresh()
    if (generation === this.generation) this.emit({ type: 'auth', connected: entry.name })
  }
}
