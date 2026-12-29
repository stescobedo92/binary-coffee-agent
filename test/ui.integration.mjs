// Exercise the actual server and browser client across process restarts, using
// a disposable profile and no provider secrets or model requests.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { bindAuth, restrict } from '../bin/browser.mjs'

const tmp = resolve('node_modules', '.temp')
mkdirSync(tmp, { recursive: true })
const home = mkdtempSync(join(tmp, 'bncf-ui-'))
const traces = process.env.BNCF_SHOTS
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) =>
    /^(?:SystemRoot|SystemDrive|os|windir|path|pathext|comspec|home|username|userprofile|appdata|localappdata|programfiles(?:\(x86\))?|temp|tmp|lang)$/i.test(
      k,
    ),
  ),
)
for (const key of [
  'HOME',
  'USERPROFILE',
  'XDG_DATA_HOME',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
  'BNCF_HOME',
])
  env[key] = home
const exe = resolve('node_modules', 'bun', 'bin', process.platform === 'win32' ? 'bun.exe' : 'bun')
const browser = await chromium.launch({
  channel: process.platform === 'win32' ? 'msedge' : 'chrome',
  headless: true,
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--hide-scrollbars'],
})
const errors = []
async function run(dir, action, demo = true, trust = false, args = []) {
  const cwd = join(home, dir, 'app')
  mkdirSync(cwd, { recursive: true })
  if (!existsSync(join(cwd, '.git')))
    execFileSync('git', ['init', '-q', '-b', 'main', cwd], { env, windowsHide: true, stdio: 'ignore' })
  if (dir === 'b')
    execFileSync('git', ['init', '-q', '-b', 'staging', join(cwd, 'api')], { env, windowsHide: true })
  if (dir === 'b')
    execFileSync('git', ['-C', cwd, 'remote', 'add', 'origin', 'git@github.com:example/app.git'], {
      env,
      windowsHide: true,
    })
  if (dir === 'project-mcp') {
    const server = {
      command: [exe, '--no-env-file', resolve('test/fixtures/mcp-server.mjs')],
      environment: { COFFEE_ORIGIN: 'CostaRica' },
    }
    writeFileSync(join(cwd, '.mcp.json'), JSON.stringify({ mcpServers: { project_cafe: server } }))
  }
  const proc = spawn(
    exe,
    [
      '--no-env-file',
      'src/main.ts',
      '--web',
      '--cwd',
      cwd,
      ...(dir === 'a' ? ['--lang', 'es', '--no-motion'] : []),
      ...(demo ? ['--demo'] : []),
      ...(trust ? ['--trust-project'] : []),
      ...args,
    ],
    { env, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  const done = once(proc, 'exit')
  const page = await browser.newPage({ viewport: { width: 1535, height: 912 } })
  page.setDefaultTimeout(12000)
  page.on('pageerror', (error) => errors.push(error.message))
  try {
    const address = await Promise.race([
      once(proc.stdout, 'data'),
      done.then(() => {
        throw Error('Startup failed')
      }),
    ])
    const url = address[0].toString().match(/http:\/\/127\.0\.0\.1:\d+\/#\S+/)?.[0]
    assert.ok(url)
    await page.goto(url)
    await page.waitForSelector('#startup:not([hidden])')
    assert.equal(await page.locator('#trustPath').innerText(), cwd)
    assert.equal(await page.locator('#tabs [role=tab]').count(), 0)
    if (args.includes('--dangerously-skip-permissions'))
      assert.match(await page.locator('#trustScope').innerText(), /without confirmation/)
    assert.equal(
      await page.locator('#trustTitle').textContent(),
      dir === 'a' ? '¿Confías en esta carpeta?' : 'Do you trust this folder?',
    )
    const animating = await page
      .locator('.start-logo')
      .evaluate((el) => el.getAnimations({ subtree: true }).length > 0)
    assert.equal(animating, dir !== 'a')
    if (trust) {
      assert.equal(await page.locator('#startChoices button:focus').getAttribute('data-choice'), 'trust')
      await page.keyboard.press('y')
    } else if (dir === 'b') {
      await page.keyboard.press('ArrowUp')
      assert.equal(await page.locator('#startChoices button:focus').getAttribute('data-choice'), 'trust')
      await page.keyboard.press('Enter')
    } else {
      await page.locator('[data-choice=restricted]').click()
    }
    await page.waitForSelector('#tabs [aria-selected=true]')
    assert.equal(await page.locator('#startup').isVisible(), false)
    const active = async (id) => page.waitForSelector('#tab-' + id + '[aria-selected=true]')
    const snap = async (name) => {
      if (traces) await page.screenshot({ path: join(traces, name + '.png') })
    }
    await action(page, active, snap, cwd)
  } finally {
    await page.close()
    proc.kill()
    await done
  }
}
async function testAgent() {
  const agent = spawn(exe, ['--no-env-file', 'test/opencode.integration.ts', '--ui'], {
    env,
    stdio: ['pipe', 'pipe', 'inherit'],
    windowsHide: true,
    timeout: 60000,
  })
  const done = once(agent, 'exit')
  const page = await browser.newPage()
  try {
    const address = await Promise.race([
      once(agent.stdout, 'data'),
      done.then(() => {
        throw Error('Agent test stopped before UI was ready')
      }),
    ])
    const url = address[0].toString().trim()
    assert.equal(new URL(url).hostname, '127.0.0.1')
    agent.stdout.resume()
    await page.setViewportSize({ width: 1480, height: 860 })
    page.setDefaultTimeout(12000)
    const opened = []
    await restrict(page.context(), url)
    await bindAuth(
      page,
      url,
      () => {},
      (href) => {
        opened.push(href)
        return true
      },
    )
    await page.goto(url)
    await page.locator('[data-mode=ask]').click()
    await page.waitForSelector('[data-mode=ask][aria-pressed=true]')
    await page
      .locator('#prompt')
      .fill(
        'Hola [the guide](https://example.org/guide) and http://example.org/next. [unsafe](javascript:alert(1))',
      )
    await page.keyboard.press('Enter')
    await page.locator('.answer', { hasText: 'Hola café' }).waitFor()
    const links = page.locator('#log .prompt a')
    assert.equal(await links.count(), 2)
    assert.equal(await links.first().getAttribute('rel'), 'noopener noreferrer')
    await links.first().evaluate((a) => a.click())
    assert.deepEqual(opened, [])
    await links.first().click()
    await links.last().click({ modifiers: ['Control'] })
    assert.deepEqual(opened, ['https://example.org/guide', 'http://example.org/next'])
    assert.equal(page.context().pages().length, 1)
    console.log('PASS web links and Ctrl+click through the terminal browser bridge')
    await page.locator('[data-mode=agent]').click()
    await page.waitForSelector('[data-mode=agent][aria-pressed=true]')
    await page
      .locator('#prompt')
      .fill('Espresso de prueba. Usa la herramienta del servidor cafe y confirma el origen.')
    await page.keyboard.press('Enter')
    await page.locator('[data-action=allow]').waitFor()
    const approval = page.locator('#log [data-action=allow]')
    assert.equal(await approval.evaluate((b) => b === document.activeElement), true)
    assert.equal(await approval.evaluate((b) => getComputedStyle(b).backgroundColor), 'rgb(1, 205, 106)')

    assert.match(await page.locator('.step-name').innerText(), /MCP · cafe \/ brew_espresso/)
    assert.match(await page.locator('.event summary').innerText(), /Actividad · 1.*bean/s)
    await page.locator('.event summary .indicator.review').waitFor()
    assert.equal(await page.locator('.response').last().locator('.dot').count(), 0)
    assert.equal(await page.locator('#panel-tasks .task').count(), 0)
    assert.equal(await page.locator('.response .turn-heading .identity').count(), 2)
    assert.match(await page.locator('.service.waiting').innerText(), /cafe/)
    assert.equal(await page.locator('.service.in-use').count(), 0)
    assert.match(await page.locator('#phase').innerText(), /Esperando permiso/)
    const editor = page.locator('#prompt')
    const submit = page.locator('#sendButton')
    const first = await page.locator('.response').first().elementHandle()
    assert.equal(await editor.isEnabled(), true)
    assert.equal(await submit.getAttribute('data-action'), 'stop')
    await page.keyboard.type('Revisa los pasos')
    assert.equal(await editor.inputValue(), 'Revisa los pasos')
    await page.locator('#sendButton[data-action=submit]').click()
    await page.locator('#queue .queued').waitFor()
    assert.match(await page.locator('#queue').innerText(), /Se enviará al terminar el turno/)
    assert.equal(await submit.getAttribute('data-action'), 'stop')
    await editor.fill('Borrador en curso')
    await page.locator('#queue .remove').click()
    await page.locator('#queue').waitFor({ state: 'hidden' })
    assert.equal(await editor.inputValue(), 'Borrador en curso')
    assert.equal(await page.locator('.event[open]').count(), 1)
    const moreSkills = await page.locator('#panel-skills > button').first().count()
    if (moreSkills) {
      const more = await page.locator('#panel-skills > button').boundingBox()
      const sessions = await page.locator('.sessions').boundingBox()
      assert.ok(more.y + more.height <= sessions.y, 'Skills link must stay above sessions')
    }
    if (process.env.BNCF_SHOTS)
      await page.screenshot({ path: join(process.env.BNCF_SHOTS, 'McpApproval.png') })
    await page.locator('[data-action=allow]').click()
    await page.locator('.service.in-use').waitFor()
    assert.match(await page.locator('#phase').innerText(), /Ejecutando/)
    if (process.env.BNCF_SHOTS)
      await page.screenshot({ path: join(process.env.BNCF_SHOTS, 'McpRunning.png') })
    await page.locator('.answer', { hasText: 'Costa Rica' }).waitFor()

    await page.waitForSelector('.step.done', { state: 'attached' })
    assert.equal(await page.locator('.event[open]').count(), 0)
    assert.equal(await first.evaluate((el) => el.isConnected), true)
    assert.equal(await editor.inputValue(), 'Borrador en curso')
    console.log(
      'PASS editable prompt and stop/send during MCP approval, automatic folding, previous reply retained',
    )
    assert.equal(await page.locator('.service.in-use').count(), 0)
    if (process.env.BNCF_SHOTS)
      await page.screenshot({ path: join(process.env.BNCF_SHOTS, 'McpResult.png') })
    await page.locator('#prompt').fill('Pregunta de interfaz')
    await page.keyboard.press('Enter')
    await page.waitForSelector('#questions:not([hidden]),[data-action=allow]')
    if (await page.locator('[data-action=allow]').count())
      await page.locator('[data-action=allow]').click()
    const form = page.locator('#questions')
    await form.getByText('Latte', { exact: true }).click()
    assert.equal(await form.locator('input:checked').count(), 1)
    await page.keyboard.press('Control+Enter')
    await page.waitForSelector('#questions[hidden]', { state: 'attached' })
    await page.waitForSelector('#activity[hidden]', { state: 'attached' })
    assert.equal(await page.locator('#log .error').count(), 0)
    assert.equal(await page.locator('.response').last().locator('.step.done').count(), 1)
    await page.locator('#prompt').fill('Edición de interfaz')
    await page.keyboard.press('Enter')
    await page.waitForSelector('[data-action=allow]:focus')
    await page.keyboard.press('Enter')
    await page.locator('.response').last().locator('.patch[data-file]').waitFor()
    const headline = page.locator('.response').nth(3).locator('.event summary')
    assert.match(await headline.innerText(), /Actualizar el saludo · 2 acciones.*bean/s)
    assert.equal(await page.locator('[data-action=showDiff]').count(), 0)
    await page.waitForSelector('[data-action=allow]:focus')
    assert.equal(await approval.evaluate((b) => getComputedStyle(b).backgroundColor), 'rgb(1, 205, 106)')
    await page.keyboard.press('Enter')
    await page.locator('[data-action=showDiff][data-file$="hello.txt"]').waitFor()
    assert(await page.locator('#activity').isVisible())
    await page.locator('.response').nth(3).locator('.event:not([open]) summary').click()
    const editStep = page.locator('.response').nth(3).locator('.step-name[aria-label^="edit"]')
    await editStep.locator('use[href="#edit-pen"]').waitFor()
    assert.equal(await editStep.innerText(), '')
    assert.equal(
      await page.locator('.response').nth(3).locator('.step-details').last().innerText(),
      'hello.txt',
    )
    const livePatch = await page.locator('.response').nth(3).locator('.patch[data-file]').elementHandle()
    await page.locator('#log').evaluate((log) => {
      log.scrollTop = log.scrollHeight
    })
    if (process.env.BNCF_SHOTS)
      await page.screenshot({ path: join(process.env.BNCF_SHOTS, 'Changes-live.png') })
    await headline.click()
    agent.stdin.write('inspected\n')
    console.log('PASS confirmed edits visible in Changes during the turn, with accessible tool icons')
    await page.waitForSelector('#activity[hidden]', { state: 'attached' })
    assert(await livePatch.evaluate((patch) => patch.isConnected))
    const edited = page.locator('.response').nth(3)
    const file = edited.locator('.patch[data-file] .file')
    await file.click()
    await page.locator('#log').evaluate((log) => {
      log.scrollTop = 0
    })
    await page.locator('#prompt').fill('Solo explica el cambio')
    await page.keyboard.press('Enter')
    await page.locator('.response').nth(4).locator('.answer').waitFor()
    await page.waitForSelector('#activity[hidden]', { state: 'attached' })
    assert.equal(await page.locator('#log .patch[data-file]').count(), 1)
    assert.equal(await file.getAttribute('aria-expanded'), 'false')
    assert.equal(await page.locator('.response').last().locator('.patch').count(), 0)
    assert.match(await headline.innerText(), /Actualizar el saludo · 2 acciones.*bean/s)
    assert.ok(
      await page.locator('#log').evaluate((log) => {
        const patch = log.querySelector('.patch[data-file]')
        const prompt = log.querySelectorAll('.prompt')[4]
        return (
          patch.getBoundingClientRect().bottom < prompt.getBoundingClientRect().top &&
          log.scrollHeight - log.scrollTop - log.clientHeight < 4
        )
      }),
    )
    await page.locator('[data-action=showDiff]').click()
    assert.equal(await file.getAttribute('aria-expanded'), 'true')
    assert.equal(await edited.locator('.event[open]').count(), 0)
    await headline.click()
    await page.locator('[data-lang=en]').click()
    await page.waitForSelector('html[lang=en]')
    assert.match(await headline.innerText(), /Actualizar el saludo · 2 actions.*bean/s)
    assert.equal(await edited.locator('.event[open]').count(), 1)
    await editor.fill('Comprueba la cola')
    await editor.press('Enter')
    await page.locator('.response').nth(5).locator('.answer').waitFor()
    console.log('PASS task name, action count, model, folding and language changes')
    console.log('PASS follow-up below the previous diff, autoscroll and Changes link')
    await page.waitForSelector('#activity[hidden]', { state: 'attached' })
    await editor.fill('Wait for cancellation')
    await editor.press('Enter')
    await page.waitForSelector('#questions:not([hidden]),[data-action=allow]')
    await editor.fill('Process this next')
    await editor.press('Enter')
    await page.locator('#queue .auto-send').waitFor()
    if (process.env.BNCF_SHOTS)
      await page.screenshot({ path: join(process.env.BNCF_SHOTS, 'Queue.png') })
    await page.locator('#sendButton[data-action=stop]').click()
    await page.locator('#queue .resume').waitFor()
    await editor.fill('Keep my draft')
    await editor.press('Control+Enter')
    await page.locator('#queue').waitFor({ state: 'hidden' })
    await page.locator('#log .prompt', { hasText: 'Process this next' }).waitFor()
    await page.waitForSelector('#activity[hidden]', { state: 'attached' })
    assert.equal(await editor.inputValue(), 'Keep my draft')
    console.log('PASS stop button pauses follow-ups, Ctrl+Enter resumes without submitting the draft')
    const fileData = readFileSync('assets/binarycoffee.png').toString('base64')
    const paste = (count, drop = false) =>
      editor.evaluate(
        (input, { fileData, count, drop }) => {
          const transfer = new DataTransfer()
          for (let i = 0; i < count; i++)
            transfer.items.add(
              new File([Uint8Array.from(atob(fileData), (c) => c.charCodeAt(0))], 'shot-' + i + '.png', {
                type: 'image/png',
              }),
            )
          input.dispatchEvent(
            drop
              ? new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true })
              : new ClipboardEvent('paste', {
                  clipboardData: transfer,
                  bubbles: true,
                  cancelable: true,
                }),
          )
        },
        { fileData, count, drop },
      )
    await paste(2)
    const chips = page.locator('#attachments .image-chip')
    await chips.nth(1).waitFor()
    assert.match(await chips.nth(1).innerText(), /\[Image 2\]/)
    assert.equal(await editor.inputValue(), 'Keep my draft')
    await chips.nth(0).locator('.image-label').click()
    await page.waitForFunction(() => document.querySelector('#zoomImage').naturalWidth === 128)
    await page.keyboard.press('ArrowRight')
    assert.match(await page.locator('#imageTitle').innerText(), /\[Image 2\]/)
    await page.keyboard.press('Escape')
    await chips.nth(0).locator('.remove-image').click()
    await chips.nth(1).waitFor({ state: 'detached' })
    assert.match(await chips.first().innerText(), /\[Image 1\]/)
    await editor.fill('Compare the two images')
    await paste(1, true)
    await chips.nth(1).waitFor()
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('#attachments img')).every((img) => img.naturalWidth === 128),
    )
    if (process.env.BNCF_SHOTS)
      await page.screenshot({ path: join(process.env.BNCF_SHOTS, 'Images.png') })
    await editor.press('Enter')
    await page.locator('#log .prompt .image-label').nth(1).waitFor()
    await page.waitForSelector('#activity[hidden]', { state: 'attached' })
    assert.equal(await chips.count(), 0)
    await page.locator('#log .prompt .image-label').first().click()
    await page.waitForFunction(() => document.querySelector('#zoomImage').naturalWidth === 128)
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('#log .error').count(), 0)
    console.log('PASS multiple pasted images, drop, preview, renumber, send and reopen from transcript')
  } finally {
    agent.stdin.end()
    await page.close()
    await done
  }
  assert.equal(agent.exitCode, 0)
  console.log('PASS Chat to Agent via SDK, visible MCP call, approval and result')
}

