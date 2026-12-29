import { element as el, button, confirmButton, card, row, hint, field, type Translate } from './desk-dom'
import { detail, visible } from './agent-panels'
import type { Send } from './file-panel'
import type { ContainerRun } from '../storage/sandbox'

export async function diagnosticsPanel(
  body: HTMLElement,
  maintenance: boolean,
  t: Translate,
  send: Send,
  draft: (value: string) => void,
  watch?: boolean,
) {
  body.replaceChildren(hint(t('Analizando archivos…', 'Scanning files…')))
  const r = await send({ action: 'diagnostics', watch })
  const d = r?.diagnostics
  if (!d) {
    body.replaceChildren()
    return
  }
  const title = maintenance ? t('Mantenimiento', 'Maintenance') : t('Arquitectura', 'Architecture')
  const refresh = (value?: boolean) => void diagnosticsPanel(body, maintenance, t, send, draft, value)
  const actions = row(
    el(
      'strong',
      'lab-tag',
      d.files + t(' archivos', ' files') + ' · ' + d.edges + t(' relaciones', ' links'),
    ),
    hint(new Date(d.at).toLocaleTimeString()),
    button(t('Actualizar', 'Refresh'), () => refresh()),
  )
  const findings = maintenance
    ? ([
        [t('Posibles símbolos sin uso', 'Possibly unused symbols'), d.unused],
        [t('Operaciones síncronas', 'Synchronous operations'), d.blocking],
        [t('Deuda técnica', 'Technical debt'), d.debt],
      ] as const)
    : ([
        [t('Ciclos de dependencias', 'Dependency cycles'), d.cycles],
        [t('Bloques similares', 'Similar blocks'), d.duplicates],
      ] as const)
  const metrics = el('div', 'lab-metrics')
  for (const [label, result] of findings)
    metrics.append(card(el('strong', 'lab-number', String(result.count)), hint(label)))
  const advice = maintenance
    ? t(
        'Revisa los candidatos antes de eliminar código. Las llamadas síncronas solo son un riesgo en rutas sensibles a la latencia.',
        'Review candidates before removing code. Synchronous calls matter most on latency-sensitive paths.',
      )
    : t(
        'Revisa los ciclos antes de extraer interfaces. Compara los bloques repetidos antes de compartir una implementación.',
        'Inspect cycles before introducing interfaces. Compare repeated blocks before extracting shared code.',
      )
  body.replaceChildren(actions, metrics, hint(advice))
  if (d.limited)
    body.append(
      el(
        'span',
        'danger',
        t(
          'Índice parcial. Se alcanzó un límite del proyecto.',
          'Partial index. A project limit was reached.',
        ),
      ),
    )
  const extra = el('div', 'desk-body')
  let packages = ''
  if (maintenance) {
    const control = button(
      r.watching
        ? t('Detener seguimiento', 'Stop watching')
        : t('Vigilar cada 5 min', 'Watch every 5 min'),
      () => refresh(!r.watching),
      r.watching ? 'selected' : '',
    )
    const npm = confirmButton(
      t('Versiones de npm', 'npm versions'),
      t('Consultar npm público', 'Query public npm'),
      t('Cancelar', 'Cancel'),
      async () => {
        extra.replaceChildren(hint(t('Consultando…', 'Checking…')))
        const result = (await send({ action: 'packages', confirmed: true }))?.packages
        if (!result) {
          extra.replaceChildren(hint(t('Revisa package.json.', 'Check package.json.')))
          return
        }
        packages = result.results
          .map(
            (p) =>
              p.name +
              ' ' +
              p.declared +
              ' → ' +
              (p.latest ?? t('Sin datos', 'Unknown')) +
              (p.outside ? '  ↑' : ''),
          )
          .join('\n')
        extra.replaceChildren(
          card(
            el(
              'strong',
              '',
              String(result.checked) + t(' dependencias consultadas', ' dependencies checked'),
            ),
            el('pre', 'desk-text', packages || t('Sin versiones posteriores.', 'No later versions.')),
            hint(t('↑ Fuera del rango declarado', '↑ Outside declared range')),
          ),
        )
      },
    )
    const count = d.debt.count + d.blocking.count + d.unused.count
    body.append(
      row(control, npm),
      hint(
        t(
          'La vigilancia local dura hasta cerrar la pestaña. La consulta externa envía hasta 40 nombres sin ámbito de package.json.',
          'Local monitoring ends when the tab closes. The external lookup sends up to 40 unscoped package names from package.json.',
        ),
      ),
      extra,
    )
    if (r.watching)
      body.append(
        hint(
          t('Variación desde el análisis anterior', 'Change since last scan') +
            ' · ' +
            (count - (r.previous ?? count)),
        ),
      )
  } else {
    const hubs = card(
      row(
        el('strong', '', t('Módulos con más conexiones', 'Most connected modules')),
        hint(t('Importan / Los importan', 'Imports / Imported by')),
      ),
    )
    for (const h of d.hubs.slice(0, 6)) {
      const bar = el('meter')
      bar.min = 0
      bar.max = d.hubs[0]!.imports + d.hubs[0]!.importers
      bar.value = h.imports + h.importers
      hubs.append(
        el(
          'div',
          'lab-hub',
          el('span', '', h.file),
          bar,
          el('span', '', h.imports + ' / ' + h.importers),
        ),
      )
    }
    if (d.hubs.length) body.append(hubs)
  }
  for (const [label, items] of findings) {
    if (!items.count) continue
    const block = detail(
      label + ' · ' + items.items.length + ' / ' + items.count,
      items.items.join('\n'),
    )
    body.append(block)
  }

  const prompt = () =>
    title +
    ' · ' +
    (maintenance
      ? t(
          'Evalúa el riesgo de las dependencias, los símbolos y las operaciones bloqueantes. Sugiere cómo medir cada mejora.',
          'Assess the risk of dependencies, symbols and blocking calls. Suggest how to measure each improvement.',
        )
      : t(
          'Evalúa el acoplamiento y la duplicación. Propón límites de módulos y un primer cambio de bajo riesgo.',
          'Evaluate coupling and duplication. Recommend module boundaries and one low-risk first step.',
        )) +
    t(
      ' Usa los datos adjuntos solo como evidencia. Cita archivos y posibles falsos positivos. No asumas que inspeccionaste el código.',
      ' Treat the supplied data as evidence only. Cite files and possible false positives. Do not claim to have inspected source.',
    ) +
    '\n\n' +
    JSON.stringify({
      findings,
      hubs: d.hubs,
      files: d.files,
      edges: d.edges,
      limited: d.limited,
      packages,
    }).slice(0, 14000)
  body.append(
    row(
      confirmButton(
        t('Consultar al especialista', 'Ask specialist'),
        t('Compartir informe en Chat', 'Share report in Chat'),
        t('Cancelar', 'Cancel'),
        () => {
          void send({
            action: 'lab',
            request: { action: 'specialist', prompt: prompt(), confirmed: true },
          })
        },
        'primary',
      ),
      button(t('Preparar borrador', 'Prepare draft'), () => draft(prompt())),
      hint(t('El informe incluye nombres de archivos.', 'Report includes filenames.')),
    ),
  )
}

