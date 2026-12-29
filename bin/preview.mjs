import { localBrowser } from './browser.mjs'

// A disposable browser, never the user's signed-in profile or the bncf renderer.
async function preview() {
  const url = new URL(process.argv[2])
  if (
    url.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    !url.port ||
    url.username ||
    url.password
  )
    throw Error('Invalid origin')
  const browser = await localBrowser()
  try {
    const context = await browser.newContext({
      viewport: { width: 1200, height: 750 },
      serviceWorkers: 'block',
      acceptDownloads: false,
      reducedMotion: 'reduce',
      permissions: [],
    })
    await context.routeWebSocket('**/*', (socket) => socket.close())
    await context.route('**/*', async (route) => {
      const req = route.request()
      if (!['GET', 'HEAD'].includes(req.method()) || new URL(req.url()).origin !== url.origin)
        return route.abort()
      // A redirect is a new destination. Inspect it before following it.
      try {
        const resource = await route.fetch({ maxRedirects: 0, timeout: 6000 })
        const target = resource.headers().location
        if (target && new URL(target, req.url()).origin !== url.origin) return route.abort()
        return route.fulfill({ response: resource })
      } catch {
        return route.abort()
      }
    })
    const page = await context.newPage()
    context.on('page', (popup) => void popup.close())
    const response = await page.goto(url.href, { waitUntil: 'load', timeout: 8000 })
    if (!response?.ok() || new URL(page.url()).origin !== url.origin)
      throw Error('Local app unavailable')
    await page.evaluate(() =>
      Promise.race([
        document.fonts.ready.then(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 1200)),
      ]),
    )
    const hits = await page.evaluate(() => {
      const items = []
      for (const el of document.querySelectorAll('body *')) {
        if (items.length >= 1200) break
        const r = el.getBoundingClientRect()
        if (
          r.width < 3 ||
          r.height < 3 ||
          r.left >= innerWidth ||
          r.top >= innerHeight ||
          r.right <= 0 ||
          r.bottom <= 0
        )
          continue
        if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
        const path = []
        for (let n = el; n && n !== document.body && path.length < 10; n = n.parentElement) {
          if (n.id) {
            path.unshift('#' + CSS.escape(n.id))
            break
          }
          const i = Array.prototype.indexOf.call(n.parentElement.children, n) + 1
          path.unshift(n.localName + ':nth-child(' + i + ')')
        }
        const text = el.matches('input,textarea,select')
          ? ''
          : (el.getAttribute('aria-label') || el.innerText || '').replace(/\s+/g, ' ').slice(0, 96)
        items.push({
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
          selector: path.join(' > ').slice(0, 512),
          text,
        })
      }
      return items
    })
    const image = await page.screenshot(
      process.argv[3] === '--png'
        ? { type: 'png', animations: 'disabled', caret: 'hide' }
        : { type: 'jpeg', quality: 88, animations: 'disabled' },
    )
    process.stdout.write(JSON.stringify({ image: image.toString('base64'), hits }))
  } finally {
    await browser.close()
  }
}
preview().catch(() => {
  process.exitCode = 1
})
