// Raster terminal backend. A fresh, sandboxed local browser context lays out
// the actual application. The CLI owns all input, lifetime, and provider access.
import { bindAuth, localBrowser, restrict } from './browser.mjs'
// Keep the browser sandbox and its temporary profile independent of Bun.
export function connectSurface(child) {
  let browser, page, capture, timer
  let decisionFocused = false
  let dirty = false,
    painting = false,
    closed = false
  let last
  let clipboardID = 0
  const clipboard = new Map()
  async function stop() {
    if (closed) return
    closed = true
    clearTimeout(timer)
    for (const finish of clipboard.values()) finish()
    await browser?.close().catch(() => {})
    if (child.connected) child.send({ type: 'fallback' }, () => {})
  }
  child.once('exit', stop)
  function schedule() {
    if (closed) return
    dirty = true
    if (!painting && !timer) timer = setTimeout(paint, 8)
  }
  async function paint() {
    timer = undefined
    if (!capture || closed || painting) return
    painting = true
    dirty = false
    const timeout = setTimeout(stop, 4500)
    try {
      // Capture the compositor's surface directly. Chromium already returns
      // base64, the IPC format, so no intermediate PNG buffer is needed.
      const { data: png } = await capture.send('Page.captureScreenshot', {
        format: 'png',
        optimizeForSpeed: true,
      })
      if (!closed && png !== last) {
        last = png

        if (child.connected)
          await new Promise((resolve, reject) =>
            child.send({ type: 'frame', png }, (error) => (error ? reject(error) : resolve())),
          )
      }
    } catch {
      return stop()
    } finally {
      clearTimeout(timeout)
      painting = false
    }
    if (dirty) schedule()
  }
  async function start({ url, width, height, scale = 1, motion }) {
    browser = await localBrowser()
    if (closed) return browser.close()
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: scale,
      acceptDownloads: false,
      serviceWorkers: 'block',
      reducedMotion: motion ? 'no-preference' : 'reduce',
    })
    await restrict(context, url)
    page = await context.newPage()
    function requestClipboard(frame, type, text) {
      if (
        frame !== page.mainFrame() ||
        new URL(frame.url()).origin !== new URL(url).origin ||
        (type === 'copy' && typeof text !== 'string') ||
        !child.connected
      )
        return
      return new Promise((resolve) => {
        const id = ++clipboardID
        const finish = (value) => {
          clearTimeout(timeout)
          clipboard.delete(id)
          resolve(value)
        }
        const timeout = setTimeout(finish, 5000)
        clipboard.set(id, finish)
        child.send({ type, id, text }, (error) => {
          if (error) finish()
        })
      })
    }
    await page.exposeBinding('copyCoffee', ({ frame }, text) => requestClipboard(frame, 'copy', text))
    await page.exposeBinding('pasteCoffee', ({ frame }) => requestClipboard(frame, 'paste-image'))
    await bindAuth(page, url, () => {
      if (child.connected) child.send('open-auth', () => {})
    })
    page.on('close', stop)
    page.on('crash', stop)

    await page.goto(url, { timeout: 8000 })
    await page.waitForSelector('#startup:not([hidden]), #tabs [aria-selected=true]', { timeout: 8000 })
    capture = await context.newCDPSession(page)
    await page.exposeFunction('refreshTerminal', (focused, targets) => {
      decisionFocused = focused
      if (targets && child.connected) child.send({ type: 'targets', ...targets }, () => {})
      schedule()
    })
    await page.evaluate(async (motion) => {
      await document.fonts.ready
      await Promise.all(Array.from(document.images, (i) => i.decode().catch(() => {})))
      let frame, previous
      const notify = () => {
        if (frame) return
        frame = requestAnimationFrame(() => {
          frame = 0
          // Send geometry only on change. The renderer can then ignore all
          // pointer movement except crossing a welcome shortcut boundary.
          const shortcuts = document.querySelector('dialog[open]')
            ? []
            : Array.from(document.querySelectorAll('.welcome-tool'), (button) => {
                const { left, top, right, bottom } = button.getBoundingClientRect()
                return [left, top, right, bottom]
              })
          const targets = { shortcuts, shell: !!document.activeElement?.closest('.shell-terminal') }
          const signature = JSON.stringify(targets)
          void window.refreshTerminal(
            !!document.activeElement?.closest('#log .decision'),
            signature === previous ? undefined : targets,
          )
          previous = signature
        })
      }
      notify()
      new MutationObserver(notify).observe(document.body, {
        attributes: true,
        childList: true,
        subtree: true,
        characterData: true,
      })
      window.addEventListener('resize', notify)
      for (const name of ['scroll', 'input', 'focusin', 'focusout', 'load'])
        document.addEventListener(name, notify, true)
      // Progress and input events already advance animations while working.
      // Don't send extra full Sixel frames just to animate the status icon.
      const startup = document.querySelector('#startup')
      const activity = document.querySelector('#activity')
      if (motion) {
        function animate() {
          const launching = startup && !startup.hidden
          if (launching || activity?.hidden) notify()
          setTimeout(animate, launching ? 140 : 480)
        }
        animate()
      }
    }, motion)
  }
  async function handle(input) {
    switch (input.type) {
      case 'start':
        await start(input)
        break
      case 'flush':
        await page.evaluate(
          () =>
            new Promise((resolve) => {
              document.addEventListener('bncf-saved', () => resolve(), { once: true })
              document.dispatchEvent(new Event('bncf-flush'))
            }),
        )
        if (child.connected) child.send({ type: 'saved' }, () => {})
        return
      case 'resize':
        await page.setViewportSize({ width: input.width, height: input.height })
        break
      case 'insert':
        // insertText skips keydown. Move typing back to the composer once,
        // without an extra browser round trip for every character.
        if (decisionFocused) {
          await page.evaluate(() => {
            if (document.activeElement?.closest('#log .decision'))
              document.getElementById('prompt')?.focus({ preventScroll: true })
          })
          decisionFocused = false
        }
        await page.keyboard.insertText(input.text)
        break
      case 'image':
        await page.evaluate(
          (uri) => document.dispatchEvent(new CustomEvent('bncf-image', { detail: uri })),
          input.uri,
        )
        break
      case 'key':
        await page.keyboard.press(input.key).catch(() => {})
        break
      case 'hover':
        await page.mouse.move(input.x, input.y)
        break
      case 'click':
        if (input.ctrl) await page.keyboard.down('Control')
        try {
          await page.mouse.click(input.x, input.y)
        } finally {
          if (input.ctrl) await page.keyboard.up('Control')
        }
        break
      case 'scroll':
        await page.mouse.move(input.x, input.y)
        await page.mouse.wheel(0, input.delta)
        break
      case 'close':
        return stop()
    }
    schedule()
  }

  let work = Promise.resolve()
  return (message) => {
    if (message.type === 'close') return stop()
    if (message.type === 'copied') return clipboard.get(message.id)?.(message.ok)
    if (message.type === 'pasted-image') return clipboard.get(message.id)?.(message.uri)
    work = work
      .then(() => {
        if (!closed) return handle(message)
      })
      .catch(stop)
  }
}
