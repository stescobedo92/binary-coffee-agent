import { createHash, randomUUID } from 'node:crypto'
import { realpath, stat, readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { z } from 'zod'
import type { DeskRequest, DeskResult } from '../core/desk'
import { githubRepo } from '../core/git'
import { githubEnv } from './project'
import { safeText } from '../core/engine'
import type { ViewState } from '../core/workspace'
import { localPath } from '../engines/auto'

const repository = { path: z.string().min(1).max(4096), branch: z.string().min(1).max(1024) }
export const deskRequest = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('preview'),
    url: z.string().max(2048),
    lossless: z.boolean().optional(),
  }),
  z.strictObject({ ...repository, action: z.literal('overview') }),
  z.strictObject({ ...repository, action: z.literal('comments'), number: z.int().positive() }),
  z.strictObject({
    ...repository,
    action: z.literal('create'),
    title: z.string().min(1).max(200),
    body: z.string().max(10000),
    base: z.string().regex(/^[\w][\w./-]{0,200}$/),
    confirmed: z.literal(true),
  }),
  z.strictObject({
    ...repository,
    action: z.literal('resolve'),
    file: z.string().min(1).max(4096),
    version: z.string().regex(/^[0-9a-f]{64}$/),
    content: z.string().max(128 * 1024),
    confirmed: z.literal(true),
  }),
])

async function execute(args: string[], body?: object) {
  const child = Bun.spawn(args, {
    env: {
      ...(args[0] === 'gh' ? githubEnv() : process.env),
      GH_PAGER: '',
      GH_HOST: 'github.com',
      GIT_TERMINAL_PROMPT: '0',
    },
    stdin: body ? Buffer.from(JSON.stringify(body)) : 'ignore',
    stdout: 'pipe',
    stderr: 'ignore',
    timeout: 20000,
  })
  const data = await new Response(child.stdout).text()
  if ((await child.exited) !== 0) throw Error('Operation failed')
  return data.trimEnd()
}
const pull = z.object({
  number: z.int(),
  title: z.string(),
  head: z.object({ ref: z.string() }),
  base: z.object({ ref: z.string() }),
})
const run = z.object({
  id: z.int(),
  name: z.string().nullable(),
  head_branch: z.string().nullable(),
  status: z.string(),
  conclusion: z.string().nullish(),
})
const comment = z.object({
  user: z.object({ login: z.string() }).nullish(),
  body: z.string().nullish(),
  path: z.string().optional(),
  state: z.string().optional(),
})
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
async function conflict(root: string, file: string) {
  const path = join(root, file)
  if (!localPath(root, file, true)) return { file }
  const meta = await stat(path).catch(() => undefined)
  if (meta?.isFile() && meta.size <= 128 * 1024) {
    const bytes = await readFile(path)
    const content = bytes.toString('utf8')
    if (!content.includes('\0') && bytes.equals(Buffer.from(content)))
      return { file, content, version: hash(content) }
  }
  return { file }
}

