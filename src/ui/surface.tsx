import { resolveImageRenderProtocol } from '@opentui/core'
import type { CliRenderer, KeyEvent, MouseEvent } from '@opentui/core'
import { onResize, useKeyboard, usePaste, useRenderer } from '@opentui/solid'
import { createSignal, onCleanup } from 'solid-js'

import profile from '../../assets/windows-terminal.json'
import { clipboardFor, pastedImage } from './clipboard'

export function viewport(renderer: CliRenderer, profileID = process.env.WT_PROFILE_ID) {
  const size = renderer.resolution
  if (!size) return
  const { width, height } = size
  if (
    width < 360 ||
    height < 410 ||
    width * height > 10000000 ||
    renderer.terminalWidth < 1 ||
    renderer.terminalHeight < 1
  )
    return
  // Sixel reports a virtual grid. Render and hit-test in the actual cell
  // proportions of our Windows Terminal profile to avoid stretching the text.
  if (profileID?.toLowerCase() === profile.guid) {
    return {
      width: renderer.terminalWidth * parseInt(profile.font.cellWidth, 10),
      height: renderer.terminalHeight * parseInt(profile.font.cellHeight, 10),
      scale: 1,
    }
  }
  // The terminal can report scaled pixels (e.g. 10x20 per cell). Lay out at
  // the same logical density as an 8x16 terminal and rasterize at full DPI.
  // Pointer events must use this same CSS viewport, not the PNG dimensions.
  const scale = Math.max(
    1,
    Math.min(width / (renderer.terminalWidth * 8), height / (renderer.terminalHeight * 16), 2),
  )
  return { width: Math.round(width / scale), height: Math.round(height / scale), scale }
}

export async function supported(renderer: CliRenderer) {
  for (let n = 0; n < 22; n++) {
    if (renderer.isDestroyed) return false
    if (
      viewport(renderer) &&
      resolveImageRenderProtocol('auto', renderer.capabilities, true) !== 'blocks'
    )
      return true
    await Bun.sleep(25)
  }
  return false
}

const keys: Record<string, string> = {
  return: 'Enter',
  enter: 'Enter',
  escape: 'Escape',
  backspace: 'Backspace',
  delete: 'Delete',
  space: 'Space',
  tab: 'Tab',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  up: 'ArrowUp',
  down: 'ArrowDown',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
}
export function keyMessage(
  e: Pick<KeyEvent, 'name' | 'ctrl' | 'shift' | 'meta' | 'sequence'>,
  startup = false,
) {
  if (!keys[e.name] && !e.ctrl && !e.meta && e.sequence && !/[\x00-\x1f\x7f]/.test(e.sequence)) {
    if (e.sequence === '/' || e.sequence === '@' || (startup && /^[ysrn]$/i.test(e.sequence)))
      return { type: 'key', key: e.sequence }
    return { type: 'insert', text: e.sequence }
  }
  const key = keys[e.name] ?? e.name
  return {
    type: 'key',
    key: (e.ctrl ? 'Control+' : '') + (e.meta ? 'Alt+' : '') + (e.shift ? 'Shift+' : '') + key,
  }
}

