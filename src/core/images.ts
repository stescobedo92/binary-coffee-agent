// Only references travel with the live transcript. Pixel data is read on
// demand for previews and when the corresponding turn reaches the engine.
export type ImageRef = { id: string; width: number; height: number; bytes: number }
export const imageLimit = 8
export const maxImageInput = 12 * 1024 * 1024
export const maxImageTotal = 16 * 1024 * 1024
export const imageLabel = (index: number) => '[Image ' + (index + 1) + ']'

export function imageInput(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= (maxImageInput * 4) / 3 + 32 &&
    /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  )
}

export async function prepareImage(uri: string) {
  if (!imageInput(uri)) throw Error('Invalid image')
  // The standalone HTML demo has no filesystem or Bun runtime.
  if (typeof Bun === 'undefined') {
    const bytes = Uint8Array.from(atob(uri.split(',')[1]!), (c) => c.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes]))
    const { width, height } = bitmap
    bitmap.close()
    if (width * height > 32000000) throw Error('Image too large')
    return { uri, width, height, bytes: bytes.length }
  }
  const data = Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64')
  const source = new Bun.Image(data, { maxPixels: 32000000 })
  const { format } = await source.metadata()
  if (!['png', 'jpeg', 'webp'].includes(format)) throw Error('Invalid format')
  // Decode and re-encode to drop metadata. Keep screenshots lossless when
  // possible and bound memory and upload cost for very large photos.
  source.resize(2560, 2560, { fit: 'inside', withoutEnlargement: true })
  let png = format === 'png'
  let bytes = await (png ? source.png() : source.jpeg({ quality: 91 })).buffer()
  if (bytes.length > 4 * 1024 * 1024) {
    bytes = await new Bun.Image(bytes).jpeg({ quality: 87 }).buffer()
    png = false
  }
  if (bytes.length > 5 * 1024 * 1024) throw Error('Image too large')
  const { width, height } = await new Bun.Image(bytes).metadata()
  return {
    uri: 'data:image/' + (png ? 'png' : 'jpeg') + ';base64,' + bytes.toString('base64'),
    width,
    height,
    bytes: bytes.length,
  }
}

export class SessionImages {
  readonly pending = new Map<string, string | null>()
  load?: (id: string) => string | undefined
  get(id: string) {
    return this.pending.has(id) ? (this.pending.get(id) ?? undefined) : this.load?.(id)
  }
  add({ uri, ...size }: Awaited<ReturnType<typeof prepareImage>>): ImageRef {
    const id = crypto.randomUUID()
    this.pending.set(id, uri)
    return { id, ...size }
  }
  remove(ref: ImageRef) {
    if (this.load) this.pending.set(ref.id, null)
    else this.pending.delete(ref.id)
  }
}
