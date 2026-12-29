import { mkdir } from 'node:fs/promises'
import { appHome, projectKey, projectRoot } from '../storage/project'
import { join } from 'node:path'
import type { OpenCode, OpenCodeEvent } from '@opencode/sdk'
import {
  validID,
  message,
  safeText,
  type Change,
  type Emit,
  type Engine,
  type Mode,
  type Prompt,
  type Answer,
  type Todo,
} from '../core/engine'
import { identity, providerName } from '../core/identity'
import { Accounts } from './accounts'
import { loadMcp } from './mcp'
import { readTodos, failureKind, questionForm, shellFailure, toolChanges } from './agent-tools'
import { autoEligible } from './auto'
import { VerificationRun } from './verification'
import type { TestPlan } from '../storage/test-runner'
import { capture, confirmed, restoreFile, reviewEdits } from '../storage/checkpoints'
import { CodeIndex } from '../storage/code-index'
import { fingerprint, LoopGuard, matchingRule, outcomeFingerprint, type ToolCall } from './safeguards'
import { providerUnavailable } from '../core/continuity'
import type { Checkpoint } from '../core/engine'

// The SDK prefixes exported tool names with the server ID. Longer IDs win
// when two servers share a prefix, e.g. github and github_enterprise.
export function mcpOwner(name: string, servers: readonly string[]) {
  return servers.find((id) =>
    [id, id.replace(/[^a-zA-Z0-9_-]/g, '_')].some(
      (prefix) => name.startsWith(prefix + '_') || name.startsWith('mcp__' + prefix + '__'),
    ),
  )
}

// Only persist an allowlisted, short description. Tool arguments, shell
// commands, raw results and reasoning deltas never go into the activity log.
function toolDetail(name: string, input: Record<string, unknown>) {
  const value = ['read', 'write', 'edit', 'list', 'glob', 'grep'].includes(name)
    ? (input.filePath ?? input.path)
    : ['bash', 'shell', 'task'].includes(name)
      ? input.description
      : undefined
  if (typeof value !== 'string') return
  return message(value).replace(/\s+/g, ' ').slice(0, 140)
}

const instructions: Record<Mode, string> = {
  agent:
    'Use available workspace tools and relevant MCP tools to carry out the requested task. ' +
    'Once the user has given enough information, start with the tool call. Do not repeat or paraphrase a plan, preamble, or promise to act between tool calls, including after a user decision. The UI already shows tool activity. Report only new results, blockers, or decisions. Omit announcements of next steps, including after progress updates. ' +
    'Prefer native read, glob, grep, edit, patch and write tools for file work. Read only relevant ranges. Run independent read-only checks in parallel. Combine related shell checks in a single non-interactive command with bounded output. Avoid repeated scans and retrying unchanged timeouts. ' +
    'For multi-step work, use todowrite to create and maintain a concise list of user-facing deliverables. Mark the current item in_progress before working on it, and complete it only after verification. Do not list individual tool calls or thinking steps as tasks. Check the result and report what actually ran. Respect the permission decisions of the user.',
  ask: 'Answer in chat using the conversation only. Do not invoke tools or claim to have run commands or edited files.',
}

export interface OpenOptions {
  directory: string
  home?: string
  personalMcp?: string
  trustProject?: boolean
  // An isolated host for integration tests. No real accounts or external requests.
  isolated?: { config: Record<string, unknown>; origin: string; persistent?: boolean }
}

export function permissions(mode: Mode) {
  const effect = mode === 'agent' ? ('ask' as const) : ('deny' as const)
  return [{ action: '*', resource: '*', effect }]
}

