import { openAuthorization } from './engines/browser'
import { parseArgs } from 'node:util'
import { basename, resolve, join } from 'node:path'
import { homedir } from 'node:os'
import { statSync } from 'node:fs'
import { message, safeText, type Language } from './core/engine'
import { git, projectRoot, prepareStorage } from './storage/project'
import { observeRepositories } from './storage/repositories'
import { ProjectStore } from './storage/sqlite'
import { Application } from './core/application'
import { Workspace } from './core/workspace'
import { OpenCodeEngine } from './engines/opencode'
import { githubReviews } from './engines/github'
import { DemoEngine, demoModel, demoFiles, seedDemo } from './engines/demo'

const help = `Binary Coffee CLI · bncf 0.1.0

  bncf [--cwd DIR] [--model provider/id] [--lang es|en]
  bncf login [provider [method]]
  bncf login chatgpt
  bncf login context7
  bncf --demo [--web]

  --terminal        Fill the current terminal tab (default)
  --inline          Require an existing terminal
  --fullscreen      Separate full-screen application window
  --web             Local UI on 127.0.0.1
  --native          Text-only OpenTUI (F2 in graphical terminals)
  --demo            Offline demo with simulated edits
  --lang en|es      Language of the interface and replies (default en)
  --mode agent|chat|plan   Set the mode of the active session
  --trust-project   Allow project OpenCode settings and MCP servers
  --no-motion       Disable animations
  --version         Print version

  Ctrl N   New session    Tab   Next tab    Ctrl W   Close tab
  Ctrl P   Commands    Shift Tab   Mode    Ctrl L   EN/ES
  Esc      Cancel      Ctrl C      Exit`

// The renderer owns the interactive window. Wait for it to close or fall back
// to the terminal when no browser can be started.
function waitForWindow(url: string, motion: boolean) {
  return new Promise<boolean>((resolve) => {
    const done = (opened: boolean) => {
      process.off('message', receive)
      process.off('disconnect', exit)
      process.off('SIGINT', exit)
      process.off('SIGTERM', exit)
      resolve(opened)
    }
    const exit = () => done(true)
    const receive = (message: unknown) => {
      if (message === 'window-exit') done(true)
      if (message === 'window-unavailable') done(false)
    }
    process.on('message', receive)
    process.once('disconnect', exit)
    process.once('SIGINT', exit)
    process.once('SIGTERM', exit)
    process.send?.({ type: 'window', url, motion })
  })
}

