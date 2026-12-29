import type { Language } from './engine'
import type { Turn } from './session'
import type { SessionInfo } from './workspace'

export type Checks = 'running' | 'failed' | 'passed' | 'merged' | 'closed' | 'none'
export type Pull = { number: number; checks?: Checks }
export type ReviewSource = {
  repository: string
  read: (number: number, signal: AbortSignal) => Promise<Checks | undefined>
}

// Skip fenced examples, including an unfinished fence in a streamed reply.
function prose(message: string) {
  let fence = ''
  const lines: string[] = []
  for (const line of message.slice(0, 16000).split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = ''
    } else if (marker) fence = marker
    else if (!/^(?: {4}|\t)/.test(line)) lines.push(line.replace(/`[^`]*`/g, ' '))
  }
  return lines.join('\n')
}

// Only explicit PR references are eligible. Ignore plain numbers and links
// to repositories other than the project's GitHub origin.
export function referencedPulls(history: Pick<Turn, 'text' | 'prompt'>[], repo?: string) {
  const result = new Set<number>()
  for (const turn of history.slice(-5).reverse()) {
    for (const message of [turn.text, turn.prompt]) {
      for (const hit of prose(message).matchAll(
        /(?:\b(?:PR|pull request)(?:[ \t]*#[ \t]*|[ \t]+)|https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/)([1-9]\d{0,8})\b/gi,
      )) {
        if (hit[1] && hit[1].toLowerCase() !== repo?.toLowerCase()) continue
        result.add(Number(hit[2]))
        if (result.size >= 3) return [...result]
      }
    }
  }
  return [...result]
}
export function preview(turn?: Pick<Turn, 'text' | 'tasks'>) {
  if (!turn) return ''
  const tool = turn.tasks.find((t) => t.status === 'running')
  if (tool) return tool.name
  return turn.text
    .slice(0, 1200)
    .replace(/(?:^`{3}|^~{3})[^]*/m, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^(?:#+|>|[-+*])\s+|[*`~]/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 185)
}
export const groups = ['attention', 'review', 'working', 'drafts'] as const
export type Group = (typeof groups)[number]
const labels = {
  attention: ['Needs attention', 'Requieren atención'],
  review: ['Ready for review', 'Listas para revisar'],
  working: ['Working', 'En curso'],
  drafts: ['Drafts', 'Borradores'],
} as const
export function groupOf(item: SessionInfo): Group {
  if (item.status === 'permission' || item.status === 'error' || item.interrupted) return 'attention'
  if (item.status === 'busy') return 'working'
  return item.title ? 'review' : 'drafts'
}
export function groupLabel(group: Group, lang: Language) {
  return labels[group][lang === 'es' ? 1 : 0]
}
export function grouped(items: SessionInfo[]) {
  return groups
    .map((group) => ({
      group,
      items: items
        .filter((item) => groupOf(item) === group)
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)),
    }))
    .filter((row) => row.items.length)
}
export function ago(time?: number, now = Date.now()) {
  if (!time) return ''
  const minutes = Math.max(0, Math.floor((now - time) / 60000))
  return minutes === 0
    ? '<1m'
    : minutes < 60
      ? minutes + 'm'
      : minutes < 1440
        ? Math.floor(minutes / 60) + 'h'
        : Math.floor(minutes / 1440) + 'd'
}
export function checkLabel(checks: Checks | undefined, lang: Language) {
  if (!checks || checks === 'none') return ''
  return {
    running: ['Checks running', 'Verificando'],
    failed: ['Checks failed', 'Verificaciones fallidas'],
    passed: ['Checks passed', 'Verificaciones correctas'],
    merged: ['Merged', 'Integrada'],
    closed: ['Closed', 'Cerrada'],
  }[checks][lang === 'es' ? 1 : 0]!
}
