import { identity } from '../core/identity'
import type { Emit, Engine, Prompt } from '../core/engine'
import type { ViewState, Workspace } from '../core/workspace'

export const demoModel = 'anthropic/claude-sonnet-5'
export const demoFiles = ['src/search.ts', 'tests/search.test.ts', 'AGENTS.md']

const example = {
  es: {
    prompt: 'Evita las búsquedas vacías en @search.ts y conserva los filtros.',
    answer:
      'El buscador envía la petición incluso si solo escribes espacios. Propongo limpiar el texto antes de consultar y mantener los filtros intactos.',
    tasks: ['Revisar el buscador', 'Validar el cambio', 'Probar los filtros'],
    skills: ['Revisar', 'Probar'],
  },
  en: {
    prompt: 'Skip empty searches in @search.ts while keeping the filters intact.',
    answer:
      'The search sends a request even if you only type spaces. I suggest trimming the query first and leaving the filters intact.',
    tasks: ['Review search logic', 'Validate change', 'Test filters'],
    skills: ['Review', 'Test'],
  },
}

// Project the bilingual sample locally. Never rewrite a person's real history.
export function localizedView(view: ViewState): ViewState {
  if (view.engine !== 'Demo') return view
  const language = example[view.lang]
  const other = example[view.lang === 'es' ? 'en' : 'es']
  const title = (text: string) => {
    if (text === other.prompt) return language.prompt
    if (text === other.tasks[0]) return language.tasks[0]!
    if (text === 'Validate filters' || text === 'Validar los filtros')
      return view.lang === 'es' ? 'Validar los filtros' : 'Validate filters'
    return text
  }
  return {
    ...view,
    todos: view.todos.map((item, i) => ({ ...item, content: language.tasks[i] ?? item.content })),
    sessions: view.sessions.map((s) => ({
      ...s,
      title: title(s.title),
      summary: s.summary === other.answer ? language.answer : s.summary,
    })),
    skills: view.skills.map((s, i) => ({ ...s, description: language.skills[i] ?? s.description })),
    history: view.history.map((turn) => ({
      ...turn,
      prompt: title(turn.prompt),
      text: turn.text === other.answer ? language.answer : turn.text,
      tasks: turn.tasks.map((task) => ({ ...task, name: language.tasks[Number(task.id)] ?? task.name })),
    })),
  }
}

export async function seedDemo(app: Workspace) {
  if (app.state.engine !== 'Demo') throw Error('Demo only')
  await app.start()
  await app.dispatch({
    type: 'send',
    text: example[app.state.lang].prompt,
  })
  const request = app.state.permissions[0]
  if (request) await app.dispatch({ type: 'reply', id: request.id, allow: true })
}

export class DemoEngine implements Engine {
  readonly name = 'Demo'
  fork() {
    return new DemoEngine()
  }
  private emit!: Emit
  async open(emit: Emit) {
    this.emit = emit
    emit({
      type: 'catalog',
      catalog: {
        models: [
          ['claude-sonnet-5', 'anthropic', 'Claude'],
          ['claude-opus-5-6', 'anthropic', 'Claude'],
          ['gpt-5.4', 'openai', 'OpenAI'],
          ['gemini-2.5-pro', 'google', 'Google'],
          ['qwen3-coder:30b', 'ollama', 'Ollama'],
          ['deepseek-v3', 'deepseek', 'DeepSeek'],
          ['mistral-large', 'mistral', 'Mistral'],
          ['custom-model', 'custom', 'Local'],
        ].map(([id = '', provider = '', label = '']) => ({
          id,
          provider,
          label,
          context: 200000,
          icon: identity(id, provider),
          efforts: provider === 'openai' || provider === 'anthropic' ? ['low', 'medium', 'high'] : [],
        })),
        agents: [
          { id: 'build', name: 'Developer', description: 'TypeScript' },
          { id: 'review', name: 'Reviewer', description: 'Code review' },
        ],
        skills: [
          { id: 'review', name: 'review', description: 'Review' },
          { id: 'tests', name: 'tests', description: 'Tests' },
        ],
        services: ['Context7', 'GitHub'].map((name) => ({ name, status: 'connected' })),
      },
    })
  }
  async send({ language }: Prompt) {
    this.emit({ type: 'delta', text: example[language].answer })
    this.emit({
      type: 'todos',
      items: example[language].tasks.map((content, i) => ({
        content,
        status: i ? 'pending' : 'completed',
      })),
    })
    example[language].tasks.forEach((name, i) =>
      this.emit({ type: 'task', task: { id: String(i), name, status: i ? 'running' : 'done' } }),
    )
    this.emit({ type: 'usage', tokens: 36000 })
    this.emit({
      type: 'changes',
      files: [
        {
          file: 'src/search.ts',
          additions: 3,
          deletions: 1,
          patch: [
            '@@ -12,3 +12,5 @@',
            ' async function search(query, filters) {',
            '-  return api.find(query, filters)',
            '+  const term = query.trim()',
            '+  if (!term) return []',
            '+  return api.find(term, filters)',
            ' }',
          ].join('\n'),
        },
      ],
    })
    this.emit({
      type: 'permission',
      request: { id: crypto.randomUUID(), action: 'edit', details: 'src/search.ts', autoEligible: true },
    })
  }
  async reply(id: string, allow: boolean) {
    this.emit({ type: 'resolved', id })
    this.emit({
      type: 'todos',
      items: example.en.tasks.map((content, i) => ({
        content,
        status: allow || !i ? 'completed' : 'cancelled',
      })),
    })
    for (const index of ['1', '2'])
      this.emit({ type: 'task', task: { id: index, name: '', status: allow ? 'done' : 'failed' } })
    if (!allow) this.emit({ type: 'changes', files: [] })
    this.emit({ type: 'finished' })
  }
  async cancel() {
    this.emit({ type: 'finished' })
  }
  async reset() {}
  async close() {}
}
