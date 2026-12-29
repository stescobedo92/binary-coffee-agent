import type { Repository } from '../core/engine'
import type { GitAction, GitRequest, GitResult } from '../core/git'

type Translate = (es: string, en: string) => string
type Execute = (session: string, request: GitRequest) => Promise<GitResult>
const dialog = document.querySelector<HTMLDialogElement>('#gitDialog')!
const confirm = dialog.querySelector<HTMLButtonElement>('#gitConfirm')!
const cancel = dialog.querySelector<HTMLButtonElement>('#gitCancel')!
const branches = dialog.querySelector<HTMLElement>('#branches')!
const status = dialog.querySelector<HTMLElement>('#gitStatus')!
const target = dialog.querySelector<HTMLElement>('#gitTarget')!

export function gitDialog(
  repo: Repository,
  action: Exclude<GitAction, 'branches'>,
  label: string,
  session: string,
  execute: Execute,
  t: Translate,
  demo: boolean,
) {
  const { path, branch } = repo
  const isSwitch = action === 'switch'
  const remote = 'origin/' + branch
  const details = {
    switch: t('Elige una rama local.', 'Choose a local branch.'),
    fetch: t('Actualizar las referencias de origin.', 'Fetch remote branches from origin.'),
    push: t('Publicar los commits de ', 'Publish commits from ') + branch + ' → ' + remote,
    pull: remote + ' → ' + branch + t(' · Solo avance rápido', ' · Fast-forward only'),
  }
  const errors = {
    changed: t('El repositorio cambió. Vuelve a abrir /repos.', 'Repository changed. Reopen /repos.'),
    busy: t('Espera a que termine el trabajo en curso.', 'Wait for the current work to finish.'),
    dirty: t(
      'Guarda los cambios con commit o stash antes de continuar.',
      'Commit or stash your changes first.',
    ),
    restricted: t('Abre el proyecto en modo de confianza.', 'Open the project as trusted.'),
    failed: t(
      'Git no completó la operación. Revisa el repositorio y las credenciales.',
      'Git could not complete this operation. Check the repository and credentials.',
    ),
  }
  let selected: string | undefined
  let active = true
  dialog.querySelector('h2')!.textContent = label + ' · ' + repo.name
  target.textContent =
    (demo ? t('Operación Git real · ', 'Live Git operation · ') : '') + path + ' · ' + branch
  status.classList.remove('neg')
  status.textContent = details[action]
  branches.replaceChildren()
  confirm.textContent = label
  confirm.hidden = false
  confirm.disabled = isSwitch
  cancel.textContent = t('Cancelar', 'Cancel')
  cancel.onclick = () => dialog.close()
  dialog.onclose = () => {
    active = false
  }
  dialog.showModal()
  cancel.focus()

  async function run(op: GitAction) {
    const listing = op === 'branches'
    confirm.disabled = true
    status.textContent = listing ? t('Cargando ramas…', 'Loading branches…') : label + '…'
    if (!listing) {
      branches.replaceChildren()
      cancel.textContent = t('Cerrar', 'Close')
    }
    const result = await execute(session, { action: op, path, branch, target: selected }).catch(
      (): GitResult => ({ ok: false, error: 'failed' }),
    )
    if (!active || !dialog.open) return
    if (!result.ok || !listing) {
      confirm.hidden = true
      cancel.textContent = t('Cerrar', 'Close')
      status.classList.toggle('neg', !result.ok)
      status.textContent = result.ok
        ? '✓ ' + t('Operación completada', 'Completed')
        : errors[result.error]
      cancel.focus()
      return
    }
    const alternatives = (result.branches ?? []).filter((b) => b !== branch)
    status.textContent = alternatives.length
      ? details.switch
      : t('No hay otras ramas locales.', 'No other local branches.')
    for (const name of alternatives) {
      const button = document.createElement('button')
      button.textContent = name
      button.setAttribute('aria-pressed', 'false')
      button.onclick = () => {
        selected = name
        branches.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false')
        button.setAttribute('aria-pressed', 'true')
        status.textContent = branch + ' → ' + name
        confirm.disabled = false
      }
      branches.append(button)
    }
  }
  confirm.onclick = () => void run(action)
  if (isSwitch) void run('branches')
}
