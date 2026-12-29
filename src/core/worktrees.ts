import type { ProjectLocation } from './engine'

export interface Worktrees {
  trusted(): boolean
  head?(): Promise<string>
  create(commit?: string): Promise<string>
  location(id: string): ProjectLocation & { path: string }
  validate(id: string): Promise<void>
  watch(id: string, update: (location: ProjectLocation) => void): () => void
}
