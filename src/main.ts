import { openAuthorization } from './engines/browser'
import { parseArgs } from 'node:util'
import { basename, resolve, join } from 'node:path'
import { homedir } from 'node:os'
import { realpathSync, statSync } from 'node:fs'
import { message, safeText, type Language } from './core/engine'
import { git, projectRoot, prepareStorage } from './storage/project'
import { linkedTrees } from './storage/worktrees'
import { observeRepositories } from './storage/repositories'
import { ProjectStore } from './storage/sqlite'
import { Application } from './core/application'
import { Workspace } from './core/workspace'
import { OpenCodeEngine } from './engines/opencode'
import { githubReviews } from './engines/github'
import { DemoEngine, demoModel, demoFiles, seedDemo } from './engines/demo'
import { version } from '../package.json'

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
      auto: { type: 'boolean' },
      'dangerously-skip-permissions': { type: 'boolean' },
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
  if (v.version) return console.log('bncf ' + version)
  if (v.lang && v.lang !== 'es' && v.lang !== 'en') throw Error('--lang es|en')
  if (v.mode !== undefined && !['agent', 'chat', 'auto'].includes(v.mode))
    throw Error('--mode agent|chat|auto')
  const auto = v.auto || v.mode === 'auto'
  const bypass = v['dangerously-skip-permissions']
  if ((bypass && auto) || ((bypass || v.auto) && v.mode === 'chat'))
    throw Error('Conflicting options. Choose --mode chat, --auto or --dangerously-skip-permissions.')
  const launchMode = bypass ? 'bypass' : auto ? 'auto' : 'agent'
  const lang: Language = v.lang === 'es' ? 'es' : 'en'
  const directory = resolve(process.env.BNCF_WORKDIR ?? process.cwd(), v.cwd ?? '.')
  const motion = !v['no-motion'] && !process.env.NO_MOTION
  if (v.help) {
    const { showHelp } = await import('./ui/help')
    return showHelp(directory, lang, motion, !!v.demo)
  }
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
  if (positionals.length) throw Error('bncf --help')
  const folder = realpathSync.native(directory)
  const root = projectRoot(folder)
  const files: string[] = []
  const options = { directory: folder, personalMcp, trustProject: false }
  const initialMode = v.mode === 'chat' ? 'ask' : undefined
  function prepare(workspaceApp: Workspace, demo: boolean) {
    files.splice(
      0,
      files.length,
      ...(demo
        ? demoFiles
        : git(folder, 'ls-files', '-z', '--cached')
            .split('\0')
            .filter((f) => f && safeText(f) === f)
            .slice(0, 5000)),
    )
    workspaceApp.observeProject((update) => observeRepositories(root, folder, update))
    if (initialMode && !demo) void workspaceApp.dispatch({ type: 'mode', value: initialMode })
    return workspaceApp
  }
  function create(demo: boolean) {
    const engine = demo ? new DemoEngine() : new OpenCodeEngine(options)
    const workspace = safeText(basename(root) || root)
    return new Workspace(
      engine,
      { workspace, branch: '', path: safeText(folder) },
      v.lang ? lang : undefined,
      v.model ?? (demo ? demoModel : undefined),
      new ProjectStore(root, engine.name),
      demo ? undefined : githubReviews(root),
      launchMode,
      demo ? undefined : linkedTrees(root, folder, () => options.trustProject),
    )
  }
  const initial = create(!!v.demo)
  let quit: () => void = () => void app.close().finally(() => process.exit(0))
  const app = new Application(
    initial,
    v.demo ? () => prepare(create(false), false) : undefined,
    v.web ? undefined : openAuthorization,
    {
      info: {
        directory: safeText(folder),
        root: safeText(root),
        branch: safeText(
          (
            git(root, 'symbolic-ref', '--short', '-q', 'HEAD') ||
            git(root, 'rev-parse', '--short', 'HEAD')
          ).trim(),
        ),
        preferTrust: !!v['trust-project'],
        phase: 'ask',
      },
      open: async (trusted) => {
        options.trustProject = trusted
        prepare(initial, !!v.demo)
        if (v.demo && !initial.restored) await seedDemo(initial)
        else await initial.start()
        if (v.demo && initialMode) await initial.dispatch({ type: 'mode', value: initialMode })
      },
      quit: () => {
        setTimeout(() => quit(), 150)
      },
    },
  )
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
    quit = () => void exit()
    return
  }
  const openAuth = () => void app.openAuth()
  const retryAuth = (message: unknown) => {
    if (message === 'open-auth') openAuth()
  }
  process.on('message', retryAuth)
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
  quit = exit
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
