import { expect, test } from 'bun:test'
import type { OpenCode } from '@opencode/sdk'
import { Accounts } from '../src/engines/accounts'
import type { EngineEvent } from '../src/core/engine'

// Model the provider's consent callback. No browser, account, or network required.
function setup(mode: 'auto' | 'code', emptyResponses = 0) {
  const events: EngineEvent[] = []
  let polls = 0,
    cancels = 0,
    refreshed = 0
  const sdk = {
    integration: {
      list: async () => ({
        data:
          emptyResponses-- > 0
            ? []
            : [
                {
                  id: 'provider',
                  name: 'Test',
                  connections: [
                    { type: 'credential', method: 'oauth', status: { status: 'needs_auth' } },
                  ],
                  methods: [{ type: 'oauth', label: 'Sign in', id: 'account' }],
                },
              ],
      }),
      oauth: {
        connect: async () => ({
          data: {
            attemptID: 'try1',
            mode,
            instructions: 'Authorize',
            url: 'https://login.example.invalid/start',
            time: { expires: Date.now() + 60000 },
          },
        }),
        complete: async ({ code, attemptID }: { code: string; attemptID: string }) => {
          expect(code).toBe('sample-code')
          expect(attemptID).toBe('try1')
        },
        cancel: async () => {
          cancels++
        },
        status: async () => {
          polls++
          return { data: { status: 'complete' } }
        },
      },
    },
  } as unknown as OpenCode.Interface
  const accounts = new Accounts(
    sdk,
    { directory: '.' },
    (event) => events.push(event),
    async () => {
      refreshed++
    },
  )
  return { accounts, events, count: () => ({ polls, cancels, refreshed }) }
}

test('OAuth code is passed once to the SDK and never to the transcript', async () => {
  const { accounts, events, count } = setup('code')
  await accounts.list()
  expect(events[0]).toMatchObject({ type: 'connections', items: [{ active: false }] })
  await accounts.connect('provider/account')
  expect(events.at(-1)).toMatchObject({ type: 'auth', prompt: { kind: 'code' } })
  await accounts.connect('provider/account', 'sample-code')
  expect(events.at(-1)).toEqual({ type: 'auth', connected: 'Test' })
  expect(JSON.stringify(events)).not.toContain('sample-code')
  expect(count().refreshed).toBe(1)
})

test('browser authorization refreshes the catalog and cancellation stops polling', async () => {
  const a = setup('auto'),
    b = setup('auto')
  try {
    for (const flow of [a, b]) {
      await flow.accounts.list()
      await flow.accounts.connect('provider/account')
      expect(flow.events.at(-1)).toMatchObject({ type: 'auth', prompt: { kind: 'browser' } })
    }
    await b.accounts.cancel()
    for (let i = 0; i < 40 && !a.count().refreshed; i++) await Bun.sleep(50)
    expect(a.count()).toEqual({ polls: 1, cancels: 0, refreshed: 1 })
    expect(a.events.at(-1)).toEqual({ type: 'auth', connected: 'Test' })
    expect(b.count()).toEqual({ polls: 0, cancels: 1, refreshed: 0 })
  } finally {
    await a.accounts.cancel()
    await b.accounts.cancel()
  }
})

test('cold startup waits for the provider catalog and ignores a superseded listing', async () => {
  const a = setup('auto', 1)
  await a.accounts.list(new AbortController().signal)
  expect(a.events).toMatchObject([{ type: 'connections', items: [{ id: 'provider/account' }] }])
  const b = setup('code', 1)
  await Promise.all([b.accounts.list(new AbortController().signal), b.accounts.list()])
  expect(b.events).toEqual(a.events)
})

test('cancelling while authorization starts cannot reopen the sign-in screen', async () => {
  const flow = setup('auto')
  await flow.accounts.list()
  const starting = flow.accounts.connect('provider/account')
  await flow.accounts.cancel()
  await starting
  expect(flow.events.map((event) => event.type)).toEqual(['connections'])
  expect(flow.count().polls).toBe(0)
})
