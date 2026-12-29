import { expect, test } from 'bun:test'
import { Application } from '../src/core/application'
import { type Connection, type Emit } from '../src/core/engine'
import { Session } from '../src/core/session'
import { Workspace } from '../src/core/workspace'
import { authorizationUrl } from '../src/engines/browser'
import { DemoEngine, demoModel } from '../src/engines/demo'
import { accountLabel, menu, authOptions, nextMethod } from '../src/ui/menu'

const chat: Connection = {
  id: 'openai/chatgpt-token-sharing',
  name: 'OpenAI',
  method: 'Sign in with ChatGPT',
  provider: 'openai',
  kind: 'oauth',
  active: true,
}
const key: Connection = { ...chat, id: 'openai/key', method: 'API', kind: 'key' }
const location = { workspace: 'test', branch: '' }
const url = 'https://login.example.invalid/start?client_id=test&state=one%2Btwo'

class Catalog extends DemoEngine {
  constructor(
    private accounts: Connection[],
    private first: boolean,
  ) {
    super()
  }
  override async open(emit: Emit) {
    if (this.first) emit({ type: 'connections', items: this.accounts })
    await super.open(emit)
    if (!this.first) emit({ type: 'connections', items: this.accounts })
  }
}

test('the subscription selects a model regardless of discovery order, without sending or switching an explicit choice', async () => {
  for (const first of [true, false]) {
    for (const [accounts, preferred, selected] of [
      [[chat], undefined, 'gpt-5.4'],
      [[chat], demoModel, 'claude-sonnet-5'],
      [[chat, key], undefined, undefined],
      [[key], undefined, undefined],
      [[{ ...chat, active: false }], undefined, undefined],
    ] as [Connection[], string | undefined, string | undefined][]) {
      const engine = Object.assign(new Catalog(accounts, first), { name: 'OpenCode' as string })
      const app = new Session(engine, location, 'es', preferred)
      await app.start()
      expect(app.state.model?.id).toBe(selected)
      expect(app.state.history).toHaveLength(0)
      if (selected === 'gpt-5.4') {
        expect(accountLabel(app.state)).toBe('ChatGPT')
        expect(menu(app.state, 'models').hint).toContain('ChatGPT conectado')
        await app.dispatch({ type: 'model', value: demoModel })
        expect(accountLabel(app.state)).toBe('Claude')
      }
      await app.close()
    }
  }
})

test('one row per provider, arrow keys select billing type, alternate methods stay available', async () => {
  const legacy = { ...chat, id: 'openai/browser', method: 'Browser (legacy)', active: false }
  const api = { ...key, id: 'google/key', name: 'Google', provider: 'google' }
  const engine = Object.assign(new Catalog([legacy, key, chat, api], true), {
    name: 'OpenCode' as string,
  })
  const app = new Session(engine, location)
  try {
    await app.start()
    const methods = new Map<string, string>()
    const options = () => menu(app.state, 'connect', [], undefined, methods).choices
    const row = () => options().find((c) => c.name === 'OpenAI')!
    expect(options().filter((c) => c.name === 'OpenAI')).toHaveLength(1)
    expect(
      authOptions(
        app.state,
        options().find((c) => c.name === 'Google')!,
      ),
    ).toHaveLength(0)
    expect(row().action).toEqual({ type: 'auth', id: chat.id })
    expect(nextMethod(row(), 1)).toEqual(key)
    expect(authOptions(app.state, row()).find((option) => option.alternate)?.method).toEqual(legacy)
    methods.set('openai', key.id)
    expect(nextMethod(row(), -1)).toEqual(chat)
    expect(row().action).toEqual({ type: 'auth', id: key.id })
    expect(app.state.auth).toBeUndefined()
  } finally {
    await app.close()
  }
})

test('opening the browser is automatic, retries are explicit and cancellation drops a stale launch result', async () => {
  let notify!: Emit
  class Login extends DemoEngine {
    override async open(emit: Emit) {
      notify = emit
      await super.open(emit)
    }
  }
  const attempts: string[] = []
  let complete!: (ok: boolean) => void
  const app = new Application(new Workspace(new Login(), location), undefined, async (href) => {
    attempts.push(href)
    return new Promise<boolean>((resolve) => {
      complete = resolve
    })
  })
  await app.start()
  const challenge = () => notify({ type: 'auth', prompt: { id: chat.id, kind: 'browser', url } })
  challenge()
  expect(app.state.browser).toBe('opening')
  challenge()
  await app.openAuth()
  expect(attempts).toEqual([url])
  complete(false)
  await Bun.sleep(0)
  expect(app.state.browser).toBe('failed')
  const retry = app.openAuth()
  complete(true)
  await retry
  expect(app.state.browser).toBe('sent')
  const pending = app.openAuth()
  notify({ type: 'auth' })
  complete(false)
  await pending
  expect(attempts).toEqual([url, url, url])
  expect(app.state.browser).toBeUndefined()
  await app.close()
})

test('only HTTPS challenges with no embedded credentials reach the launcher', () => {
  expect(authorizationUrl(url)).toBe(url)
  for (const raw of [
    'javascript:alert(1)',
    'file:///tmp/test',
    'https://user:password@host/',
    'http://login.invalid',
    'https://x/\r\nextra',
    'https://',
    'https://x/"; calc',
  ]) {
    expect(authorizationUrl(raw)).toBeUndefined()
  }
})
