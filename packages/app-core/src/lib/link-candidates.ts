/**
 * Pure link-candidate discovery and ranking — the engine behind every `[[`
 * surface. Extracted from cm-wikilinks (which keeps only the CodeMirror
 * adapters) so non-editor surfaces — the database cell pickers of #500 — rank
 * notes, assets, and databases identically to the editor's completion.
 * Everything here is store-free: callers pass the state slices they hold.
 */
import type { AssetMeta, NoteMeta, VaultSettings } from '@shared/ipc'
import type { FolderEntry } from '@shared/ipc'
import type { SelectOptionsSource } from '@shared/databases'
import { isPathInTemplateFolder, outsideTemplateFolder } from '@shared/template-folder'
import { isPrimaryNotesAtRoot, noteFolderLabel } from './vault-layout'
import { listDatabaseLinkTargets, type DatabaseLinkTarget } from './database-links'

/**
 * Scope the note pool by a select field's options source (#500): every note,
 * a folder subtree (vault-relative path prefix), or a #tag (case-insensitive).
 * A tag never offers a note in the template folder (#1024): its tags are the
 * note a template will make. A folder source naming that folder still does.
 */
export function notesMatchingSource(
  notes: NoteMeta[],
  source: SelectOptionsSource | null | undefined,
  templateFolder: string | null = null
): NoteMeta[] {
  if (!source || source.kind === 'notes') return notes
  if (source.kind === 'folder') {
    const prefix = source.path.replace(/\/+$/, '') + '/'
    return notes.filter((n) => n.path.startsWith(prefix))
  }
  const tag = source.tag.toLowerCase()
  return notes.filter(
    (n) =>
      !isPathInTemplateFolder(n.path, templateFolder) &&
      n.tags.some((t) => t.toLowerCase() === tag)
  )
}

/** The tags Options from tag suggests, lowercased and sorted: every note's,
 *  except the template folder's (#1024). */
export function tagSourceSuggestions(
  notes: readonly NoteMeta[],
  templateFolder: string | null
): string[] {
  const tags = new Set(
    outsideTemplateFolder(notes, templateFolder).flatMap((n) => n.tags.map((t) => t.toLowerCase()))
  )
  return [...tags].sort()
}

function normalize(value: string): string {
  return value.trim().toLowerCase()
}

function compact(value: string): string {
  return normalize(value).replace(/[^a-z0-9/]+/g, '')
}

function initials(value: string): string {
  return normalize(value)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join('')
}

function stripMdExtension(value: string): string {
  return value.replace(/\.md$/i, '')
}

/** `folder/` prefix shown beside a note suggestion, the folder note search and
 *  the buffer switcher show (`noteFolderLabel`); a note at the top of the
 *  inbox shows `inbox/`, and nothing at a root-mode vault's root. */
export function noteSubtitle(
  note: NoteMeta,
  vaultSettings: VaultSettings | null | undefined
): string {
  const folder = noteFolderLabel(note, vaultSettings)
  if (folder) return `${folder}/`
  return note.folder === 'inbox' && isPrimaryNotesAtRoot(vaultSettings) ? '' : `${note.folder}/`
}

export function assetSubtitle(asset: AssetMeta): string {
  const parent = asset.path.split('/').slice(0, -1).join('/')
  const kind = asset.kind.toUpperCase()
  return parent ? `${kind} ${parent}/` : kind
}

/** `DATABASE` plus the parent folder, e.g. `DATABASE work/` (strips `/<Name>.base/data.csv`). */
export function databaseSubtitle(db: DatabaseLinkTarget): string {
  const parent = db.csvPath.split('/').slice(0, -2).join('/')
  return parent ? `DATABASE ${parent}/` : 'DATABASE'
}

function queryTokens(query: string): string[] {
  return normalize(query)
    .split(/[\s/]+/)
    .map((token) => token.trim())
    .filter(Boolean)
}

function matchesAsset(asset: AssetMeta, query: string): boolean {
  const q = normalize(query)
  if (!q) return true

  const name = normalize(asset.name)
  const path = normalize(asset.path)
  const compactName = compact(asset.name)
  const compactPath = compact(asset.path)
  const compactQuery = compact(query)

  if (name.includes(q) || path.includes(q)) return true

  if (compactQuery && (compactName.includes(compactQuery) || compactPath.includes(compactQuery))) {
    return true
  }

  const tokens = queryTokens(query)
  if (tokens.length > 1) {
    const nameWords = name.split(/[\s._-]+/).filter(Boolean)
    const pathParts = path.split('/').flatMap((part) => part.split(/[\s._-]+/)).filter(Boolean)
    return tokens.every(
      (token) =>
        nameWords.some((word) => word.startsWith(token)) ||
        pathParts.some((part) => part.startsWith(token))
    )
  }

  return compactQuery.length >= 2 && (
    initials(asset.name).startsWith(compactQuery) ||
    initials(asset.path).startsWith(compactQuery)
  )
}

