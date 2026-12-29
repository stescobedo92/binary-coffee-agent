export type Translate = (es: string, en: string) => string
export function element<T extends keyof HTMLElementTagNameMap>(
  name: T,
  cls = '',
  ...children: (Node | string)[]
) {
  const el = document.createElement(name)
  el.className = cls
  el.append(...children)
  return el
}
export const hint = (text: string) => element('p', 'desk-hint', text)
export const row = (...items: (Node | string)[]) => element('div', 'desk-row', ...items)
export const card = (...items: (Node | string)[]) => element('section', 'desk-card', ...items)
export function button(label: string, click: () => void, cls = '') {
  const el = element('button', cls, label)
  el.type = 'button'
  el.onclick = click
  return el
}
export function field(label: string, value = '', area = false, limit = 2000) {
  const input = area ? element('textarea') : element('input')
  input.setAttribute('aria-label', label)
  input.placeholder = label
  input.value = value
  input.maxLength = limit
  input.autocomplete = 'off'
  if (input instanceof HTMLTextAreaElement) input.rows = 3
  return input
}
export function confirmButton(label: string, approve: string, cancel: string, fn: () => void, cls = '') {
  const trigger = button(
    label,
    () => {
      const decision = row(
        button(
          approve,
          () => {
            decision.replaceWith(trigger)
            fn()
          },
          'primary',
        ),
        button(cancel, () => decision.replaceWith(trigger)),
      )
      trigger.replaceWith(decision)
      decision.lastElementChild?.scrollIntoView({ block: 'nearest' })
    },
    cls,
  )
  return trigger
}
