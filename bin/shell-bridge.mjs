// Node hosts the native ConPTY/forkpty addon. Bun owns the lifetime of this
// bridge and never passes text from the conversation to its stdin.
import pty from 'node-pty'
import { createInterface } from 'node:readline'
const windows = process.platform === 'win32'
const shell = windows ? 'powershell.exe' : process.env.SHELL || '/bin/sh'
const term = pty.spawn(shell, windows ? ['-NoLogo', '-NoProfile'] : [], {
  name: 'xterm-256color',
  cols: 100,
  rows: 22,
  cwd: process.cwd(),
  env: { ...process.env, TERM: 'xterm-256color' },
})
let closed = false
term.onData((text) => {
  if (!process.stdout.write(text)) term.pause()
})
process.stdout.on('drain', () => {
  if (!closed) term.resume()
})
term.onExit(({ exitCode }) => {
  closed = true
  process.stdin.destroy()
  process.exitCode = exitCode
})
function close() {
  if (closed) return
  closed = true
  term.kill()
  setTimeout(() => process.exit(0), 1500).unref()
}
process.on('SIGTERM', close)
process.stdout.on('error', close)
const lines = createInterface({ input: process.stdin })
lines.on('close', close)
lines.on('line', (line) => {
  if (closed) return
  const input = JSON.parse(line)
  if (input.data) term.write(input.data)
  if (input.cols && input.rows) term.resize(input.cols, input.rows)
})
