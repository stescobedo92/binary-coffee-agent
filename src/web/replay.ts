import type { ViewState } from '../core/workspace'
import { taskName, taskDetail, duration } from '../ui/menu'
import { element as el, row, button, card, hint, type Translate } from './desk-dom'
import { visible } from './agent-panels'
import type { Send } from './file-panel'

type Frame = {
  turn: number
  title: string
  body: string
  failed?: boolean
  side?: 'user' | 'assistant'
  point?: import('../core/lab').BranchPoint
}
export function timeline(s: ViewState, t: Translate) {
  const events: Frame[] = []
  for (const [turn, h] of s.history.entries()) {
    events.push({ turn, title: t('Solicitud', 'Request'), body: h.prompt, side: 'user' })
    let offset = 0,
      consumed = 0
    function text(end: number) {
      const part = h.text.slice(offset, end).trim()
      if (part)
        events.push({
          turn,
          title: h.agent,
          body: part,
          side: 'assistant',
          point: { offset: end, notes: consumed },
        })
      offset = Math.max(offset, end)
    }
    const notes = h.interventions ?? []
    for (let i = 0; i <= h.tasks.length; i++) {
      for (const n of notes.filter((n) => (n.taskCount ?? h.tasks.length) === i)) {
        text(n.offset ?? h.text.length)
        events.push({
          turn,
          title: t('Intervención', 'Intervention'),
          body: n.text,
          side: 'user',
          point: { offset: n.offset ?? h.text.length, notes: consumed++ },
        })
      }
      const task = h.tasks[i]
      if (!task) continue
      text(task.offset ?? 0)
      const cmd = s.consoleRecords?.find((c) => c.id === task.id)
      const label = [
        { running: '◉', done: '✓', failed: '×' }[task.status],
        taskName(task),
        task.elapsedMs !== undefined && duration(task.elapsedMs),
      ]
        .filter(Boolean)
        .join(' ')
      events.push({
        turn,
        title: label,
        failed: task.status === 'failed' || !!task.exitCode,
        body:
          [
            task.todoTitle,
            taskDetail(task, s.path),
            cmd?.command ?? (task.program ? task.program + ' …' : ''),
            cmd?.output,
            task.issue,
            task.exitCode !== undefined && 'Exit ' + task.exitCode,
          ]
            .filter(Boolean)
            .join('\n') || label,
      })
    }
    for (const c of h.changes ?? [])
      events.push({ turn, title: c.file + '  +' + c.additions + ' −' + c.deletions, body: c.patch })
    const result = h.text.slice(offset).trim()
    events.push({
      turn,
      title: h.interrupted ? t('Interrumpida', 'Interrupted') : h.model.label || h.model.id,
      body: result || h.notice || t('Fin del turno', 'End of turn'),
      side: 'assistant',
      failed: h.interrupted,
    })
  }
  return events
}

export async function replayPanel(body: HTMLElement, s: ViewState, t: Translate, send: Send) {
  const events = timeline(s, t)
  if (!events.length) return body.append(hint(t('Aún no hay mensajes.', 'No messages yet.')))
  const lab = (await send({ action: 'lab', request: { action: 'dashboard', view: 'replay' } }))?.lab
  if (!lab) return
  const list = el('div', 'lab-timeline'),
    view = card(),
    position = el('strong', 'lab-tag'),
    slider = el('input')
  slider.type = 'range'
  slider.min = '0'
  slider.max = String(events.length - 1)
  slider.setAttribute('aria-label', t('Posición', 'Position'))
  let i = 0,
    timer: ReturnType<typeof setInterval> | undefined
  const start = t('▶ Reproducir', '▶ Play')
  function stop() {
    clearInterval(timer)
    timer = undefined
    play.textContent = start
  }
  const play = button(
    start,
    () => {
      if (timer) return stop()
      if (i === events.length - 1) show(0)
      play.textContent = t('Ⅱ Pausar', 'Ⅱ Pause')
      timer = setInterval(() => {
        if (!visible(body) || i >= events.length - 1) return stop()
        show(i + 1)
      }, 2200)
    },
    'selected',
  )
  play.hidden =
    document.body.classList.contains('no-motion') ||
    matchMedia('(prefers-reduced-motion: reduce)').matches
  function show(n: number) {
    if (!events[n]) return
    list.children[i]?.removeAttribute('aria-current')
    i = n
    slider.value = String(i)
    const f = events[i]!
    position.textContent = i + 1 + ' / ' + events.length
    const entry = list.children[i] as HTMLElement
    entry.setAttribute('aria-current', 'step')
    const y = entry.offsetTop
    if (y < list.scrollTop || y + entry.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = y - list.clientHeight / 3
    view.replaceChildren(
      el('strong', f.failed ? 'danger' : 'lab-tag', f.title),
      el('pre', 'desk-text', f.body),
    )
    if (f.side && !s.busy) {
      const side = f.side
      const fork = button(
        side === 'user'
          ? t('Bifurcar y editar', 'Branch and edit')
          : t('Continuar desde aquí', 'Branch from here'),
        async () => {
          stop()
          fork.disabled = true
          await send({
            action: 'lab',
            request: { action: 'branch', turn: f.turn, side, point: f.point, revision: lab!.version },
          })
          fork.disabled = false
        },
        'primary',
      )
      view.append(row(fork))
    }
    if (n === events.length - 1) stop()
  }
  const jump = (n: number) => {
    stop()
    show(n)
  }
  events.forEach((f, index) =>
    list.append(button(f.turn + 1 + '  ' + f.title, () => jump(index), f.failed ? 'danger' : '')),
  )
  slider.oninput = () => jump(+slider.value)
  body.append(
    row(
      position,
      button('←', () => jump(i - 1)),
      play,
      button('→', () => jump(i + 1)),
      slider,
    ),
    el('div', 'lab-replay', list, view),
    hint(
      t(
        'La bifurcación copia el texto hasta el punto elegido y usa la carpeta principal. Los argumentos de comandos solo están disponibles en los registros recientes.',
        'Branching copies text up to this point and uses the main checkout. Command arguments are only available in recent logs.',
      ),
    ),
  )
  show(0)
}
