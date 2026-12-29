import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import type { Worktrees } from '../core/worktrees'
import { safeText } from '../core/engine'
import { projectKey } from './project'
import { observeRepositories } from './repositories'

async function execute(root: string, ...args: string[]) {
  const child = Bun.spawn(
    ['git', '--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', root, ...args],
    {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'ignore',
      timeout: 60000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    },
  )
  const out = await new Response(child.stdout).text()
  if ((await child.exited) !== 0)
    throw Error('Git · worktree unavailable. Check the repository, HEAD and directory permissions.')
  return out.trimEnd()
}

// A persisted key resolves to a sibling of this checkout. Never take a path,
// branch name or command from the client or silently fall back to the main tree.
export function linkedTrees(root: string, directory: string, trusted: () => boolean): Worktrees {
  const base = basename(root)
  function tree(id: string) {
    if (!/^[a-f0-9]{12}$/.test(id)) throw Error('Invalid worktree')
    return join(dirname(root), base + '-bncf-' + id)
  }
  const location = (id: string) => ({
    workspace: base,
    branch: 'bncf/' + id,
    path: join(tree(id), relative(root, directory)),
    trackedFiles: [],
    repositories: [],
  })
  async function validate(id: string) {
    if (!trusted()) throw Error('Git · trusted project required')
    const path = tree(id)
    const common = async (cwd: string) =>
      projectKey(
        await realpath(await execute(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir')),
      )
    const [here, parent, top, sub] = await Promise.all([
      common(path),
      common(root),
      execute(path, 'rev-parse', '--show-toplevel'),
      realpath(location(id).path),
    ])
    if (
      here !== parent ||
      projectKey(resolve(top)) !== projectKey(path) ||
      projectKey(sub) !== projectKey(location(id).path)
    )
      throw Error('Git · worktree changed')
  }
  return {
    trusted,
    location,
    validate,
    async head() {
      if (!trusted()) throw Error('Git · trusted project required')
      return execute(root, 'rev-parse', '--verify', 'HEAD^{commit}')
    },
    async create(commit = 'HEAD') {
      if (commit !== 'HEAD' && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit))
        throw Error('Invalid commit')
      if (!trusted()) throw Error('Git · trusted project required')
      const id = randomUUID().replaceAll('-', '').slice(0, 12)
      if (projectKey(resolve(await execute(root, 'rev-parse', '--show-toplevel'))) !== projectKey(root))
        throw Error('Git · repository required')
      await execute(root, 'worktree', 'add', '-b', 'bncf/' + id, tree(id), commit)
      await validate(id)
      return id
    },
    watch(id, update) {
      let closed = false,
        revision = 0
      const stop = observeRepositories(tree(id), location(id).path, (location) => {
        const current = ++revision
        update({ ...location, trackedFiles: [] })
        void execute(location.path!, 'ls-files', '-z', '--cached')
          .then((list) => {
            if (!closed && current === revision)
              update({
                ...location,
                trackedFiles: list
                  .split('\0')
                  .filter((f) => f && f === safeText(f))
                  .slice(0, 5000),
              })
          })
          .catch(() => {})
      })
      return () => {
        closed = true
        stop()
      }
    },
  }
}
