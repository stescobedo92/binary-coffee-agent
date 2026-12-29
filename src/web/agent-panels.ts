import { keyOf } from '../core/engine'
import type { LabAction } from '../core/lab'
import type { ViewState } from '../core/workspace'
import type { StudioResult } from '../storage/studio'
import { duration } from '../ui/menu'
import { element as el, button, confirmButton, row, hint, field, card, type Translate } from './desk-dom'
import type { Send } from './file-panel'

type Dashboard = NonNullable<StudioResult['lab']>
export function choices(name: string, items: [string, string][], selected?: string) {
  const box = el('select', 'lab-select')
  box.setAttribute('aria-label', name)
  for (const [id, label] of items) box.add(new Option(label, id, false, id === selected))
  return box
}
export const detail = (title: string, body: string) =>
  el('details', '', el('summary', '', title), el('pre', 'desk-text', body))
export const visible = (body: HTMLElement) => body.isConnected && !!body.closest('dialog[open]')
export function agentPanel(
  body: HTMLElement,
  key: 'compare' | 'kanban',
  state: () => ViewState,
  t: Translate,
  send: Send,
  visit: (id: string) => void,
) {
  const compare = key === 'compare',
    s = state()
  const goal = field(t('Objetivo de la tarea', 'Task goal'), '', true)
  const maxRate = s.options?.routing?.maxRate
  const models = s.models
    .filter((m) => maxRate === undefined || (m.maxRate ?? Infinity) <= maxRate)
    .map((m) => [keyOf(m), keyOf(m)] as [string, string])
  const current = s.model && keyOf(s.model)
  const a = choices('A', models, current),
    b = choices('B', models, models.find((m) => m[0] !== a.value)?.[0])
  const assignee = choices(
    t('Agente', 'Agent'),
    s.agents.map((x) => [x.id, x.name]),
    s.agent?.id,
  )
  const list = el('div', 'desk-body')
  const feedback = hint('')
  const stages = {
    pending: t('Pendientes', 'Pending'),
    running: t('En curso', 'Running'),
    blocked: t('Bloqueadas', 'Blocked'),
    review: t('En revisión', 'In review'),
    done: t('Completadas', 'Done'),
  }
  const cancel = t('Cancelar', 'Cancel')
  let loading = false,
    serial = 0,
    signature = ''
  async function run(request: LabAction) {
    if (loading) return
    loading = true
    serial++
    feedback.textContent = t('Procesando…', 'Working…')
    const original = goal.value
    const r = await send({ action: 'lab', request })
    loading = false
    feedback.textContent = ''
    if (r?.lab) {
      if (
        original === goal.value &&
        (request.action === 'compare' || (request.action === 'card' && request.op === 'add'))
      )
        goal.value = ''
      renderAction()
      paint(r.lab)
    } else if (r?.error)
      feedback.textContent = t(
        'Revisa la sesión, los modelos y el estado de Git.',
        'Check session, models and Git status.',
      )
  }
  const ready = () => !!goal.value.trim() && (!compare || a.value !== b.value)
  function launch() {
    if (!ready()) return goal.focus()
    if (compare)
      void run({ action: 'compare', models: [a.value, b.value], goal: goal.value, confirmed: true })
    else void run({ action: 'card', op: 'add', goal: goal.value, agent: assignee.value })
  }
  const actions = row()
  function renderAction() {
    const control = compare
      ? confirmButton(
          t('Comparar', 'Compare'),
          t('Enviar a ambos', 'Send to both'),
          cancel,
          launch,
          'primary',
        )
      : button(t('Añadir tarea', 'Add task'), launch, 'primary')
    control.disabled = !ready() || (compare ? !s.canIsolate || !!s.creatingTree : !assignee.value)
    actions.replaceChildren(...(compare ? [] : [assignee]), control)
  }
  a.onchange = b.onchange = goal.oninput = renderAction
  renderAction()
  body.append(
    hint(
      compare
        ? t(
            'Dos modelos, dos copias de HEAD y el mismo objetivo. Se facturan por separado. Revisa los permisos en sus pestañas.',
            'Two models, two copies of HEAD and the same goal. Separate usage applies. Review approvals in their tabs.',
          )
        : t(
            'Asigna y ejecuta tareas. Abre la sesión y usa /evaluate para aprobar las evidencias.',
            'Assign and run tasks. Open the session and use /evaluate to approve the evidence.',
          ),
    ),
    card(
      ...(compare
        ? [el('div', 'lab-pair', el('label', 'lab-label', 'A', a), el('label', 'lab-label', 'B', b))]
        : []),
      goal,
      actions,
    ),
    feedback,
    list,
  )
  if (compare && !s.canIsolate)
    feedback.textContent = t(
      'Abre un proyecto Git con al menos un commit.',
      'Open a Git project with at least one commit.',
    )
  else if (compare && models.length < 2)
    feedback.textContent = t(
      'Se necesitan dos modelos disponibles. Revisa /connect y el límite de precio en /router.',
      'Two available models are required. Check /connect and the rate limit in /router.',
    )
  function paint(data: Dashboard) {
    const cards = data.cards
    const workers = data.workers.filter((w) => w.role === (compare ? 'candidate' : 'card'))
    const hash = JSON.stringify([workers, cards])
    if (signature === hash) return
    signature = hash
    if (compare) {
      const groups = new Map<string, typeof workers>()
      for (const worker of workers)
        groups.set(worker.group, [...(groups.get(worker.group) ?? []), worker])
      list.replaceChildren()
      if (!groups.size)
        list.append(
          hint(
            t(
              'Aquí aparecerán las dos soluciones, sus pruebas y costes.',
              'Solutions, tests and costs will appear here.',
            ),
          ),
        )
      for (const group of [...groups.values()].reverse()) {
        const pair = el('div', 'lab-pair')
        list.append(el('strong', '', group[0]!.goal), pair)
        for (const w of group) {
          const phase = stages[w.phase as keyof typeof stages]
          const c = card(
            row(el('strong', '', w.model), el('span', 'lab-tag', phase)),
            row(
              hint(
                [
                  w.ms === undefined ? '—' : duration(w.ms),
                  w.output === undefined ? '—' : w.output + ' tokens',
                  w.usd ? '$' + w.usd.toFixed(5) : t('Sin tarifa', 'Cost unavailable'),
                ].join(' · '),
              ),
            ),
          )
          if (w.summary) c.append(el('p', 'desk-text', w.summary))
          if (w.files?.length)
            c.append(...w.files.map((f) => hint(f.file + '  +' + f.additions + ' −' + f.deletions)))
          if (!w.tests?.length)
            c.append(hint(t('Sin pruebas locales registradas', 'No local checks recorded')))
          for (const check of w.tests ?? [])
            c.append(
              el(
                'span',
                check.status === 'failed' ? 'danger' : 'lab-tag',
                { done: '✓ ', failed: '× ', running: '◉ ' }[check.status] + check.name,
              ),
            )
          c.append(
            row(button(t('Abrir sesión', 'Open session') + ' #' + w.id, () => visit(w.id), 'selected')),
          )
          pair.append(c)
        }
      }
      return
    }
    const board = el('div', 'lab-board')
    list.replaceChildren(board)
    for (const [stage, name] of Object.entries(stages)) {
      const lane = el('section', 'lab-lane')
      const items = cards
        .map((c) => ({ c, worker: workers.find((w) => w.group === c.id) }))
        .filter(({ c, worker }) => (worker?.phase ?? (c.blocked ? 'blocked' : 'pending')) === stage)
      lane.append(row(el('strong', '', name), el('span', 'lab-tag', String(items.length))))
      for (const { c, worker } of items) {
        const op = (op: 'run' | 'block' | 'resume' | 'remove') =>
          void run({ action: 'card', id: c.id, op })
        const task = card(
          el('strong', '', c.goal),
          hint(worker?.agent ?? s.agents.find((x) => x.id === c.agent)?.name ?? c.agent),
        )
        if (worker)
          task.append(
            button('#' + worker.id + ' · ' + t('Abrir', 'Open'), () => visit(worker.id), 'selected'),
          )
        else if (c.blocked) task.append(button(t('Desbloquear', 'Unblock'), () => op('resume')))
        else
          task.append(
            confirmButton(
              t('Ejecutar', 'Run'),
              s.canIsolate
                ? t('En copia de HEAD', 'In HEAD checkout')
                : t('En esta carpeta', 'In this folder'),
              cancel,
              () => op('run'),
              'selected',
            ),
            button(t('Bloquear', 'Block'), () => op('block')),
          )
        if (!worker?.locked)
          task.append(
            confirmButton(
              t('Quitar', 'Remove'),
              t('Solo tarjeta', 'Card only'),
              cancel,
              () => op('remove'),
              'danger',
            ),
          )
        lane.append(task)
      }
      board.append(lane)
    }
  }
  async function tick() {
    if (!visible(body)) return
    if (!loading) {
      const before = serial
      const r = await send({ action: 'lab', request: { action: 'dashboard' } })
      if (r?.lab && serial === before) paint(r.lab)
    }
    if (visible(body)) setTimeout(tick, 2300)
  }
  void tick()
}