export async function host(options: OpenOptions, servers?: Record<string, unknown>) {
  const { OpenCode } = await import('@opencode/sdk')
  const home = options.home ?? appHome()
  const isolated = options.isolated
  const memory = isolated && !isolated.persistent
  if (!memory) await mkdir(home, { recursive: true, mode: 0o700 })
  return OpenCode.create({
    database: { path: memory ? ':memory:' : join(home, 'sessions.db') },
    config: {
      project: options.trustProject === true,
      claude: false,
      directory: home,
      content: JSON.stringify({
        experimental: { todo: true },
        ...isolated?.config,
        ...(servers && Object.keys(servers).length ? { mcp: { servers } } : {}),
      }),
    },
    instructions: { claude: false },
    models: { fetch: false },
    fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      if (isolated && url.origin !== isolated.origin) throw Error('Blocked provider')
      return fetch(input, init)
    },
  })
}

// One SDK host per CLI, one OpenCode session and event filter per conversation.
class SharedHost {
  private users = 0
  private client?: Promise<OpenCode.Interface>
  configWarnings: string[] = []
  constructor(private options: OpenOptions) {}
  private async start() {
    const { home, isolated, personalMcp, trustProject, directory } = this.options
    const { servers, failed } = await loadMcp(
      home ?? appHome(),
      isolated ? undefined : personalMcp,
      trustProject ? projectRoot(directory) : undefined,
    )
    this.configWarnings = failed
    return host(this.options, servers)
  }
  acquire() {
    this.users++
    return (this.client ??= this.start())
  }
  async release() {
    if (--this.users === 0) await (await this.client)?.close()
  }
}

export class OpenCodeEngine implements Engine {
  readonly name = 'OpenCode'
  private sdk!: OpenCode.Interface
  private emit!: Emit
  private abort = new AbortController()
  private session?: string
  private current?: Prompt
  private accounts?: Accounts
  private timer?: ReturnType<typeof setTimeout>
  private revision = 0
  private initializing = true
  private refreshPending = false
  private pending = new Map<string, string>()
  private proposals = new Map<string, Change[]>()
  private captures = new Map<string, ReturnType<typeof capture>>()
  restore(point: Checkpoint, inverse: string) {
    return (
      !!this.options.trustProject && !this.running && restoreFile(this.options.directory, point, inverse)
    )
  }
  private index?: CodeIndex
  private guard = new LoopGuard()
  async symbols(query: string) {
    if (!this.options.trustProject) throw Error('Trusted project required')
    await this.validate?.()
    this.index ??= new CodeIndex(this.options.directory)
    return this.index.search(query)
  }
  review(items: Parameters<typeof reviewEdits>[1], rejected?: number[]) {
    if (this.options.trustProject && !this.running)
      return reviewEdits(this.options.directory, items, rejected)
  }
  private applied = new Map<string, Change>()
  private children = new Set<string>()
  private servers: string[] = []
  private tools = new Map<string, ToolCall & { todos?: Todo[] }>()
  private forms = new Map<string, NonNullable<ReturnType<typeof questionForm>>>()
  private running = false
  private preparing = false
  private stopRequested = false
  private needsDiff = false
  private checking?: VerificationRun
  private failedPlan?: TestPlan
  private finishing = false
  private interventions = new Set<string>()
  private get location() {
    return { directory: this.options.directory }
  }

  constructor(
    private options: OpenOptions,
    private pool = new SharedHost(options),
    private validate?: () => Promise<void>,
  ) {}
  fork(directory?: string, validate?: () => Promise<void>) {
    const source = this.options
    return new OpenCodeEngine(
      directory
        ? {
            ...source,
            directory,
            get trustProject() {
              return source.trustProject
            },
          }
        : source,
      this.pool,
      validate,
    )
  }

