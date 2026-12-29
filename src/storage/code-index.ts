import { readFile, readdir, stat } from 'node:fs/promises'
import { join, posix } from 'node:path'
import type { SymbolResults, IndexHit } from '../core/continuity'
import { safeText } from '../core/engine'
import { localPath } from '../engines/auto'
import { diagnostics, type Signals } from './diagnostics'

const source = /\.(?:[cm]?[jt]sx?|py|go|java|cs|php|rb|rs|swift|kt|c|cc|cpp|hpp|h)$/i
const eligible = (file: string) =>
  source.test(file) &&
  !/(?:^|\/)(?:vendor|dist|build|target|bin\/obj|coverage|generated|obj|out|node_modules|__pycache__)(?:\/|$)|\.min\.[jt]s$/i.test(
    file,
  ) &&
  file === safeText(file) &&
  !/[\r\n]/.test(file) &&
  file.length <= 400
async function list(root: string) {
  if (Bun.which('git')) {
    const child = Bun.spawn(
      [
        'git',
        '--no-optional-locks',
        '-c',
        'core.fsmonitor=false',
        '-C',
        root,
        'ls-files',
        '--cached',
        '--others',
        '--exclude-standard',
        '-z',
      ],
      { stdin: 'ignore', stderr: 'ignore', stdout: 'pipe', timeout: 4000 },
    )
    const files = await new Response(child.stdout).text()
    if ((await child.exited) === 0) return [...new Set(files.split('\0').filter(eligible))]
  }
  const files: string[] = []
  const dirs = ['']
  for (let i = 0; i < dirs.length && i < 1000 && files.length < 4001; i++) {
    const dir = dirs[i]!
    const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (e.name.startsWith('.') || e.isSymbolicLink()) continue
      const path = dir ? dir + '/' + e.name : e.name
      if (
        e.isDirectory() &&
        !/^(node_modules|dist|vendor|target|build|coverage|obj|out|__pycache__)$/i.test(e.name) &&
        localPath(root, path, false)
      )
        dirs.push(path)
      else if (e.isFile() && eligible(path)) files.push(path)
    }
  }
  return files
}

