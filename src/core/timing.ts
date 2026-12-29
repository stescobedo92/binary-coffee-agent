import type { State } from './session'
import type { EngineEvent } from './engine'

export interface Timing {
  start: number
  since: number
  phase: 'engine' | 'tools' | 'waiting'
  engine: number
  tools: number
  waiting: number
  first?: number
  end?: number
}

export function startTiming(start: number): Timing {
  return { start, since: start, phase: 'engine', engine: 0, tools: 0, waiting: 0 }
}

// Attribute wall time to one phase only. Parallel calls overlap, and a prompt
// for a human decision takes precedence over tools blocked on that decision.
export function transition(
  t: Timing,
  state: Pick<State, 'permissions' | 'questions' | 'history'>,
  event: EngineEvent,
  now = Date.now(),
) {
  if (t.end !== undefined) return
  if (
    t.first === undefined &&
    (event.type === 'delta' || event.type === 'task' || (event.type === 'thinking' && event.active))
  )
    t.first = Math.max(0, now - t.start)
  const next =
    state.permissions.length || state.questions.length
      ? 'waiting'
      : state.history.at(-1)?.tasks.some((x) => x.status === 'running')
        ? 'tools'
        : 'engine'
  if (next === t.phase && event.type !== 'finished') return
  now = Math.max(t.since, now)
  t[t.phase] += now - t.since
  t.since = now
  t.phase = next
  if (event.type === 'finished') t.end = now
}

export function breakdown(t: Timing, now = Date.now()) {
  const { engine, tools, waiting } = t
  const parts = { engine, tools, waiting }
  if (t.end === undefined) parts[t.phase] += Math.max(0, now - t.since)
  return parts
}
