import {
  createClipboard,
  createHostClipboard,
  createRendererClipboardAdapter,
  type CliRenderer,
} from '@opentui/core'

// A headless renderer has its own clipboard. Only a user's explicit copy
// gesture crosses this bridge. No clipboard reads or shell commands.
export function clipboardFor(renderer: CliRenderer) {
  let clipboard: ReturnType<typeof createClipboard> | undefined
  return {
    async write(text: string) {
      try {
        clipboard ??= createClipboard({
          host: createHostClipboard(),
          terminal: createRendererClipboardAdapter(renderer),
        })
        const result = await clipboard.writeText(text, { destination: 'best-available' })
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