export async function evaluatePanel(
  body: HTMLElement,
  t: Translate,
  send: Send,
  draft: (text: string) => void,
) {
  const data = (await send({ action: 'lab', request: { action: 'dashboard', view: 'evaluate' } }))?.lab
    ?.evaluation
  if (!data) {
    body.append(hint(t('Primero envía una tarea al agente.', 'Send a task to the agent first.')))
    return
  }
  const { goal, requirements, proofs, decisions, failures, blocked, version } = data
  const counter = el('strong', 'lab-tag')
  const save = button(
    t('Confirmar evaluación', 'Confirm evaluation'),
    async () => {
      save.disabled = true
      const r = await send({
        action: 'lab',
        request: {
          action: 'evaluate',
          revision: version,
          decisions: fields.map((f) => ({ requirement: f.input.value, evidence: f.proof.value })),
        },
      })
      if (r?.lab?.evaluation?.decisions) {
        body.replaceChildren()
        void evaluatePanel(body, t, send, draft)
      } else save.disabled = false
    },
    'primary',
  )
  const fields: { input: HTMLInputElement | HTMLTextAreaElement; proof: HTMLSelectElement }[] = []
  const list = el('div', 'desk-body')
  const pending = t('Selecciona una evidencia', 'Select evidence')
  function refresh() {
    const ok = fields.filter((f) => f.proof.value && f.input.value.trim()).length
    counter.textContent =
      ok +
      ' / ' +
      fields.length +
      ' · ' +
      (decisions ? t('Aprobadas', 'Approved') : t('Con evidencia', 'With evidence'))
    save.disabled = blocked || !ok || ok !== fields.length || fields.length > 40 || !!decisions
  }
  function add(text: string, index: number) {
    const input = field(t('Requisito', 'Requirement'), text, text.length > 100)
    input.readOnly = index < requirements.length || !!decisions
    const proof = choices(
      pending,
      [['', pending], ...proofs.map((p) => [p.key, p.label.slice(0, 130)] as [string, string])],
      decisions?.[index]?.evidence ?? data?.matches[index],
    )
    proof.disabled = !!decisions
    const preview = el('pre', 'desk-text')
    const fieldSet = { input, proof }
    fields.push(fieldSet)
    const remove = button('×', () => {
      fields.splice(fields.indexOf(fieldSet), 1)
      block.remove()
      refresh()
    })
    const label = hint(
      t('Evidencia sugerida. Comprueba el contenido.', 'Suggested evidence. Verify the contents.'),
    )
    const block = card(row(input, ...(input.readOnly ? [] : [remove])), label, proof, preview)
    function change() {
      preview.textContent = proofs.find((p) => p.key === proof.value)?.body ?? ''
      label.hidden = !!decisions || !proof.value || proof.value !== data?.matches[index]
      preview.hidden = !preview.textContent
      refresh()
    }
    input.oninput = proof.onchange = change
    change()
    list.append(block)
    if (!text) input.focus()
  }
  body.append(
    row(counter, hint(failures + ' ' + t('operaciones fallidas', 'failed operations'))),
    detail(t('Solicitud original', 'Original request'), goal),
    hint(
      t(
        'Comprueba cada requisito con una prueba, un cambio o una respuesta. Una afirmación del modelo requiere revisión humana.',
        'Check each requirement against a test, change or answer. Model claims need human review.',
      ),
    ),
    list,
  )
  if (blocked)
    body.append(
      el(
        'p',
        'danger',
        t(
          'Resuelve los errores o espera a que finalice la tarea antes de aprobar.',
          'Resolve errors or wait for the task to finish before approval.',
        ),
      ),
    )
  if (requirements.length > 40 || requirements.some((v) => v.length > 2000)) {
    body.append(
      hint(
        t(
          'Divide la solicitud en hasta 40 requisitos de 2.000 caracteres cada uno.',
          'Split this request into up to 40 requirements of at most 2,000 characters each.',
        ),
      ),
    )
    return
  }
  for (const [i, v] of (decisions?.map((d) => d.requirement) ?? requirements).entries()) add(v, i)
  if (!decisions)
    body.append(
      row(
        save,
        button(t('+ Requisito', '+ Requirement'), () => add('', fields.length)),
        button(t('Pedir verificación', 'Ask for verification'), () =>
          draft(
            t(
              'Comprueba estos requisitos con pruebas y evidencia concreta. Señala lo pendiente.\n',
              'Verify these requirements with tests and specific evidence. Identify gaps.\n',
            ) + fields.map((f) => '- ' + f.input.value).join('\n'),
          ),
        ),
      ),
    )
}
