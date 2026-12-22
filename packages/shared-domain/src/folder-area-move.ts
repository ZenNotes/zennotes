/**
 * Moving a whole folder between the notes area and the Archive (#1188).
 *
 * The folder keeps its path inside the area, as an archived note does:
 * `inbox/Work/Research` becomes `archive/Work/Research`, so moving it back
 * needs no record of where it came from.
 *
 * Archiving one note already creates `archive/Work`, so the folder is often
 * there before its folder is archived. The two are then merged, file by file,
 * and a name both hold is kept twice (`Plan.md`, `Plan 2.md`): nothing is ever
 * replaced. A database is one thing made of several files, so two of the same
 * name are kept side by side, never mixed.
 *
 * znserver carries a Go copy of the plan (internal/vault/folder_area_move.go).
 */
import type { FolderMoveStep, NoteFolder } from '@zennotes/bridge-contract/ipc'
import { AGENT_EDITS_DIR, AGENT_EDITS_SUFFIX } from './agent-edits'
import { isFormDirName } from './databases'
import { NOTE_COMMENTS_DIR, NOTE_COMMENTS_SUFFIX } from './note-comments'
import { relocateVaultEntries, type VaultRelocation, type VaultRelocationIO } from './vault-relocation'

export type { FolderMoveStep }

/** `stat` reports a link as a file: a linked folder moves as the link it is. */
export interface FolderAreaMoveIO extends VaultRelocationIO {
  /** Names directly inside a folder, hidden ones included. Throws on failure. */
  list(path: string): Promise<string[]>
  removeFile(path: string): Promise<void>
  /** Fails on a folder that holds anything. */
  removeEmptyFolder(path: string): Promise<void>
}

export type FolderArea = Extract<NoteFolder, 'inbox' | 'archive'>

export function isFolderArea(folder: unknown): folder is FolderArea {
  return folder === 'inbox' || folder === 'archive'
}

const SIDECAR_TREES = [
  { dir: `.zennotes/${NOTE_COMMENTS_DIR}`, suffix: NOTE_COMMENTS_SUFFIX, keep: true },
  { dir: '.zennotes/note-metadata', suffix: '.metadata.json', keep: false },
  { dir: `.zennotes/${AGENT_EDITS_DIR}`, suffix: AGENT_EDITS_SUFFIX, keep: false }
] as const

// Finder and Explorer write these into any folder they show. A second copy
// says nothing, so it goes with the folder it described.
const FOLDER_JUNK = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])

const leafOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))

interface FolderMovePlan {
  steps: FolderMoveStep[]
  /** Source folders the steps leave empty, deepest last. */
  merged: string[]
}

