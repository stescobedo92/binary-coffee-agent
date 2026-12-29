import { expect, test } from 'bun:test'
import { testRender } from '@opentui/solid'
import { Application } from '../src/core/application'
import { startupKey } from '../src/core/startup'
import { Workspace } from '../src/core/workspace'
import { DemoEngine, demoModel } from '../src/engines/demo'
import { Display } from '../src/ui/display'
import { keyMessage } from '../src/ui/surface'
import { validAction } from '../src/web/server'

function launch(preferTrust = false) {
  const workspace = new Workspace(
    new DemoEngine(),
    { workspace: 'atlas', branch: 'main' },
    'en',
    demoModel,
  )
  const choices: (boolean | 'quit')[] = []
  const app = new Application(workspace, undefined, undefined, {
    info: {
      directory: '/projects/atlas/src',
      root: '/projects/atlas',
      branch: 'main',
      preferTrust,
      phase: 'ask',
    },
    open: async (trust) => {
      choices.push(trust)
      await workspace.start()
    },
    quit: () => choices.push('quit'),
  })
  return { app, choices }
}

test('a launch blocks engine startup, drafts, and tab actions until the user chooses once', async () => {
  expect(startupKey('s', 'en')).toBeUndefined()
  expect(startupKey('y', 'es')).toBeUndefined()
  expect(startupKey('s', 'es')).toBe('trust')
  expect(startupKey('Y', 'en')).toBe('trust')
  expect(startupKey('Escape', 'es')).toBe('quit')
  const { app, choices } = launch(true)
  try {
    await app.start()
    await app.dispatch({ type: 'new' })
    await app.dispatch({ type: 'openProject', choice: 'trust' }, 'stale')
    app.setDraft('not a prompt')
    expect(app.state.loading).toBe(true)
    expect(app.state.draft).toBe('')
    expect(app.state.open).toEqual(['1'])
    expect(app.state.models).toHaveLength(0)
    expect(choices).toEqual([])
    expect(validAction({ type: 'openProject', choice: true })).toBe(false)
    const open = app.dispatch({ type: 'openProject', choice: 'restricted' })
    await app.dispatch({ type: 'openProject', choice: 'trust' })
    await open
    await app.dispatch({ type: 'openProject', choice: 'trust' })
    expect(choices).toEqual([false])
    expect(app.state.startup).toBeUndefined()
    expect(app.state.model?.id).toBe('claude-sonnet-5')
  } finally {
    await app.close()
  }
})

test('quitting keeps the engine closed, and an independent launch asks again', async () => {
  const { app, choices } = launch()
  try {
    await app.dispatch({ type: 'openProject', choice: 'quit' })
    await app.dispatch({ type: 'openProject', choice: 'trust' })
    expect(choices).toEqual(['quit'])
    expect(app.state.models).toHaveLength(0)
  } finally {
    await app.close()
  }
  const next = launch()
  expect(next.app.state.startup?.phase).toBe('ask')
  await next.app.close()
})

test('native startup renders the dotted logo and opens the selected folder with the keyboard', async () => {
  const { app, choices } = launch()
  const ui = await testRender(
    () => <Display app={app} files={[]} motion={false} exit={() => {}} stop={() => {}} />,
    { width: 108, height: 42 },
  )
  try {
    await ui.renderOnce()
    const frame = ui.captureCharFrame()
    if (process.env.DUMP_FRAME) console.log(frame)
    expect(frame).toContain('Do you trust this folder?')
    expect(frame).toContain('/projects/atlas/src')
    expect(frame).toContain('main')
    expect(frame).toMatch(/[\u2801-\u28ff]/)
    expect(frame).toContain('❯ Skip project settings')
    ui.resize(80, 24)
    await ui.renderOnce()
    expect(ui.captureCharFrame()).toContain('Trust and open')
    ui.mockInput.pressArrow('up')
    ui.mockInput.pressEnter()
    await ui.flush()
    await ui.renderOnce()
    expect(choices).toEqual([true])
    expect(ui.captureCharFrame()).toContain('Type a message')
    expect(app.state.model?.id).toBe('claude-sonnet-5')
    const key = { name: 'r', ctrl: false, meta: false, shift: false, sequence: 'r' }
    expect(keyMessage(key, true)).toEqual({ type: 'key', key: 'r' })
    expect(keyMessage(key)).toEqual({ type: 'insert', text: 'r' })
  } finally {
    await ui.dispose()
    await app.close()
  }
})
