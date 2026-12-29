import { Show, createSignal } from 'solid-js'
import { Surface, type Bridge } from './surface'
import { Terminal } from './terminal'
import type { Client } from '../core/application'

export function Display(props: {
  app: Client
  files: string[]
  exit: () => void
  motion: boolean
  openAuth?: () => void
  surface?: { bridge: Bridge; frame: Buffer }
  stop: () => void
}) {
  const [graphical, set] = createSignal(!!props.surface)
  const fallback = () => {
    set(false)
    props.stop()
  }
  return (
    <Show
      when={graphical()}
      fallback={
        <Terminal
          app={props.app}
          files={props.files}
          motion={props.motion}
          exit={props.exit}
          openAuth={props.openAuth}
        />
      }
    >
      <Surface
        child={props.surface!.bridge}
        first={props.surface!.frame}
        exit={props.exit}
        fallback={fallback}
      />
    </Show>
  )
}
