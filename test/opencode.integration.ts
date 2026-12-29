import { basename, join } from 'node:path'
import { projectRoot } from '../src/storage/project'
import { observeRepositories } from '../src/storage/repositories'
import { mkdir, rm } from 'node:fs/promises'
import { strict as assert } from 'node:assert'
import { OpenCodeEngine } from '../src/engines/opencode'
import { Session } from '../src/core/session'
import { emptyOptions } from '../src/core/project-tools'
import { Workspace } from '../src/core/workspace'
import { serve } from '../src/web/server'

// Run in its own process. Never read developer credentials or send requests off loopback.
const dir = join(import.meta.dir, '..', 'node_modules', '.temp', crypto.randomUUID())
await mkdir(dir, { recursive: true })
for (const k of Object.keys(process.env)) {
  if (/API_KEY|OPENCODE|TOKEN|ACCESS_KEY|AUTH_|^XAI|^AWS|^GOOGLE|^OPENAI|^ANTHROPIC/i.test(k))
    delete process.env[k]
}
for (const k of [
  'USERPROFILE',
  'HOME',
  'TEMP',
  'TMP',
  'TMPDIR',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
])
  process.env[k] = dir
delete process.env.BNCF_TEST_KEY
let keyObserved = false
let priorContextSeen = false
let selectedEffort: string | null = null
const requests: string[] = []
const target = join(dir, 'hello.txt')
await Bun.write(target, 'one\n')
let edit = false
let repeatedReads = 0
let brew = false
let brewResult = false
let nextTool: { name: string; args: object } | undefined
const questionTool = {
  name: 'question',
  args: {
    questions: [
      {
        header: 'Choose',
        question: 'Which coffee?',
        options: [
          { label: 'Espresso', description: 'Short' },
          { label: 'Latte', description: 'Milk' },
        ],
      },
    ],
  },
}
let askedInUI = false
let imageSeen = false
let stopTest = false
let uiEdit: 'start' | 'planned' | 'requested' | 'applied' = 'start'
const inspectedEdit = Promise.withResolvers<void>()
let language = ''
let progressRule = false
let mcpName: string | undefined
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    selectedEffort = req.headers.get('x-coffee-effort')
    const { model, tools, messages } = (await req.json()) as {
      model: string
      tools?: { function?: { name?: string } }[]
      messages?: unknown[]
    }
    if (req.headers.get('authorization') === 'Bearer fake-local-only') keyObserved = true
    if (
      JSON.stringify(messages ?? []).includes('seguimiento') &&
      JSON.stringify(messages ?? []).includes('Hola café')
    )
      priorContextSeen = true
    requests.push(model)
    if (model === 'limited')
      return Response.json(
        {
          error: {
            message: 'insufficient_quota',
            type: 'insufficient_quota',
            code: 'insufficient_quota',
          },
        },
        { status: 402 },
      )
    if (repeatedReads > 0) {
      repeatedReads--
      nextTool = { name: 'read', args: { path: target } }
    }
    const body = JSON.stringify(messages)
    progressRule = body.includes('Do not repeat or paraphrase a plan')
    if (body.includes('image_url') && body.includes('data:image/png;base64,')) imageSeen = true
    if (!stopTest && body.includes('Wait for cancellation')) {
      stopTest = true
      nextTool = questionTool
    }
    if (!askedInUI && body.includes('Pregunta de interfaz')) {
      askedInUI = true
      nextTool = questionTool
    }
    if (body.includes('Edición de interfaz')) {
      if (uiEdit === 'start') {
        uiEdit = 'planned'
        nextTool = {
          name: 'todowrite',
          args: {
            todos: [{ content: 'Actualizar el saludo', status: 'in_progress', priority: 'high' }],
          },
        }
      } else if (uiEdit === 'planned') {
        uiEdit = 'requested'
        edit = true
      } else if (uiEdit === 'requested') {
        uiEdit = 'applied'
        // Wait for the UI assertion instead of racing the final model response.
        await inspectedEdit.promise
      }
    }
    if (body.includes('espresso-ready-CostaRica')) brewResult = true
    if (body.includes('explanations in Spanish')) language = 'es'
    if (body.includes('explanations in English')) language = 'en'
    mcpName = tools?.find((tool) => tool.function?.name?.includes('brew_espresso'))?.function?.name
    const chunk = (delta: unknown, finish_reason: string | null = null) =>
      'data: ' +
      JSON.stringify({
        id: 'chatcmpl-example',
        created: 10000,
        model,
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta, finish_reason }],
      }) +
      '\n\n'
    let result =
      chunk({ role: 'assistant', content: 'Hola ' }) + chunk({ content: 'café' }) + chunk({}, 'stop')
    if (body.includes('Espresso de prueba') && body.includes('espresso-ready-CostaRica'))
      result =
        chunk({
          role: 'assistant',
          content: 'El servidor de prueba confirmó el espresso de Costa Rica.',
        }) + chunk({}, 'stop')
    if (
      (nextTool ||
        edit ||
        (brew && mcpName && (body.includes('Brew a coffee') || body.includes('Espresso de prueba')))) &&
      tools?.length
    ) {
      const call =
        nextTool ??
        (brew
          ? { name: mcpName, args: {} }
          : { name: 'edit', args: { path: target, oldString: 'one', newString: 'two' } })
      nextTool = undefined
      edit = false
      brew = false
      result =
        chunk({
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'call_' + requests.length,
              type: 'function',
              function: {
                name: call.name,
                arguments: JSON.stringify(call.args),
              },
            },
          ],
        }) + chunk({}, 'tool_calls')
    }
    return new Response(result + 'data: [DONE]\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    })
  },
})
const configDir = join(dir, '.opencode')
await Bun.write(
  join(dir, '.bncf', 'mcp.json'),
  JSON.stringify({
    mcp: {
      cafe: {
        type: 'local',
        command: [
          process.execPath,
          '--no-env-file',
          join(import.meta.dir, 'fixtures', 'mcp-server.mjs'),
        ],
        environment: {
          COFFEE_ORIGIN: 'CostaRica',
          COFFEE_UI: process.argv.includes('--ui') ? '1' : '0',
        },
        enabled: true,
      },
    },
  }),
)
await Bun.write(
  join(configDir, 'agents', 'cortado.md'),
  '---\nmode: primary\ndescription: Review code\n---\nReview code.',
)
await Bun.write(
  join(configDir, 'skills', 'coffee-check', 'SKILL.md'),
  '---\nname: coffee-check\ndescription: Check the coffee\n---\nCheck.',
)
await Bun.write(
  join(dir, 'opencode.jsonc'),
  JSON.stringify({
    mcp: { servers: { grinder: { type: 'local', disabled: true, command: ['unused'] } } },
  }),
)
const engineOptions = {
  directory: dir,
  home: join(dir, '.bncf'),
  trustProject: true,
  isolated: {
    persistent: true,
    origin: server.url.origin,
    config: {
      providers: {
        localtest: {
          name: 'Local',
          env: ['BNCF_TEST_KEY'],
          package: '@opencode/ai/providers/openai-compatible',
          settings: { baseURL: server.url.href + 'v1' },
          models: {
            bean: { name: 'Bean', variants: [{ id: 'high', headers: { 'x-coffee-effort': 'high' } }] },
            coffee: { name: 'Coffee' },
            limited: { name: 'Limited' },
            'grok-test': { name: 'Grok' },
          },
        },
        rescue: {
          name: 'Rescue',
          env: ['BNCF_TEST_RESCUE_KEY'],
          package: '@opencode/ai/providers/openai-compatible',
          settings: { baseURL: server.url.href + 'v1' },
          models: { latte: { name: 'Latte' } },
        },
      },
    },
  },
}
const engine = new OpenCodeEngine(engineOptions)
const app = new Session(engine, { workspace: dir, branch: '' }, 'es', 'localtest/bean')
app.projectOptions = emptyOptions
async function exerciseAgentUI() {
  const root = projectRoot(dir)
  const workspace = new Workspace(
    engine.fork(),
    { workspace: basename(root), branch: '', path: dir },
    'es',
    'localtest/bean',
  )
  workspace.observeProject((update) => observeRepositories(root, dir, update))
  let ui: Awaited<ReturnType<typeof serve>> | undefined
  try {
    await workspace.start()
    ui = await serve(workspace, [], true)
    brew = true
    brewResult = false
    // Pass the ephemeral address through the test harness's private pipe.
    console.log(ui.url)
    for await (const _ of Bun.stdin.stream()) inspectedEdit.resolve()
    inspectedEdit.resolve()
    assert(brewResult)
    assert.equal(await Bun.file(target).text(), 'two\n')
    await Bun.write(target, 'one\n')
    console.log('OK · UI Chat to Agent · visible MCP call · approval · tool result')
  } finally {
    brew = false
    ui?.stop()
    await workspace.close()
  }
}
async function until(fn: () => boolean) {
  const deadline = Date.now() + 15000
  while (!fn()) {
    if (app.state.error) throw Error(app.state.error)
    if (Date.now() > deadline)
      throw Error('Timeout ' + JSON.stringify(app.state.models.map((m) => m.id)))
    await Bun.sleep(50)
  }
  assert.equal(app.state.error, undefined)
}
try {
  await app.start()
  await until(() => app.state.connections.some((c) => c.provider === 'localtest'))
  const entry = app.state.connections.find((c) => c.provider === 'localtest' && c.kind === 'key')!
  assert(entry)
  assert(app.state.connections.some((c) => c.provider === 'openai' && c.kind === 'oauth'))
  await app.dispatch({ type: 'auth', id: entry.id })
  assert.equal(app.state.auth?.kind, 'key')
  await app.dispatch({ type: 'auth', id: entry.id, secret: 'fake-local-only' })
  assert.equal(app.state.connected, 'Local')
  await until(() => app.state.connections.some((c) => c.id === entry.id && c.active))
  assert(!JSON.stringify(app.state).includes('fake-local-only'))
  await until(() => !!app.state.model)
  assert(app.state.models.some((m) => m.id === 'grok-test' && m.icon === 'grok'))
  await until(() => app.state.services.some((s) => s.name === 'cafe' && s.status === 'connected'))
  assert(!JSON.stringify(app.state.services).includes('CostaRica'))
  for (const name of ['bean', 'coffee']) {
    await app.dispatch({ type: 'model', value: 'localtest/' + name })
    if (name === 'bean') {
      assert.ok(app.state.model?.efforts?.includes('high'))
      await app.dispatch({ type: 'effort', value: 'high' })
    }
    await app.dispatch({ type: 'send', text: 'Hola' })
    await until(() => !app.state.busy)
    assert.equal(selectedEffort, name === 'bean' ? 'high' : null)
    assert.equal(app.state.history.at(-1)?.text, 'Hola café')
    assert(requests.includes(name))
  }
  assert.deepEqual(
    app.state.history.map((t) => t.model.id),
    ['bean', 'coffee'],
  )
  const other = new Session(engine.fork(), { workspace: dir, branch: '' }, 'es', 'localtest/bean')
  try {
    await other.start()
    assert.equal(other.state.model?.id, 'bean')
    await Promise.all([
      app.dispatch({ type: 'send', text: 'primera' }),
      other.dispatch({ type: 'send', text: 'segunda' }),
    ])
    await until(() => !app.state.busy && !other.state.busy)
    assert.equal(other.state.history.length, 1)
    assert.equal(other.state.history[0]?.text, 'Hola café')
    const bytes = await Bun.file(join(import.meta.dir, '../assets/binarycoffee.png')).bytes()
    await other.dispatch({
      type: 'attach',
      uri: 'data:image/png;base64,' + Buffer.from(bytes).toString('base64'),
    })
    assert.equal(other.state.images.length, 1)
    await other.dispatch({
      type: 'send',
      text: 'Look at the attached cup',
      imageIDs: other.state.images.map((i) => i.id),
    })
    await until(() => !other.state.busy)
    assert.equal(other.state.history.at(-1)?.prompt, '[Image 1] Look at the attached cup')
    assert.equal(other.state.history.at(-1)?.text, 'Hola café')
    assert(imageSeen, 'The local provider must receive image pixels in a multimodal content part')
    assert.equal(app.state.history.length, 3)
    assert.equal(app.state.history[2]?.text, 'Hola café')
  } finally {
    await other.close()
  }
  assert.equal(language, 'es')
  await app.dispatch({ type: 'lang', value: 'en' })
  brew = true
  await app.dispatch({ type: 'send', text: 'Brew a coffee' })
  await until(() => !!app.state.permissions.length || !app.state.busy)
  assert(mcpName, 'MCP tool not offered to model')
  assert.equal(language, 'en')
  assert(progressRule, 'Agent instructions must limit repeated progress announcements')
  assert(!brewResult)
  const mcpRequest = app.state.permissions[0]
  const tool = app.state.history.at(-1)?.tasks.at(-1)
  assert.equal(tool?.server, 'cafe')
  assert.equal(tool?.name, 'cafe_brew_espresso')
  assert.equal(tool?.status, 'running')
  assert(mcpRequest, 'MCP permission required before execution')
  assert.equal(mcpRequest.rule?.kind, 'tool', mcpRequest.action)
  await app.dispatch({ type: 'send', text: 'Summarize the result' })
  assert.equal(app.state.queued.length, 1)
  assert.equal(app.state.history.at(-1)?.prompt, 'Brew a coffee')
  await app.dispatch({ type: 'reply', id: mcpRequest.id, allow: true })
  await until(() => !app.state.busy)
  assert.equal(app.state.history.at(-1)?.prompt, 'Summarize the result')
  assert.equal(app.state.history.at(-1)?.text, 'Hola café')
  assert.equal(app.state.queued.length, 0)
  assert(brewResult, 'MCP result must reach the next model request')
  if (process.argv.includes('--ui')) await exerciseAgentUI()
  assert.equal(tool?.status, 'done')
  assert.ok((tool?.elapsedMs ?? -1) >= 0)
  assert.deepEqual(app.state.todos, [])
  const todo = { content: 'Check coffee', status: 'in_progress', priority: 'high' }
  for (const allow of [false, true]) {
    nextTool = { name: 'todowrite', args: { todos: [todo] } }
    await app.dispatch({ type: 'send', text: 'Plan coffee' })
    await until(() => !!app.state.permissions.length || !app.state.busy)
    const request = app.state.permissions[0]
    assert.equal(request?.action, 'todowrite')
    assert.deepEqual(app.state.todos, [])
    await app.dispatch({ type: 'reply', id: request!.id, allow })
    await until(() => !app.state.busy)
    assert.deepEqual(app.state.todos, allow ? [{ content: todo.content, status: todo.status }] : [])
    assert.equal(app.state.history.at(-1)?.tasks[0]?.todoTitle, allow ? todo.content : undefined)
  }
  for (const cancel of [false, true]) {
    nextTool = questionTool
    await app.dispatch({ type: 'send', text: 'Ask about coffee' })
    await until(() => !!app.state.questions.length || !!app.state.permissions.length || !app.state.busy)
    const request = app.state.permissions[0]
    if (request) {
      assert.equal(request.action, 'question')
      await app.dispatch({ type: 'reply', id: request.id, allow: true })
      await until(() => !!app.state.questions.length || !app.state.busy)
    }
    const question = app.state.questions[0]
    assert(question, 'expected a question')
    assert.equal(app.state.history.at(-1)?.tasks[0]?.todoTitle, undefined)
    assert.equal(question.fields[0]?.options[1]?.label, 'Latte')
    assert(!('questions' in app.snapshot('1', false)))
    await app.dispatch({ type: 'answer', id: 'stale', answers: [{ choices: [0] }] })
    assert(app.state.busy)
    await app.dispatch({
      type: 'answer',
      id: question.id,
      answers: cancel ? undefined : [{ choices: [1] }],
    })
    await until(() => !app.state.busy)
    assert.equal(app.state.questions.length, 0)
    assert.equal(!!app.state.history.at(-1)?.interrupted, cancel)
    if (!cancel) assert.equal(app.state.history.at(-1)?.tasks[0]?.status, 'done')
  }
  console.log('OK · todowrite approval, question reply and explicit turn cancellation')
  console.log(
    'OK · local stdio MCP call and result · permission · Spanish and English session instructions',
  )
  await app.dispatch({ type: 'mcp', server: 'cafe', connect: false })
  await until(() => app.state.services.some((s) => s.name === 'cafe' && s.status === 'disabled'))
  await app.dispatch({ type: 'mcp', server: 'cafe', connect: true })
  await until(() => app.state.services.some((s) => s.name === 'cafe' && s.status === 'connected'))
  for (const allow of [false, true]) {
    edit = true
    let visibleDuringTurn = false
    const off = app.subscribe(() => {
      if (app.state.busy && app.state.history.at(-1)?.changes?.some((f) => f.file.endsWith('hello.txt')))
        visibleDuringTurn = true
    })
    await app.dispatch({ type: 'send', text: 'Change one to two' })
    await until(() => !!app.state.permissions.length || !app.state.busy)
    assert.equal(await Bun.file(target).text(), 'one\n')
    const permission = app.state.permissions[0]!
    assert.equal(permission?.action, 'edit')
    assert.equal(permission.rule?.kind, 'edit')
    assert.equal(app.state.history.at(-1)?.tasks.at(-1)?.detail, target)
    assert.match(permission.files?.[0]?.patch ?? '', /-one\n\+two/)
    assert.equal(visibleDuringTurn, false)
    await app.dispatch({ type: 'reply', id: permission.id, allow })
    await until(() => !app.state.busy)
    off()
    assert.equal(visibleDuringTurn, allow)
    assert.equal((await Bun.file(target).text()).trim(), allow ? 'two' : 'one')
    if (allow) assert.match(app.state.changes[0]?.patch ?? '', /-one\n\+two/)
    assert.equal(app.state.history.at(-1)?.changes?.length ?? 0, allow ? 1 : 0)
  }
  const editTurn = app.state.history.at(-1)!
  await app.dispatch({ type: 'send', text: 'Explain the change without editing' })
  await until(() => !app.state.busy)
  assert.equal(app.state.history.at(-1)?.changes?.length ?? 0, 0)
  assert.equal(app.state.changes[0], editTurn.changes?.[0])
  assert.match(editTurn.changes?.[0]?.patch ?? '', /-one\n\+two/)
  console.log('OK · edit stays on its originating turn after a follow-up')
  const point = editTurn.checkpoints?.[0]
  assert(point)
  await app.dispatch({ type: 'inspectEdit', id: point.id })
  assert.equal(app.state.review?.count, 2)
  await app.dispatch({ type: 'toggleLine', id: point.id, line: 0, group: 'block' })
  await app.dispatch({
    type: 'decideEdit',
    id: point.id,
    confirmed: true,
    rejected: app.state.review!.rejected,
  })
  assert.equal(await Bun.file(target).text(), 'one\n')
  assert.equal(app.state.changes.length, 0)
  for (const n of [1, 2]) {
    nextTool = { name: 'read', args: { path: target } }
    await app.dispatch({ type: 'send', text: 'Read hello.txt' })
    await until(() => !app.state.busy || !!app.state.permissions.length)
    if (n === 1) {
      const permission = app.state.permissions[0]!
      assert.equal(permission?.rule?.kind, 'read')
      await app.dispatch({ type: 'reply', id: permission.id, allow: true, remember: 'session' })
      await until(() => !app.state.busy)
    }
    assert.equal(app.state.permissions.length, 0)
    assert.equal(app.state.history.at(-1)?.tasks.at(-1)?.status, 'done')
  }
  repeatedReads = 3
  await app.dispatch({ type: 'send', text: 'Read the same file repeatedly' })
  await until(() => !app.state.busy)
  assert.match(app.state.history.at(-1)?.notice ?? '', /Repeated results/)
  nextTool = { name: 'shell', args: { command: 'node --version' } }
  await app.dispatch({ type: 'send', text: 'Command rule' })
  await until(() => !app.state.busy || !!app.state.permissions.length)
  const request = app.state.permissions[0]!
  assert.equal(
    request?.rule?.kind,
    'command',
    JSON.stringify({ request, tasks: app.state.history.at(-1)?.tasks }),
  )
  await app.dispatch({ type: 'reply', id: request.id, allow: false })
  await until(() => !app.state.busy)
  console.log('OK · SDK loop guard, edit review, directory permission reuse and command rule')
  const rescue = app.state.connections.find((c) => c.provider === 'rescue' && c.kind === 'key')!
  await app.dispatch({ type: 'auth', id: rescue.id })
  await app.dispatch({ type: 'auth', id: rescue.id, secret: 'fake-local-only' })
  await until(() => app.state.models.some((m) => m.provider === 'rescue'))
  await app.dispatch({ type: 'model', value: 'localtest/limited' })
  await app.dispatch({ type: 'fallback', value: 'rescue/latte', confirmed: true })
  await app.dispatch({ type: 'send', text: 'Fallback check' })
  await until(() => !app.state.busy)
  assert.equal(app.state.history.at(-1)?.model.provider, 'rescue')
  assert.equal(app.state.history.at(-1)?.text, 'Hola café')
  assert.deepEqual(requests.slice(-2), ['limited', 'latte'])
  await app.dispatch({ type: 'fallback', value: '', confirmed: true })
  await app.dispatch({ type: 'model', value: 'localtest/coffee' })
  console.log('OK · authorized fallback after provider quota error')
  await app.dispatch({ type: 'mode', value: 'auto' })
  nextTool = { name: 'todowrite', args: { todos: [todo] } }
  await app.dispatch({ type: 'send', text: 'Update the task' })
  await until(() => !app.state.busy || !!app.state.permissions.length)
  assert.equal(app.state.permissions.length, 0, 'Auto task update')
  assert.equal(app.state.history.at(-1)?.tasks[0]?.status, 'done')
  nextTool = { name: 'read', args: { path: target } }
  await app.dispatch({ type: 'send', text: 'Read the file' })
  await until(() => !app.state.busy || !!app.state.permissions.length)
  assert.equal(app.state.permissions.length, 0, 'Auto read')
  assert.equal(app.state.history.at(-1)?.tasks[0]?.status, 'done')
  edit = true
  let liveEdit = false
  const offEdit = app.subscribe(() => {
    if (app.state.busy && /-one\n\+two/.test(app.state.history.at(-1)?.changes?.[0]?.patch ?? ''))
      liveEdit = true
  })
  await app.dispatch({ type: 'send', text: 'Auto local edit' })
  await until(() => !app.state.busy || !!app.state.permissions.length)
  offEdit()
  assert(liveEdit)
  assert.equal(app.state.permissions.length, 0, 'Auto local edit')
  assert.equal(await Bun.file(target).text(), 'two\n')
  assert.match(app.state.history.at(-1)?.changes?.[0]?.patch ?? '', /-one\n\+two/)
  brew = true
  await app.dispatch({ type: 'send', text: 'Brew a coffee' })
  await until(() => !app.state.busy || !!app.state.permissions.length)
  assert.ok(app.state.permissions[0], 'Auto asks for MCP')
  await app.dispatch({ type: 'reply', id: app.state.permissions[0]!.id, allow: false })
  await until(() => !app.state.busy)
  await Bun.write(target, 'one\n')
  const bypass = new Session(
    engine.fork(),
    { workspace: dir, branch: '' },
    'en',
    'localtest/bean',
    undefined,
    'bypass',
  )
  let removedReference: string
  try {
    await bypass.start()
    brewResult = false
    brew = true
    await bypass.dispatch({ type: 'send', text: 'Brew a coffee' })
    await until(() => !bypass.state.busy || !!bypass.state.permissions.length)
    assert.equal(bypass.state.permissions.length, 0)
    assert.ok(brewResult)
    const cup = join(dir, 'cup.txt')
    nextTool = { name: 'write', args: { path: cup, content: 'coffee\n' } }
    await bypass.dispatch({ type: 'send', text: 'Write coffee' })
    await until(() => !bypass.state.busy || !!bypass.state.permissions.length)
    assert.equal(bypass.state.permissions.length, 0)
    assert.equal(await Bun.file(cup).text(), 'coffee\n')
    assert(bypass.state.changes.some((f) => f.file.endsWith('cup.txt') && f.patch.includes('+coffee')))
    nextTool = { name: 'shell', args: { command: 'exit 7' } }
    await bypass.dispatch({ type: 'send', text: 'Check process exit status' })
    await until(() => !bypass.state.busy || !!bypass.state.permissions.length)
    assert.equal(bypass.state.permissions.length, 0)
    const processTask = bypass.state.history.at(-1)?.tasks.find((t) => t.name === 'shell')
    assert.equal(processTask?.status, 'failed')
    assert.equal(processTask?.exitCode, 7)
    nextTool = questionTool
    await bypass.dispatch({ type: 'send', text: 'Choose a coffee' })
    await until(() => !!bypass.state.questions.length || !bypass.state.busy)
    assert.ok(bypass.state.questions[0], 'A question still needs a human answer')
    await bypass.dispatch({
      type: 'answer',
      id: bypass.state.questions[0].id,
      answers: [{ choices: [1] }],
    })
    await until(() => !bypass.state.busy)
    removedReference = bypass.snapshot('2', false).reference!
    await bypass.remove()
  } finally {
    await bypass.close()
  }
  const deleted = engine.fork()
  try {
    await assert.rejects(deleted.open(() => {}, removedReference))
  } finally {
    await deleted.close()
  }
  const interrupted = new Session(engine.fork(), { workspace: dir, branch: '' }, 'en', undefined, {
    ...app.snapshot('2', false),
    reference: removedReference,
    interrupted: true,
  })
  try {
    await interrupted.start()
    assert.equal(interrupted.state.error, undefined)
    assert.equal(interrupted.state.busy, false)
    assert.ok(interrupted.state.summary)
    assert.equal(interrupted.snapshot('2', false).reference, undefined)
    await interrupted.dispatch({ type: 'resume', confirmed: true })
    await until(() => !interrupted.state.busy)
    assert.equal(interrupted.state.history.at(-1)?.text, 'Hola café')
    assert.ok(interrupted.snapshot('2', false).reference)
    await interrupted.remove()
  } finally {
    await interrupted.close()
  }
  console.log('OK · interrupted session recovers after SDK history loss only on confirmation')
  console.log(
    'OK · variant reaches provider · Auto reads/edits/todos · MCP asks · bypass leaves questions · SDK deletion',
  )
  await app.dispatch({ type: 'mode', value: 'ask' })
  edit = true
  await app.dispatch({ type: 'send', text: 'Change one to two' })
  await until(() => !!app.state.permissions.length || !app.state.busy)
  assert.equal(app.state.permissions.length, 0)
  assert.equal(await Bun.file(target).text(), 'one\n')
  assert.equal(edit, true, 'Chat must not offer the edit tool')
  edit = false
  assert(keyObserved)
  const saved = app.snapshot('1', false)
  assert(saved.reference)
  await app.close()
  const resumed = new Session(
    new OpenCodeEngine(engineOptions),
    { workspace: dir, branch: '' },
    'es',
    undefined,
    saved,
  )
  try {
    await resumed.start()
    for (let i = 0; i < 80 && !resumed.state.models.some((m) => m.provider === 'localtest'); i++)
      await Bun.sleep(100)
    assert.equal(resumed.state.error, undefined)
    assert(resumed.state.connections.some((c) => c.provider === 'localtest' && c.active))
    assert(resumed.state.model)
    await resumed.dispatch({ type: 'mode', value: 'agent' })
    await resumed.dispatch({ type: 'send', text: 'seguimiento' })
    for (let i = 0; i < 100 && resumed.state.busy; i++) await Bun.sleep(100)
    assert.equal(resumed.state.error, undefined)
    assert.equal(resumed.state.history.at(-1)?.text, 'Hola café')
    assert.equal(resumed.snapshot('1', false).reference, saved.reference)
    assert(priorContextSeen)
    console.log('OK · API key · re-opened persistent SDK session · previous context preserved')
    await resumed.dispatch({ type: 'reset' })
    assert.equal(resumed.state.history.length, 0)
  } finally {
    await resumed.close()
  }
  assert(app.state.agents.some((a) => a.id === 'cortado'))
  assert(app.state.skills.some((sk) => sk.id === 'coffee-check'))
  assert(app.state.services.some((m) => m.name === 'grinder' && m.status === 'disabled'))
  assert.deepEqual(
    requests.filter((id) => !['bean', 'coffee'].includes(id)),
    ['limited', 'latte'],
  )
  console.log(
    'OK · OpenCode SDK · loopback SSE · model switch · permissions · chat · agents · skills · MCP · reset',
  )
} finally {
  server.stop(true)
  await app.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 2 }).catch(() => {})
}
