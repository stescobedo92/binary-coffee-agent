import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { applyPatch, createPatch, diffLines } from 'diff'
import type { EditReview } from '../core/continuity'
import { safeText } from '../core/engine'
import type { Change, Checkpoint } from '../core/engine'
import { localPath } from '../engines/auto'

type Capture = { file: string; prior: string | null; expected: string }
const digest = (text: string) => createHash('sha256').update(text).digest('hex')
const lf = (text: string) => text.replace(/\r\n/g, '\n')
function read(root: string, file: string) {
  if (!localPath(root, file, true)) throw Error('Not a local file')
  const path = join(root, file)
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return null
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) throw Error('Unsupported file')
  const data = readFileSync(path)
  const text = data.toString('utf8')
  if (text.includes('\0') || !Buffer.from(text).equals(data)) throw Error('Not UTF-8')
  return text
}

// Only capture named files with a reproducible native tool preview. Neither
// ambient Git changes nor arbitrary shell output are attributed to the agent.
export function capture(root: string, changes: Change[]) {
  const result: Capture[] = []
  let bytes = 0
  for (const change of changes.slice(0, 64)) {
    try {
      const file = relative(root, resolve(root, change.file))
      const prior = read(root, file)
      if ((bytes += (prior?.length ?? 0) + change.patch.length) > 4 * 1024 * 1024) break
      const expected = applyPatch(lf(prior ?? ''), lf(change.patch))
      if (expected !== false) result.push({ file, prior, expected })
    } catch {
      /* Unsupported paths still appear in Changes. */
    }
  }
  return result
}

export function confirmed(root: string, captures: Capture[]) {
  const result: { checkpoint: Checkpoint; inverse: string }[] = []
  for (const { file, prior, expected } of captures) {
    try {
      const current = read(root, file)
      if (current === null || current === prior || lf(current) !== lf(expected)) continue
      const inverse = createPatch(file, current, prior ?? '', undefined, undefined, { timeout: 100 })
      if (!inverse || (prior !== null && applyPatch(current, inverse) !== prior)) continue
      result.push({
        checkpoint: {
          id: randomUUID(),
          file: file.replaceAll('\\', '/'),
          before: prior === null ? null : digest(prior),
          after: digest(current),
        },
        inverse,
      })
    } catch {
      /* A concurrent modification never becomes a checkpoint. */
    }
  }
  return result
}

// No Git checkout or reset. Restore exactly the captured bytes and refuse
// to replace later edits, links, other worktrees or unrecognized content.
export function restoreFile(root: string, point: Checkpoint, inverse: string) {
  const { file, before, after } = point
  try {
    if (point.undone) return false
    const original = read(root, file)
    if (original === null || digest(original) !== after) return false
    const path = join(root, file)
    if (before === null) {
      unlinkSync(path)
      return true
    }
    const restored = applyPatch(original, inverse)
    if (restored === false || digest(restored) !== before) return false
    const tmp = join(dirname(path), '.bncf-' + randomUUID() + '.tmp')
    writeFileSync(tmp, restored, { flag: 'wx', mode: lstatSync(path).mode & 0o777 })
    try {
      if (read(root, file) !== original) return false
      renameSync(tmp, path)
      return true
    } finally {
      if (lstatSync(tmp, { throwIfNoEntry: false })) unlinkSync(tmp)
    }
  } catch {
    return false
  }
}

// Rebuild from server-held inverses. The client may only select line IDs.
// Each file uses the latest contiguous chain since the last accepted edit.
export function reviewEdits(
  root: string,
  items: { point: Checkpoint; inverse: string }[],
  rejected?: number[],
) {
  try {
    const first = items[0]?.point
    if (!first || first.undone || first.reviewed) return
    const file = first.file
    const original = read(root, file)
    if (original === null || digest(original) !== first.after) return
    let before: string | null = original
    const used: string[] = []
    for (const { point, inverse } of items) {
      if (
        point.file !== file ||
        point.reviewed ||
        point.undone ||
        before === null ||
        point.after !== digest(before)
      )
        break
      const value = applyPatch(before, inverse)
      if (value === false || (point.before === null ? value !== '' : digest(value) !== point.before))
        return
      before = point.before === null ? null : value
      used.push(point.id)
    }
    const chunks = diffLines(before ?? '', original, { timeout: 150 })
    if (!chunks || !used.length) return
    const preview: EditReview = { id: first.id, file, lines: [], count: 0, rejected: [] }
    const discard = new Set(rejected)
    let block = 0,
      number = 0,
      result = '',
      additions = 0,
      deletions = 0
    for (const part of chunks) {
      const kind = part.added ? '+' : part.removed ? '-' : ' '
      const lines = part.value.match(/[^\n]*\n|[^\n]+$/g) ?? []
      if ((kind === ' ' && lines.length > 6) || (!block && kind !== ' ')) block++
      for (let n = 0; n < lines.length; n++) {
        const text = lines[n]!
        const id = kind === ' ' ? undefined : preview.count++
        const reject = id !== undefined && discard.has(id)
        if (kind === ' ' || (kind === '+' && !reject) || (kind === '-' && reject)) result += text
        if (kind === '+' && !reject) additions++
        if (kind === '-' && !reject) deletions++
        if (kind !== '-') number++
        if (kind === ' ' && n >= 3 && n < lines.length - 3) continue
        if (preview.lines.length >= 8000 || text.length > 16000) return
        preview.lines.push({ kind, id, text: safeText(text.replace(/\r?\n$/, '')), block, line: number })
      }
    }
    if (!rejected) return { preview, used }
    if (
      discard.size !== rejected.length ||
      rejected.some((i) => !Number.isInteger(i) || i < 0 || i >= preview.count)
    )
      return
    const remove = before === null && discard.size === preview.count
    const keep = !remove && result !== before
    const patch = createPatch(file, before ?? '', result, undefined, undefined, { timeout: 150 })
    const inverse = createPatch(file, result, before ?? '', undefined, undefined, { timeout: 150 })
    if (!patch || !inverse || (keep && applyPatch(result, inverse) !== (before ?? ''))) return
    const path = join(root, file)
    if (remove) {
      if (read(root, file) !== original) return
      unlinkSync(path)
    } else if (result !== original) {
      const tmp = join(dirname(path), '.bncf-' + randomUUID() + '.tmp')
      writeFileSync(tmp, result, { flag: 'wx', mode: lstatSync(path).mode & 0o777 })
      try {
        if (read(root, file) !== original) return
        renameSync(tmp, path)
      } finally {
        if (lstatSync(tmp, { throwIfNoEntry: false })) unlinkSync(tmp)
      }
    }
    return {
      preview,
      used,
      result: keep
        ? {
            point: {
              id: randomUUID(),
              file,
              before: before === null ? null : digest(before),
              after: digest(result),
              reviewed: true,
            },
            inverse,
            change: { file, patch: safeText(patch), additions, deletions },
          }
        : undefined,
    }
  } catch {
    return
  }
}
