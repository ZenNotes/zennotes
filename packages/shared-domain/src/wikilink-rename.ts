/**
 * Rewriting inbound `[[wikilinks]]` when a note is renamed.
 *
 * The wikilink *resolution* here mirrors
 * `packages/app-core/src/lib/wikilinks.ts` (the renderer's source of truth):
 * a target resolves by note title (case-insensitive) unless it looks like a
 * path, in which case it resolves by explicit/suffix path match. This pure implementation is
 * shared by native hosts without importing the renderer bundle.
 * The Go server carries an equivalent port in `internal/vault`.
 */

import type { WikilinkOrder } from './wikilink-order'

export interface RenameNoteRef {
  path: string
  title: string
  folder: string
}

const TOP_FOLDERS = ['inbox', 'quick', 'archive', 'trash']

function normalizeSlashes(value: string): string {
  return value.replace(/\\/g, '/').replace(/\/+/g, '/')
}

function stripMdExtension(value: string): string {
  return value.replace(/\.md$/i, '')
}

function normalizeForCompare(value: string): string {
  return value.trim().toLowerCase()
}

export function isPathLikeWikilinkTarget(target: string): boolean {
  const trimmed = target.trim()
  return trimmed.startsWith('/') || trimmed.includes('/') || /\.md$/i.test(trimmed)
}

function resolveExplicitPath(notes: RenameNoteRef[], target: string): RenameNoteRef | null {
  const normalized = normalizeSlashes(target.trim())
  if (!normalized) return null
  const trimmed = stripMdExtension(normalized).replace(/^\/+/, '').replace(/\/+$/, '')
  if (!trimmed) return null

  let relPath: string | null = null
  if (normalized.startsWith('/')) {
    relPath = `inbox/${trimmed}.md`
  } else if (TOP_FOLDERS.some((folder) => trimmed.toLowerCase().startsWith(`${folder}/`))) {
    relPath = `${trimmed}.md`
  }
  if (!relPath) return null

  const needle = normalizeForCompare(relPath)
  return notes.find((note) => normalizeForCompare(note.path) === needle) ?? null
}

function resolvePathSuffix(notes: RenameNoteRef[], target: string): RenameNoteRef | null {
  const trimmed = stripMdExtension(normalizeSlashes(target.trim()))
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
  if (!trimmed) return null

  const suffix = normalizeForCompare(`/${trimmed}.md`)
  const exact = normalizeForCompare(`${trimmed}.md`)
  const matches = notes.filter((note) => {
    const path = normalizeForCompare(note.path)
    return path === exact || path.endsWith(suffix)
  })
  return matches.length === 1 ? matches[0] : null
}

export function resolveWikilinkTarget(
  notes: RenameNoteRef[],
  target: string
): RenameNoteRef | null {
  const visible = notes.filter((note) => note.folder !== 'trash')
  if (isPathLikeWikilinkTarget(target)) {
    return resolveExplicitPath(visible, target) ?? resolvePathSuffix(visible, target)
  }
  const needle = normalizeForCompare(stripMdExtension(target))
  return visible.find((note) => normalizeForCompare(note.title) === needle) ?? null
}

/**
 * Where a wikilink's alias starts, separator included, or -1. A table writes the
 * separator as `\|`, the escape GFM needs to keep the pipe in its cell. The app
 * never creates a name with a backslash, so one right before the pipe is that
 * escape, and a rewrite keeps it by keeping it on the alias.
 */
export function wikilinkAliasStart(content: string): number {
  const pipe = content.indexOf('|')
  return pipe > 0 && content[pipe - 1] === '\\' ? pipe - 1 : pipe
}

/**
 * Where the side of `[[ ... ]]` inner text that names the note starts and
 * ends. Obsidian's `[[note|label]]` (the default) names it before the pipe;
 * the GitLab wiki's `[[label|note]]` (#1189) after it. An embed keeps its file
 * first in both orders, and a link without a pipe is all note.
 */
export function wikilinkTargetSpan(
  content: string,
  order: WikilinkOrder = 'target-alias',
  embed = false
): { start: number; end: number } {
  const aliasStart = wikilinkAliasStart(content)
  if (aliasStart < 0) return { start: 0, end: content.length }
  if (order === 'alias-target' && !embed) {
    return { start: content.indexOf('|', aliasStart) + 1, end: content.length }
  }
  return { start: 0, end: aliasStart }
}

/** Split `[[ ... ]]` inner text into the part before the note's name, the
 *  name, its `#heading`/`^block` anchor, and what follows. The pieces keep
 *  their delimiters, so the link can be reassembled verbatim. */
function splitWikilinkContent(
  content: string,
  order: WikilinkOrder,
  embed: boolean
): {
  head: string
  target: string
  anchor: string
  alias: string
} {
  const span = wikilinkTargetSpan(content, order, embed)
  const head = content.slice(0, span.start)
  const alias = content.slice(span.end)
  let rest = content.slice(span.start, span.end)
  let anchor = ''
  const anchorIdx = rest.search(/[#^]/)
  if (anchorIdx >= 0) {
    anchor = rest.slice(anchorIdx)
    rest = rest.slice(0, anchorIdx)
  }
  return { head, target: rest, anchor, alias }
}

/** Replace a wikilink target's final segment (the renamed file's name) with the
 *  new title, preserving any directory prefix, leading slash, and `.md`. */
function swapBasename(target: string, newTitle: string): string {
  // The resolver reads a backslash as a path separator too.
  const slash = Math.max(target.lastIndexOf('/'), target.lastIndexOf('\\'))
  const dir = slash >= 0 ? target.slice(0, slash + 1) : ''
  const base = slash >= 0 ? target.slice(slash + 1) : target
  const md = base.match(/\.md$/i)
  return `${dir}${newTitle}${md ? md[0] : ''}`
}

// Matches a fenced code block, inline code, or a (possibly embedded) wikilink.
// Code is matched first so links inside code spans/blocks are left untouched.
const TOKEN_RE = /(```[\s\S]*?```|`[^`\n]*`)|(!?)\[\[([^\]\n]+?)\]\]/g

/**
 * Rewrite every inbound `[[target]]` / `![[target]]` in `body` whose target
 * resolves to the note at `oldPath`, pointing it at `newTitle` instead. Aliases,
 * `#heading` / `^block` anchors, and embeds are preserved; code is skipped.
 *
 * `notes` must reflect the pre-rename vault (the renamed note still under its
 * old title/path) so resolution matches what the links currently point to.
 * `order` is the vault's wikilink order (#1189): it says which side of an
 * aliased link names the note, so only that side is resolved and rewritten.
 */
export function rewriteWikilinksForRename(
  body: string,
  notes: RenameNoteRef[],
  oldPath: string,
  newTitle: string,
  order: WikilinkOrder = 'target-alias'
): { body: string; changed: number } {
  let changed = 0
  const next = body.replace(TOKEN_RE, (full, code, embed, content) => {
    if (code !== undefined) return full
    const { head, target, anchor, alias } = splitWikilinkContent(
      content as string,
      order,
      embed === '!'
    )
    if (resolveWikilinkTarget(notes, target)?.path !== oldPath) return full
    const newTarget = swapBasename(target, newTitle)
    if (newTarget === target) return full
    changed++
    return `${embed}[[${head}${newTarget}${anchor}${alias}]]`
  })
  return { body: next, changed }
}
