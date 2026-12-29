import { diffWordsWithSpace } from 'diff'

export interface Line {
  left: string
  right: string
  mark: string
  text: string
}

// Keep unrecognized patches readable and keep file headers out of the line counts.
export function lines(patch: string): Line[] {
  const result: Line[] = []
  let left = 0,
    right = 0
  for (const row of patch.split(/\r?\n/)) {
    const match = row.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/)
    if (match) {
      left = Number(match[1])
      right = Number(match[2])
      continue
    }
    const mark = row[0]
    if ((!left && !right) || (mark !== ' ' && mark !== '+' && mark !== '-')) continue
    result.push({
      left: mark === '+' ? '' : String(left++),
      right: mark === '-' ? '' : String(right++),
      mark,
      text: row.slice(1),
    })
  }
  return result
}

export type Part = { text: string; changed: boolean }
export type SplitLine = { number: string; index: number; text: string; parts?: Part[] }
export type Pair = { before?: SplitLine; after?: SplitLine; gap?: number; context?: boolean }

// A replacement may have extra lines inserted above it. Use shared prefix and
// suffix as anchors in small unequal runs. Bound work for generated files.
function align(shorter: SplitLine[], longer: SplitLine[]) {
  if (!shorter.length || shorter.length === longer.length || longer.length > 64) return shorter
  const aligned: (SplitLine | undefined)[] = []
  for (const [i, row] of shorter.entries()) {
    const a = row.text.slice(0, 512).trim()
    let best = aligned.length,
      score = 0
    for (let j = best; j <= longer.length - shorter.length + i; j++) {
      const b = longer[j]!.text.slice(0, 512).trim()
      const min = Math.min(a.length, b.length)
      let head = 0,
        tail = 0
      while (head < min && a[head] === b[head]) head++
      while (tail < min - head && a[a.length - tail - 1] === b[b.length - tail - 1]) tail++
      const similarity = (2 * (head + tail)) / (a.length + b.length || 1)
      if (similarity > score && similarity > 0.35) {
        best = j
        score = similarity
      }
    }
    aligned[best] = row
  }
  return aligned
}

// Do not guess content outside hunks. The line numbers give the exact size of
// each omitted range. Adjacent removals and additions share the same rows.
export function splitRows(rows: Line[]) {
  const pairs: Pair[] = []
  let left = 1,
    right = 1
  let removed: SplitLine[] = [],
    added: SplitLine[] = []
  let budget = 64_000
  function flush() {
    if (!removed.length && !added.length) return
    const oldRows = removed.length < added.length ? align(removed, added) : removed
    const newRows = added.length < removed.length ? align(added, removed) : added
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      const before = oldRows[i],
        after = newRows[i]
      if (before && after) {
        const length = before.text.length + after.text.length
        if (length <= 3000 && length <= budget) {
          budget -= length
          const diff = diffWordsWithSpace(before.text, after.text, { maxEditLength: 128 })
          if (diff) {
            before.parts = diff
              .filter((p) => !p.added)
              .map((p) => ({ text: p.value, changed: p.removed }))
            after.parts = diff
              .filter((p) => !p.removed)
              .map((p) => ({ text: p.value, changed: p.added }))
          }
        }
      }
      pairs.push({ before, after })
    }
    removed = []
    added = []
  }
  for (const [index, row] of rows.entries()) {
    const gap = Math.max(0, Number(row.left) - left, Number(row.right) - right)
    if (gap) {
      flush()
      pairs.push({ gap })
      left += gap
      right += gap
    }
    if (row.left) left = Number(row.left) + 1
    if (row.right) right = Number(row.right) + 1
    const before = { index, number: row.left, text: row.text }
    const after = { index, number: row.right, text: row.text }
    if (row.mark === '-') {
      if (added.length) flush()
      removed.push(before)
    } else if (row.mark === '+') added.push(after)
    else {
      flush()
      pairs.push({ before, after, context: true })
    }
  }
  flush()
  return pairs
}
