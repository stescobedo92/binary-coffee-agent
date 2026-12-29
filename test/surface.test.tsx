import { expect, test } from 'bun:test'
import { testRender } from '@opentui/solid'
import { setRendererCapabilities } from '@opentui/core/testing'
import { Display } from '../src/ui/display'
import profile from '../assets/windows-terminal.json'
import { supported, viewport, type Bridge } from '../src/ui/surface'
import { pixels } from '../src/ui/icons'
import { Workspace } from '../src/core/workspace'
import { DemoEngine, demoModel } from '../src/engines/demo'

test('Sixel display maps clicks, editor input and keyboard shortcuts, F2 keeps the workspace', async () => {
  const events: unknown[] = []
  const app = new Workspace(new DemoEngine(), { workspace: 'atlas', branch: '' }, 'es', demoModel)
  await app.start()
  const bridge: Bridge = {
    send: (e) => events.push(e),
    close: () => {},
    failed: () => {},
    frame: () => {},
  }
  const ui = await testRender(
    () => (
      <Display
        app={app}
        files={[]}
        exit={() => {}}
        stop={() => {}}
        motion={false}
        surface={{ bridge, frame: pixels('brand') }}
      />
    ),
    { width: 150, height: 45, exitOnCtrlC: false, enableMouseMovement: true },
  )
  try {
    let density = 1
    Object.defineProperty(ui.renderer, 'resolution', {
      get: () => ({
        width: ui.renderer.terminalWidth * 8 * density,
        height: ui.renderer.terminalHeight * 16 * density,
      }),
    })
    setRendererCapabilities(ui.renderer, { sixel: true, image_protocol: 'sixel' })
    expect(await supported(ui.renderer)).toBe(true)
    expect(viewport(ui.renderer, profile.guid)).toEqual({ width: 1200, height: 900, scale: 1 })
    await ui.renderOnce()
    bridge.frame(pixels('openai'))
    await ui.renderOnce()
    ui.mockInput.pressKey('p', { ctrl: true })
    ui.mockInput.pressEnter()
    ui.mockInput.pressKey('/')
    await ui.mockInput.pasteBracketedText('café')
    await ui.mockMouse.click(10, 15)
    expect(events).toContainEqual({ type: 'key', key: 'Control+p' })
    expect(events).toContainEqual({ type: 'key', key: 'Enter' })
    expect(events).toContainEqual({ type: 'key', key: '/' })
    expect(events).toContainEqual({ type: 'insert', text: 'café' })
    expect(events).toContainEqual({ type: 'click', x: 84, y: 248, ctrl: false })
    density = 1.25
    await ui.mockMouse.click(10, 15)
    expect(events.slice(-2)).toEqual([
      { type: 'click', x: 84, y: 248, ctrl: false },
      { type: 'click', x: 84, y: 248, ctrl: false },
    ])
    ui.resize(269, 64)
    await ui.renderOnce()
    await Bun.sleep(165)
    expect(events).toContainEqual({ type: 'resize', width: 2152, height: 1024, scale: 1.25 })
    await ui.mockMouse.click(134, 16, 0, { modifiers: { ctrl: true } })
    expect(events.at(-1)).toEqual({ type: 'click', x: 1076, y: 264, ctrl: true })
    bridge.shortcuts = [[60, 145, 90, 175]]
    const count = events.length
    await ui.mockMouse.emitMouseEvent('move', 8, 9)
    await ui.mockMouse.emitMouseEvent('move', 9, 9)
    await ui.mockMouse.emitMouseEvent('move', 25, 10)
    expect(events.slice(count)).toEqual([
      { type: 'hover', x: 68, y: 152 },
      { type: 'hover', x: 204, y: 168 },
    ])
    bridge.shell = true
    ui.mockInput.pressKey('c', { ctrl: true })
    expect(events.at(-1)).toEqual({ type: 'key', key: 'Control+c' })
    bridge.shell = false
    ui.mockInput.pressKey('F2')
    expect(events.at(-1)).toEqual({ type: 'flush' })
    bridge.saved?.()
    await ui.renderOnce()
    expect(ui.captureCharFrame()).toContain('Binary Coffee')
    expect(ui.captureCharFrame()).toContain('claude-sonnet-5')
  } finally {
    await ui.dispose()
    await app.close()
  }
})
