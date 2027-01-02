import { readNoteCreatedAt, prepareNoteCreation, removeNoteCreation, startNoteCreation, noteMetadataPath } from '../main/note-creation-metadata'
import { noteCommentsPath, noteCommentsRoot, relocateFolderTrees, relocateNote } from '../main/note-sidecars'
import { agentEditFolderPath, removeAgentEditRecord } from '../main/agent-edit-files'
import { fileIdentity, isSameFile } from '../main/same-file'
import { readTrashOrigins, updateTrashOrigins } from '../main/trash-origins-file'
import { followMove, forgetTrashed, forgetTrashedUnder, restoreTarget } from '@shared/trash-origins'
import { atomicWriteTarget, isAtomicWriteTempPath, renameWithRetry, writeFileAtomic } from '@zennotes/cloud-node/atomic-write'
import { readSavedServerToken as readZnSavedServerToken } from '../main/remote/zn-credentials'
/**
 * Vault operations used by the MCP server. Mirrors the filesystem
 * behavior of src/main/vault.ts, but without Electron dependencies —
 * this runs as a plain Node process spawned by an MCP client.
 *
 * Operations are intentionally narrow: read the vault, modify notes,
 * move things between the four top-level folders. Nothing that
 * requires the renderer's Zustand store or a live app session.
 */

import { constants as fsConstants, promises as fs, type Dirent } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import os from 'node:os'
import { parse as parseToml } from 'smol-toml'
import { retitleLeadingHeading } from '@shared/note-heading-sync'
import { appendToBody, prependToBody } from '@shared/note-body-insert'
import { rewriteAssetReferences } from '@shared/asset-link-rename'
import { foldMcpScopePath } from '@shared/mcp-scope'
import { noteTurn } from './note-turns'
import { goQuote } from '@shared/mcp-scope'
import { IMAGE_FILE_EXTENSIONS } from '@shared/pasted-image'
import { normalizeNoteComments } from '@shared/note-comments'
import type { NoteComment, NoteCommentInput } from '@shared/ipc'
export type { NoteComment, NoteCommentInput }
import { inlineTaskField, noteTasksMode, toIsoDateLocal, type NoteTasksMode } from '@shared/tasks'
import { PLANNED_DAY_FIELD, parsePlannedDay } from '@shared/task-planning'
import { completeRecurringTaskAtIndex } from '@shared/task-recurrence'
import {
  isPathExcludedFromTasks,
  normalizeTasksExcludedFolders,
  normalizeTasksIncludedFolders,
  rewriteTasksFoldersForRename,
  tasksFolderListsForSettings
} from '@shared/tasks-excluded-folders'
import {
  isPathInTemplateFolder,
  normalizeTemplateFolderSettings,
  resolveTemplateFolder,
  rewriteTemplateFolderForRename
} from '@shared/template-folder'
import { normalizeOneLineSettings, rewriteOneLineForRename } from '@shared/one-line'
import {
  DEFAULT_TYPST_PREAMBLE_FOLDER,
  isTypstPreamblePath,
  resolveTypstPreambleFolder
} from '@shared/typst-preamble-folder'
import {
  isObsidianExcalidrawMarkdown,
  isObsidianExcalidrawPath
} from '@shared/excalidraw'
import { normalizeBaseUrl } from '../main/remote/connection'
import { buildOpenNoteDeepLink } from '../main/deep-links'

export type NoteFolder = 'inbox' | 'quick' | 'archive' | 'trash'
const FOLDERS: NoteFolder[] = ['inbox', 'quick', 'archive', 'trash']
const LIVE_FOLDERS: NoteFolder[] = ['inbox', 'quick', 'archive']
/** A database is a self-contained folder whose name ends with `.base`. Its data.csv
 *  and schema.json are never part of the MCP surface, and neither is the folder
 *  itself. Its record pages are notes to an assistant (below); the CLI's listings
 *  draw a database as one thing and leave them out. */
const isFormDirName = (name: string): boolean => name.toLowerCase().endsWith('.base')

const recordPageVaults = new Set<string>()

/**
 * Has the walks treat this vault's database record pages as notes, as a server's
 * listings do, so a client gets one answer wherever its vault is and a path scope
 * can name what it can see. The MCP server calls it for each vault it opens. Mirrors
 * `RecordPages` on the Vault in ZenNotes/tui.
 */
export function treatRecordPagesAsNotes(root: string): void {
  recordPageVaults.add(root)
}
const ASSETS_DIR = 'assets'
const PRIMARY_ATTACHMENTS_DIR = 'attachements'
const LEGACY_ATTACHMENTS_DIRS = [PRIMARY_ATTACHMENTS_DIR, '_assets']
export const ATTACHMENTS_DIRS = [ASSETS_DIR, ...LEGACY_ATTACHMENTS_DIRS]
const INTERNAL_VAULT_DIR = '.zennotes'
const VAULT_SETTINGS_FILE = 'vault.json'

export type PrimaryNotesLocation = 'inbox' | 'root'

/** Custom on-disk names for the four system folders (vault.json
 *  `systemFolderPaths`, #398): `{ trash: '99 - Deleted' }` makes that
 *  directory THE trash. Validation mirrors `normalizeSystemFolderPaths`
 *  in `@shared/system-folder-paths` — a synced copy, like the parsers in
 *  this file, because the MCP process cannot import the shared packages. */
type SystemFolderPathsMap = Partial<Record<NoteFolder, string>>

const RESERVED_FOLDER_PATH_NAMES = new Set([
  ASSETS_DIR,
  INTERNAL_VAULT_DIR,
  ...LEGACY_ATTACHMENTS_DIRS,
  'deleted-assets',
  'comments'
])

function validFolderPathName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 128) return null
  if (trimmed.includes('/') || trimmed.includes('\\')) return null
  if (trimmed === '.' || trimmed === '..' || trimmed.startsWith('.')) return null
  if (/[:*?"<>|#^[\]]/.test(trimmed)) return null
  if (RESERVED_FOLDER_PATH_NAMES.has(trimmed.toLowerCase())) return null
  return trimmed
}

async function readSystemFolderPaths(root: string): Promise<SystemFolderPathsMap> {
  const settingsPath = path.join(root, INTERNAL_VAULT_DIR, VAULT_SETTINGS_FILE)
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(await fs.readFile(settingsPath, 'utf8')) as Record<string, unknown>
  } catch {
    return {}
  }
  const value = raw['systemFolderPaths']
  if (!value || typeof value !== 'object') return {}
  const candidate = value as Partial<Record<NoteFolder, unknown>>
  const next: SystemFolderPathsMap = {}
  for (const folder of FOLDERS) {
    const p = validFolderPathName(candidate[folder])
    if (!p || p === folder) continue
    // Never let a folder claim ANOTHER folder's default name: a swap resolves
    // without collision but reads backwards everywhere.
    if (FOLDERS.some((other) => other !== folder && p.toLowerCase() === other)) continue
    next[folder] = p
  }
  // Drop entries whose resolved name collides with another folder's resolved
  // name (defaults included), matching the shared normalizer.
  let changed = true
  while (changed) {
    changed = false
    for (const folder of FOLDERS) {
      if (!next[folder]) continue
      const own = (next[folder] ?? folder).toLowerCase()
      for (const other of FOLDERS) {
        if (other === folder) continue
        if ((next[other] ?? other).toLowerCase() === own) {
          delete next[folder]
          changed = true
          break
        }
      }
    }
  }
  return next
}

function resolvedFolderDirName(folder: NoteFolder, paths: SystemFolderPathsMap): string {
  return paths[folder] ?? folder
}

/** The system folder that owns a top-level directory name, or null. Matches on
 *  RESOLVED names only, so with `inbox` remapped to `01 - Entry` a directory
 *  literally named `inbox/` is an ordinary user folder. Synced copy of
 *  `systemFolderForDirName` in `@shared/system-folder-paths`. */
function systemFolderForDirName(name: string, paths: SystemFolderPathsMap): NoteFolder | null {
  const lower = name.toLowerCase()
  for (const folder of FOLDERS) {
    if (resolvedFolderDirName(folder, paths).toLowerCase() === lower) return folder
  }
  return null
}

/** When the user has chosen `primaryNotesLocation: 'root'`, notes for the inbox
 *  folder live at the vault root. Skip these directory names while walking the
 *  root so we don't double-count quick/archive notes as inbox notes. Mirrors
 *  HIDDEN_PRIMARY_ROOT_NAMES in the desktop main process's vault.ts. */
function hiddenRootNamesWith(paths: SystemFolderPathsMap): Set<string> {
  const names = new Set<string>([...ATTACHMENTS_DIRS, INTERNAL_VAULT_DIR])
  // The RESOLVED directory of each non-primary system folder, not its default
  // name: once `quick` lives in `Fast/`, a leftover `quick/` is an ordinary
  // user folder and hiding it would swallow whatever the user put there.
  for (const folder of ['quick', 'archive', 'trash'] as NoteFolder[]) {
    names.add(resolvedFolderDirName(folder, paths))
  }
  return names
}

/** Read `.zennotes/vault.json` if present and pull out an explicit
 *  primaryNotesLocation setting. Returns null when the file is
 *  missing, unreadable (TCC), malformed, or doesn't include the
 *  field — callers fall back to layout inspection. */
async function readExplicitPrimaryNotesLocation(
  root: string
): Promise<PrimaryNotesLocation | null> {
  const settingsPath = path.join(root, INTERNAL_VAULT_DIR, VAULT_SETTINGS_FILE)
  try {
    const raw = await fs.readFile(settingsPath, 'utf8')
    const parsed = JSON.parse(raw) as { primaryNotesLocation?: unknown }
    if (parsed.primaryNotesLocation === 'root') return 'root'
    if (parsed.primaryNotesLocation === 'inbox') return 'inbox'
    return null
  } catch {
    return null
  }
}

/** How many "non-system" things sit directly at the vault root.
 *  Loose .md files and ordinary subfolders both count — both are
 *  strong signals the user organizes their vault flat-style. The
 *  four system folders (inbox/quick/archive/trash), attachments,
 *  and dotfiles are excluded. */
async function countLooseRootContent(root: string, paths: SystemFolderPathsMap): Promise<number> {
  let entries: import('node:fs').Dirent[]
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch {
    return 0
  }
  const hidden = hiddenRootNamesWith(paths)
  const inboxDir = resolvedFolderDirName('inbox', paths)
  let count = 0
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    if (hidden.has(entry.name)) continue
    if (entry.name === 'inbox' || entry.name === inboxDir) continue
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) count += 1
    else if (entry.isDirectory()) count += 1
  }
  return count
}

/** Decide whether this vault keeps its primary notes in `inbox/` or at the
 *  vault root. An explicit `primaryNotesLocation` in vault.json is the
 *  answer, exactly as it is for the app (`getVaultSettings` in
 *  main/vault.ts): the layout is consulted only when the file leaves the
 *  question open, because it is missing, unreadable (a TCC-restricted child
 *  process), or silent about it.
 *
 *  This used to be the other way round, with the layout outranking the file
 *  so that a vault switched to root mode but not yet migrated kept filing new
 *  notes next to its old ones in inbox/. That put the CLI and MCP at odds
 *  with the app on the very same vault: Settings said root, the app created
 *  notes at the root, and `zn create` and `create_note` kept writing into
 *  inbox/ while `vault_info` reported inbox (#745). The file wins now, on
 *  every side of the bridge.
 */
export async function readPrimaryNotesLocation(root: string): Promise<PrimaryNotesLocation> {
  const explicit = await readExplicitPrimaryNotesLocation(root)
  if (explicit) return explicit
  // Loose .md files or user folders at the root mean a flat, Obsidian-style
  // vault; anything else defaults to inbox, as a fresh ZenNotes vault does.
  // Mirrors inferPrimaryNotesLocation in main/vault.ts.
  const paths = await readSystemFolderPaths(root)
  return (await countLooseRootContent(root, paths)) >= 1 ? 'root' : 'inbox'
}

/** The absolute directory that holds notes for a given top-level
 *  folder, taking the vault's primaryNotesLocation into account. */
async function folderRoot(root: string, folder: NoteFolder): Promise<string> {
  const paths = await readSystemFolderPaths(root)
  if (folder !== 'inbox') return path.join(root, resolvedFolderDirName(folder, paths))
  const primary = await readPrimaryNotesLocation(root)
  return primary === 'root' ? root : path.join(root, resolvedFolderDirName('inbox', paths))
}

const FENCE_LINE_RE = /^(\s{0,3})(`{3,}|~{3,})/
// The task lines @shared/tasklists' TASK_LINE_RE matches, so the MCP scanner
// lists the tasks the app lists and counts them the same way: bullets,
// ordered lists (`1.` and `1)`) and quoted tasks (`> - [ ]`). Every state the
// app knows is recognized: `>` forwarded (#316), `-` cancelled (#450) and `/`
// in progress (#512). Groups: the state char, then the text after `]`.
const TASK_LINE_RE = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[([ xX>/-])\](.*)$/

export interface NoteMeta {
  path: string
  /** `zennotes://open?path=…` URL that focuses the app and opens this note.
   *  Meant for rendering `[title](link)` markdown when presenting notes to
   *  the user (#509). Clients pass `path` back to tools, never this. */
  link: string
  title: string
  folder: NoteFolder
  createdAt: number
  updatedAt: number
  size: number
  tags: string[]
  wikilinks: string[]
  excerpt: string
  /** Listed from a link rather than a file. Only a server's listing holds
   *  these, and marks them: what they read and write belongs to whatever the
   *  link names, so a scoped client treats them as absent. */
  symlink?: boolean
}

export interface NoteContent extends NoteMeta {
  body: string
}

export interface VaultTask {
  id: string
  sourcePath: string
  /** Deep link to the source note; same contract as NoteMeta.link. */
  link: string
  noteTitle: string
  noteFolder: NoteFolder
  lineNumber: number
  taskIndex: number
  rawText: string
  content: string
  checked: boolean
  /** True for a `[-]` cancelled task — intentionally abandoned (#450). */
  cancelled?: boolean
  /** True for a `[>]` forwarded record: the task moved to another note and a
   *  live copy exists there, so this line is history, not open work (#316).
   *  Without this flag the subtree forward (#611) doubled every carried task
   *  in MCP/CLI listings: the records read as open beside the live copies. */
  forwarded?: boolean
  /** True for a `[/]` task in progress: started, not finished (#512). Still
   *  open work, unlike checked/cancelled. */
  inProgress?: boolean
  due?: string
  priority?: 'high' | 'med' | 'low'
  waiting: boolean
  /** The column the task sits in on a Kanban board grouped by status, read as
   *  the app reads it: a task note's frontmatter `status:` (`open` when it has
   *  none), a checkbox line's `@status:`, or else the frontmatter `status:` of
   *  the note the line is in. Lower-cased; absent when a line has none. The
   *  `@status:` token stays in `content`, as every field does in this grammar
   *  (ZenNotes/zennotes#941). */
  status?: string
  tags: string[]
  /** How this task is stored. `'file'` is a whole-note task (TaskNotes-style: a
   *  `.md` file tagged `task`, metadata in frontmatter); `'inline'` (the default
   *  when absent) is a classic `- [ ]` checkbox line. */
  kind?: 'inline' | 'file'
  /** The planned day (#1119), ISO YYYY-MM-DD: the day the task is meant to be
   *  worked on, apart from `due`. A task note's frontmatter `scheduled:`, a
   *  checkbox line's `@scheduled:` (which stays in `content`, as every field
   *  does in this grammar). Absent when the task has none, or the value is
   *  not a date. */
  scheduled?: string
  /** ISO YYYY-MM-DD completion date (frontmatter `completedDate`). File-tasks. */
  completedDate?: string
}

