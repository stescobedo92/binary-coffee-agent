import { createInterface } from 'node:readline/promises'
import { allowed, safeText, type Language } from '../core/engine'
import { listIntegrations } from './accounts'
import { host } from './opencode'
import { authorizationUrl, openAuthorization } from './browser'

// The standalone login command works without opening the interactive UI.
export async function login(directory: string, language: Language, provider?: string, method?: string) {
  const t = (es: string, en: string) => (language === 'es' ? es : en)
  if (provider === 'context7' && !method) {
    const { loginContext7 } = await import('./context7')
    return loginContext7(language === 'es')
  }
  if (provider === 'chatgpt' && !method) {
    provider = 'openai'
    method = 'chatgpt-token-sharing'
  }
  const sdk = await host({ directory })
  const location = { directory }
  try {
    const integrations = await listIntegrations(sdk, location, AbortSignal.timeout(5000))
    const visible = integrations.filter((x) => allowed(x.id, x.name) && (!provider || x.id === provider))
    if (!visible.length) throw Error(t('Proveedor no disponible', 'Provider unavailable'))
    if (!provider || !method) {
      for (const i of visible) {
        const methods = i.methods.flatMap((m) => {
          if (m.type === 'oauth' && !m.form) return [m.label + ' → bncf login ' + i.id + ' ' + m.id]
          if (m.type === 'env') return m.names
          return []
        })
        if (methods.length) console.log(safeText(i.id + ' · ' + methods.join(' · ')))
      }
      return
    }
    const selected = visible[0]!.methods.find((m) => m.type === 'oauth' && m.id === method && !m.form)
    if (!selected) throw Error(t('Método no disponible', 'Method unavailable'))
    const api = sdk.integration.oauth
    const { data } = await api.connect({ location, integrationID: provider, methodID: method })
    const args = { location, integrationID: provider, attemptID: data.attemptID }
    try {
      const url = authorizationUrl(data.url)
      if (!url) throw Error('HTTPS required')
      const launched = await openAuthorization(url)
      console.log(safeText(data.instructions))
      if (!launched)
        console.error(t('Abre el enlace en tu navegador.', 'Open the link in your browser.'), url)
      else console.log(t('Autorización enviada al navegador.', 'Authorization sent to your browser.'))
      if (data.mode === 'code') {
        const rl = createInterface({ input: process.stdin, output: process.stdout })
        try {
          const code = await rl.question(t('Código > ', 'Code > '))
          await api.complete({ ...args, code: code.trim() })
        } finally {
          rl.close()
        }
      } else {
        while (true) {
          await Bun.sleep(1250)
          const { data: status } = await api.status(args)
          if (status.status === 'complete') break
          if (status.status !== 'pending' || Date.now() > data.time.expires)
            throw Error(t('Acceso cancelado o caducado', 'Login failed or expired'))
        }
      }
      console.log(t('Conectado', 'Connected'))
    } catch (err) {
      await api.cancel(args).catch(() => {})
      throw err
    }
  } finally {
    await sdk.close()
  }
}
