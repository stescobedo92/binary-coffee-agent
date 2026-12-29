import { test, expect } from 'bun:test'
import { join, resolve } from 'node:path'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, linkSync, rmSync } from 'node:fs'
import { sourceFile, saveSource, browse, generateDocs, FileChanged } from '../src/storage/studio-files'
import { CodeIndex } from '../src/storage/code-index'
import { alerts } from '../src/storage/notifications'
import { studioRequest } from '../src/storage/studio'
import { pixels } from '../src/web/visual'
import { panels } from '../src/core/project-tools'
import { panelTitles } from '../src/ui/menu'
import type { SessionInfo } from '../src/core/workspace'

async function project(run: (root: string) => Promise<void>) {
  const base = resolve('node_modules', '.temp')
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, 'bncf-tools-'))
  try {
    expect(Bun.spawnSync(['git', 'init', '-q', root]).exitCode).toBe(0)
    await run(root)
  } finally {
    if (root.startsWith(join(base, 'bncf-tools-'))) rmSync(root, { recursive: true, force: true })
  }
}
test('browser and editor stay in trusted text files, preserve CRLF and reject concurrent edits', () =>
  project(async (root) => {
    const write = (name: string, data: string) => writeFileSync(join(root, name), data)
    write('cost.ts', 'export const cost = 1\r\n')
    write('private.pem', 'key')
    write('.env', 'hidden')
    write('a.bin', 'a\0b')
    write('other.ts', 'original')
    linkSync(join(root, 'other.ts'), join(root, 'alias.ts'))
    const names = (await browse(root, '')).entries.map((e) => e.name)
    expect(names).toContain('cost.ts')
    for (const file of [
      'private.pem',
      '.env',
      'alias.ts',
      'a.bin',
      '../cost.ts',
      '/absolute',
      'cost.ts:stream',
      '..\\cost.ts',
      'nested/../cost.ts',
    ]) {
      await expect(sourceFile(root, file)).rejects.toThrow()
      if (file !== 'a.bin') expect(names).not.toContain(file)
    }
    const initial = await sourceFile(root, 'cost.ts')
    const saved = await saveSource(root, 'cost.ts', initial.version, 'export const cost = 3\n')
    expect(saved.text).toBe('export const cost = 3\r\n')
    await expect(saveSource(root, 'cost.ts', initial.version, 'bad')).rejects.toBeInstanceOf(FileChanged)
    expect(readFileSync(join(root, 'cost.ts'), 'utf8')).toBe(saved.text)
  }))
test('impact traces modules across repository folders and detects consumers, services, tests and routes', () =>
  project(async (root) => {
    for (const dir of ['server', 'client']) mkdirSync(join(root, dir))
    writeFileSync(join(root, 'server/base.ts'), 'export const price = 35')
    writeFileSync(
      join(root, 'server/service.ts'),
      "import {price} from './base.js'\napp.get('/api/menu/:id', () => price)",
    )
    writeFileSync(join(root, 'client/menu.test.ts'), "import '../server/service'")
    const index = new CodeIndex(root)
    const hits = (await index.impact('server/base.ts'))!.hits
    expect(hits).toHaveLength(3)
    expect(hits.find((h) => h.kind === 'test')?.via).toBe('server/service.ts')
    expect(hits.find((h) => h.kind === 'service')?.routes).toEqual(['GET /api/menu/:id'])
    expect((await index.search('price')).hits[0]?.file).toBe('server/base.ts')
    expect((await index.search('/api/menu')).hits[0]).toMatchObject({
      kind: 'endpoint',
      name: 'GET /api/menu/:id',
      file: 'server/service.ts',
      line: 2,
    })
    expect(index.hints('Trace /api/menu/:id')).toContain('server/service.ts:2 GET /api/menu/:id')
  }))
test('generated sections are repeatable, preserve user text and refuse damaged markers', () =>
  project(async (root) => {
    writeFileSync(join(root, 'README.md'), '# Notes\r\n')
    writeFileSync(join(root, 'menu.ts'), "router.post('/coffee', brew)")
    const index = new CodeIndex(root)
    const build = () => generateDocs(root, index, ['menu.ts'])
    for (const doc of await build()) await saveSource(root, doc.file, doc.version, doc.text)
    const docs = await build()
    expect(docs.every((d) => !d.changed)).toBe(true)
    expect(docs[0]!.text.startsWith('# Notes\r\n')).toBe(true)
    expect(docs[1]!.text).toContain('POST /coffee')
    expect(docs[2]!.text).toContain('flowchart LR')
    expect(docs[3]!.text).toContain('menu.ts')
    writeFileSync(join(root, 'README.md'), '<!-- binary-coffee:start -->\nmanual content')
    await expect(build()).rejects.toBeInstanceOf(FileChanged)
  }))
test('desktop events occur once for state transitions including a background session', () => {
  const session = (status: SessionInfo['status'], failedCheck?: string): SessionInfo => ({
    status,
    failedCheck,
    title: 'a',
    id: '4',
  })
  expect(alerts([session('busy')], [session('permission')])).toEqual(['approval'])
  expect(alerts([session('permission')], [session('permission')])).toEqual([])
  expect(alerts([session('busy')], [session('unread')])).toEqual(['complete'])
  expect(alerts([session('busy')], [session('busy', 'test1')])).toEqual(['failed'])
  expect(alerts([session('busy', 'test1')], [session('idle', 'test1')])).toEqual([])
  expect(alerts([session('busy')], [{ ...session('idle'), interrupted: true }])).toEqual([])
})
test('visual comparison uses a per-channel threshold and rejects incompatible buffers', () => {
  const image = Uint8ClampedArray.of(1, 2, 3, 255, 8, 9, 10, 255)
  const other = image.slice()
  other[2] = 24
  expect(pixels(image, image, 0).count).toBe(0)
  expect(pixels(image, other, 21).count).toBe(0)
  expect(pixels(image, other, 20).count).toBe(1)
  expect(() => pixels(image, other.slice(4), 10)).toThrow()
})
test('project requests cannot provide executable paths, arbitrary API hosts or unconfirmed writes', () => {
  expect(Object.keys(panelTitles((_, en) => en)).sort()).toEqual([...panels].sort())
  const valid = (r: unknown) => studioRequest.safeParse(r).success
  expect(valid({ action: 'issues', provider: 'jira', host: 'https://example.com' })).toBe(false)
  expect(
    valid({ action: 'terminal', command: { action: 'start', cols: 80, rows: 40, confirmed: true } }),
  ).toBe(true)
  expect(
    valid({
      action: 'terminal',
      command: { action: 'start', cols: 80, rows: 40, confirmed: true, cwd: '/' },
    }),
  ).toBe(false)
  expect(valid({ action: 'terminal', command: { action: 'start', cols: 80, rows: 40 } })).toBe(false)
  expect(valid({ action: 'save', text: 'oops', file: 'a', version: 'a'.repeat(64) })).toBe(false)
  expect(valid({ action: 'publishDocs', targets: [], confirmed: true })).toBe(false)
})
