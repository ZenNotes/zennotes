/**
 * Standard-Markdown links to other notes — `[text](path/to/Note.md)` — should
 * navigate the same way `[[wikilinks]]` do (#201). Unlike a wikilink (resolved
 * by global note name), a Markdown link's href is a path resolved RELATIVE to
 * the note that contains it, exactly like Markdown / Obsidian's "Markdown
 * links" mode. This module holds the pure resolution so the editor (`gd`,
 * Cmd/Ctrl-click) and the rendered preview can all share it.
 */
import { markdownWikilinkOrder } from './markdown-settings'
import { orderWikilinkParts } from './wikilink-order'

export interface InternalNoteLink {
  /** Vault-relative path of the resolved note. */
  path: string
  /** The raw fragment carried by the link, or null: heading text for
   *  `Note.md#Heading`, `^id` for the Obsidian block form `Note.md#^id`.
   *  Callers hand it to `openWikilinkTarget` (as `#<anchor>`) so the anchor
   *  KIND is decided in one place, not per click surface. (#601) */
  anchor: string | null
}

interface NoteRef {
  path: string
  folder?: string
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function posixJoin(a: string, b: string): string {
  if (!a) return b
  if (!b) return a
  return a.endsWith('/') ? `${a}${b}` : `${a}/${b}`
}

function posixNormalize(input: string): string {
  const out: string[] = []
  for (const part of input.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (out.length === 0 || out[out.length - 1] === '..') out.push('..')
      else out.pop()
    } else {
      out.push(part)
    }
  }
  return out.join('/')
}

const lc = (s: string): string => s.toLowerCase()

/** External / non-note targets we must leave to their existing handlers. */
function isExternalHref(href: string): boolean {
  return (
    href.startsWith('#') || // same-note anchor
    href.startsWith('//') || // protocol-relative URL
    /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(href) // scheme: http:, mailto:, zen-asset:, …
  )
}

// The store replaces its note array on metadata updates. Reuse the two
// lookups when resolving all Markdown edges for one revision of the vault.
const pathIndexes = new WeakMap<NoteRef[], {
  paths: Map<string, string>
  basenames: Map<string, string | null>
  length: number
}>()

function matchNote(notes: NoteRef[], target: string): string | null {
  let index = pathIndexes.get(notes)
  if (!index || index.length !== notes.length) {
    const paths = new Map<string, string>()
    const basenames = new Map<string, string | null>()
    for (const note of notes) {
      if (note.folder === 'trash') continue
      const path = lc(note.path)
      if (!paths.has(path)) paths.set(path, note.path)
      const base = path.slice(path.lastIndexOf('/') + 1)
      basenames.set(base, basenames.has(base) ? null : note.path)
    }
    index = { paths, basenames, length: notes.length }
    pathIndexes.set(notes, index)
  }
  const path = lc(target)
  const md = path.endsWith('.md') ? path : path + '.md'
  return index.paths.get(md) ?? index.paths.get(path) ??
    index.basenames.get(md.slice(md.lastIndexOf('/') + 1)) ?? null
}

/**
 * Resolve a Markdown link href to an internal note, relative to `notePath`.
 * Returns null for external links, in-page anchors, assets, or no match.
 */
export function resolveInternalNoteHref(
  notePath: string | null | undefined,
  href: string,
  notes: NoteRef[]
): InternalNoteLink | null {
  if (!notePath) return null
  const raw = href.trim()
  if (!raw || isExternalHref(raw)) return null

  const hashIdx = raw.indexOf('#')
  const rawPath = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw
  if (!rawPath) return null // pure "#heading" — same note, handled elsewhere
  const anchor = hashIdx >= 0 ? decode(raw.slice(hashIdx + 1)).trim() || null : null

  const decoded = decode(rawPath)
  const noteDir = notePath.includes('/') ? notePath.slice(0, notePath.lastIndexOf('/')) : ''
  let target = decoded.startsWith('/')
    ? decoded.replace(/^\/+/, '')
    : noteDir
      ? posixJoin(noteDir, decoded)
      : decoded
  target = posixNormalize(target)
  if (!target || target === '..' || target.startsWith('../')) return null

  const match = matchNote(notes, target)
  return match ? { path: match, anchor } : null
}