type Entry = {
  signals: Signals
  stamp: string
  routes: string[]
  imports: string[]
  symbols: { name: string; kind: string; line: number }[]
  refs: Map<string, number>
}
function scan(text: string, stamp: string, analyze: boolean): Entry {
  const symbols: Entry['symbols'] = [],
    refs = new Map<string, number>(),
    deps = new Set<string>()
  const routes = new Set<string>()
  const lines = text.split('\n')
  const signals: Signals = { debt: [], sync: [], blocks: [], repeated: new Set() }
  const block: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!.trim().slice(0, 1200)
    if (
      analyze &&
      signals.debt.length < 30 &&
      /(?:\/\/|#|\/\*|\*)\s*(?:TODO|FIXME|HACK|XXX)\b/i.test(raw)
    )
      signals.debt.push(i + 1)
    if (!raw || /^(?:\/\/|#\s|\/\*|\*)/.test(raw)) continue
    if (
      analyze &&
      signals.sync.length < 30 &&
      /\b(?:readFileSync|readdirSync|writeFileSync|execSync|execFileSync|spawnSync|sleepSync)\s*\(/.test(
        raw,
      )
    )
      signals.sync.push(i + 1)
    if (analyze && raw.length > 3 && signals.blocks.length < 600) {
      block.push(raw.replace(/\s+/g, ' '))
      if (block.length > 6) block.shift()
      if (block.length === 6 && block.join('').length > 150)
        signals.blocks.push({ digest: Bun.hash(block.join('\n')), line: i + 1 })
    }
    const route =
      /(?:\b(?:app|router|server|api|fastify)\.|@\w+\.?|@|\bMap|\[Http)(get|post|put|patch|delete|options|head|route)\s*\(\s*['"]([/\w:{}.-]{1,180})['"]/i.exec(
        raw,
      )
    if (route && routes.size < 80) {
      const endpoint = route[1]!.toUpperCase() + ' ' + route[2]
      if (!routes.has(endpoint)) symbols.push({ name: endpoint, kind: 'endpoint', line: i + 1 })
      routes.add(endpoint)
    }
    const dep =
      /(?:\bfrom\s+|\brequire\s*\(\s*|\bimport\s*(?:\(\s*)?)['"]([@a-zA-Z_./][\w@./:-]*)['"]/.exec(
        raw,
      ) ?? /^(?:from|import|use|using)\s+([a-zA-Z_][\w.:]*)\b(?:\s+import\s+|\s*;?$)/.exec(raw)
    if (dep && deps.size < 60) deps.add(dep[1]!.slice(0, 170))
    const line = raw.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/\/.*$/g, ' ')
    const decl =
      /^(?:(?:export|abstract|const(?=\s+enum\s)|sealed|internal|static|default|final|async|public|private|protected|pub|declare|partial|override|open|readonly)\s+)*(class|interface|function\*?|type|enum|struct|trait|def|fn|func|record|module|fun|const|let|var)\s+(?:\([^)]*\)\s*)?([a-zA-Z_$][\w$]*)/.exec(
        line,
      )
    const method =
      !decl &&
      /^(?:(?:static|async|public|private|protected|override|final|virtual|internal|abstract)\s+)*(?:(?:[\w.$<>[\],?]+)\s+)?([\w$]+)\s*(?:<[^>]*>)?\s*\([^;{}]*\)\s*(?::\s*[^;{}]+)?\s*(?:\{|=>)/.exec(
        line,
      )
    const name = decl?.[2] || (method && method[1])
    if (name && !/^(if|for|while|catch|switch|return|with|using)$/.test(name) && symbols.length < 400)
      symbols.push({ name, kind: decl?.[1] ?? 'method', line: i + 1 })
    if (refs.size < 1500)
      for (const token of line.match(/[a-zA-Z_$][\w$]{1,99}/g) ?? [])
        if (!refs.has(token)) refs.set(token, i + 1)
        else if (analyze) signals.repeated.add(token)
  }
  return { stamp, imports: [...deps], refs, symbols, routes: [...routes], signals }
}

// Per-checkout, in memory and opt-in. Reuse unchanged parses on subsequent
// searches. Store only names and locations, never complete source files.
export class CodeIndex {
  private entries = new Map<string, Entry>()
  private running?: Promise<void>
  private limited = false
  private analyze = false
  constructor(private root: string) {}
  private async rebuild() {
    const paths = await list(this.root)
    this.limited = paths.length > 4000
    const next = new Map<string, Entry>()
    let size = 0
    for (const file of paths.slice(0, 4000)) {
      if (!localPath(this.root, file, false)) continue
      const path = join(this.root, file)
      try {
        const s = await stat(path)
        if (!s.isFile() || s.nlink !== 1 || s.size > 384 * 1024) {
          this.limited = true
          continue
        }
        if ((size += s.size) > 20 * 1024 * 1024) {
          this.limited = true
          break
        }
        const stamp = [s.size, s.mtimeMs, s.ctimeMs, s.ino, this.analyze].join('/')
        const cached = this.entries.get(file)
        if (cached?.stamp === stamp) next.set(file, cached)
        else {
          const text = await readFile(path, 'utf8')
          if (!text.includes('\0')) next.set(file, scan(text, stamp, this.analyze))
        }
      } catch {
        /* A concurrent rename is picked up by the next refresh. */
      }
    }
    this.entries = next
  }
  private async refresh() {
    this.running ??= this.rebuild().finally(() => {
      this.running = undefined
    })
    await this.running
  }
  async graph() {
    await this.refresh()
    const stem = (f: string) => f.replace(/\.[^.\/]+$/, '').replace(/\/index$/, '')
    const aliases = new Map<string, string>()
    for (const key of this.entries.keys()) aliases.set(stem(key), key)
    const nodes = Array.from(this.entries, ([file, entry]) => {
      const dependencies = new Set<string>()
      for (const dep of entry.imports) {
        const resolved = dep.startsWith('.')
          ? posix.join(posix.dirname(file), dep)
          : dep.replaceAll('.', '/')
        const match = this.entries.has(resolved)
          ? resolved
          : (aliases.get(resolved) ?? aliases.get(stem(resolved)))
        if (match && match !== file) dependencies.add(match)
      }
      return {
        file,
        dependencies: [...dependencies],
        routes: entry.routes,
        symbols: entry.symbols.map((s) => s.name).slice(0, 20),
      }
    })
    return { nodes, limited: this.limited }
  }
  async diagnostics() {
    // Keep block hashing off the ordinary search path. Finish any in-flight
    // search first so the next refresh indexes every file with signals.
    if (!this.analyze) {
      await this.running
      this.analyze = true
    }
    const graph = await this.graph()
    return diagnostics(graph, this.entries)
  }
  async impact(file: string) {
    const { nodes, limited } = await this.graph()
    const seed = this.entries.get(file)
    if (!seed) return
    const reverse = new Map<string, string[]>()
    for (const node of nodes)
      for (const dep of node.dependencies) {
        if (!reverse.has(dep)) reverse.set(dep, [])
        reverse.get(dep)!.push(node.file)
      }
    const reached = new Map([[file, '']])
    for (const key of reached.keys())
      for (const importer of reverse.get(key) ?? [])
        if (!reached.has(importer)) reached.set(importer, key)
    const symbols = seed.symbols
      .filter((s) => s.name.length >= 5 && !/^(let|var|const|method|endpoint)$/.test(s.kind))
      .slice(0, 40)
    const hits = nodes.flatMap((node) => {
      const via = reached.get(node.file)
      const symbol =
        via === undefined
          ? symbols.find((s) => this.entries.get(node.file)?.refs.has(s.name))?.name
          : undefined
      if (via === undefined && !symbol) return []
      const kind = /(^|[/.\\_-])(test[s]?|spec[s]?|__tests__)([/.\\_-]|$)/i.test(node.file)
        ? 'test'
        : /service|controller|handler|worker/i.test(node.file)
          ? 'service'
          : 'module'
      return [{ file: node.file, via, symbol, kind, routes: node.routes }]
    })
    hits.sort(
      (a, b) =>
        Number(b.file === file) - Number(a.file === file) ||
        Number(!!a.symbol) - Number(!!b.symbol) ||
        Number(b.kind === 'test') - Number(a.kind === 'test'),
    )
    return { hits: hits.slice(0, 200), limited: limited || hits.length > 200 }
  }
  async search(query: string): Promise<SymbolResults> {
    await this.refresh()
    const q = query.trim().toLowerCase()
    const exact: IndexHit[] = [],
      matches: IndexHit[] = []
    let symbols = 0,
      found = 0
    for (const [file, entry] of this.entries) {
      symbols += entry.symbols.length
      const all =
        file.toLowerCase().includes(q) || entry.imports.some((d) => d.toLowerCase().includes(q))
      for (const symbol of entry.symbols)
        if (all || symbol.name.toLowerCase().includes(q)) {
          found++
          const bucket = symbol.name.toLowerCase() === q ? exact : matches
          if (bucket.length < 50)
            bucket.push({ ...symbol, file, imports: entry.imports.slice(0, 12), uses: [] })
        }
    }
    const hits = [...exact, ...matches].slice(0, 50)
    for (const hit of hits) {
      for (const [file, entry] of this.entries) {
        const line = entry.refs.get(hit.name)
        if (line && file !== hit.file) hit.uses.push(file + ':' + line)
        if (hit.uses.length === 8) break
      }
    }
    return {
      query,
      files: this.entries.size,
      symbols,
      limited: this.limited || found > hits.length,
      hits,
    }
  }
  hints(text: string) {
    const words = new Set(text.match(/[\w$]{3,}/g)?.map((w) => w.toLowerCase()) ?? [])
    const hits: string[] = []
    for (const [file, e] of this.entries) {
      const matchesFile = text.includes(file)
      for (const { name, line, kind } of e.symbols) {
        const matchesName =
          kind === 'endpoint'
            ? text.includes(name.slice(name.indexOf(' ') + 1))
            : words.has(name.toLowerCase())
        if (matchesName || matchesFile) hits.push(file + ':' + line + ' ' + name)
        if (hits.length >= 10) return hits
      }
    }
    return hits
  }
}
