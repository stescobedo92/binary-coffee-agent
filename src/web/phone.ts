import type { PhoneState } from '../storage/mobile'
import { element as el, button } from './desk-dom'
const section = document.querySelector('section')!
const status = document.getElementById('status')!
const message = document.querySelector('p')!
const code = location.hash.slice(1)
history.replaceState(null, '', '/')
let token = '',
  key = '',
  submitting = false,
  es = navigator.language.startsWith('es')
const t = (a: string, b: string) => (es ? a : b)
async function post(path: string, body: unknown = {}, auth = token) {
  const response = await fetch('/' + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw Error(String(response.status))
  return response.json()
}
async function decide(action: unknown) {
  if (submitting) return
  submitting = true
  try {
    await post('decision', action)
    message.textContent = ''
    key = ''
    section.replaceChildren()
  } catch {
    message.textContent = t('Revisa la solicitud en el equipo.', 'Check this request on the computer.')
  } finally {
    submitting = false
  }
}
function display(s: PhoneState) {
  es = s.lang === 'es'
  document.documentElement.lang = s.lang
  const p = s.permission,
    q = s.question
  const phase =
    p || q
      ? t('Tu decisión', 'Your decision')
      : s.busy
        ? t('En curso', 'Running')
        : s.error
          ? t('Error', 'Error')
          : t('En espera', 'Idle')
  status.replaceChildren(
    el('small', '', s.project + '  /  #' + s.session),
    el('h2', '', phase),
    el('p', '', [s.task?.name, s.files + t(' cambios', ' changes')].filter(Boolean).join(' · ')),
  )
  const next = JSON.stringify([s.lang, p, q, s.todos])
  if (next === key) return
  key = next
  section.replaceChildren()
  if (p) {
    section.append(el('h3', '', p.action), el('pre', '', p.details))
    for (const c of p.files ?? []) section.append(el('h4', '', c.file), el('pre', '', c.patch))
    if (p.complete)
      section.append(
        button(
          t('Permitir una vez', 'Allow once'),
          () => void decide({ type: 'reply', id: p.id, allow: true }),
          'primary',
        ),
      )
    else
      section.append(
        el(
          'p',
          '',
          t('Revisa el contenido completo en el equipo.', 'Review the full request on the computer.'),
        ),
      )
    section.append(
      button(t('Rechazar', 'Reject'), () => void decide({ type: 'reply', id: p.id, allow: false })),
    )
  } else if (q) {
    section.append(el('h3', '', q.title))
    const read = q.fields.map((f, i) => {
      section.append(el('strong', '', f.title), el('p', '', f.description))
      const inputs = f.options.map((o) => {
        const input = el('input')
        input.type = f.multiple ? 'checkbox' : 'radio'
        input.name = String(i)
        section.append(el('label', '', input, o.label, el('small', '', o.description)))
        return input
      })
      const custom = el('textarea')
      if (f.custom) {
        custom.maxLength = 8192
        custom.setAttribute('aria-label', f.title)
        section.append(custom)
      }
      return () => ({
        choices: inputs.flatMap((input, j) => (input.checked ? [j] : [])),
        text: custom.value.trim() || undefined,
      })
    })
    section.append(
      button(
        t('Responder', 'Send answer'),
        () => void decide({ type: 'answer', id: q.id, answers: read.map((fn) => fn()) }),
        'primary',
      ),
      button(t('Descartar', 'Dismiss'), () => void decide({ type: 'answer', id: q.id })),
    )
  } else {
    for (const todo of s.todos)
      section.append(
        el(
          'p',
          '',
          { completed: '✓', in_progress: '◉', pending: '○', cancelled: '×' }[todo.status] +
            ' ' +
            todo.content,
        ),
      )
    if (!s.todos.length)
      section.append(
        el(
          'p',
          '',
          t(
            'Aquí verás las tareas y las solicitudes de permiso.',
            'Tasks and approval requests will appear here.',
          ),
        ),
      )
  }
}
async function refresh() {
  try {
    if (!token) token = (await post('pair', {}, code)).token
    if (!submitting) {
      const s = (await post('state')) as PhoneState
      if (!submitting) display(s)
    }
    setTimeout(refresh, 1600)
  } catch {
    status.replaceChildren()
    section.replaceChildren()
    message.textContent = t(
      'Sin conexión. Abre /mobile en el equipo y vuelve a vincular.',
      'Disconnected. Open /mobile on the computer to pair again.',
    )
  }
}
void refresh()
