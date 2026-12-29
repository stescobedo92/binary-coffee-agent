import { describe, expect, test } from 'bun:test'
import { validID, message, safeText, type Emit } from '../src/core/engine'
import { identity } from '../src/core/identity'
import { Session } from '../src/core/session'
import { Workspace } from '../src/core/workspace'
import { DemoEngine, demoModel } from '../src/engines/demo'
import { serve } from '../src/web/server'
import { filter, initialChoice, menu, parse } from '../src/ui/menu'

const init = async (preferred?: string) => {
  const app = new Session(new DemoEngine(), { workspace: 'test', branch: '' }, 'es', preferred)
  await app.start()
  return app
}

test('follow-ups are isolated, ordered and do not erase the next draft', async () => {
  const app = new Workspace(new DemoEngine(), { workspace: '.', branch: '' }, 'en', demoModel)
  await app.start()
  try {
    for (const text of ['first', 'remove', 'second', 'third']) await app.dispatch({ type: 'send', text })
    const request = app.state.permissions[0]!
    expect(app.state.history).toHaveLength(1)
    expect(app.state.queued.map((q) => q.text)).toEqual(['remove', 'second', 'third'])
    await app.dispatch({ type: 'unqueue', id: app.state.queued[0]!.id })
    app.setDraft('not submitted')
    await app.dispatch({ type: 'new' })
    expect(app.state.queued).toHaveLength(0)
    await app.dispatch({ type: 'select', id: '1' })
    await app.dispatch({ type: 'reply', id: request.id, allow: true })
    expect(app.state.permissions[0]?.id).not.toBe(request.id)
    expect(app.state.history.map((t) => t.prompt)).toEqual(['first', 'second'])
    expect(app.state.draft).toBe('not submitted')
    await app.dispatch({ type: 'cancel' })
    expect(app.state.queuePaused).toBe(true)
    expect(app.state.busy).toBe(false)
    await app.dispatch({ type: 'resumeQueue' })
    expect(app.state.history.map((t) => t.prompt)).toEqual(['first', 'second', 'third'])
    expect(app.state.draft).toBe('not submitted')
    expect(app.state.queued).toHaveLength(0)
    expect(app.state.busy).toBe(true)
  } finally {
    await app.close()
  }
})

