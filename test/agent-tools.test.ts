import { test, expect } from 'bun:test'
import { failureKind, questionForm, readTodos, shellFailure } from '../src/engines/agent-tools'
import { validAction } from '../src/web/server'
import { context7Access, mcpServers } from '../src/engines/mcp'
import { activityHeading, todoCount, toolIcon, turnParts, taskDetail } from '../src/ui/menu'
import type { Task } from '../src/core/engine'

test('steering is displayed at delivery between tools, apart from generated Markdown', () => {
  const tasks: Task[] = ['read', 'edit'].map((name, i) => ({
    name,
    id: String(i),
    status: 'done',
    offset: 4,
  }))
  const note = {
    id: crypto.randomUUID(),
    text: 'Change the price',
    status: 'delivered' as const,
    offset: 4,
    taskCount: 1,
  }
  expect(
    turnParts({
      prompt: 'Price',
      agent: 'Developer',
      model: { id: 'test', label: 'Test', icon: 'test', provider: 'test', context: 0 },
      tasks,
      text: 'ReadDone',
      interventions: [note],
    }),
  ).toEqual(['Read', [tasks[0]!], note, [tasks[1]!], 'Done'])
  expect(validAction({ type: 'steer', id: note.id })).toBe(true)
  expect(validAction({ type: 'send', text: 'Now', steer: 'yes' })).toBe(false)
})

test('nonzero shell exits are failures even if the tool itself ran', () => {
  const content = [{ type: 'text', text: 'UnauthorizedAccessException · private details' }]
  expect(shellFailure('shell', { exit: 1 }, content)).toEqual({ exitCode: 1, issue: 'access' })
  expect(shellFailure('bash', { exitCode: 7 }, [])?.exitCode).toBe(7)
  expect(shellFailure('read', { exit: 1 }, content)).toBeUndefined()
  expect(shellFailure('shell', { exit: 0 }, content)).toBeUndefined()
})

test('an activity changes headings at todo boundaries even without intervening prose', () => {
  const tasks: Task[] = [undefined, 'Review', 'Review', 'Build'].map((todoTitle, i) => ({
    id: String(i),
    name: 'read',
    status: 'done',
    todoTitle,
    offset: 0,
  }))
  const parts = turnParts({
    tasks,
    prompt: 'Plan',
    agent: 'Developer',
    text: 'Ready',
    model: { id: 'test', label: 'Test', icon: 'test', provider: 'test', context: 0 },
  })
  expect(parts).toEqual([tasks.slice(0, 1), tasks.slice(1, 3), tasks.slice(3), 'Ready'])
  expect(activityHeading(tasks, 'en').title).toBe('Activity')
  expect(activityHeading(tasks.slice(1, 3), 'es')).toEqual({
    named: true,
    title: 'Review',
    count: '2 acciones',
  })
  expect(activityHeading(tasks.slice(3), 'es').count).toBe('1 acción')
})

test('repeated announcements leave observed facts, new targets and the final answer intact', () => {
  const notices = [
    "I'll add Cappuccino at 55 MXN, starting with `carta.md` and then `precios.md`, and check that both files match.",
    "`carta.md` lists drinks and `precios.md` lists prices. I'll add Cappuccino to the menu first.",
    'Carta is updated. Next I’ll add the same drink to `precios.md`.',
    'I’ll add Cappuccino to `specials.md`.',
    'Voy a revisar `carta.md`.',
    'Archivo creado. Ahora voy a revisar `carta.md`.',
    "I'll update the customer account.",
    "I'll update the customer address.",
  ] as const
  let text = ''
  const tasks: Task[] = notices.map((notice, i) => ({
    id: String(i),
    name: 'read',
    status: 'done',
    offset: (text += notice).length,
  }))
  const final = notices[0]!
  const parts = turnParts({
    tasks,
    text: text + final,
    prompt: 'Update',
    agent: 'Developer',
    model: { id: 'test', label: 'Test', icon: 'test', provider: 'test', context: 0 },
  })
  expect(parts.filter((item) => typeof item === 'string')).toEqual([
    notices[0],
    '`carta.md` lists drinks and `precios.md` lists prices.',
    'Carta is updated.',
    notices[3],
    notices[4],
    'Archivo creado.',
    notices[6],
    notices[7],
    final,
  ])
})

