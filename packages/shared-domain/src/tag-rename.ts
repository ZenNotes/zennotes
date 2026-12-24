import { FRONTMATTER_BLOCK_RE } from './frontmatter'
import { fencedLines } from './tag-scan'

/**
 * Rewrite `#oldTag` to `#newTag` in a note body, or strip it when `newTag` is
 * null. That covers inline tags and the frontmatter `tags` field; fenced and
 * inline code and the other frontmatter fields are left alone, by the same
 * rules the tag scanner reads them with.
 */
export function rewriteTag(body: string, oldTag: string, newTag: string | null): string {
  const escaped = oldTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // `#tag` preceded by start/whitespace and not followed by a tag character,
  // so `#test` does not chew into `#testing`.
  const pattern = new RegExp(`(^|\\s)#${escaped}(?=[^\\p{L}\\p{M}\\p{Join_C}\\d_/-]|$)`, 'gu')
  const replacement = newTag === null ? '$1' : `$1#${newTag}`
  const front = FRONTMATTER_BLOCK_RE.exec(body)?.[0] ?? ''
  const lines = body.slice(front.length).split('\n')
  const fenced = fencedLines(lines)
  const prose = lines
    .map((line, i) => {
      if (fenced[i]) return line
      // Odd parts are inline code spans.
      return line
        .split(/(`[^`\n]*`)/)
        .map((part, j) => (j % 2 ? part : part.replace(pattern, replacement)))
        .join('')
    })
    .join('\n')
  return rewriteFrontmatterTag(front, escaped, newTag) + prose
}

/** `tags: a, b`, `tags: [a, "#b"]` or a `- a` list, as `frontmatterTags` reads them. */
function rewriteFrontmatterTag(block: string, escaped: string, newTag: string | null): string {
  // A whole entry, quoted or not, with or without `#`; deleting takes its comma.
  const entry = new RegExp(
    `(?<=^|[\\s,\\[])(["']?)(#?)${escaped}\\1(?=[\\s,\\]]|$)${newTag === null ? '\\s*,?[ \\t]*' : ''}`,
    'gu'
  )
  let inTags = false
  return block
    .split('\n')
    .flatMap((line) => {
      const key = /^([A-Za-z0-9_][\w-]*)\s*:/.exec(line)
      if (key) inTags = key[1]?.toLowerCase() === 'tags'
      const head = inTags ? (key ? key[0] : /^\s+-(?=\s)/.exec(line)?.[0]) : undefined
      if (!head) return [line]
      const eol = line.endsWith('\r') ? '\r' : ''
      const value = line.slice(head.length, line.length - eol.length)
      let next = value.replace(entry, newTag === null ? '' : `$1$2${newTag}$1`)
      if (next === value) return [line]
      if (newTag === null) next = next.replace(/[,\s]+(?=\]|$)/, '')
      // A list item with nothing left goes; an emptied `tags:` key stays.
      return !key && !next ? [] : [head + next + eol]
    })
    .join('\n')
}
