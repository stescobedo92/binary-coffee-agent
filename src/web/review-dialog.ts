import { reviewExcerpt } from '../core/continuity'
import type { TabAction, ViewState } from '../core/workspace'
import { button, element, row, type Translate } from './desk-dom'

export function reviewDialog(
  state: () => ViewState,
  sync: (a: TabAction) => Promise<void>,
  t: Translate,
) {
  const dialog = element('dialog')
  dialog.id = 'change-review'
  dialog.setAttribute('aria-labelledby', 'edit-file')
  document.body.append(dialog)
  let owner = ''
  const close = () => dialog.close()
  const open = async (id: string) => {
    owner = state().active
    await sync({ type: 'inspectEdit', id })
    const preview = state().review
    if (owner !== state().active || preview?.id !== id || state().error) return
    const file = element('strong', '', preview.file)
    file.id = 'edit-file'
    const head = element(
      'header',
      'd-head flex',
      element('span', 'brand-mark'),
      file,
      button('Esc  ×', close),
    )
    const text = element(
      'p',
      'muted',
      t(
        'Conserva las líneas marcadas. Desmarca una eliminación para recuperar la línea original.',
        'Keep checked changes. Uncheck a deletion to restore the original line.',
      ),
    )
    const list = element('div', 'edit-lines')
    const count = element('span', 'muted')
    const controls = new Map<number, HTMLInputElement>()
    const all = button(t('Conservar todo', 'Keep all'), () => set(true))
    const none = button(t('Rechazar todo', 'Reject all'), () => set(false), 'neg')
    const result = element('pre', 'edit-lines edit-preview')
    result.hidden = true
    const previewButton = button(t('Vista previa de bloques', 'Preview hunks'), () => {
      result.hidden = !result.hidden
      list.hidden = !result.hidden
      previewButton.setAttribute('aria-pressed', String(!result.hidden))
      update()
    })
    previewButton.setAttribute('aria-pressed', 'false')
    const saveLabel = t('Guardar selección', 'Save selection')
    const save = button(saveLabel, () => void submit(), 'primary')
    let confirmed = false
    const groups = new Map<number, { label: HTMLInputElement; inputs: HTMLInputElement[] }>()
    function update() {
      confirmed = false
      save.textContent = saveLabel
      let kept = 0
      for (const group of groups.values()) {
        const n = group.inputs.filter((c) => c.checked).length
        group.label.checked = n === group.inputs.length
        group.label.indeterminate = n > 0 && n < group.inputs.length
        kept += n
      }
      count.textContent = kept + '/' + preview!.count + t(' seleccionadas', ' selected')
      if (!result.hidden)
        result.textContent =
          reviewExcerpt(preview!.lines, (id) => controls.get(id)!.checked) ||
          t('Sin líneas en estos bloques', 'No lines in these hunks')
    }
    function set(value: boolean, inputs: Iterable<HTMLInputElement> = controls.values()) {
      for (const input of inputs) input.checked = value
      update()
    }
    async function submit() {
      if (!confirmed) {
        confirmed = true
        save.textContent = t('Confirmar', 'Confirm') + ' · ' + count.textContent
        return
      }
      if (state().active !== owner || !dialog.open || state().review?.id !== id || save.disabled) return
      save.disabled = true
      const rejected = [...controls].filter(([, c]) => !c.checked).map(([i]) => i)
      await sync({ type: 'decideEdit', id, rejected, confirmed: true })
      if (state().review?.id === id || state().error) {
        count.textContent =
          state().error ??
          t('Vuelve a abrir cuando termine el trabajo.', 'Reopen after all work finishes.')
        count.className = 'neg'
      } else close()
    }
    const check = () => {
      const c = element('input')
      c.type = 'checkbox'
      c.checked = true
      return c
    }
    for (const line of preview.lines) {
      const label = element(
        'label',
        line.kind === '+' ? 'edit-add' : line.kind === '-' ? 'edit-del' : 'edit-context',
      )
      if (line.id !== undefined) {
        if (!groups.has(line.block)) {
          const label = check()
          const inputs: HTMLInputElement[] = []
          label.onchange = () => set(label.checked, inputs)
          groups.set(line.block, { label, inputs })
          list.append(element('label', 'edit-block', label, t('Bloque ', 'Hunk ') + groups.size))
        }
        const input = check()
        controls.set(line.id, input)
        groups.get(line.block)!.inputs.push(input)
        input.onchange = update
        label.append(input)
      } else label.append(element('span'))
      label.append(
        element('small', 'muted', line.kind === '-' ? '' : String(line.line)),
        element('span', '', line.kind),
        element('code', '', line.text || ' '),
      )
      list.append(label)
    }
    update()
    dialog.replaceChildren(
      head,
      text,
      row(all, none, previewButton),
      list,
      result,
      row(count, button(t('Cancelar', 'Cancel'), close), save),
    )
    dialog.showModal()
  }
  return {
    open,
    dialog,
    refresh() {
      if (dialog.open && owner !== state().active) close()
    },
  }
}