export function githubActions(state: () => ViewState, writing = new Set<string>()) {
  return async (req: Exclude<DeskRequest, { action: 'preview' }>): Promise<DeskResult> => {
    const view = state()
    const { path, branch } = req
    const repo = view.repositories?.find((r) => r.path === path && r.branch === branch)
    if (!repo || view.startup || !view.canManageGit) return { error: 'restricted' }
    const changing = req.action === 'create' || req.action === 'resolve'
    const stale = () =>
      state().active !== view.active || !state().canManageGit || state().sessions.some((s) => s.locked)
    if (writing.has(path) || (changing && stale())) return { error: 'busy' }
    if (changing) writing.add(path)
    const git = (...args: string[]) =>
      execute(['git', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-C', path, ...args])
    try {
      if ((await realpath(await git('rev-parse', '--show-toplevel'))) !== (await realpath(path)))
        return { error: 'changed' }
      const head = repo.detached
        ? 'HEAD · ' + (await git('rev-parse', '--short', 'HEAD'))
        : await git('symbolic-ref', '--short', 'HEAD')
      if (head !== branch) return { error: 'changed' }
      const paths = (await git('diff', '--name-only', '--diff-filter=U', '-z'))
        .split('\0')
        .filter(Boolean)
      if (req.action === 'resolve') {
        if (
          !req.confirmed ||
          !paths.includes(req.file) ||
          req.content.includes('\0') ||
          /^(?:<{7}|={7}|>{7}|\|{7})/m.test(req.content)
        )
          return { error: 'changed' }
        const source = await conflict(path, req.file)
        if (!source.version || source.version !== req.version || stale()) return { error: 'changed' }
        const text = source.content!.includes('\r\n')
          ? req.content.replace(/\r?\n/g, '\r\n')
          : req.content
        if (Buffer.byteLength(text) > 128 * 1024) return { error: 'changed' }
        if (source.content !== text) {
          const target = join(path, req.file)
          const tmp = join(dirname(target), '.bncf-' + randomUUID() + '.tmp')
          await writeFile(tmp, text, { flag: 'wx', mode: (await stat(target)).mode & 0o777 })
          try {
            if ((await conflict(path, req.file)).version !== req.version || stale())
              return { error: 'changed' }
            await rename(tmp, target)
          } finally {
            await unlink(tmp).catch(() => {})
          }
        }
        if ((await conflict(path, req.file)).version !== hash(text) || stale())
          return { error: 'changed' }
        await git('add', '--', req.file)
        return {}
      }
      const result: DeskResult = {}
      if (req.action === 'overview') {
        result.conflicts = await Promise.all(paths.slice(0, 24).map((file) => conflict(path, file)))
        if (!repo.github) return result
      }
      const slug = githubRepo(await git('config', '--local', '--get', 'remote.origin.url'))
      if (!slug || slug !== repo.github) return { error: 'changed' }
      const api = async (resource: string, body?: object) =>
        JSON.parse(
          await execute(
            [
              'gh',
              'api',
              '--hostname',
              'github.com',
              'repos/' + slug + '/' + resource,
              ...(body ? ['--method', 'POST', '--input', '-'] : []),
            ],
            body,
          ),
        ) as unknown
      if (req.action === 'create') {
        if (
          !req.confirmed ||
          repo.detached ||
          !req.title.trim() ||
          paths.length ||
          req.base === branch ||
          stale()
        )
          return { error: 'changed' }
        const created = await api('pulls', {
          title: req.title,
          base: req.base,
          body: req.body,
          head: branch,
        })
        return { created: pull.parse(created).number }
      }
      if (req.action === 'comments') {
        const id = req.number
        const data = await Promise.all(
          ['issues/' + id + '/comments', 'pulls/' + id + '/reviews', 'pulls/' + id + '/comments'].map(
            async (url) => comment.array().parse(await api(url + '?per_page=50')),
          ),
        )
        return {
          comments: data.flat().map((c) => ({
            author: safeText(c.user?.login ?? 'GitHub'),
            body: safeText((c.body || c.state || '').slice(0, 6000)),
            path: c.path,
          })),
        }
      }
      const [pulls, runs] = await Promise.allSettled([
        api('pulls?state=open&per_page=25').then((x) => pull.array().parse(x)),
        api('actions/runs?per_page=12').then(
          (x) => z.object({ workflow_runs: run.array() }).parse(x).workflow_runs,
        ),
      ])
      if (pulls.status === 'fulfilled')
        result.pulls = pulls.value.map((p) => ({
          number: p.number,
          title: p.title,
          head: p.head.ref,
          base: p.base.ref,
        }))
      if (runs.status === 'fulfilled')
        result.runs = runs.value.map((r) => ({
          id: r.id,
          name: r.name ?? 'Actions',
          branch: r.head_branch ?? '',
          state: r.conclusion ?? r.status,
        }))
      if (!result.pulls || !result.runs) result.error = 'github'
      return result
    } catch {
      return { error: 'unavailable' }
    } finally {
      if (changing) writing.delete(path)
    }
  }
}
