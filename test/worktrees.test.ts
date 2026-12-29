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
    const base = await trees.head!()
    await expect(trees.create('--orphan')).rejects.toThrow()
    const key = await trees.create(base)
    const other = trees.location(key)
    await trees.validate(key)
    expect(readFileSync(join(other.path, 'README.md'), 'utf8')).toBe(head)
    writeFileSync(join(other.path, 'README.md'), 'isolated change')
    expect(readFileSync(main, 'utf8')).toBe('local')
    const second = trees.location(await trees.create(base))
    expect(second.path).not.toBe(other.path)
    expect(readFileSync(join(second.path, 'README.md'), 'utf8')).toBe(head)
    for (const dir of [other.path, second.path])
      expect(
        execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], {
          windowsHide: true,
          encoding: 'utf8',
        }).trim(),
      ).toBe(base)
    await expect(trees.validate('000000000000')).rejects.toThrow()
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
})
