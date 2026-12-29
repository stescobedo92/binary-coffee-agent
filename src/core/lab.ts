import { keyOf, safeText } from './engine'
import type { State, Turn } from './session'
import type { Assignment } from './team'

export type BoardCard = { id: string; goal: string; agent: string; blocked?: boolean }
export type Decision = { requirement: string; evidence: string }
export type BranchPoint = { offset: number; notes: number }
export type LabAction =
  | { action: 'dashboard'; view?: 'workers' | 'memory' | 'replay' | 'evaluate' }
  | { action: 'specialist'; prompt: string; confirmed: true }
  | { action: 'compare'; models: string[]; goal: string; confirmed: true }
  | { action: 'branch'; turn: number; side: 'user' | 'assistant'; revision: string; point?: BranchPoint }
  | { action: 'card'; op: 'add'; goal: string; agent: string }
  | { action: 'card'; op: 'run' | 'block' | 'resume' | 'remove'; id: string }
  | { action: 'evaluate'; revision: string; decisions: Decision[] }

export function suggestions(turns: Turn[], saved: string[]) {
  const simplify = (s: string) =>
    s
      .toLowerCase()
      .replace(/[.!,;]+$/, '')
      .trim()
      .replace(/\s+/g, ' ')
  const notes = new Set(saved.map(simplify))
  const counts = new Map<string, { text: string; count: number }>()
  for (const turn of turns) {
    if (turn.inherited || turn.automatic) continue
    const seen = new Set<string>()
    const prompts = [
      turn.prompt,
      ...(turn.interventions ?? []).filter((i) => i.status === 'delivered').map((i) => i.text),
    ]
    for (const prompt of prompts) {
      let fence = false
      for (const line of prompt.slice(0, 5000).split('\n')) {
        if (/^\s*(?:\x60\x60\x60|~~~)/.test(line)) {
          fence = !fence
          continue
        }
        const text = safeText(line)
          .replace(/^\s*[-*]\s+/, '')
          .trim()
        if (
          fence ||
          text.length < 10 ||
          text.length > 250 ||
          !/^(?:siempre|nunca|prefiero|no uses|en vez de|mejor usa|por favor usa|always|never|i prefer|please use|do not use|don't use|use .+ instead)\b/i.test(
            text,
          ) ||
          /(?:https?:|@|[\\/=]|[a-z0-9_-]{24}|password|token|contrase|credencial|secret|api.?key|autoriz|permis|allow|bypass|approve)/i.test(
            text,
          )
        )
          continue
        const k = simplify(text)
        if (notes.has(k) || seen.has(k)) continue
        seen.add(k)
        const record = counts.get(k) ?? { text, count: 0 }
        record.count++
        counts.set(k, record)
      }
    }
  }
  return [...counts.values()]
    .filter((r) => r.count > 1)
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)
}

