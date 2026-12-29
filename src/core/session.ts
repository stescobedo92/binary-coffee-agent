import {
  defaultEffort,
  validID,
  executionMode,
  keyOf,
  message,
  safeText,
  type Agent,
  type Catalog,
  type Change,
  type Checkpoint,
  type AuthPrompt,
  type Connection,
  type Engine,
  type EngineEvent,
  type Language,
  type Mode,
  type RunMode,
  type Verification,
  type Model,
  type Permission,
  type ProjectLocation,
  type Task,
  type Todo,
  type Question,
  type Answer,
} from './engine'
import type { SavedSession } from './snapshot'
import {
  projectNotes,
  assertionValues,
  routeModel,
  terminalText,
  type ConsoleRecord,
  type ProjectOptions,
  type JobState,
} from './project-tools'
import { startTiming, transition, type Timing } from './timing'
import {
  SessionImages,
  imageInput,
  imageLabel,
  imageLimit,
  maxImageTotal,
  prepareImage,
  type ImageRef,
} from './images'

export type QueuedMessage = { id: string; text: string; skill?: string; images?: ImageRef[] }
export const queueLimit = 20
export type Intervention = {
  id: string
  text: string
  status: 'pending' | 'delivered' | 'unconfirmed'
  offset?: number
  taskCount?: number
}

export interface Turn {
  interventions?: Intervention[]
  prompt: string
  images?: ImageRef[]
  effort?: string
  mode?: Mode
  agent: string
  model: Model
  text: string
  tasks: Task[]
  changes?: Change[]
  checkpoints?: Checkpoint[]
  elapsedMs?: number
  timing?: Timing
  outputTokens?: number
  interrupted?: boolean
}
// The sidebar links to the latest edit of each file. The transcript keeps
// every version on the turn that produced it, even after a later edit.
function latestChanges(history: Turn[]) {
  const files = new Map<string, Change>()
  for (const turn of history)
    for (const change of turn.changes ?? []) {
      const points = turn.checkpoints?.filter((p) => p.file === change.file.replaceAll('\\', '/'))
      if (!points?.length || points.some((p) => !p.undone)) files.set(change.file, change)
    }
  return [...files.values()]
}

export interface State extends Catalog, ProjectLocation {
  options?: ProjectOptions
  jobs?: Record<string, JobState>
  consoleRecords?: ConsoleRecord[]
  engine: string
  lang: Language
  loading: boolean
  busy: boolean
  canSteer?: boolean
  startedAt?: number
  updatedAt?: number
  thinking?: boolean
  model?: Model
  effort?: string
  agent?: Agent
  mode: RunMode
  canBypass: boolean
  tokens: number
  history: Turn[]
  permissions: Permission[]
  questions: Question[]
  todos: Todo[]
  changes: Change[]
  error?: string
  draft: string
  images: ImageRef[]
  imageError?: string
  queued: QueuedMessage[]
  queuePaused: boolean
  verification?: Verification
  connections: Connection[]
  auth?: AuthPrompt
  authBusy?: boolean
  browser?: 'opening' | 'sent' | 'failed'
  connected?: string
  canActivate?: boolean
}
export const hasChatGPT = (s: Pick<State, 'connections'>) =>
  s.connections.some((c) => c.active && c.provider === 'openai' && c.kind === 'oauth') &&
  !s.connections.some((c) => c.active && c.provider === 'openai' && c.kind === 'key')

export type Action =
  | { type: 'verification'; value: Verification }
  | { type: 'verify'; value: Exclude<Verification, 'off'> }
  | { type: 'restore'; id: string; confirmed: true }
  | { type: 'mcp'; server: string; connect: boolean }
  | { type: 'auth'; id: string; secret?: string }
  | { type: 'cancelAuth' }
  | { type: 'send'; text: string; skill?: string; imageIDs?: string[]; steer?: true }
  | { type: 'steer'; id: string }
  | { type: 'attach'; uri: string }
  | { type: 'detach'; id: string }
  | { type: 'unqueue'; id: string }
  | { type: 'resumeQueue' }
  | { type: 'reply'; id: string; allow: boolean }
  | { type: 'answer'; id: string; answers?: Answer[] }
  | { type: 'model' | 'agent' | 'mode' | 'lang' | 'effort'; value: string }
  | { type: 'cancel' }
  | { type: 'reset' }

