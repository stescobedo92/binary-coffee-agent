import { expect, test } from 'bun:test'
import type { Client } from '../src/core/application'
import type { Permission, Question } from '../src/core/engine'
import { mobileBridge } from '../src/storage/mobile'

function createClient() {
  const state = {
    lang: 'en',
    workspace: 'test',
    active: '1',
    options: {},
    canManageGit: true,
    history: [],
    todos: [],
    changes: [],
    questions: [] as Question[],
    permissions: [] as Permission[],
    draft: 'must not be shared',
    busy: true,
  }
  const log: unknown[] = []
  const app = {
    state,
    async dispatch(action: unknown, session: string) {
      log.push({ action, session })
      if (state.permissions.length) state.permissions.shift()
      else state.questions.shift()
    },
  } as unknown as Client
  return { app, state, log }
}

test('phone access is private, opted in, and cancelled even during startup', async () => {
  const { app, state } = createClient()
  await expect(mobileBridge(app, { host: '0.0.0.0' }).start('1')).rejects.toThrow('Private IP')
  await expect(mobileBridge(app, { host: '192.168.1.1' }).start('1')).rejects.toThrow('TLS')
  const bridge = mobileBridge(app, {})
  try {
    const start = bridge.start('1')
    bridge.stop()
    await expect(start).rejects.toThrow()
    expect(bridge.active).toBeFalse()
    state.canManageGit = false
    await expect(bridge.start('1')).rejects.toThrow()
  } finally {
    bridge.stop()
  }
})

test('real loopback pairing is single-use, only exposes current progress and validates each decision', async () => {
  const { app, state, log } = createClient()
  const bridge = mobileBridge(app, {})
  state.permissions.push(
    { id: 'read-1', action: 'read', details: 'app.ts' },
    { id: 'cmd', action: 'shell', details: 'token=abcd1234' },
  )
  state.questions.push({
    id: 'choice',
    title: 'Choose',
    fields: [
      {
        title: 'Color',
        description: '',
        options: [{ label: 'green', description: '' }],
        multiple: false,
        required: true,
        custom: false,
      },
    ],
  })
  try {
    const { url, link } = await bridge.start('1')
    const code = new URL(link).hash.slice(1)
    const post = (path: string, token: string, body?: unknown, origin = url) =>
      fetch(url + path, {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify(body ?? {}),
      })
    expect(bridge.status()?.link).toBeUndefined()
    expect((await post('/state', code)).status).toBe(403)
    expect((await post('/pair', code, {}, 'https://other.invalid')).status).toBe(403)
    const pair = await post('/pair', code)
    expect(pair.status).toBe(200)
    const { token } = (await pair.json()) as { token: string }
    expect((await post('/pair', code)).status).toBe(403)
    expect((await post('/studio', token)).status).toBe(403)
    expect(await (await post('/state', token)).text()).not.toContain(state.draft)
    const decide = async (body: unknown) => (await post('/decision', token, body)).status
    const once = { type: 'reply', id: 'read-1', allow: true }
    expect(await decide({ type: 'send', text: 'other' })).toBe(409)
    expect(await decide({ ...once, always: true })).toBe(409)
    expect(await decide(once)).toBe(200)
    expect(await decide(once)).toBe(409)
    expect(await decide({ ...once, id: 'cmd' })).toBe(409)
    expect(await (await post('/state', token)).text()).not.toContain('abcd1234')
    expect(await decide({ ...once, id: 'cmd', allow: false })).toBe(200)
    const select = (choices: number[]) =>
      decide({ type: 'answer', id: 'choice', answers: [{ choices }] })
    expect(await select([])).toBe(400)
    expect(await select([1])).toBe(400)
    expect(await select([0])).toBe(200)
    expect(log).toHaveLength(3)
    expect(log[0]).toEqual({ session: '1', action: once })
    state.active = '2'
    expect((await post('/state', token)).status).toBe(403)
    bridge.retain()
    expect(bridge.active).toBeFalse()
  } finally {
    bridge.stop()
  }
})
