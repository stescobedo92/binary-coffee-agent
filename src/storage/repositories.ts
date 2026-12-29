import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, sep } from 'node:path'
import { safeText, type ProjectLocation, type Repository } from '../core/engine'
import { githubRepo } from '../core/git'

// Resolve linked worktrees through Git. Do not parse .git pointer files or
// expose remote URLs (they may contain credentials) in the application.
async function query(path: string, ...args: string[]) {
  try {
    const child = Bun.spawn(['git', '--no-optional-locks', '-C', path, ...args], {
      stdin: 'ignore',
      stderr: 'ignore',
      stdout: 'pipe',
      timeout: 2500,
    })
    const output = await new Response(child.stdout).text()
    return (await child.exited) === 0 ? output.trimEnd() : ''
  } catch {
    return ''
  }
}

type Entry = { gitDir: string; config: string; signature: string; repo: Repository }
const home = homedir()

async function stamp(file: string) {
  const info = await stat(file).catch(() => undefined)
  return info ? [info.ino, info.mtimeMs, info.size].join(':') : ''
}

async function inspect(path: string, previous?: Entry): Promise<Entry | undefined> {
  const gitDir = previous?.gitDir || (await query(path, 'rev-parse', '--absolute-git-dir'))
  if (!gitDir) return
  const headStamp = await stamp(join(gitDir, 'HEAD'))
  const config =
    previous?.config ||
    join(
      (await query(path, 'rev-parse', '--path-format=absolute', '--git-common-dir')) || gitDir,
      'config',
    )
  const signature = headStamp && headStamp + '/' + (await stamp(config))
  if (previous && signature && previous.signature === signature) return previous
  const [branch, origin] = await Promise.all([
    query(path, 'symbolic-ref', '--short', '-q', 'HEAD'),
    query(path, 'config', '--local', '--get', 'remote.origin.url'),
  ])
  const head = branch || (await query(path, 'rev-parse', '--short', 'HEAD'))
  if (!head) return
  return {
    gitDir,
    config,
    signature,
    repo: {
      name: safeText(basename(path) || path),
      path: safeText(path),
      displayPath: path.startsWith(home + sep) ? safeText('~' + path.slice(home.length)) : undefined,
      branch: safeText(branch || 'HEAD · ' + head),
      detached: !branch,
      hasOrigin: !!origin,
      github: githubRepo(origin),
    },
  }
}

// Support a workspace containing several repositories without recursively
// walking the user's project. A normal refresh only stats the tracked HEADs.
export function observeRepositories(
  root: string,
  directory: string,
  update: (location: ProjectLocation) => void,
) {
  if (!Bun.which('git')) return () => {}
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let entries = new Map<string, Entry>()
  let last = ''
  let scan = 0
  async function refresh() {
    const paths = [root]
    const discover = scan++ % 6 === 0
    if (discover) {
      const children = await readdir(directory, { withFileTypes: true }).catch(() => [])
      const folders = children.filter(
        (d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules',
      )
      for (let i = 0; i < folders.length && !closed; i += 16) {
        const found = await Promise.all(
          folders.slice(i, i + 16).map(async (d) => {
            const path = join(directory, d.name)
            return (await stamp(join(path, '.git'))) ? path : undefined
          }),
        )
        for (const path of found) if (path) paths.push(path)
      }
    } else {
      for (const path of entries.keys()) if (path !== root) paths.push(path)
    }
    const next = new Map<string, Entry>()
    for (const path of paths) {
      if (closed) return
      if (path === root && !entries.has(path) && !discover) continue
      const entry = await inspect(path, entries.get(path))
      if (entry) next.set(path, entry)
    }
    entries = next
    const repositories = Array.from(entries.values(), (e) => e.repo)
    const key = JSON.stringify(repositories)
    if (key !== last && !closed) {
      last = key
      update({
        workspace: safeText(basename(root) || root),
        branch: entries.get(root)?.repo.branch ?? '',
        path: safeText(directory),
        repositories,
      })
    }
  }
  async function poll() {
    try {
      await refresh()
    } finally {
      if (!closed) timer = setTimeout(poll, 2000)
    }
  }
  void poll()
  return () => {
    closed = true
    clearTimeout(timer)
  }
}