/* ---------- Path + config helpers ------------------------------------ */

function userDataDir(): string {
  // Test/automation hook: point the CLI and MCP server at an explicit
  // config directory instead of the per-OS Electron location.
  const override = process.env.ZENNOTES_CONFIG_DIR?.trim()
  if (override) return path.resolve(override)

  // Mirror Electron's `app.getPath('userData')` for product name "ZenNotes".
  const home = os.homedir()
  switch (process.platform) {
    case 'darwin':
      return path.join(home, 'Library', 'Application Support', 'ZenNotes')
    case 'win32':
      return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'ZenNotes')
    default:
      return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'ZenNotes')
  }
}

async function readConfigFile(): Promise<Record<string, unknown> | null> {
  const configPath = path.join(userDataDir(), 'zennotes.config.json')
  try {
    const raw = await fs.readFile(configPath, 'utf8')
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export async function readVaultRootFromConfig(): Promise<string | null> {
  const parsed = await readConfigFile()
  const vaultRoot = parsed?.vaultRoot
  return typeof vaultRoot === 'string' && vaultRoot.trim() ? vaultRoot : null
}

/** Directory of the portable TOML preferences (#203). Mirrors `getConfigDir`
 *  in main/app-config.ts, which reaches it through Electron's `app`; this
 *  process has none. Note this is NOT `userDataDir()` above; the portable
 *  prefs live beside it, in an XDG-style location the user can sync. */
export function portableConfigDir(): string {
  const explicit = process.env.ZENNOTES_CONFIG_DIR?.trim()
  if (explicit) return explicit
  const xdg = process.env.XDG_CONFIG_HOME?.trim()
  if (xdg) return path.join(xdg, 'zennotes')
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA?.trim()
    return path.join(appData || path.join(os.homedir(), 'AppData', 'Roaming'), 'zennotes')
  }
  return path.join(os.homedir(), '.config', 'zennotes')
}

/**
 * The token `zn connect` saved for a server, or null (#830): zn's
 * credentials.toml beside config.toml, read under zn's rules (see
 * main/remote/zn-credentials). Settings → Connectors can put the app's own token
 * there too.
 */
export async function readSavedServerToken(baseUrl: string): Promise<string | null> {
  return await readZnSavedServerToken(portableConfigDir(), baseUrl)
}

/**
 * The user's "Sync title heading on rename" preference (#455).
 *
 * The portable config file is the source of truth for this pref, and a vault
 * renamed through MCP is the same vault the app renames, so both must obey it.
 * Defaults to on, matching PORTABLE_DEFAULTS, when the file is missing (a
 * fresh install, or a user who never changed the setting).
 */
async function readSyncTitleHeadingOnRename(): Promise<boolean> {
  try {
    const raw = await fs.readFile(path.join(portableConfigDir(), 'config.toml'), 'utf8')
    const parsed = parseToml(raw) as { editor?: { sync_title_heading_on_rename?: unknown } }
    const value = parsed.editor?.sync_title_heading_on_rename
    return typeof value === 'boolean' ? value : true
  } catch {
    return true
  }
}

export interface KnownVault {
  root: string
  name: string
  lastOpenedAt: number | null
}

/**
 * Every vault the app knows about: the `localVaults` list it maintains,
 * plus the active `vaultRoot` if it isn't listed (legacy configs).
 * Sorted most recently opened first.
 */
export async function readKnownVaultsFromConfig(): Promise<KnownVault[]> {
  const parsed = await readConfigFile()
  const seen = new Set<string>()
  const out: KnownVault[] = []

  const rawList = Array.isArray(parsed?.localVaults) ? parsed.localVaults : []
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue
    const { root, name, lastOpenedAt } = entry as Record<string, unknown>
    if (typeof root !== 'string' || !root.trim()) continue
    const resolved = path.resolve(root)
    if (seen.has(resolved)) continue
    seen.add(resolved)
    out.push({
      root: resolved,
      name: typeof name === 'string' && name.trim() ? name : path.basename(resolved),
      lastOpenedAt: typeof lastOpenedAt === 'number' ? lastOpenedAt : null
    })
  }

  const active = typeof parsed?.vaultRoot === 'string' ? parsed.vaultRoot.trim() : ''
  if (active && !seen.has(path.resolve(active))) {
    const resolved = path.resolve(active)
    out.push({ root: resolved, name: path.basename(resolved), lastOpenedAt: null })
  }

  out.sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))
  return out
}

export interface KnownRemoteProfile {
  id: string
  name: string
  baseUrl: string
  authToken: string | null
  lastConnectedAt: number | null
}

/**
 * Every ZenNotes server the app has been connected to, newest first. The
 * desktop app writes these under `remoteWorkspaceProfiles` when you use
 * Settings → Vault → "Connect to Server..."; the CLI reads the same list so
 * `--server <name>` names a server you already set up in the GUI (#493).
 *
 * The legacy single-server `remoteWorkspace` key is folded in too, matching
 * how the main process migrates it, so a config written before profiles
 * existed still gives the CLI something to name.
 */
export async function readRemoteProfilesFromConfig(): Promise<KnownRemoteProfile[]> {
  const parsed = await readConfigFile()
  const out: KnownRemoteProfile[] = []
  const seenBaseUrls = new Set<string>()

  const rawList = Array.isArray(parsed?.remoteWorkspaceProfiles)
    ? parsed.remoteWorkspaceProfiles
    : []
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue
    const { id, name, baseUrl, authToken, lastConnectedAt } = entry as Record<string, unknown>
    if (typeof baseUrl !== 'string' || !baseUrl.trim()) continue
    if (typeof name !== 'string' || !name.trim()) continue
    const normalizedUrl = normalizeBaseUrl(baseUrl)
    seenBaseUrls.add(normalizedUrl)
    out.push({
      id: typeof id === 'string' && id.trim() ? id : normalizedUrl,
      name: name.trim(),
      baseUrl: normalizedUrl,
      authToken: typeof authToken === 'string' && authToken.trim() ? authToken : null,
      lastConnectedAt: typeof lastConnectedAt === 'number' ? lastConnectedAt : null
    })
  }

  const legacy = parsed?.remoteWorkspace
  if (legacy && typeof legacy === 'object') {
    const { baseUrl, authToken } = legacy as Record<string, unknown>
    if (typeof baseUrl === 'string' && baseUrl.trim()) {
      const normalizedUrl = normalizeBaseUrl(baseUrl)
      if (!seenBaseUrls.has(normalizedUrl)) {
        out.push({
          id: normalizedUrl,
          name: 'ZenNotes Server',
          baseUrl: normalizedUrl,
          authToken: typeof authToken === 'string' && authToken.trim() ? authToken : null,
          lastConnectedAt: null
        })
      }
    }
  }

  out.sort((a, b) => (b.lastConnectedAt ?? 0) - (a.lastConnectedAt ?? 0))
  return out
}

/**
 * The workspace the desktop app currently has open: a vault on disk, or a
 * self-hosted server. A flag-less `zn` and `zn mcp` follow this, so an agent
 * talks to the vault the user is looking at rather than the last local one
 * (#688). The app keeps server tokens in the OS secret store, which a plain
 * Node process cannot read, so the token here is only ever the legacy
 * plaintext one a pre-profile config may still carry; callers layer
 * `--token`, `ZENNOTES_REMOTE_TOKEN` and the token `zn connect` saved on top
 * (`resolveServerToken` in cli/vault-target).
 */
export type ActiveWorkspace =
  | { kind: 'local'; root: string | null }
  | {
      kind: 'remote'
      baseUrl: string
      name: string
      profileId: string | null
      authToken: string | null
    }

export async function readActiveWorkspaceFromConfig(): Promise<ActiveWorkspace> {
  const parsed = await readConfigFile()
  const vaultRoot = parsed?.vaultRoot
  const root = typeof vaultRoot === 'string' && vaultRoot.trim() ? vaultRoot : null
  if (parsed?.workspaceMode !== 'remote') return { kind: 'local', root }
  const remote = parsed.remoteWorkspace
  const rawBaseUrl =
    remote && typeof remote === 'object' ? (remote as Record<string, unknown>).baseUrl : null
  if (typeof rawBaseUrl !== 'string' || !rawBaseUrl.trim()) return { kind: 'local', root }
  const baseUrl = normalizeBaseUrl(rawBaseUrl)
  const configuredProfileId =
    typeof parsed.remoteWorkspaceProfileId === 'string' && parsed.remoteWorkspaceProfileId.trim()
      ? parsed.remoteWorkspaceProfileId
      : null
  const profiles = await readRemoteProfilesFromConfig()
  const profile =
    (configuredProfileId && profiles.find((p) => p.id === configuredProfileId)) ||
    profiles.find((p) => p.baseUrl === baseUrl) ||
    null
  const legacyToken = (remote as Record<string, unknown>).authToken
  return {
    kind: 'remote',
    baseUrl,
    name: profile?.name ?? '',
    profileId: profile?.id ?? configuredProfileId,
    authToken:
      profile?.authToken ??
      (typeof legacyToken === 'string' && legacyToken.trim() ? legacyToken : null)
  }
}

function expandHome(target: string): string {
  if (target === '~') return os.homedir()
  if (target.startsWith('~/') || target.startsWith(`~${path.sep}`)) {
    return path.join(os.homedir(), target.slice(2))
  }
  return target
}

/**
 * Resolve a `--vault` selector to a vault root. Names from the app's
 * known-vault list match first (case-insensitive); anything else is
 * treated as a directory path. Errors name the available vaults so a
 * typo is self-correcting.
 */
export async function resolveVaultSelector(selector: string): Promise<string> {
  const trimmed = selector.trim()
  const known = await readKnownVaultsFromConfig()

  // The name the app shows, then the folder's own: a vault renamed in the
  // app (#692) answers to both, so a script written before the rename keeps
  // working. Same ambiguity rule for either.
  const wanted = trimmed.toLowerCase()
  const byDisplayName = known.filter((vault) => vault.name.toLowerCase() === wanted)
  const byName =
    byDisplayName.length > 0
      ? byDisplayName
      : known.filter((vault) => path.basename(vault.root).toLowerCase() === wanted)
  if (byName.length === 1) {
    const root = byName[0].root
    try {
      const stat = await fs.stat(root)
      if (stat.isDirectory()) return root
    } catch {
      // fall through to the descriptive error below
    }
    throw new Error(
      `Vault "${byName[0].name}" points to ${root}, which is missing. Open it in ZenNotes again or pass a path.`
    )
  }
  if (byName.length > 1) {
    const roots = byName.map((vault) => vault.root).join(', ')
    throw new Error(`Multiple vaults are named "${trimmed}" (${roots}). Pass the path instead.`)
  }

  const abs = path.resolve(expandHome(trimmed))
  try {
    const stat = await fs.stat(abs)
    if (stat.isDirectory()) return abs
  } catch {
    // not a directory either — build the descriptive error below
  }

  const names = known.map((vault) => vault.name).join(', ')
  throw new Error(
    names
      ? `No vault named "${trimmed}". Known vaults: ${names}. You can also pass a directory path.`
      : `No vault named "${trimmed}" and no such directory. Pass a vault directory path.`
  )
}

export async function resolveVaultRoot(selector?: string): Promise<string> {
  if (selector?.trim()) return resolveVaultSelector(selector)
  const fromEnv = process.env.ZENNOTES_VAULT?.trim()
  if (fromEnv) return path.resolve(fromEnv)
  const fromConfig = await readVaultRootFromConfig()
  if (fromConfig) return path.resolve(fromConfig)
  throw new Error(
    'No ZenNotes vault is configured. Open ZenNotes once and pick a vault, or set the ZENNOTES_VAULT environment variable.'
  )
}

function toPosix(p: string): string {
  return p.split(path.sep).join('/')
}

/**
 * Resolve a vault-relative path under `root`, refusing anything that lands
 * outside it: through `..`, or through a symbolic link on the way whose target
 * is outside. Components that do not exist yet are left alone (they cannot be
 * links until they are created). This used to be lexical only, so read_note
 * through `Projects/link -> /elsewhere` returned a file from outside the
 * vault, which zn's SafeJoin (internal/vault/paths.go in ZenNotes/tui) has
 * always refused; the walk below mirrors it.
 */
async function resolveSafe(root: string, rel: string): Promise<string> {
  const rootAbs = path.resolve(root)
  const abs = path.resolve(rootAbs, rel)
  if (abs !== rootAbs && !abs.startsWith(rootAbs + path.sep)) {
    throw new Error(`Path escapes vault: ${rel}`)
  }
  if (abs === rootAbs) return abs
  let rootReal: string
  try {
    rootReal = await fs.realpath(rootAbs)
  } catch {
    return abs
  }
  let walk = rootAbs
  for (const part of path.relative(rootAbs, abs).split(path.sep)) {
    walk = path.join(walk, part)
    let info
    try {
      info = await fs.lstat(walk)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR') return abs
      throw err
    }
    if (!info.isSymbolicLink()) continue
    const target = await fs.realpath(walk)
    const back = path.relative(rootReal, target)
    if (back === '..' || back.startsWith(`..${path.sep}`) || path.isAbsolute(back)) {
      throw new Error(`Path escapes vault: ${rel}`)
    }
    walk = target
  }
  return abs
}

/** Whether a top-level name is one the root walk hides: the internal dir, an
 *  attachments dir or another bucket's directory. A different spelling still
 *  is one when it names the same directory on disk, as a case variant does on
 *  macOS and Windows. Mirrors isHiddenTopName in ZenNotes/tui. */
async function isHiddenTopName(
  root: string,
  name: string,
  paths: SystemFolderPathsMap
): Promise<boolean> {
  const hidden = hiddenRootNamesWith(paths)
  if (hidden.has(name)) return true
  const variants = [...hidden].filter((h) => h.toLowerCase() === name.toLowerCase())
  if (variants.length === 0) return false
  const identity = (p: string) => fs.lstat(p, { bigint: true }).catch(() => null)
  const self = await identity(path.join(root, name))
  if (!self) return false
  for (const variant of variants) {
    const other = await identity(path.join(root, variant))
    if (other && isSameFile(self, other)) return true
  }
  return false
}

