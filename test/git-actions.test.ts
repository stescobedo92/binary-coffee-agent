import { expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gitRequest, type GitAction } from '../src/core/git'
import { gitActions } from '../src/storage/git-actions'
import { Workspace } from '../src/core/workspace'
import { DemoEngine } from '../src/engines/demo'

test('Git requests accept only supported operations and local branch names', () => {
  const base = { path: '/example', branch: 'main' }
  expect(gitRequest({ ...base, action: 'reset' })).toBe(false)
  expect(gitRequest({ ...base, action: 'switch', target: '--detach' })).toBe(false)
  expect(gitRequest({ ...base, action: 'switch', target: 'feature/a' })).toBe(true)
})

test('Git operations use a trusted, discovered checkout and its local bare remote', async () => {
  const tmp = join(import.meta.dir, '..', 'node_modules', '.temp')
  mkdirSync(tmp, { recursive: true })
  const dir = mkdtempSync(join(tmp, 'bncf-git-'))
  const path = join(dir, 'checkout')
  const bare = join(dir, 'origin.git')
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true }).trim()
  const branch = 'review/test'
  const repo = { path, branch, name: 'checkout', hasOrigin: true }
  const app = new Workspace(new DemoEngine(), { workspace: 'checkout', branch, repositories: [repo] })
  try {
    // Reuse an existing commit so the fixture never needs credentials or a Git identity.
    git('clone', '-q', '--no-hardlinks', '--bare', join(import.meta.dir, '..'), bare)
    git('clone', '-q', bare, path)
    git('-C', path, 'switch', '-qc', branch)
    git('-C', path, 'branch', 'other/test')
    await app.start()
    let trusted = false
    const run = gitActions(() => ({ ...app.state, canManageGit: trusted }))
    const execute = (action: GitAction, target?: string) => run({ action, path, branch, target })
    expect(await execute('fetch')).toMatchObject({ error: 'restricted' })
    trusted = true
    expect(await run({ action: 'push', path: dir, branch })).toMatchObject({ error: 'restricted' })
    expect(await execute('branches')).toMatchObject({ branches: expect.arrayContaining(['other/test']) })
    expect(await execute('switch', 'missing')).toMatchObject({ error: 'changed' })
    expect(await execute('push')).toEqual({ ok: true })
    expect(git('-C', bare, 'rev-parse', branch)).toBe(git('-C', path, 'rev-parse', 'HEAD'))
    expect(await execute('fetch')).toEqual({ ok: true })
    expect(await execute('pull')).toEqual({ ok: true })
    const file = join(path, 'bncf-unsaved.txt')
    writeFileSync(file, 'keep me')
    expect(await execute('pull')).toMatchObject({ error: 'dirty' })
    expect(await execute('switch', 'other/test')).toMatchObject({ error: 'dirty' })
    rmSync(file)
    expect(await execute('switch', 'other/test')).toEqual({ ok: true })
    expect(git('-C', path, 'branch', '--show-current')).toBe('other/test')
    expect(await execute('push')).toMatchObject({ error: 'changed' })
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
})
