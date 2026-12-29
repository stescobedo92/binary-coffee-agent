import { join } from 'node:path'
import { brand, iconSource } from '../src/ui/icons'
import { unknownIcon } from '../src/web/server'
import { DemoEngine } from '../src/engines/demo'

const dir = join(import.meta.dir, '..', 'src', 'web')
const icons: Record<string, string[]> = {}
await new DemoEngine().open((event) => {
  if (event.type !== 'catalog') return
  for (const model of event.catalog.models) {
    icons[model.icon] = [false, true].map(
      (light) =>
        'data:image/svg+xml;base64,' +
        Buffer.from(iconSource(model.icon, light) ?? unknownIcon).toString('base64'),
    )
  }
})
const png = 'data:image/png;base64,' + brand.toString('base64')
const style = (await Bun.file(join(dir, 'app.css')).text()).replaceAll('/brand.png', png)
const build = await Bun.build({ entrypoints: [join(dir, 'client.ts')], target: 'browser', minify: true })
if (!build.success) throw Error(build.logs.map((log) => log.message).join('\n'))
const code = await build.outputs[0]!.text()
const html = (await Bun.file(join(dir, 'index.html')).text())
  .replace(/<link[^>]*xterm\.css[^>]*>/, '')
  .replace(/<link[^>]*app\.css[^>]*>/, '<style>' + style + '</style>')
  .replaceAll('/brand.png', png)
  .replace(/<script[^>]*app\.js[^>]*><\/script>/, '')
  .replace(
    '<head>',
    `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">`,
  )
  .replace(
    '</body>',
    () =>
      '<script id="demo-icons" type="application/json">' +
      JSON.stringify(icons) +
      '</script><script type="module">' +
      code.replaceAll('</script', '<\\/script') +
      '</script></body>',
  )
await Bun.write('dist/bncf.html', html)
console.log('dist/bncf.html')
