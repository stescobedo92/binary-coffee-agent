import { imageInput, imageLabel, imageLimit, maxImageInput, type ImageRef } from '../core/images'
import type { TabAction, ViewState } from '../core/workspace'

type Translate = (es: string, en: string) => string
type Source = Blob | string
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

function read(file: Source): Promise<string> {
  if (typeof file === 'string') return Promise.resolve(file)
  if (file.size > maxImageInput || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    return Promise.reject(Error('Invalid type or size'))
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reader.onabort = () => reject(Error('Image unavailable'))
    reader.readAsDataURL(file)
  })
}

function size(ref: ImageRef) {
  const bytes =
    ref.bytes < 1048576 ? Math.ceil(ref.bytes / 1024) + ' KB' : (ref.bytes / 1048576).toFixed(1) + ' MB'
  return ref.width + ' × ' + ref.height + ' · ' + bytes
}

// Keep image bytes out of the transcript, polling responses and the DOM.
// The authenticated preview endpoint serves a single image on demand.
export function attachments(
  state: () => ViewState,
  t: Translate,
  sync: (action: TabAction) => Promise<void>,
  image: (session: string, id: string) => Promise<Blob>,
  notify: (text: string, ok: boolean) => void,
) {
  const editor = get<HTMLTextAreaElement>('prompt')
  const composer = editor.closest('.composer')!
  const tray = get('attachments')
  const viewer = get<HTMLDialogElement>('imageViewer')
  const zoom = get<HTMLImageElement>('zoomImage')
  const bridge = (window as Window & { pasteCoffee?: () => Promise<string | undefined> }).pasteCoffee
  const available = () =>
    state() && !state().startup && !editor.disabled && !document.querySelector('dialog[open]')
  const focus = () => editor.focus({ preventScroll: true })
  const unavailable = () => notify(t('No se pudo abrir la imagen.', 'Could not open image.'), false)
  const pending = new Map<string, Promise<boolean>>()
  let lastKey = ''
  let tab = ''

  function enqueue(load: () => Promise<Source[]>) {
    if (!available()) return
    const active = state().active
    // Capture immediately. Two rapid pastes may represent different clipboards.
    const captured = load().catch(() => undefined)
    const operation = (pending.get(active) ?? Promise.resolve(true))
      .then(async (success) => {
        const sources = await captured
        if (!sources) return false
        if (!sources.length) {
          notify(t('Copia una imagen y pulsa Alt+V.', 'Copy an image and press Alt+V.'), false)
          return false
        }
        for (const source of sources) {
          if (active !== state().active) return false
          if (state().images.length >= imageLimit) {
            notify(t('Máximo 8 imágenes por mensaje.', 'Up to 8 images per message.'), false)
            return false
          }
          const uri = await read(source)
          if (!imageInput(uri)) throw Error('Invalid image')
          if (active !== state().active) return false
          const count = state().images.length
          await sync({ type: 'attach', uri })
          if (active !== state().active) return false
          if (state().imageError || state().images.length <= count) {
            if (state().imageError) notify(state().imageError!, false)
            return false
          }
          tray.scrollLeft = tray.scrollWidth
        }
        return success
      })
      .catch(() => {
        notify(
          t('Pega una imagen PNG, JPEG o WebP de hasta 12 MB.', 'Paste PNG, JPEG or WebP up to 12 MB.'),
          false,
        )
        return false
      })
      .finally(() => {
        if (pending.get(active) === operation) pending.delete(active)
        draw()
      })
    pending.set(active, operation)
    draw()
    focus()
  }

  function paste() {
    enqueue(async () => {
      if (bridge) {
        const src = await bridge()
        return src ? [src] : []
      }
      const files: Blob[] = []
      try {
        for (const item of await navigator.clipboard.read()) {
          const type = item.types.find((m) => ['image/png', 'image/jpeg', 'image/webp'].includes(m))
          if (type) files.push(await item.getType(type))
        }
      } catch {
        notify(t('Usa Ctrl+V o arrastra la imagen.', 'Use Ctrl+V or drop the image.'), false)
        throw Error('Clipboard denied')
      }
      return files
    })
  }
  get('pasteImage').onclick = paste
  editor.addEventListener('paste', (event) => {
    const files = Array.from(event.clipboardData?.files ?? [])
    if (!files.length) return
    event.preventDefault()
    enqueue(async () => files)
  })
  document.addEventListener('bncf-image', (event) => {
    const data = (event as CustomEvent<unknown>).detail
    if (typeof data === 'string' && editor === document.activeElement) enqueue(async () => [data])
  })
  document.addEventListener('dragover', (event) => {
    if (!event.dataTransfer?.types.includes('Files')) return
    event.preventDefault()
    if (available()) composer.classList.add('dropping')
  })
  document.addEventListener('dragleave', (event) => {
    if (!event.relatedTarget) composer.classList.remove('dropping')
  })
  document.addEventListener('drop', (event) => {
    composer.classList.remove('dropping')
    if (!event.dataTransfer?.types.includes('Files')) return
    event.preventDefault()
    const files = Array.from(event.dataTransfer.files)
    enqueue(async () => files)
  })

  async function render(img: HTMLImageElement, ref: ImageRef) {
    const active = state().active
    img.dataset.id = ref.id
    img.removeAttribute('src')
    try {
      const blob = await image(active, ref.id)
      if (state().active !== active || img.dataset.id !== ref.id || !img.isConnected) return
      const url = URL.createObjectURL(blob)
      img.src = url
      try {
        await img.decode()
      } finally {
        URL.revokeObjectURL(url)
      }
    } catch {
      if (img === zoom && img.dataset.id === ref.id) unavailable()
    }
  }
  function preview(refs: ImageRef[], i: number) {
    const ref = refs[i]!
    get('imageTitle').textContent = imageLabel(i) + '  ·  ' + size(ref)
    zoom.classList.remove('actual')
    zoom.alt = imageLabel(i)
    const previous = get('prevImage'),
      next = get('nextImage')
    previous.hidden = next.hidden = refs.length < 2
    previous.onclick = () => preview(refs, (i + refs.length - 1) % refs.length)
    next.onclick = () => preview(refs, (i + 1) % refs.length)
    if (!viewer.open) viewer.showModal()
    void render(zoom, ref)
  }
  get('closeImage').onclick = () => viewer.close()
  zoom.onclick = () => zoom.classList.toggle('actual')
  viewer.onclick = (e) => {
    if (e.target === viewer) viewer.close()
  }
  viewer.onclose = () => {
    zoom.removeAttribute('src')
    delete zoom.dataset.id
    focus()
  }

  function label(refs: ImageRef[], i: number) {
    const open = document.createElement('button')
    open.className = 'image-label'
    open.title = t('Vista previa', 'Preview') + ' · ' + size(refs[i]!)
    open.textContent = imageLabel(i)
    open.onclick = () => preview(refs, i)
    return open
  }
  function remove(id: string) {
    void sync({ type: 'detach', id })
    focus()
  }
  function draw() {
    const s = state()
    if (s.active !== tab && viewer.open) viewer.close()
    tab = s.active
    const loading = pending.has(tab)
    const key = [s.active, s.lang, ...s.images.map((ref) => ref.id), loading].join('/')
    if (lastKey === key) return
    lastKey = key
    tray.hidden = !s.images.length && !loading
    const chips = new Map(
      Array.from(tray.querySelectorAll<HTMLElement>('.image-chip'), (chip) => [chip.dataset.id, chip]),
    )
    const elements: HTMLElement[] = s.images.map((ref, i) => {
      const chip = chips.get(ref.id) ?? document.createElement('div')
      chip.className = 'image-chip'
      chip.dataset.id = ref.id
      const img = chip.querySelector('img') ?? document.createElement('img')
      img.alt = ''
      const open = label(s.images, i)
      const text = document.createElement('span')
      text.textContent = open.textContent
      const dimensions = document.createElement('small')
      dimensions.textContent = size(ref)
      text.append(dimensions)
      open.replaceChildren(img, text)
      const close = document.createElement('button')
      close.textContent = '×'
      close.title = t('Quitar ', 'Remove ') + imageLabel(i)
      close.setAttribute('aria-label', close.title)
      close.className = 'remove-image'
      close.onclick = () => remove(ref.id)
      chip.replaceChildren(open, close)
      if (!img.dataset.id) void render(img, ref)
      return chip
    })
    if (loading) {
      const text = document.createElement('small')
      text.textContent = t('Preparando imagen…', 'Preparing image…')
      elements.push(text)
    }
    tray.replaceChildren(...elements)
  }
  function keydown(e: KeyboardEvent) {
    if (viewer.open) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        get(e.key === 'ArrowLeft' ? 'prevImage' : 'nextImage').click()
      }
      return true
    }
    if (e.target !== editor || !available()) return false
    if (e.key.toLowerCase() === 'v' && (e.altKey || (bridge && e.ctrlKey))) {
      e.preventDefault()
      if (!e.repeat) paste()
      return true
    }
    if (e.key === 'Backspace' && !editor.value && state().images.length) {
      e.preventDefault()
      if (!e.repeat) remove(state().images.at(-1)!.id)
      return true
    }
    return false
  }
  return { draw, label, keydown, pending: () => pending.get(state().active) }
}
