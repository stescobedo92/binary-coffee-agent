import { z } from 'zod'
import { safeText, validID } from '../core/engine'
import {
  categories,
  builtin,
  continuityMenus,
  labPanels,
  type ProjectOptions,
} from '../core/project-tools'

const note = z
  .string()
  .min(1)
  .max(2000)
  .refine((x) => !!x.trim() && x === safeText(x))
const model = z.string().min(1).max(512).refine(validID)
const uuid = z.uuid()
const stored = z.strictObject({
  revision: z.int().nonnegative(),
  cards: z
    .array(z.strictObject({ id: uuid, goal: note, agent: model, blocked: z.boolean().optional() }))
    .max(60)
    .optional(),
  rules: z
    .array(
      z.strictObject({
        key: z.string().regex(/^[0-9a-f]{64}$/),
        kind: z.enum(['read', 'edit', 'tool', 'command', 'test']),
        label: note,
      }),
    )
    .max(80)
    .optional(),
  memory: z.array(z.strictObject({ kind: z.enum(categories), text: note })).max(24),
  workflows: z
    .array(
      z.strictObject({
        name: z
          .string()
          .regex(/^[a-z][a-z0-9-]{0,31}$/)
          .refine(
            (n) => !builtin.includes(n) || [...continuityMenus, ...labPanels].some((name) => n === name),
          ),
        prompt: note,
      }),
    )
    .max(32)
    .refine((items) => new Set(items.map((x) => x.name)).size === items.length),
  schedules: z
    .array(
      z.strictObject({
        id: uuid,
        minutes: z.int().min(1).max(525600),
        prompt: note,
      }),
    )
    .max(12)
    .refine((items) => new Set(items.map((x) => x.id)).size === items.length),
  routing: z
    .strictObject({
      priority: z.enum(['balanced', 'speed', 'budget']),
      fast: model,
      deep: model,
      maxRate: z.number().nonnegative().max(1e6).optional(),
    })
    .optional(),
})
export const preferences: z.ZodType<ProjectOptions> = stored.refine((options) =>
  options.workflows.every((w) => !builtin.includes(w.name)),
)

// Older versions allowed workflows named after commands added later. Preserve
// their prompts and any scheduled references, without rewriting the DB on open.
export function loadPreferences(data: unknown): ProjectOptions {
  const options = stored.parse(data)
  const names = new Set(options.workflows.map((w) => w.name))
  for (const workflow of options.workflows) {
    if (!builtin.includes(workflow.name)) continue
    const old = workflow.name
    let name = 'custom-' + old
    for (let i = 2; names.has(name); i++) name = 'custom-' + old + '-' + i
    names.add(name)
    workflow.name = name
    for (const job of options.schedules) {
      if (job.prompt.slice(1).split(/\s+/, 1)[0] === old && job.prompt.startsWith('/')) {
        job.prompt = '/' + name + job.prompt.slice(1 + old.length)
      }
    }
  }
  return options
}

export const scheduleAction = z.strictObject({
  type: z.literal('schedule'),
  id: uuid,
  action: z.enum(['start', 'pause', 'run']),
})