function matchesNote(note: NoteMeta, query: string): boolean {
  const q = normalize(query)
  if (!q) return true

  const title = normalize(note.title)
  const path = normalize(stripMdExtension(note.path))
  const compactTitle = compact(note.title)
  const compactPath = compact(stripMdExtension(note.path))
  const compactQuery = compact(query)

  if (title.includes(q) || path.includes(q)) return true

  if (compactQuery && (compactTitle.includes(compactQuery) || compactPath.includes(compactQuery))) {
    return true
  }

  const tokens = queryTokens(query)
  if (tokens.length > 1) {
    const titleWords = title.split(/[\s/_-]+/).filter(Boolean)
    const pathParts = path.split('/').flatMap((part) => part.split(/[\s._-]+/)).filter(Boolean)
    return tokens.every(
      (token) =>
        titleWords.some((word) => word.startsWith(token)) ||
        pathParts.some((part) => part.startsWith(token))
    )
  }

  return compactQuery.length >= 2 && (
    initials(note.title).startsWith(compactQuery) ||
    initials(stripMdExtension(note.path)).startsWith(compactQuery)
  )
}

/**
 * The string a wikilink should store to reach `note` unambiguously: the bare
 * title when it is unique (nicest to read), otherwise the vault path with the
 * layout-aware prefix rules the resolver expects.
 */
export function noteLinkTarget(
  note: NoteMeta,
  notes: NoteMeta[],
  vaultSettings: VaultSettings | null | undefined
): string {
  const titleNeedle = normalize(note.title)
  const titleMatches = notes.filter(
    (candidate) =>
      candidate.folder !== 'trash' && normalize(candidate.title) === titleNeedle
  )
  if (titleMatches.length === 1) return note.title

  const rel = stripMdExtension(note.path)
  if (note.folder === 'inbox' && isPrimaryNotesAtRoot(vaultSettings)) {
    return `/${rel}`
  }
  if (rel.startsWith('inbox/')) return `/${rel.slice('inbox/'.length)}`
  return rel
}

function scoreAsset(asset: AssetMeta, query: string, activePath: string | null): number {
  const name = normalize(asset.name)
  const path = normalize(asset.path)
  const q = normalize(query)
  let score = 4

  if (q) {
    if (name === q) score -= 112
    else if (name.startsWith(q)) score -= 84
    else if (name.split(/[\s._-]+/).some((word) => word.startsWith(q))) score -= 72
    else if (name.includes(q)) score -= 56
    else if (path.endsWith(`/${q}`) || path === q) score -= 42
    else if (path.split('/').some((part) => part.startsWith(q))) score -= 34
    else if (path.includes(q)) score -= 18
    else {
      const compactQuery = compact(query)
      const compactName = compact(asset.name)
      const compactPath = compact(asset.path)
      if (compactQuery && compactName.includes(compactQuery)) score -= 38
      else if (compactQuery && compactPath.includes(compactQuery)) score -= 22
      else if (compactQuery.length >= 2 && initials(asset.name).startsWith(compactQuery)) score -= 14
      else if (compactQuery.length >= 2 && initials(asset.path).startsWith(compactQuery)) score -= 7
      else score += 200
    }
  }

  if (activePath) {
    const activeParent = activePath.split('/').slice(0, -1).join('/')
    const assetParent = asset.path.split('/').slice(0, -1).join('/')
    if (assetParent === activeParent) score -= 12
  }

  return score
}

/** How much nearer the top a note close to the one being written sits. */
function nearbyBoost(note: NoteMeta, activePath: string | null): number {
  if (!activePath) return 0
  const activeParent = activePath.split('/').slice(0, -1).join('/')
  const noteParent = note.path.split('/').slice(0, -1).join('/')
  if (noteParent === activeParent) return 18
  return note.folder === activePath.split('/')[0] ? 6 : 0
}

interface AliasText {
  alias: string
  name: string
  words: string[]
  compact: string
  initials: string
}

/** Each note's aliases ready to match, built once per index entry: a large
 *  vault holds thousands, and the picker reads them on every key. Aliases a
 *  link cannot hold, and repeats, are left out. */
const aliasTexts = new WeakMap<readonly string[], AliasText[]>()

function aliasTextsOf(aliases: readonly string[]): AliasText[] {
  let texts = aliasTexts.get(aliases)
  if (!texts) {
    const byName = new Map<string, AliasText>()
    for (const alias of aliases) {
      const name = normalize(alias)
      if (!name || byName.has(name) || /[\[\]|\r\n]/.test(alias)) continue
      byName.set(name, {
        alias,
        name,
        words: name.split(/[\s/_-]+/),
        compact: compact(alias),
        initials: initials(alias)
      })
    }
    texts = [...byName.values()]
    aliasTexts.set(aliases, texts)
  }
  return texts
}

