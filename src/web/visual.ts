import { type Translate, element, button, hint, field, row, card } from './desk-dom'
import type { DeskRequest, DeskResult } from '../core/desk'

export function pixels(before: Uint8ClampedArray, after: Uint8ClampedArray, threshold: number) {
  if (before.length !== after.length || before.length % 4) throw Error('Dimensions changed')
  const diff = new Uint8ClampedArray(before.length)
  let count = 0
  for (let i = 0; i < before.length; i += 4) {
    const changed =
      Math.abs(before[i]! - after[i]!) > threshold ||
      Math.abs(before[i + 1]! - after[i + 1]!) > threshold ||
      Math.abs(before[i + 2]! - after[i + 2]!) > threshold
    if (changed) count++
    const gray = after[i + 1]! / 4
    diff[i] = changed ? 255 : gray
    diff[i + 1] = changed ? 95 : gray
    diff[i + 2] = changed ? 85 : gray
    diff[i + 3] = 255
  }
  return { diff, count }
}
export type Baseline = { url: string; canvas: HTMLCanvasElement }
export function visualPanel(
  body: HTMLElement,
  t: Translate,
  send: (r: DeskRequest) => Promise<DeskResult | undefined>,
  baseline: Baseline | undefined,
  remember: (base: Baseline) => void,
) {
  const url = field('http://localhost:3000', baseline?.url ?? '', false, 2048)
  const tolerance = field(t('Tolerancia RGB', 'RGB threshold'), '12') as HTMLInputElement
  tolerance.type = 'number'
  tolerance.min = '0'
  tolerance.max = '255'
  const status = hint('')
  const view = element('div', 'desk-body')
  const take = button(t('Guardar referencia', 'Set baseline'), () => void capture(true))
  const compare = button(t('Comparar', 'Compare'), () => void capture(false), 'primary')
  compare.disabled = !baseline
  body.append(
    hint(
      t(
        'Captura local sin pérdida · 1200 × 750 · La referencia dura esta sesión.',
        'Lossless local capture · 1200 × 750 · Baseline lasts this session.',
      ),
    ),
    row(url, take, compare),
    row(t('Tolerancia por canal', 'Channel threshold'), tolerance),
    status,
    view,
  )
  const show = (label: string, canvas: HTMLCanvasElement) => card(element('strong', '', label), canvas)
  if (baseline) view.append(show(t('Antes', 'Before'), baseline.canvas))
  async function capture(first: boolean) {
    const target = url.value.trim()
    if (!first && baseline?.url !== target) {
      status.textContent = t('Usa la misma URL para comparar.', 'Compare the same URL.')
      return
    }
    take.disabled = compare.disabled = true
    status.textContent = t('Capturando…', 'Capturing…')
    try {
      const r = await send({ action: 'preview', url: target, lossless: true })
      if (!r?.image) throw Error()
      const img = await createImageBitmap(
        new Blob([Uint8Array.from(atob(r.image), (c) => c.charCodeAt(0))], { type: 'image/png' }),
      )
      const canvas = element('canvas')
      canvas.width = img.width
      canvas.height = img.height
      canvas.getContext('2d')!.drawImage(img, 0, 0)
      img.close()
      if (first || !baseline) {
        tolerance.onchange = null
        status.classList.remove('danger')
        baseline = { url: target, canvas }
        remember(baseline)
        status.textContent = t('Referencia guardada', 'Baseline saved')
        view.replaceChildren(show(t('Antes', 'Before'), canvas))
        return
      }
      const old = baseline.canvas
      const w = canvas.width,
        h = canvas.height
      const data = (c: HTMLCanvasElement) => c.getContext('2d')!.getImageData(0, 0, w, h).data
      if (old.width !== w || old.height !== h) throw Error('Dimensions changed')
      const before = data(old),
        after = data(canvas)
      const mask = element('canvas')
      mask.width = w
      mask.height = h
      const render = () => {
        const { diff, count } = pixels(
          before,
          after,
          Math.min(255, Math.max(0, Number(tolerance.value) || 0)),
        )
        mask.getContext('2d')!.putImageData(new ImageData(diff, w, h), 0, 0)
        status.textContent =
          count +
          ' ' +
          t('píxeles distintos', 'changed pixels') +
          ' · ' +
          ((100 * count) / (w * h)).toFixed(3) +
          '%'
        status.classList.toggle('danger', !!count)
      }
      tolerance.onchange = render
      render()
      view.replaceChildren(
        element(
          'div',
          'studio-pair',
          show(t('Antes', 'Before'), old),
          show(t('Después', 'After'), canvas),
        ),
        show(t('Diferencias', 'Differences'), mask),
      )
    } catch {
      status.textContent = t(
        'Revisa la URL local, el puerto y la disponibilidad del navegador.',
        'Check local URL, port and browser availability.',
      )
    } finally {
      take.disabled = false
      compare.disabled = !baseline
    }
  }
}