export function Surface(props: {
  first: Buffer
  child: Bridge
  startup: () => boolean
  exit: () => void
  fallback: () => void
}) {
  const renderer = useRenderer()
  // Windows Terminal can pin each Sixel to the top of the screen in display
  // mode. Always deliver one complete placement, including during startup.
  const [data, setData] = createSignal(props.first)
  const bridge = props.child
  bridge.frame = (frame) => setData(frame)
  bridge.failed = props.fallback
  const send = bridge.send
  const resize = async () => {
    if (!(await supported(renderer))) {
      if (!renderer.isDestroyed) props.fallback()
      return
    }
    const size = viewport(renderer)
    if (size) send({ type: 'resize', ...size })
  }
  let timer: ReturnType<typeof setTimeout>
  onResize(() => {
    clearTimeout(timer)
    timer = setTimeout(resize, 130)
  })
  onCleanup(() => {
    clearTimeout(timer)
    bridge.close()
  })
  let exiting = false
  useKeyboard((e) => {
    e.preventDefault()
    if (exiting || (e.repeated && (e.name === 'return' || e.name === 'enter'))) return
    if ((e.ctrl && e.name === 'c' && !bridge.shell) || e.name === 'f2') {
      exiting = true
      const finish = e.name === 'f2' ? props.fallback : props.exit
      const timer = setTimeout(finish, 700)
      bridge.saved = () => {
        clearTimeout(timer)
        finish()
      }
      send({ type: 'flush' })
      return
    }
    send(keyMessage(e, props.startup()))
  })
  usePaste((e) => {
    e.preventDefault()
    if (e.metadata?.mimeType?.startsWith('image/')) {
      if (!props.startup()) send({ type: 'image', uri: pastedImage(e.metadata.mimeType, e.bytes) ?? '' })
      return
    }
    send({ type: 'insert', text: new TextDecoder().decode(e.bytes) })
  })
  let hovered = -1
  function mouse(e: MouseEvent) {
    if (e.type === 'move' && !bridge.shortcuts?.length) {
      hovered = -1
      return
    }
    const size = viewport(renderer)
    if (!size) return
    const x = Math.floor(((e.x + 0.5) * size.width) / renderer.terminalWidth)
    const y = Math.floor(((e.y + 0.5) * size.height) / renderer.terminalHeight)
    if (e.type === 'move') {
      const next = bridge.shortcuts!.findIndex(
        ([left, top, right, bottom]) => x >= left && x < right && y >= top && y < bottom,
      )
      if (next !== hovered) send({ type: 'hover', x, y })
      hovered = next
    } else if (e.type === 'scroll' && e.scroll) {
      send({
        type: 'scroll',
        x,
        y,
        delta: (e.scroll.direction === 'up' ? -1 : 1) * Math.max(1, e.scroll.delta) * 60,
      })
    } else if (e.type === 'down' && e.button === 0) send({ type: 'click', x, y, ctrl: e.modifiers.ctrl })
  }
  return (
    <image
      width="100%"
      height="100%"
      source={data()}
      fit="fill"
      protocol="auto"
      onError={props.fallback}
      onMouse={mouse}
    />
  )
}

export type Bridge = {
  shell?: boolean
  shortcuts?: [number, number, number, number][]
  saved?: () => void
  send: (data: unknown) => void
  close: () => void
  frame: (data: Buffer) => void
  failed: () => void
}
export function startSurface(
  url: string,
  size: { width: number; height: number },
  motion: boolean,
  clipboard?: ReturnType<typeof clipboardFor>,
) {
  if (!process.send || !process.connected) return
  let stopped = false
  function send(value: unknown) {
    if (!stopped && process.connected) process.send?.(value)
  }
  return new Promise<{ bridge: Bridge; frame: Buffer } | undefined>((resolve) => {
    const timeout = setTimeout(() => {
      bridge.close()
      resolve(undefined)
    }, 16000)
    const bridge: Bridge = {
      send,
      close() {
        if (stopped) return
        clearTimeout(timeout)
        send({ type: 'close' })
        stopped = true
        clipboard?.dispose()
        process.off('message', receive)
      },
      frame(frame) {
        clearTimeout(timeout)
        resolve({ bridge, frame })
      },
      failed() {
        clearTimeout(timeout)
        resolve(undefined)
      },
    }
    function receive(value: unknown) {
      if (stopped || !value || typeof value !== 'object' || !('type' in value)) return
      if (value.type === 'paste-image' && 'id' in value && clipboard) {
        void clipboard.readImage().then((uri) => send({ type: 'pasted-image', id: value.id, uri }))
        return
      }
      if (
        value.type === 'copy' &&
        'id' in value &&
        'text' in value &&
        typeof value.text === 'string' &&
        clipboard
      ) {
        void clipboard.write(value.text).then((ok) => send({ type: 'copied', id: value.id, ok }))
        return
      }
      if (
        value.type === 'targets' &&
        'shell' in value &&
        'shortcuts' in value &&
        Array.isArray(value.shortcuts)
      ) {
        bridge.shell = value.shell === true
        bridge.shortcuts = value.shortcuts
        return
      }
      if (value.type === 'saved') {
        bridge.saved?.()
        return
      }
      if (value.type === 'fallback') {
        bridge.close()
        bridge.failed()
      }
      if (value.type === 'frame' && 'png' in value && typeof value.png === 'string')
        bridge.frame(Buffer.from(value.png, 'base64'))
    }
    process.on('message', receive)
    bridge.send({ type: 'start', url, ...size, motion })
  })
}

export async function attachSurface(renderer: CliRenderer, url: string, motion: boolean) {
  const size = viewport(renderer)
  if (!size) return
  return startSurface(url, size, motion, clipboardFor(renderer))
}