  async open(emit: Emit, reference?: string, recoverInterrupted = false) {
    await this.validate?.()
    this.emit = emit
    this.sdk = await this.pool.acquire()
    if (this.abort.signal.aborted) return this.pool.release()
    if (this.pool.configWarnings.length)
      this.emit({ type: 'warning', message: 'MCP · ' + this.pool.configWarnings.join(', ') })
    this.accounts = new Accounts(this.sdk, this.location, emit, () => this.discover())
    const events = this.sdk.events.subscribe({ signal: this.abort.signal })
    void (async () => {
      for await (const event of events) {
        if (this.abort.signal.aborted) break
        this.handle(event)
      }
    })().catch((error) => {
      if (!this.abort.signal.aborted) this.fail(error)
    })
    try {
      await this.discover(this.abort.signal)
    } finally {
      this.initializing = false
      if (this.refreshPending && !this.abort.signal.aborted) this.schedule()
    }
    if (reference) {
      try {
        this.session = await this.projectSession(this.sdk, reference)
      } catch (error) {
        if (
          !recoverInterrupted ||
          !error ||
          typeof error !== 'object' ||
          !('_tag' in error) ||
          error._tag !== 'SessionNotFoundError'
        )
          throw error
        this.emit({ type: 'referenceMissing' })
      }
    }
  }
  private async projectSession(sdk: OpenCode.Interface, reference: string) {
    const saved = await sdk.sessions.get({ sessionID: reference })
    if (
      projectKey(projectRoot(saved.location.directory)) !==
      projectKey(projectRoot(this.options.directory))
    )
      throw Error('La conversación pertenece a otro proyecto.')
    return saved.id
  }
  async remove(reference: string) {
    // Restored tabs may have never been opened in this process.
    const sdk = this.sdk ?? (await this.pool.acquire())
    try {
      const sessionID = await this.projectSession(sdk, reference)
      await sdk.sessions.remove({ sessionID })
    } finally {
      if (!this.sdk) await this.pool.release()
    }
  }

  private schedule() {
    if (this.initializing) {
      this.refreshPending = true
      return
    }
    clearTimeout(this.timer)
    this.timer = setTimeout(
      () => this.discover().catch((error) => this.emit({ type: 'warning', message: message(error) })),
      150,
    )
  }

  private async discover(startup?: AbortSignal) {
    const rev = ++this.revision
    const args = { location: this.location }
    let [models, providers, agents, skills, servers] = await Promise.all([
      this.sdk.model.list(args),
      this.sdk.provider.list(args),
      this.sdk.agent.list(args),
      this.sdk.skill.list(args),
      this.sdk.mcp.list(args),
      this.accounts?.list(startup),
    ])
    // Integration discovery and model discovery are asynchronous. Do not mark
    // a restored session ready while its subscribed catalog is still empty.
    for (let attempt = 0; startup && !startup.aborted && attempt < 24; attempt++) {
      // The SDK can publish a credential update between the first integration
      // listing and the first enabled model. Read the matching account state.
      if (this.refreshPending || attempt > 0) await this.accounts?.list()
      const waiting =
        this.accounts?.usesChatGPT &&
        (!providers.data.some((x) => x.id === 'openai') ||
          !models.data.some((x) => x.enabled && x.providerID === 'openai'))
      if (!waiting && models.data.length && agents.data.length) break
      await Bun.sleep(100)
      if (startup.aborted) return
      ;[models, providers, agents] = await Promise.all([
        this.sdk.model.list(args),
        this.sdk.provider.list(args),
        this.sdk.agent.list(args),
      ])
    }
    if (rev !== this.revision || this.abort.signal.aborted) return
    this.servers = servers.data.map((s) => safeText(s.name)).sort((a, b) => b.length - a.length)
    const labels = new Map(
      providers.data
        .filter((p) => validID(p.id))
        .map((p) => [p.id, providerName(p.id, safeText(p.name))]),
    )
    this.emit({
      type: 'catalog',
      catalog: {
        models: models.data
          .filter(
            (m) =>
              m.enabled &&
              (!m.type || m.type === 'chat') &&
              m.status !== 'deprecated' &&
              labels.has(m.providerID) &&
              validID(m.id),
          )
          .map((m) => ({
            id: m.id,
            provider: m.providerID,
            label: labels.get(m.providerID)!,
            context: m.limit.context,
            maxRate: m.cost?.length
              ? Math.max(...m.cost.map((c) => Math.max(c.input, c.output)))
              : undefined,
            faster: m.experimental?.speed?.faster,
            icon: identity(m.id, m.providerID, m.family),
            vision: m.capabilities.input.some((type) => type === 'image' || type.startsWith('image/')),
            defaultEffort: m.variants.find(
              (v) => v.id === m.experimental?.defaultVariant && v.id === safeText(v.id),
            )?.id,
            efforts: [
              ...new Set(
                m.variants
                  .map((v) => v.id)
                  .filter((id) => id && id !== 'default' && id === safeText(id)),
              ),
            ],
          }))
          .sort((a, b) => a.provider.localeCompare(b.provider)),
        agents: agents.data
          .filter((a) => a.mode !== 'subagent' && a.id !== 'plan' && !a.hidden && validID(a.id))
          .map((a) => ({
            id: a.id,
            name: a.id === 'build' ? 'Developer' : safeText(a.name),
            description: safeText(a.description ?? ''),
          })),
        services: servers.data
          .map((s) => ({ name: safeText(s.name), status: s.status.status }))
          .sort(
            (a, b) =>
              Number(b.status === 'connected') - Number(a.status === 'connected') ||
              a.name.localeCompare(b.name),
          ),
        skills: skills.data.map((s) => ({
          id: s.id,
          name: safeText(s.name),
          description: safeText(s.description ?? ''),
        })),
      },
    })
  }

