import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import cpp from 'highlight.js/lib/languages/cpp'
import c from 'highlight.js/lib/languages/c'
import csharp from 'highlight.js/lib/languages/csharp'
import java from 'highlight.js/lib/languages/java'
import ruby from 'highlight.js/lib/languages/ruby'
import yaml from 'highlight.js/lib/languages/yaml'
import php from 'highlight.js/lib/languages/php'
import powershell from 'highlight.js/lib/languages/powershell'
import kotlin from 'highlight.js/lib/languages/kotlin'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import swift from 'highlight.js/lib/languages/swift'
import css from 'highlight.js/lib/languages/css'
import go from 'highlight.js/lib/languages/go'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import { lines, type Line } from './diff'

for (const [name, grammar] of Object.entries({
  bash,
  cpp,
  c,
  csharp,
  java,
  ruby,
  yaml,
  php,
  powershell,
  kotlin,
  dockerfile,
  swift,
  css,
  go,
  javascript,
  json,
  python,
  rust,
  sql,
  typescript,
  xml,
})) {
  hljs.registerLanguage(name, grammar)
}

export type CodeBlock = {
  source: string
  markdown?: string
  name: string
  language: string
  rows: Line[]
  additions: number
  deletions: number
}
const aliases = new Map(
  Object.entries({
    'c++': 'cpp',
    'c#': 'csharp',
    hpp: 'cpp',
    cc: 'cpp',
    cxx: 'cpp',
    h: 'c',
    cs: 'csharp',
    kt: 'kotlin',
    rb: 'ruby',
    yml: 'yaml',
    ps1: 'powershell',
    pwsh: 'powershell',
    py: 'python',
    ts: 'typescript',
    tsx: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
    rs: 'rust',
    sh: 'bash',
    shell: 'bash',
    htm: 'html',
  }),
)
const languageName = new Map(
  Object.entries({
    cpp: 'C++',
    c: 'C',
    csharp: 'C#',
    java: 'Java',
    ruby: 'Ruby',
    yaml: 'YAML',
    php: 'PHP',
    powershell: 'PowerShell',
    kotlin: 'Kotlin',
    dockerfile: 'Dockerfile',
    swift: 'Swift',
    python: 'Python',
    bash: 'Bash',
    typescript: 'TypeScript',
    javascript: 'JavaScript',
    json: 'JSON',
    css: 'CSS',
    sql: 'SQL',
    html: 'HTML',
    xml: 'XML',
    rust: 'Rust',
    go: 'Go',
    diff: 'Diff',
    patch: 'Diff',
  }),
)
function normalize(s: string) {
  const language = (s.split('.').pop() ?? '').toLowerCase()
  return aliases.get(language) ?? language
}

export function codeBlock(info: string, source: string): CodeBlock {
  const content = source ? source.split('\n') : []
  const [tag = '', ...extra] = info.trim().split(/\s+/)
  const diff = /^(?:diff|patch)$/i.test(tag)
  const file =
    extra
      .find((name) => /^(?:(?:file|filename|title)=)?[\w./-]+\.\w+$/.test(name))
      ?.replace(/^\w+=/, '') ??
    (diff
      ? content
          .find((row) => row.startsWith('+++ '))
          ?.slice(4)
          .split('\t')[0]
          ?.replace(/^b\//, '')
      : undefined) ??
    (tag.includes('.') ? tag : undefined)
  const language = normalize(file ?? tag)
  const name = file ?? languageName.get(language) ?? tag
  let rows = diff ? lines(content.join('\n')) : []
  if (diff && !rows.length && content.some((row) => /^[+-](?!\+\+|--)/.test(row))) {
    const body = content
      .filter((row) => !row.startsWith('+++ ') && !row.startsWith('--- '))
      .map((row) => (/^[+\- ]/.test(row) ? row : ' ' + row))
    rows = lines('@@ -1 +1 @@\n' + body.join('\n'))
  }
  // Standalone examples have one neutral gutter and no change markers.
  if (!rows.length)
    rows = content.map((text, i) => ({ left: '', right: String(i + 1), mark: ' ', text }))
  return {
    source,
    name,
    language,
    rows,
    additions: rows.filter((r) => r.mark === '+').length,
    deletions: rows.filter((r) => r.mark === '-').length,
  }
}

type Token = {
  text: string
  tone: 'keyword' | 'name' | 'string' | 'comment' | 'text' | 'type' | 'number'
}
function tone(kind: string): Token['tone'] {
  if (/number|literal/.test(kind)) return 'number'
  if (/type|built_in|class_/.test(kind)) return 'type'
  if (/keyword|meta/.test(kind)) return 'keyword'
  if (/title|function|attr|property/.test(kind)) return 'name'
  if (/string|regexp/.test(kind)) return 'string'
  if (/comment/.test(kind)) return 'comment'
  return 'text'
}
export function highlight(rows: Line[], tag: string) {
  const language = normalize(tag)
  const plain = () => rows.map((row) => [{ text: row.text, tone: 'text' as const }])
  if (!hljs.getLanguage(language) || rows.length > 1500) return plain()
  const source = rows.map((row) => row.text).join('\n')
  if (source.length > 64000 || rows.some((row) => row.text.length > 2000)) return plain()
  const html = hljs.highlight(source, { language, ignoreIllegals: true }).value
  // Transfer only the spans' style and the equivalent range of the original
  // source. No provider markup or highlighter HTML is inserted in a DOM.
  const result: Token[][] = [[]]
  const stack: string[] = []
  let offset = 0
  for (const piece of html.matchAll(/<span class="([^"]+)">|<\/span>|[^<\n]+|\n/g)) {
    if (piece[1]) stack.push(piece[1])
    else if (piece[0] === '</span>') stack.pop()
    else if (piece[0] === '\n') {
      result.push([])
      offset++
    } else {
      const length = piece[0].replace(/&(?:amp|lt|gt|quot|#x27);/g, '_').length
      result
        .at(-1)!
        .push({ text: source.slice(offset, offset + length), tone: tone(stack.at(-1) ?? '') })
      offset += length
    }
  }
  if (offset !== source.length || result.length !== rows.length) return plain()
  return result
}
