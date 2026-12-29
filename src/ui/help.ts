import { homedir } from 'node:os'
import { sep } from 'node:path'
import { version } from '../../package.json'
import { safeText, type Language } from '../core/engine'
import { steam } from '../core/startup'
import { existingHome, projectRoot } from '../storage/project'
import { lastSelection } from '../storage/sqlite'
import { dottedBrand } from './icons'

export async function showHelp(directory: string, lang: Language, motion: boolean, demo: boolean) {
  const out = process.stdout
  const tty = out.isTTY && process.env.TERM !== 'dumb'
  const color = tty && !('NO_COLOR' in process.env)
  const t = (es: string, en: string) => (lang === 'es' ? es : en)
  const paint = (rgb: string, text: string) =>
    color ? '\x1b[38;2;' + rgb + 'm' + text + '\x1b[0m' : text
  const green = (s: string) => paint('1;205;106', s)
  const mint = (s: string) => paint('175;230;212', s)
  const dim = (s: string) => paint('172;183;177', s)
  const home = homedir()
  const path = directory.startsWith(home + sep) ? '~' + directory.slice(home.length) : directory
  const engine = demo ? 'Demo' : 'OpenCode'
  let last
  try {
    last = lastSelection(projectRoot(directory), engine, existingHome())
  } catch {
    // Help also works for a path that does not exist yet.
  }
  const field = (s: string) => safeText(s).replace(/[\n\t]/g, ' ')
  const agent =
    last?.agent === 'Developer' || !last?.agent ? t('Desarrollador', 'Developer') : last.agent
  const lines = [
    green('Binary Coffee CLI ') + mint('v' + version),
    dim(engine + ' · ' + field(last?.provider ?? '/connect')),
    dim(field(agent) + ' · ' + field(last?.model ?? '/models')),
    mint('/effort ') + dim(field(last?.effort ?? t('predeterminado', 'default'))),
    dim(field(path)),
  ]
  const mark = dottedBrand(7).split('\n')
  const width = tty ? out.columns : Infinity
  const margin = 2 + Bun.stringWidth(mark[0]!)
  const beside = lines.every((line) => margin + 3 + Bun.stringWidth(line) < width)
  if (margin < width) {
    const vapor = (i: number) =>
      ' '.repeat(Math.floor((margin + 2 - steam[0]!.length) / 2)) + mint(steam[i]!)
    const rows = mark.map(
      (row, i) => '  ' + green(row) + (beside && lines[i - 1] ? '   ' + lines[i - 1] : ''),
    )
    out.write('\n' + vapor(0) + '\n' + rows.join('\n') + '\n')
    // Repaint just the cup and steam, leaving the text and shell scrollback intact.
    const height = mark.length + 1
    if (tty && motion && out.rows > height) {
      for (let i = 1; i <= mark.length; i++) {
        await Bun.sleep(85)
        if (width !== out.columns || out.rows <= height) break
        const glow = mark.length - i - 1
        const frame = mark.map((row, y) => '  ' + (y === glow ? mint(row) : green(row)))
        out.write(
          '\x1b[' + height + 'A\r' + [vapor(i % steam.length), ...frame].join('\r\x1b[B') + '\r\x1b[B',
        )
      }
    }
  }
  if (!beside) out.write(lines.map((line) => '  ' + line).join('\n') + '\n')
  const section = (es: string, en: string) => '\n  ' + green(t(es, en))
  const row = (option: string, es: string, en: string) => '  ' + mint(option.padEnd(25)) + t(es, en)
  out.write(
    [
      section('Uso', 'Usage'),
      '  bncf [--cwd DIR] [--model provider/id] [--lang en|es]',
      '  bncf login [provider [method]]   ·   bncf login chatgpt   ·   bncf login context7',
      section('Interfaz', 'Display'),
      row(
        '--terminal',
        'Usar la pestaña actual (por defecto)',
        'Fill the current terminal tab (default)',
      ),
      row('--inline', 'Usar una terminal existente', 'Require an existing terminal'),
      row('--fullscreen', 'Abrir una ventana a pantalla completa', 'Open a separate full-screen window'),
      row('--web', 'Interfaz local en 127.0.0.1', 'Local UI on 127.0.0.1'),
      row('--native', 'Solo texto con OpenTUI (F2)', 'Text-only OpenTUI (F2)'),
      row('--demo', 'Demostración local sin conexión', 'Offline demo with simulated edits'),
      row(
        '--lang en|es',
        'Idioma de la interfaz y las respuestas',
        'Interface and reply language (default en)',
      ),
      row('--no-motion', 'Desactivar animaciones', 'Disable animations'),
      row('-h, --help', 'Mostrar esta ayuda', 'Show this help'),
      row('-v, --version', 'Mostrar la versión', 'Print version'),
      section('Agente y permisos', 'Agent and permissions'),
      row('--mode MODE', 'agent (predeterminado), chat, auto', 'agent (default), chat, auto'),
      row(
        '--auto',
        'Automatizar tareas, lecturas y ediciones locales',
        'Automate tasks, reads and routine local edits',
      ),
      row(
        '--trust-project',
        'Preseleccionar la confianza en esta carpeta',
        'Preselect trust at the folder prompt',
      ),
      '  ' + paint('248;161;161', '--dangerously-skip-permissions'),
      '    ' +
        t(
          'Permite herramientas, comandos y MCP sin confirmar. Solo en esta ejecución.',
          'Allow tools, commands and MCP without approval for this run.',
        ),
      '  ' +
        dim(
          t(
            'Siempre se pregunta por la carpeta. R omite la configuración del proyecto.',
            'Folder trust is requested on every launch. R skips project settings.',
          ),
        ),
      section('Comandos y atajos', 'Commands and shortcuts'),
      row('/effort [level]', 'Ver o elegir el esfuerzo del modelo', 'Show or select model effort'),
      '  /models   /connect   /permissions   /auto   /sessions   /skills   /mcp',
      '  /settings   /worktree   /checkpoints   /team   /verify   /timings',
      '  ' +
        t('Alt S   Intervenir en el turno activo con texto', 'Alt S   Steer the active turn with text'),
      '  ' +
        t(
          'Ctrl N  Nueva sesión   Tab  Siguiente   Ctrl W  Cerrar pestaña',
          'Ctrl N  New session   Tab  Next tab   Ctrl W  Close tab',
        ),
      '  ' +
        t(
          'Ctrl P  Comandos       Shift Tab  Modo  Ctrl L  EN/ES',
          'Ctrl P  Commands      Shift Tab  Mode   Ctrl L  EN/ES',
        ),
      '  ' +
        t(
          'Alt V   Pegar imagen   Ctrl Enter  Reanudar cola en pausa',
          'Alt V   Paste image   Ctrl Enter  Resume paused queue',
        ),
      '  ' + t('Esc     Cancelar       Ctrl C  Salir', 'Esc     Cancel        Ctrl C  Exit'),
      '',
    ].join('\n'),
  )
}
