#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { handleAuthorization } from './authorization.mjs'
import { launchTerminal } from './terminal.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const bun = join(root, 'node_modules', 'bun', 'bin', process.platform === 'win32' ? 'bun.exe' : 'bun')
if (!existsSync(bun)) {
  console.error('Binary Coffee · npm ci')
  process.exit(1)
}
const env = { ...process.env, BNCF_WORKDIR: process.cwd() }
const args = process.argv.slice(2)
if (await launchTerminal(root, args)) process.exit(0)
for (const name of Object.keys(env)) {
  if (/^(?:XAI_|GROK_|BUN_OPTIONS$|OPENCODE_CONFIG_CONTENT$)/i.test(name)) delete env[name]
}
const child = spawn(bun, ['--no-env-file', 'src/main.ts', ...args], {
  cwd: root,
  env,
  stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
  serialization: 'json',
})
let surface
child.on('message', async (message) => {
  if (message.type === 'authorization' && process.platform === 'win32')
    return handleAuthorization(child, message)
  if (message.type === 'window') {
    try {
      const { openWindow } = await import('./window.mjs')
      await openWindow(message, child)
    } catch {
      if (child.connected) child.send('window-unavailable', () => {})
    }
    return
  }
  if (message.type === 'start' && !surface) {
    surface = import('./surface.mjs').then((m) => m.connectSurface(child))
  }
  if (surface) {
    try {
      ;(await surface)(message)
    } catch {
      if (child.connected) child.send({ type: 'fallback' }, () => {})
    }
  }
})
// The terminal also sends Ctrl+C to Bun. Let it restore the screen before exiting.
process.on('SIGINT', () => {})
process.on('SIGTERM', () => child.kill('SIGTERM'))
child.once('error', (error) => {
  console.error(error.message)
  process.exitCode = 1
})
child.once('exit', (code) => {
  process.exitCode = code ?? 1
})
