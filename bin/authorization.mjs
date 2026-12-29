import { spawn } from 'node:child_process'
import { join } from 'node:path'

export function openBrowser(url) {
  if (process.platform === 'win32') return openWindowsBrowser(url)
  return new Promise((resolve) => {
    const proc = spawn(process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open', [url], {
      stdio: 'ignore',
      detached: true,
    })
    proc.once('error', () => resolve(false))
    proc.once('spawn', () => {
      proc.unref()
      resolve(true)
    })
  })
}

// Run in the Node launcher. Windows can accept a URL from the Bun subprocess
// without delivering the navigation to an existing desktop browser.
function openWindowsBrowser(url) {
  const executable = join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  return new Promise((resolve) => {
    const proc = spawn(
      executable,
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        "$ErrorActionPreference='Stop'; $url=[Console]::In.ReadToEnd(); Start-Process -FilePath $url",
      ],
      { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, timeout: 8000 },
    )
    proc.once('error', () => resolve(false))
    proc.stdin.once('error', () => resolve(false))
    proc.once('exit', (code) => resolve(code === 0))
    proc.stdin.end(url)
  })
}

export async function handleAuthorization(child, request, launch = openWindowsBrowser) {
  let ok = false
  try {
    const url = new URL(request.url)
    if (url.protocol === 'https:' && !url.username && !url.password) ok = await launch(url.href)
  } catch {
    /* The UI keeps a manual link if the default browser is unavailable. */
  }
  if (child.connected) child.send({ type: 'authorization-result', id: request.id, ok }, () => {})
}
