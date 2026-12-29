import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { openAuthorization } from './browser'

export const context7Url = 'https://mcp.context7.com/mcp/oauth'
const credential = { service: 'dev.binarycoffee.bncf', name: 'context7' }
type Grant = {
  client: OAuthClientInformationMixed
  tokens: OAuthTokens
  expires: number
  redirect: string
}
const allowedOrigins = new Set([
  'https://mcp.context7.com',
  'https://clerk.context7.com',
  'https://context7.com',
])

const options = {
  serverUrl: context7Url,
  resourceMetadataUrl: new URL(
    'https://mcp.context7.com/.well-known/oauth-protected-resource/mcp/oauth',
  ),
  fetchFn: async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (!allowedOrigins.has(url.origin)) throw Error('Unexpected Context7 endpoint')
    return fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) })
  },
}

function provider(redirectUrl: string, previous?: Grant, state?: string): OAuthClientProvider {
  let client = previous?.client
  let tokens = previous?.tokens
  let verifier = ''
  return {
    redirectUrl,
    clientMetadata: {
      client_name: 'Binary Coffee CLI',
      redirect_uris: [redirectUrl],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    },
    state: () => state ?? '',
    clientInformation: () => client,
    saveClientInformation(info) {
      client = info
    },
    tokens: () => tokens,
    async saveTokens(value) {
      if (!client) throw Error('Missing client')
      const grant: Grant = {
        client,
        tokens: value,
        redirect: redirectUrl,
        expires: Date.now() + (value.expires_in ?? 3600) * 1000,
      }
      await Bun.secrets.set({ ...credential, value: JSON.stringify(grant), persist: 'local' })
      tokens = value
    },
    saveCodeVerifier(value) {
      verifier = value
    },
    codeVerifier: () => verifier,
    async redirectToAuthorization(url) {
      if (!state || !allowedOrigins.has(url.origin) || !(await openAuthorization(url.href)))
        throw Error('Context7 authorization required')
    },
  }
}

// Only an explicit login can launch a browser. Discovery can refresh an
// existing grant but never asks for credentials or writes them to a project.
export async function context7Token() {
  const saved = await Bun.secrets.get(credential)
  if (!saved) return
  const grant = JSON.parse(saved) as Grant
  if (grant.expires > Date.now() + 60000) return grant.tokens.access_token
  if (!grant.tokens.refresh_token) throw Error('bncf login context7')
  const client = provider(grant.redirect, grant)
  if ((await auth(client, options)) !== 'AUTHORIZED') throw Error('bncf login context7')
  return (await client.tokens())?.access_token
}

export async function loginContext7(es: boolean) {
  const state = crypto.randomUUID()
  const callback = Promise.withResolvers<string>()
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request, host) {
      const url = new URL(request.url)
      if (
        request.method !== 'GET' ||
        request.headers.get('host') !== host.url.host ||
        url.pathname !== '/callback' ||
        url.searchParams.get('state') !== state
      )
        return new Response(null, { status: 400 })
      callback.resolve(url.searchParams.get('code') ?? '')
      return new Response(
        es
          ? 'Vuelve a Binary Coffee para comprobar el acceso. Puedes cerrar esta pestaña.'
          : 'Return to Binary Coffee to check the connection. You can close this tab.',
        {
          headers: {
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
            'Content-Type': 'text/plain; charset=utf-8',
          },
        },
      )
    },
  })
  const timer = setTimeout(() => callback.resolve(''), 300000)
  let phase = 'discovery'
  try {
    const client = provider(new URL('/callback', server.url).href, undefined, state)
    if ((await auth(client, options)) !== 'REDIRECT') throw Error()
    console.log(es ? 'Autoriza Context7 en el navegador.' : 'Authorize Context7 in your browser.')
    phase = 'consent'
    const code = await callback.promise
    if (!code) throw Error()
    phase = 'authorization'
    if ((await auth(client, { ...options, authorizationCode: code })) !== 'AUTHORIZED') throw Error()
    console.log(es ? 'Context7 conectado.' : 'Context7 connected.')
  } catch {
    throw Error(
      'Context7 · ' +
        phase +
        ' · ' +
        (es ? 'No se pudo completar el acceso.' : 'Sign-in could not be completed.'),
    )
  } finally {
    clearTimeout(timer)
    await server.stop(true)
  }
}
