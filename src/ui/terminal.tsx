import type { Client } from '../core/application'
import { lines, splitRows, type SplitLine } from './diff'
import { permissionAllow, permissionConsequence, permissionHeat, permissionTargets } from './permission'
import { clipboardFor, pastedImage } from './clipboard'
import { imageLabel } from '../core/images'
import { routeModel } from '../core/project-tools'
import { meetsThreshold } from '../core/continuity'
import { queueLimit, type Turn } from '../core/session'
import type { Answer, Question, Task } from '../core/engine'
import { localizedView } from '../engines/demo'
import { grouped, groupLabel, ago, checkLabel, type Group as SessionGroup } from '../core/review'
import { markdown, promptRuns, type Block, type Run } from './markdown'
import { TextAttributes } from '@opentui/core'
import { highlight, type CodeBlock } from './code'
import {
  onAnimationTick,
  usePaste,
  useKeyboard,
  useRenderer,
  useTerminalDimensions,
} from '@opentui/solid'
import type { ScrollBoxRenderable, TextareaRenderable } from '@opentui/core'
import { createMemo, createSignal, For, onCleanup, Show } from 'solid-js'
import { nextTab, title, type SessionInfo } from '../core/workspace'
import {
  activity,
  activityHeading,
  canSteer,
  deliveryLabel,
  approvalLabel,
  authOptions,
  nextMethod,
  effortLabel,
  agentLabel,
  duration,
  statusLabel,
  filter,
  initialChoice,
  accountLabel,
  sessionCount,
  isMenu,
  commandWithArgs,
  menu,
  modes,
  modeName,
  taskName,
  taskDetail,
  toolIcon,
  taskStatus,
  todoMark,
  todoCount,
  activityModel,
  waitingForApproval,
  taskTime,
  turnParts,
  nextMode,
  parse,
  percent,
  short,
  tr,
  welcomeTools,
  type Menu,
} from './menu'
import { pixels } from './icons'

export const dark = {
  bg: '#121514',
  side: '#161918',
  panel: '#1c211f',
  rule: '#303933',
  fg: '#e0e5e2',
  dim: '#acb7b1',
  green: '#01cd6a',
  primary: '#01cd6a',
  primaryText: '#06190d',
  plus: '#79e3a4',
  minus: '#f8a1a1',
  add: '#122f20',
  del: '#321e22',
  link: '#afe6d4',
}
const day = {
  bg: '#ffffff',
  side: '#f5f8f6',
  panel: '#edf4ef',
  rule: '#bed0c5',
  fg: '#121514',
  dim: '#53665b',
  green: '#0a9240',
  primary: '#19c65e',
  primaryText: '#041d10',
  plus: '#086530',
  minus: '#a32e35',
  add: '#dcf7e8',
  del: '#ffe4e6',
  link: '#096744',
}
const glyph: Record<string, string> = {
  'ui-branch': '⎇',
  'ui-search': '⌕',
  'ui-send': '↵',
  'ui-sun': '☼',
  'ui-panel': '◫',
  'ui-shield': '⛨',
  'ui-file': '▤',
  claude: '✳',
  openai: '◎',
  gemini: '✦',
  qwen: '✧',
  deepseek: '◕',
  mistral: 'M',
  meta: '∞',
}
const colors: Record<string, string> = {
  claude: '#da7756',
  gemini: '#7099ff',
  qwen: '#9986ff',
  deepseek: '#568aff',
  mistral: '#ee8a26',
}