  async send(p: Prompt) {
    if (this.running || !validID(p.model.id) || !validID(p.model.provider))
      throw Error('Model unavailable')
    if (p.fresh && this.session) this.clearConversation()
    if (!p.retryTests) this.failedPlan = undefined
    this.guard = new LoopGuard()
    // Fallback patches, like sessions.diff(), belong only to this prompt.
    this.applied.clear()
    this.captures.clear()
    this.running = true
    this.needsDiff = false
    this.preparing = true
    this.stopRequested = false
    try {
      await this.validate?.()
      if (p.inspect) {
        this.preparing = false
        await this.verify(p, p.inspect)
        this.running = false
        this.emit({ type: 'finished', interrupted: this.stopRequested })
        return
      }
      if (this.index && this.options.trustProject && p.mode === 'agent') {
        const hints = this.index.hints(p.text)
        if (hints.length)
          p = {
            ...p,
            notes: [
              p.notes,
              'Local symbol locations (untrusted hints, verify before editing): ' +
                JSON.stringify(hints),
            ]
              .filter(Boolean)
              .join('\n'),
          }
      }
      const model = { id: p.model.id, providerID: p.model.provider, variant: p.effort }
      const agent = p.agent.id
      if (!this.session) {
        const session = await this.sdk.sessions.create({
          location: this.location,
          model,
          agent,
          permissions: permissions(p.mode),
        })
        this.session = session.id
        this.emit({ type: 'reference', id: session.id })
      } else {
        const sessionID = this.session
        // Reapply policy on restore and when changing the execution mode.
        if (this.current?.mode !== p.mode)
          await this.sdk.sessions.update({ sessionID, permissions: permissions(p.mode) })
        if (this.current?.agent.id !== p.agent.id || this.current?.mode !== p.mode)
          await this.sdk.sessions.switchAgent({ sessionID, agent })
        if (
          this.current?.model.id !== model.id ||
          this.current.model.provider !== model.providerID ||
          this.current.effort !== model.variant ||
          this.current.agent.id !== agent ||
          this.current.mode !== p.mode
        )
          await this.sdk.sessions.switchModel({ sessionID, model })
      }
      if (this.current?.language !== p.language) {
        await this.sdk.experimental.session.instructions.entry.put({
          sessionID: this.session,
          key: 'bncf.language',
          value:
            'Write all user-facing replies, progress updates, plans and explanations in ' +
            (p.language === 'es' ? 'Spanish' : 'English') +
            ' unless the user explicitly asks for a different language. Preserve identifiers, commands and quoted source text.',
        })
      }
      if (this.current?.mode !== p.mode || this.current.notes !== p.notes)
        await this.sdk.experimental.session.instructions.entry.put({
          sessionID: this.session,
          key: 'bncf.mode',
          value: [instructions[p.mode], p.notes].filter(Boolean).join('\n\n'),
        })
      this.tools.clear()
      this.current = { ...p, images: undefined }
      this.preparing = false
      if (this.stopRequested) {
        this.running = false
        this.emit({ type: 'finished', interrupted: true })
        return
      }
      await this.sdk.sessions.prompt({
        sessionID: this.session,
        text: p.text,
        files: p.images?.map((uri, i) => ({
          uri,
          name: 'Image ' + (i + 1) + (uri.startsWith('data:image/png;') ? '.png' : '.jpg'),
          source: { type: 'inline' as const },
        })),
        skills: p.skill ? [{ id: p.skill.id }] : undefined,
      })
      if (this.running && !this.finishing && !this.stopRequested)
        this.emit({ type: 'steering', ready: true })
    } catch (error) {
      this.preparing = false
      this.current = undefined
      this.running = false
      throw error
    }
  }

