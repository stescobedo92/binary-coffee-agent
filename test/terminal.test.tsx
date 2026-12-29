import type { Engine, Emit } from '../src/core/engine'
import { test, expect } from 'bun:test'
import { testRender } from '@opentui/solid'
import { Terminal } from '../src/ui/terminal'
import { DemoEngine, demoModel } from '../src/engines/demo'
import { Workspace } from '../src/core/workspace'
import { pixels } from '../src/ui/icons'

test('render, model picker, keyboard, language and permission', async () => {
  const app = new Workspace(new DemoEngine(), { workspace: '~/atlas', branch: 'main' }, 'es', demoModel)
  await app.start()
  const ui = await testRender(() => <Terminal app={app} files={[]} motion={false} exit={() => {}} />, {
    width: 137,
    height: 39,
  })
  const frame = async () => {
    await ui.renderOnce()
    const screen = ui.captureCharFrame()
    if (process.env.DUMP_FRAME)
      console.log(
        screen
          .split('\n')
          .map((line) => line.trimEnd())
          .join('\n'),
      )
    return screen
  }
  const keyboard = ui.mockInput
  try {
    expect(await frame()).toContain('claude-sonnet-5')
    expect(await frame()).not.toContain('✦ Binary Coffee')
    expect(
      (await frame()).split('\n').some((line) => line.includes('☕') && line.includes('Binary Coffee')),
    ).toBe(true)
    keyboard.pressKey('p', { ctrl: true })
    expect(await frame()).toContain('Comandos')
    keyboard.pressEnter()
    expect(await frame()).toContain('claude-opus-5-6')
    keyboard.pressArrow('down')
    keyboard.pressEnter()
    expect(await frame()).toContain('claude-opus-5-6')
    keyboard.pressKey('l', { ctrl: true })
    expect(await frame()).toContain('Ask first')
    await keyboard.typeText('Hello')
    keyboard.pressEnter()
    await Bun.sleep(20)
    expect(await frame()).toContain('Allow once')
    expect(await frame()).toContain('■')
    await keyboard.typeText('Follow up')
    expect(await frame()).not.toContain('■')
    keyboard.pressEnter()
    expect(await frame()).toContain('Queued 1/1')
    await app.dispatch({ type: 'unqueue', id: app.state.queued[0]!.id })
    await keyboard.typeText('Draft in progress')
    keyboard.pressEscape()
    await Bun.sleep(100)
    expect(await frame()).not.toContain('Allow once')
    expect(await frame()).toContain('Draft in progress')
    expect(await frame()).toContain('▸ Activity')
    expect(app.state.history[0]?.prompt).toBe('Hello')
    keyboard.pressEnter()
    await Bun.sleep(20)
    expect(await frame()).toContain('› Allow once')
    keyboard.pressEnter()
    await Bun.sleep(20)
    expect(app.state.permissions).toHaveLength(0)
    expect(app.state.history.at(-1)?.tasks.at(-1)?.status).toBe('done')
    for (const [width, height] of [
      [80, 24],
      [64, 22],
      [120, 29],
    ] as const) {
      ui.resize(width, height)
      const screen = await frame()
      expect(screen).toContain('claude-opus-5-6')
      expect(screen).toContain('Ask first')
    }
  } finally {
    ui.renderer.destroy()
    await app.close()
  }
})
test('keyboard tabs and reopening preserve drafts', async () => {
  const app = new Workspace(new DemoEngine(), { workspace: '~/atlas', branch: 'main' }, 'es', demoModel)
  await app.start()
  const ui = await testRender(() => <Terminal app={app} files={[]} motion={false} exit={() => {}} />, {
    width: 137,
    height: 39,
  })
  const keyboard = ui.mockInput
  try {
    await ui.renderOnce()
    await keyboard.typeText('borrador')
    keyboard.pressKey('n', { ctrl: true })
    await Bun.sleep(20)
    await ui.renderOnce()
    expect(app.state.open).toEqual(['1', '2'])
    expect(ui.captureCharFrame()).not.toContain('borrador')
    expect(ui.captureCharFrame()).toContain('Sesiones 2')
    await keyboard.typeText('otro texto')
    keyboard.pressTab()
    await ui.renderOnce()
    expect(app.state.active).toBe('1')
    expect(ui.captureCharFrame()).toContain('borrador')
    keyboard.pressKey('w', { ctrl: true })
    await ui.renderOnce()
    expect(app.state.open).toEqual(['2'])
    expect(ui.captureCharFrame()).toContain('1 abierta')
    expect(ui.captureCharFrame()).toContain('otro texto')
    for (let i = 0; i < 2; i++) {
      const rows = ui.captureCharFrame().split('\n')
      const y = rows.findLastIndex((line) => line.includes('Sesión 1'))
      const x = rows[y]!.indexOf('Sesión 1')
      await ui.mockMouse.click(x + 2, y)
      await ui.renderOnce()
      expect(app.state.active).toBe('1')
      expect(app.state.open).toEqual(['2', '1'])
    }
    expect(ui.captureCharFrame()).toContain('borrador')
  } finally {
    ui.renderer.destroy()
    await app.close()
  }
})