interface QueryText {
  q: string
  compact: string
  tokens: string[]
}

/**
 * How well one alias answers the query, on the title's own scale and a step
 * behind the same kind of title match, or null when it does not match. Only the
 * fit counts, never the alias's length or its place in the list. An exact alias
 * comes before every partial match, and after a note that really has the name.
 */
function scoreAlias(text: AliasText, query: QueryText): number | null {
  const { name, words } = text
  const { q, tokens } = query
  if (name.includes(q)) {
    if (name === q) return ALIAS_EXACT
    if (name.startsWith(q)) return -88
    return words.some((word) => word.startsWith(q)) ? -76 : -58
  }
  if (query.compact && text.compact.includes(query.compact)) return -40
  if (tokens.length > 1 && tokens.every((token) => words.some((word) => word.startsWith(token)))) {
    return -30
  }
  return query.compact.length >= 2 && text.initials.startsWith(query.compact) ? -15 : null
}

const ALIAS_EXACT = -115

function scoreNote(note: NoteMeta, query: string, activePath: string | null): number {
  const title = normalize(note.title)
  const path = normalize(stripMdExtension(note.path))
  const q = normalize(query)
  let score = 0

  if (q) {
    if (title === q) score -= 120
    else if (title.startsWith(q)) score -= 90
    else if (title.split(/[\s/_-]+/).some((word) => word.startsWith(q))) score -= 78
    else if (title.includes(q)) score -= 60
    else if (path.endsWith(`/${q}`) || path === q) score -= 45
    else if (path.split('/').some((part) => part.startsWith(q))) score -= 36
    else if (path.includes(q)) score -= 20
    else {
      const compactQuery = compact(query)
      const compactTitle = compact(note.title)
      const compactPath = compact(stripMdExtension(note.path))
      if (compactQuery && compactTitle.includes(compactQuery)) score -= 42
      else if (compactQuery && compactPath.includes(compactQuery)) score -= 24
      else if (compactQuery.length >= 2 && initials(note.title).startsWith(compactQuery)) score -= 16
      else if (compactQuery.length >= 2 && initials(stripMdExtension(note.path)).startsWith(compactQuery)) score -= 8
      else score += 200
    }
  }

  return score - nearbyBoost(note, activePath)
}

function matchesDatabase(db: DatabaseLinkTarget, query: string): boolean {
  const q = normalize(query)
  if (!q) return true

  const title = normalize(db.title)
  const compactTitle = compact(db.title)
  const compactQuery = compact(query)

  if (title.includes(q)) return true
  if (compactQuery && compactTitle.includes(compactQuery)) return true

  const tokens = queryTokens(query)
  if (tokens.length > 1) {
    const titleWords = title.split(/[\s/_-]+/).filter(Boolean)
    return tokens.every((token) => titleWords.some((word) => word.startsWith(token)))
  }

  return compactQuery.length >= 2 && initials(db.title).startsWith(compactQuery)
}

function scoreDatabase(db: DatabaseLinkTarget, query: string): number {
  const title = normalize(db.title)
  const q = normalize(query)
  // Base 2: tie-break just after same-strength notes, ahead of generic assets.
  let score = 2

  if (q) {
    if (title === q) score -= 116
    else if (title.startsWith(q)) score -= 86
    else if (title.split(/[\s/_-]+/).some((word) => word.startsWith(q))) score -= 74
    else if (title.includes(q)) score -= 58
    else {
      const compactQuery = compact(query)
      const compactTitle = compact(db.title)
      if (compactQuery && compactTitle.includes(compactQuery)) score -= 40
      else if (compactQuery.length >= 2 && initials(db.title).startsWith(compactQuery)) score -= 15
      else score += 200
    }
  }

  return score
}

export type LinkCandidate =
  | { kind: 'note'; alias?: string; label: string; subtitle: string; target: string; score: number; note: NoteMeta }
  | { kind: 'asset'; label: string; subtitle: string; target: string; score: number; asset: AssetMeta }
  | { kind: 'database'; label: string; subtitle: string; target: string; score: number; db: DatabaseLinkTarget }

/** What a link to `candidate` holds between its brackets: the target, and the
 *  alias it was picked by as the text to show. `bar` is the separator, which a
 *  Markdown table row writes as `\|`. */
export function linkCandidateText(
  candidate: { target: string; alias?: string },
  bar = '|'
): string {
  return candidate.alias ? `${candidate.target}${bar}${candidate.alias}` : candidate.target
}

