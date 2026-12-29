import { readdir, readFile, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { localPath } from '../engines/auto'
import { safeText } from '../core/engine'

export interface TestPlan {
  stamp?: string
  command: string
  argv: string[]
  files: string[]
}
const jsTest = /\.(?:test|spec)\.[cm]?[jt]sx?$/i
const pythonTest = /^(?:test_.*|.*_test)\.py$/i
const stem = (name: string) =>
  basename(name)
    .replace(/\.[^.]+$/, '')
    .replace(/\.(?:test|spec)$|^test_|_test$/i, '')
async function small(root: string, file: string) {
  if (!localPath(root, file, false)) return ''
  const path = join(root, file)
  const info = await stat(path).catch(() => undefined)
  if (!info?.isFile() || info.size > 512 * 1024) return ''
  return readFile(path, 'utf8').catch(() => '')
}

// Never interpret a path or a package script as shell input. Prefer focused
// test files to the package-wide fallback and always show the exact command.
export async function planTests(root: string, changes: string[]): Promise<TestPlan | undefined> {
  const files = changes
    .map((file) => relative(root, resolve(root, file)))
    .filter((file) => localPath(root, file, false))
  if (!files.length) return
  const stems = new Set(files.map(stem))
  const folders = new Set(['test', 'tests', '__tests__'])
  for (const file of files.slice(0, 40)) {
    const dir = dirname(file)
    folders.add(dir)
    folders.add(join(dir, '__tests__'))
    const sub = dir.replace(/^src[\\/]/, '')
    folders.add(join('test', sub))
    folders.add(join('tests', sub))
  }
  const tests = new Set<string>()
  for (const dir of folders) {
    if (!localPath(root, dir, false)) continue
    const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isFile() || !stems.has(stem(entry.name))) continue
      const file = join(dir, entry.name)
      if ((jsTest.test(entry.name) || pythonTest.test(entry.name)) && localPath(root, file, false))
        tests.add(file)
    }
  }
  const targets = [...tests].sort().slice(0, 32)
  const args = targets.map((f) => './' + f.replaceAll('\\', '/'))
  const plan = (name: string, exe: string, params: string[], selected = targets): TestPlan => ({
    command: [name, ...params.map((x) => (/^[a-zA-Z0-9._/-]+$/.test(x) ? x : JSON.stringify(x)))].join(
      ' ',
    ),
    argv: [exe, ...params],
    files: selected,
  })
  if (targets.length && targets.every((f) => pythonTest.test(basename(f)))) {
    const py = Bun.which('python3') ?? Bun.which('python')
    if (py) return plan(basename(py), py, ['-m', 'unittest', ...args])
  }
  if (targets.length && targets.every((f) => jsTest.test(f))) {
    const node = Bun.which('node')
    if (
      node &&
      (await Promise.all(targets.map((file) => small(root, file)))).every((s) =>
        /['"]node:test['"]/.test(s),
      )
    )
      return plan('node', node, ['--test', ...args])
    return plan('bun', process.execPath, ['--no-env-file', 'test', ...args])
  }
  try {
    const pkg = JSON.parse(await small(root, 'package.json'))
    if (
      typeof pkg?.scripts?.test === 'string' &&
      pkg.scripts.test.trim() &&
      !pkg.scripts.test.includes('no test specified')
    )
      return plan('bun', process.execPath, ['--no-env-file', 'run', 'test'], ['package.json'])
  } catch {
    /* No package test command. */
  }
}

export async function testStamp(root: string, plan: TestPlan) {
  const hash = createHash('sha256')
  for (const file of plan.files) {
    if (!localPath(root, file, false)) throw Error('Test target changed')
    const path = join(root, file)
    const info = await stat(path)
    if (!info.isFile() || info.size > 8 * 1024 * 1024) throw Error('Unsupported test target')
    hash.update(JSON.stringify([file, info.size])).update(await readFile(path))
  }
  return hash.digest('hex')
}

export async function runTests(root: string, plan: TestPlan, signal: AbortSignal) {
  signal.throwIfAborted()
  for (const file of plan.files) {
    if (!localPath(root, file, false) || !(await stat(join(root, file))).isFile())
      throw Error('Test target changed')
  }
  signal.throwIfAborted()
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !/TOKEN|API_KEY|PASSWORD|SECRET|AUTH|CREDENTIAL|^BNCF_|^OPENCODE_|^NODE_OPTIONS$/i.test(key),
    ),
  )
  const child = Bun.spawn(plan.argv, {
    cwd: root,
    env: { ...env, CI: 'true', NO_COLOR: '1' },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 120000,
    signal,
  })
  // Drain both pipes but retain only a bounded tail. Never store the raw log.
  async function tail(stream: ReadableStream<Uint8Array>) {
    let text = ''
    const decoder = new TextDecoder()
    for await (const bytes of stream)
      text = (text + decoder.decode(bytes, { stream: true })).slice(-8192)
    return safeText(text)
  }
  const [exitCode, out, err] = await Promise.all([child.exited, tail(child.stdout), tail(child.stderr)])
  signal.throwIfAborted()
  const lines = (out + '\n' + err).split(/\r?\n/).map((s) => s.trim())
  const counts = lines
    .filter((x) =>
      /^(?:[#ℹ]\s*)?(?:\d+ (?:pass|fail|skip)|(?:pass|fail|tests|skipped) \d+|Ran \d+ tests?(?: in [\d.]+s)?)$/i.test(
        x,
      ),
    )
    .slice(-5)
  return { exitCode, counts, output: (out + '\n' + err).trim().slice(-8192) }
}
