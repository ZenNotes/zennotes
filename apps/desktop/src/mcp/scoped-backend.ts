/**
 * A VaultBackend that shows an MCP client only what its scope allows
 * (ZenNotes/tui#21, @shared/mcp-scope). Every tool runs against one, so no
 * handler can skip the check, and a new handler written against VaultBackend
 * gets it for free. The Go `zn mcp` has the same decorator in
 * internal/mcp/scoped.go (ZenNotes/tui); the two answer the shared fixture
 * packages/bridge-contract/fixtures/mcp-scope.json with the same bytes.
 *
 * A path is resolved against the vault's own listings before the scope check,
 * never trusted as given: the listings walk real directories and regular
 * files only, so a path through a symbolic link, a case variant of a hidden
 * folder on a case-insensitive volume, or a hidden directory simply has no
 * match. Whatever the client is never shown does not exist for it, and the
 * error for a hidden path is the same bytes as for a missing one. The same
 * rule covers a vault on a ZenNotes server, whose listings come from the
 * server. A server lists a linked note or asset and marks it `symlink`, and
 * its writes follow links to folders, so the view drops what is marked, and a
 * destination the listings do not know is checked for what is really there.
 *
 * One is made per tool call; the listings it reads are cached for that call.
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  foldMcpScopePath,
  isInsideMcpScopeEntry,
  isInsideMcpScopeEntryFolded,
  isMcpScopeActive,
  isMcpScopeRestricted,
  mcpAccessAtLeast,
  mcpAccessRefusal,
  mcpScopeAccessInfo,
  type McpAccess,
  type McpScope,
  type McpScopeAccessInfo
} from '@shared/mcp-scope'
import {
  resolveFolderPath,
  systemFolderForDirName,
  type SystemFolderPaths
} from '@shared/system-folder-paths'
import type { DatabaseOps } from '@shared/database-ops'
import { formDirContaining } from '@shared/databases'
import type { VaultAssetMeta, VaultBackend, VaultDescription, VaultLayout } from '../cli/backend.js'
import { RemoteRequestError } from '../main/remote/connection.js'
import {
  AssetDestinationRefused,
  ATTACHMENTS_DIRS,
  copyTitle,
  foldersAsListed,
  goesThroughLink,
  sanitizeTitle,
  type CustomTemplateFile,
  type DeletedVaultAsset,
  type ImportedVaultAsset,
  type NoteComment,
  type NoteCommentInput,
  type NoteContent,
  type NoteFolder,
  type NoteMeta,
  type VaultTask,
  type VaultTextSearchMatch
} from './vault-ops.js'

type FolderEntry = { folder: NoteFolder; subpath: string }

const FOLDERS: NoteFolder[] = ['inbox', 'quick', 'archive', 'trash']

/** Kept out of the root-mode note tree however the system folders are
 *  mapped: the asset directories and the internal one. */
const RESERVED_NON_SYSTEM_ROOT_NAMES = ['assets', 'attachements', '_assets', '.zennotes']

const NOT_OFFERED = 'That is not available to an assistant with scoped access.'

const STALE_DENY =
  "This assistant's scope hides a folder or note that does not exist in this vault (renamed or deleted outside ZenNotes, or it belongs to another vault), so nothing is shared until the MCP client's --deny-path entries are fixed."

const UNMARKED_LINKS =
  'This ZenNotes server cannot share part of a vault: its listings do not mark links, so nothing is shared until the server is updated.'

const REMOTE_RENAME =
  'Renaming notes is not available to an assistant that sees only part of the vault until this ZenNotes server is updated: the server rewrites links in every note, including ones this assistant cannot see.'

const REMOTE_ASSET_LINKS =
  'Renaming or moving attachments on a ZenNotes server is not available to an assistant that sees only part of the vault: the server rewrites links in every note, including ones this assistant cannot see.'

const REMOTE_ASSET_BYTES =
  'Reading or copying attachments on a ZenNotes server is not available to an assistant that sees only part of the vault.'

const ASSETS_DIR = 'assets'

const NO_COPY_NAME = 'This assistant cannot give the note that name.'

const RECORD_PAGE_STAYS_PUT =
  "This assistant cannot rename, move, copy, archive, trash or delete a database's record page."

/** How many taken names the check of a new note's path goes through. */
const MAX_LANDING_STEPS = 10000

const notFound = (rel: string): Error => new Error(`Note not found: ${rel}`)
export const assetNotFound = (rel: string): Error => new Error(`Asset not found: ${rel}`)
export const deletedAssetNotFound = (token: string): Error =>
  new Error(`Deleted asset not found: ${token}`)
const folderNotFound = (subpath: string): Error => new Error(`Folder not found: ${subpath}`)

/** The stderr hint about a missing deny entry, once per entry for the life of
 *  the process. */
const staleDenyLogged = new Set<string>()

/** The same, for a folder hidden because it is a link. */
const linkedFolderLogged = new Set<string>()

/** Names a folder a path scope hides for being a link. Only stderr does, which
 *  lands in the client's logs and not in front of the model. */
function hintLinkedFolder(kind: string, dir: string): void {
  if (linkedFolderLogged.has(dir)) return
  linkedFolderLogged.add(dir)
  process.stderr.write(
    `[zennotes-mcp] the ${kind} folder ${dir} is a symbolic link, so it is hidden from a client with --allow-path or --deny-path\n`
  )
}

/** `cafe` finds `Café`, as a loose spelling should. `Café` does not find `Cafe`:
 *  someone who wrote the accent meant that folder, and this is a different one.
 *  Mirrors accentsAgree in ZenNotes/tui. */
function accentsAgree(entry: string, canonical: string): boolean {
  return foldCase(entry) === foldCase(canonical) || foldCase(entry) === foldMcpScopePath(entry)
}

/** Case and Unicode form only, which a volume can ignore. Accents stay: `Café` and
 *  `Cafe` are two folders, side by side on any volume. */
function foldCase(value: string): string {
  let out = ''
  for (const ch of value.normalize('NFC')) out += ch.toLowerCase()
  return out
}

function joinRel(dir: string, sub: string): string {
  if (!dir) return sub
  if (!sub) return dir
  return `${dir}/${sub}`
}

/** The vault's spelling of `p` among known paths: exact, else the one path equal
 *  to it after case and Unicode form, else the one equal after accent folding too.
 *  The order matters beside a look-alike: NFD `Café` means `Café/` and is not left
 *  undecided by `Cafe/` next to it. */
export function spell(p: string, known: readonly string[]): string | null {
  const cased = foldCase(p)
  const folded = foldMcpScopePath(p)
  // The lists can name one path twice, which is still one path.
  const near = new Set<string>()
  const loose = new Set<string>()
  for (const k of known) {
    if (k === p) return k
    if (foldCase(k) === cased) near.add(k)
    if (foldMcpScopePath(k) === folded) loose.add(k)
  }
  const [only] = near.size > 0 ? near : loose
  return (near.size > 0 ? near.size : loose.size) === 1 ? only : null
}

