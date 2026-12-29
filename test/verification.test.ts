import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { planTests, runTests } from '../src/storage/test-runner'
import { assertionValues } from '../src/core/project-tools'

test('related tests run the matching file and report both exit statuses', async () => {
  const tmp = join(import.meta.dir, '..', 'node_modules', '.temp')
  mkdirSync(tmp, { recursive: true })
  const root = mkdtempSync(join(tmp, 'coffee-verify-'))
  const put = (name: string, text: string) => writeFileSync(join(root, name), text)
  try {
    mkdirSync(join(root, 'test'))
    put('price.mjs', 'export const price=35')
    put(
      'test/price.test.mjs',
      `import {test} from 'node:test'
import assert from 'node:assert/strict'
import { price } from '../price.mjs'
test('price',()=>assert.equal(price,35))`,
    )
    put('test/other.test.mjs', 'throw Error("unrelated")')
    expect(await planTests(root, ['../price.mjs', '.env'])).toBeUndefined()
    expect(await planTests(root, ['beans.mjs'])).toBeUndefined()
    const plan = await planTests(root, ['price.mjs', join(root, 'price.mjs')])
    expect(plan?.argv.slice(-1)).toEqual(['./test/price.test.mjs'])
    expect(plan?.files).toHaveLength(1)
    const signal = new AbortController().signal
    expect((await runTests(root, plan!, signal)).exitCode).toBe(0)
    put('price.mjs', 'export const price=40')
    const failure = await runTests(root, plan!, signal)
    expect(failure.exitCode).not.toBe(0)
    expect(assertionValues(failure.output)).toEqual({ actual: 40, expected: 35 })
    expect(assertionValues('actual: secret\nexpected: 35')).toBeUndefined()
    put('price.mjs', 'export const price=3500 / 100')
    expect((await runTests(root, plan!, signal)).exitCode).toBe(0)
    await expect(runTests(root, plan!, AbortSignal.abort())).rejects.toThrow()
    put('package.json', JSON.stringify({ scripts: { test: 'bun test' } }))
    expect((await planTests(root, ['beans.mjs']))?.argv.slice(1)).toEqual([
      '--no-env-file',
      'run',
      'test',
    ])
    expect(await planTests(root, ['../outside.js'])).toBeUndefined()
    put(
      'test/beans.test.ts',
      `import {test,expect} from 'bun:test'
test('beans',()=>expect(6*7).toBe(42))`,
    )
    const bun = await planTests(root, ['src/beans.ts'])
    expect(bun?.argv.slice(1)).toEqual(['--no-env-file', 'test', './test/beans.test.ts'])
    const checked = await runTests(root, bun!, signal)
    expect(checked.exitCode).toBe(0)
    expect(checked.counts).toContain('1 pass')
    rmSync(join(root, 'test', 'beans.test.ts'))
    await expect(runTests(root, bun!, signal)).rejects.toThrow()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
