import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { Layout, SavedSession, WorkspaceStore } from '../core/snapshot'
import { safeText, validID } from '../core/engine'
import { queueLimit } from '../core/session'
import { imageLimit } from '../core/images'
import { appHome, projectKey } from './project'
import { emptyOptions, type ProjectOptions } from '../core/project-tools'
import { loadPreferences, preferences } from './preferences'

const id = z.string().regex(/^[1-9]\d{0,14}$/)
const label = z.string().transform(safeText)
// Keep old projects readable without reactivating the retired Plan mode.
const savedMode = z
  .enum(['ask', 'plan', 'agent'])
  .transform((value) => (value === 'plan' ? ('ask' as const) : value))
const model = z
  .object({ id: label, provider: label, label, context: z.number().nonnegative(), icon: label })
  .refine((m) => validID(m.id) && validID(m.provider))
const task = z.object({
  program: label.optional(),
  localCheck: z.literal(true).optional(),
  id: label,
  name: label,
  status: z.enum(['running', 'done', 'failed']),
  server: label.optional(),
  detail: label.optional(),
  todoTitle: label.optional(),
  issue: z.enum(['quota', 'auth', 'rejected', 'timeout', 'access']).optional(),
  exitCode: z.number().int().optional(),
  elapsedMs: z.number().nonnegative().optional(),
  offset: z.number().int().nonnegative().optional(),
})
const file = z.object({ file: label, patch: label, additions: z.number(), deletions: z.number() })
const images = z
  .array(
    z.object({
      id: z.uuid(),
      width: z.int().positive(),
      height: z.int().positive(),
      bytes: z.int().positive(),
    }),
  )
  .max(imageLimit)
  .optional()
const turn = z.object({
  inherited: z.boolean().optional(),
  evaluation: z
    .object({
      version: label,
      decisions: z.array(z.object({ requirement: label, evidence: label })).max(40),
    })
    .optional(),
  interventions: z
    .array(
      z.object({
        id: z.uuid(),
        text: label,
        status: z.enum(['pending', 'delivered', 'unconfirmed']),
        offset: z.int().nonnegative().optional(),
        taskCount: z.int().nonnegative().optional(),
      }),
    )
    .optional(),
  prompt: label,
  images,
  effort: label.optional(),
  mode: savedMode.optional(),
  agent: label,
  model,
  text: label,
  tasks: z.array(task),
  timing: z
    .object({
      start: z.number(),
      since: z.number(),
      end: z.number().optional(),
      first: z.number().optional(),
      phase: z.enum(['engine', 'tools', 'waiting']),
      engine: z.number(),
      tools: z.number(),
      waiting: z.number(),
    })
    .optional(),
  changes: z.array(file).optional(),
  checkpoints: z
    .array(
      z.object({
        id: z.uuid(),
        file: label,
        before: z.string().nullable(),
        after: z.string(),
        undone: z.boolean().optional(),
        reviewed: z.boolean().optional(),
      }),
    )
    .optional(),
  elapsedMs: z.number().nonnegative().optional(),
  outputTokens: z.number().nonnegative().optional(),
  usage: z
    .object({
      input: z.number().nonnegative(),
      cached: z.number().nonnegative(),
      usd: z.number().nonnegative(),
    })
    .optional(),
  interrupted: z.boolean().optional(),
  notice: label.optional(),
  automatic: z.boolean().optional(),
})
const conversation = z.object({
  id,
  assignment: z
    .object({
      group: z.uuid(),
      role: z.enum(['implementation', 'tests', 'review', 'candidate', 'card', 'branch']),
      goal: label,
    })
    .optional(),
  tree: z
    .string()
    .regex(/^[a-f0-9]{12}$/)
    .optional(),
  unread: z.boolean(),
  updatedAt: z.number().int().nonnegative().optional(),
  reference: label.optional(),
  archives: z.array(label).optional(),
  summary: label.optional(),
  autoCompact: z.boolean().optional(),
  model: model.optional(),
  effort: label.optional(),
  agent: z.object({ id: label, name: label, description: label }).optional(),
  mode: savedMode,
  tokens: z.number().nonnegative(),
  history: z.array(turn),
  inverses: z.record(z.uuid(), z.string()).optional(),
  todos: z
    .array(
      z.object({ content: label, status: z.enum(['pending', 'in_progress', 'completed', 'cancelled']) }),
    )
    .optional(),
  changes: z.array(file).optional(),
  draft: label,
  images,
  queued: z
    .array(
      z.object({
        id: z.uuid(),
        text: z.string().max(64100).transform(safeText),
        images,
        skill: label.optional(),
      }),
    )
    .max(queueLimit)
    .optional(),
  interrupted: z.boolean(),
})
const layout = z.object({
  version: z.literal(1),
  open: z.array(id).min(1),
  active: id,
  lang: z.enum(['es', 'en']),
  langChosen: z.boolean().optional(),
})

// Help is non-interactive. Read only the last selection, without creating a
// database, opening a provider, loading project settings or reading secrets.
export function lastSelection(root: string, engine: string, home = appHome()) {
  const file = join(home, 'workspaces.sqlite')
  if (!existsSync(file)) return
  try {
    using db = new Database(file, { readonly: true })
    const row = db
      .query(
        `SELECT json_extract(c.data, '$.model.id') AS model,
        json_extract(c.data, '$.model.label') AS provider,
        COALESCE(json_extract(c.data, '$.effort'),json_extract(c.data, '$.model.defaultEffort')) AS effort,
        json_extract(c.data, '$.agent.name') AS agent
      FROM projects p JOIN conversations c ON c.scope=p.scope
        AND c.id=json_extract(p.layout, '$.active') WHERE p.scope=?`,
      )
      .get(JSON.stringify([projectKey(root), engine]))
    return z
      .object({
        model: label.nullish(),
        provider: label.nullish(),
        effort: label.nullish(),
        agent: label.nullish(),
      })
      .parse(row)
  } catch {
    // A missing, locked or incompatible profile must never prevent --help.
    return
  }
}

