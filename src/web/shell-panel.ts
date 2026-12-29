import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import type { StudioTransport, StudioRequest } from '../storage/studio'
import type { ViewState } from '../core/workspace'
import { element, button, row, type Translate } from './desk-dom'
type Command = Extract<StudioRequest, { action: 'terminal' }>['command']

// xterm generates font metrics and theme rules at runtime. Limit the CSP
// nonce to style nodes created by its renderer.
function rendererDocument() {
  const nonce = document.querySelector<HTMLLinkElement>('link[href="/xterm.css"]')?.nonce
  return new Proxy(document, {
    get(target, key) {
      if (key === 'createElement')
        return (tag: string, opts?: ElementCreationOptions) => {
          const el = target.createElement(tag, opts)
          if (tag === 'style' && nonce) el.nonce = nonce
          return el
        }
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}
export function shellPanel(transport: StudioTransport | undefined, t: Translate) {
  const panels = new Map<
    string,
    { host: HTMLElement; close: () => void; focus: () => void; root?: string }
  >()
  function refresh(s: ViewState) {
    for (const [id, p] of panels) {
      if (!s.options || !s.open.includes(id) || (s.active === id && p.root !== s.path)) p.close()
      else p.host.hidden = s.active !== id
    }
  }
  function open(s: ViewState) {
    if (!transport || !s.options) return
    const session = s.active
    if (panels.has(session)) return panels.get(session)!.focus()
    const term = new Terminal({
      documentOverride: rendererDocument(),
      cursorBlink: false,
      fontSize: 13,
      fontFamily: 'Consolas, monospace',
      scrollback: 2500,
      theme: {
        background: '#101413',
        foreground: '#e0e5e2',
        cursor: '#01cd6a',
        selectionBackground: '#28553d',
      },
      allowProposedApi: false,
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    const terminal = element('div', 'shell-terminal')
    const status = element('span', '', t('Conectando…', 'Connecting…'))
    const interrupt = button('■  Ctrl+C', () => write('\x03'), 'danger')
    interrupt.title = t('Interrumpir proceso', 'Interrupt process')
    const head = row(
      element('strong', '', '>_  ' + t('Terminal local', 'Local terminal')),
      status,
      interrupt,
      button('×  ' + t('Cerrar', 'Close'), () => close()),
    )
    const host = element('section', 'shell-panel', head, terminal)
    document.getElementById('log')!.after(host)
    host.onkeydown = (e) => e.stopPropagation()
    term.open(terminal)
    const resize = () => {
      if (terminal.clientWidth > 30 && terminal.clientHeight > 20) fit.fit()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(terminal)
    resize()
    let id = '',
      offset = 0,
      ended = false,
      closed = false
    let queue = Promise.resolve()
    let pollTimer: number | undefined
    const call = async (command: Command) =>
      (await transport(session, { action: 'terminal', command })).terminal
    function close() {
      closed = true
      clearTimeout(pollTimer)
      observer.disconnect()
      panels.delete(session)
      if (id && !ended) void call({ action: 'stop', id }).catch(() => {})
      term.dispose()
      host.remove()
    }
    const focus = () => {
      resize()
      term.focus()
    }
    panels.set(session, { host, close, focus, root: s.path })
    function enqueue(cmd: Command) {
      if (closed || ended || !id) return
      queue = queue
        .then(async () => {
          if (!closed && !(await call(cmd))) throw Error()
        })
        .catch(() => {
          status.textContent = t('No se pudo enviar', 'Input failed')
        })
    }
    function write(data: string) {
      for (let i = 0; i < data.length; i += 32768)
        enqueue({ action: 'input', id, data: data.slice(i, i + 32768) })
    }
    term.onData(write)
    term.onResize(({ cols, rows }) => enqueue({ action: 'resize', id, cols, rows }))
    async function poll() {
      if (closed || ended) return
      if (!host.hidden)
        try {
          const response = await call({ action: 'poll', id, offset })
          if (closed) return
          if (!response) throw Error()
          offset = response.offset
          if (response.reset) term.reset()
          if (response.data) term.write(response.data)
          if (response.exit !== undefined) {
            ended = true
            status.textContent = t('Salida ', 'Exit ') + response.exit
            interrupt.disabled = true
            head.append(
              button(t('Reabrir', 'Restart'), () => {
                close()
                open(s)
              }),
            )
            return
          }
          const live = t('En directo', 'Live')
          if (status.textContent !== live) status.textContent = live
        } catch {
          status.textContent = t('Reconectando…', 'Reconnecting…')
        }
      if (!closed) pollTimer = window.setTimeout(poll, host.hidden ? 600 : 65)
    }
    void call({ action: 'start', confirmed: true, cols: term.cols, rows: term.rows })
      .then((res) => {
        if (!res) throw Error()
        id = res.id
        if (closed) {
          void call({ action: 'stop', id }).catch(() => {})
          return
        }
        focus()
        void poll()
      })
      .catch(() => {
        status.textContent = t('Terminal no disponible', 'Terminal unavailable')
      })
  }
  return { open, refresh }
}
