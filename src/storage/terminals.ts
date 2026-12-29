import { join } from 'node:path'
import { z } from 'zod'
const dimensions = { cols: z.int().min(2).max(500), rows: z.int().min(1).max(200) }
export const terminalRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('start'), confirmed: z.literal(true), ...dimensions }),
  z.strictObject({ action: z.literal('poll'), id: z.uuid(), offset: z.int().nonnegative() }),
  z.strictObject({ action: z.literal('input'), id: z.uuid(), data: z.string().max(65536) }),
  z.strictObject({ action: z.literal('resize'), id: z.uuid(), ...dimensions }),
  z.strictObject({ action: z.literal('stop'), id: z.uuid() }),
])
type Request = z.infer<typeof terminalRequest>
const maxBuffer = 256 * 1024
function start(root: string) {
  const env = { ...process.env }
  for (const key of ['JIRA_API_TOKEN', 'AZURE_DEVOPS_PAT', 'OPENCODE_SERVER_PASSWORD']) delete env[key]
  const child = Bun.spawn(['node', join(import.meta.dir, '../../bin/shell-bridge.mjs')], {
    cwd: root,
    env,
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'ignore',
  })
  const id = crypto.randomUUID()
  let buffer = '',
    end = 0,
    exit: number | undefined,
    stopped = false
  const read = async () => {
    const decoder = new TextDecoder()
    for await (const chunk of child.stdout) {
      const text = decoder.decode(chunk, { stream: true })
      buffer = (buffer + text).slice(-maxBuffer)
      end += text.length
    }
    exit = await child.exited
  }
  void read().catch(() => {
    exit = 1
  })
  function stop() {
    if (stopped || exit !== undefined) return
    stopped = true
    void child.stdin.end()
    setTimeout(() => {
      if (child.exitCode === null) child.kill()
    }, 3000).unref()
  }
  return {
    id,
    root,
    stop,
    run(req: Request) {
      if (req.action === 'stop') stop()
      else if (req.action !== 'poll' && exit === undefined && !stopped) {
        child.stdin.write(JSON.stringify(req) + '\n')
        void child.stdin.flush()
      }
      const offset = req.action === 'poll' ? req.offset : 0
      return {
        id,
        offset: end,
        exit,
        reset: offset < end - buffer.length,
        data: req.action === 'poll' ? buffer.slice(Math.max(0, offset - end + buffer.length)) : '',
      }
    },
  }
}
export type TerminalReply = ReturnType<ReturnType<typeof start>['run']>
export function terminals() {
  const instances = new Map<string, ReturnType<typeof start>>()
  return {
    get size() {
      return instances.size
    },
    run(session: string, root: string, request: Request) {
      let term = instances.get(session)
      if (request.action === 'start') {
        if (term?.root !== root) {
          term?.stop()
          instances.delete(session)
          term = undefined
        }
        if (!term) {
          if (instances.size >= 12) throw Error('Busy')
          term = start(root)
          instances.set(session, term)
        }
      } else if (!term || term.id !== request.id || term.root !== root) throw Error('Not found')
      const result = term.run(request)
      if (request.action === 'stop' || (request.action === 'poll' && result.exit !== undefined))
        instances.delete(session)
      return result
    },
    retain(ids: string[]) {
      for (const [id, term] of instances)
        if (!ids.includes(id)) {
          term.stop()
          instances.delete(id)
        }
    },
  }
}