async function run() {
  const { values: v, positionals } = parseArgs({
    args: Bun.argv.slice(2),
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      lang: { type: 'string' },
      model: { type: 'string' },
      mode: { type: 'string' },
      demo: { type: 'boolean' },
      web: { type: 'boolean' },
      native: { type: 'boolean' },
      fullscreen: { type: 'boolean' },
      terminal: { type: 'boolean' },
      inline: { type: 'boolean' },
      cwd: { type: 'string' },
      'trust-project': { type: 'boolean' },
      'no-motion': { type: 'boolean' },
    },
  })
  if (v.help) return console.log(help)
  if (v.version) return console.log('bncf 0.1.0')
  if (v.lang && v.lang !== 'es' && v.lang !== 'en') throw Error('--lang es|en')
  if (v.mode !== undefined && !['agent', 'plan', 'chat'].includes(v.mode))
    throw Error('--mode agent|chat|plan')
  const lang: Language = v.lang === 'es' ? 'es' : 'en'
  const directory = resolve(process.env.BNCF_WORKDIR ?? process.cwd(), v.cwd ?? '.')
  if (!statSync(directory).isDirectory()) throw Error('--cwd DIR')
  const personalMcp = process.env.BNCF_HOME
    ? undefined
    : join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'opencode')
  const local = prepareStorage()
  if (local)
    console.error((lang === 'es' ? 'bncf · Datos locales en ' : 'bncf · Local data in ') + local)
  if (positionals[0] === 'login') {
    const { login } = await import('./engines/login')
    return login(directory, lang, positionals[1], positionals[2])
  }
  if (positionals.length) throw Error(help)
  const root = projectRoot(directory)
  const files: string[] = []
  const initialMode = v.mode === 'chat' ? 'ask' : v.mode
  function create(demo: boolean) {
    const engine = demo
      ? new DemoEngine()
      : new OpenCodeEngine({ directory, personalMcp, trustProject: v['trust-project'] })
    const workspace = safeText(basename(root) || root)
    files.splice(
      0,
      files.length,
      ...(demo
        ? demoFiles
        : git(directory, 'ls-files', '-z', '--cached')
            .split('\0')
            .filter((f) => f && safeText(f) === f)
            .slice(0, 5000)),
    )
    const store = new ProjectStore(root, engine.name)
    const workspaceApp = new Workspace(
      engine,
      { workspace, branch: '', path: safeText(directory) },
      v.lang ? lang : undefined,
      v.model ?? (demo ? demoModel : undefined),
      store,
      demo ? undefined : githubReviews(root),
    )
    workspaceApp.observeProject((update) => observeRepositories(root, directory, update))
    if (initialMode && !demo) void workspaceApp.dispatch({ type: 'mode', value: initialMode })
    return workspaceApp
  }
  const initial = create(!!v.demo)
  const app = new Application(
    initial,
    v.demo ? () => create(false) : undefined,
    v.web ? undefined : openAuthorization,
  )
  const motion = !v['no-motion'] && !process.env.NO_MOTION
  if (v.demo) {
    if (initial.restored) await app.start()
    else {
      await seedDemo(initial)
    }
    if (initialMode) await initial.dispatch({ type: 'mode', value: initialMode })
  }
  if (v.web) {
    const { serve } = await import('./web/server')
    const server = await serve(app, files, motion)
    console.log('Binary Coffee · ' + server.url + '\nCtrl+C · ' + (lang === 'es' ? 'Salir' : 'Exit'))
    const exit = async () => {
      server.stop()
      await app.close()
      process.exit(0)
    }
    process.once('SIGINT', exit)
    process.once('SIGTERM', exit)
    if (!v.demo) await app.start()
    return
  }
  const openAuth = () => void app.openAuth()
  const retryAuth = (message: unknown) => {
    if (message === 'open-auth') openAuth()
  }
  process.on('message', retryAuth)
  if (!v.demo) void app.start()
  if (!v.native && !v.terminal && !v.inline && v.fullscreen && process.send && process.connected) {
    const { serve } = await import('./web/server')
    const server = await serve(app, files, motion)
    const opened = await waitForWindow(server.url, motion)
    server.stop()
    if (opened) {
      process.off('message', retryAuth)
      await app.close()
      process.exit(0)
    }
    console.error(
      lang === 'es'
        ? 'No se pudo abrir la ventana. Iniciando en la terminal.'
        : 'Window unavailable. Starting in the terminal.',
    )
  }
  if (!process.stdout.isTTY || !process.stdin.isTTY) {
    await app.close()
    process.off('message', retryAuth)
    throw Error(
      lang === 'es'
        ? 'Se necesita una terminal interactiva o --web.'
        : 'Use an interactive terminal or --web.',
    )
  }
  const { createCliRenderer } = await import('@opentui/core')
  const { render } = await import('@opentui/solid')
  const { Display } = await import('./ui/display')
  const { supported, attachSurface } = await import('./ui/surface')
  const renderer = await createCliRenderer({
    exitOnCtrlC: false,
    screenMode: 'alternate-screen',
    useMouse: true,
    enableMouseMovement: false,
    backgroundColor: '#121514',
    consoleMode: 'disabled',
  })
  const exit = () => renderer.destroy()
  process.once('SIGTERM', exit)
  let server: Awaited<ReturnType<typeof import('./web/server').serve>> | undefined
  let surface: Awaited<ReturnType<typeof attachSurface>>
  let clamp = false
  let originalBackground: string | undefined
  // Windows Terminal paints padding and partial cells outside the Sixel
  // grid with its default background. Set only this tab's color and restore
  // the exact previous value when leaving the alternate screen.
  if (process.env.WT_SESSION && !process.env.SSH_CONNECTION) {
    const palette = await renderer.getPalette({ size: 1, timeout: 180 }).catch(() => undefined)
    const background = palette?.defaultBackground
    if (background && /^#[\da-f]{6}$/i.test(background)) {
      originalBackground = background
      process.stdout.write('\x1b]11;#121514\x1b\\')
    }
  }
  const restoreTerminal = () => {
    if (clamp) process.stdout.write('\x1b[?80l')
    clamp = false
  }
  try {
    if (!v.native && (await supported(renderer))) {
      const { serve } = await import('./web/server')
      server = await serve(app, files, motion)
      surface = await attachSurface(renderer, server.url, motion).catch(() => undefined)
      if (!surface) {
        server.stop()
        server = undefined
      }
    }
    // In Windows Terminal a full-height Sixel would advance the text cursor
    // below the screen, scrolling the bitmap one row away from its hit targets.
    if (surface && process.env.WT_SESSION && renderer.capabilities?.sixel) {
      clamp = true
      process.stdout.write('\x1b[?80h')
    }
    if (!renderer.isDestroyed)
      await render(
        () =>
          Display({
            app,
            files,
            motion,
            exit,
            surface,
            openAuth,
            stop: () => {
              restoreTerminal()
              server?.stop()
            },
          }),
        renderer,
      )
    await renderer.closed
  } finally {
    if (originalBackground) process.stdout.write('\x1b]11;' + originalBackground + '\x1b\\')
    restoreTerminal()
    process.off('message', retryAuth)
    surface?.bridge.close()
    server?.stop()
    renderer.destroy()
    await app.close()
  }
}

run().catch((error) => {
  console.error('bncf · ' + message(error))
  process.exitCode = 1
})
