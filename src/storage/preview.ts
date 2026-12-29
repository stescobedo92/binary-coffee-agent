import { join } from 'node:path'
import type { DeskResult } from '../core/desk'

export function previewURL(raw: string, appPort: string) {
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost):\d+(?:[/?#]|$)/i.test(raw) || /[\s\\]/.test(raw)) return
  try {
    const url = new URL(raw)
    if (url.port && +url.port >= 1024 && url.port !== appPort && !url.username && !url.password)
      return url.href
  } catch {}
}

export function previewer() {
  let current: Bun.Subprocess | undefined
  return {
    stop() {
      current?.kill()
    },
    async capture(raw: string, port: string, lossless = false): Promise<DeskResult> {
      const url = previewURL(raw, port)
      if (!url) return { error: 'restricted' }
      if (current) return { error: 'busy' }
      try {
        const child = Bun.spawn(
          ['node', join(import.meta.dir, '../../bin/preview.mjs'), url, ...(lossless ? ['--png'] : [])],
          {
            stdin: 'ignore',
            stdout: 'pipe',
            stderr: 'ignore',
            timeout: 27000,
          },
        )
        current = child
        const data = await new Response(child.stdout).text()
        if ((await child.exited) !== 0 || data.length > 5_000_000) throw Error()
        return JSON.parse(data)
      } catch {
        return { error: 'unavailable' }
      } finally {
        current = undefined
      }
    },
  }
}
