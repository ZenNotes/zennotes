import { buildTagTree, flattenTagTree } from './tags'

/** One row of the tags panel. */
export interface TagsPanelRow {
  key: string
  tag: string
  /** The muted start of a row that shows a whole path, `project/` of
   *  `project/compiler`; empty in the tree, where the indent says it. */
  prefix: string
  name: string
  depth: number
  count: number
  /** False for a grouping node no note carries (#439): it folds, never picks. */
  isTag: boolean
  expandable: boolean
  collapsed: boolean
  /** Listed first because it was picked when the panel opened. */
  raised: boolean
}

function wholePathRow(tag: string, count: number, raised: boolean): TagsPanelRow {
  const slash = tag.lastIndexOf('/')
  return {
    key: raised ? `raised:${tag}` : tag,
    tag,
    prefix: tag.slice(0, slash + 1),
    name: tag.slice(slash + 1),
    depth: 0,
    count,
    isTag: true,
    expandable: false,
    collapsed: false,
    raised
  }
}

/** Best first: the tag itself, its start, the start of one of its parts, inside. */
function matchRank(tag: string, query: string): number | null {
  const lower = tag.toLowerCase()
  if (lower === query) return 0
  if (lower.startsWith(query)) return 1
  if (lower.split('/').some((part) => part.startsWith(query))) return 2
  return lower.includes(query) ? 3 : null
}

/**
 * The panel's rows. `raised` are the tags that were picked when it opened: a
 * long list would otherwise reopen with them scrolled out of sight. It is
 * fixed at opening, so picking a tag never moves the row under the pointer. A
 * raised tag with tags nested under it keeps its place in the tree as well,
 * because they hang from it.
 */
export function buildTagsPanelRows(input: {
  tags: [string, number][]
  nested: boolean
  collapsed: ReadonlySet<string>
  raised: readonly string[]
  query: string
}): TagsPanelRow[] {
  const query = input.query.trim().toLowerCase().replace(/^#/, '')
  if (query) {
    return input.tags
      .map(([tag, count]) => ({ tag, count, rank: matchRank(tag, query) }))
      .filter((t): t is { tag: string; count: number; rank: number } => t.rank !== null)
      .sort((a, b) => a.rank - b.rank)
      .map((t) => wholePathRow(t.tag, t.count, false))
  }
  const counts = new Map(input.tags)
  const raised = input.raised.filter((tag) => counts.has(tag))
  const raisedSet = new Set(raised)
  const rows = raised.map((tag) => wholePathRow(tag, counts.get(tag) ?? 0, true))
  if (!input.nested) {
    for (const [tag, count] of input.tags) {
      if (!raisedSet.has(tag)) rows.push({ ...wholePathRow(tag, count, false), prefix: '', name: tag })
    }
    return rows
  }
  for (const node of flattenTagTree(buildTagTree(input.tags), input.collapsed)) {
    const expandable = node.children.length > 0
    if (raisedSet.has(node.path) && !expandable) continue
    rows.push({
      key: node.path,
      tag: node.path,
      prefix: '',
      name: node.name,
      depth: node.depth,
      count: node.isTag ? node.count : node.subtreeCount,
      isTag: node.isTag,
      expandable,
      collapsed: input.collapsed.has(node.path),
      raised: false
    })
  }
  return rows
}
