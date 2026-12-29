import { identity } from '../core/identity'
import { continuityMenu, continuityTitles } from './continuity'
import { panels, menus, categories, expandWorkflow, builtin } from '../core/project-tools'
import { breakdown } from '../core/timing'
import {
  defaultEffort,
  keyOf,
  type Agent,
  type Connection,
  type Language,
  type RunMode,
  type Task,
  type Todo,
} from '../core/engine'
import { hasChatGPT, queueLimit, type State, type Turn, type Intervention } from '../core/session'
import { title, type TabAction, type Tabs } from '../core/workspace'
import { ago, groupOf, groupLabel, checkLabel } from '../core/review'

export const modes: RunMode[] = ['ask', 'agent', 'auto']
export function canSteer(s: State) {
  return !!s.canSteer && s.busy && (s.history.at(-1)?.interventions?.length ?? 0) < queueLimit
}
export function deliveryLabel(status: Intervention['status'], lang: Language) {
  const es = lang === 'es'
  return {
    pending: es ? 'Próximo paso' : 'Next step',
    delivered: es ? 'Recibido por el agente' : 'Delivered to agent',
    unconfirmed: es ? 'Entrega sin confirmar' : 'Delivery unconfirmed',
  }[status]
}
export function sessionCount(tabs: Tabs, lang: Language) {
  const open = tabs.open.length
  const closed = tabs.sessions.length - open
  if (lang === 'es')
    return (
      open +
      (open === 1 ? ' abierta' : ' abiertas') +
      (closed ? ' · ' + closed + (closed === 1 ? ' cerrada' : ' cerradas') : '')
    )
  return open + ' open' + (closed ? ' · ' + closed + ' closed' : '')
}
export const modeName = (mode: RunMode, lang: Language) =>
  ({
    ask: 'Chat',
    agent: lang === 'es' ? 'Agente' : 'Agent',
    auto: 'Auto',
    bypass: lang === 'es' ? 'Sin confirmación' : 'Bypass',
  })[mode]
// Automatic approvals require an explicit selection, never a stray Shift+Tab.
export const nextMode = (mode: RunMode): TabAction => ({
  type: 'mode',
  value: mode === 'ask' ? 'agent' : 'ask',
})
export const tr = (s: State) => (es: string, en: string) => (s.lang === 'es' ? es : en)
export function approvalLabel(s: State) {
  const t = tr(s)
  return {
    ask: t('Solo chat', 'Chat only'),
    agent: t('Pedir permiso', 'Ask first'),
    auto: t('Auto · proyecto', 'Auto · project'),
    bypass: t('⚠ Sin confirmación', '⚠ Bypass permissions'),
  }[s.mode]
}
export const effortLabel = (s: State) =>
  s.effort ?? defaultEffort(s.model) ?? (s.model?.efforts?.length ? 'Auto' : '—')
export const percent = (s: State) =>
  s.model?.context ? Math.min(100, Math.round((s.tokens * 100) / s.model.context)) : 0
export const short = (n: number) => (n >= 1000 ? Math.round(n / 100) / 10 + 'k' : String(n))

export function agentLabel(s: State, agent?: Agent) {
  if (!agent) return '—'
  if (agent.id === 'build') return tr(s)('Desarrollador', 'Developer')
  if (agent.id === 'review' && agent.name === 'Reviewer') return tr(s)('Revisor', 'Reviewer')
  return agent.name
}
export function statusLabel(s: State, status: string) {
  const t = tr(s)
  switch (status) {
    case 'connected':
      return t('Activo', 'Active')
    case 'pending':
      return t('Conectando…', 'Connecting…')
    case 'disconnecting':
      return t('Desconectando…', 'Disconnecting…')
    case 'disabled':
      return t('Inactivo', 'Disabled')
    case 'needs_auth':
      return t('Requiere acceso', 'Sign in required')
    case 'running':
      return t('En curso', 'Running')
    case 'failed':
      return t('Falló', 'Failed')
    case 'done':
      return t('Completada', 'Done')
    default:
      return status
  }
}
export function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return seconds < 60 ? seconds + 's' : Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's'
}
export function taskName(task: Task) {
  if (!task.server) return task.name
  const name = task.name
    .replace(/^mcp__/, '')
    .slice(task.server.length)
    .replace(/^_+/, '')
  return 'MCP · ' + task.server + ' / ' + (name || task.name)
}
// Shorten project paths for display while retaining the original tool detail.
export function taskDetail(task: Task, root?: string) {
  const value = task.detail
  if (
    !root ||
    !value ||
    task.server ||
    !['read', 'write', 'edit', 'list', 'glob', 'grep'].includes(task.name)
  )
    return value
  const windows = /^[a-z]:[\\/]|^\\\\/i.test(root)
  const normalize = (path: string) => (windows ? path.replaceAll('\\', '/').toLowerCase() : path)
  const prefix = normalize(root).replace(/\/+$/, '') + '/'
  return normalize(value).startsWith(prefix) ? value.slice(prefix.length) || '.' : value
}
// Match built-in tools only. Integrations and custom tools keep their names.
const toolIcons = new Map<string, [string, string]>([
  ['read', ['read-book', '◫']],
  ['write', ['file-add', '⊞']],
  ['create', ['file-add', '⊞']],
  ['edit', ['edit-pen', '✎']],
  ['multiedit', ['edit-pen', '✎']],
  ['patch', ['edit-pen', '✎']],
  ['apply_patch', ['edit-pen', '✎']],
  ['list', ['folder', '▤']],
  ['glob', ['search', '⌕']],
  ['grep', ['search', '⌕']],
  ['shell', ['terminal', '>_']],
  ['powershell', ['terminal', '>_']],
  ['bash', ['terminal', '>_']],
  ['execute', ['terminal', '>_']],
  ['todowrite', ['check-list', '☑']],
  ['tests', ['check-list', '☑']],
  ['todoread', ['check-list', '☑']],
  ['question', ['ask-tool', '?']],
  ['skill', ['skill-tool', '◇']],
])
export function toolIcon(task: Task) {
  const icon = !task.server && toolIcons.get(task.name)
  if (icon) return { symbol: icon[0], text: icon[1] }
}
export function waitingForApproval(s: State, task: Task) {
  return (
    task.status === 'running' &&
    s.permissions.some((request) =>
      request.taskID ? task.id === request.taskID : request.action === task.name,
    )
  )
}
export function taskStatus(s: State, task: Task) {
  const t = tr(s)
  if (task.status === 'failed' && task.exitCode !== undefined) {
    const exit = t('Salida ', 'Exit ') + task.exitCode
    return task.issue === 'access'
      ? t('Acceso denegado por el sistema', 'System access denied') + ' · ' + exit
      : exit
  }
  if (task.status === 'failed' && task.issue)
    return {
      access: t('Acceso denegado por el sistema', 'System access denied'),
      quota: t('Cuota agotada', 'Quota exceeded'),
      auth: t('Requiere acceso', 'Sign in required'),
      rejected: t('Rechazada', 'Rejected'),
      timeout: t('Tiempo agotado', 'Timed out'),
    }[task.issue]
  return waitingForApproval(s, task)
    ? tr(s)('Esperando permiso', 'Waiting for approval')
    : statusLabel(s, task.status)
}
export const todoMark = { pending: '○', in_progress: '◉', completed: '✓', cancelled: '–' }
export function todoCount(items: Todo[]) {
  return (
    items.filter((x) => x.status === 'completed').length +
    '/' +
    items.filter((x) => x.status !== 'cancelled').length
  )
}
export function activityModel(turn: Turn) {
  return turn.mode === 'agent' || (!turn.mode && turn.tasks.length > 0)
}
export function taskTime(task: Task, now = Date.now()) {
  const elapsed =
    task.elapsedMs ?? (task.status === 'running' && task.startedAt ? now - task.startedAt : undefined)
  if (elapsed === undefined) return ''
  return elapsed < 10000 ? (Math.max(0, elapsed) / 1000).toFixed(1) + 's' : duration(elapsed)
}

