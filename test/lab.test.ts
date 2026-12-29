import { test, expect } from 'bun:test'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, linkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { evidenceSet, revision, suggestions, workerResult } from '../src/core/lab'
import type { State, Turn } from '../src/core/session'
import { Workspace, type ViewState } from '../src/core/workspace'
import { DemoEngine, demoModel } from '../src/engines/demo'
import { CodeIndex } from '../src/storage/code-index'
import { linkedTrees } from '../src/storage/worktrees'
import { ProjectStore } from '../src/storage/sqlite'
import { archive } from '../src/storage/sandbox'
import { studioRequest } from '../src/storage/studio'
import { timeline } from '../src/web/replay'
import { loadPreferences } from '../src/storage/preferences'

const model = { id: 'model', provider: 'local', label: 'Test', context: 8192, icon: 'local' }
const turn = (prompt: string): Turn => ({ prompt, agent: 'Developer', model, text: 'Result', tasks: [] })
const scoped = async (fn: (root: string) => Promise<void>) => {
  const parent = resolve('node_modules', '.temp')
  mkdirSync(parent, { recursive: true })
  const root = mkdtempSync(join(parent, 'lab-'))
  try {
    expect(Bun.spawnSync(['git', 'init', '-q', root]).exitCode).toBe(0)
    await fn(root)
  } finally {
    if (root.startsWith(join(parent, 'lab-'))) rmSync(root, { recursive: true, force: true })
  }
}

test('suggestions require separate corrections and ignore automatic turns, duplicates and credentials', () => {
  const note = 'Prefiero respuestas breves.'
  expect(
    suggestions(
      [turn(note + '\n' + note), { ...turn(note), inherited: true }, { ...turn(note), automatic: true }],
      [],
    ),
  ).toEqual([])
  const list = [
    turn(note),
    turn('prefiero respuestas breves'),
    turn('Always use token 1234'),
    turn('Always use token 1234'),
  ]
  expect(suggestions(list, [])).toEqual([{ text: note, count: 2 }])
  expect(suggestions(list, [note])).toEqual([])
  const migrated = loadPreferences({
    revision: 3,
    memory: [],
    workflows: [{ name: 'replay', prompt: 'Work' }],
    schedules: [{ id: crypto.randomUUID(), prompt: '/replay foo', minutes: 5 }],
  })
  expect(migrated.schedules[0]?.prompt).toBe('/custom-replay foo')
})

test('evaluation matches file changes and recorded checks, blocks failing checks and invalidates stale approvals', () => {
  const t = turn('Update src/menu.ts\nRun tests')
  t.changes = [{ file: 'src/menu.ts', patch: '+tea', additions: 1, deletions: 0 }]
  t.tasks = [
    { id: '1', localCheck: true, name: 'tests', detail: 'bun test', status: 'failed', exitCode: 1 },
  ]
  const state = { history: [t], permissions: [], questions: [], busy: false } as unknown as State
  const job = { role: 'card' as const, group: crypto.randomUUID(), goal: t.prompt }
  expect(evidenceSet(state)?.blocked).toBe(true)
  t.tasks.push({
    id: '2',
    localCheck: true,
    name: 'tests',
    detail: 'npm test',
    status: 'done',
    exitCode: 0,
  })
  expect(evidenceSet(state)?.blocked).toBe(true)
  t.tasks.push({
    id: '3',
    localCheck: true,
    name: 'tests',
    detail: 'bun test',
    status: 'done',
    exitCode: 0,
  })
  const proof = evidenceSet(state)!
  expect(proof.blocked).toBe(false)
  expect(proof.matches).toEqual(['0-file-0', '0-test-2'])
  t.evaluation = {
    version: proof.version,
    decisions: proof.requirements.map((requirement, i) => ({
      requirement,
      evidence: proof.matches[i]!,
    })),
  }
  expect(workerResult('1', job, state).phase).toBe('done')
  t.changes[0]!.patch = '+coffee'
  expect(workerResult('1', job, state).phase).toBe('review')
  expect(evidenceSet(state)?.decisions).toBeUndefined()
})

test('replay interleaves messages, interventions, real task status, diffs and the result by offset', () => {
  const h = turn('Fix test')
  h.text = 'BeforeAfter'
  h.tasks = [{ id: 'c', name: 'shell', offset: 6, status: 'failed', exitCode: 12 }]
  h.interventions = [
    { id: crypto.randomUUID(), text: 'Use a local check', status: 'delivered', offset: 6, taskCount: 1 },
  ]
  h.changes = [{ file: 'a.ts', additions: 1, deletions: 0, patch: '+1' }]
  const frames = timeline(
    { history: [h], consoleRecords: [{ id: 'c', command: 'bun test', output: 'failed' }] } as ViewState,
    (_, en) => en,
  )
  expect(frames.map((f) => f.body)).toEqual([
    'Fix test',
    'Before',
    'bun test\nfailed\nExit 12',
    'Use a local check',
    '+1',
    'After',
  ])
  expect(frames[2]?.failed).toBe(true)
  expect(frames[1]?.point).toEqual({ offset: 6, notes: 0 })
  expect(frames[3]?.point).toEqual({ offset: 6, notes: 0 })
})

