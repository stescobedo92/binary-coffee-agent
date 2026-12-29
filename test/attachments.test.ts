import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Workspace } from '../src/core/workspace'
import { DemoEngine, demoModel } from '../src/engines/demo'
import { ProjectStore } from '../src/storage/sqlite'
import { serve, validAction } from '../src/web/server'
import { pastedImage } from '../src/ui/clipboard'

const logo = pastedImage(
  'image/png',
  await Bun.file(join(import.meta.dir, '../assets/binarycoffee.png')).bytes(),
)!

test('drafts, paused queues and past images survive restart only in the correct tab', async () => {
  const temp = resolve('node_modules', '.temp')
  mkdirSync(temp, { recursive: true })
  const home = mkdtempSync(join(temp, 'pictures-'))
  const start = () =>
    new Workspace(
      new DemoEngine(),
      { workspace: home, branch: '' },
      'en',
      demoModel,
      new ProjectStore(home, 'Demo', home),
    )
  let app = start()
  try {
    await app.start()
    await app.dispatch({ type: 'send', text: 'First' })
    await app.dispatch({ type: 'attach', uri: logo })
    const first = app.state.images[0]!
    expect(first.width).toBe(128)
    await app.dispatch({ type: 'send', text: 'Stale action' })
    expect(app.state.queued).toHaveLength(0)
    await app.dispatch({ type: 'send', text: '', imageIDs: [first.id] })
    expect(app.state.queued[0]?.text).toBe('[Image 1]')
    await app.dispatch({ type: 'attach', uri: logo })
    const draft = app.state.images[0]!
    expect(draft.id).not.toBe(first.id)
    expect(JSON.stringify(app.state)).not.toContain('base64')
    await app.dispatch({ type: 'new' })
    expect(app.image(first.id)).toBeUndefined()
    expect(app.state.images).toHaveLength(0)
    await app.close()
    app = start()
    await app.start()
    await app.dispatch({ type: 'select', id: '1' })
    expect(app.state.queuePaused).toBe(true)
    expect(app.image(draft.id)).toStartWith('data:image/png;base64,')
    await app.dispatch({ type: 'resumeQueue' })
    expect(app.state.history.at(-1)?.images).toEqual([first])
    expect(app.state.images).toEqual([draft])
    await app.dispatch({ type: 'detach', id: draft.id })
    expect(app.image(draft.id)).toBeUndefined()
    expect(app.image(first.id)).toStartWith('data:image/png;base64,')
    await app.dispatch({ type: 'cancel' })
    await app.dispatch({ type: 'delete', id: '1', confirmed: true })
    const store = new ProjectStore(home, 'Demo', home)
    try {
      expect(store.image('1', first.id)).toBeUndefined()
    } finally {
      store.close()
    }
  } finally {
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('only validated images can be previewed with session-scoped authorization', async () => {
  const app = new Workspace(new DemoEngine(), { workspace: 'test', branch: '' }, 'en', demoModel)
  await app.start()
  const server = await serve(app, [], false)
  try {
    for (const uri of [
      'file:///missing.png',
      'https://example.com/remote.png',
      'data:image/svg+xml;base64,PHN2Zz4=',
    ])
      expect(validAction({ type: 'attach', uri })).toBe(false)
    await app.dispatch({ type: 'attach', uri: 'data:image/png;base64,Zm9v' })
    expect(app.state.images.length).toBe(0)
    expect(app.state.imageError).toBeDefined()
    await app.dispatch({ type: 'attach', uri: logo })
    const [image] = app.state.images
    const url = new URL(server.url)
    const path = url.origin + '/image/' + image!.id
    const headers = { authorization: 'Bearer ' + url.hash.slice(1), 'x-bncf-session': '1' }
    expect((await fetch(path)).status).toBe(403)
    expect((await fetch(path, { headers })).headers.get('content-type')).toBe('image/png')
    app.state.model!.vision = false
    await app.dispatch({ type: 'send', text: 'look', imageIDs: [image!.id] })
    expect(app.state.history.length).toBe(0)
    expect(app.state.images).toHaveLength(1)
    await app.dispatch({ type: 'new' })
    expect((await fetch(path, { headers })).status).toBe(403)
  } finally {
    server.stop()
    await app.close()
  }
})