/** A client's path in vault-relative POSIX form, or null: `.` and `..`
 *  segments and hidden names are never resolved. */
export function cleanRequest(raw: string): string | null {
  const parts: string[] = []
  for (const seg of raw.replace(/\\/g, '/').split('/')) {
    if (!seg) continue
    if (seg === '.' || seg === '..' || seg.startsWith('.') || seg.includes('\u0000')) return null
    parts.push(seg)
  }
  return parts.length > 0 ? parts.join('/') : null
}

/** A path with whitespace around it is not one the listings hold. */
function trimsDifferently(raw: string): boolean {
  return raw.trim() !== raw
}

/** A client's path in an asset listing: exact, else the one path equal after
 *  case and accent folding, so the vault's spelling is what gets used. */
export function matchAsset(all: readonly VaultAssetMeta[], raw: string): VaultAssetMeta | null {
  const clean = cleanRequest(raw)
  if (!clean) return null
  const folded = foldMcpScopePath(clean)
  let match: VaultAssetMeta | null = null
  let count = 0
  for (const asset of all) {
    if (asset.path === clean) return asset
    if (foldMcpScopePath(asset.path) === folded) {
      match = asset
      count += 1
    }
  }
  return count === 1 ? match : null
}

/** The top-level directories the root walk keeps out of the inbox. Mirrors
 *  hiddenPrimaryRootNames in ZenNotes/tui and hiddenRootNamesWith in
 *  vault-ops. */
function hiddenPrimaryRootNames(paths: SystemFolderPaths): Set<string> {
  const names = new Set(RESERVED_NON_SYSTEM_ROOT_NAMES)
  for (const folder of ['quick', 'archive', 'trash'] as NoteFolder[]) {
    names.add(resolveFolderPath(folder, paths))
  }
  return names
}

/** Whether a top-level name a client typed is an asset, internal or system
 *  directory. Case-insensitive on purpose: on a case-insensitive volume
 *  `Attachements/` is the attachments directory. */
function isReservedRootName(name: string, paths: SystemFolderPaths): boolean {
  const lower = name.toLowerCase()
  if (RESERVED_NON_SYSTEM_ROOT_NAMES.some((reserved) => reserved.toLowerCase() === lower)) {
    return true
  }
  return systemFolderForDirName(name, paths) != null
}

/** The bucket a vault-relative path classifies into by its first segment. */
function folderForRelativePath(rel: string, paths: SystemFolderPaths): NoteFolder | null {
  const top = rel.split('/')[0] ?? ''
  if (!top || top.startsWith('.')) return null
  const system = systemFolderForDirName(top, paths)
  if (system) return system
  if (hiddenPrimaryRootNames(paths).has(top)) return null
  return 'inbox'
}

/** A note's directory relative to its bucket root, '' at the root. */
function folderSubpathOf(
  rel: string,
  folder: NoteFolder,
  primaryAtRoot: boolean,
  paths: SystemFolderPaths
): string {
  const dir = path.posix.dirname(rel)
  if (dir === '.') return ''
  if (folder === 'inbox' && primaryAtRoot) return dir
  const top = resolveFolderPath(folder, paths)
  if (dir.toLowerCase() === top.toLowerCase()) return ''
  if (
    dir.length > top.length + 1 &&
    dir.slice(0, top.length).toLowerCase() === top.toLowerCase() &&
    dir[top.length] === '/'
  ) {
    return dir.slice(top.length + 1)
  }
  return ''
}

/** The vault as one call sees it. */
class ScopeView {
  /** The visible notes. */
  readonly notes: NoteMeta[] = []
  /** Every listed note, visible or not. */
  readonly byPath = new Map<string, NoteMeta>()
  /** Every listed folder by its vault-relative directory. */
  readonly folders = new Map<string, FolderEntry>()
  /** The folder paths plus the bucket directories, for spelling lookups. */
  readonly dirs: string[] = []
  readonly allow: string[] = []
  readonly deny: string[] = []
  readonly missingAllow: string[] = []
  readonly ancestors = new Set<string>()
  /** The system folders that are links. */
  readonly linkedFolders: string[] = []

  constructor(
    readonly paths: SystemFolderPaths,
    readonly primaryAtRoot: boolean,
    readonly allFolders: FolderEntry[],
    /** Whether anything at all sits at a vault-relative path. A listing cannot
     *  answer that, because it leaves links out. */
    private readonly occupied: (rel: string) => Promise<boolean>,
    /** The vault on this machine; '' for a server's. */
    private readonly root: string
  ) {}

  /** Whether every segment of `rel` that exists is a real folder under the name
   *  its parent lists, as a destination must be. On a server, `known` holds the
   *  folders its listings establish, and the first segment outside them must
   *  have nothing there. */
  async realDirs(rel: string, known: () => Promise<string[]>): Promise<boolean> {
    if (!rel || rel === '.') return true
    if (!this.root) {
      const dirs = await known()
      let walked = ''
      for (const seg of rel.split('/')) {
        walked = joinRel(walked, seg)
        if (spell(walked, dirs) == null) return !(await this.occupied(walked))
      }
      return true
    }
    let walk = this.root
    for (const seg of rel.split('/')) {
      const parent = walk
      walk = path.join(walk, seg)
      try {
        if (!(await fs.lstat(walk)).isDirectory()) return false
        const folded = foldMcpScopePath(seg)
        const listed = await fs.readdir(parent)
        if (!listed.some((name) => foldMcpScopePath(name) === folded)) return false
      } catch (err) {
        return (err as NodeJS.ErrnoException).code === 'ENOENT'
      }
    }
    return true
  }

  /** The one answer for every folder a client may not put a file in, hidden or
   *  not. */
  assetRefusal(): Error {
    if (this.allow.length > 0) {
      return new Error(`This assistant can put files only inside: ${this.allow.join(', ')}.`)
    }
    return new Error('This assistant cannot put files there.')
  }

  bucketDir(folder: NoteFolder): string {
    if (folder === 'inbox' && this.primaryAtRoot) return ''
    return resolveFolderPath(folder, this.paths)
  }

  folderRel(entry: FolderEntry): string {
    return joinRel(this.bucketDir(entry.folder), entry.subpath)
  }

  covers(p: string): boolean {
    return this.allow.length === 0 || this.allow.some((entry) => isInsideMcpScopeEntry(p, entry))
  }