export function Terminal(props: {
  app: Client
  files: string[]
  exit: () => void
  motion: boolean
  openAuth?: () => void
}) {
  const renderer = useRenderer()
  const dimensions = useTerminalDimensions()
  const clipboard = clipboardFor(renderer)
  onCleanup(clipboard.dispose)
  const [s, set] = createSignal(localizedView(props.app.state), { equals: false })
  const [groupsClosed, setGroupsClosed] = createSignal(new Set<SessionGroup>())
  function foldGroup(group: SessionGroup) {
    const next = new Set(groupsClosed())
    if (next.has(group)) next.delete(group)
    else next.add(group)
    setGroupsClosed(next)
  }
  const [privateValue, secret] = createSignal('')
  const [missingCredential, setMissingCredential] = createSignal(false)
  const auth = () => (view() === 'connect' ? s().auth : undefined)
  let restoring = false
  const [hasText, setHasText] = createSignal(!!props.app.state.draft.trim())
  const showStop = () => s().busy && !hasText() && !s().images.length
  const collapsed = new Set<string>()
  const [imageStatus, setImageStatus] = createSignal('')
  let requestID = s().permissions[0]?.id
  const [approvalFocus, focusApproval] = createSignal(!!requestID)
  const off = props.app.subscribe(() => {
    const next = props.app.state
    if (next.active !== s().active || next.permissions[0]?.id !== requestID) {
      requestID = next.permissions[0]?.id
      focusApproval(!!requestID)
    }
    const upgraded = next.engine !== s().engine
    if (next.active !== s().active || upgraded) {
      setImageStatus('')
      if (upgraded) collapsed.clear()
      secret('')
      if (diff()) collapsed.delete(s().active)
      else collapsed.add(s().active)
      showDiff(!collapsed.has(next.active))
      show(upgraded ? 'connect' : undefined)
      restoring = true
      input?.setText(next.draft)
      setHasText(!!next.draft.trim())
      restoring = false
    }
    const connected = !!(s().auth && next.connected && !next.auth)
    set(localizedView(next))
    if (connected && view() === 'connect') open('models')
  })
  onCleanup(off)
  const [light, changeTheme] = createSignal(false)
  const [panel, togglePanel] = createSignal(true)
  const [expandedPanel, expand] = createSignal<string>()
  const [deleteTarget, setDeleteTarget] = createSignal<string>()
  const visible = (id: string) => !expandedPanel() || expandedPanel() === id
  const listHeight = (count: number, max: number) =>
    expandedPanel() ? Math.max(4, height() - 14) : Math.min(count, max)
  const [diff, showDiff] = createSignal(true)
  const [view, show] = createSignal<Menu | undefined>(props.app.state.auth ? 'connect' : undefined)
  const [query, search] = createSignal('')
  const [index, select] = createSignal(0)
  const [graphics, setGraphics] = createSignal(false)
  const updateGraphics = () =>
    setGraphics(!!(renderer.capabilities?.kitty_graphics || renderer.capabilities?.sixel))
  updateGraphics()
  renderer.on('capabilities', updateGraphics)
  onCleanup(() => renderer.off('capabilities', updateGraphics))
  const theme = () => (light() ? day : dark)
  const t = (es: string, en: string) => tr(s())(es, en)
  const width = () => dimensions().width
  const height = () => dimensions().height
  const spacious = () => height() >= 44
  const sideWidth = () =>
    expandedPanel()
      ? Math.min(84, Math.floor(width() * 0.46))
      : Math.min(52, Math.max(32, Math.round(width() * 0.216)))
  const pickerWidth = () => Math.min(width() - 2, spacious() ? 86 : 74)
  const rowHeight = () => (spacious() ? 3 : 2)
  const sidebar = () => dimensions().width >= 78 && panel()
  const selectedMode = () => (s().mode === 'bypass' ? 'agent' : s().mode)
  const compact = () => width() - (sidebar() ? sideWidth() : 0) < 88
  const turn = () => s().history.at(-1)
  const tasks = () => turn()?.tasks ?? []
  const permission = () => s().permissions[0]
  const turnFiles = (item: Turn) => {
    const preview = item === turn() ? permission()?.files : undefined
    const confirmed = diff() ? item.changes : undefined
    return preview?.length ? [...(confirmed ?? []), ...preview] : confirmed
  }
  const sidebarFiles = () => s().changes
  function revealChange(file: string) {
    showDiff(true)
    const history = s().history
    const index = history.findLastIndex((item) => turnFiles(item)?.some((f) => f.file === file))
    if (index === -1) return
    const n = turnFiles(history[index]!)!.findIndex((f) => f.file === file)
    transcript.scrollChildIntoView('change-' + index + '-' + n, { align: 'start' })
  }
  const question = () => (permission() ? undefined : s().questions[0])
  let settleQuestion: ((skip: boolean) => void) | undefined
  const tabCount = () => Math.max(1, Math.floor((width() - (sidebar() ? sideWidth() : 0) - 9) / 24))
  const visibleTabs = () => {
    const ids = s().open
    const first = Math.max(0, s().open.indexOf(s().active) - tabCount() + 1)
    return ids.slice(first, first + tabCount()).map((id) => s().sessions.find((row) => row.id === id)!)
  }
  const status = (item: SessionInfo) =>
    ({ idle: '', busy: '◌', permission: '!', error: '×', unread: '●' })[item.status]
  const label = (item: SessionInfo, n: number) => {
    const value = title(item, s().lang)
    return value.length > n ? value.slice(0, n - 1) + '…' : value
  }
  const [authSelection, setAuthSelection] = createSignal(new Map<string, string>())
  function switchMethod(i: number, method: { provider: string; id: string }) {
    setAuthSelection((previous) => new Map(previous).set(method.provider, method.id))
    select(i)
  }
  const modal = createMemo(() =>
    menu(s(), view() ?? 'commands', s().trackedFiles ?? props.files, deleteTarget(), authSelection()),
  )
  const options = createMemo(() => filter(modal().choices, query()))
  const rows = () => Math.max(2, Math.min(9, Math.floor((height() - 12) / rowHeight())))
  const start = () => Math.max(0, index() - rows() + 1)
  let input!: TextareaRenderable
  let transcript!: ScrollBoxRenderable
  const send = props.app.dispatch.bind(props.app)
  const [shortcut, hoverShortcut] = createSignal('')
  const welcome = createMemo(() => welcomeTools(t))
  const [frame, tick] = createSignal(0)
  onAnimationTick(
    () => (props.motion ? 3 : undefined),
    () => tick((n) => (n + 1) % 4),
  )

  function Icon(p: { id: string; large?: boolean; medium?: boolean; animated?: boolean }) {
    const cup = () => p.id === 'brand'
    const frameNo = () => (p.animated ? frame() : 0)
    return (
      <Show
        when={graphics()}
        fallback={
          <text
            fg={cup() || p.id === 'ui-shield' ? theme().green : (!light() && colors[p.id]) || theme().fg}
          >
            {cup()
              ? p.animated
                ? ['☕︎˙', '☕︎˚', '☕︎°', '☕︎ '][frameNo()]
                : '☕︎'
              : (glyph[p.id] ?? '◇')}
          </text>
        }
      >
        <image
          width={p.large ? (spacious() ? 6 : 4) : (p.medium || p.animated) && spacious() ? 3 : 2}
          height={p.large ? (spacious() ? 3 : 2) : (p.medium || p.animated) && spacious() ? 2 : 1}
          source={pixels(p.id, light(), frameNo())}
          fit="fit"
        />
      </Show>
    )
  }

  function confirmDelete(id: string) {
    setDeleteTarget(id)
    search('')
    select(0)
    show('delete')
  }
  function open(key: string) {
    switch (key) {
      case 'new':
        void send({ type: 'new' })
        break
      case 'close':
        void send({ type: 'close', id: s().active })
        break
      case 'theme':
        changeTheme((v) => !v)
        break
      case 'diff':
        showDiff((v) => !v)
        break
      case 'panel':
        if (dimensions().width < 78) open('sessions')
        else if (expandedPanel()) expand(undefined)
        else togglePanel((v) => !v)
        break
      case 'language':
        void send({ type: 'lang', value: s().lang === 'es' ? 'en' : 'es' })
        break
      default:
        if (!isMenu(key)) return
        if (
          s().busy &&
          ![
            'sessions',
            'commands',
            'repos',
            'skills',
            'files',
            'permissions',
            'rules',
            'index',
            'timings',
            'worktree',
            'team',
            'settings',
            'terminal',
            'schedule',
          ].includes(key)
        )
          return
        if (key === 'connect') setAuthSelection(new Map())
        search('')
        show(key)
        select(initialChoice(s(), key, options()))
    }
  }
  function choose(i: number) {
    const item = options()[i]
    if (!item || (item.toggle !== undefined && !item.action)) return
    if (item.restore) {
      setDeleteTarget(item.restore)
      search('')
      select(0)
      show('restore')
      return
    }
    if (
      item.action &&
      ['symbols', 'inspectEdit', 'toggleLine', 'forgetRule', 'autoCompact'].includes(item.action.type)
    ) {
      if (item.action.type === 'inspectEdit') {
        search('')
        select(0)
      }
      void send(item.action)
      return
    }
    if (item.action?.type === 'mcp') {
      select(i)
      void send(item.action)
      return
    }
    if (item.action?.type === 'activate' || item.action?.type === 'auth') {
      setMissingCredential(false)
      search('')
      select(0)
      void send(item.action)
      return
    }
    show(undefined)
    if (item.copyPath) void clipboard.write(item.copyPath)
    if (item.command) open(item.command)
    if (item.action) void send(item.action)
    if (item.insert) input.insertText(item.insert)
  }
  let attaching: Promise<void> | undefined
  function pasteImage(read = clipboard.readImage) {
    if (view() || s().loading) return
    const source = s().active
    setImageStatus(t('Preparando imagen…', 'Preparing image…'))
    const work = (attaching ?? Promise.resolve())
      .then(async () => {
        if (source !== s().active) return
        const uri = await read()
        if (source !== s().active) return
        if (!uri)
          return void setImageStatus(
            t('Copia una imagen y pulsa Alt+V.', 'Copy an image and press Alt+V.'),
          )
        await send({ type: 'attach', uri }, source)
        if (source === s().active) setImageStatus(s().imageError ?? '')
      })
      .finally(() => {
        if (attaching === work) {
          attaching = undefined
          if (source !== s().active) setImageStatus('')
        }
      })
    attaching = work
  }
  function detach(id: string) {
    setImageStatus('')
    void send({ type: 'detach', id })
  }
  function submit(steer = false) {
    if (view() || s().loading) return
    const value = input.plainText
    if (attaching) {
      const source = s().active
      void attaching.then(() => {
        if (!attaching && !imageStatus() && source === s().active && input.plainText === value)
          submit(steer)
      })
      return
    }
    if (!value.trim() && !s().images.length) {
      if (!s().model) open('connect')
      return
    }
    const result = parse(s(), value)
    if (steer) {
      if (
        !canSteer(s()) ||
        s().images.length ||
        typeof result === 'string' ||
        result.type !== 'send' ||
        result.skill
      )
        return
      result.steer = true
    }
    if (typeof result === 'string') {
      if (value.trim().startsWith('/')) input.setText('')
      open(result)
      return
    }
    if (result.type === 'symbols') {
      input.setText('')
      open('index')
      void send(result)
      return
    }
    if (result.type === 'debug' && (s().busy || s().mode === 'ask' || !s().options)) return open('debug')
    if (result.type === 'configure') {
      input.setText('')
      void send(result)
      return
    }
    if (result.type === 'mode' || result.type === 'effort') {
      if (s().busy) return
      input.setText('')
      void send(result)
      return
    }
    if (!s().model) return open('models')
    if (
      result.type === 'team' &&
      (s().busy ||
        s().images.length ||
        result.goal.length > 4000 ||
        s().mode === 'ask' ||
        !s().canIsolate)
    )
      return open('team')
    if (!s().agent || value.length > 64000) return
    if (s().busy && s().queued.length >= queueLimit) return
    if (result.type === 'send') {
      const live = s()
      const chosen = routeModel(
        live.options,
        live.models,
        live.model!,
        result.text,
        !!live.images.length,
        meetsThreshold(live, live.model) ? 0 : live.tokens,
      )
      if (!chosen) {
        setImageStatus(
          t('Ningún modelo cumple los límites de /router.', 'No model meets the /router constraints.'),
        )
        return
      }
      if (result.text.length > 64000 || !result.text.trim()) return
      if (s().images.length && chosen.vision === false) {
        setImageStatus(t('Elige un modelo que acepte imágenes.', 'Select a model that supports images.'))
        return
      }
      if (s().images.length) result.imageIDs = s().images.map((ref) => ref.id)
    }
    setImageStatus('')
    input.setText('')
    void send(result)
    transcript.scrollTo(Infinity)
  }
  function submitPrivate() {
    const id = auth()?.id
    if (!id || s().authBusy) return
    if (!privateValue().trim()) return setMissingCredential(true)
    setMissingCredential(false)
    const value = privateValue()
    secret('')
    void send({ type: 'auth', id, secret: value })
  }
  usePaste((e) => {
    if (!view()) focusApproval(false)
    if (e.metadata?.mimeType?.startsWith('image/')) {
      e.preventDefault()
      const uri = pastedImage(e.metadata.mimeType, e.bytes)
      if (!view()) pasteImage(async () => uri)
      return
    }
    if (!auth()) return
    e.preventDefault()
    if (auth()?.kind !== 'browser')
      secret((v) => (v + new TextDecoder().decode(e.bytes).trim()).slice(0, 8192))
  })
  useKeyboard((e) => {
    const key = e.name
    const request = permission()
    if (
      approvalFocus() &&
      !view() &&
      !e.ctrl &&
      !e.meta &&
      (key === 'backspace' || (e.sequence && !/[\x00-\x1f\x7f]/.test(e.sequence)))
    )
      focusApproval(false)
    if (auth()) {
      e.preventDefault()
      if (key === 'escape' || (e.ctrl && key === 'c')) {
        secret('')
        void send({ type: 'cancelAuth' })
        return
      }
      if (auth()?.kind === 'browser') {
        if (key === 'return' || key === 'enter') props.openAuth?.()
        return
      }
      if (key === 'return' || key === 'enter') submitPrivate()
      else if (key === 'backspace') secret((v) => v.slice(0, -1))
      else if (!e.ctrl && !e.meta && e.sequence && !/[\x00-\x1f]/.test(e.sequence))
        secret((v) => (v + e.sequence).slice(0, 8192))
      return
    }
    if (!view() && (e.ctrl || e.meta) && key === 'v') {
      e.preventDefault()
      pasteImage()
      return
    }
    if (!view() && key === 'backspace' && !input.plainText && s().images.length) {
      e.preventDefault()
      detach(s().images.at(-1)!.id)
      return
    }
    if (e.ctrl && key === 'c') {
      e.preventDefault()
      if (s().busy) void send({ type: 'cancel' })
      else props.exit()
    } else if (!view() && (e.ctrl || e.meta) && key === 'n') {
      e.preventDefault()
      open('new')
    } else if (!view() && e.ctrl && key === 'w') {
      e.preventDefault()
      open('close')
    } else if (!view() && key === 'tab' && !e.shift && s().open.length > 1) {
      e.preventDefault()
      void send(nextTab(s()))
    } else if (!view() && e.meta && /^[1-9]$/.test(key) && s().open[Number(key) - 1]) {
      e.preventDefault()
      void send({ type: 'select', id: s().open[Number(key) - 1]! })
    } else if (!view() && e.ctrl && key === 'p') {
      e.preventDefault()
      open('commands')
    } else if (!view() && key === 'escape' && expandedPanel()) {
      e.preventDefault()
      expand(undefined)
    } else if (
      request &&
      !view() &&
      (key === 'escape' ||
        ((key === 'return' || key === 'enter') && (e.ctrl || (approvalFocus() && !e.shift && !e.meta))))
    ) {
      e.preventDefault()
      if (!e.repeated) void send({ type: 'reply', id: request.id, allow: key !== 'escape' })
    } else if (question() && !view() && (key === 'escape' || (key === 'return' && e.ctrl))) {
      e.preventDefault()
      settleQuestion?.(key === 'escape')
    } else if (!view() && canSteer(s()) && key === 's' && e.meta) {
      e.preventDefault()
      submit(true)
    } else if (!view() && !s().busy && s().queuePaused && key === 'return' && e.ctrl) {
      e.preventDefault()
      void send({ type: 'resumeQueue' })
    } else if (view()) {
      if (key === 'escape') {
        if (view() === 'connect' && s().authBusy) void send({ type: 'cancelAuth' })
        show(undefined)
      } else if (key === 'return' || key === 'enter') {
        if (view() === 'commands' && commandWithArgs(s(), query())) {
          show(undefined)
          input.insertText('/' + query().replace(/^\//, ''))
        } else choose(index())
      } else if (view() === 'connect' && (key === 'left' || key === 'right')) {
        const method = nextMethod(options()[index()], key === 'right' ? 1 : -1)
        if (!method) return
        switchMethod(index(), method)
      } else if (key === 'down' || key === 'up') {
        const n = options().length || 1
        select((index() + n + (key === 'down' ? 1 : -1)) % n)
      } else return
      e.preventDefault()
    } else if (key === 'escape' && s().busy) {
      e.preventDefault()
      void send({ type: 'cancel' })
    } else if (e.shift && key === 'tab') {
      e.preventDefault()
      void send(nextMode(s().mode))
    } else if (e.ctrl && ['l', 'b'].includes(key)) {
      e.preventDefault()
      open(key === 'l' ? 'language' : 'panel')
    } else if (
      input?.focused &&
      ((!input?.plainText && e.sequence === '/') ||
        (e.sequence === '@' && (!input?.plainText || /\s$/.test(input.plainText))))
    ) {
      e.preventDefault()
      open(e.sequence === '/' ? 'commands' : 'files')
    }
  })

  const inline = (runs: Run[], bold = false) => (
    <For each={runs}>
      {(run) => (
        <span
          style={{
            fg: run.code || run.link ? theme().link : theme().fg,
            attributes:
              (bold || run.bold ? TextAttributes.BOLD : 0) |
              (run.italic ? TextAttributes.ITALIC : 0) |
              (run.strike ? TextAttributes.STRIKETHROUGH : 0) |
              (run.link ? TextAttributes.UNDERLINE : 0),
          }}
        >
          {run.link ? <a href={run.link}>{run.text}</a> : run.text}
        </span>
      )}
    </For>
  )
  function Markdown(props: { blocks: Block[] }) {
    return (
      <For each={props.blocks}>
        {(part) => {
          switch (part.kind) {
            case 'prose':
              return <text fg={theme().fg}>{inline(part.runs, !!part.heading)}</text>
            case 'code':
              return <CodeBox block={part.block} />
            case 'rule':
              return <box height={1} border={['top']} borderColor={theme().rule} />
            case 'quote':
              return (
                <box border={['left']} borderColor={theme().rule} paddingLeft={2}>
                  <Markdown blocks={part.blocks} />
                </box>
              )
            case 'list':
              return (
                <box>
                  <For each={part.items}>
                    {(item, i) => (
                      <box flexDirection="row">
                        <text fg={theme().plus}>
                          {item.checked === undefined
                            ? part.start === false
                              ? '• '
                              : String(part.start + i()) + '. '
                            : item.checked
                              ? '✓ '
                              : '○ '}
                        </text>
                        <box flexShrink={1}>
                          <Markdown blocks={item.blocks} />
                        </box>
                      </box>
                    )}
                  </For>
                </box>
              )
            case 'table':
              return (
                <box border borderColor={theme().rule}>
                  <For each={part.rows}>
                    {(row, i) => (
                      <box backgroundColor={i() ? theme().side : theme().panel} flexDirection="row">
                        <For each={row}>
                          {(cell) => (
                            <box paddingX={1} flexBasis={0} flexGrow={1}>
                              <text fg={theme().fg}>{inline(cell, i() === 0)}</text>
                            </box>
                          )}
                        </For>
                      </box>
                    )}
                  </For>
                </box>
              )
          }
        }}
      </For>
    )
  }

  function Actions(p: { source: string; raw: boolean; toggle: () => void }) {
    const [result, setResult] = createSignal<boolean>()
    let timer: ReturnType<typeof setTimeout> | undefined
    onCleanup(() => clearTimeout(timer))
    async function copy() {
      const ok = await clipboard.write(p.source)
      setResult(ok)
      clearTimeout(timer)
      timer = setTimeout(() => setResult(undefined), 1600)
    }
    return (
      <box flexDirection="row" gap={1} flexShrink={0}>
        <text
          fg={result() === undefined ? theme().dim : result() ? theme().green : theme().minus}
          onMouseDown={() => void copy()}
        >
          {result() === undefined ? ' ⧉ ' : result() ? ' ✓ ' : ' × '}
        </text>
        <text fg={p.raw ? theme().green : theme().dim} onMouseDown={p.toggle}>
          {p.raw ? ' [◉] ' : ' [M↓] '}
        </text>
      </box>
    )
  }
  function AgentQuestion(p: { form: Question }) {
    const form = p.form
    const [answers, setAnswers] = createSignal<Answer[]>(form.fields.map(() => ({ choices: [] })))
    const [missing, setMissing] = createSignal(false)
    const change = (index: number, answer: Answer) =>
      setAnswers((values) => values.map((v, i) => (i === index ? answer : v)))
    const settle = (skip: boolean) => {
      if (
        !skip &&
        form.fields.some(
          (f, i) => f.required && !answers()[i]?.choices.length && !answers()[i]?.text?.trim(),
        )
      ) {
        setMissing(true)
        return
      }
      void send({ type: 'answer', id: form.id, answers: skip ? undefined : answers() })
    }
    settleQuestion = settle
    onCleanup(() => {
      if (settleQuestion === settle) settleQuestion = undefined
    })
    return (
      <box flexShrink={0} paddingX={1} backgroundColor={theme().panel}>
        <text fg={theme().green}>{form.title}</text>
        <scrollbox maxHeight={Math.max(3, Math.floor(height() * 0.3))} scrollX={false}>
          <For each={form.fields}>
            {(f, i) => {
              const answer = () => answers()[i()]!
              const toggle = (j: number) => {
                const a = answer()
                change(
                  i(),
                  f.multiple
                    ? {
                        ...a,
                        choices: a.choices.includes(j)
                          ? a.choices.filter((n) => n !== j)
                          : [...a.choices, j],
                      }
                    : { choices: [j] },
                )
              }
              return (
                <box>
                  <text fg={theme().fg}>{[f.title, f.description].filter(Boolean).join(' · ')}</text>
                  <For each={f.options}>
                    {(opt, j) => (
                      <text
                        fg={answer().choices.includes(j()) ? theme().green : theme().dim}
                        onMouseDown={() => toggle(j())}
                      >
                        {(answer().choices.includes(j()) ? '◉ ' : '○ ') +
                          opt.label +
                          (opt.description ? ' · ' + opt.description : '')}
                      </text>
                    )}
                  </For>
                  <Show when={f.custom}>
                    <input
                      value={answer().text ?? ''}
                      onInput={(text) =>
                        change(i(), { choices: f.multiple ? answer().choices : [], text })
                      }
                      placeholder={t('Escribe tu respuesta', 'Type your answer')}
                      focusedTextColor={theme().fg}
                      cursorColor={theme().green}
                    />
                  </Show>
                </box>
              )
            }}
          </For>
        </scrollbox>
        <box flexDirection="row" gap={2}>
          <text fg={theme().green} onMouseDown={() => settle(false)}>
            {t('Responder', 'Answer') + ' · Ctrl ↵'}
          </text>
          <text fg={theme().dim} onMouseDown={() => settle(true)}>
            {t('Cancelar turno', 'Cancel turn') + ' · Esc'}
          </text>
          <Show when={missing()}>
            <text fg={theme().minus}>{t('Faltan respuestas', 'Missing answers')}</text>
          </Show>
        </box>
      </box>
    )
  }
  function ActivityLabel(props: { tasks: Task[] }) {
    const heading = createMemo(() => activityHeading(props.tasks, s().lang))
    return (
      <>
        <text
          fg={heading().named ? theme().fg : theme().dim}
          wrapMode="none"
          truncate
          flexShrink={1}
          minWidth={6}
        >
          {heading().title}
        </text>
        <text fg={theme().dim} flexShrink={0}>
          {'· ' + heading().count}
        </text>
      </>
    )
  }
  function Answer(p: { item: Turn }) {
    let settled: ReturnType<typeof turnParts> | undefined
    const parts = createMemo(() => {
      if (p.item === turn() && s().busy) return turnParts(p.item)
      return (settled ??= turnParts(p.item))
    })
    const choices = new Map<string, { running: boolean; open: boolean }>()
    const startsWithActivity = () => Array.isArray(parts()[0])
    const text = () => {
      s()
      return p.item.text
    }
    const inActivity = () => {
      s()
      return activityModel(p.item)
    }
    const metadata = () => (
      <>
        <Icon id={p.item.model.icon} />
        <text fg={theme().dim}>
          {p.item.model.id +
            (p.item.effort ? ' · ' + p.item.effort : '') +
            ((s(), p.item.elapsedMs ?? 0) >= 1000 ? ' · ' + duration(p.item.elapsedMs!) : '') +
            (p.item.outputTokens ? ' · ↓ ' + short(p.item.outputTokens) + ' tokens' : '')}
        </text>
      </>
    )
    return (
      <box>
        <box flexDirection="row" gap={1}>
          <text fg={startsWithActivity() ? theme().green : theme().fg}>
            {startsWithActivity() ? '◉' : '●'}
          </text>
          <box flexGrow={1} minWidth={0} gap={spacious() ? 1 : 0}>
            <Show when={inActivity() && !p.item.tasks.length}>
              <box flexDirection="row" gap={1}>
                {metadata()}
              </box>
            </Show>
            <For each={parts()}>
              {(part, index) => {
                if (typeof part === 'string') return <Markdown blocks={markdown(part)} />
                if (!Array.isArray(part))
                  return (
                    <text fg={theme().fg}>
                      <span style={{ fg: part.status === 'delivered' ? theme().green : theme().dim }}>
                        {'↗ ' + deliveryLabel(part.status, s().lang) + '  '}
                      </span>
                      {part.text}
                    </text>
                  )
                const key = part[0]!.id
                const running = part.some((task) => task.status === 'running')
                const failed = part.filter((task) => task.status === 'failed').length
                const choice = choices.get(key)
                if (choice?.running !== running) choices.delete(key)
                const [open, setOpen] = createSignal(choices.get(key)?.open ?? running)
                return (
                  <box>
                    <box
                      flexDirection="row"
                      gap={1}
                      onMouseDown={() => {
                        choices.set(key, { running, open: !open() })
                        setOpen(!open())
                      }}
                    >
                      <Show when={index() > 0}>
                        <text fg={theme().green}>◉</text>
                      </Show>
                      <text fg={theme().dim}>{open() ? '▾' : '▸'}</text>
                      <ActivityLabel tasks={part} />
                      <Show when={inActivity() && part[0] === p.item.tasks[0]}>{metadata()}</Show>
                      <Show when={failed > 0}>
                        <text fg={theme().minus}>{failed + t(' con error', ' failed')}</text>
                      </Show>
                    </box>
                    <Show when={open()}>
                      <box border={['left']} borderColor={theme().rule} paddingLeft={1}>
                        <For each={part}>
                          {(task) => (
                            <text fg={theme().dim}>
                              <span
                                style={{ fg: task.status === 'failed' ? theme().minus : theme().green }}
                              >
                                {{ done: '✓ ', running: '◉ ', failed: '× ' }[task.status]}
                              </span>
                              <span style={{ fg: theme().link }}>
                                {toolIcon(task)?.text ?? taskName(task)}
                              </span>
                              {[
                                taskDetail(task, s().path),
                                (task.status === 'failed' || waitingForApproval(s(), task)) &&
                                  taskStatus(s(), task),
                                taskTime(task),
                              ]
                                .filter(Boolean)
                                .map((v) => ' · ' + v)
                                .join('')}
                            </text>
                          )}
                        </For>
                      </box>
                    </Show>
                  </box>
                )
              }}
            </For>
            <Show when={!text() && !p.item.tasks.length && s().busy}>
              <text fg={theme().dim}>…</text>
            </Show>
            <Show when={p.item.notice}>
              <text fg={theme().green}>{p.item.notice}</text>
            </Show>
            <Show when={p.item.interrupted}>
              <text fg={theme().dim}>{t('Interrumpido', 'Interrupted')}</text>
              <Show when={p.item === turn() && !s().busy}>
                <text fg={theme().green} onMouseDown={() => open('resume')}>
                  {t('Reanudar', 'Resume')} /resume
                </text>
              </Show>
            </Show>
            <Show when={!inActivity()}>
              <box flexDirection="row" alignItems="center" gap={1}>
                {metadata()}
              </box>
            </Show>
          </box>
        </box>
      </box>
    )
  }
  function Progress() {
    const [now, setNow] = createSignal(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    onCleanup(() => clearInterval(timer))
    const status = createMemo(() => activity(s(), now()))
    const phase = () => {
      const { tool, label } = status()
      return tool ? toolIcon(tool)!.text : label + '…'
    }
    const held = createMemo(() => {
      const ask = permission()
      if (!ask) return
      return permissionHeat(ask.action, permissionTargets(ask).length)
    })
    return (
      <box flexDirection="row" alignItems="center" gap={1} flexShrink={0} marginTop={1}>
        <Icon id="brand" animated={!held()} />
        <text fg={held() === 'run' ? theme().minus : theme().green}>{phase()}</text>
        <text fg={theme().dim} wrapMode="none">
          {'(' + status().info + ')'}
        </text>
      </box>
    )
  }
  function SplitCell(p: { line?: SplitLine; side: 'old' | 'new'; context?: boolean }) {
    const color = () => (p.context ? theme().dim : p.side === 'old' ? theme().minus : theme().plus)
    return (
      <box
        width="50%"
        flexShrink={0}
        minWidth={0}
        flexDirection="row"
        backgroundColor={
          !p.line || p.context ? theme().side : p.side === 'old' ? theme().del : theme().add
        }
      >
        <Show when={p.line}>
          {(line) => (
            <>
              <text fg={color()}>
                {line().number.padStart(4) + (p.context ? '   ' : p.side === 'old' ? ' − ' : ' + ')}
              </text>
              <text flexGrow={1} minWidth={0} fg={theme().fg}>
                <For each={line().parts ?? [{ text: line().text, changed: false }]}>
                  {(part) => (
                    <span
                      style={{
                        fg: part.changed ? color() : theme().fg,
                        attributes: part.changed ? TextAttributes.BOLD : 0,
                      }}
                    >
                      {part.text}
                    </span>
                  )}
                </For>
              </text>
            </>
          )}
        </Show>
      </box>
    )
  }
  function CodeBox(props: { block: CodeBlock }) {
    const plain = () => !props.block.additions && !props.block.deletions
    const [expanded, toggle] = createSignal(true)
    const [raw, setRaw] = createSignal(false)
    const split = () =>
      !plain() && props.block.rows.some((r) => r.left) && width() - (sidebar() ? sideWidth() : 0) >= 90
    const tokens = createMemo(() => highlight(props.block.rows, props.block.language))
    const colors = () => ({
      keyword: light() ? '#7838aa' : '#ccb3ff',
      type: light() ? '#006674' : '#7ad9e5',
      number: light() ? '#aa4221' : '#ffae90',
      name: light() ? '#125994' : '#95c5ff',
      string: light() ? '#885207' : '#efcc91',
      comment: theme().dim,
      text: theme().fg,
    })
    return (
      <box
        marginY={1}
        border
        borderStyle="rounded"
        borderColor={theme().rule}
        backgroundColor={theme().side}
      >
        <box
          backgroundColor={theme().panel}
          flexDirection="row"
          alignItems="center"
          height={spacious() ? 2 : 1}
          paddingX={1}
        >
          <text fg={theme().fg} onMouseDown={() => toggle(!expanded())}>
            {(expanded() ? '▾ ' : '▸ ') + (props.block.name || t('Código', 'Code'))}
          </text>
          <box flexGrow={1} onMouseDown={() => toggle(!expanded())} />
          <Actions
            source={props.block.source}
            raw={raw()}
            toggle={() => {
              toggle(true)
              setRaw(!raw())
            }}
          />
          <Show
            when={!plain()}
            fallback={
              <text fg={theme().dim}>{props.block.rows.length + ' ' + t('líneas', 'lines')}</text>
            }
          >
            <text fg={theme().fg}>
              <span style={{ fg: theme().plus }}>{'+' + props.block.additions}</span>
              <span style={{ fg: theme().minus }}>{' −' + props.block.deletions}</span>
            </text>
          </Show>
        </box>
        <Show when={expanded() && raw()}>
          <text fg={theme().fg}>
            {props.block.markdown ?? ['```diff', props.block.source, '```'].join('\n')}
          </text>
        </Show>
        <Show when={expanded() && !raw() && split()}>
          <For each={splitRows(props.block.rows)}>
            {(pair) => (
              <Show
                when={!pair.gap}
                fallback={
                  <text fg={theme().dim} bg={theme().panel}>
                    {pair.gap + ' ' + t('líneas sin cambios', 'unchanged lines')}
                  </text>
                }
              >
                <box flexDirection="row">
                  <SplitCell line={pair.before} side="old" context={pair.context} />
                  <SplitCell line={pair.after} side="new" context={pair.context} />
                </box>
              </Show>
            )}
          </For>
        </Show>
        <Show when={expanded() && !raw() && !split()}>
          <For each={props.block.rows}>
            {(row, i) => (
              <box
                backgroundColor={
                  row.mark === '+' ? theme().add : row.mark === '-' ? theme().del : theme().side
                }
              >
                <text fg={theme().fg}>
                  <span style={{ fg: theme().dim }}>{plain() ? '' : row.left.padStart(4) + ' '}</span>
                  <span style={{ fg: row.mark === '+' ? theme().plus : theme().dim }}>
                    {row.right.padStart(4) + ' '}
                  </span>
                  <span style={{ fg: row.mark === '+' ? theme().plus : theme().minus }}>
                    {plain() ? ' ' : (row.mark === '-' ? '−' : row.mark) + ' '}
                  </span>
                  <For each={tokens()[i()]}>
                    {(token) => <span style={{ fg: colors()[token.tone] }}>{token.text}</span>}
                  </For>
                </text>
              </box>
            )}
          </For>
        </Show>
      </box>
    )
  }

  function Expand(p: { id: string }) {
    const active = () => expandedPanel() === p.id
    return (
      <text
        fg={active() ? theme().green : theme().dim}
        onMouseDown={() => expand(active() ? undefined : p.id)}
      >
        {active() ? ' ↘↖ ' : ' ↖↘ '}
      </text>
    )
  }
  function Group(p: { id: string; title: string; count?: string }) {
    return (
      <box
        flexDirection="row"
        justifyContent="space-between"
        border={p.id === 'context' || !!expandedPanel() ? false : ['top']}
        borderColor={theme().rule}
        marginTop={p.id === 'context' || expandedPanel() ? 0 : 1}
        flexShrink={0}
      >
        <text fg={theme().fg}>
          <b>{p.title}</b>
        </text>
        <box flexGrow={1} />
        <Show when={p.id !== 'context'}>
          <Expand id={p.id} />
        </Show>
        <text fg={p.id === 'context' ? theme().green : theme().dim}>{p.count ?? ''}</text>
      </box>
    )
  }

  return (
    <box
      height="100%"
      width="100%"
      alignItems="center"
      justifyContent="center"
      backgroundColor={light() ? '#eff4f1' : '#0b0e0d'}
    >
      <box height={height()} width={width()} backgroundColor={theme().bg}>
        <box
          flexDirection="row"
          alignItems="center"
          height={height() < 25 ? 2 : spacious() ? 4 : 3}
          paddingX={spacious() ? 3 : 1}
          gap={spacious() ? 2 : 1}
          border={['bottom']}
          borderColor={theme().rule}
        >
          <Icon id="brand" large={dimensions().height >= 25} />
          <text fg={theme().fg}>
            <b>{compact() ? 'bncf' : 'Binary Coffee'}</b>
          </text>
          <Show when={!compact()}>
            <text fg={theme().dim} onMouseDown={() => open('repos')}>
              {' │  ' + (s().repositories?.[0]?.name ?? s().workspace)}
            </text>
            <Show when={s().branch || s().repositories?.length}>
              <box flexDirection="row" gap={1} onMouseDown={() => open('repos')}>
                <Icon id="ui-branch" />
                <text fg={theme().link}>
                  {(s().branch || s().repositories?.[0]?.branch || '') +
                    ((s().repositories?.length ?? 0) > 1 ? ' +' + (s().repositories!.length - 1) : '')}
                </text>
              </box>
            </Show>
          </Show>
          <box flexGrow={1} />
          <box flexDirection="row" gap={1} onMouseDown={() => open('commands')}>
            <Show when={!compact()}>
              <Icon id="ui-search" />
              <text fg={theme().dim}>{t('Comandos', 'Commands')}</text>
            </Show>
            <text bg={theme().panel} fg={theme().dim}>
              {' Ctrl P '}
            </text>
          </box>
          <box onMouseDown={() => open('theme')}>
            <Icon id="ui-sun" />
          </box>
          <box onMouseDown={() => open('panel')}>
            <Icon id="ui-panel" />
          </box>
          <text
            fg={s().lang === 'es' ? theme().green : theme().dim}
            onMouseDown={() => void send({ type: 'lang', value: 'es' })}
          >
            ES
          </text>
          <text fg={theme().dim}>/</text>
          <text
            fg={s().lang === 'en' ? theme().green : theme().dim}
            onMouseDown={() => void send({ type: 'lang', value: 'en' })}
          >
            EN
          </text>
        </box>
        <box flexDirection="row" flexGrow={1} minHeight={0}>
          <box flexGrow={1} flexShrink={1} minWidth={0} paddingX={compact() ? 1 : 2}>
            <box
              flexDirection="row"
              alignItems="center"
              gap={1}
              height={spacious() ? 3 : 2}
              flexShrink={0}
              border={['bottom']}
              borderColor={theme().rule}
            >
              <For each={visibleTabs()}>
                {(item) => (
                  <box
                    flexDirection="row"
                    gap={1}
                    paddingX={1}
                    backgroundColor={item.id === s().active ? theme().panel : theme().bg}
                  >
                    <box
                      flexDirection="row"
                      gap={1}
                      onMouseDown={() => void send({ type: 'select', id: item.id })}
                    >
                      <Show when={item.model}>
                        <Icon id={item.model!.icon} />
                      </Show>
                      <text fg={item.id === s().active ? theme().green : theme().dim}>
                        {label(item, 14) + status(item)}
                      </text>
                    </box>
                    <text fg={theme().dim} onMouseDown={() => confirmDelete(item.id)}>
                      ×
                    </text>
                  </box>
                )}
              </For>
              <text fg={theme().green} onMouseDown={() => open('new')}>
                {' '}
                +{' '}
              </text>
              <Show when={tabCount() < s().open.length}>
                <text fg={theme().dim} onMouseDown={() => open('sessions')}>
                  …
                </text>
              </Show>
            </box>
            <scrollbox
              ref={transcript}
              flexGrow={1}
              flexBasis={0}
              minHeight={0}
              stickyScroll
              stickyStart="bottom"
              scrollX={false}
            >
              <Show when={!s().history.length}>
                <box marginTop={1} gap={1}>
                  <box flexDirection="row" alignItems="center" gap={1}>
                    <Icon id="brand" animated />
                    <text fg={theme().fg}>
                      <b>Binary Coffee</b>
                    </text>
                    <text fg={theme().rule}>│</text>
                    <For each={welcome()}>
                      {([key, , , icon]) => (
                        <text
                          fg={shortcut() === key ? theme().green : theme().link}
                          onMouseOver={() => hoverShortcut(key)}
                          onMouseOut={() => hoverShortcut('')}
                          onMouseDown={() => {
                            hoverShortcut('')
                            open(key)
                          }}
                        >
                          {' ' + icon + ' '}
                        </text>
                      )}
                    </For>
                  </box>
                  <text fg={theme().fg}>
                    {s().loading
                      ? t('Iniciando el motor…', 'Starting engine…')
                      : s().model
                        ? t(
                            '¿Qué quieres hacer en este proyecto?',
                            'What would you like to do in this project?',
                          )
                        : t(
                            'Elige un modelo con /models para empezar.',
                            'Choose a model with /models to get started.',
                          )}
                  </text>
                  <Show
                    when={shortcut()}
                    fallback={
                      <Show when={!s().loading && !s().model && s().engine !== 'Demo'}>
                        <box flexDirection="row" gap={2}>
                          <text bg={theme().green} fg="#06190d" onMouseDown={() => open('connect')}>
                            {t(' Conectar cuenta ', ' Connect account ')}
                          </text>
                          <text fg={theme().link} onMouseDown={() => open('models')}>
                            {t('Elegir modelo', 'Select model')}
                          </text>
                        </box>
                      </Show>
                    }
                  >
                    <text fg={theme().link}>
                      {welcome().find(([key]) => key === shortcut())?.[2]} · /{shortcut()}
                    </text>
                  </Show>
                </box>
              </Show>
              <For each={s().history.slice()}>
                {(item, index) => (
                  <box marginTop={1} gap={1}>
                    <box
                      backgroundColor={theme().panel}
                      border={['left']}
                      borderColor={theme().green}
                      paddingX={spacious() ? 2 : 1}
                      paddingY={spacious() ? 1 : 0}
                    >
                      <text fg={theme().fg}>
                        <span style={{ fg: theme().green }}>❯ </span>
                        {inline(promptRuns(item.prompt), true)}
                      </text>
                    </box>
                    <Answer item={item} />
                    <For each={turnFiles(item)}>
                      {(file, n) => {
                        const rows = lines(file.patch)
                        return (
                          <box id={'change-' + index() + '-' + n()} marginLeft={spacious() ? 4 : 0}>
                            <CodeBox
                              block={{
                                ...file,
                                source: file.patch,
                                name: file.file,
                                language: file.file,
                                rows: rows.length
                                  ? rows
                                  : [{ left: '', right: '', mark: ' ', text: file.patch }],
                              }}
                            />
                          </box>
                        )
                      }}
                    </For>
                  </box>
                )}
              </For>
              <Show when={s().error}>
                <text fg={theme().minus}>{s().error}</text>
              </Show>
              <Show when={permission()} keyed>
                {(req) => {
                  const files = permissionTargets(req)
                  const heat = permissionHeat(req.action, files.length)
                  const additions = files.reduce((n, file) => n + file.additions, 0)
                  const run = heat === 'run'
                  return (
                    <box
                      border={['top']}
                      borderColor={run ? theme().minus : heat === 'edit' ? theme().green : theme().rule}
                      paddingX={spacious() ? 4 : 1}
                      paddingTop={1}
                      gap={spacious() ? 1 : 0}
                    >
                      <text fg={run ? theme().minus : theme().fg}>
                        {permissionConsequence(heat, files.length, t)}
                      </text>
                      <Show when={heat !== 'edit' || !files.length}>
                        <text fg={theme().dim}>{req.details}</text>
                      </Show>
                      <box flexDirection="row" gap={2}>
                        <text
                          fg={theme().primaryText}
                          bg={theme().primary}
                          onMouseDown={() => void send({ type: 'reply', id: req.id, allow: true })}
                        >
                          {(approvalFocus() ? ' › ' : ' ') +
                            permissionAllow(heat, t) +
                            (heat === 'edit' && additions ? ' +' + additions : '') +
                            (approvalFocus() ? ' · ↵ ' : ' · Ctrl ↵ ')}
                        </text>
                        <text
                          fg={theme().dim}
                          onMouseDown={() => void send({ type: 'reply', id: req.id, allow: false })}
                        >
                          {t('Rechazar · Esc', 'Reject · Esc')}
                        </text>
                        <Show when={req.rule}>
                          <text fg={theme().green} onMouseDown={() => open('rules')}>
                            /rules
                          </text>
                        </Show>
                      </box>
                    </box>
                  )
                }}
              </Show>
            </scrollbox>
            <Show when={question()?.id} keyed>
              {(_id) => <AgentQuestion form={question()!} />}
            </Show>
            <Show when={s().queued.length}>
              <scrollbox
                flexShrink={0}
                height={Math.min(s().queued.length, spacious() ? 3 : 2)}
                scrollX={false}
              >
                <For each={s().queued.slice()}>
                  {(item, i) => (
                    <box flexDirection="row" gap={1} height={1}>
                      <text fg={theme().green}>
                        {(s().queuePaused ? t('En pausa', 'Paused') : t('En cola', 'Queued')) +
                          ' ' +
                          (i() + 1) +
                          '/' +
                          s().queued.length}
                      </text>
                      <text fg={theme().dim} flexGrow={1} minWidth={0} wrapMode="none" truncate>
                        {item.text.replace(/\s+/g, ' ')}
                      </text>
                      <Show when={!i() && !s().queuePaused}>
                        <text fg={theme().dim}>
                          {compact()
                            ? t('Envío auto', 'Auto-send')
                            : t(
                                'Se enviará al terminar el turno',
                                'Sends automatically after this turn',
                              )}
                        </text>
                      </Show>
                      <Show when={canSteer(s()) && !item.images?.length && !item.skill}>
                        <text
                          fg={theme().green}
                          onMouseDown={() => void send({ type: 'steer', id: item.id })}
                        >
                          {t('↗ Intervenir', '↗ Steer now')}
                        </text>
                      </Show>
                      <Show when={!i() && s().queuePaused && !s().busy}>
                        <text fg={theme().link} onMouseDown={() => void send({ type: 'resumeQueue' })}>
                          {t('Reanudar', 'Resume') + ' · Ctrl ↵'}
                        </text>
                      </Show>
                      <text
                        fg={theme().dim}
                        onMouseDown={() => void send({ type: 'unqueue', id: item.id })}
                      >
                        {' '}
                        ×{' '}
                      </text>
                    </box>
                  )}
                </For>
              </scrollbox>
            </Show>
            <Show when={s().busy}>
              <Progress />
            </Show>
            <box
              marginTop={1}
              flexShrink={0}
              paddingX={1}
              paddingY={dimensions().height < 28 ? 0 : 1}
              backgroundColor={theme().panel}
              border={['left']}
              borderColor={permission() ? theme().rule : theme().green}
            >
              <Show when={imageStatus()}>
                <text fg={theme().dim} height={1} onMouseDown={() => setImageStatus('')}>
                  {imageStatus()}
                </text>
              </Show>
              <Show when={s().images.length}>
                <scrollbox height={Math.min(3, s().images.length)} flexShrink={0} scrollX={false}>
                  <For each={s().images}>
                    {(image, i) => (
                      <box flexDirection="row" height={1} gap={1}>
                        <text fg={theme().link}>{imageLabel(i())}</text>
                        <text fg={theme().dim}>
                          {image.width +
                            ' × ' +
                            image.height +
                            ' · ' +
                            Math.ceil(image.bytes / 1024) +
                            ' KB'}
                        </text>
                        <text fg={theme().minus} onMouseDown={() => detach(image.id)}>
                          {' '}
                          ×{' '}
                        </text>
                      </box>
                    )}
                  </For>
                </scrollbox>
              </Show>
              <box flexDirection="row" gap={1} height={2} flexShrink={0}>
                <Show when={!s().busy}>
                  <Icon id="brand" animated />
                </Show>
                <textarea
                  ref={input}
                  initialValue={props.app.state.draft}
                  onContentChange={() => {
                    setHasText(!!input?.plainText.trim())
                    if (!restoring && input && !auth()) props.app.setDraft(input.plainText)
                  }}
                  flexGrow={1}
                  height={2}
                  focused={!view() && !s().loading}
                  onMouseDown={() => focusApproval(false)}
                  textColor={theme().fg}
                  focusedTextColor={theme().fg}
                  cursorColor={permission() ? theme().dim : theme().green}
                  placeholderColor={theme().dim}
                  placeholder={
                    permission()
                      ? t('Hay una decisión pendiente', 'A decision is waiting')
                      : s().busy
                        ? canSteer(s())
                          ? t(
                              'Enter para poner en cola · Alt+S para intervenir',
                              'Enter to queue · Alt+S to steer',
                            )
                          : t(
                              'Escribe otro mensaje · Enter para ponerlo en cola · Esc para cancelar',
                              'Type a follow-up · Enter to queue · Esc to cancel',
                            )
                        : t(
                            'Escribe una instrucción o usa / para explorar',
                            'Type a message or use / to explore',
                          )
                  }
                  keyBindings={[
                    { name: 'return', action: 'submit' },
                    { name: 'return', shift: true, action: 'newline' },
                  ]}
                  onSubmit={() => submit()}
                />
                <Show when={canSteer(s()) && hasText() && !s().images.length}>
                  <text fg={theme().green} onMouseDown={() => submit(true)}>
                    {compact() ? '↗ Alt S' : t('↗ Intervenir · Alt S', '↗ Steer · Alt S')}
                  </text>
                </Show>
                <text fg={theme().dim} onMouseDown={() => pasteImage()}>
                  {compact() ? '+▧' : '+▧ Alt V'}
                </text>
                <box onMouseDown={() => (showStop() ? void send({ type: 'cancel' }) : submit())}>
                  <Show when={showStop()} fallback={<Icon id="ui-send" />}>
                    <text fg={theme().minus}> ■ </text>
                  </Show>
                </box>
              </box>
              <box
                height={compact() ? 2 : 1}
                flexShrink={0}
                flexDirection={compact() ? 'column' : 'row'}
                gap={compact() ? 0 : 1}
              >
                <box flexDirection="row" gap={1}>
                  <For each={modes}>
                    {(mode) => (
                      <text
                        fg={selectedMode() === mode ? theme().green : theme().dim}
                        onMouseDown={() => void send({ type: 'mode', value: mode })}
                      >
                        {selectedMode() === mode
                          ? '[' + modeName(mode, s().lang) + ']'
                          : modeName(mode, s().lang)}
                      </text>
                    )}
                  </For>
                  <text fg={theme().dim}>/</text>
                  <text fg={theme().fg} onMouseDown={() => open('agents')}>
                    {agentLabel(s(), s().agent)}
                  </text>
                </box>
                <box flexGrow={1} />
                <box flexDirection="row" gap={1} minWidth={0}>
                  <box flexDirection="row" gap={1} onMouseDown={() => open('models')} minWidth={0}>
                    <Show when={s().model}>{(model) => <Icon id={model().icon} />}</Show>
                    <text fg={theme().fg} truncate>
                      {(s().model?.id ?? t('Elegir modelo', 'Select model')) + ' ▾'}
                    </text>
                  </box>
                  <text fg={theme().dim} onMouseDown={() => open('effort')} truncate>
                    {'/effort ' + effortLabel(s()) + ' ▾'}
                  </text>
                  <Show when={!compact()}>
                    <text fg={theme().green} onMouseDown={() => open('connect')}>
                      {accountLabel(s())}
                    </text>
                  </Show>
                </box>
              </box>
            </box>
            <box
              flexDirection="row"
              paddingX={1}
              gap={1}
              height={spacious() ? 3 : 1}
              alignItems="center"
              flexShrink={0}
            >
              <text fg={theme().dim} onMouseDown={() => open('commands')}>
                {compact()
                  ? '/  @'
                  : t(
                      '/ comandos   @ archivos   Shift Tab modo',
                      '/ commands   @ files   Shift Tab mode',
                    )}
              </text>
              <box flexGrow={1} />
              <box flexDirection="row" gap={1} onMouseDown={() => open('permissions')}>
                <Icon id="ui-shield" />
                <text fg={s().mode === 'bypass' ? theme().minus : theme().dim}>
                  {approvalLabel(s())}
                </text>
              </box>
            </box>
          </box>
          <Show when={sidebar()}>
            <box
              width={sideWidth()}
              flexShrink={0}
              border={['left']}
              borderColor={theme().rule}
              backgroundColor={theme().side}
              paddingX={2}
            >
              <Show when={expandedPanel() !== 'sessions'}>
                <scrollbox flexGrow={1} flexBasis={0} minHeight={0} scrollX={false}>
                  <box marginTop={1} gap={spacious() ? 1 : 0}>
                    <Show when={visible('context')}>
                      <Group id="context" title={t('Contexto', 'Context')} count={percent(s()) + '%'} />
                      <text fg={theme().rule}>
                        <span style={{ fg: theme().green }}>
                          {'▮'.repeat(Math.round((percent(s()) / 100) * (sideWidth() - 6)))}
                        </span>
                        {'▮'.repeat(
                          sideWidth() - 6 - Math.round((percent(s()) / 100) * (sideWidth() - 6)),
                        )}
                      </text>
                      <text fg={theme().dim}>
                        {short(s().tokens) +
                          ' / ' +
                          (s().model?.context ? short(s().model!.context) : '—') +
                          ' tokens'}
                      </text>
                    </Show>
                    <Show when={visible('tasks')}>
                      <Group id="tasks" title={t('Tareas', 'Tasks')} count={todoCount(s().todos)} />
                      <Show when={s().todos.length > 0}>
                        <scrollbox
                          height={listHeight(s().todos.length, 5)}
                          scrollX={false}
                          flexShrink={0}
                        >
                          <For each={s().todos}>
                            {(task) => (
                              <text fg={theme().fg}>
                                <span
                                  style={{
                                    fg: task.status === 'cancelled' ? theme().dim : theme().green,
                                  }}
                                >
                                  {todoMark[task.status] + '  '}
                                </span>
                                {task.content}
                              </text>
                            )}
                          </For>
                        </scrollbox>
                      </Show>
                    </Show>
                    <Show when={visible('changes')}>
                      <Group
                        id="changes"
                        title={t('Cambios', 'Changes')}
                        count={String(sidebarFiles().length)}
                      />
                      <Show when={sidebarFiles().length > 0 && s().options && !s().busy}>
                        <text fg={theme().green} onMouseDown={() => open('changes')}>
                          {t('Revisar', 'Review')} /changes
                        </text>
                      </Show>
                      <Show when={sidebarFiles().length > 0}>
                        <scrollbox
                          height={listHeight(sidebarFiles().length, 4)}
                          scrollX={false}
                          flexShrink={0}
                        >
                          <For each={sidebarFiles()}>
                            {(f) => (
                              <text fg={theme().fg} onMouseDown={() => revealChange(f.file)}>
                                {f.file + '  +' + f.additions + ' −' + f.deletions}
                              </text>
                            )}
                          </For>
                        </scrollbox>
                      </Show>
                    </Show>
                    <Show when={visible('mcp')}>
                      <Group
                        id="mcp"
                        title="MCP"
                        count={
                          s().services.filter((m) => m.status === 'connected').length +
                          '/' +
                          s().services.length
                        }
                      />
                      <Show when={s().services.length > 0}>
                        <scrollbox
                          height={listHeight(s().services.length, 4)}
                          scrollX={false}
                          flexShrink={0}
                        >
                          <For each={s().services}>
                            {(m) => (
                              <text fg={theme().fg} onMouseDown={() => open('mcp')}>
                                <span
                                  style={{ fg: m.status === 'connected' ? theme().plus : theme().dim }}
                                >
                                  ●{' '}
                                </span>
                                {m.name +
                                  '  ' +
                                  (tasks().some(
                                    (task) => task.server === m.name && waitingForApproval(s(), task),
                                  )
                                    ? t('Pendiente', 'Pending')
                                    : tasks().some(
                                          (task) => task.server === m.name && task.status === 'running',
                                        )
                                      ? t('En uso', 'In use')
                                      : statusLabel(s(), m.status))}
                              </text>
                            )}
                          </For>
                        </scrollbox>
                      </Show>
                      <text fg={theme().green} onMouseDown={() => open('mcp')}>
                        {t('Gestionar MCP →', 'Manage MCP →')}
                      </text>
                    </Show>
                    <Show when={visible('skills')}>
                      <Group
                        id="skills"
                        title={t('Habilidades', 'Skills')}
                        count={String(s().skills.length)}
                      />
                      <Show when={s().skills.length > 0}>
                        <scrollbox
                          height={listHeight(s().skills.length, 5)}
                          scrollX={false}
                          flexShrink={0}
                        >
                          <For each={s().skills}>
                            {(sk) => (
                              <text
                                fg={theme().link}
                                onMouseDown={() => input.insertText('/' + sk.name + ' ')}
                              >
                                {'/' + sk.name + (expandedPanel() ? '  ·  ' + sk.description : '')}
                              </text>
                            )}
                          </For>
                        </scrollbox>
                      </Show>
                    </Show>
                  </box>
                </scrollbox>
              </Show>
              <Show when={visible('sessions')}>
                <box
                  border={['top']}
                  borderColor={theme().rule}
                  height={spacious() ? 3 : 2}
                  flexShrink={0}
                  alignItems="center"
                  flexDirection="row"
                >
                  <text fg={theme().fg} onMouseDown={() => open('sessions')}>
                    <b>{t('Sesiones', 'Sessions') + ' '}</b>
                    <span style={{ fg: theme().dim }}>{sessionCount(s(), s().lang)}</span>
                  </text>
                  <box flexGrow={1} />
                  <Expand id="sessions" />
                  <text fg={theme().green} onMouseDown={() => open('new')}>
                    {' '}
                    +{' '}
                  </text>
                </box>
                <scrollbox
                  scrollX={false}
                  height={expandedPanel() ? undefined : Math.max(4, Math.floor(height() * 0.31))}
                  flexGrow={expandedPanel() ? 1 : 0}
                  minHeight={0}
                  flexShrink={0}
                >
                  <For each={grouped(s().sessions)}>
                    {(section) => (
                      <box>
                        <text fg={theme().dim} onMouseDown={() => foldGroup(section.group)}>
                          {(groupsClosed().has(section.group) ? '▸ ' : '▾ ') +
                            groupLabel(section.group, s().lang) +
                            ' · ' +
                            section.items.length}
                        </text>
                        <Show when={!groupsClosed().has(section.group)}>
                          <For each={section.items}>
                            {(item) => (
                              <box onMouseDown={() => void send({ type: 'select', id: item.id })}>
                                <box
                                  flexDirection="row"
                                  backgroundColor={item.id === s().active ? theme().panel : theme().side}
                                  height={spacious() ? 2 : 1}
                                  alignItems="center"
                                  gap={1}
                                >
                                  <text fg={theme().green}>{item.id === s().active ? '▏' : ' '}</text>
                                  <Show when={item.model}>
                                    <Icon id={item.model!.icon} />
                                  </Show>
                                  <text fg={item.id === s().active ? theme().fg : theme().dim}>
                                    {label(item, sideWidth() - 18)}
                                  </text>
                                  <box flexGrow={1} />
                                  <text fg={theme().green}>
                                    {status(item) ||
                                      ago(item.updatedAt) ||
                                      (s().active === item.id ? '✓' : '')}
                                  </text>
                                  <text
                                    fg={theme().dim}
                                    onMouseDown={(e) => {
                                      e.stopPropagation()
                                      confirmDelete(item.id)
                                    }}
                                  >
                                    {' × '}
                                  </text>
                                </box>
                                <Show when={item.summary && spacious()}>
                                  <text fg={theme().dim} wrapMode="none">
                                    {'   ' + item.summary}
                                  </text>
                                </Show>
                                <For each={item.pulls}>
                                  {(pr) => (
                                    <text fg={pr.checks === 'failed' ? theme().minus : theme().dim}>
                                      {'  ╰ #' + pr.number + ' ' + checkLabel(pr.checks, s().lang)}
                                    </text>
                                  )}
                                </For>
                              </box>
                            )}
                          </For>
                        </Show>
                      </box>
                    )}
                  </For>
                </scrollbox>
              </Show>
              <text marginY={spacious() ? 1 : 0} fg={theme().dim} onMouseDown={() => open('connect')}>
                {s().engine + '  ·  /connect'}
              </text>
            </box>
          </Show>
        </box>
        <Show when={s().path}>
          <box flexDirection="row" flexShrink={0} backgroundColor={theme().side} paddingX={1}>
            <text fg={theme().dim} wrapMode="char" onMouseDown={() => open('repos')}>
              {s().path}
            </text>
          </box>
        </Show>
        <Show when={view()}>
          <box
            position="absolute"
            top={Math.max(
              0,
              Math.floor((height() - 13 - Math.min(rows(), options().length) * rowHeight()) / 2),
            )}
            left={Math.max(0, Math.floor((width() - pickerWidth()) / 2) - 1)}
            width={pickerWidth()}
            backgroundColor={theme().bg}
            border
            borderStyle="rounded"
            borderColor={theme().rule}
            paddingX={1}
            zIndex={3}
          >
            <box flexDirection="row" gap={1} alignItems="center" height={spacious() ? 3 : 1}>
              <Icon id="brand" medium />
              <text fg={theme().fg}>
                <b>{modal().title}</b>
              </text>
              <box flexGrow={1} />
              <text
                fg={theme().dim}
                onMouseDown={() => {
                  if (auth() || (view() === 'connect' && s().authBusy)) {
                    secret('')
                    void send({ type: 'cancelAuth' })
                  }
                  show(undefined)
                }}
              >
                Esc ×
              </text>
            </box>
            <Show when={modal().hint}>
              <text fg={theme().dim}>{modal().hint}</text>
            </Show>
            <Show
              when={!auth()}
              fallback={
                <box marginY={1} gap={1}>
                  <Show when={auth()?.url}>
                    <text fg={theme().green} onMouseDown={props.openAuth}>
                      {t('Abrir en el navegador ↵', 'Open in browser ↵')}
                    </text>
                    <text
                      fg={theme().link}
                      onMouseDown={props.openAuth}
                      maxHeight={Math.max(4, height() - 17)}
                    >
                      {auth()?.url}
                    </text>
                  </Show>
                  <Show when={auth()?.kind !== 'browser'}>
                    <text bg={theme().panel} fg={theme().fg}>
                      {' ❯ ' +
                        (privateValue()
                          ? '•'.repeat(Math.min(46, privateValue().length))
                          : t('Escribe o pega y pulsa Enter', 'Enter or paste, then press Enter'))}
                    </text>
                    <Show when={missingCredential() && !privateValue().trim()}>
                      <text fg={theme().minus}>
                        {auth()?.kind === 'key'
                          ? t('Introduce la clave API.', 'Enter your API key.')
                          : t('Introduce el código de autorización.', 'Enter the authorization code.')}
                      </text>
                    </Show>
                    <text fg={theme().green} onMouseDown={submitPrivate}>
                      {t('Conectar ↵', 'Connect ↵')}
                    </text>
                  </Show>
                  <text
                    fg={theme().dim}
                    onMouseDown={() => {
                      secret('')
                      void send({ type: 'cancelAuth' })
                    }}
                  >
                    Esc · {t('Cancelar', 'Cancel')}
                  </text>
                </box>
              }
            >
              <Show when={view() !== 'delete' && view() !== 'restore'}>
                <input
                  focused
                  value={query()}
                  onInput={(q) => {
                    if (view() === 'commands' && !s().busy && /^\/?effort\s/i.test(q)) {
                      show('effort')
                      q = q.replace(/^\/?effort\s+/i, '')
                    }
                    search(q)
                    select(view() === 'effort' && !q ? initialChoice(s(), 'effort', options()) : 0)
                  }}
                  placeholder={t('Filtrar…', 'Filter…')}
                  focusedTextColor={theme().fg}
                  focusedBackgroundColor={theme().panel}
                  cursorColor={theme().green}
                  marginY={1}
                />
              </Show>
            </Show>
            <For each={options().slice(start(), start() + rows())}>
              {(opt, i) => (
                <box
                  height={rowHeight()}
                  alignItems="center"
                  border={['left']}
                  borderColor={index() === i() + start() ? theme().green : theme().bg}
                  paddingX={1}
                  backgroundColor={index() === i() + start() ? theme().panel : theme().bg}
                  flexDirection="row"
                  gap={1}
                  onMouseDown={() => choose(i() + start())}
                >
                  <Show when={opt.icon}>
                    <Icon id={opt.icon!} medium />
                  </Show>
                  <box flexGrow={1} minWidth={0}>
                    <text
                      wrapMode="none"
                      fg={
                        opt.action?.type === 'delete'
                          ? theme().minus
                          : index() === i() + start()
                            ? theme().green
                            : theme().fg
                      }
                    >
                      <b>{opt.name}</b>
                    </text>
                    <Show when={opt.note}>
                      <text wrapMode="none" fg={theme().dim}>
                        {opt.note}
                      </text>
                    </Show>
                  </box>
                  <Show when={opt.toggle !== undefined}>
                    <text fg={opt.toggle ? theme().green : theme().dim}>
                      {opt.toggle ? '[──●]' : '[●──]'}
                    </text>
                  </Show>
                  <For each={authOptions(s(), opt)}>
                    {({ method, label, selected }) => (
                      <text
                        fg={selected ? theme().green : theme().dim}
                        onMouseDown={(e) => {
                          e.stopPropagation()
                          switchMethod(i() + start(), method)
                        }}
                      >
                        {selected ? '[' + label + ']' : label}
                      </text>
                    )}
                  </For>
                  <Show when={opt.active}>
                    <text fg={theme().green}>{t('✓ Actual', '✓ Current')}</text>
                  </Show>
                </box>
              )}
            </For>
            <text marginTop={1} fg={theme().dim}>
              {(view() === 'connect' && !auth() && width() >= 56
                ? t('←→ método   ', '←→ method   ')
                : '') + t('↑↓ elegir   ↵ confirmar   Esc volver', '↑↓ select   ↵ confirm   Esc back')}
            </text>
          </box>
        </Show>
      </box>
    </box>
  )
}