export interface LinkCandidateContext {
  notes: NoteMeta[]
  /** Omit (or pass []) to exclude assets from the results. */
  assetFiles?: AssetMeta[]
  /** Omit (or pass []) to exclude `.base` databases from the results. */
  folders?: FolderEntry[]
  vaultSettings: VaultSettings | null | undefined
  /** The note the query is typed in: excluded from results, boosts neighbors. */
  activePath?: string | null
  /** Result cap after ranking; the editor completion uses the default 24. */
  limit?: number
  /** List a note once, by its best match, for a picker that stores the title. */
  onePerNote?: boolean
}

/** `localeCompare`'s own order, without looking the locale up per pair. */
const byLabel = new Intl.Collator()

const ROWS_PER_NOTE = 3

/**
 * The first `limit` rows. A note with many aliases could fill a short list on
 * its own, so when not everything fits, its rows after the third make room for
 * other notes, and come back, in their place, where there is room left.
 */
function capRows(ranked: LinkCandidate[], limit: number): LinkCandidate[] {
  if (ranked.length <= limit) return ranked
  const rows = new Map<NoteMeta, number>()
  const shown = new Set<LinkCandidate>()
  const held: LinkCandidate[] = []
  for (const item of ranked) {
    if (shown.size === limit) break
    if (item.kind === 'note') {
      const count = (rows.get(item.note) ?? 0) + 1
      rows.set(item.note, count)
      if (count > ROWS_PER_NOTE) {
        held.push(item)
        continue
      }
    }
    shown.add(item)
  }
  for (const item of held.slice(0, limit - shown.size)) shown.add(item)
  return ranked.filter((item) => shown.has(item))
}

/**
 * Ranked link candidates for `query`, merged across notes, assets, and
 * databases exactly the way the editor's `[[` completion ranks them: lower
 * score first, ties broken by label. Trash and the active note never appear.
 * Every alias that matches is a candidate of its own, beside the title's. (#1219)
 */
export function linkCandidates(query: string, ctx: LinkCandidateContext): LinkCandidate[] {
  const activePath = ctx.activePath ?? null
  const limit = ctx.limit ?? 24
  const notes = ctx.notes.filter(
    (note) => note.folder !== 'trash' && note.path !== activePath
  )

  const ranked: LinkCandidate[] = []
  const q = normalize(query)
  const queryText: QueryText = { q, compact: compact(query), tokens: queryTokens(query) }
  for (const note of notes) {
    const own: LinkCandidate[] = []
    if (matchesNote(note, query)) {
      own.push({
        kind: 'note',
        label: note.title,
        subtitle: '',
        target: note.title,
        score: scoreNote(note, query, activePath),
        note
      })
    }
    if (q && note.aliases?.length) {
      for (const text of aliasTextsOf(note.aliases)) {
        const fit = scoreAlias(text, queryText)
        if (fit === null || text.name === normalize(note.title)) continue
        // Nearness only orders equal names here: it never lifts a borrowed
        // name over a note that has it.
        const nearby = nearbyBoost(note, activePath) / (fit === ALIAS_EXACT ? 6 : 1)
        own.push({
          kind: 'note',
          alias: text.alias,
          label: text.alias,
          subtitle: '',
          target: note.title,
          score: fit - nearby,
          note
        })
      }
    }
    if (ctx.onePerNote && own.length > 1) {
      ranked.push(own.reduce((best, item) => (item.score < best.score ? item : best)))
    } else ranked.push(...own)
  }

  for (const asset of ctx.assetFiles ?? []) {
    if (!matchesAsset(asset, query)) continue
    ranked.push({
      kind: 'asset',
      label: asset.name,
      subtitle: assetSubtitle(asset),
      target: asset.path,
      score: scoreAsset(asset, query, activePath),
      asset
    })
  }

  const folders = ctx.folders ?? []
  if (folders.length > 0 && ctx.vaultSettings) {
    for (const db of listDatabaseLinkTargets(folders, ctx.vaultSettings)) {
      if (!matchesDatabase(db, query)) continue
      ranked.push({
        kind: 'database',
        label: db.title,
        subtitle: databaseSubtitle(db),
        target: db.title,
        score: scoreDatabase(db, query),
        db
      })
    }
  }

  ranked.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score
    return byLabel.compare(a.label, b.label)
  })
  return capRows(ranked, limit)
    // Only the visible suggestions need disambiguated paths and a subtitle,
    // which says whose alias it is.
    .map((item) => item.kind === 'note'
      ? {
          ...item,
          subtitle: (item.alias ? `${item.note.title} · ` : '') + noteSubtitle(item.note, ctx.vaultSettings),
          target: noteLinkTarget(item.note, ctx.notes, ctx.vaultSettings)
        }
      : item)
}
