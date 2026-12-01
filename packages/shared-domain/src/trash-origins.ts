/**
 * Where a note in the trash came from, so Restore puts it back there.
 *
 * Moving a note to the trash keeps the subfolder it sat in and drops the top
 * folder: `archive/Work/Plan.md` becomes `trash/Work/Plan.md`, exactly as
 * `inbox/Work/Plan.md` does. Restore had nothing else to go on and always
 * sent the note to the notes area, so a note trashed from the Archive or the
 * Quick Notes came back somewhere it never was.
 *
 * So the vault keeps one small record, `.zennotes/trash-origins.json`:
 *
 *   { "version": 1, "origins": { "trash/Work/Plan.md": "archive" } }
 *
 * keyed by the note's vault-relative path in the trash, valued by the folder
 * it was trashed from. Only `archive` and `quick` are written: a note with no
 * entry came from the notes area, which is also what every note trashed
 * before this record existed, or on a device that does not have it, gets.
 *
 * Five programs move notes in and out of the trash (the desktop app, its
 * command line and MCP server, the shared vault code the web app and the
 * phones use, the self-hosted server, and zn). All five read and write this
 * record the same way: `trash-origins.cases.json` in bridge-contract's
 * fixtures is the table each one runs. Change one, change all.
 *
 * The record stays on the device. The Cloud and the server's offline copy
 * sync only the files under `.zennotes` that they know by name, and this is
 * not one of them: a note restored on another device goes to the notes area,
 * as before.
 */

/** Where the record lives, relative to the vault root. */
export const TRASH_ORIGINS_PATH = '.zennotes/trash-origins.json'

/** The folders the record names. A note from the notes area has no entry. */
export type TrashOrigin = 'archive' | 'quick'

/** Trash path to origin. */
export type TrashOrigins = Readonly<Record<string, TrashOrigin>>

const VERSION = 1

function isOrigin(value: unknown): value is TrashOrigin {
  return value === 'archive' || value === 'quick'
}

/**
 * The record in `text`. Anything this version cannot read is an empty record,
 * never an error: the worst it can cost is a note restored to the notes area,
 * which is what Restore did before.
 */
export function parseTrashOrigins(text: string | null | undefined): TrashOrigins {
  if (!text) return {}
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return {}
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const record = raw as { version?: unknown; origins?: unknown }
  if (record.version !== VERSION) return {}
  const origins = record.origins
  if (!origins || typeof origins !== 'object' || Array.isArray(origins)) return {}
  const out: Record<string, TrashOrigin> = {}
  for (const [path, origin] of Object.entries(origins as Record<string, unknown>)) {
    if (typeof path === 'string' && path && isOrigin(origin)) out[path] = origin
  }
  return out
}

/** The record as written: sorted keys, two-space indent, a final newline. */
export function serializeTrashOrigins(origins: TrashOrigins): string {
  const sorted: Record<string, TrashOrigin> = {}
  for (const path of Object.keys(origins).sort()) sorted[path] = origins[path]!
  return `${JSON.stringify({ version: VERSION, origins: sorted }, null, 2)}\n`
}

/**
 * The record after a note was moved to `trashPath` from `from`. A note from
 * the notes area clears any entry left at that path, so a stale entry (one an
 * older program left when it restored a note without reading the record)
 * cannot send a later note to the Archive.
 */
export function recordTrashed(origins: TrashOrigins, trashPath: string, from: string): TrashOrigins {
  // Unchanged, the record is returned as it was, so a caller writes nothing:
  // a vault that only ever trashes from the notes area never gets the file.
  if (isOrigin(from) ? origins[trashPath] === from : !(trashPath in origins)) return origins
  const next: Record<string, TrashOrigin> = { ...origins }
  if (isOrigin(from)) next[trashPath] = from
  else delete next[trashPath]
  return next
}

/** Where the note at `trashPath` goes back to: its origin, or the notes area. */
export function restoreTarget(origins: TrashOrigins, trashPath: string): 'inbox' | TrashOrigin {
  return origins[trashPath] ?? 'inbox'
}

/** The record without the entry for `trashPath` (restored or deleted for good). */
export function forgetTrashed(origins: TrashOrigins, trashPath: string): TrashOrigins {
  if (!(trashPath in origins)) return origins
  const next: Record<string, TrashOrigin> = { ...origins }
  delete next[trashPath]
  return next
}

/**
 * The record after the note or folder at `from` moved to `to` by anything but
 * Trash and Restore: a rename, Move, Archive or Unarchive. Both paths are
 * vault-relative, each with the top folder it sits in.
 *
 * - Inside the trash (a rename, or Move between its folders), the entries at
 *   and under `from` follow it to `to`, and whatever the record said about
 *   `to` before is gone, since something else is there now.
 * - Into the trash, it is recorded like a trash from `fromFolder`.
 * - Out of the trash, its entry goes, as a restore's does.
 */
export function followMove(
  origins: TrashOrigins,
  from: string,
  fromFolder: string,
  to: string,
  toFolder: string
): TrashOrigins {
  if (fromFolder === 'trash' && toFolder === 'trash') return moveTrashed(origins, from, to)
  if (toFolder === 'trash') return recordTrashed(origins, to, fromFolder)
  if (fromFolder === 'trash') return forgetTrashedUnder(origins, from)
  return origins
}

function moveTrashed(origins: TrashOrigins, from: string, to: string): TrashOrigins {
  if (from === to) return origins
  const under = (path: string, dir: string): boolean => path === dir || path.startsWith(`${dir}/`)
  const next: Record<string, TrashOrigin> = {}
  let changed = false
  for (const [path, origin] of Object.entries(origins)) {
    if (under(path, from)) {
      next[`${to}${path.slice(from.length)}`] = origin
      changed = true
    } else if (under(path, to)) {
      changed = true
    } else {
      next[path] = origin
    }
  }
  return changed ? next : origins
}

/**
 * The record without anything at or under `dir` (the trash emptied, or a
 * folder in it deleted). `dir` is a vault-relative folder, no trailing slash.
 */
export function forgetTrashedUnder(origins: TrashOrigins, dir: string): TrashOrigins {
  const prefix = dir ? `${dir}/` : ''
  const next: Record<string, TrashOrigin> = {}
  let changed = false
  for (const [path, origin] of Object.entries(origins)) {
    if (path === dir || path.startsWith(prefix)) changed = true
    else next[path] = origin
  }
  return changed ? next : origins
}