  /** A path without the system folder it sits in, the same path when it sits in
   *  none and '' when it names one. A real path goes by case and Unicode form, so
   *  `Ärchive/` next to `archive/` stays the plain folder it is. A deny entry is
   *  only words and folds accents too, since a near miss there must over-hide. */
  private withoutSystemFolder(p: string, fold: (value: string) => string = foldCase): string {
    const folded = fold(p)
    for (const folder of FOLDERS) {
      const dir = this.bucketDir(folder)
      if (dir && isInsideMcpScopeEntry(folded, fold(dir))) {
        return p.split('/').slice(dir.split('/').length).join('/')
      }
    }
    return p
  }

  /** A note keeps its folders when it is archived or trashed, so what a deny entry
   *  hides stays hidden there: archive/Journal/x.md for an entry on Journal. */
  denied(p: string): boolean {
    const inSystemFolder = this.withoutSystemFolder(p)
    return this.deny.some((entry) => {
      if (isInsideMcpScopeEntryFolded(p, entry)) return true
      const within = this.withoutSystemFolder(entry, foldMcpScopePath)
      return (
        within !== '' &&
        inSystemFolder !== p &&
        isInsideMcpScopeEntryFolded(inSystemFolder, within)
      )
    })
  }

  visible = (p: string): boolean => this.covers(p) && !this.denied(p)

  /** Whether a deny entry lies at or below `p`. */
  denyInside(p: string): boolean {
    const inSystemFolder = this.withoutSystemFolder(p)
    return this.deny.some((entry) => {
      if (isInsideMcpScopeEntryFolded(entry, p)) return true
      return (
        inSystemFolder !== '' &&
        inSystemFolder !== p &&
        isInsideMcpScopeEntryFolded(this.withoutSystemFolder(entry, foldMcpScopePath), inSystemFolder)
      )
    })
  }

  /** A client's note path resolved to a visible listed note. */
  note(raw: string): NoteMeta | null {
    const clean = cleanRequest(raw)
    if (!clean) return null
    const spelled = this.byPath.has(clean) ? clean : spell(clean, [...this.byPath.keys()])
    const meta = spelled == null ? null : (this.byPath.get(spelled) ?? null)
    return meta && this.visible(meta.path) ? meta : null
  }

  /**
   * Where a note or folder would go, as the subpath under its bucket in the
   * vault's spelling, or a refusal. The directory must sit in the bucket asked
   * for (a subpath never reaches another system folder or a hidden one) and
   * inside an allow entry, not merely above one.
   */
  async destination(folder: NoteFolder, rawSub: string): Promise<string> {
    let sub = rawSub.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    if (sub) {
      const clean = cleanRequest(sub)
      if (!clean) throw this.createRefusal()
      sub = clean
    }
    // A database folder's insides are its record pages, not notes.
    if (sub.split('/').some((seg) => seg.toLowerCase().endsWith('.base'))) {
      throw this.createRefusal()
    }
    const bucket = this.bucketDir(folder)
    if (!bucket && sub && isReservedRootName(sub.split('/')[0] ?? '', this.paths)) {
      throw this.createRefusal()
    }
    const rel = joinRel(bucket, sub)
    if (rel && folderForRelativePath(`${rel}/x.md`, this.paths) !== folder) {
      throw this.createRefusal()
    }
    // Existing folders keep their spelling; new segments are created as given.
    let spelled = bucket
    let firstNew: string | null = null
    if (sub) {
      for (const seg of sub.split('/')) {
        const next = joinRel(spelled, seg)
        const listed = spell(next, this.dirs)
        if (listed == null && firstNew == null) firstNew = next
        spelled = listed ?? next
      }
    }
    if (!this.visible(spelled)) throw this.createRefusal()
    // A segment the listings do not know is new only when nothing is there.
    // The walks skip symbolic links, so `Projects/inner -> ../Journal` reads
    // as missing, and creating through it would write into the hidden folder.
    if (firstNew != null && (await this.occupied(firstNew))) {
      throw this.createRefusal()
    }
    if (!bucket) return spelled
    return spelled.slice(bucket.length).replace(/^\//, '')
  }

  /** Refuses a name that lands on a path a deny entry hides. A folder can be fine
   *  and one file in it not: `archive/Pub` with a deny entry on `Pub/secret.md`. The
   *  search for a free name walks what is really there, as the write will, so it
   *  can step past a taken name and onto a hidden one. */
  async refuseHiddenLanding(dir: string, title: string, ext = '.md'): Promise<void> {
    if (this.deny.length === 0) return
    let candidate = title
    for (let n = 2; n <= MAX_LANDING_STEPS; n += 1) {
      const rel = joinRel(dir, `${candidate}${ext}`)
      if (!(await this.occupied(rel))) {
        if (this.visible(rel)) return
        throw this.createRefusal()
      }
      candidate = `${title} ${n}`
    }
    // No name was checked, so none can be vouched for.
    throw this.createRefusal()
  }

  /** Whether something is at a path, listed or not. */
  taken(rel: string): Promise<boolean> {
    return this.occupied(rel)
  }

  /** Whether a system folder is one of those, however it is spelled. */
  isLinkedFolder(dir: string): boolean {
    return this.linkedFolders.some((entry) => isInsideMcpScopeEntryFolded(dir, entry))
  }

  /** The one answer for every destination a client may not use, hidden or
   *  not, so it confirms nothing about hidden folders. */
  createRefusal(): Error {
    if (this.allow.length > 0) {
      return new Error(
        `This assistant can create and move notes only inside: ${this.allow.join(', ')}.`
      )
    }
    return new Error('This assistant cannot put notes there.')
  }

  /** A client's (bucket, subpath) resolved to a visible listed folder. */
  folder(folder: NoteFolder, rawSub: string): { rel: string; entry: FolderEntry } | null {
    const clean = cleanRequest(rawSub)
    if (!clean) return null
    const rel = spell(joinRel(this.bucketDir(folder), clean), this.dirs)
    if (rel == null) return null
    const entry = this.folders.get(rel)
    if (!entry || entry.folder !== folder || !this.visible(rel)) return null
    return { rel, entry }
  }
}

export class ScopedBackend implements VaultBackend {
  private view: Promise<ScopeView> | null = null
  private assets: Promise<VaultAssetMeta[]> | null = null

  constructor(
    readonly inner: VaultBackend,
    readonly scope: McpScope
  ) {}

  get kind(): 'local' | 'remote' {
    return this.inner.kind
  }

  get label(): string {
    return this.inner.label
  }

  get root(): string {
    return this.inner.root
  }

  private load(): Promise<ScopeView> {
    this.view ??= this.build()
    return this.view
  }

