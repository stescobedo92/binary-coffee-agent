import { categories, builtin, type Panel, type ProjectOptions, routeModel } from '../core/project-tools'
import { keyOf } from '../core/engine'
import type { ViewState, TabAction } from '../core/workspace'
import type { DeskRequest, DeskResult } from '../core/desk'
import { panelTitles, duration } from '../ui/menu'
import { repositoryPanel } from './repository-panel'
import { previewPanel } from './preview-panel'
import { deskTabs } from './desk-tabs'
import { filePanel, type Files, type Send } from './file-panel'
import { visualPanel, type Baseline } from './visual'
import {
  usagePanel,
  issuePanel,
  notificationsPanel,
  workspacePanel,
  docsPanel,
  type PullDraft,
} from './studio-panels'
import { shellPanel } from './shell-panel'
import { agentPanel, evaluatePanel } from './agent-panels'
import { diagnosticsPanel, sandboxPanel, mobilePanel } from './lab-tools'
import { replayPanel } from './replay'
import type { StudioTransport, StudioResult } from '../storage/studio'

import { type Translate, element, button, hint, field, row, card, confirmButton } from './desk-dom'
export function projectDesk(
  state: () => ViewState,
  sync: (a: TabAction) => Promise<void>,
  insert: (s: string) => void,
  t: Translate,
  request: ((id: string, r: DeskRequest) => Promise<DeskResult>) | undefined,
  restore: () => void,
  transport?: StudioTransport,
) {
  const dialog = element('dialog')
  dialog.id = 'desk'
  dialog.setAttribute('aria-labelledby', 'desk-title')
  document.body.append(dialog)
  const title = element('h2')
  title.id = 'desk-title'
  const close = () => dialog.close()
  const head = element(
    'header',
    'd-head flex',
    element('span', 'brand-mark'),
    title,
    button('Esc  ×', close),
  )
  const { nav, select } = deskTabs(t, open)
  const shells = shellPanel(transport, t)
  const sessions = new Map<string, { files: Files; baseline?: Baseline; issue?: PullDraft }>()
  const content = element('div', 'desk-content')
  content.id = 'desk-panel'
  content.setAttribute('role', 'tabpanel')
  const message = element('div', 'desk-feedback')
  message.setAttribute('role', 'status')
  dialog.append(head, nav, content, message)
  let current: Panel
  let source = ''
  let update: (() => void) | undefined
  let saving = false
  const error = (text: string) => {
    message.textContent = text
    message.classList.add('danger')
  }
  const ok = (text: string) => {
    message.textContent = text
    message.classList.remove('danger')
  }
  const draft = (value: string) => {
    if (!dialog.open || source !== state().active) return
    close()
    insert(value)
  }
  const act = async (a: TabAction) => {
    if (saving || source !== state().active || !dialog.open) return
    saving = true
    const panel = current
    const id = source
    try {
      await sync(a)
      if (id !== state().active || !dialog.open || panel !== current) return
      if (a.type === 'configure' && state().options?.revision !== a.options.revision + 1)
        return error(
          t(
            'No se guardó. Revisa los datos o vuelve a abrir el proyecto.',
            'Not saved. Check the fields or reopen the project.',
          ),
        )
      if (a.type === 'schedule' && state().error) return error(state().error!)
      open(panel)
      if (a.type === 'configure') ok(t('Guardado en este proyecto', 'Saved for this project'))
    } finally {
      saving = false
    }
  }
  function open(key: Panel, dir?: string) {
    const s = state()
    const opts = s.options
    if (!opts || !request) return
    source = s.active
    current = key
    update = undefined
    ok('')
    title.textContent = panelTitles(t)[key]
    select(key)
    content.setAttribute('aria-labelledby', 'tool-' + key)
    dialog.dataset.tool = key
    if (!sessions.has(source)) sessions.set(source, { files: { drafts: new Map(), dir: '' } })
    const session = sessions.get(source)!
    if (dir !== undefined) {
      session.files.dir = dir
      session.files.selected = undefined
    }
    const body = element('div', 'desk-body')
    content.replaceChildren(body)
    content.scrollTop = 0
    if (!dialog.open) dialog.showModal()
    const save = (patch: Partial<ProjectOptions>) =>
      void act({ type: 'configure', options: { ...opts, ...patch } })
    const remove = (fn: () => void) =>
      confirmButton(
        t('Eliminar', 'Delete'),
        t('Confirmar', 'Confirm'),
        t('Cancelar', 'Cancel'),
        fn,
        'danger',
      )
    const submit = t('Guardar', 'Save')
    const prompt = field(t('Instrucciones', 'Instructions'), '', true)
    const send = async (r: DeskRequest) => {
      const result = await request(s.active, r).catch((): DeskResult => ({ error: 'unavailable' }))
      if (!dialog.open || source !== state().active || body.parentNode !== content) return
      return result
    }
    const studio: Send = async (r) => {
      if (
        !transport ||
        source !== s.active ||
        state().active !== source ||
        !dialog.open ||
        body.parentNode !== content
      )
        return
      ok('')
      const res = await transport(source, r).catch((): StudioResult => ({ error: 'unavailable' }))
      if (!dialog.open || state().active !== s.active || body.parentNode !== content) return
      if (res.error && r.action !== 'issues')
        error(
          res.error === 'changed'
            ? t(
                'Cambios simultáneos. Actualiza la vista antes de guardar.',
                'Concurrent change. Refresh before saving.',
              )
            : t(
                'Operación no disponible. Revisa el archivo y los permisos.',
                'Operation unavailable. Check the file and permissions.',
              ),
        )
      return res
    }
    if (key === 'compare' || key === 'kanban')
      return agentPanel(body, key, state, t, studio, (id) => {
        close()
        void sync({ type: 'select', id })
      })
    if (key === 'replay') return void replayPanel(body, s, t, studio)
    if (key === 'evaluate') return void evaluatePanel(body, t, studio, draft)
    if (key === 'architect' || key === 'maintenance')
      return void diagnosticsPanel(body, key === 'maintenance', t, studio, draft)
    if (key === 'sandbox') return void sandboxPanel(body, t, studio)
    if (key === 'mobile') return void mobilePanel(body, t, studio)
    if (key === 'explorer' || key === 'editor' || key === 'impact')
      return filePanel(body, key, t, studio, draft, session.files, open)
    if (key === 'visual')
      return visualPanel(body, t, send, session.baseline, (b) => (session.baseline = b))
    if (key === 'docs') return void docsPanel(body, t, studio)
    if (key === 'notifications') return void notificationsPanel(body, t, studio)
    if (key === 'usage') return void usagePanel(body, s, t, studio)
    if (key === 'workspace')
      return void workspacePanel(body, s, t, studio, (path) => open('explorer', path))
    if (key === 'issues')
      return issuePanel(body, s, t, studio, draft, (issue) => (session.issue = issue))
    if (key === 'github') return repositoryPanel(body, s, t, send, draft, session.issue)
    if (key === 'preview') return previewPanel(body, t, send, draft)
    if (key === 'memory') {
      let index = -1
      let kind: (typeof categories)[number] = 'architecture'
      const types = element('div', 'desk-row')
      const names = {
        architecture: t('Arquitectura', 'Architecture'),
        conventions: t('Convenciones', 'Conventions'),
        decisions: t('Decisiones', 'Decisions'),
        preferences: t('Preferencias', 'Preferences'),
      }
      function select(k: (typeof categories)[number]) {
        kind = k
        types.replaceChildren(
          ...categories.map((c) => button(names[c], () => select(c), c === kind ? 'selected' : '')),
        )
      }
      select(kind)
      const note = field(t('Escribe una nota del proyecto', 'Write a project note'), '', true)
      body.append(
        hint(
          t(
            'Se comparte con el modelo en cada turno del proyecto. Evita credenciales y datos privados.',
            'Shared with the model on each project turn. Keep credentials and private data out.',
          ),
        ),
        card(
          types,
          note,
          row(
            button(
              submit,
              () => {
                const text = note.value.trim()
                if (!text) return note.focus()
                const memory = opts.memory.slice()
                if (index < 0 && memory.length >= 24)
                  return error(t('Máximo de 24 notas', '24 notes maximum'))
                memory[index < 0 ? memory.length : index] = { kind, text }
                save({ memory })
              },
              'primary',
            ),
            button(t('Limpiar', 'Clear'), () => {
              note.value = ''
              index = -1
            }),
          ),
        ),
      )
      void studio({ action: 'lab', request: { action: 'dashboard', view: 'memory' } }).then((r) => {
        for (const proposal of r?.lab?.proposals ?? []) {
          body.append(
            card(
              row(
                element('strong', 'lab-tag', t('Sugerencia', 'Suggestion') + ' · ×' + proposal.count),
                button(
                  t('Revisar', 'Review'),
                  () => {
                    index = -1
                    select('preferences')
                    note.value = proposal.text
                    note.focus()
                  },
                  'selected',
                ),
              ),
              element('p', 'desk-text', proposal.text),
            ),
          )
        }
      })
      opts.memory.forEach((m, i) =>
        body.append(
          card(
            row(
              element('strong', '', names[m.kind]),
              button(t('Editar', 'Edit'), () => {
                index = i
                select(m.kind)
                note.value = m.text
                note.focus()
              }),
              remove(() => save({ memory: opts.memory.filter((_, j) => j !== i) })),
            ),
            element('p', 'desk-text', m.text),
          ),
        ),
      )
    }
    if (key === 'workflows') {
      const name = field(t('Nombre sin /', 'Name without /'), '', false, 32)
      let editing = ''
      body.append(
        hint(
          t(
            'Guarda un prompt como /review. Usa $args para insertar el texto del comando. Se aplican los permisos del chat.',
            'Save a prompt as /review. Use $args for command arguments. Chat permissions still apply.',
          ),
        ),
        card(
          name,
          prompt,
          row(
            button(
              submit,
              () => {
                const n = name.value.trim().replace(/^\//, '')
                const text = prompt.value.trim()
                if (!text) return prompt.focus()
                if (
                  !/^[a-z][a-z0-9-]{0,31}$/.test(n) ||
                  builtin.includes(n) ||
                  opts.workflows.some((w) => w.name !== editing && w.name === n) ||
                  s.skills.some((sk) => sk.name === n)
                )
                  return error(
                    t(
                      'Elige un nombre libre en minúsculas. Puedes usar números y guiones.',
                      'Choose a unique lowercase name. Numbers and hyphens are allowed.',
                    ),
                  )
                save({
                  workflows: [
                    ...opts.workflows.filter((w) => w.name !== editing),
                    { name: n, prompt: text },
                  ],
                })
              },
              'primary',
            ),
            button(t('Limpiar', 'Clear'), () => {
              editing = ''
              name.value = prompt.value = ''
            }),
          ),
        ),
      )
      for (const w of opts.workflows)
        body.append(
          card(
            row(
              element('strong', '', '/' + w.name),
              button(t('Insertar', 'Insert'), () => draft('/' + w.name + ' ')),
              button(t('Editar', 'Edit'), () => {
                editing = w.name
                name.value = w.name
                prompt.value = w.prompt
                name.focus()
              }),
              remove(() => save({ workflows: opts.workflows.filter((x) => x.name !== w.name) })),
            ),
            element('p', 'desk-text', w.prompt),
          ),
        )
    }
    if (key === 'schedule') {
      const minutes = field(t('Intervalo en minutos', 'Minutes between runs'), '1440', false, 6)
      minutes.inputMode = 'numeric'
      body.append(
        hint(
          t(
            'Guarda la tarea y pulsa Iniciar. Usa una pestaña de Agente en el proyecto principal. Requiere la app abierta y se pausa al reiniciar. Las ejecuciones se omiten si el proyecto está ocupado.',
            'Save the task, then press Start. It runs in an Agent tab in the main checkout while the app is open. Jobs pause on restart and skip busy intervals.',
          ),
        ),
        card(
          row(t('Cada', 'Every'), minutes, t('minutos', 'minutes')),
          prompt,
          row(
            button(
              submit,
              () => {
                const min = Number(minutes.value)
                const text = prompt.value.trim()
                if (!Number.isInteger(min) || min < 1 || min > 525600)
                  return error(
                    t('Intervalo de 1 a 525600 minutos.', 'Use an interval of 1 to 525600 minutes.'),
                  )
                if (!text) return prompt.focus()
                if (opts.schedules.length >= 12)
                  return error(t('Máximo de 12 tareas.', '12 tasks maximum.'))
                save({
                  schedules: [
                    ...opts.schedules,
                    { minutes: min, id: crypto.randomUUID(), prompt: text },
                  ],
                })
              },
              'primary',
            ),
          ),
        ),
      )
      const list = element('div', 'desk-body')
      body.append(list)
      let signature = ''
      update = () => {
        const jobs = state().jobs
        const version = JSON.stringify([jobs, state().open])
        if (signature === version) return
        signature = version
        list.replaceChildren()
        for (const task of opts.schedules) {
          const { id } = task
          const j = jobs?.[id]
          const when = (time: number) => new Date(time).toLocaleString(s.lang)
          const controls = row(
            button(
              j?.next ? t('Pausar', 'Pause') : t('Iniciar', 'Start'),
              () => void act({ type: 'schedule', id, action: j?.next ? 'pause' : 'start' }),
              'selected',
            ),
            button(
              t('Ejecutar ahora', 'Run now'),
              () => void act({ type: 'schedule', id, action: 'run' }),
            ),
            remove(() => save({ schedules: opts.schedules.filter((a) => a.id !== id) })),
          )
          if (j?.session && state().sessions.some((x) => x.id === j.session))
            controls.append(
              button(t('Ver pestaña', 'View tab'), () => {
                close()
                void sync({ type: 'select', id: j.session! })
              }),
            )
          list.append(
            card(
              element(
                'strong',
                '',
                task.minutes +
                  ' min · ' +
                  (j?.next ? t('Próxima ', 'Next ') + when(j.next) : t('En pausa', 'Paused')),
              ),
              element('p', 'desk-text', task.prompt),
              controls,
            ),
          )
          if (j?.last) list.append(hint(t('Último inicio ', 'Last started ') + when(j.last)))
          if (j?.error) list.append(element('p', 'danger', j.error))
        }
      }
      update()
    }
    if (key === 'terminal') {
      body.append(
        card(
          row(
            element('strong', '', s.path ?? s.workspace),
            button(
              t('Abrir terminal interactiva', 'Open interactive terminal'),
              () => {
                close()
                shells.open(s)
              },
              'primary',
            ),
          ),
          hint(
            t(
              'Ejecuta comandos con tu usuario del sistema. La terminal es independiente de los permisos del agente.',
              'Run commands as your system user. This shell is independent of agent permissions.',
            ),
          ),
        ),
      )
      let signature = ''
      body.append(
        hint(
          t(
            'Comandos y pruebas de esta sesión. La salida se muestra al finalizar y se descarta al cerrar la aplicación.',
            'Commands and tests in this session. Output appears on completion and is discarded on exit.',
          ),
        ),
      )
      const list = element('div', 'desk-body')
      body.append(list)
      update = () => {
        const live = state()
        const tasks = live.history
          .flatMap((turn) =>
            turn.tasks.filter(
              (a) => !a.server && ['shell', 'bash', 'powershell', 'tests'].includes(a.name),
            ),
          )
          .reverse()
        const version = JSON.stringify([
          tasks,
          live.consoleRecords,
          live.permissions.map((a) => a.taskID),
        ])
        if (version === signature) return
        signature = version
        list.replaceChildren()
        if (!tasks.length) list.append(hint(t('Aún no se han ejecutado comandos.', 'No commands yet.')))
        for (const task of tasks.slice(0, 40)) {
          const record = live.consoleRecords?.find((r) => r.id === task.id)
          const waiting = live.permissions.some((p) => p.taskID === task.id)
          const status = waiting
            ? t('Esperando permiso', 'Awaiting approval')
            : task.status === 'running'
              ? t('En ejecución', 'Running')
              : task.status === 'done'
                ? t('Completado', 'Completed')
                : t('Falló', 'Failed')
          const detail = [
            status,
            task.exitCode === undefined ? '' : 'exit ' + task.exitCode,
            task.elapsedMs === undefined ? '' : duration(task.elapsedMs),
          ]
            .filter(Boolean)
            .join(' · ')
          const box = card(
            element('strong', task.status === 'failed' ? 'danger' : '', detail),
            element('code', 'desk-text', record?.command || task.detail || task.name),
          )
          if (record?.output) box.append(element('pre', 'desk-text', record.output))
          if (task.status === 'running')
            box.append(row(button(t('Volver al turno', 'Return to turn'), close)))
          list.append(box)
        }
      }
      update()
    }

    if (key === 'router') {
      const base = s.model
      if (!base) {
        body.append(hint(t('Primero elige un modelo.', 'Choose a model first.')))
        return
      }
      const rule = opts.routing
      let priority = rule?.priority ?? 'balanced'
      const currentProvider = s.models.filter((m) => m.provider === base.provider)
      const fastDefault =
        currentProvider.find((m) => m.faster) ??
        currentProvider.find((m) => /mini|flash|fast|haiku/i.test(m.id)) ??
        base
      const cap = field(t('Sin límite', 'No ceiling'), rule?.maxRate?.toString() ?? '', false, 12)
      cap.inputMode = 'decimal'
      const pick = (label: string, selected: string) => {
        const group = element('details')
        const summary = element('summary')
        const select = (value: string) => {
          selected = value
          summary.textContent = label + ' · ' + selected
          group.open = false
        }
        select(selected)
        const filter = field(t('Buscar modelo', 'Find model'))
        const options = element('div', 'desk-models')
        const render = () =>
          options.replaceChildren(
            ...s.models
              .filter((m) => keyOf(m).toLowerCase().includes(filter.value.toLowerCase()))
              .map((m) =>
                button(
                  keyOf(m) + ' · ' + (m.maxRate === undefined ? '—' : '$' + m.maxRate),
                  () => select(keyOf(m)),
                  keyOf(m) === selected ? 'selected' : '',
                ),
              ),
          )
        filter.oninput = render
        group.ontoggle = () => {
          if (group.open) {
            render()
            filter.focus()
          }
        }
        group.append(summary, filter, options)
        body.append(group)
        return () => selected
      }
      body.append(
        hint(
          t(
            'Define dos modelos autorizados para este proyecto. Los mensajes se envían al proveedor que elijas. El historial muestra el modelo usado en cada turno.',
            'Choose two permitted models for this project. Prompts go to the selected provider. Each turn shows its actual model.',
          ),
        ),
      )
      const fast = pick(t('Rápido', 'Fast'), rule?.fast ?? keyOf(fastDefault))
      const deep = pick(t('Complejo', 'Complex'), rule?.deep ?? keyOf(base))
      const priorities = row()
      const show = () => {
        const names = {
          balanced: t('Equilibrio', 'Balanced'),
          speed: t('Velocidad', 'Speed'),
          budget: t('Precio', 'Budget'),
        }
        priorities.replaceChildren(
          ...(['balanced', 'speed', 'budget'] as const).map((k) =>
            button(
              names[k],
              () => {
                priority = k
                show()
              },
              priority === k ? 'selected' : '',
            ),
          ),
        )
      }
      show()
      const draftRule = () => ({
        priority,
        fast: fast(),
        deep: deep(),
        maxRate: cap.value.trim() === '' ? undefined : Number(cap.value.replace(',', '.')),
      })
      const example = field(
        t('Probar selección sin enviar un mensaje', 'Check selection without sending a prompt'),
      )
      const pickResult = hint('')
      body.append(
        priorities,
        hint(
          t(
            'Tarifa máxima en USD por millón de tokens. Con límite se excluyen precios desconocidos. El gasto total depende del uso.',
            'Maximum USD per million tokens, using the highest input or output tier. A limit excludes unknown prices. Total spend can vary.',
          ),
        ),
        cap,
        card(
          example,
          row(
            button(t('Comprobar', 'Check'), () => {
              const chosen = routeModel(
                { ...opts, routing: draftRule() },
                s.models,
                base,
                example.value,
                false,
                s.tokens,
              )
              pickResult.textContent = chosen ? keyOf(chosen) : t('Sin coincidencias', 'No match')
            }),
            pickResult,
          ),
        ),
        row(
          button(
            t('Activar selector', 'Enable routing'),
            () => {
              const routing = draftRule()
              if (
                routing.maxRate !== undefined &&
                (!Number.isFinite(routing.maxRate) || routing.maxRate < 0)
              )
                return error(t('Tarifa inválida', 'Invalid price'))
              if (!routeModel({ ...opts, routing }, s.models, base, '', false, s.tokens))
                return error(
                  t(
                    'Sin modelos compatibles. Revisa la tarifa y el contexto.',
                    'No eligible models. Check pricing and context.',
                  ),
                )
              save({ routing })
            },
            'primary',
          ),
          button(t('Volver a manual', 'Use manual selection'), () => save({ routing: undefined })),
          hint(rule ? t('Activo', 'Active') : t('Manual', 'Manual')),
        ),
      )
    }
  }
  dialog.onclose = () => {
    // The browser queues close. A new command can reopen the same dialog first.
    if (dialog.open) return
    update = undefined
    content.replaceChildren()
    if (!document.activeElement?.closest('.shell-panel')) restore()
  }
  return {
    open,
    dialog,
    refresh: () => {
      shells.refresh(state())
      for (const id of sessions.keys()) if (!state().open.includes(id)) sessions.delete(id)
      if (!dialog.open) return
      if (source !== state().active || !state().options) close()
      else update?.()
    },
  }
}
