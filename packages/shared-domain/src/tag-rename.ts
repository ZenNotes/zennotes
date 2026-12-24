import { fencedLines } from './tag-scan'

/**
 * Rewrite `#oldTag` to `#newTag` in a note body, or strip it when `newTag` is
 * null. Fenced and inline code are left alone, by the same rules the tag
 * scanner reads them with.
 */
export function rewriteTag(body: string, oldTag: string, newTag: string | null): string {
  const escaped = oldTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // `#tag` preceded by start/whitespace and not followed by a tag character,
  // so `#test` does not chew into `#testing`.
  const pattern = new RegExp(`(^|\\s)#${escaped}(?=[^\\p{L}\\p{M}\\p{Join_C}\\d_/-]|$)`, 'gu')
  const replacement = newTag === null ? '$1' : `$1#${newTag}`
  const lines = body.split('\n')
  const fenced = fencedLines(lines)
  return lines
    .map((line, i) => {
      if (fenced[i]) return line
      // Odd parts are inline code spans.
      return line
        .split(/(`[^`\n]*`)/)
        .map((part, j) => (j % 2 ? part : part.replace(pattern, replacement)))
        .join('')
    })
    .join('\n')
}