/** The bucket a note (`isDir` false) or folder (`isDir` true) at `abs`
 *  belongs to as the listings see it, or null. They never descend into a dot
 *  directory at any depth, nor show the internal dir, an attachments dir or
 *  another bucket's directory as part of the inbox, so neither does this. */
async function classifyPath(root: string, abs: string, isDir: boolean): Promise<NoteFolder | null> {
  const rel = toPosix(path.relative(root, abs))
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null
  const segments = rel.split('/')
  const dirs = isDir ? segments : segments.slice(0, -1)
  if (dirs.some((segment) => segment.startsWith('.'))) return null
  const folder = await folderOf(root, abs)
  if (folder !== 'inbox') return folder
  return (await isHiddenTopName(root, segments[0], await readSystemFolderPaths(root)))
    ? null
    : folder
}

/**
 * Resolve a note a tool reads, edits, moves or deletes, and refuse anything
 * outside the note folders BEFORE it is touched. The edits used to write first
 * and check after, so `write_note` on `.zennotes/...` created the file and
 * only then reported an error; the moves and delete_note never checked, so
 * move_note carried `.zennotes/vault.json` into a note folder for read_note to
 * read, and archive_note, move_to_trash and delete_note took it away.
 */
async function resolveNote(root: string, rel: string): Promise<{ abs: string; folder: NoteFolder }> {
  const abs = await resolveSafe(root, rel)
  const folder = await classifyPath(root, abs, false)
  if (!folder) throw new Error(`Note not in a known folder: ${rel}`)
  return { abs, folder }
}

/**
 * The directory a create, move, rename or delete names by bucket and subpath.
 * It must be a folder the listings show in that bucket: a subpath through a
 * dot directory, or one that reaches the internal dir, an attachments dir or
 * another bucket (in root mode the inbox IS the vault root, so all of them sit
 * one level down) is refused. A subpath that resolves to nothing, `x/..`
 * included, is the bucket root itself, which callers that need a subfolder
 * refuse: delete_folder on `x/..` once removed the whole vault in root mode.
 * Mirrors bucketDir in ZenNotes/tui.
 */
async function bucketDir(root: string, folder: NoteFolder, subpath: string): Promise<string> {
  const base = path.resolve(await folderRoot(root, folder))
  const clean = subpath.replace(/^\/+|\/+$/g, '')
  if (!clean) return base
  const abs = await resolveSafe(base, clean)
  if (abs === base) return base
  if ((await classifyPath(root, abs, true)) !== folder) {
    throw new Error(`Not a note folder: ${clean}`)
  }
  return abs
}

async function folderOf(root: string, abs: string): Promise<NoteFolder | null> {
  const rel = toPosix(path.relative(root, abs))
  if (!rel || rel.startsWith('..')) return null
  const top = rel.split('/')[0]
  const paths = await readSystemFolderPaths(root)
  const system = systemFolderForDirName(top, paths)
  if (system) return system
  // Root-level files belong to inbox in `primaryNotesLocation: 'root'`
  // mode. Hidden names (.zennotes, attachments, system folders) are
  // not notes — return null so they're rejected.
  if (!top || top.startsWith('.') || hiddenRootNamesWith(paths).has(top)) return null
  return 'inbox'
}

/* ---------- Markdown parsing ----------------------------------------- */

/**
 * Blank out fenced and inline code so the #tag / [[link]] / excerpt scanners
 * never read code as content. Line-based and indentation-tolerant: a fence
 * nested under a list item is still a code block (#293). Mirrors
 * `stripCodeContent` in apps/desktop/src/main/vault.ts,
 * packages/shared-domain/src/tag-scan.ts, packages/app-core/src/lib/wikilinks.ts, and
 * internal/vault/parse.go in ZenNotes/znserver — keep all five in sync.
 */
function stripCodeContent(body: string): string {
  if (!body.includes('`') && !body.includes('~')) return body
  const lines = body.split('\n')
  let inFence = false
  let fenceChar = ''
  let fenceLen = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string
    // `.` never matches `\r`, so the `\r?` is what lets a CRLF-saved fence line match.
    const m = /^[ \t]*(`{3,}|~{3,})(.*)\r?$/.exec(line)
    if (m) {
      const marker = m[1] as string
      const char = marker[0] as string
      const rest = m[2] as string
      if (!inFence) {
        // A backtick fence's info string may not contain a backtick (CommonMark).
        if (char === '~' || !rest.includes('`')) {
          inFence = true
          fenceChar = char
          fenceLen = marker.length
          lines[i] = ' '
          continue
        }
      } else if (char === fenceChar && marker.length >= fenceLen && rest.trim() === '') {
        inFence = false
        lines[i] = ' '
        continue
      }
    }
    if (inFence) lines[i] = ' '
  }
  return lines.join('\n').replace(/`[^`\n]*`/g, ' ')
}

/** Frontmatter `tags` plus inline `#tags`. A bare scalar splits on commas and
 *  whitespace, since `tags: daily, work` is two tags and a tag can contain
 *  neither. Kept in sync with `frontmatterTags` in
 *  packages/shared-domain/src/frontmatter.ts (#444). */
function extractTags(body: string): string[] {
  const seen = new Set<string>()
  const fm = body.match(FRONTMATTER_RE)
  for (const raw of asArray(fm ? parseTaskFrontmatter(fm[1] ?? '').tags : undefined)) {
    for (const part of raw.trim().split(/[,\s]+/)) {
      const normalized = part.replace(/^#/, '').trim()
      if (normalized) seen.add(normalized)
    }
  }

  const markdownBody = body.replace(FRONTMATTER_RE, '')
  const stripped = stripCodeContent(markdownBody)
  const matches = stripped.match(/(?:^|\s)#(\p{L}[\p{L}\p{M}\p{Join_C}\d_/-]*)/gu) || []
  for (const m of matches) seen.add(m.trim().slice(1))
  return [...seen]
}

function extractWikilinks(body: string): string[] {
  const stripped = stripCodeContent(body)
  // A table escapes the separator as `\|`; the backslash is not the target's.
  const re = /\[\[([^\]|]+?)(?:\\?\|[^\]]+)?\]\]/g
  const seen = new Set<string>()
  let m: RegExpExecArray | null
  while ((m = re.exec(stripped)) !== null) {
    const target = m[1].trim()
    if (target && target !== '\\') seen.add(target)
  }
  return [...seen]
}

function buildExcerpt(body: string): string {
  const withoutFront = body.replace(/^---\n[\s\S]*?\n---\n/, '')
  const text = stripCodeContent(withoutFront)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a)
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.slice(0, 220)
}

async function readMeta(root: string, abs: string, folder: NoteFolder): Promise<NoteMeta> {
  const stat = await fs.stat(abs)
  let body = ''
  try {
    body = await fs.readFile(abs, 'utf8')
  } catch {
    /* treat as empty */
  }
  const rel = toPosix(path.relative(root, abs))
  // Typst preambles hold Typst source, whose `#let` / `#var` tokens are
  // variables rather than tags (#562). Skipped here so agents see the same tag
  // list the app does; everything else about the note is reported as usual.
  const isPreamble = isTypstPreamblePath(rel, await readTypstPreambleFolder(root))
  return {
    path: rel,
    link: buildOpenNoteDeepLink(rel),
    title: path.basename(abs, path.extname(abs)),
    folder,
    createdAt: await readNoteCreatedAt(root, rel, stat.birthtimeMs || stat.ctimeMs),
    updatedAt: stat.mtimeMs,
    size: stat.size,
    tags: isPreamble ? [] : extractTags(body),
    wikilinks: extractWikilinks(body),
    excerpt: buildExcerpt(body)
  }
}

/* ---------- Listing --------------------------------------------------- */

export async function listNotes(root: string): Promise<NoteMeta[]> {
  const hiddenRootNames = hiddenRootNamesWith(await readSystemFolderPaths(root))
  const out: NoteMeta[] = []
  const walk = async (
    folder: NoteFolder,
    dirAbs: string,
    topAbs: string,
    isPrimaryRoot: boolean
  ): Promise<void> => {
    let entries
    try {
      entries = await fs.readdir(dirAbs, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(dirAbs, entry.name)
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.')) continue
        // A database folder, whose pages are notes only where that was asked for.
        if (isFormDirName(entry.name) && !recordPageVaults.has(root)) continue
        // When walking the vault root in primary='root' mode, system
        // subdirectories (quick/, archive/, trash/, attachments) are
        // not part of inbox — they're walked separately as their own
        // top-level folder.
        if (isPrimaryRoot && dirAbs === topAbs && hiddenRootNames.has(entry.name)) {
          continue
        }
        await walk(folder, full, topAbs, isPrimaryRoot)
        continue
      }
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        out.push(await readMeta(root, full, folder))
      }
    }
  }
  for (const folder of FOLDERS) {
    const topAbs = await folderRoot(root, folder)
    const isPrimaryRoot = folder === 'inbox' && path.resolve(topAbs) === path.resolve(root)
    await walk(folder, topAbs, topAbs, isPrimaryRoot)
  }
  return out
}