  /**
   * How this backend tells a free path from a taken one. Only "not there"
   * counts as free, so a check that fails refuses the destination.
   *
   * A server has no route that says what is at a path, but its read does: a
   * missing path is a 404, while a link to a folder is a 400 for being a
   * directory and a link out of the vault a 400 for escaping. A server from
   * before 2.20 answers 500 for a missing file, so a scoped client cannot make
   * new folders on one. A link to nothing also reads as missing; a server that
   * refuses writes through links then refuses a folder under it itself.
   */
  private occupiedCheck(): (rel: string) => Promise<boolean> {
    if (this.inner.kind === 'local') {
      const root = this.inner.root
      return (rel) =>
        fs.lstat(path.join(root, ...rel.split('/'))).then(
          () => true,
          (err: NodeJS.ErrnoException) => err.code !== 'ENOENT'
        )
    }
    return (rel) =>
      this.inner.readNote(rel).then(
        () => true,
        (err: unknown) => !(err instanceof RemoteRequestError && err.status === 404)
      )
  }

  private async build(): Promise<ScopeView> {
    const layout = await this.inner.vaultLayout()
    // A linked note's content is whatever the link names, possibly a hidden
    // note, and a write lands there too, so a path scope drops what is marked.
    // Where nothing says what is marked, it cannot tell, and shares nothing. A
    // scope that only limits access hides no path, so it keeps them.
    const restricted = isMcpScopeRestricted(this.scope)
    if (restricted && !(await this.inner.marksLinks())) throw new Error(UNMARKED_LINKS)
    // The same goes for system folders: a server that does not say which are
    // links has not said that none are.
    const linkedFolders = restricted ? await this.inner.linkedSystemFolders() : []
    if (!linkedFolders) throw new Error(UNMARKED_LINKS)
    const listed = await this.inner.listNotes()
    const notes = restricted ? listed.filter((note) => !note.symlink) : listed
    // A server lists a database folder as a folder, for its renderer. To a client with
    // a path scope it is not one: it could delete the database, or rename it into a
    // plain folder, with no sight of what else uses it. As on a local vault, a path
    // can still name it. Mirrors build in ZenNotes/tui.
    const allFolders = await this.inner.listFolders()
    const folders = restricted
      ? allFolders.filter((entry) => !formDirContaining(entry.subpath))
      : allFolders
    const v = new ScopeView(
      layout.systemFolderPaths,
      layout.primaryNotesLocation === 'root',
      folders,
      this.occupiedCheck(),
      this.inner.kind === 'local' ? this.inner.root : ''
    )
    for (const folder of FOLDERS) {
      const dir = v.bucketDir(folder)
      if (dir) v.dirs.push(dir)
    }
    for (const entry of folders) {
      const rel = v.folderRel(entry)
      v.folders.set(rel, entry)
      v.dirs.push(rel)
    }
    const known: string[] = []
    for (const note of notes) {
      v.byPath.set(note.path, note)
      known.push(note.path)
    }
    known.push(...v.dirs)
    // A database folder is there to name, where a folder listing leaves it out, even
    // with no record page yet. It stays out of v.dirs: it takes no notes and no moves.
    const databaseDirs = [
      ...allFolders.filter((entry) => !folders.includes(entry)),
      ...((await this.inner.listDatabaseDirs?.()) ?? [])
    ]
    for (const entry of databaseDirs) known.push(v.folderRel(entry))

    // An entry can name an attachment folder or an asset, which the listings
    // above do not show, so those are read only for an entry they did not find.
    let assetNames: string[] | null = null
    const knownAssets = async (): Promise<string[]> => {
      if (assetNames) return assetNames
      assetNames = [...ATTACHMENTS_DIRS]
      for (const asset of await this.inner.listAssets()) {
        assetNames.push(asset.path)
        for (
          let dir = path.posix.dirname(asset.path);
          dir !== '.' && dir !== '/';
          dir = path.posix.dirname(dir)
        ) {
          assetNames.push(dir)
        }
      }
      return assetNames
    }

    // Entries take the vault's own spelling, so `--allow-path /projects`
    // finds `Projects/`.
    for (const entry of this.scope.allow) {
      let canonical = spell(entry, known) ?? spell(entry, await knownAssets())
      if (canonical == null || !accentsAgree(entry, canonical)) {
        v.missingAllow.push(entry)
        canonical = entry
      }
      v.allow.push(canonical)
      for (let p = path.posix.dirname(canonical); p !== '.' && p !== '/'; p = path.posix.dirname(p)) {
        v.ancestors.add(p)
      }
    }
    // A deny entry that matches nothing was renamed or deleted outside
    // ZenNotes, or belongs to another vault: what it hid may now sit under a
    // new name, so the scope shares nothing until it is fixed. Only stderr,
    // which lands in the client's logs and not in front of the model, names
    // the entry. A marked note is out of the view, but it is there to name.
    const nameable = [...known, ...listed.filter((note) => note.symlink).map((note) => note.path)]
    for (const entry of this.scope.deny) {
      const folded = foldMcpScopePath(entry)
      const named = (p: string): boolean => foldMcpScopePath(p) === folded
      if (!nameable.some(named) && !(await knownAssets()).some(named)) {
        if (!staleDenyLogged.has(entry)) {
          staleDenyLogged.add(entry)
          process.stderr.write(
            `[zennotes-mcp] --deny-path ${entry} matches nothing in this vault, so the MCP server shares nothing until it is fixed\n`
          )
        }
        throw new Error(STALE_DENY)
      }
      v.deny.push(entry)
    }
    // A path scope cannot say what is behind a linked system folder, so nothing
    // is, whatever the allow entries say. A local walk goes through one and
    // writes land behind one anywhere. A deny entry here, since no client named
    // it, and the server's read cannot tell a linked folder from a real one.
    for (const dir of linkedFolders) {
      hintLinkedFolder('system', dir)
      v.linkedFolders.push(dir)
      v.deny.push(dir)
    }
    // A local asset walk goes through a linked attachment folder too. A server's
    // does not.
    if (restricted && this.inner.kind === 'local') {
      for (const dir of ATTACHMENTS_DIRS) {
        if (await goesThroughLink(this.inner.root, dir)) {
          hintLinkedFolder('attachment', dir)
          v.deny.push(dir)
        }
      }
    }
    for (const note of notes) {
      if (v.visible(note.path)) v.notes.push(note)
    }
    return v
  }

  private need(access: McpAccess): void {
    if (!mcpAccessAtLeast(this.scope.access, access)) throw new Error(mcpAccessRefusal(this.scope))
  }

  /** A client with a path scope may not see the database a page belongs to, whose
   *  schema names its pages and whose row titles follow them, so it reads and edits a
   *  page and leaves it where it is. Mirrors keepsRecordPage in ZenNotes/tui. */
  private keepRecordPage(meta: NoteMeta): void {
    if (isMcpScopeRestricted(this.scope) && formDirContaining(meta.path)) {
      throw new Error(RECORD_PAGE_STAYS_PUT)
    }
  }

  /** Loads the view and resolves a note: the first step of every per-note
   *  operation. */
  private async noteFor(rel: string, access: McpAccess): Promise<NoteMeta> {
    this.need(access)
    const v = await this.load()
    const meta = v.note(rel)
    if (!meta) throw notFound(rel)
    return meta
  }

