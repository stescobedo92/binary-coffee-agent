import {
  createClipboard,
  createHostClipboard,
  createRendererClipboardAdapter,
  type CliRenderer,
} from '@opentui/core'
import { maxImageInput } from '../core/images'

export function pastedImage(mimeType: string, bytes: Uint8Array) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(mimeType) || bytes.byteLength > maxImageInput)
    return
  return 'data:' + mimeType + ';base64,' + Buffer.from(bytes).toString('base64')
}

// Only read the local clipboard in response to an explicit paste gesture.
export function clipboardFor(renderer: CliRenderer) {
  let clipboard: ReturnType<typeof createClipboard> | undefined
  const get = () =>
    (clipboard ??= createClipboard({
      host: createHostClipboard(),
      terminal: createRendererClipboardAdapter(renderer),
    }))
  return {
    async readImage() {
      if (renderer.capabilities?.remote || process.env.SSH_CONNECTION || process.env.SSH_TTY) return
      try {
        const image = Bun.Image.fromClipboard()
        if (image) {
          const { width, height } = await image.metadata()
          if (width * height > 32000000) return
          return await image
            .resize(2560, 2560, { fit: 'inside', withoutEnlargement: true })
            .png()
            .dataurl()
        }
        const result = await get().read({ preferredTypes: ['image/png', 'image/jpeg', 'image/webp'] })
        if (result.status === 'read')
          return pastedImage(result.representation.mimeType, result.representation.bytes)
      } catch {
        return
      }
    },
    async write(text: string) {
      try {
        const result = await get().writeText(text, { destination: 'best-available' })
        return result.host.status === 'written' || result.terminal.status === 'attempted'
      } catch {
        return false
      }
    },
    dispose() {
      void clipboard?.dispose().catch(() => {})
    },
  }
}