export async function listFolders(root: string): Promise<{ folder: NoteFolder; subpath: string }[]> {
  const hiddenRootNames = hiddenRootNamesWith(await readSystemFolderPaths(root))
  const out: { folder: NoteFolder; subpath: string }[] = []
  for (const folder of FOLDERS) {
    const topAbs = await folderRoot(root, folder)
    const isPrimaryRoot = folder === 'inbox' && path.resolve(topAbs) === path.resolve(root)
    const walk = async (dirAbs: string, subpath: string): Promise<void> => {
      let entries
      try {
        entries = await fs.readdir(dirAbs, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.')) continue
        if (isFormDirName(e.name)) continue // database folder — not a user folder
        if (isPrimaryRoot && dirAbs === topAbs && hiddenRootNames.has(e.name)) {
          continue
        }
        const nextSub = subpath ? `${subpath}/${e.name}` : e.name
        out.push({ folder, subpath: nextSub })
        await walk(path.join(dirAbs, e.name), nextSub)
      }
    }
    await walk(topAbs, '')
  }
  return out
}

/** Every `.base` database folder as a (folder, subpath) entry — the companion
 *  to listFolders, which deliberately hides them from user-folder listings.
 *  Same walk, opposite filter; a `.base` folder is never descended into. (#556) */
export async function listDatabaseDirs(
  root: string
): Promise<{ folder: NoteFolder; subpath: string }[]> {
  const hiddenRootNames = hiddenRootNamesWith(await readSystemFolderPaths(root))
  const out: { folder: NoteFolder; subpath: string }[] = []
  for (const folder of FOLDERS) {
    const topAbs = await folderRoot(root, folder)
    const isPrimaryRoot = folder === 'inbox' && path.resolve(topAbs) === path.resolve(root)
    const walk = async (dirAbs: string, subpath: string): Promise<void> => {
      let entries
      try {
        entries = await fs.readdir(dirAbs, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.')) continue
        if (isPrimaryRoot && dirAbs === topAbs && hiddenRootNames.has(e.name)) {
          continue
        }
        const nextSub = subpath ? `${subpath}/${e.name}` : e.name
        if (isFormDirName(e.name)) {
          out.push({ folder, subpath: nextSub })
          continue
        }
        await walk(path.join(dirAbs, e.name), nextSub)
      }
    }
    await walk(topAbs, '')
  }
  return out
}

export interface VaultAssetMeta {
  path: string
  name: string
  size: number
  updatedAt: number
  /** Listed from a link rather than a file. Only a server's listing holds
   *  these, and marks them; see NoteMeta.symlink. */
  symlink?: boolean
  /** After a rename or move: the notes it could not read or write, whose links
   *  may still use the old name. */
  linksNotUpdated?: string[]
}

export interface DeletedVaultAsset {
  path: string
  name: string
  undoToken: string
  deletedAt: string
}

export type ImportedVaultAssetKind = 'image' | 'pdf' | 'audio' | 'video' | 'file'

export interface ImportedVaultAsset {
  name: string
  path: string
  markdown: string
  kind: ImportedVaultAssetKind
}

/** Every loose file in the vault, as the server and the app's Assets view list
 *  them. Notes, drawings, database folders, hidden and internal files and
 *  symbolic links are not attachments, but a link at an attachment folder's own
 *  name is walked, as the app walks it. A path scope hides that folder itself
 *  (ScopedBackend). A folder that cannot be read is left out of the listing. */
export async function listAssets(root: string): Promise<VaultAssetMeta[]> {
  const out: VaultAssetMeta[] = []
  const walk = async (dirAbs: string): Promise<void> => {
    let entries: Dirent[]
    try {
      entries = await fs.readdir(dirAbs, { withFileTypes: true })
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (dirAbs !== root || code === 'ENOENT' || code === 'EACCES' || code === 'EPERM') return
      throw err
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      if (entry.name.startsWith('.') || isAtomicWriteTempPath(entry.name)) continue
      const full = path.join(dirAbs, entry.name)
      if (entry.isDirectory()) {
        if (!isFormDirName(entry.name)) await walk(full)
        continue
      }
      if (!entry.isFile()) continue
      const lower = entry.name.toLowerCase()
      if (lower.endsWith('.md') || lower.endsWith('.excalidraw')) continue
      try {
        out.push(assetMeta(root, full, await fs.lstat(full)))
      } catch {
        // Gone since the directory was read.
      }
    }
  }
  await walk(root)
  for (const dir of ATTACHMENTS_DIRS) {
    const full = path.join(root, dir)
    const linked = await fs.lstat(full).then(
      (info) => info.isSymbolicLink(),
      () => false
    )
    if (!linked) continue
    const isFolder = await fs.stat(full).then(
      (info) => info.isDirectory(),
      () => false
    )
    if (isFolder) await walk(full)
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt)
  return out
}

function assetMeta(root: string, abs: string, stat: { size: number; mtimeMs: number }): VaultAssetMeta {
  return {
    path: toPosix(path.relative(root, abs)),
    name: path.basename(abs),
    size: stat.size,
    updatedAt: Math.trunc(stat.mtimeMs)
  }
}

async function assetMetaForPath(root: string, abs: string): Promise<VaultAssetMeta> {
  return assetMeta(root, abs, await fs.stat(abs))
}

function trimVaultRelative(rel: string): string {
  return rel.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

async function assertAssetFile(root: string, rel: string): Promise<{ rel: string; abs: string }> {
  const normalized = trimVaultRelative(rel)
  if (!normalized) throw new Error('asset path is required')
  if (normalized.split('/').includes(INTERNAL_VAULT_DIR)) {
    throw new Error('cannot modify internal ZenNotes files')
  }
  if (path.extname(normalized).toLowerCase() === '.md') {
    throw new Error('use note actions to modify markdown notes')
  }
  const abs = await resolveSafe(root, normalized)
  const info = await fs.stat(abs)
  if (info.isDirectory()) throw new Error('asset path is not a file')
  return { rel: toPosix(path.relative(root, abs)), abs }
}

function cleanAssetFilename(name: string): string {
  const raw = name.trim()
  if (/[\\/]/.test(raw)) throw new Error('use only a file name')
  const trimmed = path.basename(raw)
  if (!trimmed || trimmed === '.' || trimmed === '..') throw new Error('asset name is required')
  if (path.extname(trimmed).toLowerCase() === '.md') {
    throw new Error('use note actions for markdown notes')
  }
  return trimmed
}

async function uniqueAssetPath(dir: string, filename: string): Promise<string> {
  const ext = path.extname(filename)
  const stem = path.basename(filename, ext)
  let candidate = path.join(dir, filename)
  for (let n = 2; ; n += 1) {
    try {
      await fs.lstat(candidate)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return candidate
      throw err
    }
    candidate = path.join(dir, `${stem} ${n}${ext}`)
  }
}

/** Asset writes on one vault take turns: tool calls run concurrently, and a free
 *  name checked by one is not free by the time it uses it. */
const assetWriteQueues = new Map<string, Promise<unknown>>()

function assetWriteTurn<T>(root: string, run: () => Promise<T>): Promise<T> {
  const key = path.resolve(root)
  const previous = assetWriteQueues.get(key) ?? Promise.resolve()
  const next = previous.then(run, run)
  assetWriteQueues.set(key, next)
  const forget = (): void => {
    if (assetWriteQueues.get(key) === next) assetWriteQueues.delete(key)
  }
  next.then(forget, forget)
  return next
}

/** Moves a file to a name only if nothing is there, against any other program
 *  too: a hard link fails on a taken name, where a rename replaces what is there.
 *  A volume without hard links gets the name held by an empty file first. Throws
 *  EEXIST for a taken name. */
async function renameNoClobber(from: string, to: string): Promise<void> {
  try {
    await fs.link(from, to)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'EEXIST' || code === 'ENOENT') throw err
    if (code === 'EXDEV') {
      const source = await fs.stat(from)
      try {
        await fs.copyFile(from, to, fsConstants.COPYFILE_EXCL)
        await fs.utimes(to, source.atime, source.mtime)
      } catch (copyErr) {
        // A taken name is someone else's file; anything else leaves a partial one.
        if ((copyErr as NodeJS.ErrnoException).code !== 'EEXIST') {
          await fs.rm(to, { force: true }).catch(() => undefined)
        }
        throw copyErr
      }
    } else {
      await fs.writeFile(to, '', { flag: 'wx' })
      try {
        await fs.rename(from, to)
      } catch (renameErr) {
        await fs.rm(to, { force: true }).catch(() => undefined)
        throw renameErr
      }
      return
    }
  }
  try {
    await fs.unlink(from)
  } catch (err) {
    await fs.rm(to, { force: true }).catch(() => undefined)
    throw err
  }
}

/** Puts a file at the first free name in `dir`, taking the next number if the
 *  name goes between the check and the write. */
async function placeAtFreeName(
  dir: string,
  filename: string,
  place: (candidate: string) => Promise<void>
): Promise<string> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = await uniqueAssetPath(dir, filename)
    try {
      await place(candidate)
      return candidate
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
  throw new Error(`no free name for ${filename}`)
}

/** Re-target the notes that reference a renamed or moved asset, skipping the
 *  trash and whatever `rewriteIn` turns down. The snapshots are from before the
 *  change, so references still resolve to the asset under its old path. This
 *  walk's note listing carries no attachment flag, so it reads each note and
 *  writes only the ones whose text changes, one note's turn at a time, since a
 *  tool may be editing it. Returns the notes it could not read or write, or
 *  whose wikilinks cannot hold the new path, which may still use the old name. A
 *  filter also limits which notes a wikilink can be read as naming. */
async function rewriteAssetLinks(
  root: string,
  notesBefore: NoteMeta[],
  assetsBefore: VaultAssetMeta[],
  oldRel: string,
  newRel: string,
  rewriteIn?: (notePath: string) => boolean
): Promise<string[]> {
  const failed: string[] = []
  const notes = notesBefore.filter((note) => note.folder !== 'trash')
  const nameable = rewriteIn ? notes.filter((note) => rewriteIn(note.path)) : notes
  for (const note of nameable) {
    await noteTurn(root, note.path, async () => {
      const content = await readNote(root, note.path).catch(() => null)
      if (!content) {
        failed.push(note.path)
        return
      }
      const { body, changed, stranded } = rewriteAssetReferences(
        content.body,
        assetsBefore,
        note.path,
        oldRel,
        newRel,
        { notes: nameable, fullPath: rewriteIn != null }
      )
      // One note that cannot be written leaves the rest to do.
      const written =
        changed === 0 ||
        (await writeNote(root, note.path, body).then(
          () => true,
          () => false
        ))
      if (!written || stranded) failed.push(note.path)
    })
  }
  return failed
}

/** A moved or renamed asset, saying which notes may still use the old name. */
async function withLinkRewrite(
  meta: VaultAssetMeta,
  rewrite: () => Promise<string[]>
): Promise<VaultAssetMeta> {
  const linksNotUpdated = await rewrite()
  return linksNotUpdated.length > 0 ? { ...meta, linksNotUpdated } : meta
}

export async function readAsset(root: string, rel: string): Promise<Buffer> {
  return await fs.readFile((await assertAssetFile(root, rel)).abs)
}

/** Add a file to the unified `assets/` folder, never overwriting: a taken name
 *  gets a number. */
export async function importAsset(
  root: string,
  filename: string,
  bytes: Uint8Array
): Promise<ImportedVaultAsset> {
  return await assetWriteTurn(root, async () => {
    const assetsDir = await resolveSafe(root, ASSETS_DIR)
    await fs.mkdir(assetsDir, { recursive: true })
    const abs = await placeAtFreeName(assetsDir, importedAssetFilename(filename), async (candidate) => {
      try {
        await fs.writeFile(candidate, bytes, { flag: 'wx' })
      } catch (err) {
        // A full disk leaves part of the file; a taken name is someone else's.
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') {
          await fs.rm(candidate, { force: true }).catch(() => undefined)
        }
        throw err
      }
    })
    const name = path.basename(abs)
    const rel = toPosix(path.relative(root, abs))
    const kind = classifyAsset(name)
    return { name, path: rel, markdown: markdownForAsset(rel, name, kind), kind }
  })
}

const AUDIO_EXTENSIONS = new Set(['.aac', '.flac', '.m4a', '.mp3', '.ogg', '.wav'])
const VIDEO_EXTENSIONS = new Set(['.m4v', '.mov', '.mp4', '.ogv', '.webm'])

/** Mirrors classifyImportedAsset in main/vault.ts and kindForExt on the server. */
function classifyAsset(filename: string): ImportedVaultAssetKind {
  const ext = path.extname(filename).toLowerCase()
  if (IMAGE_FILE_EXTENSIONS.has(ext)) return 'image'
  if (ext === '.pdf') return 'pdf'
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio'
  if (VIDEO_EXTENSIONS.has(ext)) return 'video'
  return 'file'
}

/** The one link rule of main/vault.ts and the server: an image, PDF, audio or
 *  video file as an embed, anything else as a markdown link, by vault path. */
function markdownForAsset(rel: string, name: string, kind: ImportedVaultAssetKind): string {
  if (kind !== 'file') return `![[${rel}]]`
  return `[${name}](<${rel.replace(/>/g, '%3E')}>)`
}

/** A device name Windows keeps, with or without an extension. */
export function isReservedFileName(name: string): boolean {
  return /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3]) *(?:\.|$)/i.test(name)
}

/** A name that cannot terminate or retarget the link written for it. */
export function importedAssetFilename(filename: string): string {
  const safe = path
    .basename(filename)
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:%\u0000-\u001f*?"<>|[\]#^]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    // Another system reads a trailing dot as no dot at all.
    .replace(/[. ]+$/, '')
  if (isReservedFileName(safe)) return `_${safe}`
  return safe && safe !== '.' && safe !== '..' ? safe : 'file'
}

export async function renameAsset(
  root: string,
  rel: string,
  nextName: string,
  rewriteIn?: (notePath: string) => boolean
): Promise<VaultAssetMeta> {
  // The link rewrite reads every note, so it runs after this vault's asset turn.
  const notesBefore = await listNotes(root)
  const moved = await assetWriteTurn(root, async () => {
    const assetsBefore = await listAssets(root)
    const source = await assertAssetFile(root, rel)
    const cleanName = cleanAssetFilename(nextName)
    const destAbs = path.join(path.dirname(source.abs), cleanName)
    if (destAbs !== source.abs) {
      const alreadyThere = (): Error =>
        new Error(`an asset named ${goQuote(cleanName)} already exists in this folder`)
      // Not stat, which follows a link: anything at the name means it is taken.
      const taken = await fs.lstat(destAbs).then(
        () => true,
        (err: NodeJS.ErrnoException) => {
          if (err.code === 'ENOENT') return false
          throw err
        }
      )
      if (taken) {
        // Only the file itself may sit at the destination: a change of case on a
        // case-insensitive volume, which goes through a scratch name.
        const sameName =
          cleanName.normalize('NFC').toLowerCase() ===
          path.basename(source.abs).normalize('NFC').toLowerCase()
        // Both names listed means two entries, a hard link with one of its own to lose.
        const listed = await fs.readdir(path.dirname(source.abs))
        if (!sameName || (listed.includes(cleanName) && listed.includes(path.basename(source.abs)))) {
          throw alreadyThere()
        }
        const [src, dst] = await Promise.all([fileIdentity(source.abs), fileIdentity(destAbs)])
        if (!isSameFile(src, dst)) throw alreadyThere()
        const tmp = `${source.abs}.${process.pid}.${Date.now()}000.tmp`
        await renameWithRetry(source.abs, tmp)
        try {
          await renameWithRetry(tmp, destAbs)
        } catch (err) {
          await renameWithRetry(tmp, source.abs).catch(() => undefined)
          throw err
        }
        // Two hard links of one file: that rename does nothing, and leaves it.
        await fs.rm(tmp, { force: true })
      } else {
        await renameNoClobber(source.abs, destAbs).catch((err: NodeJS.ErrnoException) => {
          throw err.code === 'EEXIST' ? alreadyThere() : err
        })
      }
    }
    return { meta: await assetMetaForPath(root, destAbs), oldRel: source.rel, assetsBefore }
  })
  const { meta, oldRel, assetsBefore } = moved
  if (meta.path === oldRel) return meta
  return await withLinkRewrite(meta, () =>
    rewriteAssetLinks(root, notesBefore, assetsBefore, oldRel, meta.path, rewriteIn)
  )
}

/** A move whose final path the caller turned down, numbered name included. */
export class AssetDestinationRefused extends Error {}

/** Whether a folder about to be made means the same folder on every system. */
function holdsEverywhere(seg: string): boolean {
  return !/[. ]$|:/.test(seg)
}

/** A vault-relative folder with each segment that exists written as its parent
 *  lists it, so a note reads like the listing. Null for a segment that is not a
 *  real folder under a name its parent lists, or a new one that would not hold on
 *  every system. */
export async function foldersAsListed(root: string, rel: string): Promise<string | null> {
  const segments = rel.split('/')
  const out: string[] = []
  let walk = root
  for (const [at, seg] of segments.entries()) {
    const info = await fs.lstat(path.join(walk, seg)).catch((err: NodeJS.ErrnoException) =>
      err.code === 'ENOENT' ? ('free' as const) : null
    )
    if (info === 'free') {
      const fresh = segments.slice(at)
      return fresh.every(holdsEverywhere) ? [...out, ...fresh].join('/') : null
    }
    if (!info || !info.isDirectory()) return null
    const listed = await fs.readdir(walk).catch(() => [] as string[])
    const folded = foldMcpScopePath(seg)
    const name = listed.includes(seg) ? seg : listed.find((n) => foldMcpScopePath(n) === folded)
    if (name === undefined) return null
    out.push(name)
    walk = path.join(walk, name)
  }
  return out.join('/')
}

/** Move an asset into `targetDir`, creating it; a taken name gets a number. */
export async function moveAsset(
  root: string,
  rel: string,
  targetDir: string,
  rewriteIn?: (notePath: string) => boolean
): Promise<VaultAssetMeta> {
  const notesBefore = await listNotes(root)
  const moved = await assetWriteTurn(root, async () => {
    const assetsBefore = await listAssets(root)
    const source = await assertAssetFile(root, rel)
    const normalized = trimVaultRelative(targetDir)
    if (normalized.split('/').includes(INTERNAL_VAULT_DIR)) {
      throw new Error('cannot move assets into internal ZenNotes files')
    }
    const destDir = await resolveSafe(root, normalized || ASSETS_DIR)
    // A folder that is not there yet has no taken names, so this is where the
    // file would land. A refusal leaves no empty folder behind.
    const landing = toPosix(path.relative(root, path.join(destDir, path.basename(source.abs))))
    if (rewriteIn && !rewriteIn(landing) && !(await fs.stat(destDir).catch(() => null))) {
      throw new AssetDestinationRefused()
    }
    await fs.mkdir(destDir, { recursive: true })
    // By identity: a folder spelled another way on a case-insensitive volume is
    // this one too, and a move would only give the file a number.
    const [destIdentity, sourceDirIdentity] = await Promise.all([
      fs.stat(destDir, { bigint: true }),
      fs.stat(path.dirname(source.abs), { bigint: true })
    ])
    if (isSameFile(destIdentity, sourceDirIdentity)) {
      return { meta: await assetMetaForPath(root, source.abs), oldRel: source.rel, assetsBefore }
    }
    // A filter also has to accept where the file lands, which only this knows.
    const destAbs = await placeAtFreeName(destDir, path.basename(source.abs), async (candidate) => {
      if (rewriteIn && !rewriteIn(toPosix(path.relative(root, candidate)))) {
        throw new AssetDestinationRefused()
      }
      await renameNoClobber(source.abs, candidate)
    })
    return { meta: await assetMetaForPath(root, destAbs), oldRel: source.rel, assetsBefore }
  })
  const { meta, oldRel, assetsBefore } = moved
  if (meta.path === oldRel) return meta
  return await withLinkRewrite(meta, () =>
    rewriteAssetLinks(root, notesBefore, assetsBefore, oldRel, meta.path, rewriteIn)
  )
}

/** Copy an asset next to itself as `<name> copy<ext>`. */
export async function duplicateAsset(root: string, rel: string): Promise<VaultAssetMeta> {
  return await assetWriteTurn(root, async () => {
    const source = await assertAssetFile(root, rel)
    const ext = path.extname(source.abs)
    const stem = path.basename(source.abs, ext)
    const destAbs = await placeAtFreeName(path.dirname(source.abs), `${stem} copy${ext}`, (candidate) =>
      fs.copyFile(source.abs, candidate, fsConstants.COPYFILE_EXCL)
    )
    return await assetMetaForPath(root, destAbs)
  })
}

