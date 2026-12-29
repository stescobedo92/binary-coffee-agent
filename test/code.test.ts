import { expect, test } from 'bun:test'
import { markdown } from '../src/ui/markdown'
import { highlight } from '../src/ui/code'

function block(text: string) {
  const part = markdown(text).find((part) => part.kind === 'code')
  if (!part) throw Error('No code block')
  return part.block
}

test('Python uses a neutral numbered block, keeping spacing and literals', () => {
  const source = [
    'a = float(input("Primer número: "))',
    'b = 2',
    'c = 3',
    '',
    'print("La suma es:", a + b + c)',
  ]
  const f = block(['```python', ...source, '```'].join('\r\n'))
  expect(f).toMatchObject({ name: 'Python', additions: 0, deletions: 0 })
  expect(f.rows[3]).toEqual({ left: '', right: '4', mark: ' ', text: '' })
  const tokens = highlight(f.rows, f.language)
  expect(tokens.flat().some((token) => token.tone === 'string')).toBe(true)
  expect(tokens.map((row) => row.map((t) => t.text).join(''))).toEqual(source)
})

test('a streamed reply keeps prose and independent fenced blocks', () => {
  const parts = markdown(
    'Use `python`\n~~~py\nprint(0)\n~~~\nThen\n```ts file=src/main.ts\nconst x = "<img>&"',
  )
  expect(parts).toHaveLength(4)
  expect(parts[0]).toMatchObject({ runs: [{ text: 'Use ' }, { text: 'python', code: true }] })
  expect(parts[1]).toMatchObject({ block: { name: 'Python', additions: 0 } })
  expect(parts[2]).toMatchObject({ runs: [{ text: 'Then' }] })
  expect(parts[3]).toMatchObject({
    block: { name: 'src/main.ts', language: 'typescript', additions: 0 },
  })
})

test('diff blocks preserve the file path, both gutters, context and red/green lines', () => {
  const f = block(
    [
      '```diff',
      '--- a/src/search.ts',
      '+++ b/src/search.ts',
      '@@ -12,3 +12,5 @@',
      ' function search() {',
      '-  return q',
      '+  const term = q.trim()',
      '+  if (!term) return []',
      '+  return term',
      ' }',
      '```',
    ].join('\n'),
  )
  expect(f).toMatchObject({ name: 'src/search.ts', additions: 3, deletions: 1 })
  expect(f.rows.map(({ left, right, mark }) => [left, right, mark])).toEqual([
    ['12', '12', ' '],
    ['13', '', '-'],
    ['', '13', '+'],
    ['', '14', '+'],
    ['', '15', '+'],
    ['14', '16', ' '],
  ])
  expect(block('~~~patch\n- old\n+ new\n~~~')).toMatchObject({ additions: 1, deletions: 1 })
})

test('rendered text is always the original source, even with markup, aliases and unknown languages', () => {
  const source = ['print(\'<span class="hljs-title">\', "&amp;", 2 < 5)', '  # ☕', '</span>']
  for (const tag of ['py', 'html', '__proto__', 'not-installed', '']) {
    const f = block(['```' + tag, ...source, '```'].join('\n'))
    expect(highlight(f.rows, tag).map((row) => row.map((t) => t.text).join(''))).toEqual(source)
  }
})
test('C++ has neutral lines, syntax colors and literal operators', () => {
  const f = block('~~~cpp\n#include <iostream>\nint main() { std::cout << "Suma"; return 0; }\n~~~')
  expect(f).toMatchObject({ name: 'C++', additions: 0, deletions: 0 })
  expect(f.rows.every((row) => row.mark === ' ')).toBeTrue()
  const tokens = highlight(f.rows, f.language)
  expect(tokens.flat().map((t) => t.tone)).toContain('string')
  expect(tokens.flat().map((t) => t.tone)).toContain('type')
  expect(tokens[1]!.map((t) => t.text).join('')).toEqual(f.rows[1]!.text)
})
