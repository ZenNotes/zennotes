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

/** Stands for a deleted entry until its separator is cleaned up. */
const GONE = '\0'

/**
 * `tags: a, b`, `tags: [a, "#b"]` or a `- a` list, as `frontmatterTags` reads
 * them: one pair of quotes may hold several tags (`tags: "a, b"`).
 *
 * No lookbehind here: an older Safari cannot parse one (regex-lookbehind.test.ts).
 */
function rewriteFrontmatterTag(block: string, escaped: string, newTag: string | null): string {
  // A whole entry, with or without `#`, up to its closing quote or separator.
  const entry = new RegExp(`(^|[\\s,[])(["']?)(#?)${escaped}(?=["']?(?:[\\s,\\]]|$))`, 'gu')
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
      const marked = value.replace(entry, newTag === null ? `$1$2${GONE}` : `$1$2$3${newTag}`)
      if (marked === value) return [line]
      const next = newTag === null ? dropGone(marked) : marked
      // A list item with nothing left goes; an emptied `tags:` key stays.
      return !key && !next ? [] : [head + next + eol]
    })
    .join('\n')
}

/** Take the deleted entries out of a `tags` value, each with one separator. */
function dropGone(value: string): string {
  return (
    value
      // Quotes around nothing but deleted entries go with them.
      .replace(/(^|[\s,[])(["'])(.*?)\2/g, (whole: string, before: string, _quote, inner: string) =>
        inner.includes(GONE) && /^[\0,\s]*$/.test(inner) ? before + GONE : whole
      )
      // At the end of a list the separator to take is the one before.
      .replace(/(?:[ \t]*,?[ \t]*\0)+(?=["']|[ \t]*(?:\]|$))/g, '')
      .replace(/\0[ \t]*,?[ \t]*/g, '')
  )
}
