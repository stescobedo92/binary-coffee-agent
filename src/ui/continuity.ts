import { keyOf } from '../core/engine'
import type { State } from '../core/session'
import type { Tabs } from '../core/workspace'
import type { Choice } from './menu'

export function continuityTitles(t: (es: string, en: string) => string) {
  return {
    index: t('Índice de símbolos', 'Symbol index'),
    rules: t('Reglas de permisos', 'Permission rules'),
    changes: t('Revisar cambios', 'Review changes'),
    debug: t('Depuración autónoma', 'Autonomous debugging'),
    resume: t('Reanudar sesión interrumpida', 'Resume interrupted session'),
    compact: t('Comprimir contexto', 'Compact context'),
    fallback: t('Proveedor de respaldo', 'Fallback provider'),
  }
}

export function reviewTargets(s: State) {
  const seen = new Set<string>()
  return s.history
    .flatMap((turn) => turn.checkpoints ?? [])
    .reverse()
    .filter((p) => {
      if (p.undone || seen.has(p.file)) return false
      seen.add(p.file)
      return !p.reviewed
    })
}

export function continuityMenu(
  s: State & Partial<Tabs>,
  name: keyof ReturnType<typeof continuityTitles>,
  choices: Choice[],
) {
  const t = (es: string, en: string) => (s.lang === 'es' ? es : en)
  if (!s.options && name !== 'resume' && name !== 'compact')
    return t('Abre un proyecto de confianza.', 'Open a trusted project.')
  switch (name) {
    case 'rules': {
      const request = s.permissions[0]
      const kinds = {
        read: t('Solo lectura en esta carpeta', 'Read only in this folder'),
        edit: t('Edición en esta carpeta', 'Edit in this folder'),
        tool: t('Misma herramienta y argumentos', 'Same tool and arguments'),
        command: t('Mismo comando y argumentos', 'Same command and arguments'),
        test: t('Misma ejecución de pruebas', 'Same test command'),
      }
      if (request?.rule) {
        const item = request.rule
        const detail = kinds[item.kind] + ' · ' + item.label
        choices.push({
          name: t('Permitir solo esta vez', 'Allow once'),
          note: t('Solo la solicitud actual', 'Current request only'),
          action: { type: 'reply', id: request.id, allow: true },
        })
        for (const scope of ['session', 'project'] as const)
          choices.push({
            name:
              scope === 'session'
                ? t('Permitir en esta sesión', 'Allow for this session')
                : t('Recordar en este proyecto', 'Remember for this project'),
            note: detail,
            action: { type: 'reply', id: request.id, allow: true, remember: scope },
          })
      }
      for (const scope of ['session', 'project'] as const)
        for (const item of (scope === 'session' ? s.sessionRules : s.options?.rules) ?? [])
          choices.push({
            name: t('Revocar', 'Revoke') + ' · ' + item.label,
            note:
              (scope === 'session' ? t('Sesión', 'Session') : t('Proyecto', 'Project')) +
              ' · ' +
              kinds[item.kind],
            action: { type: 'forgetRule', key: item.key, scope },
          })
      return request?.rule
        ? t(
            'Autoriza solicitudes equivalentes. Las carpetas solo incluyen archivos directos. El código de un comando puede cambiar.',
            'Allow matching requests. Folder rules cover direct files only. A command can run changed code.',
          )
        : t(
            'Crea reglas desde una solicitud de permiso. Selecciona una regla para revocarla.',
            'Create rules from a permission prompt. Select a rule to revoke it.',
          )
    }
    case 'index': {
      const result = s.symbols
      if (!s.indexing)
        choices.push({
          name: t('Actualizar índice', 'Refresh index'),
          note: '/index ' + (result?.query || t('símbolo', 'symbol')),
          action: { type: 'symbols', query: result?.query ?? '' },
        })
      for (const hit of result?.hits ?? [])
        choices.push({
          name: hit.name + ' · ' + hit.kind + ' · ' + hit.file + ':' + hit.line,
          note: [
            hit.uses.length ? t('Referencias', 'References') + ' · ' + hit.uses.join(', ') : '',
            hit.imports.length ? t('Dependencias', 'Dependencies') + ' · ' + hit.imports.join(', ') : '',
          ]
            .filter(Boolean)
            .join(' / '),
          insert: '@' + hit.file + ':' + hit.line + ' ' + hit.name + ' ',
        })
      return s.indexing
        ? t('Indexando…', 'Indexing…')
        : result
          ? [
              result.files + t(' archivos', ' files'),
              result.symbols + t(' símbolos', ' symbols'),
              result.query,
              result.limited ? t('Vista parcial', 'Partial view') : undefined,
            ]
              .filter(Boolean)
              .join(' · ')
          : t(
              'Genera un mapa local. El agente recibirá ubicaciones relevantes. Busca con /index nombre.',
              'Build a local map. The agent receives relevant locations. Search with /index name.',
            )
    }
    case 'resume': {
      const last = s.history.at(-1)
      if (s.busy || !last?.interrupted)
        return t('No hay una tarea interrumpida.', 'No interrupted task.')
      choices.push({
        name: t('Continuar desde el último paso', 'Continue from the last step'),
        note: last.prompt.slice(0, 200),
        action: { type: 'resume', confirmed: true },
      })
      return t(
        'Se comprobará el estado actual. Los permisos pendientes caducaron.',
        'The agent will check current state. Pending approvals have expired.',
      )
    }
    case 'compact': {
      if (s.history.length)
        choices.push({
          name: t('Comprimir ahora', 'Compact now'),
          note: s.tokens + ' tokens',
          action: { type: 'compact', confirmed: true },
        })
      choices.push({
        name: t('Comprimir al 75 %', 'Compact at 75%'),
        toggle: !!s.autoCompact,
        action: { type: 'autoCompact', enabled: !s.autoCompact },
      })
      return (
        t(
          'Conserva el historial local. El siguiente turno usará un resumen de objetivos, decisiones, tareas y archivos.',
          'Keep local history. The next turn uses a summary of goals, decisions, tasks and files.',
        ) + (s.summary ? t(' · Resumen activo', ' · Summary active') : '')
      )
    }
    case 'fallback':
      choices.push({
        name: t('Desactivar', 'Disable'),
        active: !s.fallback,
        action: { type: 'fallback', value: '', confirmed: true },
      })
      for (const m of s.models)
        if (m.provider !== s.model?.provider)
          choices.push({
            name: t('Autorizar', 'Authorize') + ' · ' + m.id,
            icon: m.icon,
            note: m.provider + ' · ' + m.context + ' tokens',
            active: s.fallback === keyOf(m),
            action: { type: 'fallback', value: keyOf(m), confirmed: true },
          })
      return t(
        'Solo esta sesión. Al fallar el proveedor, el elegido podrá recibir conversación, archivos y notas y generar cargos. Un reintento.',
        'Session only. On provider failure the selected provider may receive history, files and notes and charge for one retry.',
      )
    case 'debug':
      if (s.busy || s.mode === 'ask')
        return t('Elige Agente o Auto con la sesión libre.', 'Use Agent or Auto while idle.')
      if (s.changes.length)
        choices.push({
          name: t('Reproducir y corregir', 'Reproduce and fix'),
          note: t('Pruebas de todos los cambios', 'Tests for all changes'),
          action: { type: 'debug' },
        })
      for (const f of s.changes) choices.push({ name: f.file, action: { type: 'debug', file: f.file } })
      choices.push({ name: t('Elegir una ruta', 'Choose a path'), insert: '/debug ' })
      return t(
        '/debug ruta · Ejecuta la prueba, envía al modelo extractos del error y permite hasta tres correcciones.',
        '/debug path · Run the test, send error excerpts to the model and allow up to three repairs.',
      )
    case 'changes': {
      const edit = s.review
      if (edit) {
        choices.push({
          name: t('Guardar selección', 'Save selection'),
          note: edit.file + ' · ' + edit.rejected.length + t(' rechazadas', ' rejected'),
          action: { type: 'decideEdit', id: edit.id, rejected: edit.rejected, confirmed: true },
        })
        const rejected = new Set(edit.rejected)
        if (edit.count)
          choices.push({
            name:
              rejected.size === edit.count
                ? t('Conservar todo', 'Keep all')
                : t('Rechazar todo', 'Reject all'),
            action: { type: 'toggleLine', id: edit.id, line: 0, group: 'all' },
          })
        let block = -1
        for (const line of edit.lines)
          if (line.id !== undefined) {
            if (line.block !== block) {
              block = line.block
              choices.push({
                name: t('Alternar bloque ', 'Toggle hunk ') + block,
                action: { type: 'toggleLine', id: edit.id, line: line.id, group: 'block' },
              })
            }
            choices.push({
              name: (rejected.has(line.id) ? '× ' : '✓ ') + line.kind + ' ' + line.text,
              note: edit.file + ' · ' + line.line,
              action: { type: 'toggleLine', id: edit.id, line: line.id },
            })
          }
      }
      for (const p of reviewTargets(s))
        choices.push({
          name: p.file,
          note: t('Revisar por línea', 'Review by line'),
          action: { type: 'inspectEdit', id: p.id },
        })
      return t(
        'Se incluyen ediciones con punto de restauración. Marca las líneas que quieras conservar.',
        'Includes checkpointed edits. Check the lines to keep.',
      )
    }
  }
}
