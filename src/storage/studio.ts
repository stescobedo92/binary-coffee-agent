import { resolve, relative, sep } from 'node:path'
import { z } from 'zod'
import type { Client } from '../core/application'
import type { Workspace } from '../core/workspace'
import { CodeIndex } from './code-index'
import {
  browse,
  docsFiles,
  FileChanged,
  generateDocs,
  safeFile,
  saveSource,
  sourceFile,
} from './studio-files'
import { providers, loadIssues, TrackerSetup, type Ticket } from './issues'
import { terminals, terminalRequest, type TerminalReply } from './terminals'
import { events, alerts, desktopAlert } from './notifications'
const path = z.string().max(1024)
const version = z.string().regex(/^[a-f0-9]{64}$/)
const enabled = z.array(z.enum(events)).max(events.length)
export const studioRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('browse'), dir: path }),
  z.strictObject({ action: z.literal('read'), file: path }),
  z.strictObject({
    action: z.literal('save'),
    file: path,
    version,
    text: z.string().max(262144),
    confirmed: z.literal(true),
  }),
  z.strictObject({ action: z.literal('impact'), file: path }),
  z.strictObject({ action: z.literal('docs') }),
  z.strictObject({
    action: z.literal('publishDocs'),
    targets: z
      .array(
        z.strictObject({
          file: z.enum(docsFiles),
          version: z.union([version, z.literal('new')]),
          digest: version,
        }),
      )
      .min(1)
      .max(4),
    confirmed: z.literal(true),
  }),
  z.strictObject({
    action: z.literal('issues'),
    provider: z.enum(providers),
    repo: z.string().max(4096).optional(),
  }),
  z.strictObject({ action: z.literal('usage') }),
  z.strictObject({ action: z.literal('workspace'), scope: z.array(path).max(20).optional() }),
  z.strictObject({
    action: z.literal('notifications'),
    enabled: enabled.optional(),
    test: z.literal(true).optional(),
  }),
  z.strictObject({ action: z.literal('terminal'), command: terminalRequest }),
])
export type StudioRequest = z.infer<typeof studioRequest>
export type StudioResult = {
  error?: 'changed' | 'unavailable' | 'setup'
  listing?: Awaited<ReturnType<typeof browse>>
  source?: Awaited<ReturnType<typeof sourceFile>>
  impact?: Awaited<ReturnType<CodeIndex['impact']>>
  docs?: (Awaited<ReturnType<typeof generateDocs>>[number] & { digest: string })[]
  tickets?: Ticket[]
  usage?: ReturnType<Workspace['usage']>
  repos?: { dir: string; name: string; branch: string }[]
  enabled?: z.infer<typeof enabled>
  terminal?: TerminalReply
}
export type StudioTransport = (session: string, request: StudioRequest) => Promise<StudioResult>
export function studio(app: Client) {
  const shells = terminals()
  let listening: z.infer<typeof enabled> = []
  let previous = app.state.sessions
  let current: CodeIndex | undefined,
    directory = ''
  const off = app.subscribe(() => {
    if (!shells.size && !listening.length) return
    const s = app.state
    if (shells.size) shells.retain(s.open)
    if (listening.length && s.options)
      for (const event of alerts(previous, s.sessions)) {
        if (listening.includes(event)) void desktopAlert(event, s.lang === 'es').catch(() => {})
      }
    previous = s.sessions
  })
  return {
    stop() {
      off()
      shells.retain([])
    },
    async run(session: string, a: StudioRequest): Promise<StudioResult> {
      const state = app.state,
        root = state.path
      if (!root || state.startup || !state.options || !state.canManageGit || state.active !== session)
        return { error: 'unavailable' }
      if (!current || root !== directory) {
        current = new CodeIndex(root)
        directory = root
      }
      const index = current
      try {
        switch (a.action) {
          case 'usage':
            return { usage: app.usage?.() ?? [] }
          case 'terminal':
            return { terminal: shells.run(session, root, a.command) }
          case 'browse':
            return { listing: await browse(root, a.dir) }
          case 'read':
            return { source: await sourceFile(root, a.file) }
          case 'save':
            return { source: await saveSource(root, a.file, a.version, a.text) }
          case 'impact':
            safeFile(root, a.file)
            return { impact: await index.impact(a.file) }
          case 'docs':
          case 'publishDocs': {
            const docs = (
              await generateDocs(
                root,
                index,
                state.changes.map((c) => c.file),
              )
            ).map((doc) => ({
              ...doc,
              digest: new Bun.CryptoHasher('sha256').update(doc.text).digest('hex'),
            }))
            if (a.action === 'docs') return { docs }
            const selected = a.targets.map((v) =>
              docs.find((d) => d.file === v.file && d.version === v.version && d.digest === v.digest),
            )
            if (
              selected.includes(undefined) ||
              new Set(selected).size !== selected.length ||
              app.state.active !== session
            )
              throw new FileChanged()
            for (const d of selected) if (d?.changed) await saveSource(root, d.file, d.version, d.text)
            return {}
          }
          case 'issues':
            return {
              tickets: await loadIssues(
                a.provider,
                state.repositories?.find((repo) => repo.path === a.repo)?.github,
              ),
            }
          case 'notifications': {
            if (a.enabled) {
              previous = state.sessions
              listening = a.enabled
            }
            if (a.test && !(await desktopAlert('test', state.lang === 'es')))
              return { error: 'unavailable' }
            return { enabled: listening }
          }
          case 'workspace': {
            const repos = (state.repositories ?? []).flatMap((r) => {
              const dir = relative(resolve(root), resolve(r.path)).split(sep).join('/')
              if (dir) {
                try {
                  safeFile(root, dir)
                } catch {
                  return []
                }
              }
              return [{ dir, name: r.name, branch: r.branch }]
            })
            if (a.scope) {
              if (!app.setScope || a.scope.some((dir) => !repos.some((r) => r.dir === dir)))
                return { error: 'changed' }
              app.setScope([...new Set(a.scope)].map((d) => d || '.'))
            }
            return { repos }
          }
        }
      } catch (e) {
        return {
          error:
            e instanceof FileChanged ? 'changed' : e instanceof TrackerSetup ? 'setup' : 'unavailable',
        }
      }
    },
  }
}