  /* ---------- VaultBackend ---------------------------------------------- */

  describe = (): Promise<VaultDescription> => this.inner.describe()
  vaultLayout = (): Promise<VaultLayout> => this.inner.vaultLayout()
  templateFolder = (): Promise<string | null> => this.inner.templateFolder()
  marksLinks = (): Promise<boolean> => this.inner.marksLinks()
  linkedSystemFolders = (): Promise<string[] | null> => this.inner.linkedSystemFolders()

  listNotes = async (): Promise<NoteMeta[]> => [...(await this.load()).notes]

  /** The visible folders plus the folders above an allow entry, which are
   *  listed by name (the entry names them already) so the tree makes sense,
   *  while nothing directly inside them is visible. */
  listFolders = async (): Promise<FolderEntry[]> => {
    const v = await this.load()
    return v.allFolders.filter((entry) => {
      const rel = v.folderRel(entry)
      return v.visible(rel) || (v.ancestors.has(rel) && !v.denied(rel))
    })
  }

  /** The asset listing this call sees, read once. An asset is visible when its
   *  path is, so this holds no second idea of what a scope means. A server lists
   *  a link to a file and marks it, as for notes; a scope with no paths in it
   *  keeps them. */
  private visibleAssets(): Promise<VaultAssetMeta[]> {
    this.assets ??= (async () => {
      const v = await this.load()
      const restricted = isMcpScopeRestricted(this.scope)
      return (await this.inner.listAssets()).filter(
        (asset) => !(restricted && asset.symlink) && v.visible(asset.path)
      )
    })()
    return this.assets
  }

  listAssets = async (): Promise<VaultAssetMeta[]> => [...(await this.visibleAssets())]

  /** Resolves a client's path to a visible listed asset, the first step of every
   *  per-asset operation. A hidden file answers exactly like a missing one. */
  private async assetFor(raw: string, access: McpAccess): Promise<VaultAssetMeta> {
    this.need(access)
    await this.load()
    const all = await this.visibleAssets()
    const meta = trimsDifferently(raw) ? null : matchAsset(all, raw)
    if (!meta) throw assetNotFound(raw)
    return meta
  }

  /** The folders the listings establish, plus the attachment folders, which
   *  listings hide. A server makes its own check on those. */
  private async knownAssetDirs(v: ScopeView): Promise<string[]> {
    const known = [...v.dirs, ...ATTACHMENTS_DIRS]
    for (const asset of await this.visibleAssets().catch(() => [])) {
      for (
        let dir = path.posix.dirname(asset.path);
        dir !== '.' && dir !== '/';
        dir = path.posix.dirname(dir)
      ) {
        known.push(dir)
      }
    }
    return known
  }

  /** A folder a file may be moved to, in the vault's spelling, or a refusal. */
  private async assetDestination(v: ScopeView, raw: string): Promise<string> {
    const clean = cleanRequest(raw)
    if (!clean || trimsDifferently(raw)) throw v.assetRefusal()
    const known = await this.knownAssetDirs(v)
    let spelled = ''
    for (const seg of clean.split('/')) {
      const next = joinRel(spelled, seg)
      spelled = spell(next, known) ?? next
    }
    if (!v.visible(spelled) || !(await v.realDirs(spelled, async () => known))) {
      throw v.assetRefusal()
    }
    if (this.inner.kind !== 'local') return spelled
    const listed = await foldersAsListed(this.inner.root, spelled)
    if (listed === null || !v.visible(listed)) throw v.assetRefusal()
    return listed
  }

  /** Whether this client sees a path at all, for a tool about to name one it did
   *  not get from a listing. If that cannot be told, it does not. The vault's root
   *  is shared unless an allow list narrows it. */
  async sharesPath(rel: string): Promise<boolean> {
    return await this.load().then(
      (v) => (rel === '.' || rel === '' ? v.allow.length === 0 : v.visible(rel)),
      () => false
    )
  }

  /** The answer for a folder this client may not put a file in. */
  async destinationRefusal(): Promise<Error> {
    return (await this.load()).assetRefusal()
  }

  /** The refusal for handing a file's contents to a client that sees only part
   *  of a server's vault. It holds until a server can say enough about a file
   *  for this check to be made here. */
  private refuseAssetBytes(): void {
    if (isMcpScopeRestricted(this.scope) && this.inner.kind === 'remote') {
      throw new Error(REMOTE_ASSET_BYTES)
    }
  }

  readAsset = async (rel: string): Promise<Uint8Array> => {
    const meta = await this.assetFor(rel, 'read')
    this.refuseAssetBytes()
    return await this.inner.readAsset(meta.path)
  }

  /** Only ever writes to the vault's assets folder, so that folder has to be
   *  shared. The name comes back from the backend, and a name that lands on a
   *  deny entry is undone rather than left where the client cannot see it. */
  importAsset = async (filename: string, bytes: Uint8Array): Promise<ImportedVaultAsset> => {
    this.need('write')
    const v = await this.load()
    const refused = new Error(
      "This assistant cannot add files: the vault's assets folder is not shared with it."
    )
    if (!v.visible(ASSETS_DIR) || !(await v.realDirs(ASSETS_DIR, () => this.knownAssetDirs(v)))) {
      throw refused
    }
    const got = await this.inner.importAsset(filename, bytes)
    if (!v.visible(got.path)) {
      await this.inner.deleteAsset(got.path).catch(() => undefined)
      throw refused
    }
    return got
  }

  /** Links are rewritten in visible notes only. A server rewrites every note
   *  itself, so a client that sees part of its vault is refused, as with
   *  renameNote. */
  renameAsset = async (rel: string, name: string): Promise<VaultAssetMeta> => {
    const meta = await this.assetFor(rel, 'write')
    const v = await this.load()
    if (!v.visible(path.posix.join(path.posix.dirname(meta.path), name))) {
      throw new Error('This assistant cannot give the file that name.')
    }
    if (!isMcpScopeRestricted(this.scope)) return await this.inner.renameAsset(meta.path, name)
    if (this.inner.kind === 'remote') throw new Error(REMOTE_ASSET_LINKS)
    return await this.inner.renameAsset(meta.path, name, v.visible)
  }

  moveAsset = async (rel: string, targetDir: string): Promise<VaultAssetMeta> => {
    const meta = await this.assetFor(rel, 'write')
    const v = await this.load()
    const dir = await this.assetDestination(v, targetDir)
    if (!isMcpScopeRestricted(this.scope)) return await this.inner.moveAsset(meta.path, dir)
    if (this.inner.kind === 'remote') throw new Error(REMOTE_ASSET_LINKS)
    return await this.inner.moveAsset(meta.path, dir, v.visible).catch((err: unknown) => {
      throw err instanceof AssetDestinationRefused ? v.assetRefusal() : err
    })
  }