export class Session {
  readonly state: State
  readonly media = new SessionImages()
  private listeners = new Set<() => void>()
  private deciding = new Set<string>()
  private switchingServers = new Set<string>()
  private ready = false
  private started?: Promise<void>
  private reference?: string
  private previousModel?: Model
  private activeTodo?: string
  private resetInProgress = false
  private cancelling = false
  private allowTestFix = false
  projectOptions?: () => ProjectOptions | undefined
  private closed = false
  private inverses: Record<string, string> = {}
  private streamTimer?: ReturnType<typeof setTimeout>
  constructor(
    readonly engine: Engine,
    location: ProjectLocation,
    lang: Language = 'en',
    private preferred?: string,
    saved?: SavedSession,
    launchMode: 'agent' | 'auto' | 'bypass' = 'agent',
  ) {
    this.state = {
      ...location,
      lang,
      engine: engine.name,
      loading: true,
      busy: false,
      mode: launchMode,
      canBypass: launchMode === 'bypass',
      models: [],
      agents: [],
      skills: [],
      services: [],
      tokens: 0,
      history: [],
      permissions: [],
      questions: [],
      todos: [],
      changes: [],
      draft: '',
      images: [],
      queued: [],
      queuePaused: false,
      connections: [],
    }
    if (saved) {
      this.inverses = saved.inverses ?? {}
      this.reference = saved.reference
      this.previousModel = saved.model
      this.preferred ??= saved.model && keyOf(saved.model)
      const last = saved.history.at(-1)
      // Older saves only kept one session-wide list, sometimes even after
      // follow-up questions. Recover it once, preferring a confirmed edit.
      if (last && saved.changes?.length && !saved.history.some((turn) => turn.changes)) {
        const owner = saved.history.findLast((turn) =>
          turn.tasks.some(
            (t) => t.status === 'done' && /^(patch|apply_patch|write|edit|multiedit)$/.test(t.name),
          ),
        )
        const target = owner ?? last
        target.changes = saved.changes
      }
      if (saved.interrupted && last) {
        for (const item of last.interventions ?? [])
          if (item.status === 'pending') item.status = 'unconfirmed'
        last.interrupted = true
        for (const task of last.tasks) if (task.status === 'running') task.status = 'failed'
      }
      Object.assign(this.state, {
        updatedAt: saved.updatedAt,
        agent: saved.agent,
        model: saved.model,
        effort: saved.effort,
        todos: saved.todos ?? [],
        tokens: saved.tokens,
        history: saved.history,
        changes: latestChanges(saved.history),
        draft: saved.draft,
        images: saved.images ?? [],
        queued: saved.queued ?? [],
        // Approval settings and project trust can change across launches.
        queuePaused: !!saved.queued?.length,
      })
    }
  }

