import type { Language } from './engine'

export type ProjectChoice = 'trust' | 'restricted' | 'quit'
export type Startup = {
  directory: string
  root: string
  branch: string
  preferTrust: boolean
  phase: 'ask' | 'opening' | 'closed'
}

export function startupText(lang: Language) {
  const es = lang === 'es'
  return {
    heading: es ? '¿Confías en esta carpeta?' : 'Do you trust this folder?',
    detail: es
      ? 'La configuración del proyecto puede iniciar servidores MCP y ejecutar código.'
      : 'Project settings can start MCP servers and run code.',
    scope: es
      ? 'Solo para esta sesión. Las ediciones requieren permiso.'
      : 'This session only. Edits still require permission.',
    opening: es ? 'Abriendo proyecto' : 'Opening project',
    closed: es ? 'Proyecto cerrado' : 'Project closed',
    root: es ? 'Raíz del proyecto' : 'Project root',
    choices: [
      { id: 'trust', label: es ? 'Confiar y abrir' : 'Trust and open', key: es ? 'S' : 'Y' },
      {
        id: 'restricted',
        label: es ? 'Abrir sin configuración local' : 'Skip project settings',
        key: 'R',
      },
      { id: 'quit', label: es ? 'Salir' : 'Quit', key: 'N' },
    ] as const,
  }
}

export function startupKey(key: string, lang: Language): ProjectChoice | undefined {
  if (key.toLowerCase() === 'escape') return 'quit'
  return startupText(lang).choices.find((choice) => choice.key === key.toUpperCase())?.id
}
