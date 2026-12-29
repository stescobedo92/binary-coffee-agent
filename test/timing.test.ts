import { expect, test } from 'bun:test'
import { startTiming, transition, breakdown } from '../src/core/timing'
import type { Turn } from '../src/core/session'
import type { Permission, Task } from '../src/core/engine'

test('overlapping tools and permission time are counted once, and finishing freezes the clock', () => {
  const timing = startTiming(100)
  const call: Task = { name: 'read', id: 'a', status: 'running' }
  const peer: Task = { ...call, id: 'b' }
  const tasks = [call]
  const state = { history: [{ tasks } as Turn], permissions: [] as Permission[], questions: [] }
  transition(timing, state, { type: 'task', task: call }, 120)
  tasks.push(peer)
  transition(timing, state, { type: 'task', task: peer }, 131)
  const request = { id: 'p', action: 'read', details: 'src' }
  state.permissions.push(request)
  transition(timing, state, { type: 'permission', request }, 140)
  expect(breakdown(timing, 150)).toEqual({ engine: 20, tools: 20, waiting: 10 })
  state.permissions = []
  transition(timing, state, { type: 'resolved', id: 'p' }, 160)
  tasks.length = 0
  transition(timing, state, { type: 'task', task: { ...call, status: 'done' } }, 180)
  transition(timing, state, { type: 'finished' }, 210)
  expect(breakdown(timing, 500)).toEqual({ engine: 50, tools: 40, waiting: 20 })
  expect(timing.first).toBe(20)
})
