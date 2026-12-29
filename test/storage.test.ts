import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Workspace } from '../src/core/workspace'
import { DemoEngine, demoModel, seedDemo } from '../src/engines/demo'
import { ProjectStore } from '../src/storage/sqlite'
import { projectRoot } from '../src/storage/project'

test('restart isolates projects and engines, restores order, selected tab and closed sessions', async () => {
  const temp = resolve('node_modules', '.temp')
  mkdirSync(temp, { recursive: true })
  const home = mkdtempSync(join(temp, 'tabs-'))
  const root = join(home, 'one', 'app')
  const other = join(home, 'two', 'app')
  const sub = join(root, 'lib')
  mkdirSync(sub, { recursive: true })
  mkdirSync(other, { recursive: true })
  const start = (dir: string) =>
    new Workspace(
      new DemoEngine(),
      { workspace: 'app', branch: '' },
      undefined,
      demoModel,
      new ProjectStore(projectRoot(dir), 'Demo', home),
    )
  let app: Workspace | undefined
  try {
    for (const dir of [root, other]) expect(Bun.spawnSync(['git', 'init', '-q', dir]).exitCode).toBe(0)
    expect(projectRoot(sub)).toBe(projectRoot(root))
    app = start(root)
    expect(app.state.lang).toBe('en')
    await seedDemo(app)
    app.state.history[0]!.tasks[0]!.todoTitle = 'Validate the search'
    await app.dispatch({ type: 'mode', value: 'ask' })
    const originalTime = app.state.sessions[0]?.updatedAt
    app.setDraft('pendiente café')
    await app.dispatch({ type: 'new' })
    expect(app.state.mode).toBe('agent')
    expect(app.state.todos).toHaveLength(0)
    await app.dispatch({ type: 'model', value: 'openai/gpt-5.4' })
    await app.dispatch({ type: 'send', text: 'test edit' })
    expect(app.state.permissions.length).toBe(1)
    await app.dispatch({ type: 'send', text: 'Check the changes' })
    await app.dispatch({ type: 'new' })
    await app.dispatch({ type: 'new' })
    await app.dispatch({ type: 'close', id: '1' })
    await app.dispatch({ type: 'close', id: '4' })
    await app.dispatch({ type: 'select', id: '1' })
    await app.dispatch({ type: 'select', id: '3' })
    await app.dispatch({ type: 'lang', value: 'es' })
    await app.dispatch({ type: 'mode', value: 'ask' })
    app.setDraft('último borrador')
    await app.close()

    app = start(other)
    await app.start()
    expect(app.restored).toBe(false)
    expect(app.state.history).toHaveLength(0)
    expect(app.state.open).toEqual(['1'])
    await app.close()
    const live = new ProjectStore(projectRoot(root), 'OpenCode', home)
    expect(live.load()).toBeUndefined()
    live.close()

    app = start(sub)
    await app.start()
    expect(app.restored).toBe(true)
    expect(app.state.open).toEqual(['2', '3', '1'])
    expect(app.state.active).toBe('3')
    expect(app.state.mode).toBe('agent')
    expect(app.state.lang).toBe('es')
    expect(app.state.sessions[0]?.updatedAt).toBe(originalTime)
    expect(app.state.sessions).toHaveLength(4)
    expect(app.state.draft).toBe('último borrador')
    await app.dispatch({ type: 'select', id: '2' })
    expect(app.state.model?.id).toBe('gpt-5.4')
    expect(app.state.history[0]?.interrupted).toBe(true)
    expect(app.state.queuePaused).toBe(true)
    expect(app.state.queued[0]?.text).toBe('Check the changes')
    expect(app.state.permissions).toHaveLength(0)
    expect(app.state.busy).toBe(false)
    await app.dispatch({ type: 'select', id: '1' })
    expect(app.state.history[0]?.prompt).toContain('@search.ts')
    expect(app.state.history[0]?.changes?.[0]?.file).toBe('src/search.ts')
    expect(app.state.history[0]?.tasks[0]?.todoTitle).toBe('Validate the search')
    expect(app.state.changes).toEqual(app.state.history[0]?.changes ?? [])
    expect(app.state.mode).toBe('agent')
    expect(app.state.todos.map((item) => item.status)).toEqual(['completed', 'completed', 'completed'])
    expect(app.state.draft).toBe('pendiente café')
    for (let i = 0; i < 2; i++) await app.dispatch({ type: 'select', id: '4' })
    expect(app.state.open).toEqual(['2', '3', '1', '4'])
    await app.dispatch({ type: 'new' })
    expect(app.state.active).toBe('5')
  } finally {
    await app?.close()
    rmSync(home, { recursive: true, force: true })
  }
})
