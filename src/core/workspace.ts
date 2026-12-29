import {
  keyOf,
  message,
  safeText,
  type Engine,
  type Language,
  type Model,
  type ProjectLocation,
} from './engine'
import type { WorkspaceStore } from './snapshot'
import { workerResult, revision, evidenceSet, suggestions, type LabAction } from './lab'
import { expandWorkflow, type ProjectAction, type ProjectOptions, type JobState } from './project-tools'
import type { Worktrees } from './worktrees'
import { assignmentPrompt, reviewPrompt, roleLabel, type Assignment } from './team'
import type { ProjectChoice, Startup } from './startup'
import { Session, type Action, type State } from './session'
import { preview, referencedPulls, type Checks, type Pull, type ReviewSource } from './review'

export type TabAction =
  | ProjectAction
  | { type: 'openProject'; choice: ProjectChoice }
  | { type: 'activate' }
  | Exclude<Action, { type: 'reset' }>
  | { type: 'new' }
  | { type: 'worktree'; confirmed: true }
  | { type: 'team'; goal: string }
  | { type: 'select' | 'close'; id: string }
  | { type: 'delete'; id: string; confirmed: true }
  | { type: 'draft'; text: string }
export interface SessionInfo {
  id: string
  assignment?: Assignment
  tree?: string
  title: string
  summary?: string
  updatedAt?: number
  unread?: boolean
  interrupted?: boolean
  locked?: boolean
  failedCheck?: string
  pulls?: Pull[]
  model?: Model
  status: 'idle' | 'busy' | 'permission' | 'error' | 'unread'
}
export interface Tabs {
  canVerify?: boolean
  canIsolate?: boolean
  creatingTree?: boolean
  active: string
  open: string[]
  sessions: SessionInfo[]
}
export type ViewState = State & Tabs & { startup?: Startup; canManageGit?: boolean }
interface Entry {
  id: string
  assignment?: Assignment
  tree?: string
  location?: ProjectLocation
  stopWatch?: () => void
  session: Session
  unread: boolean
  busy: boolean
  references: number[]
}

export function title(item: SessionInfo, language: Language) {
  return item.title || (language === 'es' ? 'Sesión ' : 'Session ') + item.id
}

export function nextTab(state: ViewState, direction = 1): TabAction {
  const index = state.open.indexOf(state.active)
  return { type: 'select', id: state.open[(index + direction + state.open.length) % state.open.length]! }
}

// Closing a tab only drops its ID from the navigation order. A running session
// keeps receiving its own events and remains available from the session list.
export class Workspace {
  private readonly entries = new Map<string, Entry>()
  private readonly listeners = new Set<() => void>()
  private active = '1'
  private open = ['1']
  private counter = 0
  readonly restored: boolean
  private dirty = new Set<string>()
  private timer?: ReturnType<typeof setTimeout>
  private saveError?: string
  private layoutChanged = false
  private langChosen: boolean
  private closed = false
  private creatingTree = false
  // Cache inaccessible PRs too. Switching tabs must not keep restarting gh
  // when the user is offline or signed out. The next timed refresh retries.
  private checks = new Map<number, Checks | undefined>()
  private refreshTimer?: ReturnType<typeof setInterval>
  private refreshing = false
  private refreshPending = false
  private options?: ProjectOptions
  private jobs: Record<string, JobState> = {}
  private jobTimer?: ReturnType<typeof setInterval>
  private jobModels = new Map<string, string>()
  private launching = new Set<string>()
  private readonly abort = new AbortController()
  private stopWatching?: () => void
  private get current() {
    return this.entries.get(this.active)!.session
  }