export function revision(history: Turn[]) {
  const hash = new Bun.CryptoHasher('sha256')
  for (const t of history)
    hash.update(
      JSON.stringify([
        t.timing?.start,
        t.prompt,
        t.text,
        t.interventions?.map((i) => [i.id, i.text, i.status, i.offset, i.taskCount]),
        t.changes?.map((c) => [c.file, c.patch, c.additions, c.deletions]),
        t.checkpoints?.map((p) => [p.id, p.file, p.before, p.after, p.reviewed, p.undone]),
        t.tasks.map((a) => [
          a.id,
          a.name,
          a.status,
          a.detail,
          a.server,
          a.issue,
          a.exitCode,
          a.localCheck,
          a.offset,
        ]),
        t.interrupted,
      ]),
    )
  return hash.digest('hex')
}
export function evidenceSet(state: State, assignment?: Assignment) {
  const turns = state.history
  const last = turns.findLastIndex((t) => !t.automatic && !t.inherited)
  if (last < 0) return
  const start = assignment?.role === 'card' ? 0 : last
  const group = turns.slice(start)
  const goal = assignment?.role === 'card' ? assignment.goal : group[0]!.prompt
  const requirements = goal
    .split(/\n+|(?:[.!?]\s+)(?=[A-ZÁÉÍÓÚ])/)
    .map((s) => s.trim().replace(/^([-*]|\d+[.)])\s+/, ''))
    .filter(Boolean)
  const checks = new Map<string, boolean>()
  const proofs: { key: string; label: string; body: string }[] = []
  let failures = 0
  for (const [i, t] of group.entries()) {
    for (const [j, task] of t.tasks.entries()) {
      if (task.status === 'failed' || task.exitCode) failures++
      if (task.localCheck)
        checks.set(task.detail ?? task.name, task.status === 'done' && task.exitCode === 0)
      if (task.localCheck && task.status === 'done' && task.exitCode === 0)
        proofs.push({
          key: i + '-test-' + j,
          label: '✓ ' + task.name + ' ' + (task.detail ?? ''),
          body: (task.detail ?? task.name) + ' · exit 0',
        })
    }
    for (const [j, c] of (t.changes ?? []).entries()) {
      if (t.checkpoints?.some((p) => p.undone && p.file === c.file.replaceAll('\\', '/'))) continue
      proofs.push({
        key: i + '-file-' + j,
        label: c.file + ' +' + c.additions + ' −' + c.deletions,
        body: c.patch.slice(0, 6000),
      })
    }
    if (t.text.trim())
      proofs.push({
        key: i + '-text',
        label: '¶ ' + t.text.trim().slice(-100),
        body: t.text.slice(-6000),
      })
  }
  const blocked =
    state.busy || !!state.error || !!group.at(-1)?.interrupted || [...checks.values()].includes(false)
  // Suggest verifiable artifacts only. Text answers always need an explicit selection.
  const choices = proofs.slice(-80)
  const matches = requirements.map((line) => {
    const words = line.toLowerCase().replaceAll('\\', '/')
    if (/\b(?:ejecuta(?:r)?|corre(?:r)?|run)\b.{0,35}\b(?:tests?|pruebas?|pytest)\b/i.test(line)) {
      return choices.findLast((p) => p.key.includes('-test-'))?.key
    }
    return choices.findLast(
      (p) =>
        p.key.includes('-file-') &&
        words.includes(p.label.split(' +')[0]!.toLowerCase().replaceAll('\\', '/')),
    )?.key
  })
  const version = revision(turns)
  const review = group.at(-1)?.evaluation
  return {
    goal,
    requirements,
    proofs: choices,
    matches,
    failures,
    blocked,
    version,
    decisions: !blocked && review?.version === version ? review.decisions : undefined,
  }
}

export function workerResult(id: string, assignment: Assignment, state: State) {
  const turn = assignment.role === 'candidate' ? state.history[0] : state.history.at(-1)
  const assessment =
    assignment.role === 'card' && turn?.evaluation ? evidenceSet(state, assignment) : undefined
  return {
    id,
    ...assignment,
    model: turn ? keyOf(turn.model) : state.model ? keyOf(state.model) : '',
    agent: turn?.agent ?? state.agent?.name,
    locked: !!(state.busy || state.permissions.length || state.questions.length),
    phase:
      state.permissions.length || state.questions.length
        ? 'blocked'
        : state.busy
          ? 'running'
          : state.error || turn?.interrupted
            ? 'blocked'
            : !turn
              ? 'pending'
              : assessment?.decisions
                ? 'done'
                : 'review',
    summary: turn?.text.slice(-3000) ?? state.error,
    files: turn?.changes?.map((c) => ({ file: c.file, additions: c.additions, deletions: c.deletions })),
    tests: turn?.tasks
      .filter((t) => t.localCheck)
      .map((t) => ({ name: t.detail ?? t.name, status: t.status, exitCode: t.exitCode })),
    usd: turn?.usage?.usd,
    output: turn?.outputTokens,
    ms: turn?.elapsedMs,
  }
}
