import type { StudioRequest, StudioResult } from '../storage/studio'
import { referenceBlock } from '../core/continuity'
import { codeBlock, highlight } from '../ui/code'
import { type Translate, element, button, hint, field, row, card } from './desk-dom'

export type Send = (r: StudioRequest) => Promise<StudioResult | undefined>
type File = NonNullable<StudioResult['source']>
type Draft = { file: File; value: string }
type FileMode = 'explorer' | 'editor' | 'impact'
export type Files = { drafts: Map<string, Draft>; dir: string; selected?: string }

function codeSurface(
  file: File,
  value: string,
  editable: boolean,
  change: (s: string) => void,
  save: () => void,
  t: Translate,
) {
  const numbers = element('pre', 'studio-lines')
  const ink = element('pre', 'studio-ink')
  const area = element('textarea')
  area.value = value
  area.wrap = 'off'
  area.spellcheck = false
  area.readOnly = !editable
  area.setAttribute('aria-label', file.file)
  area.maxLength = 262144
  const surface = element('div', 'studio-code', numbers, element('div', 'studio-buffer', ink, area))
  const scroll = () => {
    numbers.scrollTop = area.scrollTop
    ink.scrollTop = area.scrollTop
    ink.scrollLeft = area.scrollLeft
  }
  let frame = 0
  function paint() {
    frame = 0
    const lines = area.value.split('\n')
    numbers.textContent = lines.map((_, i) => i + 1).join('\n') + '\n '
    if (lines.length > 1500 || area.value.length > 64000) {
      ink.textContent = area.value + '\n '
      scroll()
      return
    }
    const source = codeBlock(file.file, area.value)
    const tokens = highlight(source.rows, source.language)
    const frag = document.createDocumentFragment()
    for (const line of tokens) {
      for (const token of line)
        frag.append(
          token.tone === 'text' ? token.text : element('span', 'syntax-' + token.tone, token.text),
        )
      frag.append('\n')
    }
    frag.append(' ')
    ink.replaceChildren(frag)
    scroll()
  }
  const input = () => {
    change(area.value)
    if (!frame) frame = requestAnimationFrame(paint)
  }
  area.oninput = input
  area.onscroll = scroll
  area.onkeydown = (e) => {
    if (e.key.toLowerCase() === 's' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      if (editable) save()
    }
    if (editable && e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault()
      area.setRangeText('  ', area.selectionStart, area.selectionEnd, 'end')
      input()
    }
  }
  area.title = editable ? 'Ctrl+S' : t('Solo lectura', 'Read-only')
  paint()
  return { surface, area }
}
export function filePanel(
  body: HTMLElement,
  mode: FileMode,
  t: Translate,
  send: Send,
  insert: (s: string) => void,
  files: Files,
  navigate: (mode: FileMode) => void,
) {
  const { drafts } = files
  const select = (path: string, next: FileMode) => {
    files.selected = path
    files.dir = path.split('/').slice(0, -1).join('/')
    navigate(next)
  }
  let dir = files.dir,
    seq = 0,
    listing = 0
  const filter = field(t('Filtrar carpeta', 'Filter folder'))
  const list = element('div', 'studio-list')
  const crumbs = element('div', 'studio-crumbs')
  const view = element('div', 'studio-view')
  const left = element('div', 'studio-tree', crumbs, filter, list)
  const empty =
    mode === 'impact'
      ? t(
          'Elige un archivo para rastrear importaciones, servicios, rutas y pruebas.',
          'Pick a source file to trace imports, services, routes and tests.',
        )
      : t('Selecciona un archivo para abrirlo.', 'Select a file to open it.')
  view.append(hint(empty))
  body.append(element('div', 'studio-grid', left, view))
  const error = () =>
    hint(
      t(
        'No disponible. Abre un archivo UTF-8 de hasta 256 KiB dentro del proyecto.',
        'Unavailable. Open a UTF-8 project file up to 256 KiB.',
      ),
    )
  async function browse(next: string) {
    const key = ++listing
    const data = await send({ action: 'browse', dir: next })
    if (!data || listing !== key) return
    if (!data.listing) {
      list.replaceChildren(error())
      return
    }
    dir = files.dir = next
    filter.value = ''
    crumbs.replaceChildren(
      button('⌂', () => void browse('')),
      ...(dir
        ? dir
            .split('/')
            .map((name, i, parts) =>
              button('/' + name, () => void browse(parts.slice(0, i + 1).join('/'))),
            )
        : []),
    )
    const entries = data.listing.entries
    const render = () => {
      const items = entries.filter((e) => e.name.toLowerCase().includes(filter.value.toLowerCase()))
      list.replaceChildren()
      if (dir) list.append(button('↰  ..', () => void browse(dir.split('/').slice(0, -1).join('/'))))
      for (const e of items) {
        const path = dir ? dir + '/' + e.name : e.name
        const b = button(
          (e.dir ? '▸  ' : '   ') + e.name,
          () => {
            if (e.dir) return void browse(path)
            list.querySelector('.selected')?.classList.remove('selected')
            b.classList.add('selected')
            files.selected = path
            void (mode === 'impact' ? impact(path) : open(path, mode === 'editor'))
          },
          e.dir ? 'folder' : path === files.selected ? 'selected' : '',
        )
        b.title = path
        b.dataset.path = path
        list.append(b)
      }
      if (!items.length) list.append(hint(t('Sin resultados', 'No results')))
      if (data.listing?.limited) list.append(hint(t('Primeras 3000 entradas', 'First 3000 entries')))
    }
    filter.oninput = render
    render()
  }
  async function impact(file: string) {
    const key = ++seq
    view.replaceChildren(hint(t('Analizando…', 'Analyzing…')))
    const result = await send({ action: 'impact', file })
    if (!result || seq !== key) return
    if (!result.impact) {
      view.replaceChildren(
        hint(t('Archivo fuera del índice de código.', 'File outside the code index.')),
      )
      return
    }
    const { hits, limited } = result.impact
    const labels: Record<string, string> = {
      service: t('Servicio', 'Service'),
      module: t('Módulo', 'Module'),
      test: t('Prueba', 'Test'),
    }
    const summary = hits
      .slice(0, 40)
      .map((h) => h.file + ' ' + h.routes.slice(0, 4).join(' '))
      .join('\n')
      .slice(0, 8000)
    view.replaceChildren(
      row(
        element('strong', '', file),
        button(t('Abrir', 'Open'), () => select(file, 'explorer')),
        button(
          t('Añadir al chat', 'Add to chat'),
          () =>
            insert(
              '\n' + t('Impacto posible de ', 'Potential impact of ') + file + '\n' + summary + '\n',
            ),
          'primary',
        ),
      ),
      hint(
        t('Estimación estática · ', 'Static estimate · ') +
          hits.length +
          (limited ? t(' resultados parciales', ' partial results') : '') +
          ' · ' +
          hits.filter((h) => h.kind === 'test').length +
          t(' pruebas', ' tests'),
      ),
    )
    const results = element('div', 'studio-impact')
    for (const h of hits) {
      results.append(
        card(
          row(
            element('small', '', labels[h.kind]!),
            button(h.file, () => select(h.file, 'explorer')),
          ),
          ...(h.via
            ? [hint('← ' + h.via)]
            : h.symbol
              ? [hint(t('Posible referencia a ', 'Possible reference to ') + h.symbol)]
              : []),
          ...h.routes.map((r) => element('code', '', r)),
        ),
      )
    }
    view.append(results)
  }
  async function open(path: string, edit: boolean) {
    const key = ++seq
    const cached = drafts.get(path)
    const source = cached?.file ?? (await send({ action: 'read', file: path }))?.source
    if (key !== seq) return
    if (!source) {
      view.replaceChildren(error())
      return
    }
    let file = source
    const msg = hint('')
    const controls = row()
    const save = button(
      t('Guardar', 'Save') + '  Ctrl+S',
      async () => {
        if (save.disabled) return
        save.disabled = true
        area.readOnly = true
        const data = await send({
          action: 'save',
          file: path,
          version: file.version,
          text: area.value,
          confirmed: true,
        })
        if (!data) return
        area.readOnly = false
        if (!data.source) {
          save.disabled = false
          msg.textContent =
            data.error === 'changed'
              ? t(
                  'El archivo cambió en disco. Conservamos tu borrador.',
                  'File changed on disk. Your draft is preserved.',
                )
              : t('No se pudo guardar.', 'Save failed.')
          return
        }
        if (drafts.get(path)?.value === area.value) drafts.delete(path)
        file = data.source
        msg.textContent = t('Guardado', 'Saved')
      },
      'primary',
    )
    const changed = (value: string) => {
      save.disabled = value === file.text.replace(/\r\n/g, '\n')
      if (save.disabled) drafts.delete(path)
      else drafts.set(path, { file, value })
      msg.textContent = save.disabled ? '' : t('Borrador sin guardar', 'Unsaved draft')
    }
    const { surface, area } = codeSurface(
      file,
      cached?.value ?? file.text,
      edit,
      changed,
      () => save.click(),
      t,
    )
    if (edit) changed(area.value)
    else if (cached) msg.textContent = t('Borrador sin guardar', 'Unsaved draft')
    if (!area.readOnly)
      controls.append(
        save,
        button(t('Descartar', 'Discard'), () => {
          drafts.delete(path)
          void open(path, true)
        }),
      )
    else controls.append(button(t('Editar', 'Edit'), () => select(path, 'editor'), 'primary'))
    controls.append(
      button(t('Impacto', 'Impact'), () => select(path, 'impact')),
      button(t('Añadir al chat', 'Add to chat'), () => {
        const selection = area.value.slice(area.selectionStart, area.selectionEnd)
        const value = selection || area.value
        if (value.length > 48000) {
          msg.textContent = t('Selecciona hasta 48 000 caracteres.', 'Select up to 48,000 characters.')
          return
        }
        const at = selection ? ':' + area.value.slice(0, area.selectionStart).split('\n').length : ''
        insert(referenceBlock(path + at, value, t('Archivo de referencia', 'Reference file')))
      }),
    )
    view.replaceChildren(element('strong', 'studio-path', path), controls, surface, msg)
    if (edit) area.focus()
  }
  void browse(dir)
  if (files.selected)
    void (mode === 'impact' ? impact(files.selected) : open(files.selected, mode === 'editor'))
}