describe('selection and authorization', () => {
  test('sign-in is reachable before selection and focuses the connected provider without sending', async () => {
    const app = await init()
    const state = { ...app.state, engine: 'OpenCode', lang: 'en' as const }
    expect(filter(menu(state, 'commands').choices, 'connect')[0]?.command).toBe('connect')
    const before = menu(state, 'models')
    expect(before.choices[initialChoice(state, 'models', before.choices)]?.command).toBe('connect')
    state.connected = 'OpenAI'
    const after = menu(state, 'models')
    expect(after.hint).toContain('OpenAI')
    expect(after.choices[initialChoice(state, 'models', after.choices)]?.name).toBe('gpt-5.4')
    expect(state.model).toBeUndefined()
    expect(state.history).toHaveLength(0)
    await app.close()
  })
  test('no automatic provider or plan changes', async () => {
    const app = await init()
    await app.dispatch({ type: 'send', text: 'free?' })
    expect(app.state.history).toHaveLength(0)
    await app.dispatch({ type: 'model', value: demoModel })
    await app.dispatch({ type: 'send', text: 'Hola' })
    const request = app.state.permissions[0]!
    await app.dispatch({ type: 'reply', id: 'stale', allow: true })
    await app.dispatch({ type: 'model', value: 'openai/gpt-5.4' })
    expect(app.state.permissions).toEqual([request])
    expect(app.state.model?.provider).toBe('anthropic')
    await app.dispatch({ type: 'reply', id: request.id, allow: false })
    expect(app.state.busy).toBe(false)
    await app.dispatch({ type: 'model', value: 'openai/gpt-5.4' })
    expect(app.state.history[0]?.model.id).toBe('claude-sonnet-5')
    expect(app.state.model?.id).toBe('gpt-5.4')
    await app.close()
  })
  test('Grok is optional and control characters stay outside the model selector', async () => {
    for (const id of [' ', 'provider\nname', 'bad\x1b[2J', 'x\tai']) expect(validID(id)).toBe(false)
    class Fake extends DemoEngine {
      override async open(emit: Emit) {
        await super.open((event) => {
          if (event.type === 'catalog')
            event.catalog.models.push({
              ...event.catalog.models[0]!,
              provider: 'openrouter',
              id: 'x-ai/grok-test',
            })
          emit(event)
        })
      }
    }
    const app = new Session(new Fake(), { workspace: '.', branch: '' })
    await app.start()
    expect(menu(app.state, 'models').choices.some((c) => c.name.includes('grok'))).toBe(true)
    expect(app.state.model).toBeUndefined()
    await app.close()
  })
  test('use model identity even on a gateway', () => {
    for (const [model, icon] of Object.entries({
      'anthropic/claude-opus-5-6': 'claude',
      'gpt-5.4': 'openai',
      'gemini-2.5-pro': 'gemini',
      'qwen3-coder:30b': 'qwen',
      'mistral-large': 'mistral',
      'deepseek-v3': 'deepseek',
      'x-ai/grok-test': 'grok',
    }))
      expect(identity(model, 'openrouter')).toBe(icon)
  })
  test('terminal control sequences and error secrets are not displayed', () => {
    expect(safeText('\x1b[2J\x1b]0;TITLE\x07café\r\n')).toBe('café\n')
    expect(message(new Error('Authorization: Bearer private'))).not.toContain('private')
  })
  test('slash commands and skill calls use structured actions', async () => {
    const app = await init(demoModel)
    expect(parse(app.state, '/models')).toBe('models')
    expect(parse(app.state, '/tests settings')).toEqual({
      type: 'send',
      text: '/tests settings',
      skill: 'tests',
    })
    await app.close()
  })
})

test('legacy changes stay with the successful edit after a failed attempt and a restart', async () => {
  const app = await init(demoModel)
  await app.dispatch({ type: 'send', text: 'edit file' })
  await app.dispatch({ type: 'reply', id: app.state.permissions[0]!.id, allow: true })
  const saved = app.snapshot('1', false)
  const edit = saved.history[0]!
  saved.changes = edit.changes
  delete edit.changes
  edit.tasks = [{ id: '1', name: 'patch', status: 'done' }]
  saved.history.push({
    ...edit,
    prompt: 'other file',
    tasks: [{ id: '2', name: 'patch', status: 'failed' }],
  })
  await app.close()
  const restored = new Session(
    new DemoEngine(),
    { workspace: 'test', branch: '' },
    'en',
    demoModel,
    saved,
  )
  expect(restored.state.history[0]?.changes?.[0]?.file).toBe('src/search.ts')
  expect(restored.state.history[1]?.changes).toBeUndefined()
  expect(restored.snapshot('1', false).changes).toBeUndefined()
  expect(restored.state.changes).toEqual(saved.changes ?? [])
  await restored.close()
})

