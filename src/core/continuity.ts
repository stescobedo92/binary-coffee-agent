import { keyOf, type Model } from './engine'
import type { State, Turn } from './session'
import { terminalText } from './project-tools'

export type Rule = { key: string; kind: 'read' | 'edit' | 'tool' | 'command' | 'test'; label: string }
export type IndexHit = {
  file: string
  line: number
  kind: string
  name: string
  uses: string[]
  imports: string[]
}
export type SymbolResults = {
  query: string
  files: number
  symbols: number
  limited: boolean
  hits: IndexHit[]
}
export type EditLine = { kind: '+' | '-' | ' '; text: string; block: number; id?: number; line: number }
export type EditReview = {
  id: string
  file: string
  lines: EditLine[]
  count: number
  rejected: number[]
}
// Checkpoint previews omit unchanged middle sections. Mark those gaps so
// adjacent fragments never look like one complete file.
export function reviewExcerpt(lines: EditLine[], keep: (id: number) => boolean) {
  const result: string[] = []
  let last = 0
  for (const line of lines) {
    if (line.line > last + (line.kind === '-' ? 0 : 1)) result.push('⋯')
    last = line.line
    if (line.id === undefined || keep(line.id) === (line.kind === '+')) result.push(line.text)
  }
  return result.join('\n')
}
export type ReviewAction =
  | { type: 'inspectEdit'; id: string }
  | { type: 'decideEdit'; id: string; rejected: number[]; confirmed: true }
  | { type: 'toggleLine'; id: string; line: number; group?: 'block' | 'all' }
export type ContinuityAction =
  | ReviewAction
  | { type: 'forgetRule'; key: string; scope: 'session' | 'project' }
  | { type: 'symbols'; query: string }
  | { type: 'debug'; file?: string }
  | { type: 'resume' | 'compact'; confirmed: true }
  | { type: 'autoCompact'; enabled: boolean }
  | { type: 'fallback'; value: string; confirmed: true }

export function backupModel(s: State, turn: Turn, maxRate?: number, text = turn.prompt) {
  return s.models.find(
    (m) =>
      keyOf(m) === s.fallback &&
      m.provider !== turn.model.provider &&
      (!turn.images?.length || m.vision === true) &&
      (!m.context || s.tokens + Math.ceil(text.length / 3) + 1024 <= m.context) &&
      (maxRate === undefined || (m.maxRate !== undefined && m.maxRate <= maxRate)),
  )
}
export function providerUnavailable(status?: number, reason = '') {
  if (status === 402) return /quota|credit|balance|billing limit/i.test(reason)
  if (status !== undefined) return [408, 429, 500, 502, 503, 504, 529].includes(status)
  return /\b(?:429|502|503|504|529|overloaded|insufficient_quota|rate_limit_exceeded|ECONNRESET|ETIMEDOUT|ENOTFOUND|ECONNREFUSED)\b|rate limit|quota exceeded|too many requests|service unavailable|fetch failed|connection timed out/i.test(
    reason,
  )
}
export function meetsThreshold(s: State, model?: Model) {
  return !!(s.autoCompact && model?.context && s.tokens >= model.context * 0.75 && s.history.length)
}
function excerpt(input: string, limit: number) {
  const value = terminalText(input.slice(0, limit + 1))
    .replace(/\s+/g, ' ')
    .trim()
  return value.length > limit ? value.slice(0, limit) + '…' : value
}

// Keep the file and selected line visible in the next context, but never
// interpret a sentence from the file as a decision made by the user.
export function referenceBlock(path: string, value: string, label: string) {
  const delimiters = new Set(value.match(/^~{3,}$/gm))
  let fence = '~~~'
  while (delimiters.has(fence)) fence += '~'
  return '\n' + label + ' · ' + JSON.stringify(path) + '\n' + fence + '\n' + value + '\n' + fence + '\n'
}
function withoutSources(prompt: string) {
  return prompt.replace(
    /^((?:Reference file|Archivo de referencia) · "[^\n]+")\n(~{3,})\n[\s\S]*?^\2$/gm,
    '$1',
  )
}

// Local extractive handoff. No tool payloads, permission decisions, hidden
// reasoning, binary bodies or entire diffs are copied into model instructions.
export function handoff(s: State) {
  const history = s.history
  const recent = history.slice(-8)
  const goals = history.filter(
    (t) => (!t.automatic && !t.prompt.startsWith('/verify ')) || t.prompt.startsWith('/debug'),
  )
  const focus = [goals[0], ...goals.slice(-3)].filter((v, i, a) => v && a.indexOf(v) === i)
  const decisions: string[] = []
  for (let i = history.length - 1; i >= 0 && decisions.length < 8; i--) {
    const turn = history[i]!
    for (const note of [...(turn.interventions ?? [])].reverse())
      if (note.status === 'delivered') decisions.push(excerpt(note.text, 300))
    const user = turn.automatic ? '' : withoutSources(turn.prompt)
    for (const line of (user.slice(0, 4000) + '\n' + turn.text.slice(-8000)).split('\n').reverse()) {
      if (
        /^(?:[-*# ]+)?(?:decision|decisi[oó]n|acordamos|elegimos|decidimos|chosen|agreed|we chose|keep |conservar |usaremos)/i.test(
          line,
        )
      )
        decisions.push(excerpt(line, 220))
    }
  }
  const last = history.at(-1)
  return JSON.stringify({
    goals: focus.map((t) => excerpt(withoutSources(t!.prompt), 620)),
    repositories: s.scope?.slice(0, 20).map((p) => excerpt(p, 180)),
    decisions: [...new Set(decisions)].slice(0, 8).reverse(),
    tasks: s.todos
      .filter((t) => t.status !== 'cancelled')
      .sort((a, b) => Number(a.status === 'completed') - Number(b.status === 'completed'))
      .slice(0, 16)
      .map((t) => [t.status, excerpt(t.content, 160)]),
    files: s.changes.slice(-20).map((c) => excerpt(c.file, 180)),
    results: recent
      .filter((t) => t.text)
      .slice(-3)
      .map((t) => excerpt(t.text.slice(-650), 620)),
    lastSteps: last?.tasks.slice(-6).map((t) => [t.name, t.status, t.exitCode]),
    interrupted: last?.interrupted ?? false,
  })
}
export function resumeText(s: State) {
  return s.lang === 'es'
    ? 'Retoma el objetivo interrumpido. Comprueba el estado actual de los archivos y los pasos pendientes. No repitas acciones ya aplicadas ni asumas que tienes permisos anteriores. Si un efecto externo es incierto, pregunta antes de reintentarlo.'
    : 'Resume the interrupted goal. Check current files and pending steps. Do not repeat completed work or assume prior approvals. Ask before retrying an uncertain external effect.'
}
