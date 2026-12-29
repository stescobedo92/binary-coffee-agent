import { existsSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import lock from '../package-lock.json' with { type: 'json' }

// Both executables inherit their installation folder's integrity on Windows.
// Only use the matching per-user packages installed for Binary Coffee.
export function windowsPackages(local = process.env.LOCALAPPDATA) {
  if (process.platform !== 'win32' || process.arch !== 'x64' || !local || !isAbsolute(local)) return []
  return [
    ['bun', '@oven/bun-windows-x64', 'bun.exe'],
    ['pty', '@opencode/pty-win32-x64', 'opencode-pty.exe'],
  ].map(([id, name, exe]) => {
    const spec = lock.packages['node_modules/' + name]
    const dir = join(local, 'Binary Coffee', 'runtime', id + '-' + spec.version + '-x64')
    const binary = join(dir, 'node_modules', name, 'bin', exe)
    return { id, name, dir, binary, spec }
  })
}

export function runtime(root) {
  const bundled = join(
    root,
    'node_modules',
    'bun',
    'bin',
    process.platform === 'win32' ? 'bun.exe' : 'bun',
  )
  const [bun, pty] = windowsPackages()
  if (bun && pty && existsSync(bun.binary) && existsSync(pty.binary))
    return { bun: bun.binary, pty: pty.binary }
  return { bun: bundled }
}
