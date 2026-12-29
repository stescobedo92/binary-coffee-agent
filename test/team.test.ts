import { test, expect } from 'bun:test'
import { assignmentPrompt, reviewPrompt } from '../src/core/team'
import { validAction } from '../src/web/server'
import type { Turn } from '../src/core/session'

test('team actions require a bounded goal, distinct responsibilities and bounded review evidence', () => {
  expect(validAction({ type: 'team', goal: '' })).toBe(false)
  expect(validAction({ type: 'team', goal: 'x'.repeat(4001) })).toBe(false)
  expect(validAction({ type: 'team', goal: 'Add HTTPS validation' })).toBe(true)
  const job = { goal: 'Add HTTPS validation', group: crypto.randomUUID() }
  expect(assignmentPrompt({ ...job, role: 'tests' }, 'en')).toContain('only regression tests')
  expect(assignmentPrompt({ ...job, role: 'implementation' }, 'es')).toContain('código de producción')
  const evidence = {
    text: 'done',
    changes: [{ file: 'src.ts', patch: 'x'.repeat(128000), additions: 1, deletions: 0 }],
  } as Turn
  const prompt = reviewPrompt(job.goal, [evidence, evidence], 'en')
  expect(prompt).toContain('src.ts')
  expect(prompt.length).toBeLessThan(64000)
})