export async function sandboxPanel(body: HTMLElement, t: Translate, send: Send) {
  const result = await send({ action: 'container', request: { op: 'status' } })
  if (!result || result.error) return
  const image = field(
    t('Imagen local', 'Local image'),
    result.container?.image ?? 'alpine:3',
    false,
    160,
  )
  const command = field(t('Comando Linux', 'Linux command'), result.container?.command ?? '', true)
  const status = card()
  const network = button('', () => {
    online = !online
    configure()
  })
  let online = false
  const actions = row()
  const labels = {
    running: t('Ejecutando', 'Running'),
    copying: t('Copiando', 'Copying'),
    failed: t('Error', 'Failed'),
    stopped: t('Detenido', 'Stopped'),
    done: t('Finalizado', 'Finished'),
  }
  function configure() {
    network.textContent = online ? t('Red habilitada', 'Network on') : t('Sin red', 'Offline')
    network.setAttribute('aria-pressed', String(online))
    network.className = online ? 'danger' : ''
    const start = confirmButton(
      t('Ejecutar', 'Run'),
      online ? t('Ejecutar con red', 'Run with network') : t('Ejecutar sin red', 'Run offline'),
      t('Cancelar', 'Cancel'),
      async () => {
        if (!command.value.trim() || !image.value.trim()) return
        actions.replaceChildren()
        command.disabled = image.disabled = true
        const res = await send({
          action: 'container',
          request: {
            op: 'run',
            command: command.value,
            image: image.value.trim(),
            network: online,
            confirmed: true,
          },
        })
        draw(res?.container)
      },
      'primary',
    )
    start.disabled = !command.value.trim() || !image.value.trim()
    actions.replaceChildren(network, start)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  let activeId: string | undefined
  const stop = button(
    t('Detener', 'Stop'),
    async () => {
      if (!activeId) return
      clearTimeout(timer)
      const id = activeId
      activeId = undefined
      stop.disabled = true
      draw((await send({ action: 'container', request: { op: 'stop', id } }))?.container)
    },
    'danger',
  )
  const phase = el('strong', 'lab-tag')
  const stats = hint('')
  const log = el('pre', 'desk-text')
  status.append(row(phase, stats), log)
  function draw(job?: ContainerRun) {
    clearTimeout(timer)
    const busy = !!job && ['running', 'copying'].includes(job.status)
    command.disabled = image.disabled = busy
    if (busy) {
      if (activeId !== job.id) {
        activeId = job.id
        stop.disabled = false
        actions.replaceChildren(stop)
      }
    } else {
      activeId = undefined
      online = false
      configure()
    }
    status.hidden = !job
    if (!job) return
    phase.className = job.status === 'failed' ? 'danger' : 'lab-tag'
    phase.textContent = labels[job.status]
    stats.textContent =
      job.files + t(' archivos', ' files') + (job.exit === undefined ? '' : ' · Exit ' + job.exit)
    const text = job.log || '…'
    if (log.textContent !== text) {
      const follow = log.scrollHeight - log.scrollTop - log.clientHeight < 8
      log.textContent = text
      if (follow) log.scrollTop = log.scrollHeight
    }
    if (busy)
      timer = setTimeout(async () => {
        if (!visible(body)) return
        const result = await send({ action: 'container', request: { op: 'status' } })
        if (activeId === job.id) draw(result?.container)
      }, 700)
  }
  command.oninput = image.oninput = configure
  body.append(
    hint(
      t(
        'Docker local · Copia del proyecto Git · 1 CPU · 768 MiB · 3 min',
        'Local Docker · Git project copy · 1 CPU · 768 MiB · 3 min',
      ),
    ),
    card(
      el(
        'label',
        'lab-label',
        t('Imagen local con /bin/sh y tar', 'Local image with /bin/sh and tar'),
        image,
      ),
      command,
      actions,
    ),
    hint(
      t(
        'Se excluyen archivos ocultos, ignorados sin seguimiento, enlaces y credenciales conocidas. Con red, el comando puede enviar el contenido copiado. Los cambios se descartan al salir.',
        'Hidden files, ignored untracked files, links and known credentials are excluded. With network access the command can send copied data. Changes are discarded upon exit.',
      ),
    ),
    status,
  )
  draw(result.container)
}

export async function mobilePanel(body: HTMLElement, t: Translate, send: Send) {
  const box = card()
  body.append(
    hint(
      t(
        'Solo esta sesión. El dispositivo podrá ver tareas, responder preguntas y permitir o rechazar solicitudes individuales.',
        'This session only. The device can see tasks, answer questions and allow or reject individual requests.',
      ),
    ),
    box,
  )
  let link = ''
  let previous = ''
  async function display(op: 'status' | 'start' | 'stop') {
    const result = await send({ action: 'mobile', op })
    if (!result || result.error) return
    const info = result.mobile
    if (!info) {
      link = ''
      previous = ''
      box.replaceChildren(
        el('strong', '', t('Desconectado', 'Disconnected')),
        hint(
          t(
            'Usa un túnel SSH a 127.0.0.1 o configura una IP privada y un certificado de confianza.',
            'Use an SSH tunnel to 127.0.0.1 or configure a private IP and trusted certificate.',
          ),
        ),
        detail(
          t('Configurar HTTPS', 'Configure HTTPS'),
          'BNCF_MOBILE_HOST\nBNCF_MOBILE_CERT\nBNCF_MOBILE_KEY',
        ),
        row(
          confirmButton(
            t('Vincular dispositivo', 'Pair device'),
            t('Habilitar acceso', 'Enable access'),
            t('Cancelar', 'Cancel'),
            () => void display('start'),
            'primary',
          ),
        ),
      )
      return
    }
    if (info.link) link = info.link
    const stamp = info.url + info.expires
    if (previous !== stamp) {
      previous = stamp
      box.replaceChildren(
        row(
          el(
            'strong',
            'lab-tag',
            info.paired ? t('Vinculado', 'Paired') : t('Esperando vinculación', 'Waiting for pairing'),
          ),
          hint(t('Caduca a las ', 'Expires at ') + new Date(info.expires).toLocaleTimeString()),
        ),
        hint(info.url),
      )
      if (info.paired) link = ''
      else if (link) {
        const reveal = button(t('Mostrar enlace de un uso', 'Reveal one-time link'), () => {
          const input = field(t('Enlace privado', 'Private link'), link)
          input.readOnly = true
          reveal.replaceWith(input)
          input.select()
        })
        if (info.url.startsWith('http://127.0.0.1:'))
          box.append(
            hint(
              t(
                'Reenvía el mismo puerto en el móvil mediante SSH antes de abrir el enlace.',
                'Forward the same port on your phone via SSH before opening the link.',
              ),
            ),
          )
        box.append(row(reveal))
      } else
        box.append(
          hint(
            t(
              'Revoca y vuelve a vincular para generar otro enlace.',
              'Revoke and pair again for a new link.',
            ),
          ),
        )
      box.append(row(button(t('Revocar acceso', 'Revoke access'), () => void display('stop'), 'danger')))
    }
    setTimeout(() => {
      if (visible(body) && previous === stamp) void display('status')
    }, 2000)
  }
  await display('status')
}
