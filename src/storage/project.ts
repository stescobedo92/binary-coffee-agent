import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

// A locked-down terminal can deny access to the user's home. In that case
// use the installation's private data folder, never the repository selected by --cwd.
const local = join(import.meta.dir, '..', '..', '.bncf-local')
export function existingHome() {
  const home = appHome()
  // A user launching the same installation from another shell must keep the
  // existing database, even if that shell now has write access to the profile.
  const persisted = (dir: string) =>
    existsSync(join(dir, 'sessions.db')) || existsSync(join(dir, 'workspaces.sqlite'))
  return !process.env.BNCF_HOME && !persisted(home) && persisted(local) ? local : home
}
// The private SDK store must not redirect gh away from the CLI account
// that the user already authenticated before starting Binary Coffee.
let githubConfig: { XDG_CONFIG_HOME: string | undefined } | undefined
export function githubEnv() {
  return { ...process.env, ...githubConfig, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' }
}
export function prepareStorage() {
  const home = existingHome()
  if (home !== local || process.env.BNCF_HOME) {
    try {
      mkdirSync(home, { recursive: true, mode: 0o700 })
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (process.env.BNCF_HOME || !(code === 'EPERM' || code === 'EACCES')) throw error
    }
  }
  mkdirSync(local, { recursive: true, mode: 0o700 })
  githubConfig ??= { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME }
  process.env.BNCF_HOME = local
  for (const name of ['CONFIG', 'DATA', 'CACHE', 'STATE'])
    process.env['XDG_' + name + '_HOME'] = join(local, name.toLowerCase())
  return local
}

export function appHome() {
  const path = process.env.BNCF_HOME
  if (path && !isAbsolute(path)) throw Error('BNCF_HOME must be absolute')
  return path || join(homedir(), '.bncf')
}

export function git(directory: string, ...args: string[]) {
  if (!Bun.which('git')) return ''
  const result = Bun.spawnSync(
    ['git', '--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', directory, ...args],
    { stderr: 'ignore', timeout: 2500 },
  )
  return result.exitCode === 0 ? result.stdout.toString('utf8') : ''
}

// Worktrees are deliberately separate. Two unrelated folders named "app" must
// never share a conversation, even when their branch names are identical.
export function projectRoot(directory: string) {
  const real = realpathSync.native(directory)
  const root = git(real, 'rev-parse', '--show-toplevel').trimEnd()
  return root ? realpathSync.native(root) : real
}
export function projectKey(root: string) {
  return process.platform === 'win32' ? root.toLowerCase() : root
}
