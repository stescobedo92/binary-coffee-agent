import type { ProjectLocation } from './engine'

export interface Worktrees {
  trusted(): boolean
  create(): Promise<string>
  location(id: string): ProjectLocation & { path: string }
  validate(id: string): Promise<void>
  watch(id: string, update: (location: ProjectLocation) => void): () => void
}
