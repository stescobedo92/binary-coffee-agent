import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { z } from 'zod'

// Opting into a model provider must not activate previously excluded MCP servers.
const allowed = (id: string) => !/(?:^|[^a-z0-9])(?:x[._-]?ai|grok(?:[0-9]+)?)(?:$|[^a-z0-9])/i.test(id)

const strings = z.record(z.string(), z.string())
const server = z.object({
  type: z.enum(['stdio', 'local', 'remote', 'http', 'sse']).optional(),
  command: z.union([z.string().min(1), z.array(z.string()).min(1)]).optional(),
  args: z.array(z.string()).optional(),
  cwd: z.string().optional(),
  environment: strings.optional(),
  env: strings.optional(),
  url: z.string().optional(),
  headers: strings.optional(),
  oauth: z.union([z.literal(false), z.record(z.string(), z.unknown())]).optional(),
  identity: z.string().optional(),
  disabled: z.boolean().optional(),
  enabled: z.boolean().optional(),
  timeout: z
    .union([
      z.number().int().positive(),
      z.object({
        startup: z.number().int().positive().optional(),
        catalog: z.number().int().positive().optional(),
        execution: z.number().int().positive().optional(),
      }),
    ])
    .optional(),
  protocol: z.enum(['legacy', 'auto', '2026-07-28']).optional(),
  pool: z.boolean().optional(),
  codemode: z.boolean().optional(),
})

function normalize(raw: unknown) {
  const parsed = server.safeParse(raw)
  if (!parsed.success) return
  const s = parsed.data
  const common = {
    disabled: !!s.disabled || s.enabled === false,
    timeout: typeof s.timeout === 'number' ? { execution: s.timeout } : s.timeout,
    // Publish tools to the regular agent tool list, also on models without Code Mode.
    codemode: s.codemode ?? false,
    protocol: s.protocol,
    pool: s.pool,
  }
  if (s.url && !s.command && s.type !== 'local' && s.type !== 'stdio') {
    const url = URL.parse(s.url)
    if (!url || !['http:', 'https:'].includes(url.protocol) || !allowed(url.hostname)) return
    return {
      ...common,
      type: 'remote',
      url: s.url,
      headers: s.headers,
      oauth: s.oauth,
      identity: s.identity,
    }
  }
  if (!s.command || s.url || (s.type && !['local', 'stdio'].includes(s.type))) return
  const command = typeof s.command === 'string' ? [s.command] : s.command
  if (!command[0]?.trim()) return
  return {
    ...common,
    type: 'local',
    command: [...command, ...(s.args ?? [])],
    cwd: s.cwd,
    environment: s.environment ?? s.env,
  }
}

export function mcpServers(value: unknown) {
  const object = z.record(z.string(), z.unknown())
  const root = object.parse(value)
  const mcp = object.parse(root.mcp ?? root.mcpServers ?? root.servers ?? {})
  const entries = object.parse(mcp.servers ?? mcp)
  const result = new Map<string, NonNullable<ReturnType<typeof normalize>>>()
  for (const [name, raw] of Object.entries(entries)) {
    if (
      !/^[a-zA-Z0-9_.-]{1,128}$/.test(name) ||
      ['__proto__', 'constructor', 'prototype'].includes(name) ||
      !allowed(name)
    )
      continue
    const config = normalize(raw)
    if (config) result.set(name, config)
  }
  return Object.fromEntries(result)
}

// Enrich only the personal, official Context7 endpoint. Never forward
// a personal grant to a URL supplied by a project or to a local command.
export async function context7Access(servers: ReturnType<typeof mcpServers>) {
  const s = servers.context7
  if (
    !s ||
    s.disabled ||
    !('url' in s) ||
    !['https://mcp.context7.com/mcp', 'https://mcp.context7.com/mcp/oauth'].includes(s.url)
  )
    return
  const names = Object.keys(s.headers ?? {})
  const keyName = names.find((name) => name.toLowerCase() === 'context7_api_key')
  const key = keyName && s.headers?.[keyName]
  if (
    names.some((name) => name.toLowerCase() === 'authorization') ||
    (key && key !== '{env:CONTEXT7_API_KEY}')
  )
    return
  if (key && process.env.CONTEXT7_API_KEY?.trim()) {
    s.headers = { ...s.headers, [keyName!]: process.env.CONTEXT7_API_KEY.trim() }
    return
  }
  const { context7Token, context7Url } = await import('./context7')
  const token = await context7Token()
  if (!token) return
  s.url = context7Url
  s.oauth = false
  s.headers = { ...s.headers, Authorization: 'Bearer ' + token }
  if (keyName) delete s.headers[keyName]
}

// Personal files are read in place. Only server definitions enter the SDK,
// never another CLI's plugins, model settings or account configuration.
export async function loadMcp(home: string, personal?: string, trustedRoot?: string) {
  const projectFile = trustedRoot ? join(trustedRoot, '.mcp.json') : undefined
  const paths = new Set([
    ...(personal ? [join(personal, 'opencode.json'), join(personal, 'opencode.jsonc')] : []),
    ...(personal ? [join(homedir(), '.bncf', 'mcp.json'), join(homedir(), '.bncf', 'mcp.jsonc')] : []),
    join(home, 'mcp.json'),
    join(home, 'mcp.jsonc'),
    ...(projectFile ? [projectFile] : []),
  ])
  const servers: ReturnType<typeof mcpServers> = {}
  const failed: string[] = []
  let personalContext7 = false
  for (const path of paths) {
    try {
      const content = await readFile(path, 'utf8')
      const parsed = mcpServers(Bun.JSONC.parse(content.replace(/^\uFEFF/, '')))
      if (parsed.context7) personalContext7 = !!personal && path !== projectFile
      Object.assign(servers, parsed)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') failed.push(path)
    }
  }
  if (personalContext7) await context7Access(servers).catch(() => failed.push('bncf login context7'))
  return { servers, failed }
}
