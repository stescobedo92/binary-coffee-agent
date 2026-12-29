import type { Agent, Change, Language, Mode, Model, Todo } from './engine'
import type { QueuedMessage, Turn } from './session'
import type { ImageRef } from './images'
import type { Assignment } from './team'
import type { ProjectOptions } from './project-tools'

// This allowlist intentionally excludes credentials, live permission requests,
// tool handles, and the current project's trust setting.
export interface SavedSession {
  id: string
  tree?: string
  assignment?: Assignment
  unread: boolean
  updatedAt?: number
  reference?: string
  archives?: string[]
  summary?: string
  autoCompact?: boolean
  model?: Model
  effort?: string
  agent?: Agent
  mode: Mode
  tokens: number
  history: Turn[]
  inverses?: Record<string, string>
  todos?: Todo[]
  /** Legacy snapshots stored changes outside the conversation turns. */
  changes?: Change[]
  draft: string
  queued?: QueuedMessage[]
  images?: ImageRef[]
  imageUpdates?: ReadonlyMap<string, string | null>
  interrupted: boolean
}
export interface Layout {
  version: 1
  open: string[]
  active: string
  lang: Language
  langChosen?: boolean
}

export interface WorkspaceStore {
  preferences?(): ProjectOptions
  configure?(options: ProjectOptions): ProjectOptions
  image?(session: string, id: string): string | undefined
  load(): (Layout & { sessions: SavedSession[] }) | undefined
  save(layout: Layout, changed: SavedSession[], removed?: string): void
  close(): void
}