export function activityHeading(tasks: Task[], lang: Language) {
  const name = tasks[0]?.todoTitle
  const named = !!name && tasks.every((task) => task.todoTitle === name)
  const total = tasks.length
  const unit = lang === 'es' ? (total === 1 ? 'acción' : 'acciones') : total === 1 ? 'action' : 'actions'
  return {
    named,
    title: named ? name : lang === 'es' ? 'Actividad' : 'Activity',
    count: named ? total + ' ' + unit : String(total),
  }
}

// A progress update can end by announcing the same action again. Only trim
// that last sentence when its verb and a specific target were already named.
function progressText(text: string, plans: Map<string, Set<string>>) {
  if (/[\r\n?!]|\x60\x60|\b(if|unless|but|except|si|pero|salvo)\b/i.test(text)) return text
  const intent =
    /(?:^|(?<=[.])\s+)(?:(?:next|now|then|ahora|luego|después),?\s+)?(?:i(?:['’]ll| will)|voy a)\s+([\p{L}]+)\s+(.+)$/iu.exec(
      text,
    )
  if (!intent || /[.]\s/.test(intent[2]!)) return text
  const verb = intent[1]!.toLowerCase()
  const targets = intent[2]!.match(/\x60[^\x60]+\x60|\b\d+(?:\.\d+)?\b|\b[A-Z][a-z]{3,}\b/gu) ?? []
  const known = plans.get(verb)
  if (known && targets.length && targets.every((target) => known.has(target)))
    return text.slice(0, intent.index)
  plans.set(verb, new Set(targets))
  return text
}

// Offset and task boundaries keep the original Markdown intact for copying.
// A change of active todo can split a run even without intervening prose.
export function turnParts(turn: Turn) {
  const parts: (string | Task[] | Intervention)[] = []
  let cursor = 0
  let previous = ''
  const plans = new Map<string, Set<string>>()
  // Use both offsets. Several tools and a new instruction can arrive with
  // no intervening text, and the text around a delivery is separate Markdown.
  const notes = turn.interventions ?? []
  let next = 0
  for (let i = 0; i <= turn.tasks.length; i++) {
    while (next < notes.length && (notes[next]!.taskCount ?? turn.tasks.length) <= i) {
      const note = notes[next++]!
      const end = Math.max(cursor, Math.min(note.offset ?? turn.text.length, turn.text.length))
      if (cursor < end) parts.push(turn.text.slice(cursor, end))
      parts.push({ ...note })
      previous = ''
      plans.clear()
      cursor = end
    }
    const task = turn.tasks[i]
    if (!task) break
    const offset = Math.max(cursor, Math.min(task.offset ?? turn.text.length, turn.text.length))
    if (offset > cursor) {
      const text = turn.text.slice(cursor, offset)
      // Fold repeated progress between tools, leaving the stored transcript
      // and final answer intact.
      const paragraph = text.trim()
      const repeated =
        previous === paragraph && !paragraph.includes('\n\n') && !paragraph.includes('```')
      if (paragraph && !repeated) {
        const visible = progressText(paragraph, plans)
        if (visible) parts.push(visible === paragraph ? text : visible)
      }
      if (paragraph) previous = paragraph
    }
    const last = parts.at(-1)
    if (Array.isArray(last) && last[0]?.todoTitle === task.todoTitle) last.push(task)
    else parts.push([task])
    cursor = offset
  }
  if (cursor < turn.text.length) parts.push(turn.text.slice(cursor))
  return parts
}
export function activity(s: State, now = Date.now()) {
  const t = tr(s)
  const turn = s.history.at(-1)
  const tasks = turn?.tasks ?? []
  const running = tasks.find((x) => x.status === 'running')
  const tool =
    !s.permissions.length && !s.questions.length && running && toolIcon(running) ? running : undefined
  const label = s.permissions.length
    ? t('Esperando permiso', 'Waiting for approval')
    : s.questions.length
      ? t('Esperando tu respuesta', 'Waiting for your answer')
      : running
        ? t('Ejecutando', 'Running')
        : s.thinking
          ? t('Pensando', 'Thinking')
          : tasks.length && (!turn?.text || tasks.at(-1)?.offset === turn.text.length)
            ? t('Esperando al modelo', 'Waiting for model')
            : turn?.text
              ? t('Escribiendo', 'Writing')
              : t('Preparando', 'Brewing')
  const info = [
    running && !tool && taskName(running),
    tasks.length ? tasks.filter((x) => x.status !== 'running').length + '/' + tasks.length : '',
    duration(now - (s.startedAt ?? now)),
    turn?.outputTokens ? '↓ ' + short(turn.outputTokens) + ' tokens' : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return { label, info, tool }
}

export function accountLabel(s: State) {
  return s.model?.provider === 'openai' && hasChatGPT(s)
    ? 'ChatGPT'
    : (s.model?.label ?? tr(s)('Conectar', 'Connect'))
}
export function subscriptionStatus(s: State) {
  if (!hasChatGPT(s)) return ''
  const n = s.models.filter((m) => m.provider === 'openai').length
  return tr(s)(`ChatGPT conectado · ${n} modelos`, `ChatGPT connected · ${n} models`)
}
export type Menu = (typeof menus)[number] | 'delete' | 'restore'
export const isMenu = (key: string): key is Menu => menus.some((name) => name === key)

export function welcomeTools(t: ReturnType<typeof tr>) {
  return [
    ['models', 'icon-custom', t('Modelos', 'Models'), '⬡'],
    ['connect', 'connect-tool', t('Conexiones', 'Connections'), '⚯'],
    ['agents', 'agent-tool', t('Agentes', 'Agents'), '♙'],
    ['skills', 'skill-tool', t('Habilidades', 'Skills'), '✧'],
    ['mcp', 'mcp-tool', 'Model Context Protocol', '⚙'],
  ] as const
}

export function panelTitles(t: ReturnType<typeof tr>) {
  return {
    explorer: t('Explorador de archivos', 'File explorer'),
    editor: t('Editor de código', 'Code editor'),
    issues: t('Tareas externas', 'Issue tracker'),
    impact: t('Análisis de impacto', 'Impact analysis'),
    usage: t('Consumo y costes', 'Usage and costs'),
    notifications: t('Notificaciones de escritorio', 'Desktop notifications'),
    workspace: t('Espacio multirrepositorio', 'Multi-repository workspace'),
    docs: t('Generar documentación', 'Generate documentation'),
    visual: t('Regresión visual', 'Visual regression'),
    compare: t('Comparación de modelos', 'Model comparison'),
    architect: t('Agente arquitecto', 'Architecture review'),
    maintenance: t('Mantenimiento continuo', 'Continuous maintenance'),
    replay: t('Reproducción y bifurcaciones', 'Replay and branch'),
    mobile: t('Control desde el móvil', 'Mobile control'),
    sandbox: t('Contenedor desechable', 'Disposable container'),
    kanban: t('Tablero de agentes', 'Agent board'),
    evaluate: t('Evaluación de la solución', 'Solution evaluation'),
    github: t('GitHub y conflictos', 'GitHub and conflicts'),
    memory: t('Memoria del proyecto', 'Project memory'),
    terminal: t('Terminal de la sesión', 'Session terminal'),
    router: t('Selector inteligente de modelos', 'Smart model selection'),
    preview: t('Vista previa de aplicaciones', 'App preview'),
    workflows: t('Flujos personalizados', 'Custom workflows'),
    schedule: t('Tareas programadas', 'Scheduled tasks'),
  }
}
export function commandWithArgs(s: State, query: string) {
  const name = /^\/?([\w-]+)\s+\S/.exec(query)?.[1]
  return (
    !!name &&
    (['team', 'workflows', 'schedule', 'memory', 'index', 'debug'].includes(name) ||
      s.options?.workflows.some((w) => w.name === name))
  )
}

export interface Choice {
  name: string
  note?: string
  icon?: string
  active?: boolean
  command?: string
  action?: TabAction
  insert?: string
  copyPath?: string
  restore?: string
  toggle?: boolean
  methods?: Connection[]
}

// One segment per sign-in type. A separate control cycles through alternate
// OAuth flows without putting legacy methods between subscription and API key.
export function authOptions(s: State, item: Choice) {
  const methods = item.methods ?? []
  const action = item.action
  if (methods.length < 2 || action?.type !== 'auth') return []
  const t = tr(s)
  const oauth = methods.filter((c) => c.kind === 'oauth')
  const key = methods.find((c) => c.kind === 'key')
  const index = oauth.findIndex((c) => c.id === action.id)
  const current = oauth[Math.max(0, index)]
  const options = []
  if (current)
    options.push({
      method: current,
      selected: index >= 0,
      label: t('Suscripción', 'Subscription'),
      title: current.method,
    })
  if (key)
    options.push({
      method: key,
      selected: key.id === action.id,
      label: t('Clave API', 'API key'),
      title: t('Clave API', 'API key'),
    })
  if (index >= 0 && oauth.length > 1) {
    const next = oauth[(index + 1) % oauth.length]!
    options.push({
      method: next,
      selected: false,
      label: '↻',
      alternate: true,
      title: t('Otro método de acceso · ', 'Other sign-in method · ') + next.method,
    })
  }
  return options
}

export function nextMethod(item: Choice | undefined, direction: number) {
  const action = item?.action
  const methods = item?.methods
  if (!methods || methods.length < 2 || action?.type !== 'auth') return
  const i = methods.findIndex((c) => c.id === action.id)
  return (
    methods.find((c) => c.kind !== methods[i]?.kind) ??
    methods[(i + direction + methods.length) % methods.length]
  )
}

export function menu(
  s: State & Partial<Tabs>,
  view: Menu,
  files: string[] = [],
  target?: string,
  authSelection?: ReadonlyMap<string, string>,
) {
  const t = tr(s)
  const titles = {
    ...panelTitles(t),
    ...continuityTitles(t),
    sessions: t('Sesiones', 'Sessions'),
    delete: t('¿Eliminar esta sesión?', 'Delete this session?'),
    repos: t('Repositorios y ramas', 'Repositories and branches'),
    commands: t('Comandos', 'Commands'),
    timings: t('Tiempos por turno', 'Turn timings'),
    checkpoints: t('Puntos de restauración', 'Checkpoints'),
    worktree: t('Sesiones aisladas con Git', 'Git worktree sessions'),
    team: t('Equipo de agentes', 'Agent team'),
    verify: t('Pruebas y revisión', 'Tests and review'),
    settings: t('Herramientas del proyecto', 'Project tools'),
    restore: t('¿Deshacer esta edición?', 'Undo this edit?'),
    models: t('Modelos', 'Models'),
    effort: t('Esfuerzo del modelo', 'Model effort'),
    agents: t('Agentes', 'Agents'),
    mode: t('Modo', 'Mode'),
    skills: t('Habilidades', 'Skills'),
    mcp: 'Model Context Protocol',
    connect: t('Conexiones', 'Connections'),
    files: t('Archivos', 'Files'),
    permissions: t('Permisos', 'Permissions'),
  }
  const choices: Choice[] = []
  let hint = ''
  switch (view) {
    case 'commands':
      for (const [key, description] of Object.entries({
        models: t('Modelo y conexión', 'Model and connection'),
        effort: titles.effort + ' · ' + effortLabel(s),
        connect: t('Conectar un proveedor', 'Connect a provider'),
        new: t('Nueva sesión', 'New session'),
        sessions: titles.sessions,
        close: t('Cerrar pestaña', 'Close tab'),
        agents: t('Perfiles del agente', 'Agent profiles'),
        mode: t('Chat, Agente o Auto', 'Chat, Agent or Auto'),
        repos: titles.repos,
        timings: titles.timings,
        checkpoints: titles.checkpoints,
        worktree: titles.worktree,
        team: titles.team,
        verify: titles.verify,
        settings: titles.settings,
        ...(s.options ? panelTitles(t) : {}),
        ...(s.options ? continuityTitles(t) : { resume: titles.resume, compact: titles.compact }),
        diff: t('Mostrar u ocultar cambios', 'Toggle changes'),
        skills: t('Acciones reutilizables', 'Reusable actions'),
        mcp: t('Gestionar servidores MCP', 'Manage MCP servers'),
        files: titles.files,
        permissions: titles.permissions,
        language: t('Cambiar a inglés', 'Switch to Spanish'),
        theme: t('Tema claro u oscuro', 'Switch theme'),
        panel: t('Panel de sesión', 'Session panel'),
      }))
        choices.push({ name: '/' + key, note: description, command: key })
      for (const w of s.options?.workflows ?? [])
        choices.push({ name: '/' + w.name, note: w.prompt.slice(0, 100), insert: '/' + w.name + ' ' })
      for (const mode of modes)
        choices.push({
          name: '/' + (mode === 'ask' ? 'chat' : mode),
          note: titles.mode + ' · ' + modeName(mode, s.lang),
          action: { type: 'mode', value: mode },
        })
      break
    case 'settings': {
      hint = s.path ?? s.workspace
      for (const name of ['timings', 'checkpoints', 'worktree', 'team', 'verify'] as const)
        choices.push({ name: titles[name], note: '/' + name, command: name })
      if (s.options) {
        for (const [name, label] of Object.entries(continuityTitles(t)))
          choices.push({ name: label, note: '/' + name, command: name })
        for (const name of panels) choices.push({ name: titles[name], note: '/' + name, command: name })
      }
      break
    }
    case 'index':
    case 'rules':
    case 'changes':
    case 'debug':
    case 'resume':
    case 'compact':
    case 'fallback':
      hint = continuityMenu(s, view, choices)
      break
    case 'compare':
    case 'architect':
    case 'maintenance':
    case 'replay':
    case 'mobile':
    case 'sandbox':
    case 'kanban':
    case 'evaluate':
    case 'explorer':
    case 'editor':
    case 'impact':
    case 'issues':
    case 'usage':
    case 'notifications':
    case 'workspace':
    case 'docs':
    case 'visual':
    case 'github':
    case 'preview':
      hint = t('Abre la vista gráfica o bncf --web.', 'Open the graphical view or bncf --web.')
      break
    case 'terminal':
      for (const line of [...(s.consoleRecords ?? [])].reverse())
        choices.push({ name: line.command, note: line.output ?? '…' })
      break
    case 'memory':
    case 'workflows':
    case 'schedule':
    case 'router': {
      const opts = s.options
      if (!opts) break
      const remove = t('Eliminar', 'Delete')
      if (view === 'memory') {
        for (const kind of categories)
          choices.push({ name: '+ ' + kind, insert: '/memory ' + kind + ' ' })
        opts.memory.forEach((m, i) =>
          choices.push({
            name: remove + ' · ' + m.kind,
            note: m.text,
            action: {
              type: 'configure',
              options: { ...opts, memory: opts.memory.filter((_, j) => j !== i) },
            },
          }),
        )
      }
      if (view === 'workflows') {
        choices.push({
          name: '+ /workflows ' + t('nombre instrucciones', 'name instructions'),
          insert: '/workflows ',
        })
        for (const w of opts.workflows) {
          choices.push({ name: '/' + w.name, note: w.prompt, insert: '/' + w.name + ' ' })
          choices.push({
            name: remove + ' /' + w.name,
            action: {
              type: 'configure',
              options: { ...opts, workflows: opts.workflows.filter((other) => other !== w) },
            },
          })
        }
      }
      if (view === 'schedule') {
        choices.push({
          name: '+ /schedule ' + t('minutos instrucciones', 'minutes instructions'),
          insert: '/schedule ',
        })
        for (const item of opts.schedules) {
          const id = item.id
          const on = !!s.jobs?.[id]?.next
          choices.push({
            name: (on ? t('Pausar', 'Pause') : t('Iniciar', 'Start')) + ' · ' + item.minutes + ' min',
            note: item.prompt,
            action: { type: 'schedule', id, action: on ? 'pause' : 'start' },
          })
          choices.push({
            name: t('Ejecutar', 'Run'),
            note: item.prompt,
            action: { type: 'schedule', id, action: 'run' },
          })
          choices.push({
            name: remove,
            note: item.prompt,
            action: {
              type: 'configure',
              options: { ...opts, schedules: opts.schedules.filter((w) => w.id !== id) },
            },
          })
        }
      }
      if (view === 'router' && s.model) {
        const deep = keyOf(s.model)
        hint =
          t(
            'Elige el modelo rápido. Para tareas complejas se usará ',
            'Choose the fast model. Complex tasks use ',
          ) + deep
        choices.push({
          name: t('Manual', 'Manual'),
          active: !opts.routing,
          action: { type: 'configure', options: { ...opts, routing: undefined } },
        })
        for (const m of s.models)
          choices.push({
            name: keyOf(m),
            active: opts.routing?.fast === keyOf(m),
            action: {
              type: 'configure',
              options: { ...opts, routing: { fast: keyOf(m), deep, priority: 'balanced' } },
            },
          })
      }
      break
    }
    case 'verify': {
      if (!s.canVerify || s.mode === 'ask' || s.busy) {
        hint = s.busy
          ? t('Espera a que termine el turno.', 'Wait for the current turn to finish.')
          : t('Usa Agente o Auto en una carpeta de confianza.', 'Use Agent or Auto in a trusted folder.')
        break
      }
      hint = t(
        'Solo en esta sesión. Auto pide permiso antes de ejecutar comandos. La revisión usa el modelo actual.',
        'This session only. Auto asks before running commands. Review uses your current model.',
      )
      const options = {
        off: t('Desactivado', 'Off'),
        tests: t('Pruebas relacionadas', 'Related tests'),
        fix: t('Pruebas con una corrección automática', 'Tests with one automatic fix'),
        review: t('Revisión de código', 'Code review'),
        both: t('Pruebas y revisión', 'Tests and review'),
      }
      for (const value of ['off', 'tests', 'fix', 'review', 'both'] as const)
        choices.push({
          name: options[value],
          note:
            value === 'off'
              ? t('Solo manual', 'Manual only')
              : value === 'fix'
                ? t(
                    'Un intento del agente si falla la prueba. Conserva los permisos.',
                    'One agent retry on failure. Permissions still apply.',
                  )
                : t('Al terminar un turno con cambios', 'After each turn with edits'),
          active: (s.verification ?? 'off') === value,
          action: { type: 'verification', value },
        })
      if (s.options) choices.push({ name: titles.debug, note: '/debug', command: 'debug' })
      if (s.changes.length) {
        for (const value of ['tests', 'review', 'both'] as const)
          choices.push({
            name: t('Ahora', 'Run now') + ' · ' + options[value],
            note: t('Archivos de Cambios', 'Files in Changes') + ' · ' + s.changes.length,
            action: { type: 'verify', value },
          })
        const failed = s.history
          .at(-1)
          ?.tasks.find((task) => task.localCheck && task.status === 'failed' && task.exitCode)
        if (failed)
          choices.push({
            name: t('Pedir una corrección', 'Ask for a fix'),
            note: failed.detail,
            insert:
              t(
                'Investiga el fallo y corrige la causa sin debilitar las pruebas. Comando fallido',
                'Find and fix the cause without weakening the tests. Failed command',
              ) +
              ' · ' +
              failed.detail,
          })
      }
      break
    }
    case 'team': {
      hint = t(
        'Dos ramas desde HEAD para código y pruebas. Un tercer agente revisa ambos parches en Chat. Usa el modelo seleccionado.',
        'Two branches from HEAD for code and tests. A third agent reviews both patches in Chat. Uses your selected model.',
      )
      if (s.canIsolate && !s.creatingTree && !s.busy && s.mode !== 'ask')
        choices.push({
          name: t('Asignar objetivo', 'Assign goal'),
          note: '/team ' + t('objetivo · tres sesiones', 'goal · three sessions'),
          insert: '/team ',
        })
      else if (!s.canIsolate || s.mode === 'ask')
        hint = t(
          'Selecciona Agente o Auto en un repositorio Git de confianza.',
          'Choose Agent or Auto in a trusted Git repository.',
        )
      for (const tab of [...(s.sessions ?? [])].reverse())
        if (tab.assignment && ['implementation', 'tests', 'review'].includes(tab.assignment.role))
          choices.push({
            name: tab.title,
            note: [
              tab.assignment.group.slice(0, 6),
              tab.status,
              tab.tree ? 'bncf/' + tab.tree : 'Chat',
            ].join(' · '),
            active: tab.id === s.active,
            action: { type: 'select', id: tab.id },
          })
      break
    }
    case 'worktree': {
      hint = s.creatingTree
        ? t('Creando copia de trabajo…', 'Creating worktree…')
        : s.canIsolate
          ? t(
              'Parte de HEAD sin cambios locales. Al eliminar la sesión conservas la carpeta y la rama.',
              'Starts at HEAD without local edits. Deleting the session keeps its directory and branch.',
            )
          : t(
              'Abre un repositorio Git de confianza con al menos un commit.',
              'Open a trusted Git repository with at least one commit.',
            )
      if (s.canIsolate && !s.creatingTree)
        choices.push({
          name: t('Crear sesión aislada', 'Create isolated session'),
          note: 'git worktree add · HEAD → bncf/…',
          action: { type: 'worktree', confirmed: true },
        })
      for (const tab of s.sessions ?? [])
        if (tab.tree)
          choices.push({
            name: title(tab, s.lang),
            note: 'bncf/' + tab.tree,
            active: s.active === tab.id,
            action: { type: 'select', id: tab.id },
          })
      break
    }
    case 'checkpoints': {
      const locked = s.sessions?.some((x) => x.locked)
      hint = locked
        ? t('Espera a que terminen las tareas.', 'Wait for running tasks to finish.')
        : t(
            'Selecciona una edición para deshacerla. Se protegen las ediciones posteriores.',
            'Choose an edit to undo. Later edits are protected.',
          )
      for (const turn of [...s.history].reverse()) {
        for (const point of [...(turn.checkpoints ?? [])].reverse()) {
          choices.push({
            name: point.file,
            note:
              (point.undone
                ? t('Restaurado', 'Restored')
                : point.before === null
                  ? t('Creación', 'Created')
                  : t('Edición', 'Edited')) +
              ' · ' +
              turn.prompt.slice(0, 60),
            restore: point.undone || locked ? undefined : point.id,
          })
        }
      }
      if (!choices.length)
        hint = t('Sin ediciones verificadas en esta sesión.', 'No verified edits in this session.')
      break
    }
    case 'restore': {
      const point = s.history.flatMap((x) => x.checkpoints ?? []).find((x) => x.id === target)
      choices.push({ name: t('Cancelar', 'Cancel') })
      if (!point || point.undone) break
      hint = point.file
      choices.push({
        name:
          point.before === null
            ? t('Eliminar archivo creado', 'Remove created file')
            : t('Restaurar versión anterior', 'Restore previous version'),
        note: t('Solo si el contenido sigue intacto.', 'Only if the contents still match.'),
        action: { type: 'restore', id: point.id, confirmed: true },
      })
      break
    }
    case 'timings': {
      const format = (ms: number) =>
        ms < 1000 ? Math.round(ms) + ' ms' : ms < 60000 ? (ms / 1000).toFixed(1) + 's' : duration(ms)
      hint = t(
        'Motor incluye modelo, red y preparación. Las herramientas paralelas cuentan una vez.',
        'Engine includes model, network and setup. Parallel tools count once.',
      )
      for (const turn of [...s.history].reverse()) {
        const time = turn.timing
        if (!time || (!time.end && turn.interrupted)) continue
        const { engine, tools, waiting } = breakdown(time)
        choices.push({
          name: format(engine + tools + waiting) + ' · ' + turn.prompt.slice(0, 68),
          note: [
            t('Motor ', 'Engine ') + format(engine),
            t('Herramientas ', 'Tools ') + format(tools),
            t('Espera ', 'Waiting ') + format(waiting),
            time.first !== undefined ? t('Primer evento ', 'First event ') + format(time.first) : '',
          ]
            .filter(Boolean)
            .join(' · '),
        })
      }
      if (!choices.length)
        hint = t(
          'Envía un mensaje para medir el primer turno.',
          'Send a message to time the first turn.',
        )
      break
    }
    case 'delete': {
      const entry = s.sessions?.find((item) => item.id === target)
      choices.push({
        name: t('Cancelar', 'Cancel'),
        note: t('Conservar la sesión', 'Keep this session'),
      })
      if (!entry) break
      hint = title(entry, s.lang)
      if (entry.locked)
        hint += t(
          ' · Espera a que termine o cancela la ejecución.',
          ' · Wait for the session to finish or cancel the run.',
        )
      else
        choices.push({
          name: t('Eliminar sesión', 'Delete session'),
          note: t(
            'Elimina el historial y el borrador. Conserva tus archivos.',
            'Permanently remove history and draft. Project files stay unchanged.',
          ),
          action: { type: 'delete', id: entry.id, confirmed: true },
        })
      break
    }
    case 'effort': {
      const levels = s.model?.efforts ?? []
      if (!s.model) {
        hint = t('Elige un modelo primero.', 'Select a model first.')
        choices.push({ name: '/models', command: 'models' })
        break
      }
      hint =
        s.model.id +
        (levels.length ? '' : t(' · Sin niveles configurables.', ' · No configurable levels.'))
      const base = defaultEffort(s.model)
      if (!levels.length) choices.push({ name: '/models', command: 'models' })
      else if (!base)
        choices.push({
          name: 'Auto',
          note: t('Usar el ajuste del proveedor', 'Use the provider default'),
          active: !s.effort,
          action: { type: 'effort', value: 'default' },
        })
      for (const value of levels)
        choices.push({
          name: value,
          note: value === base ? t('Predeterminado', 'Default') : undefined,
          active: (s.effort ?? base) === value,
          action: { type: 'effort', value },
        })
      break
    }
    case 'repos':
      hint = t('Selecciona un repositorio para copiar su ruta.', 'Select a repository to copy its path.')
      for (const repo of s.repositories ?? [])
        choices.push({
          name: repo.name + '  ·  ' + repo.branch,
          note: repo.displayPath ?? repo.path,
          copyPath: repo.path,
        })
      if (!choices.length) {
        hint = t('No se encontró Git en esta carpeta.', 'No Git repository in this folder.')
        if (s.path) choices.push({ name: s.workspace, note: s.path, copyPath: s.path })
      }
      break
    case 'sessions':
      for (const entry of s.sessions ?? [])
        choices.push({
          name: title(entry, s.lang),
          note: [
            groupLabel(groupOf(entry), s.lang),
            ago(entry.updatedAt),
            ...(entry.pulls ?? []).map((p) => '#' + p.number + ' ' + checkLabel(p.checks, s.lang)),
            entry.summary ?? entry.model?.id,
          ]
            .filter(Boolean)
            .join(' · '),
          icon: entry.model?.icon,
          active: s.active === entry.id,
          action: { type: 'select', id: entry.id },
        })
      break
    case 'models':
      if (s.loading) hint = t('Cargando modelos…', 'Loading models…')
      else if (hasChatGPT(s)) hint = subscriptionStatus(s)
      else if (s.connected) hint = t('Conexión guardada · ', 'Connection saved · ') + s.connected
      // A selectable row works with both the pointer and the filter's Enter key.
      if (s.engine !== 'Demo' || s.canActivate)
        choices.push({
          name: t('Conectar cuenta', 'Connect account'),
          note: t('/connect · Suscripción o clave API', '/connect · Subscription or API key'),
          icon: 'brand',
          command: 'connect',
        })
      const subscribed = hasChatGPT(s)
      const models = subscribed
        ? s.models
            .slice()
            .sort((a, b) => Number(b.provider === 'openai') - Number(a.provider === 'openai'))
        : s.models
      for (const m of models)
        choices.push({
          name: m.id,
          note:
            (subscribed && m.provider === 'openai' ? 'ChatGPT' : m.label) +
            ' · ' +
            m.provider +
            (m.context ? ' · ' + short(m.context) + ' tokens' : ''),
          icon: m.icon,
          active: !!s.model && keyOf(s.model) === keyOf(m),
          action: { type: 'model', value: keyOf(m) },
        })
      break
    case 'agents':
      for (const a of s.agents)
        choices.push({
          name: agentLabel(s, a),
          note:
            a.id === 'build'
              ? t('Programación y herramientas', 'Coding and tools')
              : a.description === 'Code review'
                ? t('Revisión de código', 'Code review')
                : a.description || a.id,
          active: a.id === s.agent?.id,
          action: { type: 'agent', value: a.id },
        })
      break
    case 'permissions':
    case 'mode': {
      const available: RunMode[] = view === 'permissions' ? ['agent', 'auto'] : [...modes]
      if (s.canBypass) available.push('bypass')
      for (const mode of available)
        choices.push({
          name:
            view === 'permissions' && mode === 'agent'
              ? t('Pedir permiso', 'Ask first')
              : modeName(mode, s.lang),
          note: {
            ask: t('Solo conversación', 'Conversation only'),
            agent: t('Pedir permiso para usar herramientas', 'Ask before using tools'),
            auto: t(
              'Automatiza tareas, lecturas y ediciones locales. Pregunta por comandos, MCP y rutas externas.',
              'Automate tasks, reads and local edits. Ask for commands, MCP and external paths.',
            ),
            bypass: t(
              'Permitir todas las herramientas sin confirmación.',
              'Allow all tools without confirmation.',
            ),
          }[mode],
          active: s.mode === mode,
          action: { type: 'mode', value: mode },
        })
      if (view === 'permissions' && s.options)
        choices.push({ name: titles.rules, note: '/rules', command: 'rules' })
      break
    }
    case 'skills':
      for (const sk of s.skills)
        choices.push({ name: '/' + sk.name, note: sk.description, insert: '/' + sk.name + ' ' })
      break
    case 'mcp':
      hint =
        s.engine === 'Demo'
          ? t('Servidores de ejemplo', 'Sample servers')
          : s.services.length
            ? s.mode === 'bypass' || s.mode === 'ask'
              ? approvalLabel(s)
              : t('Confirma cada uso de MCP.', 'Approve each MCP call.')
            : t(
                'Añade servidores en ~/.bncf/mcp.json y reinicia bncf.',
                'Add servers in ~/.bncf/mcp.json and restart bncf.',
              )
      // Stable order prevents a second click from targeting a different server.
      for (const server of s.services.slice().sort((a, b) => a.name.localeCompare(b.name))) {
        const connect = server.status !== 'connected' && server.status !== 'disconnecting'
        const enabled =
          s.engine !== 'Demo' &&
          !s.busy &&
          server.status !== 'pending' &&
          server.status !== 'disconnecting'
        choices.push({
          name: server.name,
          note: statusLabel(s, server.status),
          toggle: !connect,
          action: enabled ? { type: 'mcp', server: server.name, connect } : undefined,
        })
      }
      break
    case 'files':
      for (const file of files)
        choices.push({
          name: file,
          insert: '@' + (file.includes(' ') ? JSON.stringify(file) : file) + ' ',
        })
      break
    case 'connect':
      if (s.engine === 'Demo') {
        hint = t('La demo usa datos simulados.', 'The demo uses simulated data.')
        if (s.canActivate)
          choices.push({
            name: t('Usar OpenCode', 'Use OpenCode'),
            icon: 'opencode',
            note: t(
              'Abrir mis cuentas y sesiones de este proyecto',
              'Open accounts and project sessions',
            ),
            action: { type: 'activate' },
          })
        else hint += t(' Abre bncf para conectar una cuenta.', ' Run bncf to connect an account.')
        break
      }
      hint = s.loading
        ? t('Cargando proveedores…', 'Loading providers…')
        : s.authBusy
          ? t('Conectando…', 'Connecting…')
          : (s.error ??
            (s.connected
              ? t('Conexión guardada · ', 'Connection saved · ') + s.connected
              : t('Elige proveedor y método de acceso.', 'Choose a provider and sign-in method.')))
      if (s.auth) {
        const provider = s.connections.find((c) => c.id === s.auth?.id)
        hint =
          s.auth.kind === 'key'
            ? (provider?.name ?? '') +
              ' · ' +
              t(
                'Clave API privada. OpenCode la guardará en este equipo.',
                'Private API key. OpenCode will save it on this device.',
              )
            : (s.auth.instructions ?? '').replace(
                'Complete authorization in your browser. This window will close automatically.',
                t(
                  'Completa el acceso en tu navegador. Esta ventana se cerrará automáticamente.',
                  'Complete authorization in your browser. This window will close automatically.',
                ),
              )
        if (s.browser === 'failed')
          hint = t(
            'No se pudo abrir el navegador. Reintenta o abre el enlace de autorización.',
            'Unable to launch the browser. Retry or open the authorization link.',
          )
        if (s.browser === 'opening') hint = t('Abriendo el navegador…', 'Opening browser…')
        break
      }
      if (s.loading || s.authBusy) break
      if (!s.connections.length && !s.error && !s.connected) {
        hint = t(
          'OpenCode no encontró métodos de acceso disponibles.',
          'OpenCode found no available sign-in methods.',
        )
      }
      if (s.connected || hasChatGPT(s))
        choices.push({
          name: '/models',
          note: subscriptionStatus(s) || titles.models,
          command: 'models',
        })
      for (const [provider, methods] of Map.groupBy(s.connections, (c) => c.provider)) {
        methods.sort(
          (a, b) =>
            Number(a.kind === 'key') - Number(b.kind === 'key') ||
            Number(/legacy/i.test(a.method)) - Number(/legacy/i.test(b.method)),
        )
        const c =
          methods.find((m) => m.id === authSelection?.get(provider)) ??
          methods.find((m) => m.active) ??
          methods[0]!
        choices.push({
          name: c.name,
          methods,
          note:
            c.kind === 'key'
              ? t('Clave API', 'API key')
              : c.method === 'Sign in with ChatGPT'
                ? c.active
                  ? t('Volver a iniciar sesión con ChatGPT', 'Sign in with ChatGPT again')
                  : t('Iniciar sesión con ChatGPT', c.method)
                : c.method,
          icon: identity('', c.provider, c.name),
          active: c.active,
          action: { type: 'auth', id: c.id },
        })
      }
      break
  }
  if (s.engine === 'Demo' && view === 'models')
    hint = s.canActivate
      ? t('Demo · Usa /connect para ver tus modelos.', 'Demo · Use /connect to see your models.')
      : t('Modelos de ejemplo · Sin conexión', 'Example models · Offline')
  if (!choices.length && !hint) hint = t('Sin elementos disponibles', 'No items available')
  return { title: titles[view], hint, choices }
}

export function filter(choices: Choice[], query: string) {
  const q = query.trim().toLowerCase()
  const matches = choices.filter(
    (c) =>
      (c.name + ' ' + (c.note ?? '')).toLowerCase().includes(q) ||
      c.copyPath?.toLowerCase().includes(q) ||
      c.methods?.some((m) => (m.provider + ' ' + m.method).toLowerCase().includes(q)),
  )
  // A typed slash command takes precedence over a match in another description.
  const exact = matches.findIndex(
    (item) =>
      item.command === q ||
      item.name === '/' + q ||
      (item.action?.type === 'effort' && item.name.toLowerCase() === q),
  )
  if (exact > 0) matches.unshift(...matches.splice(exact, 1))
  return matches
}

export function initialChoice(s: State, view: Menu, choices: Choice[]) {
  if (view === 'effort' || view === 'permissions' || view === 'mode' || view === 'verify')
    return Math.max(
      0,
      choices.findIndex((item) => item.active),
    )
  if (view !== 'models') return 0
  const selected = choices.findIndex((item) => item.active)
  if (selected >= 0) return selected
  if (s.connected) {
    const provider = s.connected.toLowerCase()
    const model = s.models.find(
      (m) => m.label.toLowerCase() === provider || m.provider.toLowerCase() === provider,
    )
    if (model) {
      const index = choices.findIndex(
        (item) => item.action?.type === 'model' && item.action.value === keyOf(model),
      )
      if (index >= 0) return index
    }
  }
  return 0
}

export function parse(s: State, raw: string): TabAction | string {
  const text = raw.trim()
  if (text === '/chat' || text === '/agent' || text === '/auto')
    return { type: 'mode', value: text === '/chat' ? 'ask' : text.slice(1) }
  if (text.startsWith('/effort ')) return { type: 'effort', value: text.slice(8).trim() }
  if (text.startsWith('/team ')) return { type: 'team', goal: text.slice(6).trim() }
  if (s.options && text.startsWith('/index '))
    return { type: 'symbols', query: text.slice(7).trim().slice(0, 200) }
  if (s.options && text.startsWith('/debug ')) return { type: 'debug', file: text.slice(7).trim() }
  if (text.startsWith('/')) {
    const name = text.slice(1).split(/\s+/)[0]!
    const opts = s.options
    if (opts) {
      const match = /^\/\w+\s+(\S+)\s+([\s\S]+)$/.exec(text)
      if (match && match[2]!.length <= 2000) {
        const key = match[1]!,
          prompt = match[2]!
        const kind = categories.find((x) => x === key)
        if (name === 'memory' && kind && opts.memory.length < 24)
          return {
            type: 'configure',
            options: { ...opts, memory: [...opts.memory, { kind, text: prompt }] },
          }
        if (
          name === 'workflows' &&
          /^[a-z][a-z0-9-]{0,31}$/.test(key) &&
          !builtin.includes(key) &&
          !opts.workflows.some((x) => x.name === key) &&
          opts.workflows.length < 32
        )
          return {
            type: 'configure',
            options: { ...opts, workflows: [...opts.workflows, { name: key, prompt }] },
          }
        if (
          name === 'schedule' &&
          Number.isInteger(+key) &&
          +key >= 1 &&
          +key <= 525600 &&
          opts.schedules.length < 12
        )
          return {
            type: 'configure',
            options: {
              ...opts,
              schedules: [...opts.schedules, { id: crypto.randomUUID(), minutes: +key, prompt }],
            },
          }
      }
      const expanded = expandWorkflow(opts, text)
      if (expanded !== undefined && !builtin.includes(name)) return { type: 'send', text: expanded }
    }
    if (menu(s, 'commands').choices.some((c) => c.command === name)) return name
    const skill = s.skills.find((sk) => sk.name === name)
    if (skill) return { type: 'send', text, skill: skill.id }
    return 'commands'
  }
  // The CLI example has no model. Keep the draft locally and offer a real
  // connection instead of repeating a simulated code change for every message.
  if (s.canActivate && s.engine === 'Demo') return 'connect'
  return { type: 'send', text }
}