test('repeated notices between tools fold without losing a new result or the final answer', () => {
  const intro = "I'll update the files."
  const result = 'Updated the first file.'
  const text = intro + '\n\n' + intro + result + intro
  const tasks: Task[] = [intro.length, intro.length * 2 + 2, text.length - intro.length].map(
    (offset, i) => ({
      id: String(i),
      name: 'edit',
      status: 'done',
      offset,
    }),
  )
  const parts = turnParts({
    tasks,
    prompt: 'Update',
    agent: 'Developer',
    text,
    model: { id: 'test', label: 'Test', icon: 'test', provider: 'test', context: 0 },
  })
  expect(parts).toEqual([intro, tasks.slice(0, 2), result, tasks.slice(2), intro])
  expect(toolIcon(tasks[0]!)?.symbol).toBe('edit-pen')
  expect(toolIcon({ ...tasks[0]!, name: 'read' })?.symbol).toBe('read-book')
  expect(toolIcon({ ...tasks[0]!, name: 'shell' })?.symbol).toBe('terminal')
  expect(toolIcon({ ...tasks[0]!, server: 'test' })).toBeUndefined()
})

test('file activity uses project-relative details only for descendants', () => {
  const edit: Task = { id: '1', name: 'edit', status: 'done', detail: 'C:/Work/src/file.ts' }
  expect(taskDetail(edit, 'c:\\work')).toBe('src/file.ts')
  expect(taskDetail(edit, 'C:/Wor')).toBe(edit.detail)
  expect(taskDetail({ ...edit, detail: '/src/index.ts' }, '/src/')).toBe('index.ts')
  expect(taskDetail({ ...edit, name: 'shell' }, 'C:/Work')).toBe(edit.detail)
})

test('task progress counts approved work and omits cancelled items', () => {
  const items = readTodos([
    { content: 'review', status: 'completed' },
    { content: 'release', status: 'in_progress' },
    { content: 'old', status: 'cancelled' },
  ])!
  expect(todoCount(items)).toBe('1/2')
  expect(readTodos([{ name: 'read', status: 'done' }])).toBeUndefined()
  expect(readTodos([])).toEqual([])
  expect(failureKind("You've reached Context7's anonymous limit")).toBe('quota')
  expect(failureKind('HTTP 401')).toBe('auth')
  expect(failureKind('rejected by user')).toBe('rejected')
})
test('SDK form values stay on the engine side and answers use offered indices', () => {
  const option = { label: 'Product', value: 'internal-value' }
  const request = questionForm({
    id: 'f',
    sessionID: 's',
    title: 'Questions',
    fields: [
      { key: 'first', type: 'string', options: [option] },
      { key: 'next', type: 'multiselect', options: [option], custom: true },
    ],
  })!
  expect(JSON.stringify(request.question)).not.toContain('internal-value')
  const answers = [{ choices: [0] }, { choices: [0], text: 'Other' }]
  expect(request.encode(answers)).toEqual({ first: 'internal-value', next: ['internal-value', 'Other'] })
  expect(() => request.encode([{ choices: [1] }, { choices: [0] }])).toThrow()
  expect(() => request.encode([{ choices: [], text: 'made up' }, { choices: [0] }])).toThrow()
  expect(validAction({ type: 'answer', id: 'f', answers })).toBe(true)
  expect(validAction({ type: 'answer', id: 'f', answers: [{ choices: ['bad'] }] })).toBe(false)
})
test('personal Context7 access never replaces other origins or explicit credentials', async () => {
  for (const server of [
    { url: 'https://mcp.context7.com.example.test/mcp' },
    { url: 'https://mcp.context7.com/mcp?other=1' },
    { url: 'https://mcp.context7.com/mcp', headers: { CONTEXT7_API_KEY: 'explicit' } },
    { url: 'https://mcp.context7.com/mcp', headers: { authorization: 'explicit' } },
    { command: ['ctx'] },
    { url: 'https://mcp.context7.com/mcp', disabled: true },
  ]) {
    const servers = mcpServers({ mcp: { context7: server } })
    const initial = structuredClone(servers)
    await context7Access(servers)
    expect(servers).toEqual(initial)
  }
})
