import type { Rule, SymbolResults, EditReview } from './continuity'
export type Mode = 'ask' | 'agent'
// Auto and Bypass only live for the current process. The engine and
// persisted history only distinguish between Chat and Agent.
export type RunMode = Mode | 'auto' | 'bypass'
export const executionMode = (mode: RunMode): Mode =>
  mode === 'auto' || mode === 'bypass' ? 'agent' : mode
export type Language = 'es' | 'en'
export type Model = {
  id: string
  provider: string
  label: string
  context: number
  icon: string
  vision?: boolean
  efforts?: string[]
  defaultEffort?: string
  maxRate?: number
  faster?: boolean
}
// Only request a known variant. Keep provider-specific modes opt-in when
// there is no advertised default or balanced level.
export function defaultEffort(model?: Model) {
  const levels = model?.efforts
  if (model?.defaultEffort && levels?.includes(model.defaultEffort)) return model.defaultEffort
  return levels?.includes('medium') ? 'medium' : undefined
}
export type Agent = { id: string; name: string; description: string }
export type Skill = { id: string; name: string; description: string }
export type Service = { name: string; status: string }
export type Repository = {
  name: string
  branch: string
  path: string
  displayPath?: string
  detached?: boolean
  hasOrigin?: boolean
  github?: string
}
export type ProjectLocation = {
  trackedFiles?: string[]
  workspace: string
  branch: string
  path?: string
  repositories?: Repository[]
}
export type Catalog = { models: Model[]; agents: Agent[]; skills: Skill[]; services: Service[] }
export type Connection = {
  id: string
  provider: string
  name: string
  method: string
  kind: 'oauth' | 'key'
  active: boolean
}
export type AuthPrompt = {
  id: string
  kind: 'key' | 'browser' | 'code'
  url?: string
  instructions?: string
}
export type Change = { file: string; patch: string; additions: number; deletions: number }
export type Checkpoint = {
  id: string
  file: string
  before: string | null
  after: string
  undone?: boolean
  reviewed?: boolean
}
export type Permission = {
  id: string
  action: string
  details: string
  files?: Change[]
  taskID?: string
  autoEligible?: boolean
  rule?: Rule
}
export type Task = {
  program?: string
  localCheck?: true
  id: string
  name: string
  status: 'running' | 'done' | 'failed'
  server?: string
  detail?: string
  todoTitle?: string
  startedAt?: number
  elapsedMs?: number
  offset?: number
  issue?: 'quota' | 'auth' | 'rejected' | 'timeout' | 'access'
  exitCode?: number
}
export type Todo = { content: string; status: 'pending' | 'in_progress' | 'completed' | 'cancelled' }
export type Question = {
  id: string
  title: string
  fields: {
    title: string
    description: string
    options: { label: string; description: string }[]
    multiple: boolean
    custom: boolean
    required: boolean
  }[]
}
export type Answer = { choices: number[]; text?: string }
export type Verification = 'off' | 'tests' | 'review' | 'both' | 'fix'
export type Prompt = {
  retryTests?: boolean
  fresh?: boolean
  notes?: string
  verification?: Verification
  inspect?: Change[]
  text: string
  images?: string[]
  auto?: boolean
  effort?: string
  mode: Mode
  agent: Agent
  model: Model
  skill?: Skill
  language: Language
}
export type EngineEvent =
  | { type: 'console'; id: string; command?: string; output?: string }
  | { type: 'steering'; ready: boolean }
  | { type: 'delivery'; id: string; delivered: boolean }
  | { type: 'connections'; items: Connection[] }
  | { type: 'auth'; prompt?: AuthPrompt; connected?: string; error?: boolean }
  | { type: 'reference'; id: string }
  | { type: 'referenceMissing' }
  | { type: 'warning'; message: string }
  | { type: 'catalog'; catalog: Catalog }
  | { type: 'delta'; text: string }
  | { type: 'task'; task: Task }
  | { type: 'todos'; items: Todo[]; taskID?: string }
  | { type: 'question'; question: Question }
  | { type: 'answered'; id: string }
  | { type: 'usage'; tokens: number; output?: number; input?: number; cached?: number; cost?: number }
  | { type: 'thinking'; active: boolean }
  | { type: 'permission'; request: Permission }
  | { type: 'resolved'; id: string }
  | { type: 'changes'; files: Change[] }
  | { type: 'checkpoint'; checkpoint: Checkpoint; inverse: string }
  | { type: 'loop'; stop: boolean }
  | { type: 'finished'; error?: string; interrupted?: boolean; unavailable?: boolean }

export type Emit = (event: EngineEvent) => void

// Only adapters know SDK types, authentication or remote session identifiers.
export interface Engine {
  readonly name: string
  fork(directory?: string, validate?: () => Promise<void>): Engine
  restore?(checkpoint: Checkpoint, inverse: string): boolean
  symbols?(query: string): Promise<SymbolResults>
  review?(
    items: { point: Checkpoint; inverse: string }[],
    rejected?: number[],
  ):
    | {
        preview: EditReview
        used: string[]
        result?: { point: Checkpoint; inverse: string; change: Change }
      }
    | undefined
  open(emit: Emit, reference?: string, recoverInterrupted?: boolean): Promise<void>
  connect?(id: string, secret?: string): Promise<void>
  setMcp?(server: string, connect: boolean): Promise<void>
  cancelAuth?(): Promise<void>
  send(prompt: Prompt): Promise<void>
  steer?(id: string, text: string): Promise<void>
  reply(id: string, allowOnce: boolean): Promise<void>
  answer?(id: string, answers?: Answer[]): Promise<void>
  cancel(): Promise<void>
  reset(): Promise<void>
  remove?(reference: string): Promise<void>
  close(): Promise<void>
}

export const keyOf = (model: Model) => model.provider + '/' + model.id
export const validID = (id: string) => !!id.trim() && !/[\t\n]/.test(id) && safeText(id) === id

// Strip terminal control sequences, including OSC hyperlinks, from untrusted output.
export function safeText(value: string) {
  return value
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '')
}

export function message(error: unknown) {
  const text = error instanceof Error ? error.message : String(error)
  return safeText(text)
    .replace(/(bearer\s+|(?:key|token|password|secret)\s*[=:]\s*|sk-)[^\s&,"']+/gi, '$1…')
    .slice(0, 480)
}
