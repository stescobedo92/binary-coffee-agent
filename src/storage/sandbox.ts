import { lstat, readFile } from 'node:fs/promises'
import { safeFile } from './studio-files'
import { terminalText } from '../core/project-tools'
import { z } from 'zod'

const image = z
  .string()
  .max(160)
  .regex(/^[a-z0-9][a-z0-9._/-]*(?::[a-zA-Z0-9_][a-zA-Z0-9_.-]*)?$/)
export const containerRequest = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('status') }),
  z.strictObject({ op: z.literal('stop'), id: z.uuid() }),
  z.strictObject({
    op: z.literal('run'),
    image,
    command: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .regex(/^[^\0]+$/),
    network: z.boolean(),
    confirmed: z.literal(true),
  }),
])
export type ContainerRun = {
  id: string
  image: string
  command: string
  network: boolean
  started: number
  status: 'copying' | 'running' | 'stopped' | 'failed' | 'done'
  files: number
  log: string
  exit?: number
}
type Job = { view: ContainerRun; stop: () => void }

export async function archive(root: string) {
  // The container never sees a bind mount. Respect ignore rules, omit hidden
  // files, links, credentials, caches and build output. Fail on size overflow.
  const git = Bun.spawn(
    [
      'git',
      '--no-optional-locks',
      '-c',
      'core.fsmonitor=false',
      '-C',
      root,
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      '-z',
    ],
    { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: 10000 },
  )
  const list = await new Response(git.stdout).text()
  if (await git.exited) throw Error('Git checkout required')
  const data: Record<string, Uint8Array> = Object.create(null)
  let bytes = 0,
    count = 0
  for (const file of new Set(list.split('\0'))) {
    if (
      !file ||
      /(?:^|\/)(?:\.|dist\/|obj\/|build\/|vendor\/|target\/|coverage\/|.*(?:credentials?|secrets?|tokens?|passwords?|private[-_]?key))|\.(?:sqlite3?|db|log|crt|cer|env|jks)$/i.test(
        file,
      )
    )
      continue
    let path
    try {
      path = safeFile(root, file)
    } catch {
      continue
    }
    const info = await lstat(path).catch(() => undefined)
    if (!info?.isFile() || info.nlink !== 1) continue
    if (++count > 5000 || (bytes += info.size) > 64 * 1024 * 1024)
      throw Error('Snapshot exceeds 64 MiB or 5000 files')
    const contents = await readFile(path)
    if (contents.length !== info.size || safeFile(root, file) !== path) throw Error('File changed')
    data[file] = contents
  }
  if (!count) throw Error('Empty checkout')
  return { count, bytes: await new Bun.Archive(data).bytes() }
}

// Resolve once per run and pin cleanup to the same local daemon. A remote
// default Docker context must never receive a copy of the project.
export async function localDocker() {
  const probe = Bun.spawn(['docker', 'context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'ignore',
    timeout: 5000,
  })
  const host = (await new Response(probe.stdout).text()).trim()
  if ((await probe.exited) || !/^(?:unix:\/\/\/[^/\s]\S*|npipe:\/\/\/\/\.\/pipe\/[\w.-]+)$/.test(host))
    throw Error('A local Docker socket is required')
  return ['docker', '--host', host]
}

export function containers() {
  const jobs = new Map<string, Job>()
  const busy = (j: Job) => ['copying', 'running'].includes(j.view.status)
  function run(session: string, root: string, a: z.infer<typeof containerRequest>) {
    const prev = jobs.get(session)
    if (a.op === 'status') return prev?.view
    if (a.op === 'stop') {
      if (a.id !== prev?.view.id) throw Error('Unknown job')
      prev.stop()
      return prev.view
    }
    if ((prev && busy(prev)) || [...jobs.values()].filter(busy).length >= 2) throw Error('Busy')
    const id = crypto.randomUUID(),
      name = 'bncf-' + id
    const view: ContainerRun = {
      id,
      image: a.image,
      command: a.command,
      network: a.network,
      started: Date.now(),
      status: 'copying',
      files: 0,
      log: '',
    }
    let proc: ReturnType<typeof Bun.spawn> | undefined
    let docker: string[]
    const cleanup = async () => {
      try {
        await Bun.spawn([...docker, 'rm', '-f', name], {
          stdin: 'ignore',
          stdout: 'ignore',
          stderr: 'ignore',
          timeout: 10000,
        }).exited
      } catch {}
    }
    const stop = () => {
      if (!busy(job)) return
      view.status = 'stopped'
      if (proc) {
        proc.kill()
        void cleanup()
      }
    }
    const job = { view, stop }
    jobs.set(session, job)
    const timer = setTimeout(stop, 180000)
    async function read(stream: ReadableStream<Uint8Array>) {
      const decoder = new TextDecoder()
      for await (const chunk of stream)
        view.log = terminalText(view.log + decoder.decode(chunk, { stream: true }))
    }
    void (async () => {
      docker = await localDocker()
      if (!busy(job)) return
      const snapshot = await archive(root)
      if (!busy(job)) return
      view.files = snapshot.count
      const child = Bun.spawn(
        [
          ...docker,
          'run',
          '--rm',
          '--interactive',
          '--name',
          name,
          '--pull=never',
          '--network',
          view.network ? 'bridge' : 'none',
          '--cap-drop=ALL',
          '--security-opt=no-new-privileges',
          '--read-only',
          '--tmpfs',
          '/work:rw,exec,nosuid,nodev,size=384m,mode=1777',
          '--tmpfs',
          '/tmp:rw,nosuid,nodev,size=128m,mode=1777',
          '--user',
          '65534:65534',
          '--pids-limit',
          '128',
          '--memory',
          '768m',
          '--memory-swap',
          '768m',
          '--cpus',
          '1',
          '-e',
          'HOME=/tmp',
          '-w',
          '/work',
          '--entrypoint',
          '/bin/sh',
          view.image,
          '-c',
          'tar -xf - && exec /bin/sh -c "$1"',
          'bncf',
          view.command,
        ],
        { stdin: snapshot.bytes, stdout: 'pipe', stderr: 'pipe' },
      )
      proc = child
      view.status = 'running'
      const [exit] = await Promise.all([child.exited, read(child.stdout), read(child.stderr)])
      view.exit = exit
      if (busy(job)) view.status = exit === 0 ? 'done' : 'failed'
    })()
      .catch((e) => {
        if (!busy(job)) return
        view.status = 'failed'
        view.log = terminalText(String(e))
      })
      .finally(() => {
        clearTimeout(timer)
        if (proc && view.status !== 'done') void cleanup()
      })
    return view
  }
  return {
    run,
    get size() {
      return jobs.size
    },
    retain(open: string[]) {
      for (const [id, job] of jobs)
        if (!open.includes(id)) {
          job.stop()
          jobs.delete(id)
        }
    },
  }
}
