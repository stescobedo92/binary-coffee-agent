import { type Workspace, type TabAction, type ViewState } from './workspace'

export type Client = Pick<Workspace, 'state' | 'dispatch' | 'subscribe' | 'setDraft'>

// Stable UI binding when a user explicitly leaves the demo. Nothing from the
// demo, including its drafts and example model IDs, is sent to the live engine.
export class Application implements Client {
  private listeners = new Set<() => void>()
  private off: () => void
  private challenge?: string
  private browser?: ViewState['browser']
  constructor(
    private workspace: Workspace,
    private activate?: () => Workspace,
    private launch?: (url: string) => Promise<boolean>,
  ) {
    this.off = workspace.subscribe(() => this.changed())
  }
  get state(): ViewState {
    return { ...this.workspace.state, canActivate: !!this.activate, browser: this.browser }
  }
  private changed() {
    if (this.launch) {
      const url = this.workspace.state.auth?.url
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
    this.workspace.setDraft(value, source)
  }
  async dispatch(action: TabAction, source?: string) {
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
    return this.workspace.start()
  }
  close() {
    this.off()
    this.challenge = undefined
    this.listeners.clear()
    return this.workspace.close()
  }
}