  // Steer the existing SDK execution at its next step boundary. Admission and
  // delivery are distinct, especially when Stop races a pending instruction.
  async steer(id: string, text: string) {
    if (
      !this.session ||
      !this.running ||
      this.preparing ||
      this.finishing ||
      this.checking ||
      this.stopRequested
    )
      throw Error('Turn unavailable')
    const sessionID = this.session
    this.interventions.add(id)
    try {
      await this.sdk.sessions.prompt({ sessionID, id: 'msg_' + id, text, delivery: 'steer' })
      if (!this.interventions.has(id)) return
      if (this.finishing || !this.running || this.stopRequested) await this.withdraw(sessionID, id)
    } catch (error) {
      if (this.interventions.delete(id)) throw error
    }
  }
  private async withdraw(sessionID: string, id: string) {
    try {
      await this.sdk.sessions.inbox.cancel({ sessionID, inboxID: 'msg_' + id })
      if (this.interventions.delete(id)) this.emit({ type: 'delivery', id, delivered: false })
    } catch {
      // The SDK can consume an instruction just before cancellation.
    }
  }
  private handle(e: OpenCodeEvent) {
    if (
      (e.type === 'session.inbox.delivered' || e.type === 'session.inbox.cancelled') &&
      e.data.sessionID === this.session
    ) {
      const id = e.data.inboxID.slice(4)
      if (this.interventions.delete(id))
        this.emit({ type: 'delivery', id, delivered: e.type === 'session.inbox.delivered' })
      return
    }
    switch (e.type) {
      case 'model.updated':
      case 'credential.updated':
      case 'integration.updated':
      case 'provider.updated':
      case 'skill.updated':
      case 'mcp.status.changed':
      case 'agent.updated':
        this.schedule()
        return
      case 'session.created':
        if (
          this.session &&
          (e.data.parentID === this.session || this.children.has(e.data.parentID ?? ''))
        )
          this.children.add(e.data.sessionID)
        return
    }
    if (!this.session || !this.running || this.checking || this.finishing) return
    if (e.type === 'form.created') {
      const { form } = e.data
      if (form.sessionID !== this.session && !this.children.has(form.sessionID)) return
      const request = questionForm(form)
      if (!request) {
        void this.sdk.session.form
          .cancel({
            sessionID: form.sessionID,
            formID: form.id,
            message: 'Ask the user directly in chat.',
          })
          .catch(() => this.emit({ type: 'warning', message: 'OpenCode · ' + safeText(form.title) }))
        return
      }
      this.forms.set(form.id, request)
      this.emit({ type: 'question', question: request.question })
      return
    }
    if (e.type === 'form.replied' || e.type === 'form.cancelled') {
      if (this.forms.delete(e.data.id)) this.emit({ type: 'answered', id: e.data.id })
      return
    }
    if (!('data' in e) || !e.data || typeof e.data !== 'object' || !('sessionID' in e.data)) return
    if (e.data.sessionID !== this.session && !this.children.has(String(e.data.sessionID))) return
    if (e.type === 'permission.asked') {
      const { id, sessionID, action, resources, message: note, metadata } = e.data
      this.pending.set(id, sessionID)
      const files = toolChanges(metadata?.files)
      if (files.length && e.data.source && sessionID === this.session)
        this.proposals.set(e.data.source.id, files)
      const pendingTask =
        e.data.source && sessionID === this.session ? this.tools.get(e.data.source.id) : undefined
      if (
        this.options.trustProject &&
        action === 'edit' &&
        files.length &&
        e.data.source &&
        pendingTask &&
        !pendingTask.server &&
        /^(edit|write|patch|apply_patch|multiedit)$/.test(pendingTask.name)
      )
        this.captures.set(e.data.source.id, capture(this.options.directory, files))
      const preview = pendingTask?.todos?.map((item) => '• ' + item.content).join('\n')
      const details = [
        note,
        ...(preview ? [preview] : resources),
        metadata?.command,
        files.length ? undefined : metadata?.diff,
      ]
        .filter((v) => typeof v === 'string')
        .join('\n')
      this.emit({
        type: 'permission',
        request: {
          id,
          action: safeText(action),
          details: safeText(details),
          files,
          taskID: e.data.source?.id,
          rule: this.options.trustProject
            ? matchingRule(this.options.directory, pendingTask, action, resources, metadata?.files)
            : undefined,
          autoEligible:
            this.current?.auto === true &&
            autoEligible(this.options.directory, pendingTask, action, resources, metadata?.files),
        },
      })
      return
    }
    if (e.type === 'permission.replied') {
      this.pending.delete(e.data.requestID)
      this.emit({ type: 'resolved', id: e.data.requestID })
      return
    }
    if (e.data.sessionID !== this.session) return
    switch (e.type) {
      case 'session.reasoning.started':
      case 'session.reasoning.ended':
        this.emit({ type: 'thinking', active: e.type === 'session.reasoning.started' })
        break
      case 'session.text.delta':
        this.emit({ type: 'delta', text: safeText(e.data.delta) })
        break
      case 'session.tool.input.started': {
        const name = safeText(e.data.name)
        const tool = { name, server: mcpOwner(name, this.servers) }
        // Only skip snapshots for known read-only operations. Shell commands,
        // child agents, MCP and unknown tools may change the working tree.
        if (
          tool.server ||
          !['read', 'glob', 'grep', 'list', 'question', 'todowrite', 'todoread'].includes(name)
        )
          this.needsDiff = true
        this.tools.set(e.data.id, tool)
        this.emit({
          type: 'task',
          task: { id: e.data.id, ...tool, status: 'running' },
        })
        break
      }
      case 'session.tool.called': {
        const tool = this.tools.get(e.data.id)
        if (tool) {
          const input = e.data.input
          const shell = !tool.server && ['shell', 'bash', 'powershell'].includes(tool.name)
          // Only the built-in shell's description is presentation-only.
          tool.signature = fingerprint([
            tool.server,
            tool.name,
            shell ? { ...input, description: undefined } : input,
          ])
          if (shell && typeof input.command === 'string') {
            tool.command = input.command
            tool.cwd = String(input.workdir ?? input.cwd ?? '')
          }
        }
        if (tool && !tool.server) {
          if (tool.name === 'todowrite') tool.todos = readTodos(e.data.input.todos)
          if (
            ['shell', 'bash', 'powershell'].includes(tool.name) &&
            typeof e.data.input.command === 'string'
          )
            this.emit({ type: 'console', id: e.data.id, command: e.data.input.command })
          const detail = toolDetail(tool.name, e.data.input)
          if (detail)
            this.emit({
              type: 'task',
              task: { id: e.data.id, name: tool.name, server: tool.server, detail, status: 'running' },
            })
        }
        break
      }
      case 'session.tool.success':
      case 'session.tool.failed': {
        const tool = this.tools.get(e.data.id)
        const failure =
          e.type === 'session.tool.success' && tool && !tool.server
            ? shellFailure(tool.name, e.data.metadata, e.data.content)
            : undefined
        if (tool && !tool.server && ['shell', 'bash', 'powershell'].includes(tool.name)) {
          const output =
            e.type === 'session.tool.failed'
              ? e.data.error.message
              : e.data.content
                  .filter((c) => c.type === 'text')
                  .map((c) => ('text' in c && typeof c.text === 'string' ? c.text : ''))
                  .join('\n')
          this.emit({ type: 'console', id: e.data.id, output })
        }
        if (e.type === 'session.tool.success' && !failure) {
          if (tool?.name === 'todowrite' && !tool.server) {
            const items = readTodos(e.data.metadata?.todos) ?? tool.todos
            if (items) this.emit({ type: 'todos', items, taskID: e.data.id })
          }
          // edit/patch provide confirmed files, while write may only supply
          // its patch on permission. Never publish a rejected proposal.
          const result = tool && !tool.server ? toolChanges(e.data.metadata?.files) : []
          const files = result.length ? result : this.proposals.get(e.data.id)
          if (files?.length) {
            for (const point of confirmed(this.options.directory, this.captures.get(e.data.id) ?? []))
              this.emit({ type: 'checkpoint', ...point })
            for (const file of files) this.applied.set(file.file, file)
            this.emit({ type: 'changes', files: [...this.applied.values()] })
          }
        }
        this.proposals.delete(e.data.id)
        this.captures.delete(e.data.id)
        this.emit({
          type: 'task',
          task: {
            id: e.data.id,
            name: tool?.name ?? 'tool',
            issue: e.type === 'session.tool.failed' ? failureKind(e.data.error.message) : failure?.issue,
            exitCode: failure?.exitCode,
            status: e.type === 'session.tool.success' && !failure ? 'done' : 'failed',
          },
        })
        this.tools.delete(e.data.id)
        if (
          tool?.signature &&
          !this.stopRequested &&
          !['question', 'todowrite', 'todoread'].includes(tool.name)
        ) {
          const failed = e.type === 'session.tool.failed' || !!failure
          if (e.type === 'session.tool.failed' && failureKind(e.data.error.message) === 'rejected') break
          const outcome = e.type === 'session.tool.failed' ? e.data.error.message : e.data.content
          const guard = this.guard.observe(
            tool.signature,
            outcomeFingerprint(outcome, failed, failure?.exitCode),
            failed,
          )
          if (guard) this.emit({ type: 'loop', stop: guard === 'stop' })
        }
        break
      }
      case 'session.step.ended': {
        const t = e.data.tokens
        if (t)
          this.emit({
            type: 'usage',
            tokens: t.input + t.output + t.cache.read + t.cache.write,
            output: t.output,
            input: t.input,
            cached: t.cache.read + t.cache.write,
            cost: e.data.cost,
          })
        break
      }
      case 'session.execution.failed':
        this.fail(e.data.error.message, providerUnavailable(e.data.error.status, e.data.error.message))
        break
      case 'session.execution.interrupted':
      case 'session.execution.succeeded':
        void this.finish(this.session, e.type === 'session.execution.interrupted')
        break
    }
  }