test('native panel controls, effort and session deletion work with the mouse', async () => {
  const app = new Workspace(new DemoEngine(), { workspace: 'app', branch: 'main' }, 'en', demoModel)
  await app.start()
  await app.dispatch({ type: 'new' })
  const ui = await testRender(() => <Terminal app={app} files={[]} motion={false} exit={() => {}} />, {
    width: 155,
    height: 52,
  })
  const frame = async () => {
    await ui.renderOnce()
    return ui.captureCharFrame()
  }
  const click = async (line: string, symbol: string) => {
    const rows = (await frame()).split('\n')
    const y = rows.findLastIndex((r) => r.includes(line) && r.includes(symbol))
    if (y < 0)
      throw Error('Missing ' + line + ' ' + symbol + '\n' + rows.map((x) => x.trimEnd()).join('\n'))
    await ui.mockMouse.click(rows[y]!.lastIndexOf(symbol), y)
    await ui.renderOnce()
  }
  try {
    expect((await frame()).split('\n').find((line) => line.includes('Context '))).not.toContain('↖')
    await click('Tasks', '↖')
    expect(await frame()).not.toContain('Sessions 2')
    await click('Tasks', '↘')
    expect(await frame()).toContain('Sessions 2')
    await click('/effort', 'effort')
    expect(await frame()).toContain('Model effort')
    await click('high', 'high')
    expect(app.state.effort).toBe('high')
    await ui.mockInput.typeText('/effort low')
    ui.mockInput.pressEnter()
    await ui.flush()
    expect(app.state.effort).toBe('low')
    await click('Session 1', '×')
    expect(app.state.active).toBe('2')
    expect(await frame()).toContain('Delete this session?')
    ui.mockInput.pressArrow('down')
    ui.mockInput.pressEnter()
    await Bun.sleep(20)
    expect(app.state.sessions.map((s) => s.id)).toEqual(['2'])
  } finally {
    ui.renderer.destroy()
    await app.close()
  }
})

test('brand frames and native provider art are distinct', () => {
  const images = ['brand', 'openai', 'gemini', 'claude', 'qwen', 'custom'].map((id) =>
    pixels(id).toString('base64'),
  )
  expect(new Set(images).size).toBe(images.length)
  expect(pixels('brand', false, 1)).not.toEqual(pixels('brand', false, 0))
})

