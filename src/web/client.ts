import { markdown, promptRuns, type Run, type Block } from '../ui/markdown'
import { highlight, type CodeBlock } from '../ui/code'
import { ago, checkLabel, grouped, groupLabel, groupOf } from '../core/review'
import { localizedView } from '../engines/demo'
import { lines, splitRows, type SplitLine } from '../ui/diff'
import {
  permissionAllow,
  permissionConsequence,
  permissionHeat,
  permissionTargets,
} from '../ui/permission'
import { connect } from './transport'
import { projectDesk } from './desk'
import { reviewDialog } from './review-dialog'
import { meetsThreshold } from '../core/continuity'
import { reviewTargets } from '../ui/continuity'
import { isPanel, routeModel } from '../core/project-tools'
import { gitDialog } from './git'
import { attachments } from './attachments'
import { imageLabel } from '../core/images'
import { queueLimit } from '../core/session'
import { startupKey, startupText, type ProjectChoice } from '../core/startup'
import { version } from '../../package.json'
import { nextTab, title, type ViewState, type TabAction, type SessionInfo } from '../core/workspace'
import type { Change, Connection, Model, Task } from '../core/engine'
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
  menu,
  accountLabel,
  subscriptionStatus,
  sessionCount,
  filter,
  initialChoice,
  isMenu,
  commandWithArgs,
  nextMode,
  taskName,
  taskDetail,
  toolIcon,
  taskTime,
  turnParts,
  taskStatus,
  todoCount,
  todoMark,
  activityModel,
  waitingForApproval,
  percent,
  short,
  parse,
  tr,
  welcomeTools,
  type Choice,
  type Menu,
} from '../ui/menu'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = el<HTMLTextAreaElement>('prompt')
const dialog = el<HTMLDialogElement>('picker')
const query = el<HTMLInputElement>('query')
const log = el('log')
const shell = el('shell')
const startup = el('startup')
const workspaceFrame = shell.parentElement!
const small = matchMedia('(max-width:960px)')
const transport = connect()
let state: ViewState
const credentials = node('div', 'auth')
const privateInput = node('input')
privateInput.type = 'password'
privateInput.id = 'credential'
privateInput.autocomplete = 'new-password'
privateInput.maxLength = 8192
privateInput.spellcheck = false
const authorise = node('a', 'primary')
authorise.target = '_blank'
authorise.rel = 'noopener noreferrer'
const confirm = node('button', 'primary')
const cancel = node('button', 'muted')
const authRow = node('div', 'flex', authorise, confirm, cancel)
const authStatus = node('small', 'auth-status')
authStatus.setAttribute('role', 'status')
const manualLink = node('input')
manualLink.readOnly = true
manualLink.onfocus = () => manualLink.select()
const manualTitle = node('summary')
const manual = node('details', 'manual-link', manualTitle, manualLink)
credentials.append(privateInput, authRow, authStatus, manual)
function notifyAuth(text = '', error = false) {
  authStatus.textContent = text
  authStatus.classList.toggle('neg', error)
  privateInput.setAttribute('aria-invalid', String(error))
}
authorise.onclick = () => {
  notifyAuth(
    t(
      'Esperando autorización en el navegador. Si no se abre, pulsa el botón de nuevo.',
      'Waiting for browser authorization. If it did not open, press the button again.',
    ),
  )
}
privateInput.oninput = () => notifyAuth()
credentials.hidden = true
el('options').before(credentials)
let lastAuth = ''
let authPending = false
async function requestAuth(action: Extract<TabAction, { type: 'auth' }>) {
  if (authPending || state.authBusy) return
  authPending = true
  try {
    await sync(action)
  } finally {
    authPending = false
  }
}
let draftTimer: ReturnType<typeof setTimeout> | undefined
async function saveDraft() {
  clearTimeout(draftTimer)
  if (!state || state.startup || state.loading || state.draft === input.value) return
  const text = input.value
  const source = state.active
  await transport.snapshot(rev, source, { type: 'draft', text })
  if (state.active === source) state.draft = text
}
input.addEventListener('input', () => {
  updateSendButton()
  clearTimeout(draftTimer)
  draftTimer = setTimeout(() => void saveDraft().catch(() => {}), 130)
})
window.addEventListener('pagehide', () => {
  void saveDraft().catch(() => {})
})
// The graphical terminal requests a final draft flush before releasing the renderer.
document.addEventListener('bncf-flush', () => {
  void saveDraft().finally(() => document.dispatchEvent(new Event('bncf-saved')))
})
function drawAuth() {
  const challenge = state.auth
  const active = !!challenge && current === 'connect'
  credentials.hidden = !active
  dialog.querySelector<HTMLElement>('.d-footer')!.hidden = active
  query.hidden = active || current === 'delete' || current === 'restore'
  el('options').hidden = active
  if (!active) {
    privateInput.value = ''
    authorise.removeAttribute('href')
    manualLink.value = ''
    manual.open = false
    if (lastAuth) query.focus()
    lastAuth = ''
    return
  }
  const needsInput = challenge.kind !== 'browser'
  authorise.hidden = !challenge.url
  if (challenge.url) authorise.href = challenge.url
  else authorise.removeAttribute('href')
  manual.hidden = !challenge.url
  manualTitle.textContent = t('Ver enlace de autorización', 'Show authorization link')
  manualLink.setAttribute('aria-label', manualTitle.textContent)
  if (manualLink.value !== challenge.url) manualLink.value = challenge.url ?? ''
  authorise.textContent = state.browser
    ? t('Volver a abrir el navegador', 'Open browser again')
    : t('Iniciar sesión en el navegador', 'Sign in with browser')
  confirm.textContent = t('Conectar', 'Connect')
  cancel.textContent = t('Cancelar', 'Cancel')
  confirm.hidden = !needsInput
  confirm.disabled = !!state.authBusy
  privateInput.hidden = !needsInput
  privateInput.placeholder =
    challenge.kind === 'key'
      ? t('Clave API', 'API key')
      : t('Código de autorización', 'Authorization code')
  privateInput.setAttribute('aria-label', privateInput.placeholder)
  if (lastAuth !== challenge.id) {
    lastAuth = challenge.id
    notifyAuth()
    privateInput.value = ''
    if (needsInput) privateInput.focus()
    else authorise.focus()
  }
  if (challenge.url && state.browser) {
    if (state.browser === 'failed') {
      manual.open = true
      notifyAuth(
        t(
          'Copia el enlace en tu navegador. No lo compartas.',
          'Copy the link into your browser. Do not share it.',
        ),
        true,
      )
    } else if (state.browser === 'sent')
      notifyAuth(t('Esperando autorización en el navegador…', 'Waiting for browser authorization…'))
    else notifyAuth()
  }
}
confirm.onclick = () => {
  if (!state.auth || state.authBusy || authPending) return
  if (!privateInput.value.trim()) {
    notifyAuth(
      state.auth.kind === 'key'
        ? t('Introduce la clave API para conectar.', 'Enter the API key to connect.')
        : t('Introduce el código de autorización.', 'Enter the authorization code.'),
      true,
    )
    privateInput.focus()
    return
  }
  notifyAuth(t('Conectando…', 'Connecting…'))
  const secret = privateInput.value
  privateInput.value = ''
  void requestAuth({ type: 'auth', id: state.auth.id, secret })
}
cancel.onclick = () => {
  privateInput.value = ''
  void sync({ type: 'cancelAuth' })
}
const offsets = new Map<string, number>()
const foldedCode = new Set<string>()
let files: string[] = []
let rev = -1
let current: Menu = 'commands'
let index = 0
let pending = false

type Child = Node | string
function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...children: Child[]) {
  const item = document.createElement(tag)
  if (cls) item.className = cls
  item.append(...children)
  return item
}
const span = (cls: string, ...children: Child[]) => node('span', cls, ...children)
const space = () => span('space')
function button(action: string, cls: string, ...children: Child[]) {
  const b = node('button', cls, ...children)
  b.dataset.action = action
  return b
}
const t = (es: string, en: string) => tr(state)(es, en)
const review = reviewDialog(() => state, sync, t)
const desk = projectDesk(
  () => state,
  sync,
  insert,
  t,
  transport.desk,
  () => {
    if (!focusPermission()) input.focus()
  },
  transport.studio,
)
function icon(id: string) {
  const img = node('img', 'provider-icon ' + id)
  img.alt = ''
  img.src = transport.icon(id, document.body.classList.contains('light'))
  return img
}
const identity = (m: Model) => span('identity', icon(m.icon), m.id)
const stats = (f: Pick<Change, 'additions' | 'deletions'>) => [
  span('pos', '+' + f.additions),
  span('neg', '−' + f.deletions),
]

const translations = Array.from(
  document.querySelectorAll<HTMLElement>(
    '[data-en],[data-en-label],[data-en-title],[data-en-placeholder]',
  ),
).map((e) => ({
  e,
  text: e.textContent ?? '',
  title: e.title,
  label: e.getAttribute('aria-label') ?? '',
  placeholder: e.getAttribute('placeholder') ?? '',
}))
function translate() {
  document.documentElement.lang = state.lang
  for (const { e, text, title, label, placeholder } of translations) {
    if (e.dataset.en) e.textContent = t(text, e.dataset.en)
    if (e.dataset.enTitle) e.title = t(title, e.dataset.enTitle)
    if (e.dataset.enLabel) e.setAttribute('aria-label', t(label, e.dataset.enLabel))
    if (e.dataset.enPlaceholder) e.setAttribute('placeholder', t(placeholder, e.dataset.enPlaceholder))
  }
  for (const b of document.querySelectorAll<HTMLElement>('[data-lang]'))
    b.setAttribute('aria-pressed', String(state.lang === b.dataset.lang))
}

