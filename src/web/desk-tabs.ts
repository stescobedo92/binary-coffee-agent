import type { Panel } from '../core/project-tools'
import { panelTitles } from '../ui/menu'
import { type Translate, element, button } from './desk-dom'

const tabs: Record<Panel, [string, string, string]> = {
  explorer: ['Archivos', 'Files', 'M3 6V4h7l2 3h9v13H3V6Z M3 10h18'],
  editor: ['Editor', 'Editor', 'm4 16 12-12 4 4L8 20H4v-4Zm10-10 4 4'],
  terminal: ['Terminal', 'Terminal', 'M3 4h18v16H3ZM7 9l3 3-3 3m6 0h4'],
  workspace: ['Repositorios', 'Repositories', 'M3 4h8v6H3ZM13 14h8v6h-8ZM7 10v7h6m4-3V7h-6'],
  kanban: ['Tablero', 'Board', 'M3 4h18v16H3ZM9 4v16m6-16v16M6 8v4m6-4v7m6-7v2'],
  compare: ['Modelos', 'Compare', 'M3 5h7v14H3ZM14 5h7v14h-7ZM6 9h1m10 0h1M6 13h1m10 0h1'],
  replay: ['Reproducir', 'Replay', 'M3 10a9 9 0 1 1 2 8M3 4v6h6m1-2 6 4-6 4Z'],
  evaluate: ['Evaluación', 'Evaluate', 'M9 4h6v4H9ZM8 6H4v15h16V6h-4M8 14l3 3 5-6'],
  architect: [
    'Arquitectura',
    'Architecture',
    'M9 3h6v5H9ZM3 16h6v5H3Zm12 0h6v5h-6ZM12 8v4M6 16v-4h12v4',
  ],
  maintenance: ['Mantenimiento', 'Maintenance', 'M3 12h5l3-8 4 16 2-8h4'],
  sandbox: ['Contenedor', 'Container', 'm12 2 9 5v10l-9 5-9-5V7Zm0 20V12L3 7m9 5 9-5M8 5l9 5'],
  mobile: ['Móvil', 'Mobile', 'M6 2h12v20H6ZM10 5h4m-3 14h2'],
  issues: ['Tareas externas', 'Issues', 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0 M12 7v6m0 3v.2'],
  github: [
    'GitHub',
    'GitHub',
    'M6 8v11M6 4a2 2 0 1 1 0 4 2 2 0 0 1 0-4ZM12 6h3a3 3 0 0 1 3 3v7m-3-13-3 3 3 3m3 7a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z',
  ],
  impact: ['Impacto', 'Impact', 'M3 3h6v6H3ZM15 3h6v6h-6ZM9 15h6v6H9ZM6 9v3h12V9m-6 3v3'],
  preview: ['Vista previa', 'Preview', 'M2 5h20v14H2ZM2 9h20M6 7h.5'],
  visual: ['Comparar', 'Visual tests', 'M3 5h18v14H3ZM12 3v18M3 16l5-5 4 4m2-2 3-3 4 5'],
  docs: ['Documentación', 'Docs', 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5Q17 3 12 6Zm0 0v14'],
  usage: ['Consumo', 'Usage', 'M3 4v16h18M7 16v-5m5 5V5m5 11V8'],
  notifications: ['Avisos', 'Notifications', 'M4 17h16l-2-4V9a6 6 0 0 0-12 0v4Zm6 3q2 2 4 0'],
  memory: ['Memoria', 'Memory', 'M5 3h14v18l-7-5-7 5Z'],
  router: [
    'Enrutamiento',
    'Routing',
    'M4 5h5c5 0 3 14 8 14h3m-3-3 3 3-3 3M4 19h4q2 0 3-3m3-8q1-3 3-3h3m-3-3 3 3-3 3',
  ],
  workflows: ['Flujos', 'Workflows', 'M4 4h6v6H4ZM14 14h6v6h-6ZM7 10v4q0 3 3 3h4'],
  schedule: [
    'Programación',
    'Schedule',
    'M3 5h18v16H3ZM7 3v4m10-4v4M3 10h18m-14 4h2m3 0h2m3 0h1M7 17h2',
  ],
}
function glyph(path: string) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const shape = document.createElementNS(ns, 'path')
  shape.setAttribute('d', path)
  svg.append(shape)
  return svg
}
export function deskTabs(t: Translate, open: (k: Panel) => void) {
  const strip = element('div', 'desk-tabs')
  strip.setAttribute('role', 'tablist')
  const arrow = (delta: number) => {
    const b = button('', () => strip.scrollBy({ left: delta * Math.max(120, strip.clientWidth * 0.68) }))
    b.append(glyph(delta < 0 ? 'm15 6-6 6 6 6' : 'm9 6 6 6-6 6'))
    return b
  }
  const left = arrow(-1),
    right = arrow(1)
  const nav = element('nav', '', left, strip, right)
  const adjust = () => {
    left.disabled = strip.scrollLeft < 1
    right.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1
  }
  strip.onscroll = adjust
  strip.onwheel = (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault()
      strip.scrollLeft += e.deltaY
    }
  }
  new ResizeObserver(adjust).observe(strip)
  const keys = Object.keys(tabs) as Panel[]
  function select(key: Panel) {
    const focus = strip.contains(document.activeElement)
    const titles = panelTitles(t)
    left.title = t('Anteriores', 'Previous')
    right.title = t('Siguientes', 'Next')
    for (const arrow of [left, right]) arrow.setAttribute('aria-label', arrow.title)
    strip.setAttribute('aria-label', t('Herramientas del proyecto', 'Project tools'))
    strip.replaceChildren(
      ...keys.map((p, i) => {
        const [es, en, icon] = tabs[p]
        const b = button(t(es, en), () => open(p))
        b.prepend(glyph(icon))
        b.id = 'tool-' + p
        b.title = titles[p] + ' · /' + p
        b.setAttribute('role', 'tab')
        b.setAttribute('aria-controls', 'desk-panel')
        b.setAttribute('aria-selected', String(key === p))
        b.tabIndex = key === p ? 0 : -1
        b.onkeydown = (e) => {
          const j = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: keys.length - 1 }[e.key]
          if (j === undefined) return
          e.preventDefault()
          const target = strip.children[(j + keys.length) % keys.length] as HTMLElement
          target.focus()
          target.scrollIntoView({ inline: 'nearest', block: 'nearest' })
        }
        return b
      }),
    )
    requestAnimationFrame(() => {
      const tab = strip.querySelector<HTMLElement>('[aria-selected=true]')
      if (focus && document.activeElement === document.body) tab?.focus()
      tab?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
      adjust()
    })
  }
  return { nav, select }
}
