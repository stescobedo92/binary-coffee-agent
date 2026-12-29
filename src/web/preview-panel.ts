import { type Translate, element, button, hint, field, row, card } from './desk-dom'
import type { DeskRequest, DeskResult, Hit } from '../core/desk'

export function previewPanel(
  body: HTMLElement,
  t: Translate,
  send: (req: DeskRequest) => Promise<DeskResult | undefined>,
  draft: (s: string) => void,
) {
  const url = field('http://localhost:3000', '', false, 2048)
  const view = element('div')
  const load = button(t('Capturar', 'Capture'), () => void capture(), 'primary')
  body.append(
    hint(
      t(
        'Inicia tu aplicación local e indica la URL con puerto. Selecciona un elemento de la captura y añade la referencia al chat.',
        'Start your local app and enter its URL with port. Pick an element in the snapshot to reference it in chat.',
      ),
    ),
    row(url, load),
    view,
  )
  url.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      load.click()
    }
  }
  url.focus()
  async function capture() {
    load.disabled = true
    const target = url.value.trim()
    view.replaceChildren(hint(t('Cargando aplicación local…', 'Loading local app…')))
    const res = await send({ action: 'preview', url: target })
    load.disabled = false
    if (!res?.image || !res.hits) {
      view.replaceChildren(
        hint(
          t(
            'No se pudo abrir. Usa HTTP en localhost o 127.0.0.1 con un puerto desde 1024 y Edge o Chrome instalado.',
            'Unable to open the app. Use HTTP on localhost or 127.0.0.1, port 1024 or above, with Edge or Chrome installed.',
          ),
        ),
      )
      return
    }
    const canvas = element('canvas')
    canvas.width = 1200
    canvas.height = 750
    const ctx = canvas.getContext('2d')!
    const image = new Image()
    const results = element('div', 'desk-body')
    const ref = element('code', 'desk-text')
    let selected: Hit | undefined
    const add = button(
      t('Añadir al chat', 'Add to chat'),
      () => {
        if (!selected) return
        const page = new URL(target)
        draft(
          t('En la vista local ', 'In the local preview ') +
            page.origin +
            page.pathname +
            ' · ' +
            JSON.stringify({ selector: selected.selector, text: selected.text }) +
            '\n',
        )
      },
      'primary',
    )
    add.disabled = true
    const paint = (h?: Hit) => {
      ctx.drawImage(image, 0, 0)
      if (!h) return
      ctx.lineWidth = 3
      ctx.strokeStyle = '#01cd6a'
      ctx.fillStyle = '#01cd6a22'
      ctx.fillRect(h.x, h.y, h.width, h.height)
      ctx.strokeRect(h.x, h.y, h.width, h.height)
    }
    function select(h: Hit) {
      selected = h
      ref.textContent = h.selector + (h.text ? ' · ' + h.text : '')
      add.disabled = false
      paint(h)
    }
    const hits = res.hits.sort((a, b) => a.width * a.height - b.width * b.height)
    function hit(event: MouseEvent) {
      const b = canvas.getBoundingClientRect()
      const x = ((event.clientX - b.left) * 1200) / b.width,
        y = ((event.clientY - b.top) * 750) / b.height
      return hits.find((h) => x >= h.x && x <= h.x + h.width && y >= h.y && y <= h.y + h.height)
    }
    canvas.onmousemove = (e) => paint(hit(e) ?? selected)
    canvas.onmouseleave = () => paint(selected)
    canvas.onclick = (e) => {
      const h = hit(e)
      if (h) select(h)
    }
    const items = element('details')
    items.append(
      element('summary', '', t('Elementos visibles', 'Visible elements') + ' · ' + hits.length),
    )
    items.ontoggle = () => {
      if (items.open && items.children.length === 1)
        items.append(
          element(
            'div',
            'desk-models',
            ...hits.map((h) =>
              button(h.selector + ' ' + h.text, () => {
                select(h)
                items.open = false
              }),
            ),
          ),
        )
    }
    results.append(canvas, card(ref, row(add)), items)
    image.onload = () => {
      view.replaceChildren(results)
      paint()
    }
    image.onerror = () => view.replaceChildren(hint(t('Captura no disponible', 'Capture unavailable')))
    const bytes = Uint8Array.from(atob(res.image), (c) => c.charCodeAt(0))
    const source = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }))
    image.src = source
    void image
      .decode()
      .catch(() => {})
      .finally(() => URL.revokeObjectURL(source))
  }
}