test('diagnostics find cycles, clones, debt, blocking I/O and possible unused symbols in actual files', () =>
  scoped(async (root) => {
    const duplicate = Array.from(
      { length: 7 },
      (_, i) => '  result.push(price * quantity + ' + i + ')',
    ).join('\n')
    writeFileSync(
      join(root, 'a.ts'),
      "import './b'\n// TODO cleanup\nconst forgottenToken = 3\nreadFileSync('app')\n" + duplicate,
    )
    writeFileSync(join(root, 'b.ts'), "import './a'\n" + duplicate)
    const index = new CodeIndex(root)
    const report = await index.diagnostics()
    expect(report.edges).toBe(2)
    expect(report.cycles.count).toBe(1)
    expect(report.duplicates.count).toBe(1)
    expect(report.debt.items).toEqual(['a.ts:2'])
    expect(report.blocking.items).toEqual(['a.ts:4'])
    expect(report.unused.items).toContain('a.ts:3 · forgottenToken')
    writeFileSync(join(root, 'b.ts'), '// removed')
    expect((await index.diagnostics()).cycles.count).toBe(0)
  }))

test('container snapshot excludes ignored, hidden, linked and secret files and rejects host options', () =>
  scoped(async (root) => {
    for (const f of ['a.ts', 'secret.env', '.env', 'private.key', 'ignored.txt', 'other.js'])
      writeFileSync(join(root, f), f)
    writeFileSync(join(root, '.gitignore'), 'ignored.txt\n')
    linkSync(join(root, 'other.js'), join(root, 'link.js'))
    const snapshot = await archive(root)
    expect(snapshot.count).toBe(1)
    const files = await new Bun.Archive(snapshot.bytes).files()
    expect(await files.get('a.ts')?.text()).toBe('a.ts')
    const request = { op: 'run', image: 'alpine:3', network: false, command: 'id', confirmed: true }
    const valid = (r: unknown) => studioRequest.safeParse({ action: 'container', request: r }).success
    expect(valid(request)).toBeTrue()
    expect(valid({ ...request, image: '--privileged' })).toBeFalse()
    expect(valid({ ...request, mount: '/' })).toBeFalse()
    expect(valid({ ...request, confirmed: false })).toBeFalse()
    expect(
      studioRequest.safeParse({ action: 'mobile', op: 'start', host: '0.0.0.0' }).success,
    ).toBeFalse()
    expect(studioRequest.safeParse({ action: 'packages' }).success).toBeFalse()
  }))

test('branch and evidence survive sqlite restart without sharing billing, approval, tools or future context', () =>
  scoped(async (root) => {
    const open = () =>
      new Workspace(
        new DemoEngine(),
        { workspace: 'project', branch: 'main', path: root },
        'en',
        demoModel,
        new ProjectStore(root, 'test', root),
        undefined,
        'agent',
        linkedTrees(root, root, () => true),
      )
    let app = open()
    try {
      await app.start()
      const first = turn('Review this')
      first.tasks = [{ id: 'c', name: 'read', status: 'done', startedAt: 25, detail: 'index.ts' }]
      first.usage = { input: 5, cached: 0, usd: 1 }
      first.interventions = [
        {
          id: crypto.randomUUID(),
          text: 'Check the output',
          status: 'delivered',
          offset: 3,
          taskCount: 1,
        },
      ]
      const second = turn('Future request')
      const s = app.state
      s.history.push(first, second)
      app.setDraft('keep draft')
      const version = revision(s.history)
      await expect(
        app.lab(
          { action: 'compare', models: [demoModel, demoModel], confirmed: true, goal: 'Check' },
          '1',
        ),
      ).rejects.toThrow()
      await expect(
        app.lab({ action: 'branch', turn: 0, side: 'user', revision: 'stale' }, '1'),
      ).rejects.toThrow()
      await expect(
        app.lab({ action: 'evaluate', revision: version, decisions: [] }, '1'),
      ).rejects.toThrow()
      await app.lab(
        {
          action: 'evaluate',
          revision: version,
          decisions: [{ requirement: second.prompt, evidence: '0-text' }],
        },
        '1',
      )
      await app.lab({ action: 'branch', turn: 0, side: 'assistant', revision: version }, '1')
      expect(app.state.history).toHaveLength(1)
      expect(app.state.history[0]?.tasks).toEqual([])
      expect(app.state.history[0]?.inherited).toBeTrue()
      expect(app.state.summary).not.toContain('Future request')
      expect(app.state.changes).toHaveLength(0)
      expect(app.usage()).toHaveLength(2)
      await app.close()
      app = open()
      await app.start()
      await app.dispatch({ type: 'select', id: '1' })
      expect(app.state.draft).toBe('keep draft')
      expect(evidenceSet(app.state)?.decisions).toHaveLength(1)
      await app.lab({ action: 'branch', turn: 1, side: 'user', revision: version }, '1')
      expect(app.state.draft).toBe('Future request')
      expect(app.state.history).toHaveLength(1)
      expect(app.state.history[0]?.evaluation).toBeUndefined()
      await app.dispatch({ type: 'select', id: '1' })
      await app.lab(
        { action: 'branch', turn: 0, side: 'user', point: { offset: 3, notes: 0 }, revision: version },
        '1',
      )
      expect(app.state.draft).toBe('Check the output')
      expect(app.state.history[0]?.text).toBe('Res')
      expect(app.state.history[0]?.interventions).toHaveLength(0)
      expect(app.state.summary).not.toContain('Result')
    } finally {
      await app.close()
    }
  }))
