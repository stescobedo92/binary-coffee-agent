import { git } from '../storage/project'
import type { Checks, ReviewSource } from '../core/review'

export function githubRepo(remote: string) {
  return /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(
    remote.trim(),
  )?.[1]
}

type Rollup = { status?: string; conclusion?: string; state?: string }
export function checkState(state: string, checks: Rollup[]): Checks {
  if (state === 'MERGED') return 'merged'
  if (state === 'CLOSED') return 'closed'
  if (!checks.length) return 'none'
  const states = checks.map((c) => c.conclusion || c.state || c.status)
  if (
    states.some(
      (s) =>
        s &&
        [
          'FAILURE',
          'ERROR',
          'TIMED_OUT',
          'ACTION_REQUIRED',
          'CANCELLED',
          'STARTUP_FAILURE',
          'STALE',
        ].includes(s),
    )
  )
    return 'failed'
  if (
    states.some(
      (s) => s && ['PENDING', 'WAITING', 'IN_PROGRESS', 'REQUESTED', 'QUEUED', 'EXPECTED'].includes(s),
    )
  )
    return 'running'
  return states.every((s) => s && ['NEUTRAL', 'SUCCESS', 'SKIPPED'].includes(s)) ? 'passed' : 'none'
}

// Read-only lookup with the CLI's own credentials. No shell, no arbitrary
// host supplied by a reply, no sign-in prompt and no credentials in the UI.
export function githubReviews(directory: string): ReviewSource | undefined {
  const repository = githubRepo(git(directory, 'config', '--local', '--get', 'remote.origin.url'))
  const gh = Bun.which('gh')
  if (!repository || !gh) return
  return {
    repository,
    async read(number, signal) {
      const proc = Bun.spawn(
        [
          gh,
          'pr',
          'view',
          String(number),
          '--repo',
          'github.com/' + repository,
          '--json',
          'number,state,statusCheckRollup',
        ],
        {
          cwd: directory,
          stdin: 'ignore',
          stdout: 'pipe',
          stderr: 'ignore',
          env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' },
          signal,
          timeout: 8000,
        },
      )
      const data = await new Response(proc.stdout).text()
      if ((await proc.exited) !== 0) return
      const result = JSON.parse(data)
      if (result.number !== number || !Array.isArray(result.statusCheckRollup)) return
      return checkState(result.state, result.statusCheckRollup)
    },
  }
}
