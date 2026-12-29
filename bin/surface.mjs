// Raster terminal backend. A fresh, sandboxed local browser context lays out
// the actual application. The CLI owns all input, lifetime, and provider access.
import { bindAuth, localBrowser, restrict } from './browser.mjs'
// Keep the browser sandbox and its temporary profile independent of Bun.
export function connectSurface(child) {
  let browser, page, timer, steam
  let dirty = false,
    painting = false,
    closed = false
  let last
  let copyID = 0
  const copies = new Map()
  async function stop() {
    if (closed) return
    closed = true
    clearTimeout(timer)
    clearInterval(steam)
    for (const finish of copies.values()) finish(false)
    await browser?.close().catch(() => {})
    if (child.connected) child.send({ type: 'fallback' }, () => {})
  }
  child.once('exit', stop)
  function schedule() {
    if (closed) return
    dirty = true
    if (!painting && !timer) timer = setTimeout(paint, 16)
  }
  async function paint() {
    timer = undefined
    if (!page || closed || painting) return
    painting = true
    dirty = false
    try {
      const png = await page.screenshot({
        type: 'png',
        scale: 'device',
        timeout: 4500,
        caret: 'initial',
      })
      if (!last?.equals(png)) {
        last = png

        if (child.connected)
          await new Promise((resolve, reject) =>
            child.send({ type: 'frame', png: png.toString('base64') }, (error) =>
              error ? reject(error) : resolve(),
            ),
          )
      }
    } catch {
      return stop()
    } finally {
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
    await page.exposeBinding('copyCoffee', ({ frame }, text) => {
      if (
        frame !== page.mainFrame() ||
        new URL(frame.url()).origin !== new URL(url).origin ||
        typeof text !== 'string' ||
        !child.connected
      )
        return false
      return new Promise((resolve) => {
        const id = ++copyID
        const finish = (ok) => {
          clearTimeout(timeout)
          copies.delete(id)
          resolve(ok)
        }
        const timeout = setTimeout(() => finish(false), 4000)
        copies.set(id, finish)
        child.send({ type: 'copy', id, text }, (error) => {
          if (error) finish(false)
        })
      })
    })
    await bindAuth(page, () => {
      if (child.connected) child.send('open-auth', () => {})
    })
    page.on('close', stop)
    page.on('crash', stop)

    await page.goto(url, { timeout: 8000 })
    await page.waitForSelector('#startup:not([hidden]), #tabs [aria-selected=true]', { timeout: 8000 })
    await page.exposeFunction('refreshTerminal', schedule)
    await page.evaluate(async (motion) => {
      await document.fonts.ready
      await Promise.all(Array.from(document.images, (i) => i.decode().catch(() => {})))
      let frame
      const notify = () => {
        if (frame) return
        frame = requestAnimationFrame(() => {
          frame = 0
          void window.refreshTerminal()
        })
      }
      new MutationObserver(notify).observe(document.body, {
        attributes: true,
        childList: true,
        subtree: true,
        characterData: true,
      })
      for (const name of ['scroll', 'input', 'focusin', 'focusout', 'load'])
        document.addEventListener(name, notify, true)
      // CSS animation frames do not trigger DOM mutations. Only the launch
      // animation needs faster refreshes than the small composer icon.
      const startup = document.querySelector('#startup')
      if (motion && startup && !startup.hidden) {
        const refresh = setInterval(() => {
          if (startup.hidden) clearInterval(refresh)
          else notify()
        }, 100)
      }
    }, motion)
    if (motion) steam = setInterval(schedule, 380)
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
        await page.keyboard.insertText(input.text)
        break
      case 'key':
        await page.keyboard.press(input.key).catch(() => {})
        break
      case 'click':
        await page.mouse.click(input.x, input.y)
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
    if (message.type === 'copied') return copies.get(message.id)?.(message.ok)
    work = work
      .then(() => {
        if (!closed) return handle(message)
      })
      .catch(stop)
  }
}
