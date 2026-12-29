import { z } from 'zod'
import { safeText, validID } from '../core/engine'
import { categories, builtin, type ProjectOptions } from '../core/project-tools'

const note = z
  .string()
  .min(1)
  .max(2000)
  .refine((x) => !!x.trim() && x === safeText(x))
const model = z.string().min(1).max(512).refine(validID)
const uuid = z.uuid()
export const preferences: z.ZodType<ProjectOptions> = z.strictObject({
  revision: z.int().nonnegative(),
  memory: z.array(z.strictObject({ kind: z.enum(categories), text: note })).max(24),
  workflows: z
    .array(
      z.strictObject({
        name: z
          .string()
          .regex(/^[a-z][a-z0-9-]{0,31}$/)
          .refine((n) => !builtin.includes(n)),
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
export const scheduleAction = z.strictObject({
  type: z.literal('schedule'),
  id: uuid,
  action: z.enum(['start', 'pause', 'run']),
})
