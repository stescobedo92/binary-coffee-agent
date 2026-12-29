import { test, expect } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { linkedTrees } from '../src/storage/worktrees'

test('linked checkouts start at HEAD, preserve existing edits and reject stale paths', async () => {
  const tmp = join(import.meta.dir, '..', 'node_modules', '.temp')
  mkdirSync(tmp, { recursive: true })
  const dir = realpathSync.native(mkdtempSync(join(tmp, 'coffee tree ')))
  const root = join(dir, 'repo')
  try {
    execFileSync('git', ['clone', '-q', '--no-hardlinks', join(import.meta.dir, '..'), root], {
      windowsHide: true,
    })
    const main = join(root, 'README.md')
    const head = readFileSync(main, 'utf8')
    writeFileSync(main, 'local')
    let trusted = false
    const trees = linkedTrees(root, root, () => trusted)
    await expect(trees.create()).rejects.toThrow()
    expect(() => trees.location('../test')).toThrow()
    trusted = true
    const key = await trees.create()
    const other = trees.location(key)
    await trees.validate(key)
    expect(readFileSync(join(other.path, 'README.md'), 'utf8')).toBe(head)
    writeFileSync(join(other.path, 'README.md'), 'isolated change')
    expect(readFileSync(main, 'utf8')).toBe('local')
    await expect(trees.validate('000000000000')).rejects.toThrow()
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
})
