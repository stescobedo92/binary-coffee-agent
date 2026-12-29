import type { OpenCodeEvent } from '@opencode/sdk'
import { safeText, type Change, type Question, type Answer, type Todo, type Task } from '../core/engine'

// The SDK can include file diffs in both a permission proposal and the
// successful result. Keep only the public patch fields.
export function toolChanges(files: unknown): Change[] {
  if (!Array.isArray(files)) return []
  return files.flatMap((f) => {
    if (typeof f?.file !== 'string' || typeof f.patch !== 'string' || !f.file || !f.patch) return []
    return [
      {
        file: safeText(f.file),
        patch: safeText(f.patch),
        additions: Number(f.additions) || 0,
        deletions: Number(f.deletions) || 0,
      },
    ]
  })
}

type Form = Extract<OpenCodeEvent, { type: 'form.created' }>['data']['form']

// A completed todowrite replaces the list. Neither failed calls nor arbitrary
// output from other tools are a source of project tasks.
export function readTodos(value: unknown): Todo[] | undefined {
  if (!Array.isArray(value)) return
  const items: Todo[] = []
  for (const item of value) {
    if (!item || typeof item.content !== 'string') return
    const content = safeText(item.content).trim()
    if (!content) return
    const status = item.status
    items.push({
      content,
      status:
        status === 'completed' || status === 'cancelled' || status === 'in_progress'
          ? status
          : 'pending',
    })
  }
  return items
}

export function failureKind(reason: string): Task['issue'] {
  if (/quota|anonymous limit|rate limit|too many requests|\b429\b/i.test(reason)) return 'quota'
  if (/unauthori[sz]ed|\b40[13]\b|authentication|sign in|invalid api key/i.test(reason)) return 'auth'
  if (/reject|denied|not allowed/i.test(reason)) return 'rejected'
  if (/timed? ?out|timeout/i.test(reason)) return 'timeout'
}

// OpenCode can deliver a successful tool event for a process that exited
// unsuccessfully. Keep only the exit code and category, never raw shell output.
export function shellFailure(
  name: string,
  metadata: Record<string, unknown> | undefined,
  content: readonly { type: string; text?: unknown }[],
): Pick<Task, 'exitCode' | 'issue'> | undefined {
  if (!['shell', 'bash', 'powershell'].includes(name)) return
  const exitCode = metadata?.exit ?? metadata?.exitCode
  if (typeof exitCode !== 'number' || !Number.isSafeInteger(exitCode) || exitCode === 0) return
  const denied = content.some(
    (part) =>
      part.type === 'text' &&
      typeof part.text === 'string' &&
      /PermissionDenied|UnauthorizedAccessException|access to the path .* is denied|access is denied|permission denied|acceso denegado|se denegó el acceso|EACCES|EPERM/i.test(
        part.text,
      ),
  )
  return { exitCode, issue: denied ? 'access' : undefined }
}

// Keep raw option values and SDK field keys out of the UI. Only the
// original session can settle the form, independently of tool permissions.
export function questionForm(form: Form) {
  const fields: Question['fields'] = []
  if (form.fields.length > 64) return
  for (const field of form.fields) {
    if ((field.type !== 'string' && field.type !== 'multiselect') || field.hidden || field.when?.length)
      return
    fields.push({
      title: safeText(field.title || field.key),
      description: safeText(field.description || ''),
      options: (field.options ?? []).map((o) => ({
        label: safeText(o.label),
        description: safeText(o.description ?? ''),
      })),
      multiple: field.type === 'multiselect',
      custom: field.custom === true || !field.options?.length,
      required: field.required !== false,
    })
  }
  const question: Question = { id: form.id, title: safeText(form.title), fields }
  function encode(values: Answer[]) {
    if (values.length !== fields.length) throw Error('Incomplete answer')
    const answers: Record<string, string | string[]> = Object.create(null)
    for (const [i, input] of values.entries()) {
      const field = form.fields[i]!
      const view = fields[i]!
      if (field.type !== 'string' && field.type !== 'multiselect') throw Error('Invalid field')
      const selected = [...new Set(input.choices)].map((index) => {
        const option = field.options?.[index]
        if (!option) throw Error('Invalid choice')
        return option.value
      })
      const text = safeText(input.text ?? '').trim()
      if (text) {
        if (!view.custom || text.length > 8192) throw Error('Invalid custom answer')
        selected.push(text)
      }
      if (!selected.length && !view.required) continue
      if (!selected.length || (!view.multiple && selected.length !== 1)) throw Error('Invalid answer')
      answers[field.key] = view.multiple ? selected : selected[0]!
    }
    return answers
  }
  return { question, encode, sessionID: form.sessionID }
}
