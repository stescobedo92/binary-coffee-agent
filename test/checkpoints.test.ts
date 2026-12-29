import { test, expect } from 'bun:test'
import { createPatch } from 'diff'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { capture, confirmed, restoreFile } from '../src/storage/checkpoints'

test('on-disk checkpoints preserve prior edits, reject later writes, and undo only confirmed files', () => {
  const tmp = join(import.meta.dir, '..', 'node_modules', '.temp')
  mkdirSync(tmp, { recursive: true })
  const root = mkdtempSync(join(tmp, 'coffee-undo-'))
  const file = 'prices.txt',
    path = join(root, file)
  const proposal = (a: string, b: string) => ({
    file,
    patch: createPatch(file, a, b),
    additions: 1,
    deletions: 1,
  })
  try {
    const prior = 'prior change\r\n35\r\n',
      after = 'prior change\r\n38\r\n'
    writeFileSync(path, prior)
    expect(capture(root, [{ ...proposal(prior, after), file: '../prices.txt' }])).toEqual([])
    const edits = capture(root, [proposal(prior, after)])
    expect(confirmed(root, edits)).toEqual([])
    writeFileSync(path, after)
    const { checkpoint, inverse } = confirmed(root, edits)[0]!
    writeFileSync(path, after + 'manual')
    expect(restoreFile(root, checkpoint, inverse)).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe(after + 'manual')
    writeFileSync(path, after)
    expect(restoreFile(root, checkpoint, inverse)).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe(prior)
    rmSync(path)
    const create = capture(root, [proposal('', 'new\n')])
    writeFileSync(path, 'new\n')
    const added = confirmed(root, create)[0]!
    expect(restoreFile(root, added.checkpoint, added.inverse)).toBe(true)
    expect(existsSync(path)).toBe(false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
