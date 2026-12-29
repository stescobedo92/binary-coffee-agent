import type { DeskRequest, DeskResult } from '../core/desk'
import type { ViewState } from '../core/workspace'
import { type Translate, element, button, hint, field, row, card, confirmButton } from './desk-dom'

export function repositoryPanel(
  body: HTMLElement,
  s: ViewState,
  t: Translate,
  send: (req: DeskRequest) => Promise<DeskResult | undefined>,
  draft: (s: string) => void,
  issue?: { title: string; body: string; repo?: string },
) {
  const repos = s.repositories ?? []
  if (!repos[0]) {
    body.append(hint(t('No hay repositorios Git.', 'No Git repositories.')))
    return
  }
  let generation = 0
  async function show(repo: (typeof repos)[number]) {
    const token = ++generation
    const { path, branch, github } = repo
    const baseURL = 'https://github.com/' + github
    const link = (label: string, tail: string) => {
      const a = element('a', '', label)
      a.href = baseURL + tail
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      a.dataset.external = ''
      return a
    }
    const refresh = () => void show(repo)
    const content = element('div', 'desk-body')
    const status = hint(t('Consultando…', 'Loading…'))
    body.replaceChildren(
      row(
        ...repos.map((r) =>
          button(r.name + ' · ' + r.branch, () => void show(r), repo === r ? 'selected' : ''),
        ),
        button(t('Actualizar', 'Refresh'), refresh),
      ),
      status,
      content,
    )
    const res = await send({ path, branch, action: 'overview' })
    if (!res || token !== generation) return
    const problem = t(
      'No se completó. Revisa gh, los permisos y el estado de la rama.',
      'Unable to complete. Check gh, permissions and branch state.',
    )
    status.textContent = res.error ? problem : (github ?? t('Sin origen en GitHub', 'No GitHub origin'))
    const cancel = t('Cancelar', 'Cancel')
    const conflicts = res.conflicts ?? []
    content.append(
      element('strong', '', t('Conflictos locales', 'Local conflicts') + ' · ' + conflicts.length),
    )
    for (const c of conflicts) {
      const tools = row(
        button(t('Pedir ayuda al agente', 'Ask the agent'), () =>
          draft(
            t('Revisa y resuelve el conflicto local en ', 'Review and resolve the local conflict in ') +
              JSON.stringify(c.file) +
              ' · ' +
              repo.path +
              '\n',
          ),
        ),
      )
      const box = card(element('strong', '', c.file), tools)
      if (c.content !== undefined && c.version) {
        const editor = field(c.file, c.content, true, 131072)
        editor.className = 'conflict'
        box.append(editor)
        const msg = hint(
          t(
            'Revisa el resultado y elimina los marcadores antes de guardar.',
            'Review your resolution and remove conflict markers before saving.',
          ),
        )
        tools.append(
          confirmButton(
            t('Guardar e incluir en el índice', 'Save and stage'),
            t('Confirmar resolución', 'Confirm resolution'),
            cancel,
            async () => {
              const r = await send({
                action: 'resolve',
                path,
                branch,
                version: c.version!,
                file: c.file,
                content: editor.value,
                confirmed: true,
              })
              if (!r || token !== generation) return
              if (r.error) {
                msg.textContent = t(
                  'Revisa si quedan marcadores o si cambió el archivo. Actualiza antes de reintentar.',
                  'Check for markers or file changes. Refresh before trying again.',
                )
                return
              }
              refresh()
            },
          ),
        )
        box.append(msg)
      }
      content.append(box)
    }
    if (!github) return
    if (!repo.detached && !conflicts.length) {
      const create = element('details')
      const title = field(t('Título', 'Title'), '', false, 200)
      const base = field(t('Rama de destino', 'Target branch'), '', false, 200)
      const desc = field(t('Descripción', 'Description'), '', true, 10000)
      if (issue && (!issue.repo || issue.repo === repo.path)) {
        title.value = issue.title.slice(0, 200)
        desc.value = issue.body
      }
      const result = hint(
        t(
          'Primero publica la rama con /repos. Se creará un PR en GitHub.',
          'Push the current branch in /repos first. This creates a PR on GitHub.',
        ),
      )
      let busy = false
      create.append(
        element('summary', '', t('Crear pull request desde ', 'Create pull request from ') + branch),
        card(
          row(title, base),
          desc,
          result,
          row(
            confirmButton(
              t('Crear PR', 'Create PR'),
              t('Publicar en GitHub', 'Publish on GitHub'),
              cancel,
              async () => {
                if (busy) return
                if (!title.value.trim() || !base.value.trim() || base.value.trim() === branch) {
                  result.textContent = t(
                    'Indica el título y otra rama de destino.',
                    'Enter a title and a different target branch.',
                  )
                  return
                }
                busy = true
                const r = await send({
                  action: 'create',
                  path,
                  branch,
                  title: title.value.trim(),
                  base: base.value.trim(),
                  body: desc.value,
                  confirmed: true,
                })
                if (!r || token !== generation) return
                busy = false
                if (r.created) create.replaceWith(link('PR #' + r.created, '/pull/' + r.created))
                else result.textContent = problem
              },
              'primary',
            ),
          ),
        ),
      )
      content.append(create)
    }
    content.append(link('Pull requests ↗', '/pulls'))
    if (res.pulls?.length === 0) content.append(hint(t('Sin PR abiertos', 'No open pull requests')))
    for (const pr of res.pulls ?? []) {
      const discussion = element('div', 'desk-body')
      const comments = button(t('Comentarios y revisiones', 'Comments and reviews'), async () => {
        if (discussion.childElementCount) {
          discussion.replaceChildren()
          return
        }
        comments.disabled = true
        const result = await send({ action: 'comments', path, branch, number: pr.number })
        comments.disabled = false
        if (!result || token !== generation) return
        discussion.append(
          hint(
            result.error ? problem : result.comments?.length ? '' : t('Sin comentarios', 'No comments'),
          ),
        )
        for (const r of result.comments ?? [])
          discussion.append(
            card(
              element('strong', '', r.author + (r.path ? ' · ' + r.path : '')),
              element('p', 'desk-text', r.body),
            ),
          )
      })
      content.append(
        card(
          link('#' + pr.number + ' ' + pr.title, '/pull/' + pr.number),
          hint(pr.head + ' → ' + pr.base),
          row(comments),
          discussion,
        ),
      )
    }
    content.append(link('GitHub Actions ↗', '/actions'))
    if (res.runs?.length === 0) content.append(hint(t('Sin ejecuciones', 'No workflow runs')))
    for (const run of res.runs ?? [])
      content.append(
        row(
          link(run.name + ' · ' + run.branch, '/actions/runs/' + run.id),
          element('strong', run.state === 'failure' ? 'danger' : '', run.state),
        ),
      )
  }
  void show(repos.find((r) => r.path === issue?.repo) ?? repos[0])
}
