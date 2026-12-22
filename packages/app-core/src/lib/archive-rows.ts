/**
 * The Archive view's rows (#1188): the archived folders first, closed until
 * opened, then the notes archived from the top of a notes area. A folder is a
 * row of its own because it can be moved back whole.
 */
import { formDirContaining, formTitleFromDir, isFormDirName } from '@shared/databases'
import type { FolderEntry, NoteMeta, VaultSettings } from '@shared/ipc'
import { noteFolderSubpath, vaultRelativeFolderPath } from './vault-layout'

export type ArchiveRow =
  | {
      kind: 'folder'
      key: string
      subpath: string
      /** The path as shown: a database goes by its title. */
      label: string
      isDatabase: boolean
      /** Archived notes at any depth. */
      count: number
      open: boolean
    }
  | { kind: 'note'; key: string; note: NoteMeta }

const isInside = (subpath: string, folder: string): boolean =>
  subpath === folder || subpath.startsWith(`${folder}/`)

export function buildArchiveRows(input: {
  /** Archived notes, in the order the view shows them. */
  notes: readonly NoteMeta[]
  folders: readonly Pick<FolderEntry, 'folder' | 'subpath'>[]
  assetPaths: readonly string[]
  settings: VaultSettings
  openFolders: ReadonlySet<string>
}): ArchiveRow[] {
  const { notes, settings, openFolders } = input
  const subpaths = new Set<string>()
  // Every folder on the way down, so `Work` can come back whole even when
  // everything archived so far came from `Work/Research`.
  const add = (subpath: string): void => {
    const parts = subpath.split('/').filter(Boolean)
    for (let i = 1; i <= parts.length; i += 1) subpaths.add(parts.slice(0, i).join('/'))
  }
  const bySubpath = new Map<string, NoteMeta[]>()
  for (const note of notes) {
    const subpath = noteFolderSubpath(note, settings)
    add(subpath)
    bySubpath.set(subpath, [...(bySubpath.get(subpath) ?? []), note])
  }
  // A folder without notes is worth a row when it holds a database or a file.
  // An empty one is what moving its last note out leaves behind.
  const root = `${vaultRelativeFolderPath('archive', '', settings)}/`
  for (const path of input.assetPaths)
    if (path.startsWith(root)) add(path.slice(root.length).split('/').slice(0, -1).join('/'))
  for (const entry of input.folders)
    if (entry.folder === 'archive' && isFormDirName(entry.subpath)) add(entry.subpath)

  const rows: ArchiveRow[] = []
  const noteRow = (note: NoteMeta): ArchiveRow => ({ kind: 'note', key: note.path, note })
  let closed: string | null = null
  const byPath = (a: string, b: string): number => {
    const left = a.split('/')
    const right = b.split('/')
    for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
      const order = left[i].localeCompare(right[i], undefined, { numeric: true, sensitivity: 'base' })
      if (order || left[i] !== right[i]) return order || (left[i] < right[i] ? -1 : 1)
    }
    return left.length - right.length
  }
  for (const subpath of [...subpaths].sort(byPath)) {
    if (closed && isInside(subpath, closed)) continue
    const database = formDirContaining(subpath) ?? (isFormDirName(subpath) ? subpath : null)
    // A database is one row, however its record pages are filed.
    if (database && database !== subpath) continue
    const open = openFolders.has(subpath)
    closed = open ? null : subpath
    const parts = subpath.split('/')
    if (database) parts.push(formTitleFromDir(parts.pop()!))
    rows.push({
      kind: 'folder',
      key: `folder:${subpath}`,
      subpath,
      label: parts.join(' / '),
      isDatabase: database !== null,
      count: notes.filter((note) => isInside(noteFolderSubpath(note, settings), subpath)).length,
      open
    })
    if (open)
      rows.push(
        ...(database
          ? notes.filter((note) => isInside(noteFolderSubpath(note, settings), subpath))
          : (bySubpath.get(subpath) ?? [])
        ).map(noteRow)
      )
  }
  return [...rows, ...(bySubpath.get('') ?? []).map(noteRow)]
}