test('connect in the terminal masks a pasted key and returns to models without saving the secret', async () => {
  let emit!: Emit
  let seen = ''
  const engine: Engine = {
    name: 'OpenCode',
    fork: () => engine,
    async open(notify) {
      emit = notify
      await new DemoEngine().open(emit)
      emit({
        type: 'connections',
        items: [
          {
            id: 'local/key',
            name: 'Local',
            provider: 'local',
            method: 'API',
            kind: 'key',
            active: false,
          },
          {
            id: 'local/login',
            name: 'Local',
            provider: 'local',
            method: 'Browser OAuth',
            kind: 'oauth',
            active: false,
          },
        ],
      })
    },
    async connect(id, secret) {
      if (id === 'local/login')
        return emit({
          type: 'auth',
          prompt: { id, kind: 'browser', url: 'https://login.example.invalid/' },
        })
      if (!secret) return emit({ type: 'auth', prompt: { id, kind: 'key' } })
      seen = secret
      emit({ type: 'auth', connected: 'Local' })
    },
    async close() {},
    async reset() {},
    async send() {},
    async cancel() {},
    async reply() {},
  }
  const app = new Workspace(
    engine,
    { workspace: 'atlas', branch: 'feature/search', path: 'C:\\work\\atlas' },
    'es',
  )
  await app.start()
  let reopened = 0
  const ui = await testRender(
    () => (
      <Terminal
        app={app}
        files={[]}
        motion={false}
        exit={() => {}}
        openAuth={() => {
          reopened++
        }}
      />
    ),
    {
      width: 230,
      height: 62,
    },
  )
  try {
    await ui.renderOnce()
    const lines = ui.captureCharFrame().split('\n')
    expect(lines[0]).not.toContain('╭')
    expect(lines.slice(0, 4).join('')).toContain('feature/search')
    expect(lines[61]).toContain('C:\\work\\atlas')
    expect(ui.captureCharFrame()).toContain('[Agente]')
    ui.mockInput.pressKey('p', { ctrl: true })
    ui.mockInput.pressEnter()
    await ui.renderOnce()
    expect(ui.captureCharFrame()).toContain('Modelos')
    expect(ui.captureCharFrame()).toContain('Conectar cuenta')
    ui.mockInput.pressEnter()
    await ui.renderOnce()
    expect(ui.captureCharFrame()).toContain('Conexiones')
    async function clickLabel(text: string) {
      const screen = ui.captureCharFrame().split('\n')
      const y = screen.findIndex((line) => line.includes(text))
      expect(y).toBeGreaterThan(0)
      await ui.mockMouse.click(screen[y]!.indexOf(text) + 2, y)
      await ui.flush()
      await ui.renderOnce()
    }
    await clickLabel('Browser OAuth')
    expect(ui.captureCharFrame()).toContain('Abrir en el navegador')
    ui.mockInput.pressEnter()
    await clickLabel('Abrir en el navegador')
    expect(reopened).toBe(2)
    ui.mockInput.pressEscape()
    // Wait for the terminal parser to disambiguate a standalone Escape.
    for (let i = 0; i < 40 && app.state.auth; i++) await Bun.sleep(10)
    expect(app.state.auth).toBeUndefined()
    await ui.flush()
    await ui.renderOnce()
    await clickLabel('Clave API')
    expect(app.state.auth).toBeUndefined()
    ui.mockInput.pressEnter()
    await ui.flush()
    ui.mockInput.pressEnter()
    await ui.renderOnce()
    expect(ui.captureCharFrame()).toContain('Introduce la clave API')
    await ui.mockInput.pasteBracketedText('local-test-123')
    await ui.renderOnce()
    expect(ui.captureCharFrame()).toContain('••••')
    expect(ui.captureCharFrame()).not.toContain('local-test')
    expect(app.state.draft).toBe('')
    ui.mockInput.pressEnter()
    await ui.flush()
    expect(seen).toBe('local-test-123')
    expect(JSON.stringify(app.state)).not.toContain('local-test')
    expect(ui.captureCharFrame()).toContain('Modelos')
  } finally {
    await ui.dispose()
    await app.close()
  }
})
test('native transcript leaves file changes above the next message', async () => {
  const app = new Workspace(new DemoEngine(), { workspace: 'test', branch: '' }, 'en', demoModel)
  await app.start()
  await app.dispatch({ type: 'send', text: 'Edit the search' })
  await app.dispatch({ type: 'reply', id: app.state.permissions[0]!.id, allow: true })
  for (const task of app.state.history[0]!.tasks) task.todoTitle = 'Update search'
  app.state.history.push({
    agent: 'Developer',
    model: app.state.model!,
    tasks: [],
    prompt: 'Explain the edit',
    text: 'No additional edits.',
  })
  const ui = await testRender(() => <Terminal app={app} files={[]} motion={false} exit={() => {}} />, {
    width: 140,
    height: 62,
  })
  try {
    await ui.renderOnce()
    const frame = ui.captureCharFrame()
    expect(frame).toMatch(/Update search\s+· 3 actions.*claude-sonnet-5/)
    expect(frame).toContain('query.trim()')
    expect(frame.indexOf('Explain the edit')).toBeGreaterThan(frame.indexOf('query.trim()'))
    expect(frame.indexOf('No additional edits.')).toBeGreaterThan(frame.indexOf('Explain the edit'))
    expect(frame.match(/query\.trim\(\)/g)).toHaveLength(1)
  } finally {
    await ui.dispose()
    await app.close()
  }
})

test('native transcript formats Markdown, C++ snippets and tables without showing fences', async () => {
  const app = new Workspace(new DemoEngine(), { workspace: 'test', branch: '' }, 'es', demoModel)
  await app.start()
  app.state.history.push({
    agent: 'Developer',
    model: app.state.model!,
    tasks: [],
    prompt: 'Pregunta',
    text: [
      'Soy **GPT**, imprime `5`.',
      '',
      '~~~cpp',
      'int main() { return 0; }',
      '~~~',
      '',
      '| Prueba | Valor |',
      '| --- | --- |',
      '| suma | 5 |',
    ].join('\n'),
  })
  const ui = await testRender(() => <Terminal app={app} files={[]} motion={false} exit={() => {}} />, {
    width: 155,
    height: 55,
  })
  try {
    await ui.renderOnce()
    const frame = ui.captureCharFrame()
    expect(frame).toContain('Soy GPT, imprime 5.')
    expect(frame).toContain('C++')
    expect(frame).toContain('int main() { return 0; }')
    expect(frame).toContain('suma')
    expect(frame).not.toContain('~~~')
    expect(frame).not.toContain('+1 −0')
  } finally {
    await ui.dispose()
    await app.close()
  }
})