export async function planFolderAreaMove(
  io: Pick<FolderAreaMoveIO, 'stat' | 'list'>,
  from: string,
  to: string
): Promise<FolderMovePlan> {
  const steps: FolderMoveStep[] = []
  const merged: string[] = []
  // Case-folded, since the disk may be: two plans for one name would clash.
  const claimed = new Set<string>()
  const taken = async (path: string): Promise<boolean> =>
    claimed.has(path.toLowerCase()) || (await io.stat(path)) !== null

  const visit = async (source: string, target: string, directory: boolean): Promise<void> => {
    let destination = target
    if (await taken(target)) {
      if (directory && !isFormDirName(leafOf(source)) && (await io.stat(target)) === 'directory') {
        merged.push(source)
        for (const name of (await io.list(source)).sort()) {
          const child = `${source}/${name}`
          const kind = await io.stat(child)
          if (kind === null) continue
          if (FOLDER_JUNK.has(name) && (await taken(`${target}/${name}`))) continue
          await visit(child, `${target}/${name}`, kind === 'directory')
        }
        return
      }
      const leaf = leafOf(target)
      const dot = leaf.lastIndexOf('.')
      const [stem, ext] = dot > 0 ? [leaf.slice(0, dot), leaf.slice(dot)] : [leaf, '']
      for (let n = 2; await taken(destination); n += 1) {
        destination = `${parentOf(target)}/${stem} ${n}${ext}`.replace(/^\//, '')
      }
    }
    claimed.add(destination.toLowerCase())
    steps.push({ from: source, to: destination, directory })
  }

  const kind = await io.stat(from)
  if (kind === null) throw new Error('That folder is no longer in the vault')
  await visit(from, to, kind === 'directory')
  return { steps, merged }
}

/** Every file under a path, or null when it holds none (or is not there). */
async function firstFileUnder(io: FolderAreaMoveIO, path: string): Promise<string | null> {
  const kind = await io.stat(path)
  if (kind === null) return null
  if (kind === 'file') return path
  for (const name of await io.list(path)) {
    const found = await firstFileUnder(io, `${path}/${name}`)
    if (found) return found
  }
  return null
}

async function removeTree(io: FolderAreaMoveIO, path: string): Promise<void> {
  const kind = await io.stat(path)
  if (kind === null) return
  if (kind === 'file') return await io.removeFile(path)
  for (const name of await io.list(path)) await removeTree(io, `${path}/${name}`)
  await io.removeEmptyFolder(path)
}

/** Drop the empty folders under a path, and the path when nothing is left. */
async function pruneEmpty(io: FolderAreaMoveIO, path: string): Promise<void> {
  if ((await io.stat(path)) !== 'directory') return
  for (const name of await io.list(path)) await pruneEmpty(io, `${path}/${name}`)
  if ((await io.list(path)).length === 0) await io.removeEmptyFolder(path)
}

/**
 * Move `from` to `to` with every note's comments, creation date and unreviewed
 * assistant edit, all or nothing. `commit` saves the settings that name the
 * folder; if it fails, the files go back.
 */
export async function moveFolderBetweenAreas(
  io: FolderAreaMoveIO,
  from: string,
  to: string,
  commit: () => Promise<unknown>
): Promise<FolderMoveStep[]> {
  const { steps, merged } = await planFolderAreaMove(io, from, to)
  const entries: VaultRelocation[] = steps.map((step) => ({ from: step.from, to: step.to, required: true }))
  const orphans: string[] = []
  for (const step of steps) {
    for (const tree of SIDECAR_TREES) {
      const suffix = step.directory ? '' : tree.suffix
      const target = `${tree.dir}/${step.to}${suffix}`
      entries.push({ from: `${tree.dir}/${step.from}${suffix}`, to: target })
      if ((await io.stat(target)) === null) continue
      // Nothing is at `step.to`, so a sidecar there has lost its note (see
      // relocateNote, #839): a date or an edit record is dropped, while a
      // discussion is neither taken over nor thrown away.
      const comments = tree.keep ? await firstFileUnder(io, target) : null
      if (comments)
        throw new Error(
          `Comments from an earlier note are still in ${comments}. Move or delete that file, then try again.`
        )
      orphans.push(target)
    }
  }
  for (const orphan of orphans) await removeTree(io, orphan)
  await relocateVaultEntries(io, entries, commit)
  // The move has landed. An empty folder left behind is untidy, not a failure.
  try {
    for (const folder of merged.reverse()) {
      for (const name of await io.list(folder))
        if (FOLDER_JUNK.has(name)) await io.removeFile(`${folder}/${name}`)
      if ((await io.list(folder)).length === 0) await io.removeEmptyFolder(folder)
    }
    for (const tree of SIDECAR_TREES) await pruneEmpty(io, `${tree.dir}/${from}`)
  } catch (error) {
    console.warn('Folder cleanup pending', error)
  }
  return steps
}

/**
 * Re-key a `folder:subpath` map (icons, colors) after the move. A choice
 * already made for the folder on the other side stays.
 */
export function rekeyFolderMapForAreaMove<T>(
  map: Record<string, T>,
  folder: NoteFolder,
  target: NoteFolder,
  subpath: string
): Record<string, T> {
  const oldKey = `${folder}:${subpath}`
  const next: Record<string, T> = {}
  const moved: Array<[string, T]> = []
  for (const [key, value] of Object.entries(map)) {
    if (key === oldKey || key.startsWith(`${oldKey}/`))
      moved.push([`${target}:${key.slice(folder.length + 1)}`, value])
    else next[key] = value
  }
  for (const [key, value] of moved) if (!(key in next)) next[key] = value
  return next
}

/** Repoint favorites (note paths and `folder:subpath` keys) after the move. */
export function rewriteFavoritesForAreaMove(
  favorites: readonly string[],
  folder: NoteFolder,
  target: NoteFolder,
  subpath: string,
  steps: readonly FolderMoveStep[]
): string[] {
  const oldKey = `${folder}:${subpath}`
  return [
    ...new Set(
      favorites.map((favorite) => {
        if (favorite === oldKey || favorite.startsWith(`${oldKey}/`))
          return `${target}:${favorite.slice(folder.length + 1)}`
        for (const step of steps) {
          if (favorite === step.from) return step.to
          if (step.directory && favorite.startsWith(`${step.from}/`))
            return step.to + favorite.slice(step.from.length)
        }
        return favorite
      })
    )
  ]
}
