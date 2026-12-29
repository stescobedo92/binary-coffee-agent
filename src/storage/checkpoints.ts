import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { applyPatch, createPatch } from 'diff'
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