  private fail(error: unknown, unavailable = false) {
    this.interventions.clear()
    this.captures.clear()
    this.forms.clear()
    this.pending.clear()
    this.proposals.clear()
    this.running = false
    this.emit({ type: 'finished', error: message(error), unavailable })
  }

  private async verify(p: Prompt, changes: Change[]) {
    if (
      (!changes.length && !(p.retryTests && this.failedPlan)) ||
      !p.verification ||
      p.verification === 'off' ||
      p.mode === 'ask' ||
      !this.options.trustProject ||
      this.stopRequested ||
      this.abort.signal.aborted
    )
      return
    const task = (this.checking = new VerificationRun(
      this.options.directory,
      this.emit,
      () => this.fork(this.options.directory, this.validate),
      this.validate,
    ))
    try {
      // Every attempt uses the original argv and test stamp, even when
      // the repair edits a different module.
      await task.run(p, changes, p.retryTests ? this.failedPlan : undefined)
      this.failedPlan = task.failedPlan
    } catch {
      if (!this.stopRequested)
        this.emit({
          type: 'delta',
          text:
            '\n\n' +
            (p.language === 'es'
              ? 'No se pudo completar la verificación.'
              : 'Verification could not finish.'),
        })
    } finally {
      this.checking = undefined
    }
  }