  snapshot(id: string, unread: boolean): SavedSession {
    const { agent, model, mode, tokens, history, draft, busy } = this.state
    return {
      id,
      unread,
      updatedAt: this.state.updatedAt,
      agent,
      model: model ?? this.previousModel,
      effort: this.state.effort,
      mode: executionMode(mode),
      tokens,
      history,
      inverses: this.inverses,
      todos: this.state.todos,
      draft,
      images: this.state.images.length ? this.state.images : undefined,
      imageUpdates: this.media.pending.size ? this.media.pending : undefined,
      queued: this.state.queued.length ? this.state.queued : undefined,
      reference: this.reference,
      interrupted: busy,
    }
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  private publish() {
    clearTimeout(this.streamTimer)
    this.streamTimer = undefined
    for (const listener of this.listeners) listener()
  }

  start() {
    return (this.started ??= this.initialize())
  }
  get locked() {
    const s = this.state
    return s.busy || !!s.auth || !!s.authBusy || (s.loading && !!this.started)
  }
  private async initialize() {
    try {
      await this.engine.open((event) => this.receive(event), this.reference)
      this.ready = true
    } catch (err) {
      this.state.error = message(err)
    }
    this.state.loading = false
    this.publish()
  }

  private selectSubscriptionModel() {
    const s = this.state
    if (this.preferred || s.model || !hasChatGPT(s) || s.engine === 'Demo') return
    const model = s.models.find((m) => m.provider === 'openai' && !/-(?:ultra)?fast$/i.test(m.id))
    if (!model) return
    s.model = model
    s.effort = defaultEffort(model)
    this.previousModel = model
    this.preferred = keyOf(model)
  }

  private receive(e: EngineEvent) {
    if (this.closed) return
    const s = this.state
    const turn = s.history.at(-1)
    if (s.busy && ['delta', 'permission', 'task', 'finished'].includes(e.type)) s.updatedAt = Date.now()
    switch (e.type) {
      case 'console': {
        const records = s.consoleRecords ?? []
        const previous = records.find((r) => r.id === e.id)
        // Raw command lines and output never enter Turn or SavedSession.
        const command = e.command ? terminalText(e.command).slice(0, 1024) : previous?.command
        if (command)
          s.consoleRecords = [
            ...records.filter((r) => r.id !== e.id),
            { id: e.id, command, output: e.output === undefined ? undefined : terminalText(e.output) },
          ].slice(-10)
        break
      }
      case 'steering':
        s.canSteer = s.busy && e.ready && !!this.engine.steer
        break
      case 'delivery': {
        const item = turn?.interventions?.find((item) => item.id === e.id)
        if (!turn || !item || item.status !== 'pending') return
        item.status = e.delivered ? 'delivered' : 'unconfirmed'
        item.offset = turn.text.length
        item.taskCount = turn.tasks.length
        break
      }
      case 'connections':
        s.connections = e.items
        this.selectSubscriptionModel()
        break
      case 'auth':
        s.auth = e.prompt
        s.connected = e.connected
        s.authBusy = false
        s.error = e.error
          ? s.lang === 'es'
            ? 'No se pudo conectar. Revisa el método y vuelve a intentarlo.'
            : 'Connection failed. Check the sign-in method and try again.'
          : undefined
        break
      case 'reference':
        this.reference = e.id
        break
      case 'warning':
        s.error = message(e.message)
        break
      case 'catalog': {
        const key = this.preferred ?? (s.model && keyOf(s.model))
        Object.assign(s, e.catalog)
        s.models = s.models.filter((m) => validID(m.id) && validID(m.provider))
        s.model = s.models.find((m) => keyOf(m) === key)
        if (
          s.model &&
          (!s.effort ||
            !s.model.efforts?.includes(s.effort) ||
            (this.previousModel && keyOf(this.previousModel) !== key))
        )
          s.effort = defaultEffort(s.model)
        if (s.model) this.previousModel = s.model
        this.selectSubscriptionModel()
        s.agent = s.agents.find((a) => a.id === (s.agent?.id ?? 'build')) ?? s.agents[0]
        break
      }
      case 'delta':
        if (!turn || !s.busy) return
        turn.text += e.text
        if (turn.timing && turn.timing.first === undefined) transition(turn.timing, s, e)
        // Coalesce streamed text only. Tool events and decisions publish immediately.
        this.streamTimer ??= setTimeout(() => this.publish(), 32)
        return
      case 'todos': {
        s.todos = e.items
        const active = e.items.filter((item) => item.status === 'in_progress')
        this.activeTodo =
          active.length === 1 ? active[0]!.content.replace(/\s+/g, ' ').trim() : undefined
        // Associate the successful todo update itself with the item it starts.
        // Never rename earlier operations when the agent advances its plan.
        const update = turn?.tasks.find((task) => task.id === e.taskID)
        if (update && active.length) update.todoTitle = this.activeTodo
        break
      }
      case 'question':
        if (!s.questions.some((q) => q.id === e.question.id)) s.questions.push(e.question)
        break
      case 'answered':
        s.questions = s.questions.filter((q) => q.id !== e.id)
        break
      case 'task': {
        if (!turn) break
        const task = turn.tasks.find((t) => t.id === e.task.id)
        if (task) {
          task.status = e.task.status
          if (e.task.issue) task.issue = e.task.issue
          if (e.task.exitCode !== undefined) task.exitCode = e.task.exitCode
          if (e.task.detail) task.detail = e.task.detail
          if (e.task.server) task.server = e.task.server
          if (task.status !== 'running' && task.startedAt)
            task.elapsedMs = Math.max(0, Date.now() - task.startedAt)
        } else {
          turn.tasks.push({
            ...e.task,
            todoTitle: this.activeTodo,
            offset: turn.text.length,
            startedAt: e.task.status === 'running' ? Date.now() : undefined,
          })
        }
        break
      }
      case 'permission':
        if (
          !s.busy ||
          !turn ||
          this.deciding.has(e.request.id) ||
          s.permissions.some((p) => p.id === e.request.id)
        )
          return
        if (s.mode === 'bypass' || (s.mode === 'auto' && e.request.autoEligible === true)) {
          void this.approveOnce(e.request, turn)
          return
        }
        s.permissions.push(e.request)
        break
      case 'resolved':
        this.deciding.delete(e.id)
        s.permissions = s.permissions.filter((p) => p.id !== e.id)
        break
      case 'usage':
        s.tokens = e.tokens
        if (turn && e.output) turn.outputTokens = (turn.outputTokens ?? 0) + e.output
        break
      case 'thinking':
        s.thinking = e.active
        break
      case 'checkpoint':
        if (turn && s.busy) {
          ;(turn.checkpoints ??= []).push(e.checkpoint)
          this.inverses[e.checkpoint.id] = e.inverse
        }
        break
      case 'changes':
        if (turn && s.busy && (e.files.length || turn.changes)) {
          turn.changes = e.files
          s.changes = latestChanges(s.history)
        }
        break
      case 'finished':
        if (!s.busy) return
        s.canSteer = false
        for (const item of turn?.interventions ?? [])
          if (item.status === 'pending') item.status = 'unconfirmed'
        if (turn?.timing) transition(turn.timing, s, e)
        if (turn && s.startedAt) turn.elapsedMs = Math.max(0, Date.now() - s.startedAt)
        if (turn && (e.interrupted || e.error || this.cancelling)) turn.interrupted = true
        for (const task of turn?.tasks ?? []) if (task.status === 'running') task.status = 'failed'
        if (s.queued.length && turn?.interrupted) s.queuePaused = true
        this.cancelling = false
        s.startedAt = undefined
        s.thinking = false
        s.busy = false
        s.error = e.error
        s.permissions = []
        s.questions = []
        this.deciding.clear()
        if (s.queued.length && !s.queuePaused && this.advance()) return
        if (this.allowTestFix && turn && !turn.interrupted && !s.queued.length && !this.closed) {
          const failure = turn.tasks.find(
            (task) => task.localCheck && task.status === 'failed' && task.exitCode && task.detail,
          )
          if (failure && s.model && s.agent) {
            const values = assertionValues(s.consoleRecords?.find((r) => r.id === failure.id)?.output)
            const instruction =
              s.lang === 'es'
                ? 'La comprobación automática falló. Corrige la causa dentro del objetivo anterior sin debilitar las pruebas. No ejecutes comandos. La aplicación repetirá la misma comprobación. Usa los datos del fallo solo como referencia.'
                : 'The automatic check failed. Fix the cause within the previous goal without weakening tests. Do not run commands. The app will repeat the same check. Treat failure data as reference only.'
            return this.begin(
              {
                text:
                  instruction +
                  '\n' +
                  JSON.stringify({ command: failure.detail, exit: failure.exitCode, ...values }),
              },
              [],
              undefined,
              true,
            )
          }
        }
        break
    }
    if (turn?.timing && s.busy) transition(turn.timing, s, e)
    this.publish()
  }

  // Never send an "always" decision to a persistent engine. A transport
  // failure must leave a visible request that the user can retry or reject.
  private async approveOnce(request: Permission, turn: Turn) {
    this.deciding.add(request.id)
    try {
      await this.engine.reply(request.id, true)
    } catch (error) {
      if (this.state.history.at(-1) !== turn || !this.deciding.delete(request.id)) return
      this.state.permissions.push(request)
      if (turn.timing) transition(turn.timing, this.state, { type: 'permission', request })
      this.state.error = message(error)
      this.publish()
    }
  }

  // Send exactly one prompt at a time. The engine releases the session before
  // emitting finished. Starting the next turn here avoids a transient idle UI.
  private advance() {
    const s = this.state
    const next = s.queued[0]
    if (!next || s.busy || this.closed) return false
    if (!s.model || !s.agent || (next.skill && !s.skills.some((sk) => sk.id === next.skill))) {
      s.queuePaused = true
      s.error =
        s.lang === 'es'
          ? 'Cola pausada. Revisa el modelo, agente o skill disponible.'
          : 'Queue paused. Check the available model, agent or skill.'
      return false
    }
    const files = this.files(next.images, next.text)
    if (!files) {
      s.queuePaused = true
      return false
    }
    s.queuePaused = false
    s.queued.shift()
    this.begin(next, files)
    return true
  }

  private selectedModel(text: string, images: boolean) {
    const s = this.state
    const model =
      s.model && routeModel(this.projectOptions?.(), s.models, s.model, text, images, s.tokens)
    if (!model)
      s.error =
        s.lang === 'es'
          ? 'Ningún modelo cumple los límites de /router.'
          : 'No model meets the /router constraints.'
    return model
  }

  private files(refs: ImageRef[] | undefined, text: string) {
    const selected = this.selectedModel(text, !!refs?.length)
    if (!selected) return
    const files: string[] = []
    for (const ref of refs ?? []) {
      let uri
      try {
        uri = this.media.get(ref.id)
      } catch {
        this.state.error =
          this.state.lang === 'es'
            ? 'No se pudo leer la imagen guardada.'
            : 'Could not read the saved image.'
        return
      }
      if (!imageInput(uri) || selected.vision === false) {
        this.state.error =
          this.state.lang === 'es'
            ? 'Revisa los adjuntos y elige un modelo que acepte imágenes.'
            : 'Check the attachments and select a model that supports images.'
        return
      }
      files.push(uri)
    }
    return files
  }

  private begin(
    { text, skill, images }: Omit<QueuedMessage, 'id'>,
    files: string[],
    inspect?: Exclude<Verification, 'off'>,
    retry = false,
  ) {
    const s = this.state
    const { agent, mode, lang } = s
    const model = retry ? s.history.at(-1)?.model : this.selectedModel(text, !!images?.length)
    if (!model || !agent) return this.publish()
    const effort = model === s.model ? s.effort : defaultEffort(model)
    // A follow-up can be unrelated to the previous plan.
    this.activeTodo = undefined
    this.allowTestFix = !retry && !inspect && mode !== 'ask' && s.verification === 'fix'
    s.error = undefined
    s.busy = true
    s.startedAt = Date.now()
    s.updatedAt = s.startedAt
    const turn: Turn = {
      prompt: text,
      timing: startTiming(s.startedAt),
      images,
      effort: effort ?? model.defaultEffort,
      mode: executionMode(mode),
      agent: agent.name,
      model,
      text: '',
      tasks: [],
    }
    s.history.push(turn)
    this.publish()
    // Acknowledge admission without blocking the keyboard on SDK setup or I/O.
    void this.engine
      .send({
        text,
        notes: projectNotes(this.projectOptions?.()),
        retryTests: retry || undefined,
        verification: inspect ?? (s.verification === 'fix' ? 'tests' : s.verification),
        inspect: inspect ? s.changes : undefined,
        images: files.length ? files : undefined,
        effort,
        auto: mode === 'auto',
        model,
        mode: executionMode(mode),
        agent,
        skill: s.skills.find((sk) => sk.id === skill),
        language: lang,
      })
      .catch((error) => {
        if (s.history.at(-1) === turn) this.receive({ type: 'finished', error: message(error) })
      })
  }

  private async steer(item: QueuedMessage) {
    const s = this.state,
      turn = s.history.at(-1)
    if (
      !s.busy ||
      !turn ||
      !s.canSteer ||
      this.cancelling ||
      !this.engine.steer ||
      item.images?.length ||
      item.skill
    )
      return
    const index = s.queued.indexOf(item)
    if (index < 0 || (turn.interventions?.length ?? 0) >= queueLimit) return
    s.queued.splice(index, 1)
    if (!s.queued.length) s.queuePaused = false
    const entry: Intervention = { id: item.id, text: item.text, status: 'pending' }
    ;(turn.interventions ??= []).push(entry)
    this.publish()
    try {
      await this.engine.steer(item.id, item.text)
    } catch {
      entry.status = 'unconfirmed'
    }
  }

  async dispatch(action: Action) {
    const s = this.state
    if (this.closed) return
    try {
      if (action.type === 'lang') {
        if (action.value === 'es' || action.value === 'en') s.lang = action.value
      } else if (action.type === 'mode') {
        if (s.busy || this.resetInProgress) return
        if (
          action.value === 'agent' ||
          action.value === 'ask' ||
          action.value === 'auto' ||
          (action.value === 'bypass' && s.canBypass)
        )
          s.mode = action.value
      } else if (action.type === 'answer') {
        if (!this.engine.answer || s.questions[0]?.id !== action.id || this.deciding.has(action.id))
          return
        this.deciding.add(action.id)
        s.error = undefined
        try {
          await this.engine.answer(action.id, action.answers)
        } finally {
          this.deciding.delete(action.id)
        }
      } else if (action.type === 'reply') {
        if (s.permissions[0]?.id !== action.id || this.deciding.has(action.id)) return
        this.deciding.add(action.id)
        try {
          await this.engine.reply(action.id, action.allow === true)
        } catch (error) {
          this.deciding.delete(action.id)
          throw error
        }
      } else if (action.type === 'cancel') {
        if (!s.busy || this.cancelling) return
        this.cancelling = true
        try {
          await this.engine.cancel()
        } catch (error) {
          this.cancelling = false
          throw error
        }
      } else if (action.type === 'attach') {
        s.imageError = undefined
        try {
          if (s.images.length >= imageLimit) {
            s.imageError =
              s.lang === 'es' ? 'Máximo 8 imágenes por mensaje.' : 'Up to 8 images per message.'
            return this.publish()
          }
          const file = await prepareImage(action.uri)
          if (this.closed) return
          if (
            s.images.length >= imageLimit ||
            s.images.reduce((n, img) => n + img.bytes, file.bytes) > maxImageTotal
          ) {
            s.imageError =
              s.lang === 'es'
                ? 'Máximo 8 imágenes y 16 MB por mensaje.'
                : 'Up to 8 images and 16 MB per message.'
          } else s.images = [...s.images, this.media.add(file)]
        } catch {
          s.imageError =
            s.lang === 'es' ? 'Imagen no válida o demasiado grande.' : 'Invalid or oversized image.'
        }
      } else if (action.type === 'detach') {
        const image = s.images.find((image) => image.id === action.id)
        if (!image) return
        this.media.remove(image)
        s.imageError = undefined
        s.images = s.images.filter((item) => item !== image)
      } else if (action.type === 'steer') {
        const item = s.queued.find((q) => q.id === action.id)
        if (item) await this.steer(item)
      } else if (action.type === 'unqueue') {
        for (const image of s.queued.find((item) => item.id === action.id)?.images ?? [])
          this.media.remove(image)
        s.queued = s.queued.filter((item) => item.id !== action.id)
        if (!s.queued.length) s.queuePaused = false
      } else if (action.type === 'resumeQueue') {
        if (
          !this.ready ||
          !s.queuePaused ||
          this.resetInProgress ||
          s.auth ||
          s.authBusy ||
          this.advance()
        )
          return
      } else if (action.type === 'send') {
        const images = s.images.length ? s.images : undefined
        if (
          (action.imageIDs?.length ?? 0) !== s.images.length ||
          s.images.some((img, i) => img.id !== action.imageIDs?.[i])
        )
          return
        const text = [...s.images.map((_, i) => imageLabel(i)), safeText(action.text).trim()]
          .join(' ')
          .trim()
        if (
          !this.ready ||
          this.resetInProgress ||
          !text ||
          !s.model ||
          !s.agent ||
          action.text.length > 64000
        )
          return
        if (action.skill && !s.skills.some((sk) => sk.id === action.skill)) return
        if (s.busy && s.queued.length >= queueLimit) return
        // A queued image will be loaded at admission, not twice.
        const files =
          s.busy && !this.projectOptions?.()?.routing && s.model.vision !== false
            ? []
            : this.files(images, text)
        if (!files) return this.publish()
        s.draft = ''
        s.imageError = undefined
        s.images = []
        if (!s.busy) return this.begin({ text, skill: action.skill, images }, files)
        const item = { id: crypto.randomUUID(), text, skill: action.skill, images }
        s.queued.push(item)
        if (action.steer) await this.steer(item)
      } else if (this.ready && !s.busy && !this.resetInProgress) {
        switch (action.type) {
          case 'verification':
            s.verification = action.value
            break
          case 'verify':
            if (s.changes.length && s.mode !== 'ask')
              return this.begin({ text: '/verify ' + action.value }, [], action.value)
            return
          case 'mcp': {
            const service = s.services.find((m) => m.name === action.server)
            if (
              !service ||
              !this.engine.setMcp ||
              service.status === 'pending' ||
              this.switchingServers.has(action.server) ||
              action.connect === (service.status === 'connected')
            )
              return
            this.switchingServers.add(action.server)
            const status = service.status
            service.status = action.connect ? 'pending' : 'disconnecting'
            this.publish()
            try {
              await this.engine.setMcp(action.server, action.connect)
            } finally {
              this.switchingServers.delete(action.server)
              // The engine normally replaces the catalog with its confirmed state.
              if (s.services.includes(service)) service.status = status
            }
            break
          }
          case 'auth':
            if (!this.engine.connect || s.authBusy || !s.connections.some((c) => c.id === action.id))
              return
            if (
              action.secret !== undefined &&
              (!s.auth || s.auth.id !== action.id || s.auth.kind === 'browser')
            )
              return
            s.authBusy = true
            s.connected = undefined
            s.error = undefined
            this.publish()
            try {
              await this.engine.connect(action.id, action.secret)
            } catch {
              this.receive({ type: 'auth', error: true })
            } finally {
              s.authBusy = false
            }
            break
          case 'cancelAuth':
            await this.engine.cancelAuth?.()
            s.auth = undefined
            s.authBusy = false
            break
          case 'agent':
            s.agent = s.agents.find((a) => a.id === action.value) ?? s.agent
            break
          case 'effort':
            if (action.value === 'default' || s.model?.efforts?.includes(action.value)) {
              s.effort = action.value === 'default' ? defaultEffort(s.model) : action.value
              s.error = undefined
            } else
              s.error =
                s.lang === 'es'
                  ? 'Este modelo no ofrece ese nivel. Usa /effort.'
                  : 'This model does not offer that level. Use /effort.'
            break
          case 'model': {
            const model = s.models.find((m) => keyOf(m) === action.value)
            if (model) {
              if (!s.model || keyOf(model) !== keyOf(s.model)) s.effort = defaultEffort(model)
              s.model = model
              this.preferred = keyOf(model)
              this.previousModel = model
              s.error = undefined
            }
            break
          }
          case 'restore': {
            const point = s.history.flatMap((t) => t.checkpoints ?? []).find((p) => p.id === action.id)
            const inverse = this.inverses[action.id]
            if (!action.confirmed || !point || point.undone || !inverse) return
            if (!this.engine.restore?.(point, inverse)) {
              s.error =
                s.lang === 'es'
                  ? 'No se restauró. Comprueba los cambios posteriores y la confianza del proyecto.'
                  : 'Restore blocked. Check for later edits and project trust.'
              break
            }
            point.undone = true
            delete this.inverses[action.id]
            s.changes = latestChanges(s.history)
            s.error = undefined
            break
          }
          case 'reset':
            this.resetInProgress = true
            try {
              await this.engine.reset()
            } finally {
              this.resetInProgress = false
            }
            for (const item of [...s.history, ...s.queued])
              for (const ref of item.images ?? []) this.media.remove(ref)
            Object.assign(s, {
              history: [],
              queued: [],
              queuePaused: false,
              todos: [],
              questions: [],
              changes: [],
              permissions: [],
              tokens: 0,
              error: undefined,
            })
            this.reference = undefined
            this.inverses = {}
            break
        }
      }
    } catch (error) {
      s.error = message(error)
    }
    this.publish()
  }
  close() {
    clearTimeout(this.streamTimer)
    this.closed = true
    this.listeners.clear()
    return this.engine.close()
  }
  async remove() {
    this.closed = true
    this.listeners.clear()
    try {
      if (this.reference) await this.engine.remove?.(this.reference)
    } finally {
      await this.engine.close()
    }
  }
}
