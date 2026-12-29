import { bindAuth, localBrowser, restrict } from './browser.mjs'

// A full monitor is larger than the character grid supplied by Windows Terminal.
// Keep the session and the provider in the CLI. Only the app has a window.
export async function openWindow({ url, motion }, child) {
  const context = await localBrowser(true, motion)
  const close = () => context.close().catch(() => {})
  const send = (type) => {
    if (child.connected) child.send(type, () => {})
  }
  if (!child.connected) {
    await close()
    return
  }
  child.once('exit', close)
  try {
    await restrict(context, url)
    const page = context.pages()[0] ?? (await context.newPage())
    await bindAuth(page, url, () => send('open-auth'))
    await page.exposeFunction('exitCoffee', close)
    await page.addInitScript(() => {
      document.addEventListener('keydown', (e) => {
        if (!e.ctrlKey || e.key.toLowerCase() !== 'c' || window.getSelection()?.toString()) return
        const element = document.activeElement
        if (element?.closest('.shell-terminal')) return
        if (
          (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) &&
          element.selectionStart !== element.selectionEnd
        )
          return
        e.preventDefault()
        document.addEventListener('bncf-saved', () => window.exitCoffee(), { once: true })
        document.dispatchEvent(new Event('bncf-flush'))
      })
    })
    await page.goto(url, { timeout: 9000 })
    await page.waitForSelector('#startup:not([hidden]), #tabs [aria-selected=true]', { timeout: 9000 })
    const cdp = await context.newCDPSession(page)
    const { windowId, bounds } = await cdp.send('Browser.getWindowForTarget')
    if (bounds.windowState !== 'fullscreen') {
      if (bounds.windowState !== 'normal')
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } })
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'fullscreen' } })
    }
    await cdp.detach()
    page.on('close', close)
    page.on('crash', close)
    context.once('close', () => send('window-exit'))
    return { page, close }
  } catch (error) {
    await close()
    throw error
  }
}
