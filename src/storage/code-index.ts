import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { SymbolResults, IndexHit } from '../core/continuity'
import { safeText } from '../core/engine'
import { localPath } from '../engines/auto'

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
  stamp: string
  imports: string[]
  symbols: { name: string; kind: string; line: number }[]
  refs: Map<string, number>
}
function scan(text: string, stamp: string): Entry {
  const symbols: Entry['symbols'] = [],
    refs = new Map<string, number>(),
    deps = new Set<string>()
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!.trim().slice(0, 1200)
    if (!raw || /^(?:\/\/|#\s|\/\*|\*)/.test(raw)) continue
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
  }
  return { stamp, imports: [...deps], refs, symbols }
}

// Per-checkout, in memory and opt-in. Reuse unchanged parses on subsequent
// searches. Store only names and locations, never complete source files.
export class CodeIndex {
  private entries = new Map<string, Entry>()
  private running?: Promise<void>
  private limited = false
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
        const stamp = [s.size, s.mtimeMs, s.ctimeMs, s.ino].join('/')
        const cached = this.entries.get(file)
        if (cached?.stamp === stamp) next.set(file, cached)
        else {
          const text = await readFile(path, 'utf8')
          if (!text.includes('\0')) next.set(file, scan(text, stamp))
        }
      } catch {
        /* A concurrent rename is picked up by the next refresh. */
      }
    }
    this.entries = next
  }
  async search(query: string): Promise<SymbolResults> {
    this.running ??= this.rebuild().finally(() => {
      this.running = undefined
    })
    await this.running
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
      for (const { name, line } of e.symbols) {
        if (words.has(name.toLowerCase()) || matchesFile) hits.push(file + ':' + line + ' ' + name)
        if (hits.length >= 10) return hits
      }
    }
    return hits
  }
}