// The navigation order and updated conversations commit together. A tab switch
// never rewrites the histories of all the other tabs.
export class ProjectStore implements WorkspaceStore {
  private db: Database
  private scope: string
  private revision = 0
  constructor(root: string, engine: string, home = appHome()) {
    this.scope = JSON.stringify([projectKey(root), engine])
    mkdirSync(home, { recursive: true, mode: 0o700 })
    this.db = new Database(join(home, 'workspaces.sqlite'), { create: true, strict: true })
    this.db.exec(`
      PRAGMA busy_timeout = 2500;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS projects (
        scope TEXT PRIMARY KEY, revision INTEGER NOT NULL, layout TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS preferences (
        scope TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS conversations (
        scope TEXT NOT NULL, id INTEGER NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY(scope,id)
      );
      CREATE TABLE IF NOT EXISTS images (
        scope TEXT NOT NULL, session INTEGER NOT NULL, id TEXT NOT NULL, uri TEXT NOT NULL,
        PRIMARY KEY(scope,session,id)
      );
    `)
  }
  preferences() {
    const row = this.db
      .query<{ data: string }, [string]>('SELECT data FROM preferences WHERE scope=?')
      .get(this.scope)
    return row ? loadPreferences(JSON.parse(row.data)) : emptyOptions()
  }
  configure(input: ProjectOptions) {
    const options = preferences.parse(input)
    const next = { ...options, revision: options.revision + 1 }
    const updated =
      options.revision === 0
        ? this.db
            .query('INSERT OR IGNORE INTO preferences(scope,revision,data) VALUES (?,1,?)')
            .run(this.scope, JSON.stringify(next))
        : this.db
            .query('UPDATE preferences SET data=?,revision=? WHERE scope=? AND revision=?')
            .run(JSON.stringify(next), next.revision, this.scope, options.revision)
    if (!updated.changes) throw Error('Project settings changed')
    return next
  }
  load() {
    const db = this.db
    return db.transaction(() => {
      const row = db
        .query<{ revision: number; layout: string }, [string]>(
          'SELECT revision,layout FROM projects WHERE scope=?',
        )
        .get(this.scope)
      if (!row) return
      const saved = layout.parse(JSON.parse(row.layout))
      const sessions = db
        .query<{ id: number; data: string }, [string]>(
          'SELECT id,data FROM conversations WHERE scope=? ORDER BY id',
        )
        .all(this.scope)
        .map((r) => {
          const value = conversation.parse(JSON.parse(r.data))
          if (value.id !== String(r.id)) throw Error('Invalid session ID')
          return value
        })
      const ids = new Set(sessions.map((s) => s.id))
      if (
        new Set(saved.open).size !== saved.open.length ||
        !saved.open.includes(saved.active) ||
        saved.open.some((key) => !ids.has(key))
      )
        throw Error('Invalid tab layout')
      this.revision = row.revision
      return { ...saved, sessions }
    })()
  }
  image(session: string, id: string) {
    return this.db
      .query<{ uri: string }, [string, number, string]>(
        'SELECT uri FROM images WHERE scope=? AND session=? AND id=?',
      )
      .get(this.scope, Number(session), id)?.uri
  }
  save(state: Layout, changed: SavedSession[], removed?: string) {
    const db = this.db
    const data = changed.map(
      ({ imageUpdates, ...item }) => [Number(item.id), JSON.stringify(item), imageUpdates] as const,
    )
    const header = JSON.stringify(state)
    db.transaction(() => {
      // A second CLI cannot silently replace the newer layout of another process.
      const result =
        this.revision === 0
          ? db
              .query('INSERT OR IGNORE INTO projects(scope,revision,layout) VALUES (?,1,?)')
              .run(this.scope, header)
          : db
              .query('UPDATE projects SET layout=?,revision=revision+1 WHERE scope=? AND revision=?')
              .run(header, this.scope, this.revision)
      if (!result.changes)
        throw Error('Otra instancia actualizó este proyecto. El estado guardado se ha conservado.')
      const put = db.query(
        'INSERT INTO conversations(scope,id,data) VALUES (?,?,?) ON CONFLICT(scope,id) DO UPDATE SET data=excluded.data',
      )
      for (const [key, json, updates] of data) {
        put.run(this.scope, key, json)
        for (const [id, uri] of updates ?? []) {
          if (uri === null)
            db.query('DELETE FROM images WHERE scope=? AND session=? AND id=?').run(this.scope, key, id)
          else
            db.query('INSERT INTO images (scope,session,id,uri) VALUES (?,?,?,?)').run(
              this.scope,
              key,
              id,
              uri,
            )
        }
      }
      if (removed !== undefined) {
        db.query('DELETE FROM conversations WHERE scope=? AND id=?').run(this.scope, Number(removed))
        db.query('DELETE FROM images WHERE scope=? AND session=?').run(this.scope, Number(removed))
      }
    })()
    this.revision++
  }
  close() {
    this.db.close()
  }
}