function unwrapMdUrl(url: string): string {
  // A destination may end in a title (`x.png "x.png"`, as Zettlr writes);
  // the title is not part of the path (#199).
  const trimmed = url.trim().replace(/\s+(?:"[^"]*"|'[^']*')$/, '')
  // Markdown wraps URLs containing spaces in angle brackets: `[x](<a b.pdf>)`.
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) return trimmed.slice(1, -1)
  return trimmed
}

const EXPLICIT_EXTERNAL_RE = /^(https?:|mailto:|tel:)/i

const LOCAL_FILE_EXT_RE =
  /\.(md|markdown|txt|png|apng|avif|gif|jpe?g|svg|webp|pdf|mp3|m4a|aac|flac|ogg|wav|mp4|m4v|mov|ogv|webm|canvas|excalidraw)$/i

/**
 * A fully-qualified URL to open in the browser, or null. Handles explicit
 * `http(s)://` / `mailto:` / `tel:` links AND bare domains a user typed without
 * a scheme — e.g. `[site](google.com)` or `[docs](example.com/path)` — which
 * Markdown would otherwise treat as a dead relative link. Returns null for note
 * links, relative paths, in-page anchors, and local files. (#201)
 */
export function externalLinkUrl(href: string): string | null {
  const h = href.trim()
  if (!h) return null
  if (EXPLICIT_EXTERNAL_RE.test(h)) return h
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(h)) return null // another scheme — not ours
  if (h.startsWith('#') || h.startsWith('/') || h.startsWith('.') || h.startsWith('//')) return null
  // Bare domain heuristic: `host.tld` (one or more labels) optionally followed
  // by a /path, ?query, or #fragment — but not something that looks like a
  // local note/asset file.
  const host = h.split(/[/?#]/)[0] ?? ''
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host)) return null
  if (LOCAL_FILE_EXT_RE.test(host)) return null
  return `https://${h}`
}

/** Which way a link is followed: a wikilink resolves a note name first, while
 *  a Markdown link or a bare URL is an href. */
export type LineLinkKind = 'wikilink' | 'markdown' | 'url'

/**
 * The address a link of this kind opens in the browser, or null. A wikilink
 * names a note, so only an explicit scheme (`[[https://…]]`) sends one there:
 * read as an href, `[[2024.01.15]]` passed the bare-domain guess and opened
 * https://2024.01.15.
 */
export function externalUrlForLink(target: string, kind: LineLinkKind): string | null {
  if (kind !== 'wikilink') return externalLinkUrl(target)
  const name = target.trim()
  return EXPLICIT_EXTERNAL_RE.test(name) ? name : null
}

export interface LineLink {
  kind: LineLinkKind
  target: string
  /** Span of the whole link source, in offsets into the text searched: the
   *  line for `linkRangesInLine`, the document for `linkRangeAtCursor`. */
  from: number
  to: number
}

// The link shapes the editor follows, in the order they claim a position, so
// `linkRangeAtCursor` and `linkRangesInLine` can never disagree about a target.
// Angle-bracketed URLs can contain `)`, so they match ahead of the plain form.
const LINK_SHAPES: ReadonlyArray<{
  kind: LineLinkKind
  re: RegExp
  target: (m: RegExpMatchArray) => string
}> = [
  {
    kind: 'wikilink',
    re: /\[\[([^\]|]+?)(?:\\?\|([^\]]+))?\]\]/g,
    // An embed (`![[pic.png|300]]`) keeps its file first in either order:
    // what follows its pipe is a size or caption. The `!` stays outside the
    // match so the link's range is the same for both.
    target: (m) =>
      orderWikilinkParts(
        m[1]!,
        m[2],
        markdownWikilinkOrder(),
        (m.index ?? 0) > 0 && m.input?.[(m.index ?? 0) - 1] === '!'
      ).target
  },
  { kind: 'markdown', re: /\[([^\]]*)\]\(<([^>]+)>\)/g, target: (m) => m[2] },
  { kind: 'markdown', re: /\[([^\]]*)\]\(([^)]+)\)/g, target: (m) => unwrapMdUrl(m[2]) },
  { kind: 'url', re: /https?:\/\/[^\s)>\]]+/g, target: (m) => m[0] }
]

