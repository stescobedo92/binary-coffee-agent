import { type Workspace, type TabAction, type ViewState } from './workspace'
import type { Startup } from './startup'

export type Client = Pick<Workspace, 'state' | 'dispatch' | 'subscribe' | 'setDraft' | 'image'> &
  Partial<Pick<Workspace, 'usage' | 'setScope' | 'lab'>>

// Stable UI binding when a user explicitly leaves the demo. Nothing from the
// demo, including its drafts and example model IDs, is sent to the live engine.
export class Application implements Client {
  private listeners = new Set<() => void>()
  private off: () => void
  private challenge?: string
  private browser?: ViewState['browser']
  private startup?: Startup
  private trusted = false
  constructor(
    private workspace: Workspace,
    private activate?: () => Workspace,
    private launch?: (url: string) => Promise<boolean>,
    private project?: {
      info: Startup
      open: (trusted: boolean) => Promise<void>
      quit: () => void
    },
  ) {
    this.startup = project?.info
    this.off = workspace.subscribe(() => this.changed())
  }
  setScope(paths: string[]) {
    this.workspace.setScope(paths)
  }
  lab(action: import('./lab').LabAction, source: string) {
    return this.workspace.lab(action, source)
  }
  usage() {
    return this.workspace.usage()
  }
  get state(): ViewState {
    return {
      ...this.workspace.state,
      startup: this.startup,
      canManageGit: this.trusted,
      canActivate: !!this.activate,
      browser: this.browser,
    }
  }
  private changed() {
    if (this.launch) {
      // A streamed token shouldn't rebuild every tab and session preview.
      const url = this.workspace.authURL
      if (url !== this.challenge) {
        this.challenge = url
        this.browser = undefined
        if (url) return void this.openAuth()
      }
    }
    this.publish()
  }
  private publish() {
    for (const listener of this.listeners) listener()
  }
  async openAuth() {
    const url = this.challenge
    if (!url || !this.launch || this.browser === 'opening') return
    this.browser = 'opening'
    this.publish()
    const ok = await this.launch(url).catch(() => false)
    if (url !== this.challenge) return
    this.browser = ok ? 'sent' : 'failed'
    this.publish()
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  setDraft(value: string, source?: string) {
    if (!this.startup) this.workspace.setDraft(value, source)
  }
  image(id: string) {
    if (!this.startup) return this.workspace.image(id)
  }
  async dispatch(action: TabAction, source?: string) {
    if (this.startup) {
      if (
        !this.project ||
        action.type !== 'openProject' ||
        this.startup.phase !== 'ask' ||
        (source && source !== this.state.active)
      )
        return
      if (action.choice === 'quit') {
        this.startup = { ...this.startup, phase: 'closed' }
        this.publish()
        this.project.quit()
        return
      }
      this.startup = { ...this.startup, phase: 'opening' }
      this.publish()
      try {
        await this.project.open(action.choice === 'trust')
        this.trusted = action.choice === 'trust'
      } finally {
        this.startup = undefined
        this.project = undefined
        this.publish()
      }
      return
    }
    if (action.type !== 'activate') return this.workspace.dispatch(action, source)
    if (!this.activate || (source && this.state.active !== source)) return
    const previous = this.workspace
    const live = this.activate()
    this.activate = undefined
    this.off()
    this.workspace = live
    this.off = live.subscribe(() => this.changed())
    this.changed()
    await Promise.all([live.start(), previous.close()])
  }
  start() {
    if (this.startup) return Promise.resolve()
    return this.workspace.start()
  }
  close() {
    this.off()
    this.challenge = undefined
    this.listeners.clear()
    return this.workspace.close(!this.startup || this.startup.phase === 'opening')
  }
}