const DELETED_ASSETS_DIR = 'deleted-assets'
const DELETED_ASSET_META = '.zn-deleted.json'
const DELETED_ASSET_TOKEN_RE = /^[0-9a-f-]{36}$/i

function cleanDeletedAssetPath(rel: string): string {
  const normalized = trimVaultRelative(rel)
  if (!normalized) throw new Error('deleted asset path is required')
  // A stored record decides where a file lands, so it gets the same reading as a
  // path a client sends: nothing hidden or internal, in any spelling.
  for (const seg of normalized.split('/')) {
    if (seg === '' || seg.startsWith('.') || seg.includes('\u0000')) {
      throw new Error('cannot restore internal ZenNotes files')
    }
  }
  if (path.extname(normalized).toLowerCase() === '.md') {
    throw new Error('use note actions to restore markdown notes')
  }
  return normalized
}

/** Soft delete: the file moves into `.zennotes/deleted-assets/<token>/` beside
 *  a record of where it was, the store the app's Trash lists. The layout is a
 *  disk contract with main/vault.ts and both Go engines. Metadata first, file
 *  last, so a failure anywhere leaves the asset in the vault. */
export async function deleteAsset(root: string, rel: string): Promise<DeletedVaultAsset> {
  return await assetWriteTurn(root, () => deleteAssetInTurn(root, rel))
}

async function deleteAssetInTurn(root: string, rel: string): Promise<DeletedVaultAsset> {
  const source = await assertAssetFile(root, rel)
  const undoToken = randomUUID()
  const trashDir = await resolveSafe(
    root,
    `${INTERNAL_VAULT_DIR}/${DELETED_ASSETS_DIR}/${undoToken}`
  )
  await fs.mkdir(trashDir, { recursive: true })
  const name = path.basename(source.abs)
  const deletedAt = new Date().toISOString()
  try {
    await fs.writeFile(
      path.join(trashDir, DELETED_ASSET_META),
      JSON.stringify({ path: source.rel, name, deletedAt }, null, 2),
      'utf8'
    )
    await fs.rename(source.abs, path.join(trashDir, name))
  } catch (err) {
    await fs.rm(trashDir, { recursive: true, force: true }).catch(() => {})
    throw err
  }
  return { path: source.rel, name, undoToken, deletedAt }
}

/** What can be restored, newest first. An entry without a readable record or
 *  its file is skipped. */
export async function listDeletedAssets(root: string): Promise<DeletedVaultAsset[]> {
  const store = await resolveSafe(root, `${INTERNAL_VAULT_DIR}/${DELETED_ASSETS_DIR}`)
  let tokens: string[]
  try {
    tokens = await fs.readdir(store)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  tokens.sort()
  const out: DeletedVaultAsset[] = []
  for (const undoToken of tokens) {
    if (!DELETED_ASSET_TOKEN_RE.test(undoToken)) continue
    try {
      const raw = await fs.readFile(path.join(store, undoToken, DELETED_ASSET_META), 'utf8')
      const meta = JSON.parse(raw) as { path?: unknown; name?: unknown; deletedAt?: unknown }
      if (typeof meta.path !== 'string' || typeof meta.name !== 'string') continue
      if (!meta.path || !meta.name) continue
      const name = cleanAssetFilename(meta.name)
      if (name === DELETED_ASSET_META) continue
      cleanDeletedAssetPath(meta.path)
      if (!(await fs.stat(path.join(store, undoToken, name))).isFile()) continue
      out.push({
        path: meta.path,
        name: meta.name,
        undoToken,
        deletedAt: typeof meta.deletedAt === 'string' ? meta.deletedAt : ''
      })
    } catch {
      // Not restorable, so not listed.
    }
  }
  out.sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : a.deletedAt > b.deletedAt ? -1 : 0))
  return out
}

/** Bring a deleted asset back. Only the token comes from the caller; the stored
 *  record decides what is restored and where. */
export async function restoreDeletedAsset(root: string, undoToken: string): Promise<VaultAssetMeta> {
  return await assetWriteTurn(root, () => restoreDeletedAssetInTurn(root, undoToken))
}

async function restoreDeletedAssetInTurn(root: string, undoToken: string): Promise<VaultAssetMeta> {
  if (!DELETED_ASSET_TOKEN_RE.test(undoToken)) {
    throw new Error('deleted asset restore token is invalid')
  }
  const trashDir = await resolveSafe(
    root,
    `${INTERNAL_VAULT_DIR}/${DELETED_ASSETS_DIR}/${undoToken}`
  )
  let raw: string
  try {
    raw = await fs.readFile(path.join(trashDir, DELETED_ASSET_META), 'utf8')
  } catch {
    throw new Error('deleted asset entry not found')
  }
  let stored: { path?: unknown; name?: unknown }
  try {
    stored = JSON.parse(raw) as { path?: unknown; name?: unknown }
  } catch {
    throw new Error('deleted asset entry is unreadable')
  }
  if (typeof stored.path !== 'string' || typeof stored.name !== 'string') {
    throw new Error('deleted asset entry is unreadable')
  }
  const targetRel = cleanDeletedAssetPath(stored.path)
  const name = cleanAssetFilename(stored.name)
  if (name === DELETED_ASSET_META) throw new Error('deleted asset entry is unreadable')
  const targetAbs = await resolveSafe(root, targetRel)
  const targetDir = path.dirname(targetAbs)
  await fs.mkdir(targetDir, { recursive: true })
  const finalAbs = await placeAtFreeName(targetDir, path.basename(targetAbs), (candidate) =>
    renameNoClobber(path.join(trashDir, name), candidate)
  )
  await fs.rm(trashDir, { recursive: true, force: true })
  return await assetMetaForPath(root, finalAbs)
}

export interface CustomTemplateFile {
  sourcePath: string
  raw: string
}

/** The vault's own templates in `.zennotes/templates`, as raw files. */
export async function listTemplateFiles(root: string): Promise<CustomTemplateFile[]> {
  const dir = path.join(root, INTERNAL_VAULT_DIR, 'templates')
  let entries: Dirent[]
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  const out: CustomTemplateFile[] = []
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue
    if (path.extname(entry.name).toLowerCase() !== '.md') continue
    try {
      out.push({
        sourcePath: `${INTERNAL_VAULT_DIR}/templates/${entry.name}`,
        raw: await fs.readFile(path.join(dir, entry.name), 'utf8')
      })
    } catch {
      // A template that cannot be read is not offered.
    }
  }
  out.sort((a, b) => (a.sourcePath < b.sourcePath ? -1 : 1))
  return out
}

/** `.zennotes/vault.json` as stored; empty when missing or unreadable. */
export async function readVaultSettingsRaw(root: string): Promise<Record<string, unknown>> {
  try {
    const raw: unknown = JSON.parse(
      await fs.readFile(path.join(root, INTERNAL_VAULT_DIR, VAULT_SETTINGS_FILE), 'utf8')
    )
    return raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

/* ---------- Read / write / create ------------------------------------ */

export async function readNote(root: string, rel: string): Promise<NoteContent> {
  const { abs, folder } = await resolveNote(root, rel)
  // A note is a Markdown file. Anything else in a note folder (a root-mode
  // vault that is also a code checkout holds plenty) is not one to read.
  if (path.extname(abs).toLowerCase() !== '.md') throw new Error(`Not a Markdown note: ${rel}`)
  const body = await fs.readFile(abs, 'utf8')
  const meta = await readMeta(root, abs, folder)
  return { ...meta, body }
}

export async function writeNote(root: string, rel: string, body: string): Promise<NoteMeta> {
  const { abs, folder } = await resolveNote(root, rel)
  await fs.mkdir(path.dirname(abs), { recursive: true })
  await prepareNoteCreation(root, toPosix(path.relative(root, abs)))
  // A rename does not ask the file, only its folder, so a read-only note has to
  // be asked first.
  await fs.access(abs, fsConstants.W_OK).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') throw err
  })
  // Whole or not at all: a crash partway leaves the note as it was.
  await writeFileAtomic(abs, body)
  return await readMeta(root, abs, folder)
}

/** Raw text of any vault file (`.base/` internals included), or null when
 *  absent. The generic-file sibling of readNote, for surfaces composing
 *  @shared/database-ops over a local root — the zn `base` commands (#556).
 *  Absence must be null and every other failure must throw: the database
 *  composition reads null as "no schema yet" and infers one over it. */
export async function readVaultFileTextOrNull(root: string, rel: string): Promise<string | null> {
  const abs = await resolveSafe(root, rel)
  try {
    return await fs.readFile(abs, 'utf8')
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') return null
    throw err
  }
}

/** Write any vault file's text, creating parent directories. */
export async function writeVaultFileText(root: string, rel: string, text: string): Promise<void> {
  const abs = await resolveSafe(root, rel)
  await fs.mkdir(path.dirname(abs), { recursive: true })
  await prepareNoteCreation(root, toPosix(path.relative(root, abs)))
  await fs.access(abs, fsConstants.W_OK).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') throw err
  })
  // Whole or not at all, as a note is: a full disk must not leave half a database.
  await writeFileAtomic(abs, text)
}

/** The vault layout facts database path composition depends on (#556). */
export async function readDatabaseVaultLayout(root: string): Promise<{
  primaryNotesAtRoot: boolean
  systemFolderPaths: Partial<Record<NoteFolder, string>> | null
}> {
  const [location, folderPaths] = await Promise.all([
    readPrimaryNotesLocation(root),
    readSystemFolderPaths(root)
  ])
  return {
    primaryNotesAtRoot: location === 'root',
    systemFolderPaths: Object.keys(folderPaths).length > 0 ? folderPaths : null
  }
}

/** Whether a vault-relative directory is, or sits under, a link. Anything but
 *  plain absence counts as one. A file with more of the path below it does too,
 *  since it cannot be walked: POSIX says so with ENOTDIR, but Windows answers
 *  ENOENT, the same as for nothing there. */
export async function goesThroughLink(root: string, rel: string): Promise<boolean> {
  const segments = rel.split('/').filter(Boolean)
  let walked = root
  for (const [at, seg] of segments.entries()) {
    walked = path.join(walked, seg)
    try {
      const info = await fs.lstat(walked)
      if (info.isSymbolicLink()) return true
      if (at < segments.length - 1 && !info.isDirectory()) return true
    } catch (err) {
      return (err as NodeJS.ErrnoException).code !== 'ENOENT'
    }
  }
  return false
}

/** How many taken names the search for a free one goes through. */
const MAX_UNIQUE_ATTEMPTS = 10000

/** Leaves room in a file name for a copy number and an extension. */
const MAX_TITLE_BYTES = 200

async function uniqueTitle(dir: string, base: string): Promise<string> {
  let candidate = base
  for (let n = 2; n <= MAX_UNIQUE_ATTEMPTS; n += 1) {
    try {
      // Not access(), which follows a link: a link to nothing would read as a
      // free name, and the write would land where it points.
      await fs.lstat(path.join(dir, `${candidate}.md`))
      candidate = `${base} ${n}`
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return candidate
      throw err
    }
  }
  throw new Error(`no free name for "${base}" after ${MAX_UNIQUE_ATTEMPTS} tries`)
}

/** Whole characters only, so a cut never leaves half of one behind. */
function cutToBytes(text: string, limit: number): string {
  let out = ''
  let bytes = 0
  for (const ch of text) {
    bytes += Buffer.byteLength(ch, 'utf8')
    if (bytes > limit) break
    out += ch
  }
  return out
}

/** A note's copy: a title at the limit gives way to the word, so a copy of a
 *  copy stays a name every other tool can write. */
export function copyTitle(title: string): string {
  const word = ' copy'
  return `${cutToBytes(title, MAX_TITLE_BYTES - word.length).trimEnd()}${word}`
}

