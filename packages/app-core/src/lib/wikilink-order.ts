import type { WikilinkOrder } from '@shared/app-config'

/**
 * The note and the shown text of a `[[first|second]]` wikilink, given the
 * parts on either side of its pipe (`second` undefined when there is none).
 * `alias-target` reads `[[label|target]]`, the GitLab wiki order. An embed
 * keeps its file first in either order: what follows its pipe is a size hint
 * or caption. Neither part is trimmed, so callers keep their own offsets.
 */
export function orderWikilinkParts(
  first: string,
  second: string | undefined,
  order: WikilinkOrder,
  embed = false
): { target: string; label: string } {
  if (second == null) return { target: first, label: first }
  if (order === 'alias-target' && !embed) return { target: second, label: first }
  return { target: first, label: second }
}