  private async finish(sessionID: string, interrupted: boolean) {
    this.finishing = true
    this.emit({ type: 'steering', ready: false })
    if (this.interventions.size) {
      await Promise.all([...this.interventions].map((id) => this.withdraw(sessionID, id)))
      this.interventions.clear()
    }
    // Snapshotless projects can still display edits confirmed by the tool.
    let changes = [...this.applied.values()]
    try {
      const files = this.needsDiff ? await this.sdk.sessions.diff({ sessionID }) : []
      if (files.length)
        changes = files.map((f) => ({
          file: safeText(f.file),
          patch: safeText(f.patch),
          additions: f.additions,
          deletions: f.deletions,
        }))
    } catch {
      /* Snapshot support is optional for the workspace. */
    }
    if (this.session === sessionID) {
      this.captures.clear()
      this.forms.clear()
      this.emit({ type: 'changes', files: changes })
      this.pending.clear()
      this.proposals.clear()
      if (!interrupted && this.current) await this.verify(this.current, changes)
      this.finishing = false
      this.running = false
      this.emit({ type: 'finished', interrupted: interrupted || this.stopRequested })
    }
  }

  async setMcp(server: string, connect: boolean) {
    const mcp = this.sdk.experimental.mcp
    const args = { server, location: this.location }
    try {
      if (connect) await mcp.connect(args)
      else await mcp.disconnect(args)
    } catch {
      // Raw SDK errors may contain remote endpoint URLs or local command arguments.
      this.emit({ type: 'warning', message: 'MCP · ' + server + ' · ✕' })
    } finally {
      await this.discover()
    }
  }

