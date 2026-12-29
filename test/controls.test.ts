import { test, expect } from 'bun:test'
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { autoEligible } from '../src/engines/auto'
import { DemoEngine, demoModel } from '../src/engines/demo'
import { Workspace } from '../src/core/workspace'
import { Session } from '../src/core/session'
import { validAction } from '../src/web/server'
import { lastSelection, ProjectStore } from '../src/storage/sqlite'
import { parse, nextMode, menu, effortLabel } from '../src/ui/menu'

function temporary() {
  const dir = resolve('node_modules', '.temp')
  mkdirSync(dir, { recursive: true })
  return mkdtempSync(join(dir, 'controls-'))
}
const location = { workspace: 'coffee', branch: 'main' }

test('help animates only on capable terminals, wraps long paths below the cup and never creates a profile', () => {
  const home = temporary()
  try {
    const run = (...args: string[]) => {
      const proc = Bun.spawnSync([process.execPath, '--no-env-file', ...args], {
        env: { ...process.env, TERM: 'xterm-256color', BNCF_HOME: home, NO_MOTION: '' },
      })
      expect(proc.exitCode).toBe(0)
      return proc.stdout.toString()
    }
    const plain = run('src/main.ts', '--help', '--lang', 'es')
    expect(plain).toContain('Binary Coffee CLI')
    expect(plain).toContain('/effort predeterminado')
    expect(plain).toContain('--dangerously-skip-permissions')
    expect(plain).not.toContain('\x1b')
    expect(run('src/main.ts', '--version').trim()).toMatch(/^bncf [\d.]+$/)
    const boot = (columns: number, motion: boolean) =>
      run(
        '-e',
        [
          "import {showHelp} from './src/ui/help'",
          'Object.defineProperties(process.stdout, {isTTY:{value:true}, rows:{value:24}, columns:{value:' +
            columns +
            '}})',
          "await showHelp('long-name-for-my-project', 'en', " + motion + ', false)',
        ].join(';\n'),
      )
    const narrow = boot(34, true)
    expect(narrow).toMatch(/[\u2800-\u28ff]/)
    expect(narrow.lastIndexOf('\x1b[8A')).toBeGreaterThan(0)
    expect(narrow.indexOf('Binary Coffee CLI')).toBeGreaterThan(narrow.lastIndexOf('\x1b[8A'))
    expect(narrow).toContain('long-name-for-my-project')
    const wide = boot(120, false)
    expect(wide).not.toContain('\x1b[8A')
    expect(wide).toMatch(/[\u2800-\u28ff].*Binary Coffee CLI/)
    expect(readdirSync(home)).toEqual([])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('Auto only approves known local operations with complete file previews', () => {
  const home = temporary()
  try {
    const root = join(home, 'project')
    mkdirSync(root)
    const file = join(home, 'elsewhere')
    writeFileSync(file, 'hello')
    linkSync(file, join(root, 'hardlink'))
    symlinkSync(home, join(root, 'external'), 'junction')
    const edit = (path: string) =>
      autoEligible(
        root,
        { name: 'patch' },
        'edit',
        [path],
        [{ file: path, status: 'modified', patch: '+hello' }],
      )
    expect(edit('src/components/Foo.ts')).toBe(true)
    for (const path of [
      '',
      '..',
      '../secret',
      '..\\secret',
      file,
      'C:\\outside',
      '//remote',
      'a/../../secret',
      'external/elsewhere',
      'hardlink',
      '.env',
      '.git/hooks/post-commit',
      'key.pem',
      'secret.json',
      'app.ts:stream',
    ])
      expect(edit(path)).toBe(false)
    expect(autoEligible(root, { name: 'read' }, 'read', ['src/file', '../bad'])).toBe(false)
    expect(autoEligible(root, { name: 'shell' }, 'read', ['src/file'])).toBe(false)
    expect(autoEligible(root, { name: 'read', server: 'docs' }, 'read', ['src/file'])).toBe(false)
    expect(autoEligible(root, { name: 'shell' }, 'execute', ['*'])).toBe(false)
    expect(autoEligible(root, { name: 'read' }, 'external_directory', ['src'])).toBe(false)
    expect(autoEligible(root, undefined, 'read', ['src'])).toBe(false)
    expect(autoEligible(root, { name: 'edit' }, 'edit', ['file'])).toBe(false)
    expect(autoEligible(root, { name: 'edit' }, 'edit', ['file'], [{ file: 'file', patch: '' }])).toBe(
      false,
    )
    expect(
      autoEligible(
        root,
        { name: 'patch' },
        'edit',
        ['file'],
        [{ file: 'file', status: 'deleted', patch: '-old' }],
      ),
    ).toBe(false)
    expect(
      autoEligible(root, { name: 'patch' }, 'edit', ['file', 'file2'], [{ file: 'file', patch: '+a' }]),
    ).toBe(false)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('delete requires confirmation and never interrupts a busy session or changes an unrelated draft', async () => {
  const app = new Workspace(new DemoEngine(), location, undefined, demoModel)
  try {
    await app.start()
    await app.dispatch({ type: 'send', text: 'pending change' })
    const remove = { type: 'delete', id: '1', confirmed: true } as const
    expect(validAction({ ...remove, confirmed: 'true' })).toBe(false)
    expect(validAction({ type: 'delete', id: '1' })).toBe(false)
    expect(validAction({ ...remove, id: '1.0' })).toBe(false)
    await app.dispatch(remove)
    expect(app.state.active).toBe('1')
    expect(app.state.permissions.length).toBe(1)
    await app.dispatch({ type: 'cancel' })
    await app.dispatch({ type: 'new' })
    app.setDraft('Keep me')
    await app.dispatch(remove, '1')
    expect(app.state.sessions.length).toBe(2)
    await app.dispatch(remove)
    await app.dispatch(remove)
    expect(app.state.open).toEqual(['2'])
    expect(app.state.draft).toBe('Keep me')
    expect(app.state.sessions.map((x) => x.id)).toEqual(['2'])
  } finally {
    await app.close()
  }
})

test('deletion respects the persistent workspace revision and the active tab', async () => {
  const home = temporary()
  const start = () =>
    new Workspace(new DemoEngine(), location, undefined, demoModel, new ProjectStore(home, 'Demo', home))
  const writer = start()
  let other: Workspace | undefined
  let restored: Workspace | undefined
  try {
    await writer.start()
    await writer.dispatch({ type: 'new' })
    await writer.dispatch({ type: 'effort', value: 'high' })
    expect(lastSelection(home, 'Demo', home)?.effort).toBe('high')
    other = start()
    await other.start()
    await writer.dispatch({ type: 'close', id: '2' })
    await other.dispatch({ type: 'delete', id: '1', confirmed: true })
    expect(other.state.error).toBeTruthy()
    expect(other.state.open).toEqual(['1', '2'])
    expect(other.state.sessions.length).toBe(2)
    await writer.dispatch({ type: 'delete', id: '1', confirmed: true })
    restored = start()
    await restored.start()
    expect(restored.state.open).toEqual(['2'])
    expect(restored.state.active).toBe('2')
    expect(restored.state.effort).toBe('high')
    expect(restored.state.sessions.map((x) => x.id)).toEqual(['2'])
  } finally {
    await restored?.close()
    await other?.close()
    await writer.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('modes and model effort are validated, and automatic permissions never survive restart', async () => {
  const app = new Session(new DemoEngine(), location, 'en', demoModel)
  try {
    await app.start()
    expect(validAction({ type: 'mode', value: 'plan' })).toBe(false)
    expect(parse(app.state, '/auto')).toEqual({ type: 'mode', value: 'auto' })
    expect(parse(app.state, '/effort high')).toEqual({ type: 'effort', value: 'high' })
    expect(nextMode('agent')).toEqual({ type: 'mode', value: 'ask' })
    await app.dispatch({ type: 'mode', value: 'bypass' })
    expect(app.state.mode).toBe('agent')
    await app.dispatch({ type: 'mode', value: 'auto' })
    await app.dispatch({ type: 'effort', value: 'high' })
    await app.dispatch({ type: 'effort', value: 'unknown' })
    expect(app.state.effort).toBe('high')
    await app.dispatch({ type: 'send', text: 'change' })
    expect(app.state.history[0]?.effort).toBe('high')
    expect(app.state.busy).toBe(false)
    const saved = app.snapshot('1', false)
    expect(saved.mode).toBe('agent')
    await app.dispatch({ type: 'model', value: 'openai/gpt-5.4' })
    expect(app.state.effort).toBe('medium')
    expect(app.state.history[0]?.effort).toBe('high')
    expect(saved.effort).toBe('high')
  } finally {
    await app.close()
  }
})

test('effort shows only advertised levels including extended variants', async () => {
  const app = new Session(new DemoEngine(), location, 'en', demoModel)
  try {
    await app.start()
    const model = app.state.model!
    expect(effortLabel(app.state)).toBe('medium')
    expect(menu(app.state, 'effort').choices.map((item) => item.name)).toEqual(model.efforts!)
    model.efforts = ['high', 'xhigh', 'max', 'ultra', 'persistent']
    model.defaultEffort = 'high'
    await app.dispatch({ type: 'effort', value: 'default' })
    expect(effortLabel(app.state)).toBe('high')
    for (const value of model.efforts) {
      await app.dispatch({ type: 'effort', value })
      expect(menu(app.state, 'effort').choices.find((c) => c.active)?.name).toBe(value)
      expect(effortLabel(app.state)).toBe(value)
    }
    await app.dispatch({ type: 'model', value: 'google/gemini-2.5-pro' })
    expect(app.state.effort).toBeUndefined()
    expect(menu(app.state, 'effort').choices[0]?.command).toBe('models')
  } finally {
    await app.close()
  }
})

test('an MCP toggle waits for confirmation and ignores a second request while in flight', async () => {
  let calls = 0
  let finish!: () => void
  const engine = Object.assign(new DemoEngine(), {
    name: 'OpenCode' as string,
    setMcp() {
      calls++
      return new Promise<void>((resolve) => {
        finish = resolve
      })
    },
  })
  const app = new Session(engine, location)
  try {
    await app.start()
    const row = () => menu(app.state, 'mcp').choices[0]!
    expect(row().toggle).toBe(true)
    const action = { type: 'mcp', server: row().name, connect: false } as const
    const pending = app.dispatch(action)
    expect(row().action).toBeUndefined()
    await app.dispatch(action)
    expect(calls).toBe(1)
    finish()
    await pending
    expect(row().toggle).toBe(true)
    expect(row().action).toEqual(action)
  } finally {
    await app.close()
  }
})

test('failed automatic replies fall back to manual approval', async () => {
  class Retry extends DemoEngine {
    private once = true
    override async reply(id: string, allow: boolean) {
      if (this.once) {
        this.once = false
        throw Error('retry')
      }
      return super.reply(id, allow)
    }
  }
  const app = new Session(new Retry(), location, 'en', demoModel, undefined, 'auto')
  try {
    await app.start()
    await app.dispatch({ type: 'send', text: 'test' })
    expect(app.state.permissions.length).toBe(1)
    await app.dispatch({ type: 'mode', value: 'agent' })
    expect(app.state.mode).toBe('auto')
    await app.dispatch({ type: 'reply', id: app.state.permissions[0]!.id, allow: false })
    expect(app.state.busy).toBe(false)
  } finally {
    await app.close()
  }
})
