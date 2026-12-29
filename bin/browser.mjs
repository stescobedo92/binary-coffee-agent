import { chromium } from 'playwright-core'

// No model credentials, command-line access tokens or personal browser profiles.
function browserEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(?:SystemRoot|SystemDrive|os|windir|path|pathext|comspec|home|username|userdomain|computername|processor_architecture|number_of_processors|userprofile|appdata|allusersprofile|programdata|programw6432|localappdata|programfiles(?:\(x86\))?|temp|tmp|tmpdir|lang|display|library_path)$/i.test(
        key,
      ),
    ),
  )
}
export async function localBrowser(visible = false, motion = true) {
  for (const channel of process.platform === 'win32' ? ['msedge', 'chrome'] : ['chrome', 'msedge']) {
    const options = {
      env: browserEnv(),
      channel,
      headless: !visible,
      chromiumSandbox: true,
      timeout: 6500,
      args: ['--disable-background-networking', '--disable-sync', '--no-first-run'],
    }
    try {
      if (!visible)
        return await chromium.launch({ ...options, ignoreDefaultArgs: ['--hide-scrollbars'] })
      return await chromium.launchPersistentContext('', {
        ...options,
        viewport: null,
        acceptDownloads: false,
        serviceWorkers: 'block',
        reducedMotion: motion ? 'no-preference' : 'reduce',
        ignoreDefaultArgs: ['--enable-automation'],
        args: [...options.args, '--app=about:blank', '--start-fullscreen'],
      })
    } catch {
      /* Try the other local browser. */
    }
  }
  throw Error('Edge / Chrome')
}

export async function restrict(context, url) {
  const origin = new URL(url).origin
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error('Local origin required')
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
}

export async function bindAuth(page, reopen) {
  await page.exposeFunction('openAuth', reopen)
  await page.addInitScript(() => {
    document.addEventListener(
      'click',
      (event) => {
        if (event.target.closest?.('.auth a')) {
          event.preventDefault()
          void window.openAuth()
        }
      },
      true,
    )
  })
}
