import { realpath } from 'node:fs/promises'
import { validID } from '../core/engine'
import type { GitRequest, GitResult } from '../core/git'
import type { ViewState } from '../core/workspace'

// Never accept a command, remote or arbitrary filesystem location from a page.
// Keep Git diagnostics local, since they can include an authenticated URL.
async function run(path: string, args: string[], read = false) {
  const child = Bun.spawn(['git', '-c', 'core.fsmonitor=false', '-C', path, ...args], {
    stdin: 'ignore',
    stdout: read ? 'pipe' : 'ignore',
    stderr: 'ignore',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' },
    timeout: read ? 5000 : 60000,
  })
  const output = child.stdout ? await new Response(child.stdout).text() : ''
  if ((await child.exited) !== 0) throw Error('Git failed')
  return output.trimEnd()
}

export function gitActions(state: () => ViewState) {
  const running = new Set<string>()
  return async (request: GitRequest): Promise<GitResult> => {
    const { path, action, branch, target } = request
    const view = state()
    const repo = view.repositories?.find((r) => r.path === path)
    if (!repo || !view.canManageGit || view.startup) return { ok: false, error: 'restricted' }
    if (running.has(path) || view.sessions.some((s) => s.locked)) return { ok: false, error: 'busy' }
    if (branch !== repo.branch) return { ok: false, error: 'changed' }
    running.add(path)
    try {
      const read = (...args: string[]) => run(path, args, true)
      const root = await read('rev-parse', '--show-toplevel')
      if ((await realpath(root)) !== (await realpath(path))) return { ok: false, error: 'changed' }
      if (action === 'branches' || action === 'switch') {
        const refs = await read('for-each-ref', '--format=%(refname:strip=2)', 'refs/heads/')
        const branches = refs.split('\n').filter((b) => validID(b) && !b.startsWith('-'))
        if (action === 'branches') return { ok: true, branches }
        if (!target || !branches.includes(target)) return { ok: false, error: 'changed' }
      } else if (!repo.hasOrigin) return { ok: false, error: 'changed' }

      if (action === 'switch' || action === 'pull') {
        if (await read('status', '--porcelain=v1', '--untracked-files=normal'))
          return { ok: false, error: 'dirty' }
      }
      if (action !== 'fetch') {
        const head = repo.detached
          ? 'HEAD · ' + (await read('rev-parse', '--short', 'HEAD'))
          : await read('symbolic-ref', '--quiet', '--short', 'HEAD')
        if (head !== branch || (repo.detached && action !== 'switch'))
          return { ok: false, error: 'changed' }
      }
      if (state().active !== view.active || state().sessions.some((s) => s.locked))
        return { ok: false, error: 'busy' }
      const ref = 'refs/heads/' + branch
      switch (action) {
        case 'fetch':
          await run(path, ['fetch', '--no-recurse-submodules', 'origin'])
          break
        case 'push':
          await run(path, [
            'push',
            '--no-follow-tags',
            '--recurse-submodules=no',
            'origin',
            ref + ':' + ref,
          ])
          break
        case 'pull':
          await run(path, [
            'pull',
            '--ff-only',
            '--no-rebase',
            '--no-autostash',
            '--no-recurse-submodules',
            'origin',
            ref,
          ])
          break
        case 'switch':
          await run(path, ['switch', '--no-guess', '--', target!])
          break
      }
      return { ok: true }
    } catch {
      return { ok: false, error: 'failed' }
    } finally {
      running.delete(path)
    }
  }
}