test('closing tabs never removes sessions, steals a permission, or creates duplicates', async () => {
  const app = new Workspace(new DemoEngine(), { workspace: 'test', branch: '' }, 'es', demoModel)
  await app.start()
  await app.dispatch({ type: 'send', text: 'Uno' })
  const id = app.state.permissions[0]!.id
  await app.dispatch({ type: 'new' })
  expect(app.state.active).toBe('2')
  expect(app.state.permissions).toHaveLength(0)
  expect(app.state.sessions[0]?.status).toBe('permission')
  await app.dispatch({ type: 'model', value: 'openai/gpt-5.4' })
  await app.dispatch({ type: 'send', text: 'Dos' })
  const other = app.state.permissions[0]!.id
  await app.dispatch({ type: 'reply', id, allow: true })
  expect(app.state.permissions[0]?.id).toBe(other)
  await app.dispatch({ type: 'close', id: '1' })
  expect(app.state.open).toEqual(['2'])
  for (let i = 0; i < 3; i++) await app.dispatch({ type: 'select', id: '1' })
  expect(app.state.open).toEqual(['2', '1'])
  expect(app.state.sessions.length).toBe(2)
  expect(app.state.history[0]?.prompt).toBe('Uno')
  expect(app.state.model?.provider).toBe('anthropic')
  await app.dispatch({ type: 'reply', id, allow: true }, '2')
  expect(app.state.permissions[0]?.id).toBe(id)
  await app.dispatch({ type: 'reply', id, allow: false })
  await app.dispatch({ type: 'close', id: '1' })
  expect(app.state.permissions[0]?.id).toBe(other)
  expect(app.state.model?.provider).toBe('openai')
  await app.close()
})

test('streaming reuses the known history and sends a full snapshot for a stale base', async () => {
  const app = new Workspace(new DemoEngine(), { workspace: '.', branch: '' }, 'en', demoModel)
  await app.start()
  const server = await serve(app, ['README.md'], true)
  const url = new URL(server.url)
  const headers = { authorization: 'Bearer ' + url.hash.slice(1), 'x-bncf-session': '1' }
  try {
    await app.dispatch({ type: 'send', text: 'first' })
    await app.dispatch({ type: 'reply', id: app.state.permissions[0]!.id, allow: true })
    app.state.history[0]!.text = 'x'.repeat(150000)
    await app.dispatch({ type: 'send', text: 'second' })
    const full = await (await fetch(url.origin + '/state', { headers })).text()
    const first = JSON.parse(full)
    expect(first.state.history).toHaveLength(2)
    await app.dispatch({ type: 'lang', value: 'es' })
    const request = () =>
      fetch(url.origin + '/state?v=' + first.revision, {
        headers: { ...headers, 'x-bncf-base': String(first.revision) },
      })
    const next = await (await request()).text()
    const update = JSON.parse(next)
    expect(update.partial).toBe(true)
    expect(update.state.history).toHaveLength(1)
    expect(update.state.history[0].prompt).toBe('second')
    expect(update.state.lang).toBe('es')
    expect(next.length).toBeLessThan(full.length / 20)
    const stale = await (await request()).json()
    expect(stale.state.history).toHaveLength(2)
    expect(stale.partial).toBeUndefined()
  } finally {
    server.stop()
    await app.close()
  }
})

test('local UI rejects missing authorization, foreign origins and malformed approval', async () => {
  const app = new Workspace(new DemoEngine(), { workspace: 'test', branch: '' }, 'es', demoModel)
  await app.start()
  const server = await serve(app, ['README.md'], true)
  const url = new URL(server.url)
  const base = url.origin
  const headers = {
    authorization: 'Bearer ' + url.hash.slice(1),
    'content-type': 'application/json',
    origin: base,
    'x-bncf-session': '1',
  }
  try {
    expect((await fetch(base + '/state')).status).toBe(403)
    expect((await fetch(base + '/state', { headers })).status).toBe(200)
    const post = (data: unknown, origin = base) =>
      fetch(base + '/action', {
        method: 'POST',
        headers: { ...headers, origin },
        body: JSON.stringify(data),
      })
    expect((await post({ type: 'send', text: 'test' }, 'https://example.org')).status).toBe(403)
    expect((await post({ type: 'send', text: 'test' })).status).toBe(200)
    const id = app.state.permissions[0]!.id
    expect((await post({ type: 'reply', id, allow: 'false' })).status).toBe(400)
    expect(app.state.busy).toBe(true)
    expect((await post({ type: 'reply', id, allow: false })).status).toBe(200)
    expect(app.state.busy).toBe(false)
  } finally {
    server.stop()
    await app.close()
  }
})