  duplicateAsset = async (rel: string): Promise<VaultAssetMeta> => {
    const meta = await this.assetFor(rel, 'write')
    this.refuseAssetBytes()
    const v = await this.load()
    const ext = path.posix.extname(meta.name)
    const stem = ext ? meta.name.slice(0, -ext.length) : meta.name
    if (!v.visible(path.posix.join(path.posix.dirname(meta.path), `${stem} copy${ext}`))) {
      throw new Error('This assistant cannot give the file that name.')
    }
    const copy = await this.inner.duplicateAsset(meta.path)
    // A numbered name can land where the first name would not.
    if (!v.visible(copy.path)) {
      await this.inner.deleteAsset(copy.path).catch(() => undefined)
      throw new Error('This assistant cannot give the file that name.')
    }
    return copy
  }

  deleteAsset = async (rel: string): Promise<DeletedVaultAsset> =>
    await this.inner.deleteAsset((await this.assetFor(rel, 'write')).path)

  /** What was deleted from where the client can see. The store itself is
   *  internal; only its entries' original paths decide. */
  listDeletedAssets = async (): Promise<DeletedVaultAsset[]> => {
    const v = await this.load()
    return (await this.inner.listDeletedAssets()).filter((entry) => {
      const clean = cleanRequest(entry.path)
      return clean != null && !trimsDifferently(entry.path) && v.visible(clean)
    })
  }

  /** Takes only an entry this client can list, and the folder it returns to must
   *  still be a real one. */
  restoreDeletedAsset = async (deleted: DeletedVaultAsset): Promise<VaultAssetMeta> => {
    this.need('write')
    const v = await this.load()
    const entry = (await this.listDeletedAssets()).find((d) => d.undoToken === deleted.undoToken)
    if (
      !entry ||
      !(await v.realDirs(path.posix.dirname(cleanRequest(entry.path) ?? ''), () =>
        this.knownAssetDirs(v)
      ))
    ) {
      throw deletedAssetNotFound(deleted.undoToken)
    }
    const restored = await this.inner.restoreDeletedAsset(entry)
    // As with a copy: a number that landed out of view is undone.
    if (!v.visible(restored.path)) {
      await this.inner.deleteAsset(restored.path).catch(() => undefined)
      throw deletedAssetNotFound(deleted.undoToken)
    }
    return restored
  }

  vaultSettings = (): Promise<Record<string, unknown>> => this.inner.vaultSettings()

  /** For starting a daily note the way the app would. A template is not filed
   *  under any folder a scope can name and can hold anything, so a client that
   *  sees only part of the vault gets none. */
  listTemplates = async (): Promise<CustomTemplateFile[]> => {
    if (isMcpScopeRestricted(this.scope)) throw new Error(NOT_OFFERED)
    return await this.inner.listTemplates()
  }

  readNote = async (rel: string): Promise<NoteContent> =>
    await this.inner.readNote((await this.noteFor(rel, 'read')).path)

  writeNote = async (rel: string, body: string): Promise<NoteMeta> =>
    await this.inner.writeNote((await this.noteFor(rel, 'write')).path, body)

  createNote = async (
    folder: NoteFolder,
    title?: string,
    subpath = '',
    body?: string
  ): Promise<NoteMeta> => {
    this.need('write')
    const v = await this.load()
    const destination = await v.destination(folder, subpath)
    await v.refuseHiddenLanding(
      joinRel(v.bucketDir(folder), destination),
      sanitizeTitle(title ?? 'Untitled')
    )
    return await this.inner.createNote(folder, title, destination, body)
  }

  appendToNote = async (rel: string, text: string): Promise<NoteMeta> =>
    await this.inner.appendToNote((await this.noteFor(rel, 'write')).path, text)

  prependToNote = async (rel: string, text: string): Promise<NoteMeta> =>
    await this.inner.prependToNote((await this.noteFor(rel, 'write')).path, text)

  /**
   * The new name must be one the client can see. This engine's rename does
   * not rewrite inbound links at all, so it never writes into a note the
   * client cannot see; zn rewrites links in the notes it can see only. A
   * server rewrites inbound links itself, so it is given the notes this client
   * sees, and one too old to hold to them is not asked.
   */
  renameNote = async (rel: string, nextTitle: string): Promise<NoteMeta> => {
    const meta = await this.noteFor(rel, 'write')
    this.keepRecordPage(meta)
    const v = await this.load()
    const title = sanitizeTitle(nextTitle)
    // A server lists drawings as notes.
    const ext = /\.excalidraw$/i.test(meta.path) ? '.excalidraw' : '.md'
    const next = path.posix.join(path.posix.dirname(meta.path), `${title}${ext}`)
    if (!v.visible(next)) throw new Error('This assistant cannot give the note that name.')
    if (isMcpScopeRestricted(this.scope) && this.inner.kind === 'remote') {
      // The view holds no note that is a link: a write to one lands in what it names.
      const linking = v.notes.filter((note) => note.wikilinks.length > 0).map((note) => note.path)
      let renamed: NoteMeta | null | undefined
      try {
        renamed = await this.inner.renameNoteWithin?.(meta.path, title, next, linking)
      } catch (err) {
        if (err instanceof RemoteRequestError && err.status === 409) {
          throw new Error(`A note named "${title}" already exists in ${meta.folder}`)
        }
        throw err
      }
      if (!renamed) throw new Error(REMOTE_RENAME)
      return renamed
    }
    return await this.inner.renameNote(meta.path, nextTitle)
  }

  moveNote = async (rel: string, folder: NoteFolder, subpath: string): Promise<NoteMeta> => {
    const meta = await this.noteFor(rel, 'write')
    this.keepRecordPage(meta)
    const v = await this.load()
    const destination = await v.destination(folder, subpath)
    const dir = joinRel(v.bucketDir(folder), destination)
    const from = path.posix.dirname(meta.path)
    // A note moved to where it already is stays put, under its own name.
    if (dir !== (from === '.' ? '' : from)) {
      const ext = path.posix.extname(meta.path)
      await v.refuseHiddenLanding(dir, path.posix.basename(meta.path, ext), ext)
    }
    return await this.inner.moveNote(meta.path, folder, destination)
  }

  // Archiving and trashing are lifecycle exits: the note may leave what the
  // client sees, and the user can undo either in the app.
  /** A lifecycle move lands under the system folder at the note's own subpath,
   *  so a link on that way takes it elsewhere. A server refuses one below the
   *  system folder itself; this machine has no server to. */
  private async refuseLinkedExit(meta: NoteMeta, target: NoteFolder): Promise<void> {
    const v = await this.load()
    const bucket = v.bucketDir(target)
    if (v.isLinkedFolder(bucket)) throw v.createRefusal()
    if (this.inner.kind !== 'local') return
    const sub = folderSubpathOf(meta.path, meta.folder, v.primaryAtRoot, v.paths)
    if (await goesThroughLink(this.inner.root, joinRel(bucket, sub))) throw v.createRefusal()
  }

