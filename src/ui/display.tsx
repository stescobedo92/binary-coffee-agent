import { Show, createSignal, onCleanup } from 'solid-js'
import { Surface, type Bridge } from './surface'
import { Terminal } from './terminal'
import { StartScreen } from './startup'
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
  const [startup, setStartup] = createSignal(props.app.state.startup)
  if (startup()) {
    const off = props.app.subscribe(() => {
      setStartup(props.app.state.startup)
      if (!startup()) off()
    })
    onCleanup(off)
  }
  const fallback = () => {
    set(false)
    props.stop()
  }
  return (
    <Show
      when={graphical()}
      fallback={
        <Show when={startup()} fallback={<Terminal {...props} />}>
          {(info) => (
            <StartScreen app={props.app} info={info()} motion={props.motion} exit={props.exit} />
          )}
        </Show>
      }
    >
      <Surface
        startup={() => !!startup()}
        child={props.surface!.bridge}
        first={props.surface!.frame}
        exit={props.exit}
        fallback={fallback}
      />
    </Show>
  )
}