const rawViews = new Set<string>()
const openActivities = new Map<string, { running: boolean; open: boolean }>()
let noticeTimer: ReturnType<typeof setTimeout>
function notify(text: string, ok: boolean) {
  const notice = el('notice')
  notice.textContent = text
  notice.classList.toggle('neg', !ok)
  notice.hidden = false
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => {
    notice.hidden = true
  }, 1700)
}
const pictures = attachments(() => state, t, sync, transport.image, notify)
function actionIcon(id: string, label: string) {
  const b = node('button', 'tool ' + id, symbolIcon(id))
  b.title = label
  b.setAttribute('aria-label', label)
  return b
}
async function copyText(source: string) {
  try {
    const bridge = (window as Window & { copyCoffee?: (text: string) => Promise<boolean> }).copyCoffee
    if (bridge) {
      if (!(await bridge(source))) throw Error('Clipboard')
    } else await navigator.clipboard.writeText(source)
    notify(t('Copiado al portapapeles', 'Copied to clipboard'), true)
    return true
  } catch {
    notify(
      t(
        'No se pudo copiar. Revisa el permiso del portapapeles.',
        'Could not copy. Check clipboard access.',
      ),
      false,
    )
    return false
  }
}
el('projectPath').onclick = () => {
  if (state.path) void copyText(state.path)
}
function actions(key: string, source: string, label: string, rerender: () => void) {
  const raw = rawViews.has(key)
  const copy = actionIcon('copy', label)
  copy.onclick = async () => {
    if (copy.disabled) return
    copy.disabled = true
    if (await copyText(source)) {
      copy.replaceChildren(symbolIcon('check'))
      copy.classList.add('accent')
      setTimeout(() => {
        copy.replaceChildren(symbolIcon('copy'))
        copy.classList.remove('accent')
      }, 1400)
    }
    copy.disabled = false
  }
  const toggle = actionIcon(
    raw ? 'preview' : 'markdown',
    raw ? t('Ver vista previa', 'Show preview') : t('Ver Markdown', 'View Markdown'),
  )
  toggle.setAttribute('aria-pressed', String(raw))
  toggle.onclick = () => {
    if (raw) rawViews.delete(key)
    else rawViews.add(key)
    rerender()
  }
  return node('div', 'tools', copy, toggle)
}
function comparison(rows: CodeBlock['rows'], language: string) {
  const code = node('div', 'code split')
  const syntax = highlight(rows, language)
  function cell(line: SplitLine | undefined, kind: string) {
    if (!line) return node('div', 'blank')
    const text = node('code')
    // Intersect syntax tokens and changed ranges without parsing provider HTML.
    const parts = line.parts ?? []
    let part = 0,
      offset = 0
    for (const token of syntax[line.index] ?? []) {
      const run = token.tone === 'text' ? text : span('syntax-' + token.tone)
      if (run !== text) text.append(run)
      let rest = token.text
      while (rest) {
        const chunk = parts[part]
        if (!chunk) {
          run.append(rest)
          break
        }
        const size = Math.min(rest.length, chunk.text.length - offset)
        const value = rest.slice(0, size)
        run.append(chunk.changed ? node('mark', '', value) : value)
        rest = rest.slice(size)
        offset += size
        if (offset === chunk.text.length) {
          part++
          offset = 0
        }
      }
    }
    return node(
      'div',
      'line ' + kind,
      span('number', line.number),
      node('i', '', kind === 'add' ? '+' : kind === 'del' ? '−' : ' '),
      text,
    )
  }
  for (const pair of splitRows(rows)) {
    if (pair.gap) {
      const n = pair.gap
      const label =
        n +
        ' ' +
        t(
          n === 1 ? 'línea sin cambios' : 'líneas sin cambios',
          n === 1 ? 'unchanged line' : 'unchanged lines',
        )
      code.append(node('div', 'pair gap-row', span('', label), span('', label)))
    } else
      code.append(
        node(
          'div',
          'pair' + (pair.context ? ' context' : ''),
          cell(pair.before, pair.context ? '' : 'del'),
          cell(pair.after, pair.context ? '' : 'add'),
        ),
      )
  }
  return code
}
const patchSources = new WeakMap<HTMLElement, CodeBlock>()
function codeBox(f: CodeBlock, id: string, change = false) {
  const plain = !change && !f.additions && !f.deletions
  const open = !foldedCode.has(id)
  const file = node(
    'button',
    'file',
    span('quiet', open ? '▾' : '▸'),
    node('b', '', f.name || t('Código', 'Code')),
  )
  file.setAttribute('aria-expanded', String(open))
  const counts = plain
    ? [
        span(
          'quiet',
          f.rows.length +
            ' ' +
            t(f.rows.length === 1 ? 'línea' : 'líneas', f.rows.length === 1 ? 'line' : 'lines'),
        ),
      ]
    : stats(f)
  const bar = node(
    'div',
    'block-bar',
    file,
    actions(
      id,
      f.source,
      plain ? t('Copiar código', 'Copy code') : t('Copiar cambios', 'Copy diff'),
      () => {
        foldedCode.delete(id)
        redraw('.tools button:last-child')
      },
    ),
    ...counts,
  )
  const box = node('div', 'patch' + (change ? '' : ' snippet') + (plain ? ' example' : ''), bar)
  if (change) {
    patchSources.set(box, f)
    box.dataset.file = f.name
    box.dataset.changeKey = id
  }
  function redraw(selector: string) {
    const next = codeBox(f, id, change)
    box.replaceWith(next)
    next.querySelector<HTMLButtonElement>(selector)?.focus({ preventScroll: true })
  }
  if (!change)
    file.title = t('Vista previa del código · No modifica archivos', 'Code preview · No file changes')
  file.onclick = () => {
    if (open) foldedCode.add(id)
    else foldedCode.delete(id)
    redraw('.file')
  }
  if (!open) return box
  if (rawViews.has(id)) {
    box.append(node('pre', 'raw', f.markdown ?? ['```diff', f.source, '```'].join('\n')))
    return box
  }
  if (!plain && f.rows.some((row) => row.left)) {
    box.append(comparison(f.rows, f.language))
    return box
  }
  const code = node('div', 'code')
  if (!f.rows.length && f.source) code.append(node('pre', 'details', f.source))
  const tokens = highlight(f.rows, f.language)
  for (const [i, row] of f.rows.entries()) {
    const text = node('code')
    for (const token of tokens[i] ?? [])
      text.append(token.tone === 'text' ? token.text : span('syntax-' + token.tone, token.text))
    code.append(
      node(
        'div',
        'line' + (row.mark === '+' ? ' add' : row.mark === '-' ? ' del' : ''),
        span('', row.left),
        span('', row.right),
        node('i', '', row.mark === '-' ? '−' : row.mark),
        text,
      ),
    )
  }
  box.append(code)
  return box
}
function patch(f: Change, key: string, mounted?: Map<string, HTMLElement>) {
  const id = key + '/patch/' + f.file
  const box = mounted?.get(id)
  const prior = box && patchSources.get(box)
  if (
    box &&
    prior?.source === f.patch &&
    prior.additions === f.additions &&
    prior.deletions === f.deletions
  )
    return box
  return codeBox(
    { ...f, source: f.patch, rows: lines(f.patch), name: f.file, language: f.file },
    id,
    true,
  )
}
function externalLink(href: string, cls: string, child: Child) {
  const link = node('a', cls, child)
  link.href = href
  link.dataset.external = ''
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.title = href
  return link
}
function inlineText(runs: Run[]) {
  const content = document.createDocumentFragment()
  for (const run of runs) {
    let part: Node = document.createTextNode(run.text)
    if (run.code) part = node('code', 'inline-code', part)
    if (run.bold) part = node('strong', '', part)
    if (run.italic) part = node('em', '', part)
    if (run.strike) part = node('del', '', part)
    if (run.link) part = externalLink(run.link, 'link md-link', part)
    content.append(part)
  }
  return content
}
function renderMarkdown(blocks: Block[], key: string) {
  const result = document.createDocumentFragment()
  for (const [i, part] of blocks.entries()) {
    const id = key + '/' + i
    switch (part.kind) {
      case 'code':
        result.append(codeBox(part.block, id))
        break
      case 'prose': {
        const tag = part.heading ? (part.heading === 1 ? 'h2' : part.heading === 2 ? 'h3' : 'h4') : 'p'
        result.append(node(tag, 'answer', inlineText(part.runs)))
        break
      }
      case 'rule':
        result.append(node('hr'))
        break
      case 'quote':
        result.append(node('blockquote', '', renderMarkdown(part.blocks, id)))
        break
      case 'list': {
        const list = part.start === false ? node('ul') : node('ol')
        if (part.start !== false) list.setAttribute('start', String(part.start))
        for (const [j, item] of part.items.entries()) {
          const li = node('li')
          if (item.checked !== undefined) {
            li.className = 'task-item'
            li.append(span(item.checked ? 'pos' : 'quiet', item.checked ? '✓' : '○'))
          }
          li.append(renderMarkdown(item.blocks, id + '/' + j))
          list.append(li)
        }
        result.append(list)
        break
      }
      case 'table': {
        const table = node('table')
        for (const [n, row] of part.rows.entries()) {
          table.append(node('tr', '', ...row.map((cell) => node(n ? 'td' : 'th', '', inlineText(cell)))))
        }
        result.append(node('div', 'md-table', table))
      }
    }
  }
  return result
}

function activityRows(tasks: Task[], key: string, metadata?: HTMLElement) {
  const heading = activityHeading(tasks, state.lang)
  const title = span(heading.named ? 'task-title' : '', heading.title)
  if (heading.named) title.title = heading.title
  const summary = node(
    'summary',
    '',
    span('indicator review activity-marker'),
    title,
    ' · ' + heading.count,
  )
  if (metadata) summary.append(metadata)
  const group = node('details', 'event', summary)
  const running = tasks.some((task) => task.status === 'running')
  const choice = openActivities.get(key)
  if (choice && choice.running !== running) openActivities.delete(key)
  group.open = choice?.running === running ? choice.open : running
  // Only remember explicit clicks/keyboard actions. A programmatic toggle
  // during streaming must not pin a block open after the last tool finishes.
  summary.onclick = (e) => {
    e.preventDefault()
    group.open = !group.open
    openActivities.set(key, { running, open: group.open })
  }
  const failed = tasks.filter((task) => task.status === 'failed').length
  if (failed) summary.append(span('neg', ' · ' + failed + t(' con error', ' failed')))
  for (const task of tasks) {
    const waiting = waitingForApproval(state, task)
    const marker = span(
      'step-mark ' + (waiting ? 'waiting' : task.status),
      waiting ? '!' : { running: '◌', done: '✓', failed: '×' }[task.status],
    )
    const icon = toolIcon(task)
    const status = taskStatus(state, task)
    const label = span('step-name', icon ? symbolIcon(icon.symbol) : taskName(task))
    label.title = taskName(task) + ' · ' + status
    label.setAttribute('aria-label', label.title)
    const time = span('step-time', taskTime(task))
    if (task.status === 'running' && task.startedAt) time.dataset.started = String(task.startedAt)
    const row = node('div', 'step ' + (waiting ? 'waiting' : task.status), marker, label)
    if (task.detail) {
      const detail = span('step-details', taskDetail(task, state.path) ?? task.detail)
      detail.title = task.detail
      row.append(detail)
    }
    if (waiting || task.status === 'failed') row.append(span('step-state', status))
    row.append(time)
    group.append(row)
  }
  return group
}