  /** What a server says when it turns away a move between system folders can
   *  name a link the client may not be shown, so it gets the same answer as on
   *  this machine. */
  private async answerRefusal(move: () => Promise<NoteMeta>): Promise<NoteMeta> {
    try {
      return await move()
    } catch (err) {
      if (err instanceof RemoteRequestError && (err.status === 400 || err.status === 404)) {
        throw (await this.load()).createRefusal()
      }
      throw err
    }
  }

  archiveNote = async (rel: string): Promise<NoteMeta> => {
    const meta = await this.noteFor(rel, 'write')
    this.keepRecordPage(meta)
    await this.refuseLinkedExit(meta, 'archive')
    return await this.answerRefusal(() => this.inner.archiveNote(meta.path))
  }

  moveToTrash = async (rel: string): Promise<NoteMeta> => {
    const meta = await this.noteFor(rel, 'write')
    this.keepRecordPage(meta)
    await this.refuseLinkedExit(meta, 'trash')
    return await this.answerRefusal(() => this.inner.moveToTrash(meta.path))
  }

  /** A note brought back must land where the client can see it: the same
   *  subpath under the folder it goes back to. The check folds case and accents,
   *  but the restore keeps the note's own spelling. Where they differ, the note
   *  would land somewhere other than what was checked: `archive/Pröjects` beside
   *  `Projects`, or a link beside a real folder. */
  private async restoreTarget(rel: string, folder: (meta: NoteMeta) => Promise<NoteFolder>): Promise<NoteMeta> {
    const meta = await this.noteFor(rel, 'write')
    const v = await this.load()
    const sub = folderSubpathOf(meta.path, meta.folder, v.primaryAtRoot, v.paths)
    if ((await v.destination(await folder(meta), sub)) !== sub) throw v.createRefusal()
    return meta
  }

  unarchiveNote = async (rel: string): Promise<NoteMeta> => {
    const meta = await this.restoreTarget(rel, async () => 'inbox')
    return await this.answerRefusal(() => this.inner.unarchiveNote(meta.path))
  }

  /** A trashed note goes back to the folder it was trashed from, which the
   *  trash origins record says: the Archive or Quick Notes as well as the notes
   *  area. On this machine that record is read first. A server keeps it to
   *  itself, so there the restore is checked where it landed, and a note that
   *  landed where the client may not write goes back to the trash. */
  restoreFromTrash = async (rel: string): Promise<NoteMeta> => {
    const target: { known: NoteFolder | null } = { known: null }
    const meta = await this.restoreTarget(rel, async (note) => {
      target.known = await this.inner.restoreDestination(note.path)
      return target.known ?? 'inbox'
    })
    const restored = await this.answerRefusal(() => this.inner.restoreFromTrash(meta.path))
    if (target.known == null && restored.folder !== 'inbox' && !(await this.load()).visible(restored.path)) {
      await this.inner.moveToTrash(restored.path)
      throw (await this.load()).createRefusal()
    }
    return restored
  }

  restoreDestination = async (rel: string): Promise<NoteFolder | null> => {
    const meta = await this.noteFor(rel, 'read')
    return await this.inner.restoreDestination(meta.path)
  }

  /** An allow entry can name one note, and its copy would land outside it. */
  duplicateNote = async (rel: string): Promise<NoteMeta> => {
    const meta = await this.noteFor(rel, 'write')
    this.keepRecordPage(meta)
    const v = await this.load()
    const ext = path.posix.extname(meta.path)
    const dir = path.posix.dirname(meta.path)
    const name = `${copyTitle(path.posix.basename(meta.path, ext))}${ext}`
    if (!v.visible(joinRel(dir === '.' ? '' : dir, name))) throw new Error(NO_COPY_NAME)
    const copy = await this.inner.duplicateNote(meta.path)
    // A numbered name can land where the first name would not.
    if (!v.visible(copy.path)) {
      await this.inner.deleteNote(copy.path).catch(() => undefined)
      throw new Error(NO_COPY_NAME)
    }
    return copy
  }

  deleteNote = async (rel: string): Promise<void> => {
    const meta = await this.noteFor(rel, 'write')
    this.keepRecordPage(meta)
    await this.inner.deleteNote(meta.path)
  }

  emptyTrash = async (): Promise<void> => {
    this.need('write')
    if (isMcpScopeRestricted(this.scope)) throw new Error(NOT_OFFERED)
    await this.inner.emptyTrash()
  }

  insertAtLine = async (rel: string, lineNumber: number, text: string): Promise<NoteMeta> =>
    await this.inner.insertAtLine((await this.noteFor(rel, 'write')).path, lineNumber, text)

  replaceInNote = async (
    rel: string,
    find: string,
    replace: string,
    occurrence: 'first' | 'all'
  ): Promise<{ meta: NoteMeta; replacements: number }> =>
    await this.inner.replaceInNote((await this.noteFor(rel, 'write')).path, find, replace, occurrence)

  createFolder = async (folder: NoteFolder, subpath: string): Promise<void> => {
    this.need('write')
    const v = await this.load()
    const sub = await v.destination(folder, subpath)
    if (!sub) throw new Error('Folder name is required')
    await this.inner.createFolder(folder, sub)
  }

  /**
   * A folder a client may rename or delete as a whole: visible, and holding
   * nothing hidden, or the operation would carry or destroy what the client
   * cannot see. The refusal for a folder that holds something hidden is the
   * one bit this tells a client, documented in the design.
   */
  private async wholeFolder(
    folder: NoteFolder,
    subpath: string,
    verb: string
  ): Promise<{ v: ScopeView; subpath: string }> {
    this.need('write')
    const v = await this.load()
    const found = v.folder(folder, subpath)
    if (!found) throw folderNotFound(subpath)
    if (v.denyInside(found.rel)) throw new Error(`This assistant cannot ${verb} that folder.`)
    return { v, subpath: found.entry.subpath }
  }

  renameFolder = async (
    folder: NoteFolder,
    oldSubpath: string,
    newSubpath: string
  ): Promise<string> => {
    const { v, subpath: oldSub } = await this.wholeFolder(folder, oldSubpath, 'rename')
    const newSub = await v.destination(folder, newSubpath)
    if (!newSub) throw new Error('Both old and new folder paths are required')
    return await this.inner.renameFolder(folder, oldSub, newSub)
  }

  deleteFolder = async (folder: NoteFolder, subpath: string): Promise<void> => {
    const { subpath: sub } = await this.wholeFolder(folder, subpath, 'delete')
    await this.inner.deleteFolder(folder, sub)
  }

