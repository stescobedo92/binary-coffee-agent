import { createHash } from 'node:crypto'
import { dirname, relative, resolve } from 'node:path'
import { safeText } from '../core/engine'
import type { Rule } from '../core/continuity'
import { autoEligible } from './auto'

export const fingerprint = (data: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(data) ?? '')
    .digest('hex')
export function testRule(root: string, command: string, argv: string[]): Rule | undefined {
  if (command.length > 512 || safeText(command) !== command || /[\n\r]/.test(command)) return
  return { kind: 'test', key: fingerprint([root, 'test', argv]), label: command }
}

export type ToolCall = {
  name: string
  server?: string
  signature?: string
  command?: string
  cwd?: string
}
// Only issue capabilities for an observed first-party request in this checkout.
// No patterns, argument prefix matching or command strings in saved settings.
export function matchingRule(
  root: string,
  tool: ToolCall | undefined,
  action: string,
  resources: string[],
  files: unknown,
): Rule | undefined {
  if (!tool || !tool.signature) return
  const rule = (kind: Rule['kind'], label: string, scope: unknown): Rule | undefined => {
    if (!label || label.length > 500 || safeText(label) !== label || /[\n\r]/.test(label)) return
    return { kind, label, key: fingerprint([root, kind, tool.server, tool.name, action, scope]) }
  }
  if (tool.server) {
    if (![tool.name, 'mcp'].includes(action)) return
    return rule('tool', tool.server + ' / ' + tool.name.replace(tool.server + '_', ''), [
      tool.signature,
      resources,
    ])
  }
  if (
    ['shell', 'bash', 'powershell'].includes(tool.name) &&
    ['shell', 'bash', 'powershell'].includes(action)
  ) {
    if (
      !tool.command ||
      tool.command.length > 512 ||
      /[\n\r]/.test(tool.command) ||
      (tool.cwd && resolve(root, tool.cwd) !== resolve(root))
    )
      return
    const executable = /^([\w.-]{1,40})(?:\s|$)/.exec(tool.command.trim())?.[1]
    return rule('command', (executable ?? tool.name) + ' · ' + fingerprint(tool.command).slice(0, 10), [
      tool.signature,
      resources,
    ])
  }
  if (['todowrite', 'todoread'].includes(action) && action === tool.name)
    return rule('tool', tool.name, action)
  if (
    !['edit', 'read'].includes(action) ||
    resources.length !== 1 ||
    !autoEligible(root, tool, action, resources, files)
  )
    return
  const file = resources[0]!
  const dir = dirname(relative(root, resolve(root, file))).replaceAll('\\', '/') || '.'
  if (action === 'read' && tool.name !== 'read') return
  return rule(action === 'edit' ? 'edit' : 'read', tool.name + ' · ' + dir + '/*', dir)
}

// Failed tests often differ only in the runner's timing footer. Preserve
// meaningful values (counts, exit codes, paths) and all successful output.
export function outcomeFingerprint(
  output: string | readonly { type: string; text?: unknown }[],
  failed: boolean,
  exit?: number,
) {
  if (!failed) return fingerprint(output)
  const normalize = (text: string) =>
    safeText(text).replace(
      /\b(duration_ms|elapsed|duration)([ \t]*[:=]?[ \t]*)\d+(?:\.\d+)?(?:[ \t]*(?:ms|s|seconds?))?\b/gi,
      '$1$2<time>',
    )
  const result =
    typeof output === 'string'
      ? normalize(output)
      : output.map((part) =>
          part.type === 'text' && typeof part.text === 'string' ? normalize(part.text) : part,
        )
  return fingerprint([exit, result])
}

// Match repeated results too: polling a process that actually advances is useful.
// The result hashes and tool arguments never enter the saved conversation.
export class LoopGuard {
  private window: string[] = []
  private errors: string[] = []
  private warned = false
  private stopped = false
  observe(call: string, outcome: string, failed: boolean) {
    if (this.stopped) return
    const item = call + ':' + outcome
    if (this.warned && !failed && !this.window.includes(item)) {
      this.warned = false
      this.window = []
    }
    this.window.push(item)
    if (this.window.length > 12) this.window.shift()
    if (!failed) this.errors = []
    else this.errors = [...this.errors.slice(-4), outcome]
    const repeated = [1, 2, 3, 4].some((width) => {
      if (this.window.length < 3 * width) return false
      const slice = this.window.slice(-3 * width)
      return slice.every((x, i) => x === slice[i % width])
    })
    const blocked = this.errors.length >= 3 && new Set(this.errors.slice(-3)).size === 1
    if (!repeated && !blocked) {
      if (new Set(this.window.slice(-5)).size === 5) this.warned = false
      return
    }
    if (this.warned) {
      this.stopped = true
      return 'stop'
    }
    this.warned = true
    return 'steer'
  }
}