let transcriptCache:
  | {
      scope: string
      count: number
      busy: boolean
      interrupted?: boolean
      last: string
      patches?: unknown
    }
  | undefined
function transcript(autoscroll = true, force = false) {
  const count = state.history.length
  const scope = [state.engine, state.active, state.lang, document.body.classList.contains('light')].join(
    '/',
  )
  const prior = !force && transcriptCache?.scope === scope ? transcriptCache : undefined
  const tail = state.history.at(-1)
  const patches = tail?.changes
  const last = JSON.stringify([
    tail && { ...tail, changes: undefined },
    state.permissions,
    state.busy,
    state.error,
    state.loading,
    !!state.model,
  ])
  if (prior?.count === count && prior.last === last && prior.patches === patches) return
  // A finished turn is immutable. Only the tail can still receive tokens,
  // approvals or file edits, even when a queued turn has already started.
  const start =
    prior && count >= prior.count
      ? Math.max(0, prior.count - Number(prior.busy || prior.interrupted || prior.count === count))
      : 0
  const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 55
  const wasWaiting = log.querySelector('.decision') !== null
  // Preserve folded state, horizontal scroll and syntax highlighting when a
  // confirmed patch is unchanged while the agent streams the rest of its reply.
  const mounted = new Map<string, HTMLElement>()
  if (prior?.busy && prior.count === count) {
    const reply = log.children[count * 2 - 1]
    for (const box of reply?.querySelectorAll<HTMLElement>('[data-change-key]') ?? [])
      mounted.set(box.dataset.changeKey!, box)
  }
  const content = document.createDocumentFragment()
  if (!state.history.length) {
    const cup = span('cup', span('brand-mark'))
    cup.setAttribute('aria-hidden', 'true')
    content.append(
      node(
        'div',
        'turn greeting',
        cup,
        node(
          'div',
          'reply',
          node(
            'div',
            'welcome-title',
            span('strong', 'Binary Coffee'),
            node(
              'div',
              'welcome-tools',
              ...welcomeTools(t).map(([key, glyph, name]) => {
                const label = name + ' · /' + key
                const shortcut = button(key, 'welcome-tool', symbolIcon(glyph))
                shortcut.setAttribute('aria-label', label)
                shortcut.setAttribute('aria-haspopup', 'dialog')
                return shortcut
              }),
            ),
          ),
          node(
            'p',
            'empty',
            state.loading
              ? t('Iniciando el motor…', 'Starting engine…')
              : state.model
                ? t('¿Qué quieres hacer en este proyecto?', 'What would you like to do in this project?')
                : t(
                    'Conecta tu cuenta o elige un modelo para empezar.',
                    'Connect your account or select a model to start.',
                  ),
          ),
          ...(!state.loading && !state.model && state.engine !== 'Demo'
            ? [
                node(
                  'div',
                  'welcome actions',
                  button('connect', 'primary', t('Conectar cuenta', 'Connect account')),
                  button('models', 'muted', t('Elegir modelo', 'Select model')),
                ),
              ]
            : []),
        ),
      ),
    )
  }
  for (let turnIndex = start; turnIndex < count; turnIndex++) {
    const turn = state.history[turnIndex]!
    const prompt = span('')
    const refs = turn.images ?? []
    const prefix = refs.map((_, i) => imageLabel(i)).join(' ')
    for (let i = 0; i < refs.length; i++) prompt.append(pictures.label(refs, i), ' ')
    const text =
      prefix && turn.prompt.startsWith(prefix)
        ? turn.prompt.slice(prefix.length).trimStart()
        : turn.prompt
    for (const run of promptRuns(text)) {
      if (run.link) prompt.append(externalLink(run.link, 'link md-link', run.text))
      else
        for (const part of run.text.split(/(@[\w./-]+)/g))
          prompt.append(part.startsWith('@') ? span('link', part) : part)
    }
    const key = state.active + '/' + turnIndex
    const reply = node('div', 'reply')
    const meta = node('span', 'turn-heading', identity(turn.model))
    if (turn.effort) meta.append(span('muted', '· ' + turn.effort))
    if (turn.elapsedMs && turn.elapsedMs >= 1000) {
      const time = span('quiet', '· ' + duration(turn.elapsedMs))
      if (turn.timing) time.title = '/timings'
      meta.append(time)
    }
    if (turn.outputTokens) meta.append(span('quiet', '· ↓ ' + short(turn.outputTokens) + ' tokens'))
    const inActivity = activityModel(turn)
    if (inActivity && !turn.tasks.length) reply.append(meta)
    for (const [i, part] of turnParts(turn).entries()) {
      const partKey = key + '/part/' + i
      if (typeof part === 'string') {
        reply.append(renderMarkdown(markdown(part), partKey))
        continue
      }
      if (Array.isArray(part)) {
        reply.append(activityRows(part, partKey, inActivity && !meta.parentElement ? meta : undefined))
        continue
      }
      const item = part
      const label = deliveryLabel(item.status, state.lang)
      const line = node(
        'div',
        'intervention',
        span(item.status === 'delivered' ? 'accent' : 'muted', '↗ ' + label),
        span('', item.text),
      )
      if (item.status === 'unconfirmed') {
        const recover = node('button', 'link', t('Recuperar', 'Restore draft'))
        recover.onclick = () => insert(item.text)
        line.append(recover)
      }
      reply.append(line)
    }
    if (!turn.text && !turn.tasks.length && !turn.interrupted) reply.append(span('muted', '…'))
    const latest = turn === state.history.at(-1)
    if (turn.notice) reply.append(node('p', 'link', turn.notice))
    if (turn.interrupted) {
      reply.append(node('small', 'muted', t('Interrumpido', 'Interrupted')))
      if (latest && !state.busy) reply.append(button('resume', 'accent', t('Reanudar →', 'Resume →')))
    }
    const ask = latest ? state.permissions[0] : undefined
    const changes = ask ? permissionTargets(ask) : []
    for (const f of turn.changes ?? []) reply.append(patch(f, key, mounted))
    if (ask) for (const f of changes) reply.append(patch(f, key + '/request/' + ask.id))
    if (latest) {
      if (ask) {
        const tool = turn.tasks.find(
          (task) =>
            task.server &&
            waitingForApproval(state, task) &&
            (task.id === ask.taskID || task.name === ask.action),
        )
        const heat = permissionHeat(ask.action, changes.length)
        const additions = changes.reduce((n, f) => n + f.additions, 0)
        const sentence =
          tool && heat === 'run'
            ? t('Va a llamar a ', 'This will call ') + taskName(tool) + t(' una vez', ' once')
            : permissionConsequence(heat, changes.length, t)
        const allow = button('allow', 'primary', permissionAllow(heat, t))
        if (heat === 'edit' && additions) allow.append(' +' + additions)
        allow.append('  ↵')
        allow.setAttribute('aria-keyshortcuts', 'Enter Control+Enter')
        const kept =
          (heat !== 'edit' || !changes.length) && ask.details && ask.details !== '*'
            ? [node('div', 'details', ask.details)]
            : []
        reply.append(
          node('p', 'consequence', sentence),
          ...kept,
          node(
            'div',
            'decision ' + heat,
            allow,
            button('deny', 'muted', t('Rechazar', 'Reject'), '  Esc'),
            ...(ask.rule
              ? [button('rules', 'link', t('Recordar permiso…', 'Remember permission…'))]
              : []),
          ),
        )
      }
    }
    if (state.engine === 'Demo' && (!latest || !state.busy) && turn.tasks.length)
      reply.append(
        node(
          'div',
          'pos',
          turn.changes?.length
            ? t('✓ Cambio aplicado en la simulación.', '✓ Change applied in the simulation.')
            : t('Cambio descartado', 'Change discarded'),
        ),
      )
    if (!inActivity) reply.append(meta)
    content.append(
      node('div', 'prompt' + (ask ? ' pending' : ''), node('b', '', '❯'), prompt),
      node(
        'div',
        'turn response' + (ask ? ' pending' : ''),
        reply.firstElementChild?.matches('.event') ? span('') : span('dot', '●'),
        reply,
      ),
    )
  }
  if (state.error) content.append(node('div', 'error', state.error))
  // Each turn owns two siblings, the prompt and the response. Keeping the
  // prefix mounted preserves text selection, scroll positions and icons.
  if (!start) log.replaceChildren(content)
  else {
    while (log.childElementCount > start * 2) log.lastElementChild!.remove()
    log.append(content)
  }
  transcriptCache = { scope, count, busy: state.busy, interrupted: tail?.interrupted, last, patches }
  if (autoscroll && (stick || (!wasWaiting && state.permissions.length)))
    log.scrollTop = log.scrollHeight
}
const boardFilter = el<HTMLInputElement>('boardFilter')
const foldedGroups = new Set<string>()
const infoPanel = el('info')
const boardOpen = () => infoPanel.classList.contains('board')
let selectedSession: string | undefined
let deleteTarget: string | undefined
function confirmDelete(id: string) {
  deleteTarget = id
  current = 'delete'
  query.value = ''
  dialog.showModal()
  list(true)
  el('options').querySelector('button')?.focus()
}
let overviewOffset = 0
function toggleBoard(open: boolean, panel = 'sessions') {
  if (dialog.open) dialog.close()
  const overview = el('overview')
  if (!boardOpen()) overviewOffset = overview.scrollTop
  infoPanel.classList.toggle('board', open)
  infoPanel.dataset.section = open ? panel : ''
  const sessions = open && panel === 'sessions'
  boardFilter.hidden = !sessions
  boardFilter.value = ''
  selectedSession = undefined
  updateToggles()
  overview.scrollTop = open ? 0 : overviewOffset
  if (open) {
    shell.classList.remove('hide-side')
    if (small.matches) shell.classList.add('show-side')
    if (sessions) boardFilter.focus()
    else
      el('panel-' + panel)
        .querySelector('button')
        ?.focus({ preventScroll: true })
  } else {
    input.focus({ preventScroll: true })
  }
  sessionList(panel === 'sessions' && !open)
}
function updateToggles() {
  const sessions = infoPanel.dataset.section === 'sessions'
  const boardToggle = el('boardToggle')
  boardToggle.title = sessions
    ? t('Contraer sesiones', 'Collapse sessions')
    : t('Ampliar sesiones', 'Expand sessions')
  boardToggle.setAttribute('aria-label', boardToggle.title)
  boardToggle.setAttribute('aria-expanded', String(sessions))
  boardToggle.replaceChildren(symbolIcon(sessions ? 'shrink' : 'expand'))
  for (const control of infoPanel.querySelectorAll<HTMLButtonElement>('[data-expand]')) {
    const expanded = infoPanel.dataset.section === control.dataset.expand
    control.closest('section')!.classList.toggle('expanded', expanded)
    const label =
      (expanded ? t('Contraer ', 'Collapse ') : t('Ampliar ', 'Expand ')) + control.dataset.name
    control.setAttribute('aria-expanded', String(expanded))
    control.setAttribute('aria-label', label)
    control.title = label
    control.replaceChildren(symbolIcon(expanded ? 'shrink' : 'expand'))
  }
}
function rowFor(item: SessionInfo) {
  const name = title(item, state.lang)
  const group = groupOf(item)
  const busy = item.status === 'busy'
  const note =
    item.status === 'permission'
      ? t('Permiso pendiente', 'Permission pending')
      : item.status === 'error'
        ? t('Revisar error', 'Review error')
        : item.interrupted
          ? t('Interrumpida', 'Interrupted')
          : item.summary || (busy ? t('Preparando…', 'Brewing…') : item.model?.id)
  const indicator = span('indicator ' + group)
  const body = span('session-body', span('session-name', name))
  const closed = !state.open.includes(item.id)
  if (note || closed) {
    const summary = span('summary')
    if (closed) summary.append(span('tab-closed', t('Pestaña cerrada', 'Tab closed')), note ? ' · ' : '')
    summary.append(note || '')
    body.append(summary)
  }
  if (item.pulls?.length) {
    const links = span('pulls')
    for (const ref of item.pulls) {
      const label = checkLabel(ref.checks, state.lang)
      const pull = span('pull ' + (ref.checks ?? ''), symbolIcon('pull'), '#' + ref.number)
      if (label) pull.append(span('check-state', '— ' + label))
      links.append(pull)
    }
    body.append(links)
  }
  const when = span('age', ago(item.updatedAt))
  if (item.updatedAt) when.dataset.time = String(item.updatedAt)
  if (item.unread) {
    when.replaceChildren(span('unread'))
    when.setAttribute('aria-label', t('Nueva respuesta', 'New reply'))
    delete when.dataset.time
  }
  const b = button('select', 'session', indicator, body, when)
  b.dataset.id = item.id
  b.title = [closed && t('Reabrir pestaña', 'Reopen tab'), name, note, item.model?.id]
    .filter(Boolean)
    .join(' · ')
  if (item.id === state.active) {
    b.setAttribute('aria-current', 'true')
    b.classList.add('active')
  }
  return b
}
function sessionList(reveal = false) {
  const container = el('sessionList')
  const before = container.scrollTop
  const search = boardFilter.value.trim().toLowerCase()
  const found = state.sessions.filter((item) =>
    [
      title(item, state.lang),
      item.summary,
      item.model?.id,
      groupLabel(groupOf(item), state.lang),
      ...(item.pulls?.map((p) => '#' + p.number) ?? []),
    ]
      .join(' ')
      .toLowerCase()
      .includes(search),
  )
  const content = document.createDocumentFragment()
  for (const { group, items } of grouped(found)) {
    if (reveal && items.some((item) => item.id === state.active)) foldedGroups.delete(group)
    const folded = !search && foldedGroups.has(group)
    const header = node(
      'button',
      'session-section',
      groupLabel(group, state.lang) + ' · ' + items.length,
      symbolIcon('chevron'),
    )
    header.setAttribute('aria-expanded', String(!folded))
    header.disabled = !!search
    header.onclick = () => {
      if (folded) foldedGroups.delete(group)
      else foldedGroups.add(group)
      selectedSession = undefined
      sessionList()
    }
    content.append(header)
    if (!folded)
      for (const item of items) {
        const row = rowFor(item)
        if (row.dataset.id === selectedSession) row.classList.add('picked')
        const remove = node('button', 'delete-session', '×')
        remove.dataset.id = item.id
        remove.title = t('Eliminar sesión', 'Delete session') + ' · ' + title(item, state.lang)
        remove.setAttribute('aria-label', remove.title)
        remove.onclick = () => confirmDelete(item.id)
        content.append(node('div', 'session-row', row, remove))
      }
  }
  if (!found.length) content.append(node('p', 'muted', t('Sin coincidencias', 'No matching sessions')))
  container.replaceChildren(content)
  container.scrollTop = before
  if (reveal) container.querySelector('.active')?.scrollIntoView({ block: 'nearest' })
}
boardFilter.oninput = () => {
  selectedSession = undefined
  sessionList()
  el('sessionList').scrollTop = 0
}
boardFilter.onkeydown = (e) => {
  if (!['ArrowUp', 'ArrowDown', 'Enter'].includes(e.key)) return
  e.preventDefault()
  e.stopPropagation()
  const rows = Array.from(el('sessionList').querySelectorAll<HTMLButtonElement>('.session'))
  if (!rows.length) return
  // An incoming event can move a row to another group while it is selected.
  let selectedIndex = rows.findIndex((row) => row.dataset.id === selectedSession)
  if (e.key === 'Enter') {
    if (selectedSession && selectedIndex < 0) return
    return rows[Math.max(selectedIndex, 0)]?.click()
  }
  rows[selectedIndex]?.classList.remove('picked')
  selectedIndex =
    selectedIndex < 0
      ? e.key === 'ArrowDown'
        ? 0
        : rows.length - 1
      : (selectedIndex + (e.key === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length
  selectedSession = rows[selectedIndex]?.dataset.id
  rows[selectedIndex]?.classList.add('picked')
  rows[selectedIndex]?.scrollIntoView({ block: 'nearest' })
}
setInterval(() => {
  for (const entry of document.querySelectorAll<HTMLElement>('.age[data-time]')) {
    const label = ago(Number(entry.dataset.time))
    if (entry.textContent !== label) entry.textContent = label
  }
}, 30000)
let tabKey = ''
let sessionKey = ''
function navigation() {
  const entries = new Map(state.sessions.map((item) => [item.id, item]))
  const nextTabs = JSON.stringify([
    state.lang,
    state.active,
    document.body.classList.contains('light'),
    state.open.map((id) => {
      const item = entries.get(id)!
      return [id, item.title, item.model?.id, item.model?.icon, item.status]
    }),
  ])
  const nextSessions = JSON.stringify([
    state.lang,
    state.active,
    state.open,
    state.sessions.map((item) => [
      item.id,
      item.title,
      item.summary,
      item.model?.id,
      item.status,
      item.pulls,
      item.unread,
      item.interrupted,
      item.locked,
      item.updatedAt && Math.floor(item.updatedAt / 1000),
    ]),
  ])
  if (sessionKey !== nextSessions) {
    sessionKey = nextSessions
    el('sessionCount').textContent = sessionCount(state, state.lang)
    sessionList(el('tabs').querySelector('[aria-selected=true]')?.id !== 'tab-' + state.active)
  }
  if (tabKey === nextTabs) return
  tabKey = nextTabs
  const tabs = el('tabs')
  const previous = el('tabs').scrollLeft
  const selected = tabs.querySelector('[aria-selected=true]')?.id
  const focused = document.activeElement?.getAttribute('role') === 'tab'
  const renderTab = (item: SessionInfo) => {
    const name = title(item, state.lang)
    const b = button('select', '')
    if (item.model) b.append(icon(item.model.icon))
    else b.append(span('quiet', '›'))
    b.append(span('tab-name', name))
    const status = { idle: '', busy: '◌', permission: '!', error: '×', unread: '●' }[item.status]
    const note = {
      idle: '',
      busy: t('Trabajando', 'Working'),
      permission: t('Permiso pendiente', 'Permission pending'),
      error: 'Error',
      unread: t('Nueva respuesta', 'New reply'),
    }[item.status]
    if (status)
      b.append(space(), span('tab-status ' + (item.status === 'error' ? 'neg' : 'accent'), status))
    b.dataset.id = item.id
    b.title = [name, item.model?.id, note].filter(Boolean).join(' · ')
    b.setAttribute('aria-label', b.title)
    b.id = 'tab-' + item.id
    b.setAttribute('role', 'tab')
    b.tabIndex = state.active === item.id ? 0 : -1
    b.setAttribute('aria-selected', String(state.active === item.id))
    b.setAttribute('aria-controls', 'log')
    return b
  }
  tabs.replaceChildren(
    ...state.open.map((id) => {
      const entry = entries.get(id)!
      const tab = node('div', 'tab' + (state.active === id ? ' active' : ''), renderTab(entry))
      tab.setAttribute('role', 'presentation')
      const close = node('button', 'close', '×')
      close.title =
        t('Cerrar y eliminar sesión', 'Close and delete session') + ' · ' + title(entry, state.lang)
      close.setAttribute('aria-label', close.title)
      close.dataset.id = id
      close.onclick = () => confirmDelete(id)
      tab.append(close)
      return tab
    }),
  )
  tabs.scrollLeft = previous
  const target = 'tab-' + state.active
  log.setAttribute('aria-labelledby', target)
  if (selected !== target) {
    el(target).parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  if (focused) el(target).focus({ preventScroll: true })
}
function symbolIcon(id: string) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const use = document.createElementNS(svg.namespaceURI, 'use')
  svg.setAttribute('aria-hidden', 'true')
  use.setAttribute('href', '#' + id)
  svg.append(use)
  return svg
}
let lastSidebar = ''
function sidebar() {
  const info = el('overview')
  const used = percent(state)
  const tasks = state.history.at(-1)?.tasks ?? []
  const changes = state.changes
  const reviewable = state.options && changes.length ? reviewTargets(state).length : 0
  const key = JSON.stringify([
    reviewable,
    state.busy,
    state.active,
    state.lang,
    state.model?.id,
    state.model?.context,
    state.tokens,
    tasks.filter((task) => task.server && task.status === 'running').map((task) => task.server),
    state.todos,
    state.permissions.map((p) => p.id),
    changes.map((f) => [f.file, f.additions, f.deletions]),
    state.services,
    state.skills,
  ])
  if (lastSidebar === key) return
  lastSidebar = key
  const offset = info.scrollTop
  const previous = new Map(
    Array.from(info.querySelectorAll<HTMLElement>('.panel-list'), (list) => [list.id, list.scrollTop]),
  )
  const group = (id: string, title: string, count: string, items: Child[], more?: Child) => {
    const heading = node('h2', 'flex', title, space())
    if (id !== 'context') {
      const toggle = node('button', 'expand-panel')
      toggle.dataset.expand = id
      toggle.dataset.name = title
      toggle.setAttribute('aria-controls', id + 'List')
      toggle.onclick = () => toggleBoard(infoPanel.dataset.section !== id, id)
      heading.append(toggle)
    }
    heading.append(span(id === 'context' ? 'accent' : 'muted', count))
    const section = node('section', 'group', heading)
    section.id = 'panel-' + id
    if (items.length) {
      const list = node('div', id === 'context' ? '' : 'panel-list', ...items)
      list.id = id + 'List'
      list.setAttribute('aria-label', title)
      section.append(list)
    } else {
      const empty = node('p', 'panel-empty muted', t('Todavía no hay elementos.', 'No items yet.'))
      empty.id = id + 'List'
      section.append(empty)
    }
    if (more) section.append(more)
    return section
  }
  const total = state.services.length
  const active = state.services.filter((m) => m.status === 'connected').length
  const pending = new Set(
    tasks.filter((task) => waitingForApproval(state, task)).map((task) => task.server),
  )
  const running = new Set(
    tasks
      .filter((task) => task.status === 'running' && !waitingForApproval(state, task))
      .map((task) => task.server),
  )
  const priority = (name: string) => (running.has(name) ? 2 : pending.has(name) ? 1 : 0)
  const services = [...state.services].sort((a, b) => priority(b.name) - priority(a.name))
  info.replaceChildren(
    group('context', t('Contexto', 'Context'), used + '%', [
      node(
        'div',
        'bar',
        ...Array.from({ length: 32 }, (_, i) => node('i', i < Math.round(used * 0.32) ? 'on' : '')),
      ),
      node(
        'div',
        'muted',
        short(state.tokens) +
          ' / ' +
          (state.model?.context ? short(state.model.context) : '—') +
          ' tokens',
      ),
    ]),
    group(
      'tasks',
      t('Tareas', 'Tasks'),
      todoCount(state.todos),
      state.todos.map((task) =>
        node(
          'div',
          'task',
          span(
            ['cancelled', 'pending'].includes(task.status) ? 'quiet' : 'accent',
            todoMark[task.status],
          ),
          span(task.status === 'in_progress' ? 'strong' : 'muted', task.content),
        ),
      ),
    ),
    group(
      'changes',
      t('Cambios', 'Changes'),
      String(changes.length),
      changes.map((f) => {
        const link = button(
          'showDiff',
          '',
          symbolIcon('file'),
          span('name', f.file.split(/[\\/]/).at(-1)!),
          space(),
          ...stats(f),
        )
        link.dataset.file = f.file
        link.title = f.file
        return link
      }),
      reviewable && !state.busy
        ? button('changes', 'accent', t('Revisar cambios', 'Review changes') + ' · ' + reviewable + ' →')
        : undefined,
    ),
    group(
      'mcp',
      'MCP',
      active + '/' + total,
      services.map((m) => {
        const using = running.has(m.name)
        return button(
          'mcp',
          'service' + (using ? ' in-use' : pending.has(m.name) ? ' waiting' : ''),
          span(
            using
              ? 'accent'
              : m.status === 'connected'
                ? 'pos'
                : m.status === 'failed'
                  ? 'neg'
                  : 'quiet',
            using ? '◉' : '●',
          ),
          span('name', m.name),
          space(),
          node(
            'small',
            '',
            using
              ? t('En uso', 'In use')
              : pending.has(m.name)
                ? t('Pendiente', 'Pending')
                : statusLabel(state, m.status),
          ),
        )
      }),
      button(
        'mcp',
        'accent',
        total > 3 ? t('Ver los ', 'View all ') + total + ' MCP →' : t('Gestionar MCP →', 'Manage MCP →'),
      ),
    ),
    group(
      'skills',
      t('Habilidades', 'Skills'),
      String(state.skills.length),
      state.skills.map((sk) => {
        const b = button(
          'skill',
          '',
          span('link', '/' + sk.name),
          space(),
          span('muted', sk.description),
        )
        b.dataset.value = sk.name
        b.title = sk.description
        return b
      }),
      state.skills.length > 5
        ? button(
            'skills',
            'accent',
            t('Ver las ', 'View all ') + state.skills.length + t(' habilidades →', ' skills →'),
          )
        : undefined,
    ),
  )
  updateToggles()
  info.scrollTop = offset
  for (const list of info.querySelectorAll<HTMLElement>('.panel-list')) {
    list.scrollTop = previous.get(list.id) ?? 0
  }
}

let queueKey = ''
function drawQueue() {
  const queue = el('queue')
  const key = JSON.stringify([
    state.active,
    state.lang,
    state.queued.map((q) => q.id),
    canSteer(state),
    state.queuePaused,
    state.busy,
  ])
  if (key === queueKey) return
  queueKey = key
  queue.hidden = !state.queued.length
  queue.replaceChildren(
    ...state.queued.map((item, i) => {
      const label = state.queuePaused ? t('En pausa', 'Paused') : t('En cola', 'Queued')
      const preview = span('queued-text', item.text)
      preview.title = item.text
      const row = node(
        'div',
        'queued',
        span(i ? 'quiet' : 'accent', (i ? '↳' : label) + ' ' + (i + 1) + '/' + state.queued.length),
        preview,
      )
      if (!i && !state.queuePaused) {
        row.append(
          span('auto-send', t('Se enviará al terminar el turno', 'Sends automatically after this turn')),
        )
      }
      if (canSteer(state) && !item.skill && !item.images?.length) {
        const steer = node('button', 'link steer', t('↗ Intervenir', '↗ Steer now'))
        steer.title = t('Enviar al agente en su próximo paso', 'Send to the agent at the next step')
        steer.onclick = () => {
          steer.disabled = true
          void sync({ type: 'steer', id: item.id })
          input.focus({ preventScroll: true })
        }
        row.append(steer)
      }
      if (!i && state.queuePaused && !state.busy) {
        const resume = node('button', 'link resume', t('Reanudar', 'Resume') + ' · Ctrl ↵')
        resume.onclick = () => {
          void sync({ type: 'resumeQueue' })
          input.focus({ preventScroll: true })
        }
        row.append(resume)
      }
      const remove = node('button', 'remove muted', '×')
      remove.title = t('Quitar de la cola', 'Remove from queue')
      remove.setAttribute('aria-label', remove.title + ' · ' + (i + 1))
      remove.onclick = () => {
        void sync({ type: 'unqueue', id: item.id })
        input.focus({ preventScroll: true })
      }
      row.append(remove)
      return row
    }),
  )
}

let clock: ReturnType<typeof setInterval> | undefined
function progress() {
  if (dialog.open && current === 'timings') list()
  const bar = el('activity')
  if (bar.hidden === state.busy) bar.hidden = !state.busy
  if (!state.busy) {
    clearInterval(clock)
    clock = undefined
    return
  }
  for (const time of log.querySelectorAll<HTMLElement>('[data-started]')) {
    const value = duration(Date.now() - Number(time.dataset.started))
    if (value !== time.textContent) time.textContent = value
  }
  const { label, info, tool } = activity(state)
  const phase = el('phase')
  const icon = tool && toolIcon(tool)
  const title = tool ? label + ' · ' + taskName(tool) : label + '…'
  if (phase.title !== title) {
    phase.title = title
    phase.setAttribute('aria-label', title)
    phase.replaceChildren(icon ? symbolIcon(icon.symbol) : title)
  }
  const line = '(' + info + ')'
  if (el('metrics').textContent !== line) el('metrics').textContent = line
  clock ??= setInterval(progress, 1000)
}
const questions = el('questions')
function drawQuestions() {
  const form = state.permissions.length ? undefined : state.questions[0]
  const key = form ? state.active + '/' + form.id : ''
  if (questions.dataset.form === key) return
  questions.dataset.form = key
  questions.replaceChildren()
  questions.hidden = !form
  if (!form) return
  questions.append(span('accent', form.title))
  const read = form.fields.map((field, i) => {
    const group = node('fieldset', '', node('legend', 'strong', field.title))
    if (field.description) group.append(node('p', 'muted', field.description))
    const custom = node('input', 'custom-answer')
    const options = field.options.map((opt, j) => {
      const choice = node('input')
      choice.type = field.multiple ? 'checkbox' : 'radio'
      choice.name = 'field-' + i
      choice.onchange = () => {
        if (!field.multiple) custom.value = ''
      }
      const label = node('label', '', choice, span('', opt.label))
      if (opt.description) label.append(span('muted', opt.description))
      group.append(label)
      return { choice, j }
    })
    if (field.custom) {
      custom.placeholder = t('Escribe tu respuesta', 'Type your answer')
      custom.maxLength = 8192
      custom.autocomplete = 'off'
      custom.setAttribute('aria-label', field.title)
      custom.oninput = () => {
        if (!field.multiple) for (const { choice } of options) choice.checked = false
      }
      group.append(custom)
    }
    questions.append(group)
    return () => {
      const choices = options.filter(({ choice }) => choice.checked).map(({ j }) => j)
      const text = custom.value.trim()
      const invalid = field.required && !choices.length && !text
      group.classList.toggle('missing', invalid)
      if (!invalid) return { choices, text }
    }
  })
  const send = node('button', 'primary', t('Responder', 'Answer'), '  Ctrl ↵')
  const skip = node('button', 'muted', t('Cancelar turno', 'Cancel turn'), '  Esc')
  const hint = span('neg')
  questions.append(node('div', 'decision', send, skip, hint))
  async function settle(skipForm: boolean) {
    if (!form || questions.dataset.form !== key || send.disabled) return
    const answers = skipForm ? undefined : read.map((get) => get()).filter((x) => x !== undefined)
    if (answers && answers.length !== read.length) {
      hint.textContent = t('Faltan respuestas', 'Complete the required fields')
      questions.querySelector<HTMLElement>('.missing input')?.focus()
      return
    }
    send.disabled = skip.disabled = true
    await sync({ type: 'answer', id: form.id, answers })
    send.disabled = skip.disabled = false
    if (state.error) hint.textContent = state.error
  }
  send.onclick = () => void settle(false)
  skip.onclick = () => void settle(true)
}
function chooseProject(choice: ProjectChoice) {
  if (state.startup?.phase !== 'ask') return
  state.startup.phase = choice === 'quit' ? 'closed' : 'opening'
  drawStartup()
  void sync({ type: 'openProject', choice })
}
function drawStartup() {
  const info = state.startup!
  const language = startupText(state.lang, state.mode)
  document.documentElement.lang = state.lang
  const ask = info.phase === 'ask'
  el('startVersion').textContent = 'v' + version
  startup
    .querySelector('.start-project')!
    .replaceChildren(
      symbolIcon('repository'),
      span('', state.workspace),
      ...(info.branch ? [symbolIcon('branch'), span('link', info.branch)] : []),
    )
  el('trustTitle').textContent = ask
    ? language.heading
    : info.phase === 'opening'
      ? language.opening + '…'
      : language.closed
  el('trustPath').textContent = info.directory
  el('trustRoot').hidden = info.directory === info.root
  el('trustRoot').textContent = language.root + ' · ' + info.root
  el('trustDetail').textContent = language.detail
  el('trustScope').textContent = language.scope
  el('trustScope').classList.toggle('danger', state.mode === 'bypass')
  for (const id of ['trustDetail', 'trustScope', 'startChoices']) el(id).hidden = !ask
  if (!ask) return
  const choices = language.choices.map(({ id, label, key }) => {
    const button = node('button', '', span('marker', '›'), label, space(), node('kbd', '', key))
    button.dataset.choice = id
    button.onclick = () => chooseProject(id)
    return button
  })
  el('startChoices').replaceChildren(...choices)
  choices[info.preferTrust ? 0 : 1]!.focus({ preventScroll: true })
}
const steerButton = el<HTMLButtonElement>('steer')
steerButton.onclick = () => void submit(true)
function updateSendButton() {
  if (!state) return
  steerButton.hidden =
    !canSteer(state) ||
    !input.value.trim() ||
    !!state.images.length ||
    input.value.trimStart().startsWith('/')
  if (!steerButton.hidden) {
    const label = t('↗ Intervenir', '↗ Steer now')
    if (steerButton.textContent !== label) steerButton.textContent = label
    steerButton.title = t('Enviar en el próximo paso (Alt+S)', 'Send at the next step (Alt+S)')
  }
  const button = el<HTMLButtonElement>('sendButton')
  const stop = state.busy && !input.value.trim() && !state.images.length
  const action = stop ? 'stop' : 'submit'
  const title = stop
    ? t('Detener turno', 'Stop turn')
    : state.busy
      ? t('Poner en cola (Enter)', 'Queue message (Enter)')
      : t('Enviar (Enter)', 'Send (Enter)')
  if (button.dataset.action !== action) {
    button.dataset.action = action
    button.replaceChildren(symbolIcon(stop ? 'stop' : 'send'))
  }
  if (button.title !== title) button.title = title
  const label = state.busy ? title : t('Enviar', 'Send')
  if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label)
}
let chromeKey = ''
function drawControls() {
  const repos = state.repositories ?? []
  const key = JSON.stringify([
    state.lang,
    state.engine,
    state.loading,
    state.busy,
    canSteer(state),
    state.mode,
    state.agent,
    state.model,
    state.options?.revision,
    state.effort,
    state.workspace,
    state.path,
    state.branch,
    repos,
    state.canActivate,
    state.connections,
    state.models.length,
    document.body.classList.contains('light'),
  ])
  if (chromeKey === key && input.disabled === state.loading) return
  chromeKey = key
  translate()
  const primary = repos[0]
  el('workspace').textContent = primary?.name ?? state.workspace
  el('branchName').textContent = state.branch || primary?.branch || t('Sin Git', 'No Git')
  el('repoCount').textContent = repos.length > 1 ? '+' + (repos.length - 1) : ''
  el('project').title =
    repos.map((repo) => repo.name + ' · ' + repo.branch).join('\n') || state.workspace
  const path = el<HTMLButtonElement>('projectPath')
  path.querySelector('span')!.textContent = state.path ?? state.workspace
  path.title += ' · ' + (state.path ?? state.workspace)
  path.disabled = !state.path
  el('engine').textContent = state.engine
  el('status').textContent =
    state.engine === 'Demo'
      ? t('Datos simulados · Sin conexión', 'Simulated data · Offline')
      : state.loading
        ? t('Iniciando…', 'Starting…')
        : state.busy
          ? t('Trabajando · Esc para cancelar', 'Working · Esc to cancel')
          : subscriptionStatus(state) || t('Sesión local', 'Local session')
  if (state.canActivate)
    el('status').replaceChildren(
      t('Datos simulados · ', 'Simulated data · '),
      button('connect', 'link', t('Conectar mi cuenta', 'Connect my account')),
    )
  for (const control of shell.querySelectorAll<HTMLButtonElement>('[data-mode]')) {
    control.setAttribute(
      'aria-pressed',
      String(control.dataset.mode === (state.mode === 'bypass' ? 'agent' : state.mode)),
    )
    control.disabled = state.busy
  }
  el('agent').textContent = agentLabel(state, state.agent)
  el('modelName').replaceChildren(
    ...(state.options?.routing ? ['/router · '] : []),
    ...(state.model ? [icon(state.model.icon), state.model.id] : [t('Elegir modelo', 'Select model')]),
  )
  el('billing').textContent = accountLabel(state)
  el('perms').textContent = approvalLabel(state)
  el('perms').parentElement!.classList.toggle('danger', state.mode === 'bypass')
  el('effort').textContent = '/effort ' + effortLabel(state) + ' ▾'
  el<HTMLButtonElement>('effort').disabled = state.busy
  el('effort').title = t('Esfuerzo del modelo', 'Model effort')
  input.disabled = state.loading
}
function paintAwaiting() {
  const ask = state.permissions[0]
  const files = ask ? permissionTargets(ask) : []
  const heat = ask ? permissionHeat(ask.action, files.length) : ''
  document.body.classList.toggle('awaiting', !!ask)
  if ((document.body.dataset.heat ?? '') !== heat) document.body.dataset.heat = heat
  input.placeholder = ask
    ? t('Hay una decisión pendiente', 'A decision is waiting')
    : state.busy
      ? canSteer(state)
        ? t('Enter para poner en cola · Alt+S para intervenir', 'Enter to queue · Alt+S to steer')
        : t('Escribe otro mensaje · Enter para ponerlo en cola', 'Type a follow-up · Enter to queue')
      : t('Escribe una instrucción o usa / para explorar', 'Type a message or use / to explore')
}
// The last turn is replaced as tools stream. Restore a focused decision on
// redraw, but never take focus back from someone typing a follow-up.
let focusedRequest = ''
function focusPermission(previous?: string) {
  const request = state.permissions[0]
  if (!request) {
    focusedRequest = ''
    if (previous) input.focus({ preventScroll: true })
    return false
  }
  if (document.querySelector('dialog[open]')) return false
  const key = state.active + '/' + request.id
  const fresh = focusedRequest !== key
  if (!fresh && !previous) return false
  const target = fresh || !['deny', 'rules'].includes(previous ?? '') ? 'allow' : previous
  const control = log.querySelector<HTMLButtonElement>(`[data-action="${target}"]`)
  if (!control) return false
  focusedRequest = key
  if (control !== document.activeElement) control.focus({ preventScroll: true })
  if (fresh) control.scrollIntoView({ block: 'nearest' })
  return true
}
function draw() {
  if (startup.hidden === !!state.startup) startup.hidden = !state.startup
  if (workspaceFrame.hidden !== !!state.startup) workspaceFrame.hidden = !!state.startup
  if (state.startup) {
    document.body.classList.remove('awaiting')
    delete document.body.dataset.heat
    return drawStartup()
  }
  const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 55
  drawControls()
  paintAwaiting()
  pictures.draw()
  updateSendButton()
  progress()
  navigation()
  drawQueue()
  const decision = log.querySelector<HTMLButtonElement>('.decision button:focus')?.dataset.action
  transcript()
  drawQuestions()
  if (stick) log.scrollTop = log.scrollHeight
  sidebar()
  if (dialog.open) list()
  desk.refresh()
  review.refresh()
  focusPermission(decision)
}

async function sync(action?: TabAction) {
  try {
    if (action && ['new', 'select', 'close', 'delete', 'activate', 'worktree'].includes(action.type))
      await saveDraft()
    const data = await transport.snapshot(rev, state?.active ?? '', action)
    if (!data || data.revision < rev) return
    if (
      action?.type === 'restore' &&
      !data.state.error &&
      data.state.history.some((t) => t.checkpoints?.some((p) => p.id === action.id && p.undone))
    )
      notify(t('Edición deshecha', 'Edit undone'), true)
    if (action?.type === 'decideEdit' || action?.type === 'restore') transcriptCache = undefined
    if (action?.type === 'compact' && data.state.summary)
      notify(
        t('Contexto comprimido · Historial local intacto', 'Context compacted · Local history retained'),
        true,
      )
    const upgrading = state && state.engine !== data.state.engine
    const first = !state || upgrading || !!state.startup
    const switched = state && state.active !== data.state.active
    const newTurn = !first && !switched && data.state.history.length > state.history.length
    if (upgrading) {
      foldedCode.clear()
      rawViews.clear()
      openActivities.clear()
      offsets.clear()
      index = 0
      query.value = ''
    }
    const signedIn = state?.auth && data.state.connected && !data.state.auth
    if (first) input.value = data.state.draft ?? ''
    const focus = !state || input.disabled || switched
    const started = !state?.busy && data.state.busy
    if (switched) {
      offsets.set(state.active, log.scrollTop)
      input.value = data.state.draft ?? ''
      if (!upgrading) dialog.close()
      shell.classList.remove('show-side')
    }
    rev = data.revision
    state = localizedView(data.state)
    if (action?.type === 'send' && state.error && state.draft && !input.value) input.value = state.draft
    if (action?.type === 'delete' && !state.sessions.some((item) => item.id === action.id)) {
      offsets.delete(action.id)
      for (const store of [foldedCode, rawViews, openActivities])
        for (const key of store.keys()) if (key.startsWith(action.id + '/')) store.delete(key)
      notify(t('Sesión eliminada', 'Session deleted'), true)
    }
    files = data.files
    document.body.classList.toggle('no-motion', !data.motion)
    draw()
    if (transport.live && started && !pending) {
      clearTimeout(watchTimer)
      watchTimer = setTimeout(watch, 30)
    }
    if (signedIn && dialog.open && current === 'connect') command('models')
    if (switched)
      log.scrollTop = state.permissions.length
        ? log.scrollHeight
        : (offsets.get(state.active) ?? log.scrollHeight)
    else if (newTurn) log.scrollTop = log.scrollHeight
    if (
      !state.startup &&
      !state.permissions.length &&
      (focus || first) &&
      !dialog.open &&
      !boardOpen() &&
      !input.disabled
    )
      input.focus()
  } catch {
    if (state?.startup) el('trustTitle').textContent = t('Sesión desconectada', 'Disconnected')
    el('status').textContent = state?.lang === 'es' ? 'Sesión desconectada' : 'Disconnected'
    if (dialog.open)
      el('hint').textContent = state?.lang === 'es' ? 'Sesión desconectada' : 'Disconnected'
    input.disabled = true
    rev = -1
  }
}
const authSelection = new Map<string, string>()
const pickerMenu = () =>
  menu(
    current === 'changes' ? { ...state, review: undefined } : state,
    current,
    files,
    deleteTarget,
    authSelection,
  )
const choices = () => filter(pickerMenu().choices, query.value)
function switchMethod(i: number, method: Connection) {
  authSelection.set(method.provider, method.id)
  index = i
  list()
  query.focus({ preventScroll: true })
}
function repositoryControls(path: string) {
  const repo = state.repositories?.find((item) => item.path === path)
  const tools = node('div', 'repo-tools')
  tools.setAttribute('role', 'group')
  tools.setAttribute('aria-label', repo?.name ?? state.workspace)
  const noGit = t('Sin repositorio Git', 'No Git repository')
  const base = repo?.github && 'https://github.com/' + repo.github
  for (const [id, label, suffix] of [
    ['github', t('Abrir en GitHub', 'Open on GitHub'), ''],
    ['pull', 'Pull requests', '/pulls'],
  ] as const) {
    const glyph = id === 'github' ? icon(id) : symbolIcon(id)
    const control = base ? externalLink(base + suffix, '', glyph) : node('button', '', glyph)
    control.setAttribute('aria-label', label)
    control.title = label
    if (control instanceof HTMLButtonElement) {
      control.disabled = true
      control.title += ' · ' + (repo ? t('Sin origen de GitHub', 'No GitHub origin') : noGit)
    }
    tools.append(control)
  }
  const execute = transport.git
  for (const [action, glyph, label] of [
    ['fetch', 'git-fetch', 'Fetch'],
    ['push', 'git-push', 'Push'],
    ['pull', 'git-pull', 'Pull'],
    ['switch', 'branch', t('Cambiar rama', 'Switch branch')],
  ] as const) {
    const control = actionIcon(glyph, label)
    let reason = ''
    if (!repo) reason = noGit
    else if (!state.canManageGit || !execute)
      reason = t('Requiere una carpeta de confianza', 'Requires a trusted folder')
    else if (action !== 'switch' && !repo.hasOrigin) reason = t('Falta origin', 'No origin remote')
    else if ((action === 'push' || action === 'pull') && repo.detached) reason = 'Detached HEAD'
    else if (state.sessions.some((s) => s.locked))
      reason = t('Hay una tarea en curso', 'Work in progress')
    if (reason) {
      control.disabled = true
      control.title += ' · ' + reason
    } else if (repo && execute) {
      control.onclick = () =>
        gitDialog(repo, action, label, state.active, execute, t, state.engine === 'Demo')
    }
    tools.append(control)
  }
  return tools
}
function list(reset = false) {
  dialog.dataset.view = current
  const { title, hint, choices: all } = pickerMenu()
  drawAuth()
  el('pickerTitle').textContent = title
  el('methodKeys').hidden = current !== 'connect' || !all.some((item) => (item.methods?.length ?? 0) > 1)
  const items = filter(all, query.value)
  el('hint').textContent =
    all.length && !items.length
      ? t('Sin coincidencias. Prueba otro filtro.', 'No results. Try another filter.')
      : hint
  if (reset) index = initialChoice(state, current, items)
  index = Math.max(0, Math.min(index, items.length - 1))
  el('options').replaceChildren(
    ...items.map((item, i) => {
      const option = node(
        'button',
        'choice' + (i === index ? ' active' : '') + (item.icon ? ' with-icon' : ''),
      )
      if (item.icon === 'brand') {
        option.append(span('brand-mark'))
      } else if (item.icon) {
        const img = icon(item.icon)
        if (i > 11) img.loading = 'lazy'
        option.append(img)
      }
      const caption = span('choice-text', span('model-id', item.name))
      if (item.note) caption.append(node('small', '', item.note))
      if (item.action?.type === 'effort') caption.classList.add('effort-level')
      option.append(caption)
      if (item.active)
        option.append(
          span(
            'tag current',
            current === 'connect' ? t('Configurado', 'Configured') : t('Actual', 'Current'),
          ),
        )
      option.onclick = () => {
        index = i
        choose(item)
      }
      if (current === 'repos' && item.copyPath) {
        option.title = item.copyPath
        return node('div', 'repo-row', option, repositoryControls(item.copyPath))
      }
      if (item.toggle !== undefined) {
        option.setAttribute('role', 'switch')
        option.setAttribute('aria-label', item.name)
        option.setAttribute('aria-checked', String(item.toggle))
        option.disabled = !item.action
        option.append(span('server-switch'))
      }
      if (item.methods && item.methods.length > 1) {
        const controls = node('div', 'modes auth-switch')
        controls.setAttribute('role', 'group')
        controls.setAttribute('aria-label', item.name)
        for (const { method, label, selected, title, alternate } of authOptions(state, item)) {
          const control = node('button', '', label)
          if (alternate) control.setAttribute('aria-label', title)
          else {
            control.dataset.kind = method.kind
            control.setAttribute('aria-pressed', String(selected))
          }
          control.title = title
          control.onclick = () => switchMethod(i, method)
          controls.append(control)
        }
        return node('div', 'connection-row', option, controls)
      }
      if (item.action?.type === 'delete') option.classList.add('confirm-delete')
      return option
    }),
  )
  el('options').querySelector('.active')?.scrollIntoView({ block: 'nearest' })
}
function choose(item: Choice | undefined) {
  if (!item || (item.toggle !== undefined && !item.action)) return
  if (item.restore) {
    deleteTarget = item.restore
    current = 'restore'
    query.value = ''
    list(true)
    el('options').querySelector('button')?.focus()
    return
  }
  if (item.action?.type === 'inspectEdit') {
    dialog.close()
    return void review.open(item.action.id)
  }
  if (
    item.action?.type === 'symbols' ||
    item.action?.type === 'forgetRule' ||
    item.action?.type === 'autoCompact'
  ) {
    query.value = ''
    return void sync(item.action)
  }
  if (item.action?.type === 'mcp') {
    el('hint').textContent = t('Actualizando…', 'Updating…')
    query.focus({ preventScroll: true })
    void sync(item.action)
    return
  }
  if (item.action?.type === 'auth' || item.action?.type === 'activate') {
    if (state.authBusy || authPending) return
    el('hint').textContent = t('Conectando…', 'Connecting…')
    index = 0
    query.value = ''
    query.focus()
    if (item.action.type === 'auth') void requestAuth(item.action)
    else void sync(item.action)
    return
  }
  if (!item.command || !isMenu(item.command) || isPanel(item.command)) dialog.close()
  if (item.copyPath) return void copyText(item.copyPath)
  if (item.command) return command(item.command)
  if (item.action) void sync(item.action)
  if (item.insert) insert(item.insert)
}
function insert(text: string) {
  if (input.value.length + text.length - (input.selectionEnd - input.selectionStart) > 64000)
    return notify(
      t(
        'El borrador supera 64 000 caracteres. Selecciona menos texto.',
        'Draft exceeds 64,000 characters. Select less text.',
      ),
      false,
    )
  input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end')
  updateSendButton()
  void saveDraft()
  input.focus()
}
let waitingForImages = false
async function submit(steer = false) {
  if (!state || state.loading) return
  const work = pictures.pending()
  if (work) {
    if (waitingForImages) return
    waitingForImages = true
    const source = state.active,
      draft = input.value
    const ok = await work
    waitingForImages = false
    if (!ok || source !== state.active || input.value !== draft || pictures.pending()) return
  }
  if (!input.value.trim() && !state.images.length) {
    if (!state.model) command('connect')
    return
  }
  clearTimeout(draftTimer)
  const result = parse(state, input.value)
  if (steer) {
    if (
      !canSteer(state) ||
      state.images.length ||
      typeof result === 'string' ||
      result.type !== 'send' ||
      result.skill
    )
      return
    result.steer = true
  }
  if (typeof result === 'string') {
    if (input.value.trim().startsWith('/')) {
      input.value = ''
      updateSendButton()
      void saveDraft()
    }
    command(result)
    return
  }
  if (result.type === 'symbols') {
    input.value = ''
    updateSendButton()
    await saveDraft()
    command('index')
    await sync(result)
    return
  }
  if (
    result.type === 'debug' &&
    (state.busy || state.mode === 'ask' || !state.options || !result.file || result.file.length > 1024)
  )
    return command('debug')
  if (result.type === 'configure') {
    await sync(result)
    if (state.options?.revision !== result.options.revision + 1)
      return notify(t('No se pudo guardar', 'Could not save'), false)
    input.value = ''
    updateSendButton()
    await saveDraft()
    notify(t('Guardado en el proyecto', 'Saved for this project'), true)
    return
  }
  if (result.type === 'mode' || result.type === 'effort') {
    if (state.busy)
      return notify(
        t('Espera a que termine el turno para cambiarlo.', 'Change this after the current turn.'),
        false,
      )
    input.value = ''
    await saveDraft()
    await sync(result)
    return
  }
  if (!state.model) return command('models')
  if (
    result.type === 'team' &&
    (state.busy ||
      state.images.length ||
      result.goal.length > 4000 ||
      state.mode === 'ask' ||
      !state.canIsolate)
  )
    return command('team')
  if (!state.agent || input.value.length > 64000) return
  if (result.type === 'send') {
    if (result.text.length > 64000 || !result.text.trim())
      return notify(t('Revisa la longitud del mensaje.', 'Check message length.'), false)
    const chosen = routeModel(
      state.options,
      state.models,
      state.model,
      result.text,
      !!state.images.length,
      meetsThreshold(state, state.model) ? 0 : state.tokens,
    )
    if (!chosen)
      return notify(
        t('Ningún modelo cumple los límites de /router.', 'No model meets the /router constraints.'),
        false,
      )
    if (state.images.length && chosen.vision === false)
      return notify(
        t('Elige un modelo que acepte imágenes.', 'Select a model that supports images.'),
        false,
      )
    if (state.images.length) result.imageIDs = state.images.map((ref) => ref.id)
  }
  if (state.busy && state.queued.length >= queueLimit)
    return notify(
      t(
        'La cola está llena. Quita un mensaje para continuar.',
        'Queue full. Remove a message to continue.',
      ),
      false,
    )
  // Never clear the editor in a response callback: the user may already
  // have typed the next message, or switched sessions.
  input.value = ''
  updateSendButton()
  input.focus({ preventScroll: true })
  await sync(result)
}

function command(key: string, file?: string) {
  if (!state) return
  if (isPanel(key) && state.options) return desk.open(key)
  if (key === 'sessions') return toggleBoard(infoPanel.dataset.section !== 'sessions')
  if (isMenu(key)) {
    if (
      state.busy &&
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
      ].includes(key)
    )
      return notify(t('Disponible cuando termine el turno.', 'Available after this turn.'), false)
    current = key
    if (key === 'connect') authSelection.clear()
    query.value = ''
    if (!dialog.open) dialog.showModal()
    list(true)
    if (!query.hidden) query.focus({ preventScroll: true })
    return
  }
  const ask = state.permissions[0]
  switch (key) {
    case 'stop':
      if (state.busy) void sync({ type: 'cancel' })
      input.focus({ preventScroll: true })
      break
    case 'submit':
      void submit()
      break
    case 'allow':
    case 'deny':
      if (ask) void sync({ type: 'reply', id: ask.id, allow: key === 'allow' })
      input.focus({ preventScroll: true })
      break
    case 'language':
      void sync({ type: 'lang', value: state.lang === 'es' ? 'en' : 'es' })
      break
    case 'theme':
      document.body.classList.toggle('light')
      draw()
      break
    case 'new':
      if (boardOpen()) toggleBoard(false)
      void sync({ type: 'new' })
      break
    case 'close':
      void sync({ type: 'close', id: state.active })
      break
    case 'cycle':
      void sync(nextMode(state.mode))
      break
    case 'diff':
    case 'showDiff': {
      const boxes = () => Array.from(log.querySelectorAll<HTMLElement>('.patch[data-file]'))
      if (key === 'showDiff') {
        shell.classList.remove('show-side')
        const latest = () => boxes().findLast((box) => box.dataset.file === file)
        const id = latest()?.dataset.changeKey
        if (id && foldedCode.delete(id)) transcript(false, true)
        latest()?.scrollIntoView({ block: 'center' })
      } else {
        const ids = boxes().map((box) => box.dataset.changeKey!)
        const expand = ids.some((id) => foldedCode.has(id))
        for (const id of ids) {
          if (expand) foldedCode.delete(id)
          else foldedCode.add(id)
        }
        transcript(true, true)
      }
      break
    }
    case 'panel':
      if (boardOpen()) {
        toggleBoard(false)
        shell.classList.remove('show-side')
        return
      }
      shell.classList.toggle(small.matches ? 'show-side' : 'hide-side')
      el('toggle').setAttribute('aria-expanded', String(el('info').getBoundingClientRect().width > 0))
      break
  }
}
document.addEventListener('click', (ev) => {
  const b = (ev.target as Element).closest<HTMLElement>('[data-action],[data-lang],[data-mode]')
  if (!b) return
  if (b.dataset.mode) {
    void sync({ type: 'mode', value: b.dataset.mode })
    input.focus({ preventScroll: true })
  } else if (b.dataset.lang) void sync({ type: 'lang', value: b.dataset.lang })
  else if (b.dataset.id && b.dataset.action === 'select') {
    if (boardOpen()) toggleBoard(false)
    shell.classList.remove('show-side')
    void sync({ type: b.dataset.action, id: b.dataset.id })
  } else if (b.dataset.action === 'skill') insert('/' + b.dataset.value + ' ')
  else if (b.dataset.action) command(b.dataset.action, b.dataset.file)
})
el('close').onclick = () => dialog.close()
query.oninput = () => {
  if (current === 'commands' && !state.busy && /^\/?effort\s/i.test(query.value)) {
    current = 'effort'
    query.value = query.value.replace(/^\/?effort\s+/i, '')
  }
  index = 0
  list(current === 'effort' && !query.value)
}
el('imageViewer').addEventListener('close', () => focusPermission())
dialog.onclose = () => {
  if (!dialog.open) {
    privateInput.value = ''
    authorise.removeAttribute('href')
    manualLink.value = ''
    manual.open = false
    if (state.auth || state.authBusy || authPending) void sync({ type: 'cancelAuth' })
    if (focusPermission()) return
    if (infoPanel.dataset.section === 'sessions') boardFilter.focus()
    else input.focus()
  }
}
document.addEventListener('keydown', (e) => {
  if (el<HTMLDialogElement>('gitDialog').open || desk.dialog.open || review.dialog.open) return
  if (!state || e.isComposing || pictures.keydown(e)) return
  const key = e.key
  if (!dialog.open && state.permissions.length && key === 'Enter' && e.repeat) {
    e.preventDefault()
    return
  }
  if (
    e.target instanceof HTMLButtonElement &&
    e.target.closest('#log .decision') &&
    key.length === 1 &&
    key !== ' ' &&
    !e.ctrlKey &&
    !e.altKey &&
    !e.metaKey
  )
    input.focus({ preventScroll: true })
  if (state.startup) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || state.startup.phase !== 'ask') return
    const choice = startupKey(key, state.lang)
    if (choice) chooseProject(choice)
    else if (key === 'ArrowDown' || key === 'ArrowUp') {
      const items = Array.from(el('startChoices').querySelectorAll('button'))
      const i = items.findIndex((item) => item === document.activeElement)
      items[(i + items.length + (key === 'ArrowDown' ? 1 : -1)) % items.length]?.focus()
    } else return
    e.preventDefault()
    return
  }
  if (!dialog.open && boardOpen() && key === 'Escape') {
    e.preventDefault()
    toggleBoard(false, infoPanel.dataset.section)
    return
  }
  if (e.target === boardFilter && !e.ctrlKey && !e.altKey) return
  if (dialog.open) {
    if (key === 'Enter' && e.target instanceof HTMLAnchorElement) return
    if (current === 'commands' && key === 'Enter' && commandWithArgs(state, query.value)) {
      e.preventDefault()
      dialog.close()
      insert('/' + query.value.replace(/^\//, ''))
      return
    }
    if (current === 'connect' && state.auth) {
      if (key === 'Enter' && e.target === privateInput) {
        e.preventDefault()
        confirm.click()
      } else if (
        key === 'Enter' &&
        state.auth.kind === 'browser' &&
        !(e.target instanceof HTMLButtonElement)
      ) {
        e.preventDefault()
        authorise.click()
      }
      return
    }
    if (current === 'connect' && (key === 'ArrowRight' || key === 'ArrowLeft')) {
      const method = nextMethod(choices()[index], key === 'ArrowRight' ? 1 : -1)
      if (!method) return
      switchMethod(index, method)
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (!query.hidden) query.focus({ preventScroll: true })
      const n = choices().length || 1
      index = (index + n + (key === 'ArrowDown' ? 1 : -1)) % n
      const options = el('options')
      options.querySelector('.active')?.classList.remove('active')
      const row = options.querySelectorAll('.choice')[index]
      row?.classList.add('active')
      if (current === 'delete' || current === 'restore') (row as HTMLButtonElement)?.focus()
      row?.scrollIntoView({ block: 'nearest' })
    } else if (key === 'Enter' && !(e.target instanceof HTMLButtonElement)) choose(choices()[index])
    else return
  } else if (!questions.hidden && (key === 'Escape' || (key === 'Enter' && e.ctrlKey))) {
    questions
      .querySelector<HTMLButtonElement>(
        key === 'Escape' ? '.decision button.muted' : '.decision button.primary',
      )
      ?.click()
  } else if (questions.contains(e.target as Node) && !e.ctrlKey && !e.altKey) return
  else if ((e.altKey || e.ctrlKey) && key.toLowerCase() === 'n') command('new')
  else if (e.ctrlKey && key === 'w') command('close')
  else if (e.ctrlKey && key === 'b') command('panel')
  else if (e.ctrlKey && key === 'l') command('language')
  else if (e.altKey && /^[1-9]$/.test(key) && state.open[Number(key) - 1])
    void sync({ type: 'select', id: state.open[Number(key) - 1]! })
  else if (key === 'Tab' && !e.shiftKey && state.open.length > 1 && e.target === input)
    void sync(nextTab(state))
  else if (
    (key === 'ArrowRight' || key === 'ArrowLeft') &&
    (e.target as HTMLElement).getAttribute('role') === 'tab'
  )
    void sync(nextTab(state, key === 'ArrowLeft' ? -1 : 1))
  else if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === 'p') command('commands')
  else if (key === 'Escape' && state.busy) {
    if (state.permissions.length) command('deny')
    else void sync({ type: 'cancel' })
  } else if (key === 'Enter' && e.ctrlKey && state.permissions.length) command('allow')
  else if (key === 'Enter' && e.ctrlKey && !state.busy && state.queuePaused && e.target === input)
    void sync({ type: 'resumeQueue' })
  else if (key === 'Tab' && e.shiftKey && e.target === input) command('cycle')
  else if (key.toLowerCase() === 's' && e.altKey && e.target === input && !steerButton.hidden)
    void submit(true)
  else if (key === 'Enter' && !e.shiftKey && e.target === input) void submit()
  else if (
    (key === '/' && !input.value) ||
    (key === '@' &&
      e.target === input &&
      (!input.selectionStart || /\s/.test(input.value[input.selectionStart - 1]!)))
  )
    command(key === '/' ? 'commands' : 'files')
  else return
  e.preventDefault()
})
input.maxLength = 64000
input.disabled = true
let watchTimer: ReturnType<typeof setTimeout>
async function watch() {
  if (!pending) {
    pending = true
    await sync()
    pending = false
  }
  if (transport.live)
    watchTimer = setTimeout(
      watch,
      state?.startup?.phase === 'ask'
        ? 750
        : state?.busy || state?.loading || state?.authBusy || state?.auth
          ? 80
          : 750,
    )
}
void watch()
