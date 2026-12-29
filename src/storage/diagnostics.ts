import { sourceFile } from './studio-files'
export type Signals = {
  debt: number[]
  sync: number[]
  blocks: { digest: number | bigint; line: number }[]
  repeated: Set<string>
}
type Entry = {
  signals: Signals
  refs: Map<string, number>
  symbols: { kind: string; name: string; line: number }[]
}
type Graph = { nodes: { file: string; dependencies: string[] }[]; limited: boolean }

export function diagnostics({ nodes, limited }: Graph, entries: Map<string, Entry>) {
  const deps = new Map(nodes.map((n) => [n.file, n.dependencies]))
  const incoming = new Map<string, number>()
  const names = new Map<string, number>()
  const hashes = new Map<number | bigint, { file: string; line: number }>()
  const duplicates: string[] = [],
    debt: string[] = [],
    blocking: string[] = [],
    unused: string[] = [],
    cycles: string[] = []
  let edges = 0
  for (const [file, e] of entries) {
    for (const name of e.refs.keys()) names.set(name, (names.get(name) ?? 0) + 1)
    for (const dep of deps.get(file) ?? []) {
      edges++
      incoming.set(dep, (incoming.get(dep) ?? 0) + 1)
    }
    for (const line of e.signals.debt) debt.push(file + ':' + line)
    for (const line of e.signals.sync) blocking.push(file + ':' + line)
    for (const { digest, line } of e.signals.blocks) {
      const first = hashes.get(digest)
      if (!first) {
        hashes.set(digest, { file, line })
        continue
      }
      if (first.file !== file || line - first.line >= 6) {
        duplicates.push(first.file + ':' + first.line + ' ↔ ' + file + ':' + line)
        break
      }
    }
  }
  // Iterative DFS avoids a call stack limit on large dependency chains.
  const done = new Set<string>(),
    path = new Map<string, number>()
  for (const { file } of nodes) {
    if (done.has(file)) continue
    const stack = [{ file, i: 0 }]
    while (stack.length) {
      const top = stack.at(-1)!
      path.set(top.file, stack.length - 1)
      const child = deps.get(top.file)?.[top.i++]
      if (!child) {
        done.add(top.file)
        path.delete(top.file)
        stack.pop()
      } else if (path.has(child)) {
        if (cycles.length < 60) {
          const loop = stack.slice(path.get(child)).map((s) => s.file)
          cycles.push([...loop.slice(0, 8), ...(loop.length > 8 ? ['…'] : []), child].join(' → '))
        }
      } else if (!done.has(child)) stack.push({ file: child, i: 0 })
    }
  }
  for (const [file, e] of entries)
    for (const s of e.symbols) {
      if (
        /^(function|def|class|fn|func|interface|type|const)$/.test(s.kind) &&
        s.name.length > 2 &&
        names.get(s.name) === 1 &&
        !e.signals.repeated.has(s.name)
      )
        unused.push(file + ':' + s.line + ' · ' + s.name)
    }
  const hubs = nodes
    .map((n) => ({ file: n.file, imports: n.dependencies.length, importers: incoming.get(n.file) ?? 0 }))
    .sort((a, b) => b.importers + b.imports - a.importers - a.imports)
    .filter((n) => n.importers + n.imports > 0)
    .slice(0, 10)
  const summary = (items: string[]) => ({ count: items.length, items: items.slice(0, 40) })
  return {
    at: Date.now(),
    files: nodes.length,
    edges,
    limited,
    hubs,
    cycles: summary(cycles),
    duplicates: summary(duplicates),
    unused: summary(unused),
    blocking: summary(blocking),
    debt: summary(debt),
  }
}

// Explicit opt-in. No npm config, lifecycle scripts, scoped packages or custom URLs.
export async function dependencies(root: string) {
  const manifest = JSON.parse((await sourceFile(root, 'package.json')).text)
  const list = Object.entries({ ...manifest.dependencies, ...manifest.devDependencies }).filter(
    ([name, spec]) =>
      /^[a-z0-9][a-z0-9._-]{0,100}$/.test(name) &&
      typeof spec === 'string' &&
      /^[~^]?\d+\.\d+\.\d+$/.test(spec),
  )
  const selected = list.slice(0, 40)
  const results: { name: string; declared: string; latest?: string; outside?: boolean }[] = []
  const signal = AbortSignal.timeout(12000)
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      while (selected.length) {
        const [name, spec] = selected.shift()!
        const declared = String(spec)
        try {
          const res = await fetch('https://registry.npmjs.org/' + name + '/latest', {
            signal,
            redirect: 'error',
          })
          if (!res.ok) throw Error()
          const latest = ((await res.json()) as { version?: string }).version
          if (!latest || !/^\d+\.\d+\.\d+$/.test(latest)) throw Error()
          if (Bun.semver.order(latest, declared.replace(/^[~^]/, '')) > 0)
            results.push({ name, declared, latest, outside: !Bun.semver.satisfies(latest, declared) })
        } catch {
          results.push({ name, declared })
        }
      }
    }),
  )
  return {
    checked: Math.min(40, list.length),
    limited: list.length > 40,
    results: results.sort((a, b) => a.name.localeCompare(b.name)),
  }
}
