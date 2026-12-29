// Keep provider input separate from executable paths and command arguments.
export function authorizationUrl(raw: string) {
  if (!/^https:\/\//i.test(raw) || /[\s"<>\x00-\x1f\x7f]/.test(raw)) return
  try {
    const url = new URL(raw)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {
    /* Invalid provider challenge. */
  }
}

export async function openAuthorization(raw: string): Promise<boolean> {
  const url = authorizationUrl(raw)
  if (!url) return false
  if (process.platform === 'win32') return openOnDesktop(url)
  try {
    const proc = Bun.spawn([process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open', url], {
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'ignore',
    })
    const timeout = setTimeout(() => proc.kill(), 8000)
    try {
      return (await proc.exited) === 0
    } finally {
      clearTimeout(timeout)
    }
  } catch {
    return false
  }
}

// The launcher sends the URL to Windows over stdin. Keep the OAuth challenge
// out of process arguments, logs and persistent files.
function openOnDesktop(url: string) {
  return new Promise<boolean>((resolve) => {
    if (!process.send || !process.connected) return resolve(false)
    const id = crypto.randomUUID()
    const finish = (ok: boolean) => {
      clearTimeout(timeout)
      process.off('message', receive)
      process.off('disconnect', cancel)
      resolve(ok)
    }
    const cancel = () => finish(false)
    const receive = (value: unknown) => {
      if (
        typeof value !== 'object' ||
        !value ||
        !('type' in value) ||
        value.type !== 'authorization-result'
      )
        return
      if ('id' in value && value.id === id) finish('ok' in value && value.ok === true)
    }
    const timeout = setTimeout(cancel, 9000)
    process.on('message', receive)
    process.once('disconnect', cancel)
    try {
      process.send({ type: 'authorization', id, url })
    } catch {
      cancel()
    }
  })
}
