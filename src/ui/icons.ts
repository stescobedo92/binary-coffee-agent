import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'

const root = join(import.meta.dir, '..', '..')
export const brand = readFileSync(join(root, 'assets', 'binarycoffee.png'))
const dotted = new Map<number, string>()

// Each terminal cell is a two-by-four dot grid. Use the same logo alpha
// as the graphical view so the mark needs no font or graphics protocol.
export function dottedBrand(rows: number) {
  const cached = dotted.get(rows)
  if (cached) return cached
  const cols = Math.round(rows * 2.2)
  const width = cols * 2
  const height = rows * 4
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' +
    width +
    '" height="' +
    height +
    '"><image width="100%" height="100%" preserveAspectRatio="none" xlink:href="data:image/png;base64,' +
    brand.toString('base64') +
    '"/></svg>'
  const pixels = new Resvg(svg, { font: { loadSystemFonts: false } }).render().pixels
  const bits = [1, 8, 2, 16, 4, 32, 64, 128]
  const lines = []
  for (let y = 0; y < height; y += 4) {
    let line = ''
    for (let x = 0; x < width; x += 2) {
      let dots = 0
      for (const [n, bit] of bits.entries()) {
        const i = (y + (n >> 1)) * width + x + (n & 1)
        if (pixels[i * 4 + 3]! >= 64) dots |= bit
      }
      line += String.fromCharCode(0x2800 + dots)
    }
    lines.push(line)
  }
  const result = lines.join('\n')
  dotted.set(rows, result)
  return result
}
const iconRoot = join(root, 'node_modules', '@lobehub', 'icons-static-svg', 'icons')
const symbols = new Map(
  Array.from(
    readFileSync(join(root, 'src', 'web', 'index.html'), 'utf8').matchAll(
      /<symbol id="([^"]+)"[^>]*>([\s\S]*?)<\/symbol>/g,
    ),
    (match) => ['ui-' + match[1], match[2]!],
  ),
)
const cache = new Map<string, Buffer>()

export function iconSource(id: string, light = false) {
  if (!/^[a-z0-9-]{1,50}$/.test(id)) return
  const path = ['-color', ''].map((end) => join(iconRoot, id + end + '.svg')).find((f) => existsSync(f))
  if (!path) return
  return readFileSync(path, 'utf8').replaceAll('currentColor', light ? '#121514' : '#f6f6f6')
}

// SVG is rasterized once per provider and theme. Only installed artwork reaches the renderer.
export function pixels(id: string, light = false, frame = 0) {
  const key = [id, light, frame].join(':')
  if (cache.has(key)) return cache.get(key)!
  let svg = iconSource(id, light)
  const symbol = symbols.get(id)
  if (symbol) {
    const color = id === 'ui-shield' ? (light ? '#0a9240' : '#01cd6a') : light ? '#53665b' : '#acb7b1'
    svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="' +
      color +
      '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      symbol +
      '</svg>'
  }
  if (id === 'brand') {
    const y = [5, 3, 1, 0][frame]!
    const opacity = [0.35, 0.9, 0.6, 0.2][frame]!
    svg =
      '<svg width="128" height="144" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' +
      '<mask id="alpha" mask-type="alpha"><image y="16" width="128" height="128" xlink:href="data:image/png;base64,' +
      brand.toString('base64') +
      '"/></mask><rect width="128" height="144" fill="#01cd6a" mask="url(#alpha)"/>' +
      '<path d="M60 18 q-8 -5 0 -12 M72 14 q-6 -5 1 -11" transform="translate(0 ' +
      y +
      ')" opacity="' +
      opacity +
      '" fill="none" stroke="#01cd6a" stroke-width="5"/></svg>'
  }
  if (!svg)
    svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2 21 7v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10" stroke="#01cd6a" fill="none" stroke-width="2"/></svg>'
  const result = Buffer.from(
    new Resvg(svg, { fitTo: { mode: 'width', value: 96 }, font: { loadSystemFonts: false } })
      .render()
      .asPng(),
  )
  cache.set(key, result)
  return result
}
