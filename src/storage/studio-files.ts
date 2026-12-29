import { createHash, randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { lstat, readFile, readdir, writeFile, rename, unlink, mkdir, link } from 'node:fs/promises'
import { localPath } from '../engines/auto'
import { safeText } from '../core/engine'
import type { CodeIndex } from './code-index'

const limit = 256 * 1024
export class FileChanged extends Error {}
export function safeFile(root: string, file: string) {
  if (
    !localPath(root, file, true) ||
    file.length > 1024 ||
    file !== safeText(file) ||
    file.includes('\\')
  )
    throw Error('Restricted path')
  return join(root, file)
}
export async function browse(root: string, dir: string) {
  const files = await readdir(dir ? safeFile(root, dir) : root, { withFileTypes: true })
  const entries = files
    .filter(
      (f) =>
        (f.isFile() || f.isDirectory()) &&
        !f.name.startsWith('.') &&
        !f.name.includes('\\') &&
        f.name === safeText(f.name) &&
        localPath(root, dir ? dir + '/' + f.name : f.name, false),
    )
    .map((f) => ({ name: f.name, dir: f.isDirectory() }))
    .sort(
      (a, b) =>
        Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true }),
    )
  return { entries: entries.slice(0, 3000), limited: entries.length > 3000 }
}
export async function sourceFile(root: string, file: string, optional = false) {
  const path = safeFile(root, file)
  const info = await lstat(path).catch((e) => {
    if (!optional || e.code !== 'ENOENT') throw e
  })
  if (!info) return { file, text: '', version: 'new', mode: 0o644 }
  if (!info.isFile() || info.nlink !== 1 || info.size > limit) throw Error('Unsupported file')
  const data = await readFile(path)
  if (data.includes(0) || data.length > limit) throw Error('Unsupported file')
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
  return {
    file,
    text,
    version: createHash('sha256').update(data).digest('hex'),
    mode: info.mode & 0o777,
  }
}
const writers = new Set<string>()
export async function saveSource(root: string, file: string, version: string, text: string) {
  const path = safeFile(root, file)
  if (writers.has(path)) throw new FileChanged()
  writers.add(path)
  const temp = join(dirname(path), '.bncf-' + randomUUID() + '.tmp')
  let created = false
  try {
    const original = await sourceFile(root, file, true)
    if (original.version !== version) throw new FileChanged()
    if (original.text.includes('\r\n') && !/(?<!\r)\n/.test(original.text))
      text = text.replace(/\r?\n/g, '\r\n')
    if (Buffer.byteLength(text) > limit || text.includes('\0') || !text.isWellFormed())
      throw Error('Unsupported file')
    if (version === 'new') await mkdir(dirname(path), { recursive: true })
    safeFile(root, file)
    await writeFile(temp, text, { flag: 'wx', mode: original.mode })
    created = true
    if ((await sourceFile(root, file, true)).version !== version) throw new FileChanged()
    if (version === 'new') {
      await link(temp, path)
      await unlink(temp)
      created = false
    } else {
      await rename(temp, path)
      created = false
    }
    return await sourceFile(root, file)
  } finally {
    if (created) await unlink(temp).catch(() => {})
    writers.delete(path)
  }
}
const start = '<!-- binary-coffee:start -->'
const end = '<!-- binary-coffee:end -->'
export const docsFiles = ['README.md', 'docs/API.md', 'docs/architecture.md', 'CHANGELOG.md'] as const
function withSection(text: string, body: string) {
  const a = text.indexOf(start),
    b = text.indexOf(end)
  if (a < 0 !== b < 0 || b < a || a !== text.lastIndexOf(start) || b !== text.lastIndexOf(end))
    throw new FileChanged()
  const block = start + '\n' + body.trim() + '\n' + end
  return a === -1
    ? (text ? text + (text.endsWith('\n') ? '\n' : '\n\n') : '') + block + '\n'
    : text.slice(0, a) + block + text.slice(b + end.length)
}
const label = (s: string) => s.replace(/[^a-zA-Z0-9_ ./:{}-]/g, '_').slice(0, 180)
export async function generateDocs(root: string, index: CodeIndex, changes: string[]) {
  const { nodes, limited } = await index.graph()
  const paths = new Set(nodes.map((n) => n.file.split('/')[0]!))
  const routes = nodes.flatMap((n) => n.routes.map((r) => '- ' + label(r) + ' — ' + label(n.file)))
  const tick = String.fromCharCode(96).repeat(3)
  const edges = nodes.flatMap((n) => n.dependencies.map((d) => [n.file, d] as const)).slice(0, 100)
  const ids = new Map<string, string>()
  const node = (name: string) => {
    if (!ids.has(name)) ids.set(name, 'M' + ids.size)
    return ids.get(name) + '["' + label(name) + '"]'
  }
  const graph = edges.length
    ? edges.map(([a, b]) => '  ' + node(a) + ' --> ' + node(b))
    : nodes.slice(0, 20).map((n) => '  ' + node(n.file))
  const bodies = [
    '## Project map\n\n' +
      nodes.length +
      ' indexed source files · ' +
      routes.length +
      ' detected routes' +
      (limited ? ' (partial index)' : '') +
      '\n\n' +
      [...paths]
        .slice(0, 60)
        .map((p) => '- ' + label(p))
        .join('\n') +
      '\n\n[API](docs/API.md) · [Dependencies](docs/architecture.md) · [Changes](CHANGELOG.md)',
    '## Detected endpoints\n\n' + (routes.slice(0, 600).join('\n') || 'No static routes detected.'),
    '## Module dependencies\n\n' +
      (graph.length
        ? tick + 'mermaid\nflowchart LR\n' + graph.join('\n') + '\n' + tick
        : 'No source files indexed.'),
    '## Unreleased · current session\n\n' +
      ([...new Set(changes)]
        .slice(0, 300)
        .map((f) => '- ' + label(f))
        .join('\n') || 'No recorded file changes.'),
  ]
  return Promise.all(
    docsFiles.map(async (file, i) => {
      const current = await sourceFile(root, file, true)
      const text = withSection(current.text, bodies[i]!).replace(
        /\r?\n/g,
        current.text.includes('\r\n') ? '\r\n' : '\n',
      )
      return { file, version: current.version, text, changed: current.text !== text }
    }),
  )
}
