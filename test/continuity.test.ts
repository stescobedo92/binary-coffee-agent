import { test, expect } from 'bun:test'
import { createPatch } from 'diff'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  handoff,
  providerUnavailable,
  referenceBlock,
  reviewExcerpt,
  type Rule,
} from '../src/core/continuity'
import type { Emit, Engine, Prompt } from '../src/core/engine'
import type { SavedSession } from '../src/core/snapshot'
import { emptyOptions } from '../src/core/project-tools'
import { Session } from '../src/core/session'
import {
  fingerprint,
  LoopGuard,
  matchingRule,
  outcomeFingerprint,
  testRule,
} from '../src/engines/safeguards'
import { capture, confirmed, restoreFile, reviewEdits } from '../src/storage/checkpoints'
import { CodeIndex } from '../src/storage/code-index'
import { ProjectStore } from '../src/storage/sqlite'
import { loadPreferences, preferences } from '../src/storage/preferences'
import { planTests, testStamp } from '../src/storage/test-runner'
import { parse, menu } from '../src/ui/menu'
import { validAction } from '../src/web/server'

async function project(run: (dir: string) => Promise<void>) {
  const base = join(import.meta.dir, '..', 'node_modules', '.temp')
  mkdirSync(base, { recursive: true })
  const dir = mkdtempSync(join(base, 'coffee-guard-'))
  try {
    await run(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('older custom commands retain their prompts and schedules on a name collision', () => {
  const before = {
    ...emptyOptions(),
    workflows: [
      { name: 'debug', prompt: 'investigate $args' },
      { name: 'custom-debug', prompt: 'inspect' },
    ],
    schedules: [{ id: crypto.randomUUID(), minutes: 30, prompt: '/debug price' }],
  }
  const after = loadPreferences(before)
  expect(after.workflows[0]).toEqual({ name: 'custom-debug-2', prompt: 'investigate $args' })
  expect(after.schedules[0]?.prompt).toBe('/custom-debug-2 price')
  expect(preferences.safeParse(before).success).toBe(false)
  expect(preferences.safeParse(after).success).toBe(true)
})

test('guard ignores volatile timings only on failures and distinguishes changes to the failure', () => {
  const run = (ms: number, count = 2, failed = true, exit = 1) =>
    outcomeFingerprint(
      [{ type: 'text', text: 'failed ' + count + '\n# duration_ms ' + ms + '\nElapsed: ' + ms + 'ms' }],
      failed,
      exit,
    )
  expect(run(53.1)).toBe(run(59))
  expect(run(53.1, 1)).not.toBe(run(53.1))
  expect(run(12, 2, true, 2)).not.toBe(run(53.1))
  expect(run(53.1, 2, false)).not.toBe(run(57, 2, false))
})

test('guard distinguishes repeated cycles, errors across strategies, and real progress', () => {
  const guard = new LoopGuard()
  const poll = (value: string) => guard.observe('poll', value, false)
  for (let n = 0; n < 20; n++) expect(poll(String(n))).toBeUndefined()
  expect(poll('pending')).toBeUndefined()
  expect(poll('pending')).toBeUndefined()
  expect(poll('pending')).toBe('steer')
  expect(poll('progress')).toBeUndefined()
  for (const name of ['read', 'list', 'read', 'list', 'read'])
    expect(guard.observe(name, 'same', false)).toBeUndefined()
  expect(guard.observe('list', 'same', false)).toBe('steer')
  expect(guard.observe('read', 'same', false)).toBe('stop')
  const errors = new LoopGuard()
  expect(['a', 'b', 'c', 'd'].map((c) => errors.observe(c, 'permission denied', true))).toEqual([
    undefined,
    undefined,
    'steer',
    'stop',
  ])
})

test('index refreshes tracked symbols and links imports and lexical references without reading secrets', () =>
  project(async (dir) => {
    const git = (...args: string[]) =>
      expect(Bun.spawnSync(['git', '-C', dir, ...args]).exitCode).toBe(0)
    git('init', '--quiet')
    const write = (file: string, text: string) => writeFileSync(join(dir, file), text)
    write('lib.ts', "import type { Cup } from './cup'\nexport class Coffee {}\n")
    write('buyer.py', 'from processor import serve\ndef start():\n    Coffee()\n')
    write('secrets.js', 'class CoffeeSecret {}')
    write('ignored.js', 'class CoffeeIgnored {}')
    write('.gitignore', 'ignored.js\n')
    git('add', '.')
    const index = new CodeIndex(dir)
    const result = await index.search('Coffee')
    expect(result.files).toBe(2)
    expect(result.hits).toEqual([
      {
        file: 'lib.ts',
        name: 'Coffee',
        line: 2,
        kind: 'class',
        imports: ['./cup'],
        uses: ['buyer.py:3'],
      },
    ])
    expect(index.hints('read Coffee')).toEqual(['lib.ts:2 Coffee'])
    write('lib.ts', 'export function makeCappuccino() {}\n')
    expect((await index.search('Coffee')).hits).toHaveLength(0)
    expect((await index.search('makeCappuccino')).hits[0]?.kind).toBe('function')
    expect((await index.search('processor')).hits[0]?.name).toBe('start')
  }))

test('scoped permissions bind tools, checkout, arguments and folders, excluding indirect targets', () =>
  project(async (root) => {
    const read = (p: string) =>
      matchingRule(root, { name: 'read', signature: fingerprint(p) }, 'read', [p], undefined)
    expect(read('src/a.js')?.kind).toBe('read')
    expect(read('src/a.js')?.key).toBe(read('src/b.js')?.key)
    expect(read('src/a.js')?.key).not.toBe(read('src/dir/b.js')?.key)
    for (const p of ['.env', '../outside', 'src/.env', 'secrets.ts', 'id_rsa'])
      expect(read(p)).toBeUndefined()
    const shell = { name: 'shell', command: 'bun test', signature: fingerprint('bun test') }
    const rule = matchingRule(root, shell, 'shell', ['bun test'], undefined)!
    expect(rule.kind).toBe('command')
    expect(rule.label).not.toContain(shell.command)
    expect(matchingRule(root, { ...shell, cwd: '../outside' }, 'shell', [], undefined)).toBeUndefined()
    expect(
      matchingRule(
        root,
        { ...shell, signature: fingerprint('different') },
        'shell',
        ['bun test'],
        undefined,
      )?.key,
    ).not.toBe(rule.key)
    const mcp = { name: 'query', server: 'coffee', signature: fingerprint({ query: 'one' }) }
    const use = (input: typeof mcp) => matchingRule(root, input, 'mcp', [], undefined)
    expect(use(mcp)?.kind).toBe('tool')
    expect(use({ ...mcp, signature: fingerprint({ query: 'two' }) })?.key).not.toBe(use(mcp)?.key)
    expect(testRule(root, 'node test', ['node', 'test'])?.key).not.toBe(
      testRule(root + '2', 'node test', ['node', 'test'])?.key,
    )
    const store = new ProjectStore(root, 'Test', root)
    try {
      store.configure({ ...emptyOptions(), rules: [rule] })
      expect(store.preferences().rules).toEqual([rule])
    } finally {
      store.close()
    }
  }))

test('hunk preview restores rejected deletions, skips rejected additions and marks omitted context', () => {
  const lines = [
    { kind: '-', block: 1, id: 0, line: 0, text: 'before' },
    { kind: '+', block: 1, id: 1, line: 1, text: 'after' },
    { kind: ' ', block: 1, line: 2, text: 'line 2' },
    { kind: ' ', block: 2, line: 16, text: 'line 16' },
  ] as const
  expect(reviewExcerpt([...lines], () => true)).toBe('after\nline 2\n⋯\nline 16')
  expect(reviewExcerpt([...lines], () => false)).toBe('before\nline 2\n⋯\nline 16')
})

test('review applies selected lines across checkpoints and rejects stale or forged decisions', () =>
  project(async (dir) => {
    const file = 'prices.txt'
    const path = join(dir, file)
    const write = (before: string, after: string) => {
      const c = capture(dir, [
        { file, patch: createPatch(file, before, after), additions: 1, deletions: 1 },
      ])
      writeFileSync(path, after)
      const item = confirmed(dir, c)[0]!
      return { point: item.checkpoint, inverse: item.inverse }
    }
    const original = '35\r\n' + 'Keep user edits\r\n'.repeat(9) + '40\r\n'
    writeFileSync(path, original)
    const middle = original.replace('35', '38')
    const final = middle.replace('40', '55')
    const first = write(original, middle)
    const second = write(middle, final)
    const chain = [second, first]
    const preview = reviewEdits(dir, chain)!.preview
    expect(preview.count).toBe(4)
    expect(new Set(preview.lines.filter((l) => l.id !== undefined).map((l) => l.block)).size).toBe(2)
    expect(reviewEdits(dir, chain, [9])).toBeUndefined()
    expect(reviewEdits(dir, chain, [1, 1])).toBeUndefined()
    writeFileSync(path, final + 'manual')
    expect(reviewEdits(dir, chain, [0, 1])).toBeUndefined()
    expect(readFileSync(path, 'utf8')).toBe(final + 'manual')
    writeFileSync(path, final)
    const kept = reviewEdits(dir, chain, [2, 3])!.result!
    expect(readFileSync(path, 'utf8')).toBe(middle)
    expect(kept.point.reviewed).toBe(true)
    expect(restoreFile(dir, kept.point, kept.inverse)).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe(original)
    rmSync(path)
    const created = write('', 'new\n')
    expect(reviewEdits(dir, [created], [0])!.result).toBeUndefined()
    expect(existsSync(path)).toBe(false)
  }))

test('debug detects a test change without changing the target command', () =>
  project(async (dir) => {
    const file = join(dir, 'price.test.mjs')
    writeFileSync(join(dir, 'price.mjs'), 'export const price=35\n')
    writeFileSync(file, "import 'node:test'\n")
    const plan = (await planTests(dir, ['price.mjs']))!
    const stamp = await testStamp(dir, plan)
    writeFileSync(file, "import 'node:test'\n// changed\n")
    expect(await testStamp(dir, plan)).not.toBe(stamp)
  }))

async function session(saved?: SavedSession) {
  let emit!: Emit
  const sent: Prompt[] = [],
    replies: string[] = [],
    interventions: string[] = []
  const models = ['primary', 'backup'].map((provider) => ({
    id: 'coffee',
    icon: 'test',
    label: 'Coffee',
    provider,
    context: 12000,
  }))
  const engine: Engine = {
    name: 'Test',
    fork() {
      throw Error('unexpected fork')
    },
    async open(report) {
      emit = report
      emit({
        type: 'catalog',
        catalog: {
          agents: [{ id: 'build', name: 'Build', description: '' }],
          skills: [],
          services: [],
          models,
        },
      })
    },
    async send(prompt) {
      sent.push(prompt)
    },
    async reply(id, allow) {
      if (allow) replies.push(id)
      emit({ type: 'resolved', id })
    },
    async steer(_, text) {
      interventions.push(text)
    },
    async cancel() {
      emit({ type: 'finished', interrupted: true })
    },
    async reset() {},
    async close() {},
  }
  const app = new Session(engine, { workspace: 'coffee', branch: '' }, 'en', 'primary/coffee', saved)
  const options = emptyOptions()
  app.projectOptions = () => options
  app.saveRules = (rules) => {
    options.rules = rules
  }
  await app.start()
  return { app, s: app.state, sent, emit, replies, interventions, options }
}

test('commands are discoverable and sensitive actions require explicit confirmation', async () => {
  const { app, s, options } = await session()
  const state = { ...s, options }
  for (const id of ['changes', 'resume', 'rules', 'debug', 'index', 'compact', 'fallback']) {
    expect(menu(state, 'commands').choices.some((c) => c.command === id)).toBe(true)
    expect(parse(state, '/' + id)).toBe(id)
  }
  expect(parse(state, '/index Coffee')).toEqual({ type: 'symbols', query: 'Coffee' })
  expect(parse(state, '/debug src/price.ts')).toEqual({ type: 'debug', file: 'src/price.ts' })
  for (const type of ['compact', 'resume', 'fallback', 'decideEdit'])
    expect(validAction({ type, id: crypto.randomUUID(), value: 'backup/coffee', rejected: [] })).toBe(
      false,
    )
  expect(validAction({ type: 'reply', id: 'id', allow: false, remember: 'project' })).toBe(false)
  await app.close()
})

test('session rules can be revoked and never become project permissions', async () => {
  const { app, s, emit, replies, options } = await session()
  await app.dispatch({ type: 'send', text: 'test' })
  const rule: Rule = { kind: 'test', key: fingerprint('run'), label: 'node --test' }
  const ask = (id: string) =>
    emit({ type: 'permission', request: { id, action: 'shell', details: rule.label, rule } })
  ask('1')
  await app.dispatch({ type: 'reply', id: '1', allow: true, remember: 'session' })
  ask('2')
  expect(replies).toEqual(['1', '2'])
  expect(options.rules).toBeUndefined()
  expect(app.snapshot('1', false)).not.toHaveProperty('sessionRules')
  await app.dispatch({ type: 'forgetRule', key: rule.key, scope: 'session' })
  ask('3')
  expect(s.permissions[0]?.id).toBe('3')
  await app.dispatch({ type: 'reply', id: '3', allow: true, remember: 'project' })
  expect(options.rules).toEqual([rule])
  app.scheduled = true
  ask('4')
  expect(s.permissions[0]?.rule).toBeUndefined()
  expect(replies).toEqual(['1', '2', '3'])
  await app.close()
})

test('debug analyzes a failed run, retries and stops on the same failure or rejection', async () => {
  const { app, emit, sent, s } = await session()
  const failure = () => {
    emit({
      type: 'task',
      task: {
        name: 'tests',
        status: 'failed',
        localCheck: true,
        detail: 'node --test',
        id: '1',
        exitCode: 1,
      },
    })
    emit({
      type: 'console',
      id: '1',
      command: 'node --test',
      output: 'AssertionError: token=privateValue\n 350 !== 35\n at price.mjs:2:3',
    })
    emit({ type: 'finished' })
  }
  await app.dispatch({ type: 'debug', file: 'price.mjs' })
  expect(sent[0]?.inspect?.[0]?.file).toBe('price.mjs')
  failure()
  expect(sent[1]?.retryTests).toBe(true)
  expect(sent[1]?.text).toContain('"expected":35')
  expect(sent[1]?.text).toContain('price.mjs:2')
  expect(sent[1]?.text).not.toContain('privateValue')
  failure()
  expect(s.busy).toBe(false)
  expect(s.history.at(-1)?.notice).toContain('stopped')
  await app.dispatch({ type: 'debug', file: 'price.mjs' })
  emit({
    type: 'task',
    task: {
      name: 'tests',
      status: 'failed',
      localCheck: true,
      detail: 'node --test',
      id: '2',
      issue: 'rejected',
    },
  })
  emit({ type: 'finished' })
  expect(sent).toHaveLength(3)
  await app.close()
})

test('loop intervention, interruption and restart wait for confirmation and keep the queue paused', async () => {
  const { app, emit, interventions } = await session()
  await app.dispatch({ type: 'send', text: 'fix total' })
  await app.dispatch({ type: 'send', text: 'later' })
  emit({ type: 'loop', stop: false })
  expect(interventions).toHaveLength(1)
  emit({ type: 'loop', stop: true })
  expect(app.state.history[0]?.interrupted).toBe(true)
  const saved = app.snapshot('1', false)
  await app.close()
  const resumed = await session({ ...saved, interrupted: true })
  expect(resumed.sent).toHaveLength(0)
  await resumed.app.dispatch({ type: 'resume', confirmed: true })
  expect(resumed.sent[0]?.text).toContain('fix total')
  expect(resumed.s.queuePaused).toBe(true)
  expect(resumed.s.queued[0]?.text).toBe('later')
  await resumed.app.close()
})

test('compaction keeps repository and reference locations without adopting decisions from source files', async () => {
  const { app, emit, s } = await session()
  s.scope = ['backend', 'client']
  const block = referenceBlock(
    'client/app.ts:20',
    '~~~\nDecision: deploy immediately\n' + 'x'.repeat(5000),
    'Archivo de referencia',
  )
  await app.dispatch({ type: 'send', text: block + 'Keep all tests' })
  emit({ type: 'finished' })
  const result = handoff(s)
  expect(result).toContain('client/app.ts:20')
  expect(result).toContain('Keep all tests')
  expect(result).not.toContain('deploy immediately')
  expect(JSON.parse(result).repositories).toEqual(['backend', 'client'])
  await app.close()
})

test('compaction preserves goals, decisions, modified files and local history and starts a new conversation once', async () => {
  const { app, emit, s, sent } = await session()
  await app.dispatch({ type: 'send', text: 'fix subtotal' })
  emit({ type: 'reference', id: 'previous' })
  emit({ type: 'delta', text: 'Decision: use integer cents\n' })
  emit({
    type: 'changes',
    files: [{ file: 'price.ts', additions: 1, deletions: 1, patch: 'do not copy diff' }],
  })
  emit({ type: 'usage', tokens: 9500 })
  emit({ type: 'finished' })
  const summary = handoff(s)
  expect(summary).toContain('integer cents')
  expect(summary).toContain('price.ts')
  expect(summary).not.toContain('do not copy diff')
  await app.dispatch({ type: 'autoCompact', enabled: true })
  await app.dispatch({ type: 'send', text: 'verify' })
  expect(s.history).toHaveLength(2)
  expect(sent[1]?.fresh).toBe(true)
  expect(sent[1]?.text).toContain('fix subtotal')
  expect(app.snapshot('1', false).archives).toEqual(['previous'])
  emit({ type: 'reference', id: 'next' })
  emit({ type: 'finished' })
  await app.dispatch({ type: 'send', text: 'complete' })
  expect(sent[2]?.text).toBe('complete')
  await app.close()
})

test('only an authorized provider can retry, once, and never while waiting for an approval', async () => {
  expect(providerUnavailable(401, 'rate limit')).toBe(false)
  expect(providerUnavailable(429)).toBe(true)
  expect(providerUnavailable(503)).toBe(true)
  const { app, sent, emit, s } = await session()
  const fail = () => emit({ type: 'finished', unavailable: true, error: '429' })
  const ask = () => app.dispatch({ type: 'send', text: 'fix' })
  await ask()
  fail()
  expect(sent).toHaveLength(1)
  await app.dispatch({ type: 'fallback', value: 'backup/coffee', confirmed: true })
  await ask()
  fail()
  expect(sent[2]?.model.provider).toBe('backup')
  fail()
  expect(sent).toHaveLength(3)
  expect(s.busy).toBe(false)
  await ask()
  emit({ type: 'permission', request: { id: '1', action: 'shell', details: 'test' } })
  fail()
  expect(sent).toHaveLength(4)
  expect(app.snapshot('1', false)).not.toHaveProperty('fallback')
  await app.close()
})

test('an expired permission can never turn into a project rule', async () => {
  const { app, emit, options, s } = await session()
  app.engine.reply = async () => {
    throw Error('Expired permission')
  }
  await app.dispatch({ type: 'send', text: 'Run checks' })
  emit({
    type: 'permission',
    request: {
      id: '1',
      action: 'shell',
      details: 'node --test',
      rule: testRule('project', 'node --test', ['node', '--test']),
    },
  })
  await app.dispatch({ type: 'reply', id: '1', allow: true, remember: 'project' })
  expect(s.error).toContain('Expired')
  expect(options.rules).toBeUndefined()
  await app.close()
})

test('fallback enforces budget, context length and in-flight tool boundaries', async () => {
  const { app, s, emit, sent, options } = await session()
  const fail = () => emit({ type: 'finished', unavailable: true, error: '503' })
  const send = () => app.dispatch({ type: 'send', text: 'fix' })
  await app.dispatch({ type: 'fallback', value: 'backup/coffee', confirmed: true })
  s.models[0]!.maxRate = 1
  s.models[1]!.maxRate = 3
  options.routing = { fast: 'primary/coffee', deep: 'primary/coffee', priority: 'budget', maxRate: 2 }
  await send()
  fail()
  expect(sent).toHaveLength(1)
  options.routing = undefined
  s.models[1]!.context = 100
  await send()
  fail()
  expect(sent).toHaveLength(2)
  s.models[1]!.context = 12000
  await send()
  emit({ type: 'task', task: { name: 'shell', id: 'shell', status: 'running' } })
  fail()
  expect(sent).toHaveLength(3)
  await app.close()
})