try {
  await testAgent()
  await run('panels', async (p, active, snap) => {
    const info = p.locator('#info')
    const normal = await info.boundingBox()
    assert.equal(await p.locator('[data-expand=context]').count(), 0)
    for (const id of ['tasks', 'changes', 'mcp', 'skills', 'sessions']) {
      const toggle = p.locator(id === 'sessions' ? '#boardToggle' : '[data-expand=' + id + ']')
      await toggle.click()
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
      assert.ok((await info.boundingBox()).width > normal.width)
      assert.equal(await info.locator('section:visible').count(), 1)
      if (id === 'tasks') await snap('TareasAmpliadas')
      if (id === 'changes') await p.keyboard.press('Escape')
      else await toggle.click()
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
      assert.equal((await info.boundingBox()).width, normal.width)
    }
    assert.match(await p.locator('#effort').innerText(), /medium/)
    await p.locator('#prompt').focus()
    await p.keyboard.type('/effort')
    await p.keyboard.press('Enter')
    await p.locator('#pickerTitle', { hasText: 'Model effort' }).waitFor()
    assert.equal(await p.locator('.choice.active .model-id').innerText(), 'medium')
    await snap('Effort')
    await p.keyboard.press('Escape')
    await p.locator('#effort').click()
    await p.locator('.choice', { hasText: 'high' }).click()
    await p.locator('#effort', { hasText: 'high' }).waitFor()
    await p.locator('[data-mode=auto]').click()
    await p.waitForSelector('[data-mode=auto][aria-pressed=true]')
    await p.keyboard.press('Control+n')
    await active(2)
    await p.locator('#effort', { hasText: 'high' }).waitFor()
    const welcome = p.locator('#log .greeting .cup')
    await welcome.locator('.brand-mark').waitFor()
    assert.ok(
      await welcome.evaluate((node) =>
        node.getAnimations({ subtree: true }).some((a) => a.animationName === 'steam'),
      ),
    )
    await snap('NuevaSesion')
    await p.locator('#prompt').focus()
    await p.keyboard.type('/effort low')
    await p.keyboard.press('Enter')
    await p.locator('#effort', { hasText: 'low' }).waitFor()
    await p.locator('#prompt').fill('A draft to delete')
    await p.keyboard.press('Control+n')
    await active(3)
    const remove = (id) => p.locator('.delete-session[data-id="' + id + '"]')
    await remove(2).click()
    await p.waitForSelector('.confirm-delete')
    await p.keyboard.press('Enter')
    await p.waitForSelector('#picker', { state: 'hidden' })
    assert.equal(await p.locator('.session').count(), 3)
    await p.locator('#tab-2').click()
    await active(2)
    await p.keyboard.press('Control+w')
    await p.waitForSelector('#tab-2', { state: 'detached' })
    assert.equal(await p.locator('#sessionCount').innerText(), '2 open · 1 closed')
    assert.equal(await p.locator('.session[data-id="2"] .tab-closed').innerText(), 'Tab closed')
    await snap('Pestanas')
    await p.locator('.session[data-id="2"]').click()
    await active(2)
    assert.equal(await p.locator('#sessionCount').innerText(), '3 open')
    await p.locator('#tab-3').click()
    await active(3)
    await p.locator('.close[data-id="2"]').click()
    await p.locator('.confirm-delete').waitFor()
    await snap('EliminarSesion')
    await p.locator('.confirm-delete').click()
    await remove(2).waitFor({ state: 'detached' })
    await p.waitForSelector('#tab-2', { state: 'detached' })
    assert.equal(await p.locator('#sessionCount').innerText(), '2 open')
    await active(3)
    await remove(3).click()
    await p.keyboard.press('ArrowDown')
    await p.keyboard.press('Enter')
    await active(1)
    await p.waitForSelector('[data-mode=auto][aria-pressed=true]')
    await snap('ModoAuto')
    assert.match(await p.locator('#effort').innerText(), /high/)
    assert.equal(await p.locator('#log .turn-heading .tools').count(), 0)
    assert.equal(await p.locator('.patch .copy').count(), 1)
  })
  await run('panels', async (p, active) => {
    await active(1)
    assert.equal(await p.locator('.session').count(), 1)
    assert.match(await p.locator('#effort').innerText(), /high/)
    assert.equal(await p.locator('#perms').innerText(), 'Ask first')
    await p.locator('.close[data-id="1"]').click()
    await p.locator('.confirm-delete').click()
    await active(2)
    assert.equal(await p.locator('.response').count(), 0)
    assert.equal(await p.locator('.session').count(), 1)
    assert.equal(await p.locator('#prompt').inputValue(), '')
  })
  for (const args of [['--auto'], ['--mode', 'auto'], ['--dangerously-skip-permissions'], []]) {
    await run(
      'policy',
      async (p) => {
        const bypass = args.includes('--dangerously-skip-permissions')
        assert.equal(
          await p.locator('#perms').innerText(),
          bypass ? '⚠ Bypass permissions' : args.length ? 'Auto · project' : 'Ask first',
        )
        await p.locator('[data-action=permissions]').click()
        assert.equal(await p.locator('.choice', { hasText: 'Bypass' }).count(), bypass ? 1 : 0)
        await p.keyboard.press('Escape')
      },
      true,
      false,
      args,
    )
  }
  console.log('PASS panel expansion, deletion and restart, effort, CLI Auto and temporary bypass')
  for (const allow of [true, false]) {
    await run(
      'project-mcp',
      async (page, _active, snap) => {
        await page.waitForSelector('#prompt:enabled')
        const mcp = page.locator('#mcpList .service', { hasText: 'project_cafe' })
        if (allow) {
          await mcp.locator('.pos').waitFor()
          await page.locator('#prompt').fill('/mcp')
          await page.keyboard.press('Enter')
          await page.locator('#pickerTitle', { hasText: 'Model Context Protocol' }).waitFor()
          const server = page.getByRole('switch', { name: 'project_cafe', exact: true })
          await server.waitFor()
          assert.equal(await server.getAttribute('aria-checked'), 'true')
          await snap('McpSwitch')
          await server.locator('.server-switch').click()
          await page.waitForSelector('[role=switch][aria-checked=false]:enabled')
          assert.equal(await mcp.locator('.pos').count(), 0)
          await page.keyboard.press('Enter')
          await page.waitForSelector('[role=switch][aria-checked=true]:enabled')
          await mcp.locator('.pos').waitFor()
        } else assert.equal(await mcp.count(), 0)
      },
      false,
      allow,
    )
  }
  console.log('PASS every launch asks, project stdio MCP starts only on trust')
  await run('a', async (p, active, snap) => {
    await p.keyboard.press('Control+n')
    await active(2)
    assert.equal(
      await p
        .locator('#log .greeting .cup')
        .evaluate((node) => node.getAnimations({ subtree: true }).length),
      0,
    )
    await p.locator('[data-action=models]').last().click()
    await p.locator('.choice', { hasText: 'gpt-5.4' }).click()
    await p.waitForSelector('#modelName .openai')
    await p.locator('#prompt').fill('borrador guardado')
    await p.keyboard.press('Control+n')
    await active(3)
    await p.locator('[data-action=models]').last().click()
    await p.locator('.choice', { hasText: 'gemini-2.5-pro' }).click()
    await p.waitForSelector('#modelName .gemini')
    await p.locator('#tab-1').click()
    await active(1)
    await p.keyboard.press('Control+w')
    await p.waitForSelector('#tab-1', { state: 'detached' })
    for (const id of [1, 1, 2]) {
      await p.locator('.session[data-id="' + id + '"]').click()
      await active(id)
    }
    await snap('Pestanas')
  })
  await run('b', async (p, active, snap, cwd) => {
    await p.locator('#branchName', { hasText: 'main' }).waitFor()
    assert.equal(await p.locator('#repoCount').textContent(), '+1')
    assert.equal(await p.locator('#projectPath span').textContent(), cwd)
    assert.equal(await p.locator('#workspace').textContent(), 'app')
    await p.locator('#project').click()
    await p.locator('.choice', { hasText: 'main' }).waitFor()
    await p.locator('.choice', { hasText: 'api  ·  staging' }).waitFor()
    const tools = p.locator('.repo-tools').first()
    assert.equal(await tools.locator('a,button').count(), 6)
    assert.equal(await tools.locator('a').first().getAttribute('href'), 'https://github.com/example/app')
    assert.equal(
      await tools.locator('a').last().getAttribute('href'),
      'https://github.com/example/app/pulls',
    )
    assert.equal(await p.locator('.repo-tools').last().locator('button:disabled').count(), 5)
    await tools.locator('.git-push').click()
    await p.locator('#gitDialog[open]').waitFor()
    assert.match(await p.locator('#gitTarget').innerText(), /Live Git operation/)
    assert.match(await p.locator('#gitStatus').innerText(), /main → origin\/main/)
    assert.equal(await p.locator('#gitCancel').evaluate((b) => b === document.activeElement), true)
    await p.keyboard.press('Escape')
    await tools.locator('.branch').click()
    await p.locator('#gitStatus', { hasText: 'No other local branches' }).waitFor()
    await p.locator('#gitCancel').click()
    await snap('Repositories')
    await p.keyboard.press('Escape')
    execFileSync('git', ['-C', cwd, 'symbolic-ref', 'HEAD', 'refs/heads/feature/test-branch'], {
      env,
      windowsHide: true,
    })
    await p.locator('#branchName', { hasText: 'feature/test-branch' }).waitFor()
    await p.locator('[data-mode=ask]').click()
    await p.waitForSelector('[data-mode=ask][aria-pressed=true]')
    assert.equal(await p.locator('#perms').textContent(), 'Chat only')
    await p.locator('#prompt').fill('/agent')
    await p.keyboard.press('Enter')
    await p.waitForSelector('[data-mode=agent][aria-pressed=true]')
    assert.equal(await p.locator('[data-mode=plan]').count(), 0)
    console.log('PASS live Git branch, full path and Chat / Agent / Auto controls')
    assert.equal(await p.locator('[role=tab]').count(), 1)
    assert.equal(await p.locator('#prompt').inputValue(), '')
    assert.equal(await p.locator('html').getAttribute('lang'), 'en')
    assert.match(await p.locator('#log').innerText(), /The search sends/)
    assert.doesNotMatch(await p.locator('#log').innerText(), /Developer/)
    assert.equal(await p.locator('.response .dot').innerText(), '●')
    assert.equal(await p.locator('.response .turn-heading .identity').innerText(), 'claude-sonnet-5')
    assert.equal(await p.locator('.split .line.del').count(), 1)
    assert.equal(await p.locator('.split .line.add').count(), 3)
    assert.ok((await p.locator('.pair mark').count()) > 0)
    assert.match(await p.locator('.gap-row').innerText(), /11 unchanged lines/)
    await snap('Comparison')
    await p.locator('.event summary').click()
    await p.locator('.patch .file').click()
    assert.equal(await p.locator('.split').count(), 0)
    await p.locator('[data-action=showDiff][data-file="src/search.ts"]').click()
    await p.locator('.patch[data-file="src/search.ts"] .split').waitFor()
    await p.locator('[data-lang=es]').click()
    await p.waitForSelector('html[lang=es]')
    assert.equal(await p.locator('.event[open]').count(), 1)
    await p.locator('.event summary').click()
    assert.match(await p.locator('#log').innerText(), /El buscador envía/)
    assert.match(await p.locator('.session .summary').innerText(), /El buscador envía/)
    assert.match(await p.locator('#agent').innerText(), /Desarrollador/)
    await p.locator('[data-lang=en]').click()
    await p.waitForSelector('html[lang=en]')
    const progress = async (route) => {
      const response = await route.fetch()
      if (response.status() !== 200) return route.fulfill({ response })
      const snapshot = await response.json()
      snapshot.state.busy = true
      snapshot.state.startedAt = Date.now() - 5000
      snapshot.state.history[0].tasks[2].status = 'running'
      snapshot.state.history[0].outputTokens = 447
      await route.fulfill({ response, json: snapshot })
    }
    await p.route('**/state?*', progress)
    await p.reload()
    await p.waitForSelector('#activity:not([hidden])')
    assert.match(await p.locator('#phase').innerText(), /Running/)
    assert.match(await p.locator('#metrics').innerText(), /Test filters · 2\/3 · \d+s · ↓ 447 tokens/)
    assert.ok(await p.locator('#activity .brand-mark').evaluate((el) => el.getAnimations().length > 0))
    await snap('Active')
    await p.unrouteAll({ behavior: 'wait' })
    const overflow = async (route) => {
      const response = await route.fetch()
      if (response.status() !== 200) return route.fulfill({ response })
      const snapshot = await response.json()
      const s = snapshot.state
      const entries = Array.from({ length: 18 }, (_, i) => i + 1)
      s.history[0].tasks = entries.map((i) => ({
        id: String(i),
        status: 'done',
        name: 'Read file ' + i,
      }))
      s.todos = entries.map((i) => ({ content: 'Deliverable ' + i, status: 'pending' }))
      s.changes = entries.map((i) => ({ ...s.changes[0], file: 'src/search-' + i + '.ts' }))
      s.history[0].changes = s.changes
      s.skills = entries.map((i) => ({ id: String(i), name: 'review-' + i, description: 'Review' }))
      s.services = entries.map((i) => ({ name: 'db-' + i, status: 'connected' }))
      s.sessions = entries.map((i) => ({ ...s.sessions[0], id: String(i), title: 'Task ' + i }))
      s.busy = true
      s.thinking = true
      s.startedAt = Date.now() - 19000
      await route.fulfill({ response, json: snapshot })
    }
    await p.route('**/state?*', overflow)
    await p.reload()
    await p.locator('#phase', { hasText: 'Thinking' }).waitFor()
    assert.equal(await p.locator('.event[open]').count(), 0)
    await p.locator('.event summary').click()
    for (const id of ['tasksList', 'changesList', 'mcpList', 'skillsList', 'sessionList', 'log']) {
      assert.ok(
        await p.locator('#' + id).evaluate((list) => {
          const top = list.scrollTop
          list.scrollTop = top ? 0 : 40
          return (
            list.scrollHeight > list.clientHeight &&
            list.scrollTop !== top &&
            list.offsetWidth > list.clientWidth
          )
        }),
        id + ' must have a usable scrollbar',
      )
    }
    await p.unrouteAll({ behavior: 'wait' })
    console.log('PASS thinking phase and independent scrollbars for all panels')
    await p.addInitScript(() => {
      window.copyCoffee = async (text) => {
        window.copied = text
        return true
      }
    })
    await p.route('**/state?*', async (route) => {
      const response = await route.fetch()
      if (response.status() !== 200) return route.fulfill({ response })
      const snapshot = await response.json()
      snapshot.state.history = snapshot.state.history.slice(0, 1)
      snapshot.state.engine = 'OpenCode'
      snapshot.state.changes = []
      snapshot.state.history[0].changes = []
      snapshot.state.history[0].tasks = []
      snapshot.state.history[0].text = [
        '## Ejemplo',
        'Soy **GPT-6.3 Astra**, suma `5` y *2.5*.',
        '',
        '- uno',
        '- dos',
        '',
        '| Prueba | Valor |',
        '|---|---|',
        '| café | 5 |',
        '',
        '```python',
        'a = 2',
        'print("<img>", a)',
        '```',
        ...(p.viewportSize().width < 600 ? ['~~~text', 'a'.repeat(320), '~~~'] : []),
        '```diff',
        '--- a/src/search.ts',
        '+++ b/src/search.ts',
        '@@ -12 +12 @@',
        '-old',
        '+new',
        '```',
      ].join('\n')
      await route.fulfill({ response, json: snapshot })
    })
    await p.reload()
    const python = p.locator('.snippet').first()
    await python.waitFor()
    assert.match(await python.locator('.file').innerText(), /Python/)
    assert.equal(await python.locator('.line.add').count(), 0)
    assert.equal(await python.locator('.line').count(), 2)
    assert.equal(await p.locator('.reply strong').first().innerText(), 'GPT-6.3 Astra')
    assert.equal(await p.locator('.reply .inline-code').first().innerText(), '5')
    assert.equal(await p.locator('.reply h3').innerText(), 'Ejemplo')
    assert.equal(await p.locator('.reply li').count(), 2)
    assert.equal(await p.locator('.reply td').first().innerText(), 'café')
    assert.equal(await python.locator('code img').count(), 0)
    assert.equal(await python.locator('code').last().textContent(), 'print("<img>", a)')
    assert.equal(await p.locator('.snippet .line.del').count(), 1)
    assert.equal(await p.locator('.snippet .syntax-string').count(), 1)
    assert.doesNotMatch(await p.locator('#log').innerText(), /```/)
    await python.locator('.copy').click()
    assert.equal(await p.evaluate(() => window.copied), 'a = 2\nprint("<img>", a)')
    await python.locator('.markdown').click()
    assert.match(await python.locator('.raw').innerText(), /```python/)
    await python.locator('.preview').click()
    assert.equal(await p.locator('.turn-heading .tools').count(), 0)
    assert.equal(await p.locator('.tools:not(.patch .tools, .snippet .tools)').count(), 0)
    await snap('Markdown')
    await python.locator('.file').click()
    assert.equal(await python.locator('code').count(), 0)
    assert.equal(await p.locator('.snippet .line.del').count(), 1)
    await python.locator('.file').click()
    assert.equal(await python.locator('code').count(), 2)
    await p.setViewportSize({ width: 1883, height: 960 })
    const replyWidth = (await p.locator('.reply').boundingBox()).width
    assert.ok(replyWidth > 1200)
    assert.ok((await python.boundingBox()).width >= replyWidth - 1)
    assert.ok((await p.locator('.answer').first().boundingBox()).width >= replyWidth - 1)
    await p.setViewportSize({ width: 500, height: 760 })
    await p.reload()
    const longLine = p.locator('.snippet.example').nth(1).locator('code')
    assert.equal(await longLine.innerText(), 'a'.repeat(320))
    assert.ok(
      await longLine.evaluate(
        (node) => node.clientHeight > 2 * parseFloat(getComputedStyle(node).lineHeight),
      ),
    )
    assert.ok(
      await p
        .locator('.snippet.example .code')
        .nth(1)
        .evaluate((node) => node.scrollWidth === node.clientWidth),
    )
    console.log('PASS highlighted Python and diff previews, safe markup and independent folding')
  })
  await run('a', async (p, active, snap) => {
    await active(2)
    assert.deepEqual(await p.locator('[role=tab]').evaluateAll((t) => t.map((x) => x.id)), [
      'tab-2',
      'tab-3',
      'tab-1',
    ])
    assert.equal(await p.locator('#prompt').inputValue(), 'borrador guardado')
    await p.waitForSelector('#tab-3 .gemini')
    await p.waitForSelector('#modelName .openai')
    await p.locator('#tab-1').click()
    await active(1)
    await p.waitForSelector('.patch')
    await p.locator('#boardToggle').click()
    await p.locator('#boardFilter').fill('Sesión 3')
    await p.keyboard.press('Enter')
    await active(3)
    assert.equal(await p.locator('[role=tab]').count(), 3)
    await p.locator('#tab-1').click()
    await active(1)
    await snap('Restaurado')
    console.log('PASS project isolation, restored draft, history, tab order and focus')
    await p.locator('#billing').click()
    await p.locator('.choice', { hasText: 'Usar OpenCode' }).click()
    await p.waitForSelector('.choice:has-text("ChatGPT")')
    await snap('Cuentas')
    assert.equal(await p.locator('.patch').count(), 0)
    // Generate the real SDK challenge, but never follow it or expose the OAuth URL in logs.
    await p.locator('.choice', { hasText: 'ChatGPT' }).first().click()
    const login = p.locator('.auth a')
    await login.waitFor({ state: 'visible' })
    assert.equal(
      await login.evaluate((a) => a.protocol === 'https:' && a.hostname.endsWith('.openai.com')),
      true,
    )
    await p.locator('.auth button.muted').click()
    await login.waitFor({ state: 'hidden' })
    console.log('PASS OpenCode created a ChatGPT authorization link and cancelled the attempt')
    await p.locator('#query').fill('OpenAI')
    const method = p.locator('.auth-switch[aria-label="OpenAI"]')
    await method.locator('[data-kind=key]').click()
    assert.equal(await p.locator('#credential').isVisible(), false)
    assert.equal(await method.locator('[data-kind=key]').getAttribute('aria-pressed'), 'true')
    await p.locator('.choice', { hasText: 'Clave API' }).first().click()
    await p.waitForSelector('#credential')
    await p.locator('#credential').fill('not-a-real-api-key')
    assert.equal(await p.locator('#credential').getAttribute('type'), 'password')
    await snap('Clave')
    await p.locator('.auth button.muted').click()
    await p.waitForSelector('#credential', { state: 'hidden' })
    await p.keyboard.press('Escape')
    assert.equal(await p.locator('#prompt').inputValue(), '')
    console.log('PASS demo to OpenCode, ChatGPT method, private key field and cancellation')
  })
  await run(
    'a',
    async (p, active, snap) => {
      await p.waitForSelector('#prompt:enabled')
      assert.equal(await p.locator('[role=tab]').count(), 1)
      const prompt = p.locator('#prompt')
      const title = p.locator('#pickerTitle')
      const menu = p.locator('#picker')
      const chat = p.locator('#options .choice', { hasText: 'ChatGPT' }).first()
      for (const [width, height] of [
        [2690, 1280],
        [1280, 720],
        [2152, 1024],
        [1883, 960],
      ]) {
        await p.setViewportSize({ width, height })
        const shell = await p.locator('#shell').boundingBox()
        const footer = await p.locator('footer').boundingBox()
        assert.deepEqual(shell, { x: 0, y: 0, width, height: footer.y })
        assert.equal(footer.y + footer.height, height)
        assert.ok((await prompt.boundingBox()).y < shell.height)
      }
      await snap('Inicio')
      await p.keyboard.press('Enter')
      await chat.waitFor()
      assert.equal(await title.textContent(), 'Conexiones')
      await p.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      await prompt.fill('borrador')
      await p.keyboard.press('Enter')
      assert.equal(await title.textContent(), 'Modelos')
      assert.match(await p.locator('#options .active').innerText(), /Conectar cuenta/)
      await snap('Modelos')
      await p.keyboard.press('Enter')
      await chat.waitFor()
      assert.equal(await title.textContent(), 'Conexiones')
      assert.match(await p.locator('#options .active').innerText(), /ChatGPT/)
      await p.keyboard.press('Enter')
      const login = p.locator('.auth a')
      await login.waitFor()
      assert.ok(
        await login.evaluate((a) => a.protocol === 'https:' && a.hostname.endsWith('.openai.com')),
      )
      // Exercise both launch gestures, stopping before any navigation to the provider.
      await login.evaluate((a) => {
        a.addEventListener('click', (event) => {
          event.preventDefault()
          a.dataset.invoked = String(Number(a.dataset.invoked || 0) + 1)
        })
      })
      await p.keyboard.press('Enter')
      await login.click()
      assert.equal(await login.getAttribute('data-invoked'), '2')
      assert.match(await p.locator('.auth-status').innerText(), /Esperando autorización/)
      await p.locator('.auth button.muted').click()
      await login.waitFor({ state: 'hidden' })
      await p.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      await p.locator('.settings [data-action=models]').click()
      await p.locator('#options .choice', { hasText: 'Conectar cuenta' }).click()
      await chat.waitFor()
      await p.keyboard.press('ArrowRight')
      await p.locator('.auth-switch[aria-label="OpenAI"] [data-kind=key][aria-pressed=true]').waitFor()
      await p.keyboard.press('Enter')
      const key = p.locator('#credential')
      await key.waitFor()
      assert.equal(await key.getAttribute('type'), 'password')
      await p.keyboard.press('Enter')
      assert.match(await p.locator('.auth-status').innerText(), /Introduce la clave API/)
      await key.fill('local-placeholder')
      assert.equal(await key.getAttribute('aria-invalid'), 'false')
      await p.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      assert.equal(await prompt.inputValue(), 'borrador')
      await p.locator('#billing').click()
      await chat.waitFor()
      await p.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      await p.locator('.welcome .primary').click()
      await chat.waitFor()
      console.log(
        'PASS full viewport at four sizes, Enter and click from Models to ChatGPT and masked API input, draft intact',
      )
    },
    false,
  )
  await run(
    'studio',
    async (p, _active, snap, cwd) => {
      const q = (selector) => p.locator(selector)
      const tab = async (key) => {
        await q('#tool-' + key).click()
        await q('#desk[open][data-tool=' + key + ']').waitFor()
        assert.equal(await q('#tool-' + key).getAttribute('aria-selected'), 'true')
      }
      const input = q('#prompt')
      const open = async (key) => {
        await input.fill('/' + key)
        await input.press('Enter')
        await q('#desk[open][data-tool=' + key + ']').waitFor()
      }
      const file = join(cwd, 'order.ts')
      writeFileSync(file, 'export const order = 1\n')
      writeFileSync(join(cwd, 'orders.test.ts'), "import {order} from './order'\n")
      await q('#log .welcome-tool[data-action=models]').waitFor()
      assert.equal(await q('.welcome-title .welcome-tool svg').count(), 5)
      assert.equal(await q('.greeting .welcome .link').count(), 0)
      for (const key of ['models', 'connect', 'agents', 'skills', 'mcp']) {
        const icon = q('.welcome-tool[data-action=' + key + ']')
        assert.ok((await icon.getAttribute('aria-label')).includes('/' + key))
        await icon.hover()
        assert.ok(
          (await icon.evaluate((b) => getComputedStyle(b, '::after').content)).includes('/' + key),
        )
        if (key === 'agents') await icon.click()
        else await icon.press('Enter')
        await q('#picker[open][data-view=' + key + ']').waitFor()
        await p.keyboard.press('Escape')
        await q('#picker[open]').waitFor({ state: 'detached' })
      }
      await open('schedule')
      const titles = q('#desk [role=tab]')
      assert.equal(await titles.count(), 24)
      assert.equal(await titles.evaluateAll((items) => new Set(items.map((b) => b.offsetTop)).size), 1)
      await q('#tool-schedule').focus()
      await p.keyboard.press('Home')
      await p.keyboard.press('Enter')
      await q('#desk[data-tool=explorer]').waitFor()
      await q('[data-path="order.ts"]').click()
      await q('.studio-ink .syntax-keyword').first().waitFor()
      assert.match(await q('.studio-lines').textContent(), /^1\n2/)
      await q('.studio-view button').filter({ hasText: 'Add to chat' }).click()
      assert.match(await input.inputValue(), /export const order = 1/)
      await open('editor')
      await q('[data-path="order.ts"].selected').waitFor()
      const editor = q('.studio-buffer textarea')
      await editor.fill('export const order = 2\n')
      await tab('usage')
      await q('.studio-table').first().waitFor()
      await tab('architect')
      await q('.lab-hub').first().waitFor()
      await tab('maintenance')
      await q('#desk-panel').getByText('Watch every 5 min').click()
      await q('#desk-panel').getByText('Stop watching').click()
      await q('#desk-panel').getByText('Watch every 5 min').waitFor()
      await tab('sandbox')
      await q('#desk-panel').getByText('Offline', { exact: true }).waitFor()
      assert.equal(await q('#desk-panel').getByLabel('Linux command').inputValue(), '')
      await tab('mobile')
      await q('#desk-panel').getByText('Disconnected', { exact: true }).waitFor()
      await tab('compare')
      await q('#desk-panel .lab-pair').first().waitFor()
      await tab('kanban')
      await q('.lab-board').waitFor()
      assert.equal(await q('.lab-lane').count(), 5)
      const lanes = q('.lab-lane')
      const cardTitle = 'Review the order module'
      await q('#desk-panel').getByLabel('Task goal').fill(cardTitle)
      await q('#desk-panel').getByRole('button', { name: 'Add task' }).click()
      await lanes.first().getByText(cardTitle).waitFor()
      await lanes.first().getByText('Block', { exact: true }).click()
      await lanes.nth(2).getByText(cardTitle).waitFor()
      await lanes.nth(2).getByText('Unblock', { exact: true }).click()
      await lanes.first().getByText('Remove', { exact: true }).click()
      await lanes.first().getByText('Card only', { exact: true }).click()
      await lanes.getByText(cardTitle).waitFor({ state: 'detached' })
      await tab('replay')
      await q('#desk-panel').getByText('No messages yet.').waitFor()
      await tab('evaluate')
      await q('#desk-panel').getByText('Send a task to the agent first.').waitFor()
      await tab('editor')
      await editor.waitFor()
      assert.equal(await editor.inputValue(), 'export const order = 2\n')
      await editor.press('Control+s')
      await q('.studio-view').getByText('Saved', { exact: true }).waitFor()
      assert.equal(readFileSync(file, 'utf8'), 'export const order = 2\n')
      await snap('Editor')
      await editor.fill('export const order = 3\n')
      writeFileSync(file, 'export const order = 4\n')
      await editor.press('Control+s')
      await q('.studio-view')
        .getByText(/File changed on disk/)
        .waitFor()
      assert.equal(readFileSync(file, 'utf8'), 'export const order = 4\n')
      await q('.studio-view button').filter({ hasText: 'Discard' }).click()
      await tab('impact')
      await q('.studio-impact').getByText('orders.test.ts', { exact: true }).waitFor()
      await q('.studio-view button').filter({ hasText: 'Open' }).click()
      await q('#tool-explorer[aria-selected="true"]').waitFor()
      await q('.studio-view button').filter({ hasText: 'Edit' }).click()
      await q('#tool-editor[aria-selected="true"]').waitFor()
      assert.equal(await editor.inputValue(), 'export const order = 4\n')
      await tab('docs')
      await q('#desk .primary').click()
      await q('#desk .primary').click()
      await q('#desk-panel').getByText('Current', { exact: true }).first().waitFor()
      assert.match(readFileSync(join(cwd, 'docs', 'architecture.md'), 'utf8'), /flowchart LR/)
      await tab('notifications')
      await q('#desk [role=switch]').first().click()
      await q('#desk [role=switch][aria-checked=true]').waitFor()
      await tab('workspace')
      await q('#desk .desk-card button').first().click()
      await q('#desk .primary').click()
      await q('#desk')
        .getByText(/Selected repositories.*1/)
        .waitFor()
      await tab('terminal')
      await q('#desk .primary').click()
      await q('.shell-panel').getByText('Live', { exact: true }).waitFor()
      await q('.xterm-screen').click()
      await p.keyboard.insertText('node --version')
      await p.keyboard.press('Enter')
      await p.waitForFunction(() =>
        /v\d+\.\d+\.\d+/.test(document.querySelector('.xterm-rows')?.innerText),
      )
      await q('.shell-panel button').last().click()
      await q('.shell-panel').waitFor({ state: 'detached' })
      console.log(
        'PASS welcome shortcuts, tools tabs, draft, safe editing, impact, documentation, repository selection and local PTY',
      )
    },
    false,
    true,
  )
  await run('board', async (p, active, snap) => {
    await p.route('**/state?*', async (route) => {
      const response = await route.fetch()
      if (response.status() !== 200) return route.fulfill({ response })
      const snapshot = await response.json()
      const s = snapshot.state
      const time = Date.now()
      const entries = [
        [
          'Skip empty searches',
          'Filters are preserved. All three search tests passed.',
          77,
          'running',
          1,
        ],
        ['Restore tabs on launch', 'Restores the active conversation and its draft.', 76, 'passed', 2],
        ['Add syntax highlighting', 'C++ and Python snippets are ready for review.', 81, 'merged', 8],
        ['Verify clipboard support', 'Checking multi-line selection in the terminal.', 75, 'running', 3],
        ['Check file comparisons', 'Running the Windows and Linux suites.', 82, 'failed', 4],
        ['Connect local tools', 'Validating the tool response after approval.', 68, 'running', 5],
      ]
      s.sessions = entries.map(([title, summary, number, checks, h], i) => ({
        id: String(i + 1),
        title,
        summary,
        pulls: [{ number, checks }],
        updatedAt: time - h * 3600000,
        model: s.model,
        status: i < 3 ? 'idle' : 'busy',
        unread: i === 1 || i === 2,
      }))
      s.open = ['1', '4', '5']
      await route.fulfill({ response, json: snapshot })
    })
    await p.reload()
    await p.waitForSelector('.session[data-id="6"]')
    await p.locator('#boardToggle').click()
    await p.waitForSelector('#info.board')
    assert.equal(await p.locator('.session-section').count(), 2)
    assert.equal(await p.locator('.unread').count(), 2)
    await p.locator('.session-section').first().click()
    assert.equal(await p.locator('.session').count(), 3)
    await p.locator('.session-section').first().click()
    await p.locator('#boardFilter').fill('#82')
    assert.equal(await p.locator('.session').count(), 1)
    assert.match(await p.locator('.session').innerText(), /Checks failed/)
    await p.locator('#boardFilter').fill('')
    await snap('SessionBoard')
    await p.keyboard.press('Escape')
    await p.locator('#boardFilter').waitFor({ state: 'hidden' })
    await p.locator('#prompt').fill('/sessions')
    await p.keyboard.press('Enter')
    await p.locator('#boardFilter').waitFor()
    assert.equal(await p.locator('.session').count(), 6)
    console.log('PASS session groups, previews, PR checks, unread markers, board search and keyboard')
  })
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  rmSync(home, { recursive: true, force: true, maxRetries: 4 })
}