/**
 * The link at a document offset (a `[[wikilink]]` name, a Markdown link's
 * URL, or a bare URL), with its kind and its full source range in `doc`
 * offsets. The range lets pointer-driven callers confirm the mouse actually
 * sits on the link's rendered glyphs: a position alone cannot tell "on the
 * link" from "clamped to the link", which is how blank space beside a line
 * once hovered and followed a line-ending link (#587). The kind is what tells
 * a note name from an href when the link is followed. Returns null when the
 * offset isn't inside a link.
 */
export function linkRangeAtCursor(doc: string, pos: number): LineLink | null {
  const lineStart = doc.lastIndexOf('\n', pos - 1) + 1
  const lineEnd = doc.indexOf('\n', pos)
  const line = doc.slice(lineStart, lineEnd === -1 ? undefined : lineEnd)
  const col = pos - lineStart
  for (const shape of LINK_SHAPES) {
    for (const m of line.matchAll(shape.re)) {
      const start = m.index ?? 0
      if (col >= start && col < start + m[0].length) {
        return {
          kind: shape.kind,
          target: shape.target(m),
          from: lineStart + start,
          to: lineStart + start + m[0].length
        }
      }
    }
  }
  return null
}

/**
 * Every link in one line of source, in reading order, with the same targets
 * `linkRangeAtCursor` reports for a position inside each. A link inside
 * another (the URL of `[label](https://…)`) belongs to the outer one and is
 * not listed on its own.
 */
export function linkRangesInLine(line: string): LineLink[] {
  const links: LineLink[] = []
  for (const shape of LINK_SHAPES) {
    for (const m of line.matchAll(shape.re)) {
      const from = m.index ?? 0
      const to = from + m[0].length
      if (links.some((link) => from < link.to && to > link.from)) continue
      links.push({ kind: shape.kind, target: shape.target(m), from, to })
    }
  }
  return links.sort((a, b) => a.from - b.from)
}

/**
 * The Markdown link `[label](href)` covering a document offset, with its full
 * source range. Used to follow a *rendered* link on a plain click (when the
 * selection is outside the range) while still allowing edits when the cursor is
 * inside it — mirroring how `[[wikilinks]]` behave in the editor. (#201)
 */
export function markdownLinkAt(
  doc: string,
  pos: number
): { href: string; from: number; to: number } | null {
  const lineStart = doc.lastIndexOf('\n', pos - 1) + 1
  const lineEnd = doc.indexOf('\n', pos)
  const line = doc.slice(lineStart, lineEnd === -1 ? undefined : lineEnd)
  const col = pos - lineStart
  const angleRe = /\[[^\]]*\]\(<([^>]+)>\)/g
  let m: RegExpExecArray | null
  while ((m = angleRe.exec(line)) !== null) {
    if (col >= m.index && col < m.index + m[0].length) {
      return { href: m[1], from: lineStart + m.index, to: lineStart + m.index + m[0].length }
    }
  }
  const re = /\[[^\]]*\]\(([^)]+)\)/g
  while ((m = re.exec(line)) !== null) {
    if (col >= m.index && col < m.index + m[0].length) {
      return { href: unwrapMdUrl(m[1]), from: lineStart + m.index, to: lineStart + m.index + m[0].length }
    }
  }
  return null
}
