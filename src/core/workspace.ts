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
import type { ProjectChoice, Startup } from './startup'
import { Session, type Action, type State } from './session'
import { preview, referencedPulls, type Checks, type Pull, type ReviewSource } from './review'

export type TabAction =
  | { type: 'openProject'; choice: ProjectChoice }
  | { type: 'activate' }
  | Exclude<Action, { type: 'reset' }>
  | { type: 'new' }
  | { type: 'select' | 'close'; id: string }
  | { type: 'delete'; id: string; confirmed: true }
  | { type: 'draft'; text: string }
export interface SessionInfo {
  id: string
  title: string
  summary?: string
  updatedAt?: number
  unread?: boolean
  interrupted?: boolean
  locked?: boolean
  pulls?: Pull[]
  model?: Model
  status: 'idle' | 'busy' | 'permission' | 'error' | 'unread'
}
export interface Tabs {
  active: string
  open: string[]
  sessions: SessionInfo[]
}
export type ViewState = State & Tabs & { startup?: Startup; canManageGit?: boolean }
interface Entry {
  id: string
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
  // Cache inaccessible PRs too. Switching tabs must not keep restarting gh
  // when the user is offline or signed out. The next timed refresh retries.
  private checks = new Map<number, Checks | undefined>()
  private refreshTimer?: ReturnType<typeof setInterval>
  private refreshing = false
  private refreshPending = false
  private readonly abort = new AbortController()
  private stopWatching?: () => void
  private get current() {
    return this.entries.get(this.active)!.session
  }

  constructor(
    engine: Engine,
    private location: ProjectLocation,
    lang?: Language,
    preferred?: string,
    private store?: WorkspaceStore,
    private reviews?: ReviewSource,
    private readonly launchMode: 'agent' | 'auto' | 'bypass' = 'agent',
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
      const adapter = item.id === this.active ? engine : engine.fork()
      this.add(
        new Session(
          adapter,
          location,
          lang ?? (prior.langChosen ? prior.lang : 'en'),
          item.id === this.active && engine.name !== 'Demo' ? preferred : undefined,
          item,
          launchMode,
        ),
        item.id,
        item.unread,
      )
    }
    this.layoutChanged = this.current.state.lang !== prior.lang || this.langChosen !== !!prior.langChosen
  }
  get state(): ViewState {
    return {
      ...this.current.state,
      ...this.location,
      error: this.saveError ?? this.current.state.error,
      active: this.active,
      open: [...this.open],
      sessions: Array.from(this.entries.values(), (entry) => {
        const { history, model, busy, permissions, error, updatedAt } = entry.session.state
        const turn = history.at(-1)
        return {
          id: entry.id,
          summary: preview(turn),
          updatedAt,
          unread: entry.unread,
          interrupted: turn?.interrupted,
          locked: entry.session.locked,
          pulls: entry.references.map((number) => ({ number, checks: this.checks.get(number) })),
          title: history[0]?.prompt.replace(/\s+/g, ' ').slice(0, 90) ?? '',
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
  private add(session: Session, existing?: string, unread = false) {
    const id = existing ?? String(this.counter + 1)
    if (this.store?.image) session.media.load = (image) => this.store?.image?.(id, image)
    this.counter = Math.max(this.counter, Number(id))
    if (!existing) this.dirty.add(id)
    const entry = {
      id,
      session,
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
          return entry.session.snapshot(id, entry.unread)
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
  private newSession() {
    const previous = this.current.state
    const next = new Session(
      this.current.engine.fork(),
      this.location,
      previous.lang,
      previous.model ? keyOf(previous.model) : undefined,
      undefined,
      this.launchMode,
    )
    next.state.agent = previous.agent
    next.state.effort = previous.effort
    return this.add(next)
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
    this.dirty.delete(id)
    this.publish()
    const ready = next.session.start()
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
    return entry.session.start()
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
  start() {
    if (this.reviews && !this.refreshTimer) {
      void this.refreshChecks(false)
      this.refreshTimer = setInterval(() => void this.refreshChecks(true), 120000)
    }
    return this.current.start()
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
    if (action.type === 'restore' && Array.from(this.entries.values()).some((e) => e.session.locked))
      return
    switch (action.type) {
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
    this.stopWatching?.()
    this.abort.abort()
    this.listeners.clear()
    try {
      await Promise.all(Array.from(this.entries.values(), (entry) => entry.session.close()))
    } finally {
      this.store?.close()
    }
  }
}
