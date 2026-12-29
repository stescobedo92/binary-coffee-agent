import { For, Show, createSignal } from 'solid-js'
import { onAnimationTick, useKeyboard, useTerminalDimensions } from '@opentui/solid'
import { version } from '../../package.json'
import type { Client } from '../core/application'
import { startupKey, startupText, steam, type Startup, type ProjectChoice } from '../core/startup'
import { dottedBrand } from './icons'
import { dark } from './terminal'

export function StartScreen(props: { app: Client; info: Startup; motion: boolean; exit: () => void }) {
  const size = useTerminalDimensions()
  const [index, select] = createSignal(props.info.preferTrust ? 0 : 1)
  const [frame, tick] = createSignal(0)
  const state = props.app.state
  const text = startupText(state.lang, state.mode)
  const ask = () => props.info.phase === 'ask'
  const roomy = () => size().height >= 34
  const logoRows = () =>
    Math.min(13, Math.floor(size().width / 3), Math.max(3, size().height - (roomy() ? 23 : 16)))
  onAnimationTick(
    () => (props.motion ? 5 : undefined),
    () => tick((n) => (n + 1) % steam.length),
  )
  function choose(choice: ProjectChoice) {
    if (ask()) void props.app.dispatch({ type: 'openProject', choice })
  }
  useKeyboard((e) => {
    e.preventDefault()
    if (e.ctrl && e.name === 'c') return props.exit()
    if (!ask() || e.ctrl || e.meta) return
    const choice = startupKey(e.name, state.lang)
    if (choice) return choose(choice)
    if (e.name === 'enter' || e.name === 'return') return choose(text.choices[index()]!.id)
    if (e.name === 'up' || e.name === 'down' || e.name === 'tab') {
      const count = text.choices.length
      const back = e.name === 'up' || (e.name === 'tab' && e.shift)
      select((i) => (i + count + (back ? -1 : 1)) % count)
    }
  })
  return (
    <box width="100%" height="100%" backgroundColor={dark.bg} paddingX={2}>
      <box flexDirection="row" marginTop={roomy() ? 1 : 0}>
        <text fg={dark.dim} truncate>
          {state.workspace + (props.info.branch ? '  ·  ' + props.info.branch : '')}
        </text>
        <box flexGrow={1} />
        <text fg={dark.dim} flexShrink={0}>
          {'bncf v' + version}
        </text>
      </box>
      <box flexGrow={1} alignItems="center" justifyContent="center">
        <Show when={size().height >= 19}>
          <text fg={dark.link}>{steam[frame()]}</text>
          <text fg={dark.green} wrapMode="none">
            {dottedBrand(logoRows())}
          </text>
        </Show>
        <text fg={dark.fg} marginTop={1}>
          <b>Binary Coffee</b>
        </text>
        <text fg={dark.fg} marginTop={roomy() ? 2 : 1}>
          <b>
            {ask() ? text.heading : props.info.phase === 'opening' ? text.opening + '…' : text.closed}
          </b>
        </text>
        <text fg={dark.link} wrapMode="char">
          {props.info.directory}
        </text>
        <Show when={props.info.root !== props.info.directory}>
          <text fg={dark.dim} wrapMode="char">
            {text.root + ' · ' + props.info.root}
          </text>
        </Show>
        <Show when={ask()}>
          <text fg={dark.dim} marginTop={1} wrapMode="word">
            {text.detail}
          </text>
          <box marginY={1} gap={roomy() ? 1 : 0} width={Math.max(1, Math.min(size().width - 4, 42))}>
            <For each={text.choices}>
              {(choice, i) => (
                <box
                  flexDirection="row"
                  backgroundColor={index() === i() ? dark.panel : dark.bg}
                  onMouseDown={() => choose(choice.id)}
                >
                  <text fg={dark.green}>{index() === i() ? ' ❯ ' : '   '}</text>
                  <text fg={dark.fg} truncate>
                    {choice.label}
                  </text>
                  <box flexGrow={1} />
                  <text fg={index() === i() ? dark.green : dark.dim}>{choice.key + ' '}</text>
                </box>
              )}
            </For>
          </box>
          <Show when={size().height >= 18 || state.mode === 'bypass'}>
            <text fg={state.mode === 'bypass' ? dark.minus : dark.dim} wrapMode="word">
              {text.scope}
            </text>
          </Show>
        </Show>
      </box>
    </box>
  )
}
