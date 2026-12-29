export type GitAction = 'branches' | 'switch' | 'fetch' | 'push' | 'pull'
export type GitRequest = {
  action: GitAction
  path: string
  branch: string
  target?: string
}
export type GitResult =
  | { ok: true; branches?: string[] }
  | { ok: false; error: 'busy' | 'restricted' | 'changed' | 'dirty' | 'failed' }

export function githubRepo(remote: string) {
  const slug =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(
      remote.trim(),
    )?.[1]
  return slug && !/\/\.{1,2}$/.test(slug) ? slug : undefined
}

export function gitRequest(value: unknown): value is GitRequest {
  if (!value || typeof value !== 'object') return false
  const { path, branch, action, target } = value as GitRequest
  return (
    typeof path === 'string' &&
    typeof branch === 'string' &&
    ['branches', 'switch', 'fetch', 'pull', 'push'].includes(action) &&
    (action !== 'switch' || (typeof target === 'string' && !!target && !target.startsWith('-')))
  )
}
