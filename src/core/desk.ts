export type DeskRequest =
  | { action: 'preview'; url: string; lossless?: boolean }
  | ({ path: string; branch: string } & (
      | { action: 'overview' }
      | { action: 'comments'; number: number }
      | { action: 'create'; title: string; base: string; body: string; confirmed: true }
      | { action: 'resolve'; file: string; version: string; content: string; confirmed: true }
    ))
export type Hit = { x: number; y: number; width: number; height: number; selector: string; text: string }
export interface DeskResult {
  error?: 'busy' | 'unavailable' | 'changed' | 'restricted' | 'github'
  pulls?: { number: number; title: string; head: string; base: string }[]
  runs?: { id: number; name: string; branch: string; state: string }[]
  comments?: { author: string; body: string; path?: string }[]
  created?: number
  conflicts?: { file: string; content?: string; version?: string }[]
  image?: string
  hits?: Hit[]
}