  constructor(
    private engine: Engine,
    private location: ProjectLocation,
    lang?: Language,
    preferred?: string,
    private store?: WorkspaceStore,
    private reviews?: ReviewSource,
    private readonly launchMode: 'agent' | 'auto' | 'bypass' = 'agent',
    private trees?: Worktrees,
  ) {
    const prior = store?.load()
    this.langChosen = !!lang || !!prior?.langChosen
    this.restored = !!prior
    if (!prior) {
      this.add(new Session(engine, location, lang, preferred, undefined, launchMode))
      this.layoutChanged = true
      return
    }
    this.active = prior.active
    this.open = prior.open
    for (const item of prior.sessions) {
      const adapter = item.tree
        ? this.treeEngine(item.tree)
        : item.id === this.active
          ? engine
          : engine.fork()
      this.add(
        new Session(
          adapter,
          item.tree ? this.trees!.location(item.tree) : location,
          lang ?? (prior.langChosen ? prior.lang : 'en'),
          item.id === this.active && engine.name !== 'Demo' ? preferred : undefined,
          item,
          launchMode,
        ),
        item.id,
        item.unread,
        item.tree,
        item.assignment,
      )
    }
    this.layoutChanged = this.current.state.lang !== prior.lang || this.langChosen !== !!prior.langChosen
  }
  // Only compute the breakdown when the usage panel requests it, never for a streamed token.
  usage() {
    return Array.from(this.entries.values()).flatMap(({ id, session }) =>
      session.state.history
        .filter((t) => !t.inherited)
        .map((turn) => ({
          session: id,
          model: keyOf(turn.model),
          input: turn.usage?.input,
          cached: turn.usage?.cached,
          output: turn.outputTokens ?? 0,
          usd: turn.usage?.usd,
          ms:
            turn.elapsedMs ??
            (session.state.busy && session.state.history.at(-1) === turn && session.state.startedAt
              ? Date.now() - session.state.startedAt
              : 0),
        })),
    )
  }
  get state(): ViewState {
    return {
      ...this.current.state,
      options: this.trees?.trusted() ? this.options : undefined,
      jobs: this.options && this.trees?.trusted() ? this.jobs : undefined,
      ...(this.entries.get(this.active)?.location ?? this.location),
      canIsolate: this.trees?.trusted() && !!this.location.branch,
      canVerify: this.trees?.trusted(),
      creatingTree: this.creatingTree,
      error: this.saveError ?? this.current.state.error,
      active: this.active,
      open: [...this.open],
      sessions: Array.from(this.entries.values(), (entry) => {
        const { history, model, busy, permissions, error, updatedAt } = entry.session.state
        const turn = history.at(-1)
        return {
          id: entry.id,
          tree: entry.tree,
          assignment: entry.assignment,
          summary: preview(turn),
          updatedAt,
          unread: entry.unread,
          interrupted: turn?.interrupted,
          locked: entry.session.locked,
          failedCheck: turn?.tasks.findLast((task) => task.localCheck && task.status === 'failed')?.id,
          pulls: entry.references.map((number) => ({ number, checks: this.checks.get(number) })),
          title: entry.assignment
            ? roleLabel(entry.assignment.role, entry.session.state.lang) +
              ' · ' +
              entry.assignment.goal.slice(0, 64)
            : (history[0]?.prompt.replace(/\s+/g, ' ').slice(0, 90) ?? ''),
          model,
          status:
            permissions.length || entry.session.state.questions.length
              ? 'permission'
              : busy
                ? 'busy'
                : error
                  ? 'error'
                  : entry.unread
                    ? 'unread'
                    : 'idle',
        }
      }),
    }
  }
  observeProject(watch: (update: (location: ProjectLocation) => void) => () => void) {
    this.stopWatching?.()
    this.stopWatching = watch((location) => {
      if (this.closed) return
      this.location = location
      this.publish()
    })
  }
  private treeEngine(id: string) {
    if (!this.trees) throw Error('Missing Git worktree provider')
    return this.engine.fork(this.trees.location(id).path, () => this.trees!.validate(id))
  }
  private add(
    session: Session,
    existing?: string,
    unread = false,
    tree?: string,
    assignment?: Assignment,
  ) {
    const id = existing ?? String(this.counter + 1)
    session.projectOptions = () => (this.trees?.trusted() ? this.options : undefined)
    session.saveRules = (rules) => {
      if (!this.options || !this.trees?.trusted() || !this.store?.configure || this.closed)
        throw Error('Project unavailable')
      this.options = this.store.configure({ ...this.options, rules })
    }
    if (this.store?.image) session.media.load = (image) => this.store?.image?.(id, image)
    this.counter = Math.max(this.counter, Number(id))
    if (!existing) this.dirty.add(id)
    const entry = {
      id,
      session,
      tree,
      assignment,
      location: tree ? this.trees!.location(tree) : undefined,
      unread,
      busy: false,
      references: referencedPulls(session.state.history, this.reviews?.repository),
    }
    this.entries.set(id, entry)
    session.subscribe(() => {
      if (entry.busy !== session.state.busy) {
        if (!session.state.busy && this.active !== id) entry.unread = true
        entry.references = referencedPulls(session.state.history, this.reviews?.repository)
        if (entry.references.length) void this.refreshChecks(false)
      }
      entry.busy = session.state.busy
      this.changed(id)
      this.publish()
    })
    return id
  }
  private changed(id: string) {
    if (!this.store || this.closed) return
    this.dirty.add(id)
    this.timer ??= setTimeout(() => {
      this.flush()
      if (this.saveError) this.publish()
    }, 250)
  }
  private flush(removed?: string) {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.store || this.closed || (!this.layoutChanged && !this.dirty.size)) return
    try {
      const changed = Array.from(this.dirty)
        .filter((id) => id !== removed)
        .map((id) => {
          const entry = this.entries.get(id)!
          return {
            ...entry.session.snapshot(id, entry.unread),
            tree: entry.tree,
            assignment: entry.assignment,
          }
        })
      this.store.save(
        {
          version: 1,
          lang: this.current.state.lang,
          langChosen: this.langChosen,
          active: this.active,
          open: this.open,
        },
        changed,
        removed,
      )
      if (this.store.image)
        for (const item of changed) this.entries.get(item.id)?.session.media.pending.clear()
      this.dirty.clear()
      this.layoutChanged = false
      this.saveError = undefined
    } catch (error) {
      this.saveError = 'bncf · ' + message(error)
    }
  }
  private newSession(tree?: string, previous = this.current.state, assignment?: Assignment) {
    const next = new Session(
      tree ? this.treeEngine(tree) : this.engine.fork(),
      tree ? this.trees!.location(tree) : this.location,
      previous.lang,
      previous.model ? keyOf(previous.model) : undefined,
      undefined,
      this.launchMode,
    )
    next.state.agent = previous.agent
    next.state.effort = previous.effort
    if (assignment) next.state.mode = assignment.role === 'review' ? 'ask' : previous.mode
    return this.add(next, undefined, false, tree, assignment)
  }

  private dashboard(view = 'workers') {
    const entries = [...this.entries.values()]
    const s = this.current.state
    return {
      version: view === 'replay' ? revision(s.history) : '',
      cards: this.options!.cards ?? [],
      proposals:
        view === 'memory'
          ? suggestions(
              entries
                .filter((e) => e.assignment?.role !== 'candidate')
                .flatMap((e) => e.session.state.history),
              this.options!.memory.map((m) => m.text),
            )
          : [],
      workers:
        view !== 'workers'
          ? []
          : entries.flatMap((e) =>
              e.assignment && ['card', 'candidate'].includes(e.assignment.role)
                ? [workerResult(e.id, e.assignment, e.session.state)]
                : [],
            ),
      evaluation:
        view === 'evaluate' ? evidenceSet(s, this.entries.get(this.active)?.assignment) : undefined,
    }
  }

  // Only the trusted local studio can create workers or sign off on evidence.
  async lab(a: LabAction, source: string) {
    if (
      this.closed ||
      !this.trees?.trusted() ||
      source !== this.active ||
      !this.options ||
      !this.store?.configure
    )
      throw Error('Unavailable')
    const s = this.current.state
    if (a.action === 'dashboard') return this.dashboard(a.view)
    if (a.action === 'specialist') {
      if (!a.confirmed || !s.model || !s.agent || this.current.locked || this.saveError)
        throw Error('Unavailable')
      const id = this.newSession()
      const session = this.entries.get(id)!.session
      session.state.mode = 'ask'
      await this.focus(id)
      if (
        this.active !== id ||
        this.closed ||
        session.locked ||
        session.state.mode !== 'ask' ||
        session.state.history.length ||
        this.saveError ||
        !this.trees.trusted()
      )
        return
      await session.dispatch({ type: 'send', text: a.prompt })
      return
    }
    if (a.action === 'branch') {
      const turn = s.history[a.turn]
      if (!turn || a.revision !== revision(s.history) || this.current.locked)
        throw Error('Stale message')
      if (a.point) {
        const { offset, notes } = a.point
        const note = turn.interventions?.[notes]
        if (
          offset > turn.text.length ||
          notes > (turn.interventions?.length ?? 0) ||
          (a.side === 'user' && (!note || (note.offset ?? turn.text.length) !== offset))
        )
          throw Error('Invalid branch point')
      }
      const id = this.newSession(undefined, s, {
        group: crypto.randomUUID(),
        role: 'branch',
        goal: '#' + source + ' · ' + turn.prompt.slice(0, 55),
      })
      const branch = this.entries.get(id)!.session
      branch.state.mode = s.mode === 'ask' ? 'ask' : 'agent'
      branch.branchFrom(s, a.turn, a.side, a.point)
      await this.focus(id)
      return
    }
    if (a.action === 'evaluate') {
      const proof = evidenceSet(s, this.entries.get(source)?.assignment)
      if (
        !proof ||
        proof.blocked ||
        this.current.locked ||
        proof.version !== a.revision ||
        !a.decisions.length ||
        !a.decisions.every(
          (d) => d.requirement.trim() && proof.proofs.some((p) => p.key === d.evidence),
        ) ||
        !proof.requirements.every((r, i) => a.decisions[i]?.requirement === r)
      )
        throw Error('Incomplete review')
      const last = s.history.at(-1)!
      const previous = last.evaluation
      last.evaluation = { version: proof.version, decisions: a.decisions }
      this.changed(source)
      this.flush()
      if (this.saveError) last.evaluation = previous
      this.publish()
      if (this.saveError) throw Error(this.saveError)
      return this.dashboard('evaluate')
    }
    const owner = this.entries.get(source)!
    if (a.action === 'card' && a.op !== 'run') {
      let cards = this.options.cards ?? []
      if (a.op === 'add') {
        if (!s.agents.some((agent) => agent.id === a.agent)) throw Error('Invalid agent')
        cards = [...cards, { id: crypto.randomUUID(), goal: a.goal, agent: a.agent }]
      } else {
        if (
          [...this.entries.values()].some(
            (e) => e.assignment?.group === a.id && (a.op !== 'remove' || e.session.locked),
          )
        )
          throw Error('Worker active')
        cards =
          a.op === 'remove'
            ? cards.filter((c) => c.id !== a.id)
            : cards.map((c) => (c.id === a.id ? { ...c, blocked: a.op === 'block' } : c))
      }
      this.options = this.store.configure({ ...this.options, cards })
      this.publish()
      return this.dashboard()
    }
    if (this.creatingTree || owner.session.locked || !s.model || !s.agent || this.saveError)
      throw Error('Busy')
    const compare = a.action === 'compare'
    const card = !compare && a.op === 'run' ? this.options.cards?.find((c) => c.id === a.id) : undefined
    if (
      !compare &&
      (!card || card.blocked || [...this.entries.values()].some((e) => e.assignment?.group === card.id))
    )
      throw Error('Unavailable card')
    const goal = compare ? a.goal : card!.goal
    const group = card?.id ?? crypto.randomUUID()
    const keys = compare ? a.models : [keyOf(s.model)]
    const agent = card?.agent ?? s.agent.id
    const pref = { ...s }
    const root = !!this.location.branch
    if (
      compare &&
      (!root || !this.trees.head || !a.confirmed || new Set(keys).size !== 2 || keys.length !== 2)
    )
      throw Error('Two models required')
    const maxRate = this.options.routing?.maxRate
    if (
      keys.some(
        (k) =>
          !s.models.some(
            (m) =>
              keyOf(m) === k &&
              (!compare || maxRate === undefined || (m.maxRate ?? Infinity) <= maxRate),
          ),
      ) ||
      !s.agents.some((item) => item.id === agent)
    )
      throw Error('Catalog changed')
    this.creatingTree = true
    this.publish()
    try {
      const base = root ? await this.trees.head?.() : undefined
      const workers: Entry[] = []
      for (const key of keys) {
        const tree = root ? await this.trees.create(base) : undefined
        if (this.closed) return
        const id = this.newSession(
          tree,
          {
            ...pref,
            model: pref.models.find((m) => keyOf(m) === key),
            agent: pref.agents.find((item) => item.id === agent),
            effort: undefined,
          },
          { role: compare ? 'candidate' : 'card', group, goal },
        )
        const entry = this.entries.get(id)!
        entry.session.state.mode = pref.mode === 'auto' ? 'auto' : 'agent'
        entry.session.state.verification = 'tests'
        entry.session.comparing = compare
        workers.push(entry)
        this.open.push(id)
        this.layoutChanged = true
      }
      this.flush()
      if (this.saveError) throw Error('Save failed')
      this.publish()
      await Promise.all(workers.map((entry) => this.startEntry(entry)))
      if (
        this.closed ||
        !this.trees.trusted() ||
        (card && !this.options.cards?.some((c) => c.id === card.id && !c.blocked)) ||
        workers.some((w, i) => {
          const st = w.session.state
          return (
            !this.entries.has(w.id) ||
            st.error ||
            !st.model ||
            st.agent?.id !== agent ||
            keyOf(st.model) !== keys[i] ||
            w.session.locked ||
            st.history.length ||
            st.mode !== (pref.mode === 'auto' ? 'auto' : 'agent')
          )
        })
      )
        throw Error('Worker unavailable')
      await Promise.all(workers.map((w) => w.session.dispatch({ type: 'send', text: goal })))
      return this.dashboard()
    } finally {
      this.creatingTree = false
      this.flush()
      this.publish()
    }
  }
  private async startTeam(raw: string, source: string) {
    const owner = this.current
    const state = owner.state
    const goal = safeText(raw).trim()
    if (
      !goal ||
      goal.length > 4000 ||
      !state.model ||
      !state.agent ||
      this.creatingTree ||
      owner.locked ||
      !this.trees?.trusted() ||
      state.mode === 'ask' ||
      state.images.length
    ) {
      state.error =
        state.lang === 'es'
          ? 'Usa /team con texto de hasta 4000 caracteres en un repositorio de confianza en Agente o Auto.'
          : 'Use /team with a text goal of up to 4000 characters in a trusted repository in Agent or Auto.'
      this.publish()
      return
    }
    this.creatingTree = true
    state.error = undefined
    state.draft = ''
    const pref = { ...state }
    this.publish()
    const group = crypto.randomUUID()
    try {
      const workers: Entry[] = []
      for (const role of ['implementation', 'tests'] as const) {
        const tree = await this.trees.create()
        if (this.closed) return
        const id = this.newSession(tree, pref, { group, role, goal })
        workers.push(this.entries.get(id)!)
        this.open.push(id)
        this.layoutChanged = true
      }
      if (source === this.active) this.active = workers[0]!.id
      this.changed(source)
      this.flush()
      if (this.saveError) return
      this.publish()
      await Promise.all(workers.map((worker) => this.startEntry(worker)))
      if (
        this.closed ||
        workers.some((w) => w.session.state.error || !w.session.state.model || !this.entries.has(w.id))
      )
        return
      for (const worker of workers)
        await worker.session.dispatch({
          type: 'send',
          text: assignmentPrompt(worker.assignment!, pref.lang),
        })
      void this.reviewTeam(workers, group, goal, pref).catch((error) => {
        state.error = message(error)
        this.publish()
      })
    } catch (error) {
      state.error = message(error)
    } finally {
      this.creatingTree = false
      this.publish()
    }
  }

  private async reviewTeam(workers: Entry[], group: string, goal: string, pref: State) {
    const signal = this.abort.signal
    await Promise.all(
      workers.map(
        ({ session }) =>
          new Promise<void>((resolve) => {
            const finish = () => {
              off()
              signal.removeEventListener('abort', finish)
              resolve()
            }
            const off = session.subscribe(() => {
              if (!session.state.busy) finish()
            })
            if (!session.state.busy || signal.aborted) finish()
            else signal.addEventListener('abort', finish, { once: true })
          }),
      ),
    )
    if (
      this.closed ||
      workers.some(
        (w) =>
          !this.entries.has(w.id) ||
          w.session.state.error ||
          w.session.state.history[0]?.interrupted ||
          !w.session.state.history.length,
      )
    )
      return
    const id = this.newSession(undefined, pref, { group, goal, role: 'review' })
    const reviewer = this.entries.get(id)!
    this.open.push(id)
    this.layoutChanged = true
    this.flush()
    this.publish()
    if (this.saveError) return
    await this.startEntry(reviewer)
    if (this.closed || !this.entries.has(id) || reviewer.session.state.error) return
    await reviewer.session.dispatch({
      type: 'send',
      text: reviewPrompt(
        goal,
        workers.map((w) => w.session.state.history[0]!),
        pref.lang,
      ),
    })
  }

  private async remove(id: string) {
    const entry = this.entries.get(id)
    if (!entry || entry.session.locked) return
    const previous = { open: this.open, active: this.active }
    const index = this.open.indexOf(id)
    this.open = this.open.filter((key) => key !== id)
    let created: string | undefined
    if (!this.open.length) {
      const recent = Array.from(this.entries.values())
        .filter((other) => other !== entry)
        .sort((a, b) => (b.session.state.updatedAt ?? 0) - (a.session.state.updatedAt ?? 0))[0]
      this.open.push(recent?.id ?? (created = this.newSession()))
    }
    if (id === this.active) this.active = this.open[Math.min(index, this.open.length - 1)]!
    const next = this.entries.get(this.active)!
    const unread = next.unread
    if (unread) this.dirty.add(this.active)
    next.unread = false
    // Commit layout and history together before discarding a live adapter.
    // A conflicting writer must never cause deletion in the SDK.
    this.layoutChanged = true
    this.flush(id)
    if (this.saveError) {
      this.open = previous.open
      this.active = previous.active
      next.unread = unread
      if (created) {
        this.entries.delete(created)
        this.dirty.delete(created)
        await next.session.close()
      }
      this.publish()
      return
    }
    this.entries.delete(id)
    for (const [key, job] of Object.entries(this.jobs)) {
      if (job.session === id) {
        delete this.jobs[key]
        this.jobModels.delete(key)
      }
    }
    entry.stopWatch?.()
    this.dirty.delete(id)
    this.publish()
    const ready = this.startEntry(next)
    try {
      await entry.session.remove()
    } catch {
      next.session.state.error =
        this.current.state.lang === 'es'
          ? 'Sesión eliminada de bncf. No se pudo borrar la copia del motor.'
          : 'Session removed from bncf. The engine copy could not be deleted.'
      this.publish()
    }
    await ready
  }
  image(id: string) {
    return this.current.media.get(id)
  }
  get authURL() {
    return this.current.state.auth?.url
  }
  setScope(paths: string[]) {
    this.current.state.scope = paths
    this.publish()
  }
  setDraft(text: string, source = this.active) {
    const entry = this.entries.get(source)
    if (!entry || entry.session.state.draft === text || text.length > 64000) return
    entry.session.state.draft = safeText(text)
    this.changed(source)
  }
  private focus(id: string) {
    const entry = this.entries.get(id)
    if (!entry) return
    if (!this.open.includes(id)) this.open.push(id)
    this.active = id
    if (entry.references.length) void this.refreshChecks(false)
    if (entry.unread) this.dirty.add(id)
    entry.unread = false
    this.layoutChanged = true
    this.flush()
    this.publish()
    return this.startEntry(entry)
  }
  private async startEntry(entry: Entry) {
    await entry.session.start()
    if (
      entry.tree &&
      !entry.stopWatch &&
      !entry.session.state.error &&
      !this.closed &&
      this.entries.has(entry.id)
    ) {
      entry.stopWatch = this.trees!.watch(entry.tree, (location) => {
        entry.location = location
        this.publish()
      })
    }
  }
  private async refreshChecks(force: boolean) {
    const source = this.reviews
    if (!source || this.closed) return
    if (this.refreshing) {
      this.refreshPending = true
      return
    }
    this.refreshing = true
    try {
      const entries = [
        this.entries.get(this.active)!,
        ...Array.from(this.entries.values()).sort(
          (a, b) => (b.session.state.updatedAt ?? 0) - (a.session.state.updatedAt ?? 0),
        ),
      ]
      const numbers = new Set(entries.flatMap((entry) => entry.references))
      for (const number of this.checks.keys()) {
        if (!numbers.has(number)) this.checks.delete(number)
      }
      for (const number of Array.from(numbers).slice(0, 20)) {
        if (this.closed) return
        if (!force && this.checks.has(number)) continue
        const result = await source.read(number, this.abort.signal).catch(() => undefined)
        if (this.closed) return
        const previous = this.checks.get(number)
        this.checks.set(number, result)
        if (result !== previous) this.publish()
      }
    } finally {
      this.refreshing = false
      if (this.refreshPending) {
        this.refreshPending = false
        void this.refreshChecks(false)
      }
    }
  }
  // Persist the definitions only. Every launch requires explicit activation.
  private async runJob(id: string) {
    const job = this.jobs[id]
    const item = this.options?.schedules.find((x) => x.id === id)
    const model = this.jobModels.get(id)
    if (!job || !item || !model || this.closed || !this.trees?.trusted() || this.launching.has(id))
      return
    if (job.next) job.next = Date.now() + item.minutes * 60000
    if (this.saveError || Array.from(this.entries.values()).some((e) => !e.tree && e.session.locked)) {
      job.error =
        this.current.state.lang === 'es' ? 'Omitida. Proyecto ocupado.' : 'Skipped. Project busy.'
      this.publish()
      return
    }
    this.launching.add(id)
    job.error = undefined
    try {
      let entry = job.session ? this.entries.get(job.session) : undefined
      if (!entry) {
        // Never inherit Auto or Bypass. Keep the active editor untouched.
        const session = new Session(this.engine.fork(), this.location, this.current.state.lang, model)
        session.scheduled = true
        job.session = this.add(session)
        entry = this.entries.get(job.session)!
        this.open.push(job.session)
        this.layoutChanged = true
        this.publish()
        await this.startEntry(entry)
      }
      if (this.closed || this.jobs[id] !== job || !this.trees.trusted() || !this.entries.has(entry.id))
        return
      const s = entry.session.state
      if (
        s.error ||
        !s.agent ||
        !s.model ||
        keyOf(s.model) !== model ||
        s.mode !== 'agent' ||
        s.draft ||
        s.images.length ||
        s.queued.length ||
        Array.from(this.entries.values()).some((e) => !e.tree && e.session.locked)
      )
        throw Error(s.lang === 'es' ? 'Revisa la pestaña de la tarea.' : 'Check the scheduled tab.')
      const before = s.history.length
      const prompt = expandWorkflow(this.options, item.prompt) ?? item.prompt
      if (!prompt.trim() || prompt.length > 64000)
        throw Error(
          s.lang === 'es' ? 'Revisa el flujo de la tarea.' : 'Check the workflow for this task.',
        )
      await entry.session.dispatch({ type: 'send', text: prompt })
      if (s.history.length === before) throw Error(s.error || 'Task unavailable')
      job.last = Date.now()
    } catch (err) {
      job.error = message(err)
    } finally {
      this.launching.delete(id)
      this.flush()
      this.publish()
    }
  }

  private async projectAction(action: ProjectAction) {
    if (!this.trees?.trusted() || !this.options || !this.store?.configure) return
    const s = this.current.state
    try {
      if (action.type === 'configure') {
        const next = action.options
        // Permission rules can only be added from an active engine request.
        if (JSON.stringify(next.cards) !== JSON.stringify(this.options.cards)) throw Error('Use /kanban')
        if (JSON.stringify(next.rules) !== JSON.stringify(this.options.rules)) throw Error('Use /rules')
        if (
          next.workflows.some(
            (w) =>
              !this.options!.workflows.some((p) => p.name === w.name) &&
              s.skills.some((sk) => sk.name === w.name),
          )
        )
          throw Error('Skill name in use')
        if (
          next.routing &&
          JSON.stringify(next.routing) !== JSON.stringify(this.options.routing) &&
          ![next.routing.fast, next.routing.deep].every((id) => s.models.some((m) => keyOf(m) === id))
        )
          throw Error('Model unavailable')
        const prior = this.options
        if (
          JSON.stringify(next.routing) !== JSON.stringify(prior.routing) &&
          Array.from(this.entries.values()).some((e) => e.session.locked)
        )
          throw Error(
            s.lang === 'es'
              ? 'Espera a que terminen los turnos activos.'
              : 'Wait for active turns to finish.',
          )
        this.options = this.store.configure(next)
        for (const id of Object.keys(this.jobs)) {
          const before = prior.schedules.find((x) => x.id === id)
          const after = this.options.schedules.find((x) => x.id === id)
          if (!after || after.prompt !== before?.prompt || after.minutes !== before.minutes) {
            delete this.jobs[id]
            this.jobModels.delete(id)
          }
        }
      } else {
        const { id } = action
        const item = this.options.schedules.find((x) => x.id === id)
        if (!item) return
        const job = (this.jobs[id] ??= {})
        if (action.action === 'pause') {
          this.jobs[id] = { ...job, next: undefined }
        } else {
          if (!s.model || this.entries.get(this.active)?.tree)
            throw Error(
              s.lang === 'es'
                ? 'Elige un modelo en el proyecto principal.'
                : 'Select a model in the main checkout.',
            )
          if (!job.session || !this.entries.has(job.session)) this.jobModels.set(id, keyOf(s.model))
          if (action.action === 'run') await this.runJob(id)
          else {
            job.next = Date.now() + item.minutes * 60000
            this.jobTimer ??= setInterval(() => {
              for (const [key, j] of Object.entries(this.jobs))
                if (j.next && j.next <= Date.now()) void this.runJob(key)
            }, 1000)
          }
        }
      }
    } catch (err) {
      s.error = message(err)
    }
    this.publish()
  }
  start() {
    if (this.trees?.trusted() && this.store?.preferences) {
      try {
        this.options = this.store.preferences()
      } catch {
        this.current.state.error = 'Project settings unavailable'
      }
    }
    if (this.reviews && !this.refreshTimer) {
      void this.refreshChecks(false)
      this.refreshTimer = setInterval(() => void this.refreshChecks(true), 120000)
    }
    return this.startEntry(this.entries.get(this.active)!)
  }
  private publish() {
    for (const listener of this.listeners) listener()
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async dispatch(action: TabAction, source = this.active) {
    // Reject stale actions sent while a client is switching tabs.
    if (source !== this.active || this.closed) return
    if ((action.type === 'verification' || action.type === 'verify') && !this.trees?.trusted()) return
    if (
      ['symbols', 'debug', 'inspectEdit', 'decideEdit', 'forgetRule', 'fallback'].includes(
        action.type,
      ) &&
      !this.trees?.trusted()
    )
      return
    if (action.type === 'restore' || action.type === 'decideEdit' || action.type === 'inspectEdit') {
      const entry = this.entries.get(source)
      if (!entry || Array.from(this.entries.values()).some((e) => e.session.locked)) return
      // A tab can stay open while a linked checkout is moved or removed.
      if (entry.tree) {
        try {
          await this.trees!.validate(entry.tree)
        } catch {
          entry.session.state.error =
            entry.session.state.lang === 'es'
              ? 'La copia de trabajo ya no está disponible.'
              : 'The worktree is no longer available.'
          this.publish()
          return
        }
        if (
          this.closed ||
          source !== this.active ||
          Array.from(this.entries.values()).some((e) => e.session.locked)
        )
          return
      }
    }
    switch (action.type) {
      case 'configure':
      case 'schedule':
        await this.projectAction(action)
        break
      case 'team':
        await this.startTeam(action.goal, source)
        break
      case 'worktree': {
        if (!action.confirmed || !this.trees?.trusted() || this.creatingTree) return
        const actor = this.current
        this.creatingTree = true
        this.publish()
        try {
          const id = await this.trees.create()
          if (this.closed) return
          const tab = this.newSession(id, actor.state)
          if (this.active === source) await this.focus(tab)
          else {
            this.open.push(tab)
            this.layoutChanged = true
          }
        } catch (error) {
          actor.state.error = message(error)
        } finally {
          this.creatingTree = false
          this.publish()
        }
        break
      }
      case 'openProject':
      case 'activate':
        return
      case 'draft':
        this.setDraft(action.text, source)
        return
      case 'new':
        await this.focus(this.newSession())
        break
      case 'delete':
        if (action.confirmed === true) await this.remove(action.id)
        break
      case 'select':
        await this.focus(action.id)
        break
      case 'close': {
        const index = this.open.indexOf(action.id)
        if (index < 0 || this.open.length === 1) return
        this.open.splice(index, 1)
        await this.focus(
          this.active === action.id ? this.open[Math.min(index, this.open.length - 1)]! : this.active,
        )
        break
      }
      case 'lang':
        if (action.value === 'es' || action.value === 'en') {
          this.langChosen = true
          for (const { session } of this.entries.values()) session.state.lang = action.value
          this.layoutChanged = true
          this.publish()
        }
        break
      default:
        await this.current.dispatch(action)
    }
    this.flush()
  }
  async close(save = true) {
    if (this.closed) return
    if (save) this.flush()
    else clearTimeout(this.timer)
    this.closed = true
    clearInterval(this.refreshTimer)
    clearInterval(this.jobTimer)
    this.stopWatching?.()
    for (const entry of this.entries.values()) entry.stopWatch?.()
    this.abort.abort()
    this.listeners.clear()
    try {
      await Promise.all(Array.from(this.entries.values(), (entry) => entry.session.close()))
    } finally {
      this.store?.close()
    }
  }
}