export function sanitizeTitle(raw: string): string {
  // Filenames must be safe on all 3 OSes. Strip path separators, null,
  // and common reserved characters.
  const clean = raw
    .replace(/[\\/:\u0000-\u001f*?"<>|]/g, '-')
    .replace(/\p{Cs}/gu, '\ufffd')
    .replace(/\s+/g, ' ')
    .trim()
  return cutToBytes(clean, MAX_TITLE_BYTES).trim() || 'Untitled'
}

export async function createNote(
  root: string,
  folder: NoteFolder,
  title?: string,
  subpath = '',
  body?: string
): Promise<NoteMeta> {
  if (folder === 'trash') throw new Error('Refusing to create a note directly in trash/')
  const base = sanitizeTitle(title ?? 'Untitled')
  const dir = await bucketDir(root, folder, subpath)
  await fs.mkdir(dir, { recursive: true })
  const finalTitle = await uniqueTitle(dir, base)
  const abs = path.join(dir, `${finalTitle}.md`)
  const content = body ?? `# ${finalTitle}\n\n`
  await startNoteCreation(root, toPosix(path.relative(root, abs)))
  // A record left by an earlier note of this name would offer a bogus review.
  await removeAgentEditRecord(root, toPosix(path.relative(root, abs)))
  await fs.writeFile(abs, content, { encoding: 'utf8', flag: 'wx' })
  return await readMeta(root, abs, folder)
}

export async function renameNote(root: string, rel: string, nextTitle: string): Promise<NoteMeta> {
  const { abs, folder } = await resolveNote(root, rel)
  const dir = path.dirname(abs)
  const trimmed = sanitizeTitle(nextTitle)
  const target = path.join(dir, `${trimmed}.md`)
  if (target !== abs) {
    try {
      await fs.access(target)
      const [srcStat, dstStat] = await Promise.all([fileIdentity(abs), fileIdentity(target)])
      if (!isSameFile(srcStat, dstStat)) {
        throw new Error(`A note named "${trimmed}" already exists in ${folder}`)
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
    // Comments and the creation date travel with the note, as they do on the
    // desktop; a case-only rename is handled inside the shared move.
    await relocateNote(root, toPosix(path.relative(root, abs)), target, async () => {})
  }
  await syncTitleHeading(abs, target, trimmed)
  const meta = await readMeta(root, target, folder)
  if (folder === 'trash') {
    const from = toPosix(path.relative(root, abs))
    await updateTrashOrigins(root, (origins) => followMove(origins, from, folder, meta.path, folder))
  }
  return meta
}

/**
 * Rewrite the note's leading `# Heading` to match its new filename, when the
 * user has that setting on. The app does this on its own rename paths (#455);
 * a rename through MCP touches the same file and must not leave the heading
 * saying something the filename no longer does.
 *
 * Mirrors the renderer's guards: never an Obsidian drawing (those `.md` files
 * open with `# Excalidraw Data`, which is structure and not a title), and a
 * failure here never undoes the rename that already succeeded.
 */
async function syncTitleHeading(
  sourceAbs: string,
  targetAbs: string,
  title: string
): Promise<void> {
  if (isObsidianExcalidrawPath(sourceAbs) || isObsidianExcalidrawPath(targetAbs)) return
  if (!(await readSyncTitleHeadingOnRename())) return
  try {
    const body = await fs.readFile(targetAbs, 'utf8')
    if (isObsidianExcalidrawMarkdown(body)) return
    const next = retitleLeadingHeading(body, title)
    if (next !== body) await fs.writeFile(targetAbs, next, 'utf8')
  } catch {
    /* the rename stands; the heading just stays as it was */
  }
}

/**
 * The note's directory relative to its top-level folder root ('' when
 * it sits at the folder root). Mirrors main/vault.ts: archive/trash
 * moves carry the subfolder along so the reverse move restores it.
 */
async function folderSubpathOf(root: string, abs: string): Promise<string> {
  const folder = await folderOf(root, abs)
  if (!folder) return ''
  const sourceRoot = await folderRoot(root, folder)
  const relDir = path.relative(sourceRoot, path.dirname(abs))
  if (!relDir || relDir.startsWith('..') || path.isAbsolute(relDir)) return ''
  return toPosix(relDir)
}

async function moveBetweenFolders(
  root: string,
  rel: string,
  target: NoteFolder
): Promise<NoteMeta> {
  const { abs, folder } = await resolveNote(root, rel)
  const filename = path.basename(abs)
  const destDir = await bucketDir(root, target, await folderSubpathOf(root, abs))
  await fs.mkdir(destDir, { recursive: true })
  const baseTitle = path.basename(filename, path.extname(filename))
  const finalTitle = await uniqueTitle(destDir, baseTitle)
  const destAbs = path.join(destDir, `${finalTitle}.md`)
  const from = toPosix(path.relative(root, abs))
  await relocateNote(root, from, destAbs, async () => {})
  const meta = await readMeta(root, destAbs, target)
  await followTrashMove(root, from, folder, meta.path, target)
  return meta
}

/**
 * Where a trashed note came from, so Restore puts it back there, and a note
 * leaving the trash takes its entry with it. The same record as the desktop
 * app's (shared-domain/trash-origins), through the same file helpers.
 */
async function followTrashMove(
  root: string,
  from: string,
  fromFolder: NoteFolder,
  to: string,
  toFolder: NoteFolder
): Promise<void> {
  if (fromFolder !== 'trash' && toFolder !== 'trash') return
  await updateTrashOrigins(root, (origins) => followMove(origins, from, fromFolder, to, toFolder))
}

export const moveToTrash = (root: string, rel: string) => moveBetweenFolders(root, rel, 'trash')
/** The folder restoreFromTrash puts a trashed note back in. */
export async function restoreDestination(root: string, rel: string): Promise<NoteFolder> {
  return restoreTarget(await readTrashOrigins(root), toPosix(rel))
}
export async function restoreFromTrash(root: string, rel: string): Promise<NoteMeta> {
  return await moveBetweenFolders(root, rel, await restoreDestination(root, rel))
}
export const archiveNote = (root: string, rel: string) => moveBetweenFolders(root, rel, 'archive')
export const unarchiveNote = (root: string, rel: string) =>
  moveBetweenFolders(root, rel, 'inbox')

export async function moveNote(
  root: string,
  oldRel: string,
  targetFolder: NoteFolder,
  targetSubpath: string
): Promise<NoteMeta> {
  const { abs: oldAbs, folder } = await resolveNote(root, oldRel)
  const filename = path.basename(oldAbs)
  const destDir = await bucketDir(root, targetFolder, targetSubpath)
  if (path.dirname(oldAbs) === destDir) return await readMeta(root, oldAbs, folder)
  await fs.mkdir(destDir, { recursive: true })
  const ext = path.extname(filename)
  const baseTitle = path.basename(filename, ext)
  const finalTitle = await uniqueTitle(destDir, baseTitle)
  const destAbs = path.join(destDir, `${finalTitle}${ext}`)
  const from = toPosix(path.relative(root, oldAbs))
  await relocateNote(root, from, destAbs, async () => {})
  const meta = await readMeta(root, destAbs, targetFolder)
  await followTrashMove(root, from, folder, meta.path, targetFolder)
  return meta
}

export async function duplicateNote(root: string, rel: string): Promise<NoteMeta> {
  const { abs, folder } = await resolveNote(root, rel)
  const dir = path.dirname(abs)
  const ext = path.extname(abs)
  const baseTitle = path.basename(abs, ext)
  const finalTitle = await uniqueTitle(dir, copyTitle(baseTitle))
  const destAbs = path.join(dir, `${finalTitle}${ext}`)
  const body = await fs.readFile(abs, 'utf8')
  await startNoteCreation(root, toPosix(path.relative(root, destAbs)))
  await fs.writeFile(destAbs, body, { encoding: 'utf8', flag: 'wx' })
  return await readMeta(root, destAbs, folder)
}

export async function deleteNote(root: string, rel: string): Promise<void> {
  const { abs } = await resolveNote(root, rel)
  const notePath = toPosix(path.relative(root, abs))
  await fs.rm(abs, { force: true })
  // A note's discussion goes with it, as on the desktop: left behind, it would
  // be taken over by the next note created under this name.
  await fs.rm(noteCommentsPath(root, notePath), { force: true })
  await removeNoteCreation(root, notePath)
  await removeAgentEditRecord(root, notePath)
  // A note deleted for good from the trash takes its entry with it.
  await updateTrashOrigins(root, (origins) => forgetTrashed(origins, notePath))
}

export async function emptyTrash(root: string): Promise<void> {
  const trashDir = await folderRoot(root, 'trash')
  try {
    const entries = await fs.readdir(trashDir)
    await Promise.all(entries.map((e) => fs.rm(path.join(trashDir, e), { recursive: true, force: true })))
    const trashRel = toPosix(path.relative(root, trashDir))
    await fs.rm(await resolveSafe(noteCommentsRoot(root), trashRel), { recursive: true, force: true })
    await removeNoteCreation(root, trashRel, true)
    await removeAgentEditRecord(root, trashRel, true)
    await updateTrashOrigins(root, (origins) => forgetTrashedUnder(origins, trashRel))
  } catch {
    /* no trash dir */
  }
}

export async function createFolder(
  root: string,
  topFolder: NoteFolder,
  subpath: string
): Promise<void> {
  const abs = await bucketDir(root, topFolder, subpath)
  if (abs === path.resolve(await folderRoot(root, topFolder))) {
    throw new Error('Folder name is required')
  }
  await fs.mkdir(abs, { recursive: true })
}

/** Repoint a `<bucket>:<subpath>` keyed map (the folder icons and colors) at
 *  a renamed folder and everything inside it, or null when nothing moves.
 *  Mirrors rewriteFolderIconsForRename in main/vault.ts; an entry that moves
 *  wins over a stale one already at its new key. */
function rewriteFolderKeyedMap(
  map: Record<string, unknown>,
  folder: NoteFolder,
  oldSub: string,
  newSub: string
): Record<string, unknown> | null {
  const exact = `${folder}:${oldSub}`
  const kept: Record<string, unknown> = {}
  const moved: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(map)) {
    if (key === exact || key.startsWith(`${exact}/`)) {
      moved[`${folder}:${newSub}${key.slice(exact.length)}`] = value
    } else {
      kept[key] = value
    }
  }
  return Object.keys(moved).length > 0 ? { ...kept, ...moved } : null
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/**
 * Keep vault.json's path-keyed settings naming the same folders after a
 * rename or move, as desktop main, the server and zn do: the Tasks folder
 * lists, which hold vault-relative paths (a renamed Task folder left behind
 * would empty Tasks, #962), the template folder, another such path (#1024),
 * and the folder icons and colors, keyed by bucket and subpath. Every other
 * key is written back as read, and vault.json is written only when an entry
 * moves.
 */
async function rewriteSettingsForFolderRename(
  root: string,
  folder: NoteFolder,
  oldSub: string,
  newSub: string,
  oldRel: string,
  newRel: string
): Promise<void> {
  const settingsPath = path.join(root, INTERNAL_VAULT_DIR, VAULT_SETTINGS_FILE)
  let raw: unknown
  try {
    raw = JSON.parse(await fs.readFile(settingsPath, 'utf8'))
  } catch {
    return
  }
  if (!isRecord(raw)) return
  let changed = false
  const tasks = raw['tasks']
  if (isRecord(tasks)) {
    const lists = {
      ...tasks,
      ...('excludedFolders' in tasks
        ? { excludedFolders: normalizeTasksExcludedFolders(tasks['excludedFolders']) }
        : {}),
      ...('includedFolders' in tasks
        ? { includedFolders: normalizeTasksIncludedFolders(tasks['includedFolders']) }
        : {})
    }
    const inside = (list: string[] | undefined): boolean =>
      (list ?? []).some((entry) => entry === oldRel || entry.startsWith(`${oldRel}/`))
    if (inside(lists.excludedFolders) || inside(lists.includedFolders)) {
      raw['tasks'] = rewriteTasksFoldersForRename(lists, oldRel, newRel)
      changed = true
    }
  }
  // The template folder (#1024) is an on-disk path too.
  const templates = normalizeTemplateFolderSettings(raw['templates'])
  const movedTemplates = rewriteTemplateFolderForRename(templates, oldRel, newRel)
  if (movedTemplates && movedTemplates !== templates) {
    raw['templates'] = movedTemplates
    changed = true
  }
  // The one line a day journal follows its folder too, from the default name on.
  const oneLine = normalizeOneLineSettings(raw['oneLine'])
  const movedOneLine = rewriteOneLineForRename(oneLine, folder, oldSub, newSub)
  if (movedOneLine !== oneLine) {
    if (movedOneLine) raw['oneLine'] = movedOneLine
    else delete raw['oneLine']
    changed = true
  }
  for (const key of ['folderIcons', 'folderColors']) {
    const map = raw[key]
    const next = isRecord(map) ? rewriteFolderKeyedMap(map, folder, oldSub, newSub) : null
    if (next) {
      raw[key] = next
      changed = true
    }
  }
  if (!changed) return
  // Through a temporary file, so the app never reads a half-written vault.json.
  const target = await atomicWriteTarget(settingsPath)
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, JSON.stringify(raw, null, 2), { encoding: 'utf8', flag: 'wx' })
  try {
    await renameWithRetry(tmp, target)
  } catch (err) {
    await fs.rm(tmp, { force: true })
    throw err
  }
}

export async function renameFolder(
  root: string,
  topFolder: NoteFolder,
  oldSubpath: string,
  newSubpath: string
): Promise<string> {
  const oldClean = oldSubpath.replace(/^\/+|\/+$/g, '')
  const newClean = newSubpath.replace(/^\/+|\/+$/g, '')
  if (!oldClean || !newClean) throw new Error('Both old and new folder paths are required')
  // Both ends are note folders of this bucket and neither is its root: the
  // internal dir, an attachments dir or another bucket must not be moved into
  // notes, nor a note folder into them.
  const base = path.resolve(await folderRoot(root, topFolder))
  const oldAbs = await bucketDir(root, topFolder, oldClean)
  const newAbs = await bucketDir(root, topFolder, newClean)
  if (oldAbs === base || newAbs === base) {
    throw new Error('Both old and new folder paths are required')
  }
  if (newAbs === oldAbs) return newClean
  if ((newAbs + path.sep).startsWith(oldAbs + path.sep)) {
    throw new Error('Cannot move a folder into itself')
  }
  // A missing folder is an error, as it is in the app and in zn, not a rename
  // of nothing that still rewrites vault.json.
  await fs.stat(oldAbs)
  const oldRel = toPosix(path.relative(root, oldAbs))
  const newRel = toPosix(path.relative(root, newAbs))
  // The folder's comments, creation dates and agent edit records move as one
  // with it, the way the desktop's renameFolderTrees does, and so do the
  // vault.json settings that name it; a failure puts all of them back.
  await relocateFolderTrees(
    [
      [oldAbs, newAbs],
      [
        await resolveSafe(noteCommentsRoot(root), oldRel),
        await resolveSafe(noteCommentsRoot(root), newRel)
      ],
      [await noteMetadataPath(root, oldRel, true), await noteMetadataPath(root, newRel, true)],
      [agentEditFolderPath(root, oldRel), agentEditFolderPath(root, newRel)]
    ],
    () =>
      rewriteSettingsForFolderRename(
        root,
        topFolder,
        toPosix(path.relative(base, oldAbs)),
        toPosix(path.relative(base, newAbs)),
        oldRel,
        newRel
      )
  )
  await followTrashMove(root, oldRel, topFolder, newRel, topFolder)
  return newClean
}

export async function deleteFolder(
  root: string,
  topFolder: NoteFolder,
  subpath: string
): Promise<void> {
  // `x/..` resolves to the bucket root, which in root mode is the whole vault:
  // checked on the resolved directory, not the string.
  const abs = await bucketDir(root, topFolder, subpath)
  if (abs === path.resolve(await folderRoot(root, topFolder))) {
    throw new Error('Cannot delete the top-level folder')
  }
  const rel = toPosix(path.relative(root, abs))
  await fs.rm(abs, { recursive: true, force: true })
  await fs.rm(await resolveSafe(noteCommentsRoot(root), rel), { recursive: true, force: true })
  await removeNoteCreation(root, rel, true)
  await removeAgentEditRecord(root, rel, true)
  if (topFolder === 'trash') await updateTrashOrigins(root, (origins) => forgetTrashedUnder(origins, rel))
}

/* ---------- Text search ---------------------------------------------- */

export interface VaultTextSearchMatch {
  path: string
  /** Deep link to the matched note; same contract as NoteMeta.link. */
  link: string
  title: string
  folder: NoteFolder
  lineNumber: number
  lineText: string
}

export async function searchText(
  root: string,
  query: string,
  limit = 80
): Promise<VaultTextSearchMatch[]> {
  const trimmed = query.trim()
  if (!trimmed) return []
  const needle = trimmed.toLowerCase()
  const hiddenRootNames = hiddenRootNamesWith(await readSystemFolderPaths(root))
  // Template notes (#1024) are placeholders nobody is searching for: skipped
  // in the walk, before the limit, as the app and the server skip them.
  const templateFolder = await readTemplateFolder(root)
  const out: VaultTextSearchMatch[] = []
  const walk = async (
    folder: NoteFolder,
    dirAbs: string,
    topAbs: string,
    isPrimaryRoot: boolean
  ): Promise<void> => {
    if (out.length >= limit) return
    let entries
    try {
      entries = await fs.readdir(dirAbs, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (out.length >= limit) return
      const full = path.join(dirAbs, entry.name)
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.')) continue
        if (isPrimaryRoot && dirAbs === topAbs && hiddenRootNames.has(entry.name)) {
          continue
        }
        if (isPathInTemplateFolder(toPosix(path.relative(root, full)), templateFolder)) continue
        await walk(folder, full, topAbs, isPrimaryRoot)
        continue
      }
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue
      const rel = toPosix(path.relative(root, full))
      if (isPathInTemplateFolder(rel, templateFolder)) continue
      let body = ''
      try {
        body = await fs.readFile(full, 'utf8')
      } catch {
        continue
      }
      const title = path.basename(full, path.extname(full))
      const lines = body.split('\n')
      for (let i = 0; i < lines.length && out.length < limit; i++) {
        if (lines[i].toLowerCase().includes(needle)) {
          out.push({
            path: rel,
            link: buildOpenNoteDeepLink(rel),
            title,
            folder,
            lineNumber: i + 1,
            lineText: lines[i].replace(/\s+/g, ' ').trim().slice(0, 220)
          })
        }
      }
    }
  }
  for (const folder of LIVE_FOLDERS) {
    if (out.length >= limit) break
    const topAbs = await folderRoot(root, folder)
    const isPrimaryRoot = folder === 'inbox' && path.resolve(topAbs) === path.resolve(root)
    await walk(folder, topAbs, topAbs, isPrimaryRoot)
  }
  return out
}

/* ---------- Tasks ---------------------------------------------------- */

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/
// Optional whitespace after the colon so a spaced `due: 2026-01-01` parses like
// `due:2026-01-01` (kept in sync with packages/shared-domain/src/tasks.ts). (#343)
const INLINE_DUE_RE = /(?:^|\s)due:\s*(\S+)/i
const INLINE_PRIORITY_RE = /(?:^|\s)!(high|med|medium|low|h|m|l)\b/i
const INLINE_WAITING_RE = /(?:^|\s)@waiting\b/i
const INLINE_TAG_RE = /(?:^|\s)#([\p{L}\d][\p{L}\p{M}\p{Join_C}\d/_-]*)/gu

function unquote(v: string): string {
  const trimmed = v.trim()
  if (trimmed.length >= 2) {
    const first = trimmed[0]
    const last = trimmed[trimmed.length - 1]
    if ((first === '"' || first === "'") && first === last) {
      return trimmed.slice(1, -1)
    }
  }
  return trimmed
}

function normalizePriority(raw: string | undefined): 'high' | 'med' | 'low' | undefined {
  if (!raw) return undefined
  const v = raw.toLowerCase().trim()
  if (v === 'high' || v === 'h') return 'high'
  // `normal` is the TaskNotes default priority; map it onto ZenNotes' `med`.
  if (v === 'med' || v === 'medium' || v === 'normal' || v === 'm') return 'med'
  if (v === 'low' || v === 'l') return 'low'
  return undefined
}

function isValidIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  return Number.isFinite(Date.parse(`${s}T00:00:00Z`))
}

function normalizeDueDate(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const cleaned = unquote(raw.trim())
  return isValidIsoDate(cleaned) ? cleaned : undefined
}

function parseNoteDefaults(body: string): {
  due?: string
  priority?: 'high' | 'med' | 'low'
  status?: string
  tasksMode: NoteTasksMode
} {
  const m = body.match(FRONTMATTER_RE)
  if (!m) return { tasksMode: 'all' }
  const out: {
    due?: string
    priority?: 'high' | 'med' | 'low'
    status?: string
    tasksMode: NoteTasksMode
  } = {
    tasksMode: 'all'
  }
  for (const rawLine of m[1].split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const colon = line.indexOf(':')
    if (colon < 1) continue
    const key = line.slice(0, colon).trim().toLowerCase()
    const value = line
      .slice(colon + 1)
      .trim()
      .replace(/^["']|["']$/g, '')
    if (key === 'due' && isValidIsoDate(value)) out.due = value
    else if (key === 'priority') {
      const p = normalizePriority(value)
      if (p) out.priority = p
    } else if (key === 'status') {
      if (value) out.status = value.toLowerCase()
    } else if (key === 'tasks') out.tasksMode = noteTasksMode(value)
  }
  return out
}

/** The planned day a checkbox task's text carries as `@scheduled:` (#1119),
 *  read with the app's own field grammar and date rule. Works on a task's
 *  tail or its whole line, so a task from the remote backend, which reports
 *  none for a checkbox line, can be filled in from its `rawText`. */
export function plannedDayOfTaskText(text: string): string | undefined {
  return parsePlannedDay(inlineTaskField(text, PLANNED_DAY_FIELD))
}

interface ParseTasksOptions {
  /** Scan past the note-level `tasks:` opt-out (#458) and the vault's folder
   *  lists (#962): the `list_tasks` includeExcluded /
   *  `zn task list --include-excluded` escape hatch. */
  includeExcluded?: boolean
}

function parseTasksFromBody(
  body: string,
  ctx: { path: string; title: string; folder: NoteFolder },
  opts?: ParseTasksOptions
): VaultTask[] {
  const normalized = body.replace(/\r\n/g, '\n')
  const defaults = parseNoteDefaults(normalized)

  // Frontmatter `tasks:` opt-out (#458): 'none' and 'note-only' both silence
  // inline checkboxes. Kept in sync with packages/shared-domain/src/tasks.ts;
  // the value set itself comes from the shared noteTasksMode.
  if (defaults.tasksMode !== 'all' && !opts?.includeExcluded) return []
  const lines = normalized.split('\n')
  const tasks: VaultTask[] = []

  let taskIndex = 0
  let inFence = false
  let fenceMarker: string | null = null

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceMatch = line.match(FENCE_LINE_RE)
    if (fenceMatch) {
      const marker = fenceMatch[2]
      if (!inFence) {
        inFence = true
        fenceMarker = marker
      } else if (marker === fenceMarker) {
        inFence = false
        fenceMarker = null
      }
      continue
    }
    if (inFence) continue

    const m = line.match(TASK_LINE_RE)
    if (!m) continue

    const checkedChar = m[1]
    const tail = m[2]
    const checked = checkedChar === 'x' || checkedChar === 'X'
    const cancelled = checkedChar === '-'
    const inProgress = checkedChar === '/'
    const forwarded = checkedChar === '>'

    let due: string | undefined
    let priority: 'high' | 'med' | 'low' | undefined
    let waiting = false
    const tags: string[] = []
    let stripped = tail

    const dueMatch = stripped.match(INLINE_DUE_RE)
    if (dueMatch) {
      if (isValidIsoDate(dueMatch[1])) due = dueMatch[1]
      stripped = stripped.replace(INLINE_DUE_RE, ' ')
    }
    const priMatch = stripped.match(INLINE_PRIORITY_RE)
    if (priMatch) {
      priority = normalizePriority(priMatch[1])
      stripped = stripped.replace(INLINE_PRIORITY_RE, ' ')
    }
    if (INLINE_WAITING_RE.test(stripped)) {
      waiting = true
      stripped = stripped.replace(INLINE_WAITING_RE, ' ')
    }
    INLINE_TAG_RE.lastIndex = 0
    let tm: RegExpExecArray | null
    while ((tm = INLINE_TAG_RE.exec(tail))) {
      const tag = tm[1].toLowerCase()
      if (!tags.includes(tag)) tags.push(tag)
    }
    const content = stripped.replace(/\s+/g, ' ').trim() || tail.trim()

    tasks.push({
      id: `${ctx.path}#${taskIndex}`,
      sourcePath: ctx.path,
      link: buildOpenNoteDeepLink(ctx.path),
      noteTitle: ctx.title,
      noteFolder: ctx.folder,
      lineNumber: i,
      taskIndex,
      rawText: line,
      content,
      checked,
      cancelled,
      inProgress,
      forwarded,
      due: due ?? defaults.due,
      priority: priority ?? defaults.priority,
      waiting,
      status: inlineTaskField(tail, 'status') ?? defaults.status,
      scheduled: plannedDayOfTaskText(tail),
      tags
    })
    taskIndex += 1
  }
  return tasks
}

/* ---------- File tasks (TaskNotes-style: one task per note) ----------- */

/** The frontmatter tag that marks a whole note as a task (TaskNotes
 *  convention). Kept in sync with packages/shared-domain/src/tasks.ts. */
const TASK_FILE_TAG = 'task'

/** Frontmatter `status:` values treated as complete (checked). */
const DONE_STATUSES = new Set(['done', 'complete', 'completed', 'x'])

/** Frontmatter `status:` values treated as cancelled — abandoned (#450). */
const CANCELLED_STATUSES = new Set(['cancelled', 'canceled'])

/** Frontmatter `status:` values treated as in progress (#512). Still open work. */
const IN_PROGRESS_STATUSES = new Set([
  'in-progress',
  'in progress',
  'inprogress',
  'doing',
  'started',
  'wip'
])

/** Parse a leading frontmatter block into flat fields, handling scalars, inline
 *  arrays (`tags: [a, b]`) and block lists (`tags:` then `  - a`). Keys are
 *  lower-cased; values are a string, or string[] for a list. Best-effort and
 *  never throws — just enough YAML for task files, not a full parser. Kept in
 *  sync with parseFrontmatterFields in packages/shared-domain/src/frontmatter.ts. */
function parseTaskFrontmatter(block: string): Record<string, string | string[]> {
  const data: Record<string, string | string[]> = {}
  let listKey: string | null = null
  for (const rawLine of block.split('\n')) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue
    const item = rawLine.match(/^\s*-\s+(.*)$/)
    if (listKey && /^\s/.test(rawLine) && item) {
      const arr = data[listKey]
      if (Array.isArray(arr)) arr.push(unquote(item[1]))
      continue
    }
    const kv = rawLine.match(/^([A-Za-z0-9_][\w-]*)\s*:\s*(.*)$/)
    if (!kv) {
      listKey = null
      continue
    }
    const key = kv[1].toLowerCase()
    const rest = kv[2].trim()
    if (rest === '') {
      // Bare key: a block list may follow on indented `- item` lines.
      listKey = key
      data[key] = []
      continue
    }
    listKey = null
    if (rest.startsWith('[') && rest.endsWith(']')) {
      data[key] = rest
        .slice(1, -1)
        .split(',')
        .map((s) => unquote(s))
        .filter((s) => s.length > 0)
    } else {
      data[key] = unquote(rest)
    }
  }
  return data
}

function asArray(v: string | string[] | undefined): string[] {
  if (v == null) return []
  return Array.isArray(v) ? v : [v]
}

function firstScalar(v: string | string[] | undefined): string | undefined {
  if (v == null) return undefined
  return Array.isArray(v) ? v[0] : v
}

/**
 * Parse a whole-note "file task" from `body`, or return null when the note is
 * not a task file (its frontmatter `tags` don't include `task`). All metadata
 * comes from frontmatter; the note body is free-form. This is emitted *in
 * addition* to any inline `- [ ]` checkboxes in the same body.
 */
function parseTaskFile(
  body: string,
  ctx: { path: string; title: string; folder: NoteFolder },
  opts?: ParseTasksOptions
): VaultTask | null {
  const normalized = body.replace(/\r\n/g, '\n')
  const m = normalized.match(FRONTMATTER_RE)
  if (!m) return null
  const fm = parseTaskFrontmatter(m[1])

  // `tasks: false` wins over `tags: [task]`; `tasks: note` deliberately falls
  // through, keeping the file task while parseTasksFromBody drops the
  // checkboxes. (#458)
  if (noteTasksMode(fm.tasks) === 'none' && !opts?.includeExcluded) return null

  const tags = asArray(fm.tags).map((t) => t.replace(/^#/, '').toLowerCase())
  if (!tags.includes(TASK_FILE_TAG)) return null

  const status = (firstScalar(fm.status) ?? 'open').toLowerCase()
  const title = firstScalar(fm.title)?.trim() || ctx.title

  return {
    id: `${ctx.path}#task`,
    sourcePath: ctx.path,
    link: buildOpenNoteDeepLink(ctx.path),
    noteTitle: ctx.title,
    noteFolder: ctx.folder,
    lineNumber: 0,
    taskIndex: -1,
    rawText: '',
    content: title,
    checked: DONE_STATUSES.has(status),
    cancelled: CANCELLED_STATUSES.has(status),
    inProgress: IN_PROGRESS_STATUSES.has(status),
    due: normalizeDueDate(firstScalar(fm.due)),
    priority: normalizePriority(firstScalar(fm.priority)),
    waiting: status === 'waiting',
    status,
    tags: tags.filter((t) => t !== TASK_FILE_TAG),
    kind: 'file',
    scheduled: normalizeDueDate(firstScalar(fm.scheduled)),
    completedDate: normalizeDueDate(firstScalar(fm.completeddate))
  }
}

/** Add, update, or remove a top-level scalar `key: value` line inside the note's
 *  leading `---` frontmatter block, preserving every other line (including block
 *  lists). `value === null` removes the line. Creates the block when absent.
 *  Operates on \n-normalized text. */
function setFrontmatterScalar(body: string, key: string, value: string | null): string {
  const normalized = body.replace(/\r\n/g, '\n')
  const lowerKey = key.toLowerCase()
  const m = normalized.match(FRONTMATTER_RE)
  if (!m) {
    if (value === null) return normalized
    return `---\n${key}: ${value}\n---\n${normalized}`
  }
  const rest = normalized.slice(m[0].length)
  const lines = m[1].split('\n')
  const idx = lines.findIndex((line) => {
    const kv = line.match(/^([A-Za-z0-9_][\w-]*)\s*:/)
    return kv ? kv[1].toLowerCase() === lowerKey : false
  })
  if (value === null) {
    if (idx >= 0) lines.splice(idx, 1)
  } else if (idx >= 0) {
    lines[idx] = `${key}: ${value}`
  } else {
    lines.push(`${key}: ${value}`)
  }
  return `---\n${lines.join('\n')}\n---\n${rest}`
}

/** Today as a local `YYYY-MM-DD` string, matching the encoding used for `due`. */
function todayIsoLocal(): string {
  const d = new Date()
  const y = d.getFullYear()
  const mo = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${mo}-${day}`
}

/** The vault's Typst preamble folder (#562), read straight off vault.json. Preamble notes
 *  are Typst source, so an agent asking for a note's tags must not be handed
 *  `let` and a pile of variable names. */
async function readTypstPreambleFolder(root: string): Promise<string> {
  const settingsPath = path.join(root, INTERNAL_VAULT_DIR, VAULT_SETTINGS_FILE)
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(await fs.readFile(settingsPath, 'utf8')) as Record<string, unknown>
  } catch {
    return DEFAULT_TYPST_PREAMBLE_FOLDER
  }
  const preambles = raw['typstPreambles']
  if (!preambles || typeof preambles !== 'object') return DEFAULT_TYPST_PREAMBLE_FOLDER
  return resolveTypstPreambleFolder((preambles as { folder?: unknown }).folder)
}

/** The vault's template folder (#1024), read straight off vault.json like the
 *  readers around it, or null when it has none. Its notes are placeholders:
 *  text search and the tag tools leave them out, as the app does. */
export async function readTemplateFolder(root: string): Promise<string | null> {
  const settingsPath = path.join(root, INTERNAL_VAULT_DIR, VAULT_SETTINGS_FILE)
  try {
    const raw: unknown = JSON.parse(await fs.readFile(settingsPath, 'utf8'))
    return resolveTemplateFolder(isRecord(raw) ? raw : null)
  } catch {
    return null
  }
}

/** The vault's Tasks folder lists, `tasks.excludedFolders` (#458) and the
 *  Task folders in `tasks.includedFolders` (#962), with the template folder
 *  (#1024) left out as well, read straight off vault.json like
 *  readSystemFolderPaths above; the rules come from the shared helper, so
 *  they cannot drift from the other runtimes. */
async function readTasksFolderLists(
  root: string
): Promise<{ excluded: string[]; included: string[] }> {
  const settingsPath = path.join(root, INTERNAL_VAULT_DIR, VAULT_SETTINGS_FILE)
  let raw: unknown
  try {
    raw = JSON.parse(await fs.readFile(settingsPath, 'utf8'))
  } catch {
    return { excluded: [], included: [] }
  }
  return tasksFolderListsForSettings(isRecord(raw) ? raw : null)
}

export async function scanAllTasks(
  root: string,
  opts?: ParseTasksOptions
): Promise<VaultTask[]> {
  // The escape hatch scans past both lists: "everything" means every note.
  const { excluded, included } = opts?.includeExcluded
    ? { excluded: [], included: [] }
    : await readTasksFolderLists(root)
  const metas = (await listNotes(root)).filter(
    (m) => m.folder !== 'trash' && !isPathExcludedFromTasks(m.path, excluded, included)
  )
  const out: VaultTask[] = []
  await Promise.all(
    metas.map(async (meta) => {
      const abs = path.join(root, meta.path.split('/').join(path.sep))
      let body: string
      try {
        body = await fs.readFile(abs, 'utf8')
      } catch {
        return
      }
      const ctx = {
        path: meta.path,
        title: meta.title,
        folder: meta.folder
      }
      const fileTask = parseTaskFile(body, ctx, opts)
      const inline = parseTasksFromBody(body, ctx, opts)
      // File task first, then any inline `- [ ]` checkboxes acting as subtasks.
      if (fileTask) out.push(fileTask, ...inline)
      else out.push(...inline)
    })
  )
  return out
}

/** One note's tasks, numbered exactly as scanAllTasks numbers them. */
export async function scanTasksForPath(
  root: string,
  rel: string,
  opts?: ParseTasksOptions
): Promise<VaultTask[]> {
  const { abs, folder } = await resolveNote(root, rel)
  const body = await fs.readFile(abs, 'utf8')
  const ctx = {
    path: toPosix(path.relative(root, abs)),
    title: path.basename(abs, path.extname(abs)),
    folder
  }
  const fileTask = parseTaskFile(body, ctx, opts)
  const inline = parseTasksFromBody(body, ctx, opts)
  return fileTask ? [fileTask, ...inline] : inline
}

/** Toggle a specific task identified by "<path>#<taskIndex>". When the index
 *  segment is the literal `task`, the id names a whole-note file task and the
 *  toggle flips its frontmatter `status` (and `completedDate`) instead of an
 *  inline checkbox. */
export async function toggleTask(root: string, taskId: string): Promise<VaultTask | null> {
  const { rel, indexStr } = splitTaskId(taskId)

  // File task: metadata lives in frontmatter, not a `- [ ]` checkbox line.
  if (indexStr === 'task') {
    const { abs, folder } = await resolveNote(root, rel)
    const body = await fs.readFile(abs, 'utf8')
    const ctx = {
      path: toPosix(path.relative(root, abs)),
      title: path.basename(abs, path.extname(abs)),
      folder
    }
    // Exclusion-blind on purpose: an explicit task id is an explicit ask, and
    // ids for excluded tasks only circulate via the includeExcluded listing.
    const current = parseTaskFile(body, ctx, { includeExcluded: true })
    if (!current) return null
    const next = toggleFileTaskInBody(body, current.checked)
    await prepareNoteCreation(root, toPosix(path.relative(root, abs)))
    await fs.writeFile(abs, next, 'utf8')
    return parseTaskFile(next, ctx, { includeExcluded: true })
  }

  const targetIndex = parseTaskIndex(taskId, indexStr)
  // Classified before the write, like the other edits: checked after, a task
  // line in a `.zennotes` file (a template) was toggled before the refusal.
  const { abs, folder } = await resolveNote(root, rel)
  const body = await fs.readFile(abs, 'utf8')
  const toggled = toggleTaskBody(body, targetIndex)
  if (toggled == null) return null
  const newBody = toggled.body
  await prepareNoteCreation(root, toPosix(path.relative(root, abs)))
  await fs.writeFile(abs, newBody, 'utf8')
  const parsed = parseTasksFromBody(
    newBody,
    {
      path: toPosix(path.relative(root, abs)),
      title: path.basename(abs, path.extname(abs)),
      folder
    },
    // The toggle already landed on disk; this re-parse only returns the
    // toggled task, so it must see past a note-level `tasks:` opt-out.
    { includeExcluded: true }
  )
  return parsed[toggled.index] ?? null
}

/**
 * Toggle the task at `targetIndex` the way the app does, recurring tasks
 * included: checking off an open `@repeat:` task writes its next occurrence
 * above it (#1036), and `index` then points at the finished task, which moved
 * down past it. Null when the body holds no task at that index.
 */
export function toggleTaskBody(
  body: string,
  targetIndex: number,
  today: string = toIsoDateLocal(new Date())
): { body: string; index: number } | null {
  const recurring = completeRecurringTaskAtIndex(body, targetIndex, { today })
  if (recurring) return { body: recurring.body, index: targetIndex + recurring.insertedTasks }
  const toggled = toggleTaskInBody(body, targetIndex)
  return toggled == null ? null : { body: toggled, index: targetIndex }
}

/** Split "<path>#<taskIndex>" into its halves. `indexStr` is the literal
 *  `task` for a whole-note file task. */
export function splitTaskId(taskId: string): { rel: string; indexStr: string } {
  const hashIdx = taskId.lastIndexOf('#')
  if (hashIdx < 0) throw new Error(`Malformed task id: ${taskId}`)
  return { rel: taskId.slice(0, hashIdx), indexStr: taskId.slice(hashIdx + 1) }
}

/** Flip a file task's frontmatter `status` (and its `completedDate`). */
export function toggleFileTaskInBody(body: string, currentlyChecked: boolean): string {
  // If it is currently done, reopen it; otherwise mark it done.
  if (currentlyChecked) {
    const reopened = setFrontmatterScalar(body, 'status', 'open')
    return setFrontmatterScalar(reopened, 'completedDate', null)
  }
  const done = setFrontmatterScalar(body, 'status', 'done')
  return setFrontmatterScalar(done, 'completedDate', todayIsoLocal())
}

/** The `#<n>` half of a task id, validated. Throws the same way for a local
 *  and a remote vault, so a typo reads identically either side. */
export function parseTaskIndex(taskId: string, indexStr: string): number {
  const targetIndex = Number.parseInt(indexStr, 10)
  if (!Number.isInteger(targetIndex) || targetIndex < 0) {
    throw new Error(`Malformed task index in id: ${taskId}`)
  }
  return targetIndex
}

/** Flip the nth `- [ ]` checkbox in a body, skipping fenced code. Null when
 *  the body holds no task at that index — the caller reports it as gone. */
export function toggleTaskInBody(body: string, targetIndex: number): string | null {
  const normalized = body.replace(/\r\n/g, '\n')
  const lines = normalized.split('\n')
  let taskIndex = 0
  let inFence = false
  let fenceMarker: string | null = null
  let lineNumber = -1
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceMatch = line.match(FENCE_LINE_RE)
    if (fenceMatch) {
      const marker = fenceMatch[2]
      if (!inFence) {
        inFence = true
        fenceMarker = marker
      } else if (marker === fenceMarker) {
        inFence = false
        fenceMarker = null
      }
      continue
    }
    if (inFence) continue
    if (!TASK_LINE_RE.test(line)) continue
    if (taskIndex === targetIndex) {
      lineNumber = i
      break
    }
    taskIndex += 1
  }
  if (lineNumber < 0) return null
  const original = lines[lineNumber]
  const toggled = original.replace(
    TASK_LINE_RE,
    (_m, ch: string, tail: string) => {
      const fullMatch = original.match(TASK_LINE_RE)!
      const bracketIdx = original.indexOf('[' + ch + ']')
      // Same rules as the app's toggle (cm-toggle-checkbox / toggleTaskAtIndex):
      // open and done flip, in-progress `[/]` checks off to done, and the
      // forwarded / cancelled record markers are left alone. `[/]` used to fall
      // into the "anything else opens" branch, silently erasing it. (#599)
      if (ch === '>' || ch === '-') return fullMatch[0]
      const next = /[xX]/.test(ch) ? ' ' : 'x'
      // Preserve the full prefix (list marker, whitespace) by splicing only
      // the single character inside the brackets.
      if (bracketIdx >= 0) {
        return (
          original.slice(0, bracketIdx + 1) + next + original.slice(bracketIdx + 2)
        )
      }
      return fullMatch[0]
    }
  )
  lines[lineNumber] = toggled
  return lines.join('\n') + (body.endsWith('\n') && !normalized.endsWith('\n') ? '\n' : '')
}

/* ---------- Convenience edits ---------------------------------------- */

/* The body transforms are pure functions so the `zn` CLI's remote backend can
 * apply the identical edit to a body it fetched over HTTP (#493). A remote
 * note is read and written through the server's API, but the edit in between
 * has to be the same one a local note gets, or `zn append` would mean two
 * different things depending on where the vault lives. They live in
 * shared-domain, where the clip links compose the same bytes. */
export { appendToBody, prependToBody }

export async function appendToNote(root: string, rel: string, text: string): Promise<NoteMeta> {
  const { abs, folder } = await resolveNote(root, rel)
  const body = await fs.readFile(abs, 'utf8')
  await prepareNoteCreation(root, toPosix(path.relative(root, abs)))
  await fs.writeFile(abs, appendToBody(body, text), 'utf8')
  return await readMeta(root, abs, folder)
}

export async function prependToNote(root: string, rel: string, text: string): Promise<NoteMeta> {
  const { abs, folder } = await resolveNote(root, rel)
  const body = await fs.readFile(abs, 'utf8')
  await prepareNoteCreation(root, toPosix(path.relative(root, abs)))
  await fs.writeFile(abs, prependToBody(body, text), 'utf8')
  return await readMeta(root, abs, folder)
}

/** Literal find-and-replace on a body. Pure, so the CLI's remote backend and
 *  the MCP compose the same bytes whichever side of the wire the note is on. */
export function replaceInBody(
  body: string,
  find: string,
  replace: string,
  occurrence: 'first' | 'all' = 'first'
): { body: string; replacements: number } {
  if (!find) throw new Error('find is required')
  if (occurrence === 'all') {
    const parts = body.split(find)
    return { body: parts.join(replace), replacements: parts.length - 1 }
  }
  const idx = body.indexOf(find)
  if (idx < 0) return { body, replacements: 0 }
  return { body: body.slice(0, idx) + replace + body.slice(idx + find.length), replacements: 1 }
}

/** Insert `text` before zero-based `lineNumber` (clamped to the body). Pure,
 *  for the same reason as `replaceInBody`. */
export function insertAtLineInBody(body: string, lineNumber: number, text: string): string {
  const lines = body.replace(/\r\n/g, '\n').split('\n')
  const clamped = Math.max(0, Math.min(lines.length, Math.floor(lineNumber)))
  lines.splice(clamped, 0, ...text.split('\n'))
  return lines.join('\n')
}

export async function replaceInNote(
  root: string,
  rel: string,
  find: string,
  replace: string,
  occurrence: 'first' | 'all' = 'first'
): Promise<{ meta: NoteMeta; replacements: number }> {
  const { abs, folder } = await resolveNote(root, rel)
  const body = await fs.readFile(abs, 'utf8')
  const { body: next, replacements } = replaceInBody(body, find, replace, occurrence)
  if (replacements === 0) return { meta: await readMeta(root, abs, folder), replacements: 0 }
  await prepareNoteCreation(root, toPosix(path.relative(root, abs)))
  await fs.writeFile(abs, next, 'utf8')
  return { meta: await readMeta(root, abs, folder), replacements }
}

export async function insertAtLine(
  root: string,
  rel: string,
  lineNumber: number,
  text: string
): Promise<NoteMeta> {
  const { abs, folder } = await resolveNote(root, rel)
  const body = await fs.readFile(abs, 'utf8')
  await prepareNoteCreation(root, toPosix(path.relative(root, abs)))
  await fs.writeFile(abs, insertAtLineInBody(body, lineNumber, text), 'utf8')
  return await readMeta(root, abs, folder)
}

/* ---------- Backlinks ------------------------------------------------- */

/* ---------- Note comments (#738) --------------------------------------- */

export async function readNoteComments(root: string, rel: string): Promise<NoteComment[]> {
  const notePath = toPosix(rel)
  try {
    const raw = await fs.readFile(noteCommentsPath(root, notePath), 'utf8')
    return normalizeNoteComments(JSON.parse(raw), notePath)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    if (err instanceof SyntaxError) return []
    throw err
  }
}

/** Replace a note's comments. An empty list removes the sidecar, as the app
 *  does, so a note with no comments leaves nothing behind. */
export async function writeNoteComments(
  root: string,
  rel: string,
  comments: NoteCommentInput[]
): Promise<NoteComment[]> {
  const notePath = toPosix(rel)
  const normalized = normalizeNoteComments(comments, notePath)
  const abs = noteCommentsPath(root, notePath)
  if (normalized.length === 0) {
    await fs.rm(abs, { force: true })
    return []
  }
  await fs.mkdir(path.dirname(abs), { recursive: true })
  await fs.writeFile(abs, JSON.stringify({ version: 1, comments: normalized }, null, 2), 'utf8')
  return normalized
}

export async function backlinks(root: string, rel: string): Promise<NoteMeta[]> {
  const abs = await resolveSafe(root, rel)
  const all = await listNotes(root)
  return backlinksIn(all, toPosix(path.relative(root, abs)))
}

/** Which of `notes` wikilink to the note at `relPath` (a vault-relative posix
 *  path), matching on title and never counting the note itself. Pure so the
 *  CLI's remote backend gets the same answer from a listing it fetched. */
export function backlinksIn(notes: NoteMeta[], relPath: string): NoteMeta[] {
  const fileName = relPath.split('/').pop() ?? relPath
  const dot = fileName.lastIndexOf('.')
  const targetTitle = (dot > 0 ? fileName.slice(0, dot) : fileName).toLowerCase()
  return notes.filter(
    (meta) =>
      meta.path !== relPath && meta.wikilinks.some((w) => w.toLowerCase() === targetTitle)
  )
}
