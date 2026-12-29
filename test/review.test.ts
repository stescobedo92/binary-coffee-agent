import { expect, test } from 'bun:test'
import type { Emit } from '../src/core/engine'
import { Workspace } from '../src/core/workspace'
import { ago, grouped, preview, referencedPulls } from '../src/core/review'
import { githubRepo, checkState } from '../src/engines/github'
import { DemoEngine, demoModel } from '../src/engines/demo'
import { mcpServers } from '../src/engines/mcp'
import { lines, splitRows } from '../src/ui/diff'

test('session groups, timestamps and PR details survive selecting an existing tab', async () => {
  let finish!: () => void
  class Paused extends DemoEngine {
    override async send(p: Parameters<DemoEngine['send']>[0]) {
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      await super.send(p)
    }
  }
  const requests: number[] = []
  const app = new Workspace(
    new Paused(),
    { workspace: 'local', branch: '' },
    undefined,
    demoModel,
    undefined,
    {
      repository: 'beans/app',
      async read(number) {
        requests.push(number)
        return number === 81 ? 'running' : undefined
      },
    },
  )
  try {
    await app.start()
    expect(app.state.lang).toBe('en')
    const sending = app.dispatch({ type: 'send', text: 'Review PR #81 and PR #82' })
    await app.dispatch({ type: 'new' })
    expect(grouped(app.state.sessions).map((g) => g.group)).toEqual(['working', 'drafts'])
    finish()
    await sending
    expect(grouped(app.state.sessions)[0]?.group).toBe('attention')
    expect(app.state.sessions[0]?.pulls).toEqual([
      { number: 81, checks: 'running' },
      { number: 82, checks: undefined },
    ])
    await app.dispatch({ type: 'select', id: '1' })
    await app.dispatch({ type: 'reply', id: app.state.permissions[0]!.id, allow: true })
    expect(grouped(app.state.sessions)[0]?.group).toBe('review')
    expect(ago(app.state.sessions[0]?.updatedAt)).toBe('<1m')
    expect(ago(1, 10800001)).toBe('3h')
    expect(app.state.open).toEqual(['1', '2'])
    await app.dispatch({ type: 'select', id: '1' })
    expect(app.state.open).toEqual(['1', '2'])
    // Reopening a tab must not trigger a second request for inaccessible PRs.
    expect(requests).toEqual([81, 82])
  } finally {
    await app.close()
  }
})

test('a reply finished in the background stays unread until its session is focused', async () => {
  let reply!: Emit
  class Background extends DemoEngine {
    override async open(emit: Emit) {
      reply = emit
      await super.open(emit)
    }
    override async send() {}
  }
  const app = new Workspace(new Background(), { workspace: 'project', branch: '' }, undefined, demoModel)
  try {
    await app.start()
    await app.dispatch({ type: 'send', text: 'hello' })
    await app.dispatch({ type: 'new' })
    await app.dispatch({ type: 'close', id: '1' })
    reply({ type: 'delta', text: '**Hello**!' })
    reply({ type: 'finished' })
    expect(app.state.sessions[0]).toMatchObject({ status: 'unread', unread: true, summary: 'Hello!' })
    expect(app.state.active).toBe('2')
    await app.dispatch({ type: 'select', id: '1' })
    expect(app.state.sessions[0]?.unread).toBe(false)
    expect(app.state.open).toEqual(['2', '1'])
  } finally {
    await app.close()
  }
})

test('GitHub references only use the project remote and check data can be unknown', () => {
  const turn = {
    prompt: 'PR #77 and pull request 82',
    text: '**Read** https://github.com/org/repo/pull/76 and https://github.com/stranger/repo/pull/7.\n```\nPR #1\n```',
    tasks: [],
  }
  expect(referencedPulls([turn], 'org/repo')).toEqual([76, 77, 82])
  expect(
    referencedPulls([{ prompt: 'PR#7, `PR #8`, pr900', text: '    PR #9\n  ~~~js\nPR #10' }]),
  ).toEqual([7])
  expect(preview(turn)).toStartWith('Read https://')
  expect(githubRepo('git@github.com:org/repo.git')).toBe('org/repo')
  expect(githubRepo('https://github.com/org/repo')).toBe('org/repo')
  expect(githubRepo('https://github.com.evil.invalid/org/repo')).toBeUndefined()
  expect(githubRepo('https://github.com/owner/repo?redirect=evil')).toBeUndefined()
  expect(checkState('OPEN', [{ status: 'IN_PROGRESS' }])).toBe('running')
  expect(checkState('OPEN', [{ state: 'PENDING' }, { conclusion: 'FAILURE' }])).toBe('failed')
  expect(checkState('OPEN', [{ state: 'SUCCESS' }, { conclusion: 'NEUTRAL' }])).toBe('passed')
  expect(checkState('OPEN', [{}])).toBe('none')
  expect(checkState('MERGED', [])).toBe('merged')
})

test('legacy OpenCode, current OpenCode and stdio MCP options, with no unrelated fields', () => {
  const mapped = mcpServers({
    plugins: ['untrusted'],
    mcp: {
      coffee: {
        type: 'local',
        command: ['demo', 'serve'],
        environment: { NAME: 'beans' },
        enabled: false,
      },
      remote: { type: 'remote', url: 'https://example.test/mcp', headers: { example: 'x' } },
      blocked: { type: 'remote', url: 'https://api.x.ai/mcp' },
      bad: { command: [] },
    },
  })
  expect(Object.keys(mapped)).toEqual(['coffee', 'remote'])
  expect(mapped.coffee).toMatchObject({ type: 'local', disabled: true, environment: { NAME: 'beans' } })
  expect(mapped.remote).toMatchObject({ disabled: false, headers: { example: 'x' } })
  expect(
    mcpServers({ mcp: { servers: { test: { type: 'local', command: ['test'], disabled: true } } } }).test
      ?.disabled,
  ).toBe(true)
  expect(
    mcpServers({
      mcpServers: { tool: { command: 'server', args: ['--stdio'], env: { NAME: 'beans' } } },
    }).tool,
  ).toMatchObject({ type: 'local', command: ['server', '--stdio'], environment: { NAME: 'beans' } })
})

test('split diff bridges unchanged ranges and aligns a replacement with its closest new line', () => {
  const rows = lines(
    [
      '@@ -394,3 +394,4 @@',
      ' const x=1',
      '-return api.find(query, filters)',
      '+const term = query.trim()',
      '+return api.find(term, filters)',
      ' }',
      '@@ -412 +413 @@',
      '-.line span',
      '+.line > span',
    ].join('\n'),
  )
  const pairs = splitRows(rows)
  expect(pairs.map((p) => p.gap).filter(Boolean)).toEqual([393, 15])
  expect(pairs[2]?.before).toBeUndefined()
  expect(pairs[3]?.before?.number).toBe('395')
  expect(pairs[3]?.after?.number).toBe('396')
  expect(pairs[3]?.after?.parts?.filter((p) => p.changed).map((p) => p.text)).toEqual(['term'])
  expect(
    pairs
      .at(-1)
      ?.after?.parts?.map((p) => p.text)
      .join(''),
  ).toBe('.line > span')
})
