import type { Change, Permission } from '../core/engine'

export type Heat = 'read' | 'edit' | 'run'

const run = /^(?:bash|shell|powershell|pwsh|exec|command|webfetch|web_fetch|fetch|http|task)$/i
const edit = /^(?:edit|write|patch|apply_patch|multiedit|delete|move|create)$/i
const read = /^(?:read|list|glob|grep|question|todoread|todowrite)$/i

// A command stays hot even if a diff came with it. Anything unnamed is treated
// as an external call: a quiet Allow button is the failure this state exists to avoid.
export function permissionHeat(action: string, files: number): Heat {
  const name = action.trim().toLowerCase()
  if (run.test(name) || /\b(?:bash|shell|powershell|exec)\b/.test(name)) return 'run'
  if (files > 0 || edit.test(name)) return 'edit'
  if (read.test(name)) return 'read'
  return 'run'
}

export function permissionTargets(ask: Pick<Permission, 'files'>, changes: Change[] = []) {
  return ask.files?.length ? ask.files : changes
}

type Tr = (es: string, en: string) => string

export function permissionConsequence(heat: Heat, files: number, t: Tr) {
  if (heat === 'run') return t('Va a ejecutar un comando', 'This will run a command')
  if (heat === 'read')
    return t('Va a leer, sin modificar archivos', 'This will read, without changing files')
  if (files === 1) return t('Va a modificar 1 archivo', 'This will modify 1 file')
  if (files > 1) return t(`Va a modificar ${files} archivos`, `This will modify ${files} files`)
  return t('Va a modificar archivos', 'This will modify files')
}

export function permissionAllow(heat: Heat, t: Tr) {
  return heat === 'run' ? t('Ejecutar una vez', 'Execute once') : t('Permitir una vez', 'Allow once')
}
