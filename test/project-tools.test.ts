import { expect, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import {
  emptyOptions,
  routeModel,
  projectNotes,
  expandWorkflow,
  terminalText,
  type ProjectOptions,
} from '../src/core/project-tools'
import { keyOf, type Model } from '../src/core/engine'
import type { ViewState } from '../src/core/workspace'
import { deskRequest, githubActions } from '../src/storage/github'
import { previewURL } from '../src/storage/preview'
import { ProjectStore } from '../src/storage/sqlite'
import { preferences } from '../src/storage/preferences'
import { validAction } from '../src/web/server'
import { commandWithArgs, parse } from '../src/ui/menu'

function temporary() {
  const parent = join(import.meta.dir, '../node_modules/.temp')
  mkdirSync(parent, { recursive: true })
  return mkdtempSync(join(parent, 'bncf-project-'))
}

test('routing obeys the two chosen models, context, images and published price ceilings', () => {
  const fast: Model = { provider: 'a', id: 'fast', context: 5000, icon: 'a', label: 'A', maxRate: 2 }
  const deep: Model = { ...fast, id: 'deep', vision: true, maxRate: 20, context: 50000 }
  const other: Model = { ...fast, provider: 'b', maxRate: 0 }
  const options: ProjectOptions = {
    ...emptyOptions(),
    routing: { fast: keyOf(fast), deep: keyOf(deep), priority: 'balanced' },
  }
  const choose = (text: string, images = false, tokens = 0) =>
    routeModel(options, [other, deep, fast], other, text, images, tokens)
  expect(choose('Hola')).toBe(fast)
  expect(choose('Revisa la arquitectura')).toBe(deep)
  expect(choose('Look', true)).toBe(deep)
  expect(choose('Hello', false, 4900)).toBe(deep)
  options.routing!.priority = 'speed'
  expect(choose('review')).toBe(fast)
  options.routing!.maxRate = 8
  expect(choose('Look', true)).toBeUndefined()
  fast.maxRate = undefined
  expect(choose('Hola')).toBeUndefined()
  options.routing!.priority = 'budget'
  options.routing!.maxRate = 50
  fast.maxRate = 30
  expect(choose('Hello')).toBe(deep)
  options.routing = undefined
  expect(choose('Hello')).toBe(other)
})

test('trusted options are project scoped, survive reopen and reject stale writers and invalid commands', () => {
  const home = temporary()
  const root = join(home, 'alpha')
  const open = (dir = root) => new ProjectStore(dir, 'OpenCode', home)
  let db = open()
  const next = open()
  const other = open(join(home, 'beta'))
  try {
    const initial = db.preferences()
    const data = db.configure({
      ...initial,
      memory: [{ kind: 'architecture', text: 'Separate worker per project' }],
      workflows: [{ name: 'review', prompt: 'Check $args' }],
      schedules: [{ id: crypto.randomUUID(), minutes: 60, prompt: 'Review changes' }],
    })
    db.close()
    db = open()
    expect(db.preferences()).toEqual(data)
    expect(projectNotes(data)).toContain('Separate worker per project')
    expect(projectNotes(other.preferences())).toBeUndefined()
    expect(() => next.configure(initial)).toThrow()
    expect(other.preferences()).toEqual(emptyOptions())
    const s = { options: data } as ViewState
    expect(commandWithArgs(s, 'review --flag')).toBe(true)
    expect(parse(s, '/review $& $1')).toEqual({ type: 'send', text: 'Check $& $1' })
    expect(expandWorkflow(data, '/review /schedule 10 X')).toBe('Check /schedule 10 X')
    expect(parse(s, '/memory decisions Adopt Bun')).toMatchObject({ type: 'configure' })
    for (const name of ['settings', 'models', 'agent', 'team', 'Bad Name', 'a/b', 'router']) {
      expect(preferences.safeParse({ ...initial, workflows: [{ name, prompt: 'X' }] }).success).toBe(
        false,
      )
    }
    expect(validAction({ type: 'configure', options: data })).toBe(true)
    expect(validAction({ type: 'configure', options: { ...data, trust: true } })).toBe(false)
    expect(validAction({ type: 'schedule', id: data.schedules[0]!.id, action: 'run' })).toBe(true)
    expect(
      validAction({ type: 'schedule', id: data.schedules[0]!.id, action: 'run', mode: 'bypass' }),
    ).toBe(false)
    for (const minutes of [-1, 0, 1.5, 1e7]) {
      expect(
        validAction({
          type: 'configure',
          options: { ...data, schedules: [{ id: crypto.randomUUID(), minutes, prompt: 'A' }] },
        }),
      ).toBe(false)
    }
  } finally {
    db.close()
    next.close()
    other.close()
    rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('preview accepts local HTTP dev servers and rejects the app, credentials and external hosts', () => {
  const link = (s: string) => previewURL(s, '3636')
  expect(link('http://localhost:5173/about')).toBe('http://localhost:5173/about')
  expect(link('http://127.0.0.1:3000/')).toBe('http://127.0.0.1:3000/')
  for (const url of [
    'https://example.org',
    'http://localhost:03636',
    'http://127.0.0.1:3636/',
    'http://localhost:1234@elsewhere',
    'http://localhost:80',
    'file:///abc',
    'http://localhost.evil:3000',
    'http://user@localhost:1234',
    'http://localhost:65536/',
  ])
    expect(link(url)).toBeUndefined()
})

test('console sanitizes control sequences, masks common credentials and bounds output', () => {
  const line = terminalText(
    '\x1b[31mcmd\x1b[0m Authorization: Bearer hidden TOKEN=hidden https://hidden@example.org\n{"password":"hidden"}',
  )
  expect(line).toContain('cmd')
  expect(line).not.toContain('hidden')
  expect(line).not.toContain('\x1b')
  expect(terminalText('a'.repeat(20000))).toHaveLength(8192)
})

test('conflict resolution requires a current trusted checkout, a matching file and explicit confirmation', async () => {
  const path = temporary()
  const git = (args: string[], input?: string) =>
    execFileSync('git', args, { cwd: path, encoding: 'utf8', input, windowsHide: true }).trim()
  try {
    const branch = 'review'
    git(['init', '-q', '-b', branch])
    const file = 'prices menu.txt'
    const stages = ['base', 'ours', 'theirs'].map((text, i) => {
      const blob = git(['hash-object', '-w', '--stdin'], text + '\n')
      return '100644 ' + blob + ' ' + (i + 1) + '\t' + file + '\n'
    })
    git(['update-index', '--index-info'], stages.join(''))
    git(['checkout', '--conflict=merge', '--', file])
    const active = { path, branch }
    const view = {
      active: '1',
      sessions: [],
      repositories: [{ ...active, name: 'test' }],
      canManageGit: false,
    } as unknown as ViewState
    const run = githubActions(() => view)
    const overview = () => run({ ...active, action: 'overview' })
    expect((await overview()).error).toBe('restricted')
    view.canManageGit = true
    expect((await run({ ...active, path: join(path, 'child'), action: 'overview' })).error).toBe(
      'restricted',
    )
    const contents = (await overview()).conflicts?.[0]
    expect(contents?.content).toContain('<<<<<<<')
    const request = {
      ...active,
      action: 'resolve' as const,
      file,
      version: contents!.version!,
      content: 'combined\n',
      confirmed: true as const,
    }
    expect(deskRequest.safeParse({ ...request, confirmed: false }).success).toBe(false)
    expect((await run({ ...request, content: contents!.content! })).error).toBe('changed')
    writeFileSync(join(path, file), 'manual resolution\n')
    expect((await run(request)).error).toBe('changed')
    expect(readFileSync(join(path, file), 'utf8')).toBe('manual resolution\n')
    request.version = (await overview()).conflicts![0]!.version!
    expect(await run(request)).toEqual({})
    expect(git(['ls-files', '-u'])).toBe('')
    expect(git(['show', ':' + file])).toBe('combined')
    expect((await run(request)).error).toBe('changed')
  } finally {
    rmSync(path, { recursive: true, force: true, maxRetries: 3 })
  }
})