  /** Filters before it limits: the inner walk stops at its limit, so
   *  filtering its first page would let hidden matches crowd out visible
   *  ones, and a short page would say how many hidden notes match. */
  searchText = async (query: string, limit: number): Promise<VaultTextSearchMatch[]> => {
    const v = await this.load()
    const cap = limit <= 0 ? 80 : limit
    const out: VaultTextSearchMatch[] = []
    for (const match of await this.inner.searchText(query, Number.MAX_SAFE_INTEGER)) {
      if (out.length >= cap) break
      const note = v.byPath.get(match.path)
      if (note && v.visible(note.path)) out.push(match)
    }
    return out
  }

  backlinks = async (rel: string): Promise<NoteMeta[]> => {
    const meta = await this.noteFor(rel, 'read')
    const v = await this.load()
    return (await this.inner.backlinks(meta.path)).filter(
      (note) => v.byPath.has(note.path) && v.visible(note.path)
    )
  }

  scanAllTasks = async (opts?: { includeExcluded?: boolean }): Promise<VaultTask[]> => {
    const v = await this.load()
    return (await this.inner.scanAllTasks(opts)).filter(
      (task) => v.byPath.has(task.sourcePath) && v.visible(task.sourcePath)
    )
  }

  scanTasksForPath = async (
    rel: string,
    opts?: { includeExcluded?: boolean }
  ): Promise<VaultTask[]> => {
    const meta = await this.noteFor(rel, 'read')
    return await this.inner.scanTasksForPath(meta.path, opts)
  }

  toggleTask = async (taskId: string): Promise<VaultTask | null> => {
    const hash = taskId.lastIndexOf('#')
    if (hash <= 0) throw new Error(`Task not found: ${taskId}`)
    const meta = await this.noteFor(taskId.slice(0, hash), 'write')
    return await this.inner.toggleTask(meta.path + taskId.slice(hash))
  }

  listComments = async (rel: string): Promise<NoteComment[]> =>
    await this.inner.listComments((await this.noteFor(rel, 'read')).path)

  writeComments = async (rel: string, comments: NoteCommentInput[]): Promise<NoteComment[]> =>
    await this.inner.writeComments((await this.noteFor(rel, 'comment')).path, comments)

  /** No tool reaches databases through the backend's own surface: the database
   *  tools go through databaseAccess, which says what the call may see. */
  databaseOps = (): DatabaseOps => {
    throw new Error(NOT_OFFERED)
  }

  /** The vault's own database operations after the access check, with this
   *  call's view of the vault. A page goes through the vault itself, past the
   *  record page rule of the note tools: its database is one the client sees. */
  async databaseAccess(access: McpAccess): Promise<DatabaseAccess> {
    this.need(access)
    const v = await this.load()
    const restricted = isMcpScopeRestricted(this.scope)
    return {
      ops: this.inner.databaseOps(),
      vault: this.inner,
      visible: v.visible,
      // A link is out of a path scope's view, and a write would land wherever
      // it leads.
      writablePage: (rel) => v.visible(rel) && (!restricted || v.byPath.has(rel)),
      refuseHiddenPage: (dir, title) => v.refuseHiddenLanding(dir, title),
      destination: (folder, subpath) => this.databaseDestination(folder, subpath)
    }
  }

  /** Where a new database would go: a folder create_note could use, and the last
   *  word on the database's own, whose name a counter may change. */
  async databaseDestination(folder: NoteFolder, subpath: string): Promise<DatabaseDestination> {
    const v = await this.load()
    return {
      subpath: await v.destination(folder, subpath),
      allow: async (formDir) => {
        if (!v.visible(formDir) || (await v.taken(formDir))) throw v.createRefusal()
      }
    }
  }

  /** The scope as vault_info reports it, with entries in the vault's
   *  spelling, or why it shares nothing. */
  async accessInfo(): Promise<McpScopeAccessInfo> {
    try {
      const v = await this.load()
      return mcpScopeAccessInfo(this.scope, v.allow, v.missingAllow)
    } catch (err) {
      return mcpScopeAccessInfo(
        this.scope,
        this.scope.allow,
        [],
        err instanceof Error ? err.message : String(err)
      )
    }
  }
}

/** What the database tools work with. A backend with no scope sees it all. */
export interface DatabaseAccess {
  ops: DatabaseOps
  /** Reads, writes and trashes record pages. */
  vault: VaultBackend
  /** Whether a vault path is shared: a database's folder, a record's page. */
  visible: (rel: string) => boolean
  /** Whether a record page may be rewritten or trashed. */
  writablePage: (rel: string) => boolean
  /** Refuses a new record page whose free name is a hidden path. */
  refuseHiddenPage: (dir: string, title: string) => Promise<void>
  /** Where a new database would go, or a refusal. */
  destination: (folder: NoteFolder, subpath: string) => Promise<DatabaseDestination>
}

export interface DatabaseDestination {
  /** The subpath in the vault's spelling. */
  subpath: string
  /** Refuses the folder the database is about to get when it may not have it. */
  allow: (formDir: string) => Promise<void>
}

/** The database tools' view of a backend, scoped or not. */
export async function databaseAccess(
  backend: VaultBackend,
  access: McpAccess
): Promise<DatabaseAccess> {
  if (backend instanceof ScopedBackend) return await backend.databaseAccess(access)
  return {
    ops: backend.databaseOps(),
    vault: backend,
    visible: () => true,
    writablePage: () => true,
    refuseHiddenPage: async () => undefined,
    // With no scope the same rules hold: never inside another database, a hidden
    // folder or a link, where no listing would find the new one.
    destination: (folder, subpath) =>
      new ScopedBackend(backend, { access: 'write', allow: [], deny: [] }).databaseDestination(
        folder,
        subpath
      )
  }
}

/** A call's backend under its scope; full access runs bare. */
export function scopeBackend(backend: VaultBackend, scope: McpScope | null | undefined): VaultBackend {
  return isMcpScopeActive(scope) ? new ScopedBackend(backend, scope) : backend
}

/**
 * Keeps the vault's absolute location out of a scoped client's errors: an
 * MCP-only client has no use for it, and it names the user's home folder.
 */
export function scrubVaultRoot(message: string, root: string, sep: string = path.sep): string {
  if (!root) return message
  // What follows the root is a vault path, written the way the tools report
  // one: forward slashes on every platform, so a Windows error names
  // `Projects/Plan.md`, not `Projects\Plan.md`. It runs to the next quote or
  // the end of the line, as Node's fs errors quote the path they name.
  const prefix = root + sep
  let out = ''
  let rest = message
  for (let at = rest.indexOf(prefix); at >= 0; at = rest.indexOf(prefix)) {
    out += rest.slice(0, at)
    rest = rest.slice(at + prefix.length)
    const end = rest.search(/['"\n]|$/)
    out += sep === '/' ? rest.slice(0, end) : rest.slice(0, end).split(sep).join('/')
    rest = rest.slice(end)
  }
  return (out + rest).split(root).join('the vault')
}
