import { marked, type MarkedToken, type Token } from 'marked'
import { webUrl } from '../core/links.mjs'
import { codeBlock, type CodeBlock } from './code'

export type Run = {
  text: string
  bold?: boolean
  italic?: boolean
  strike?: boolean
  code?: boolean
  link?: string
}
export type Block =
  | { kind: 'prose'; heading?: number; runs: Run[] }
  | { kind: 'rule' }
  | { kind: 'code'; block: CodeBlock }
  | { kind: 'quote'; blocks: Block[] }
  | { kind: 'list'; start: number | false; items: { checked?: boolean; blocks: Block[] }[] }
  | { kind: 'table'; rows: Run[][][] }

// Consume only the standard lexer tokens. HTML, images and URLs are never
// interpreted as executable markup or fetched from a provider's response.
function inline(tokens: Token[], style: Omit<Run, 'text'> = {}): Run[] {
  const runs: Run[] = []
  for (const t of tokens as MarkedToken[]) {
    switch (t.type) {
      case 'strong':
        runs.push(...inline(t.tokens, { ...style, bold: true }))
        break
      case 'em':
        runs.push(...inline(t.tokens, { ...style, italic: true }))
        break
      case 'del':
        runs.push(...inline(t.tokens, { ...style, strike: true }))
        break
      case 'codespan':
        runs.push({ ...style, code: true, text: t.text })
        break
      case 'link':
        runs.push(...inline(t.tokens, { ...style, link: webUrl(t.href) }))
        break
      case 'image':
        runs.push({ ...style, text: t.text })
        break
      case 'br':
        runs.push({ text: '\n' })
        break
      case 'text':
        if (t.tokens) runs.push(...inline(t.tokens, style))
        else runs.push({ ...style, text: t.text })
        break
      default:
        runs.push({ ...style, text: 'text' in t ? t.text : t.raw })
    }
  }
  return runs
}

function blocks(tokens: Token[]): Block[] {
  const out: Block[] = []
  for (const t of tokens as MarkedToken[]) {
    switch (t.type) {
      case 'space':
      case 'def':
      case 'checkbox':
        break
      case 'code':
        out.push({ kind: 'code', block: { ...codeBlock(t.lang ?? '', t.text), markdown: t.raw } })
        break
      case 'hr':
        out.push({ kind: 'rule' })
        break
      case 'blockquote':
        out.push({ kind: 'quote', blocks: blocks(t.tokens) })
        break
      case 'list':
        out.push({
          kind: 'list',
          start: t.ordered ? Number(t.start) : false,
          items: t.items.map((item) => ({ checked: item.checked, blocks: blocks(item.tokens) })),
        })
        break
      case 'table':
        out.push({
          kind: 'table',
          rows: [t.header, ...t.rows].map((row) => row.map((cell) => inline(cell.tokens))),
        })
        break
      case 'heading':
        out.push({ kind: 'prose', heading: t.depth, runs: inline(t.tokens) })
        break
      case 'paragraph':
        out.push({ kind: 'prose', runs: inline(t.tokens) })
        break
      default:
        out.push({ kind: 'prose', runs: inline([t]) })
    }
  }
  return out
}

// Preserve the user's spelling, @mentions and Markdown except for actual links.
export function promptRuns(text: string): Run[] {
  if (/https?:\/\//i.test(text)) {
    try {
      return marked.Lexer.lexInline(text, { gfm: true }).map((token) => {
        if (token.type === 'link') {
          const link = webUrl(token.href)
          if (link) return { text: token.text, link }
        }
        return { text: token.raw }
      })
    } catch {
      // Leave malformed Markdown readable.
    }
  }
  return [{ text }]
}

export function markdown(text: string): Block[] {
  try {
    return blocks(marked.lexer(text, { gfm: true }))
  } catch {
    return [{ kind: 'prose', runs: [{ text }] }]
  }
}
