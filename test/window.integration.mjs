// Windows smoke test. Use the real app, sandbox and OAuth challenge, but never
// visit the provider in the user's browser or log an authorization URL.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { resolve, join, dirname } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { openWindow } from '../bin/window.mjs'
import { handleAuthorization } from '../bin/authorization.mjs'

if (process.platform !== 'win32') {
  console.log('Windows only')
  process.exit(0)
}
const tmp = resolve('node_modules', '.temp')
mkdirSync(tmp, { recursive: true })
const home = mkdtempSync(join(tmp, 'bncf-window-'))
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) =>
    /^(SystemRoot|SystemDrive|os|windir|comspec|PATHEXT|appdata|LOCALAPPDATA|userdomain|username|ProgramFiles(?:\(x86\))?|temp|tmp|lang|computername|PROGRAMDATA|PROGRAMW6432)$/i.test(
      k,
    ),
  ),
)
env.PATH = [process.env.SystemRoot, join(process.env.SystemRoot, 'System32')].join(';')
for (const name of [
  'HOME',
  'USERPROFILE',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_CONFIG_HOME',
  'XDG_STATE_HOME',
  'BNCF_HOME',
])
  env[name] = home
const child = spawn(
  resolve('node_modules/bun/bin/bun.exe'),
  ['--no-env-file', 'src/main.ts', '--fullscreen', '--lang', 'es', '--cwd', home],
  {
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env,
    serialization: 'json',
    windowsHide: true,
  },
)
const exit = once(child, 'exit')
let app
try {
  const [meta] = await Promise.race([
    once(child, 'message'),
    exit.then(() => {
      throw Error('Startup failed')
    }),
  ])
  assert.equal(meta.type, 'window')
  let calls = 0
  child.on('message', (request) => {
    if (request.type !== 'authorization') return
    void handleAuthorization(child, request, async (url) => {
      if (new URL(url).hostname === 'auth.openai.com') calls++
      return calls > 1
    })
  })
  app = await openWindow(meta, child)
  const p = app.page
  p.setDefaultTimeout(16000)
  await p.waitForSelector('#startup:not([hidden])')
  await p.keyboard.press('r')
  await p.waitForSelector('#prompt:enabled')
  await p.waitForFunction(() => innerWidth === screen.width && innerHeight === screen.height)
  await p.locator('#billing').click()
  await p.locator('.choice', { hasText: 'Iniciar sesión con ChatGPT' }).first().click()
  await p.waitForSelector('.auth-status.neg')
  assert.equal(calls, 1)
  assert.ok(await p.locator('.manual-link input').isVisible())
  await p.keyboard.press('Enter')
  await p.waitForSelector('.auth-status:not(.neg):has-text("Esperando")')
  assert.equal(calls, 2)
  await p.locator('.auth a').click()
  for (let i = 0; calls < 3 && i < 50; i++) await wait(50)
  assert.equal(calls, 3)
  await p.locator('.auth button.muted').click()
  await p.locator('.auth a').waitFor({ state: 'hidden' })
  await p.keyboard.press('Escape')
  // Ctrl+C closes the entire browser on keydown. Sending keyup afterward
  // can race the expected close while Playwright is still dispatching it.
  await p.keyboard.down('Control')
  await p.keyboard.down('c')
  const [code] = await Promise.race([
    exit,
    wait(7000, null, { ref: false }).then(() => {
      throw Error('Close timed out')
    }),
  ])
  assert.equal(code, 0)
  console.log(
    'PASS full monitor, no installed OpenCode on PATH, OAuth IPC, manual fallback, Enter, click and Ctrl+C',
  )
} finally {
  await app?.close()
  if (child.exitCode === null) {
    child.kill()
    await exit
  }
  if (dirname(realpathSync(home)) === realpathSync(tmp))
    rmSync(home, { recursive: true, force: true, maxRetries: 4 })
}