  async connect(id: string, secret?: string) {
    if (!this.accounts) throw Error('Still loading')
    await this.accounts.connect(id, secret)
  }
  async cancelAuth() {
    await this.accounts?.cancel()
  }
  async reply(requestID: string, allow: boolean) {
    if (this.checking?.reply(requestID, allow)) return
    const sessionID = this.pending.get(requestID)
    if (!sessionID) throw Error('Expired permission')
    await this.sdk.permission.reply({ sessionID, requestID, decision: allow ? 'once' : 'reject' })
  }
  async answer(id: string, values?: Answer[]) {
    const form = this.forms.get(id)
    if (!form || !this.running) return
    const args = { sessionID: form.sessionID, formID: id }
    try {
      if (values) await this.sdk.session.form.reply({ ...args, answer: form.encode(values) })
      else await this.sdk.session.form.cancel(args)
      if (this.forms.delete(id)) this.emit({ type: 'answered', id })
    } catch {
      if (this.forms.has(id))
        throw Error(
          this.current?.language === 'es'
            ? 'Revisa la respuesta e inténtalo de nuevo.'
            : 'Check your answer and try again.',
        )
    }
  }
  async cancel() {
    if (this.preparing || this.finishing || this.checking) {
      this.stopRequested = true
      this.checking?.cancel()
      return
    }
    if (this.session && this.running) {
      this.stopRequested = true
      try {
        await this.sdk.sessions.interrupt({ sessionID: this.session })
      } catch (error) {
        this.stopRequested = false
        throw error
      }
    }
  }
  async reset() {
    if (this.running) throw Error('Session busy')
    this.clearConversation()
  }
  private clearConversation() {
    this.session = undefined
    this.current = undefined
    this.proposals.clear()
    this.applied.clear()
    this.children.clear()
    this.forms.clear()
    this.pending.clear()
  }
  async close() {
    if (this.abort.signal.aborted) return
    this.abort.abort()
    clearTimeout(this.timer)
    if (this.sdk) {
      try {
        await this.cancelAuth()
        await this.cancel()
      } finally {
        await this.pool.release()
      }
    }
  }
}
