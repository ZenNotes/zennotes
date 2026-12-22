import { noteMetadataPath, readNoteCreatedAt, prepareNoteCreation, removeNoteCreation, startNoteCreation } from './note-creation-metadata'
import {
  noteCommentsPath,
  noteCommentsRoot,
  relocateFolderTrees,
  relocateNote,
  renameDirectory
} from './note-sidecars'
import { agentEditFolderPath, removeAgentEditRecord } from './agent-edit-files'
import { promises as fs, type Dirent } from 'node:fs'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { promisify } from 'node:util'
import { app, shell } from 'electron'
import { recordMainPerf } from './perf'
import { resolveCommandViaLoginShell } from './login-shell-path'
import { isEphemeralRoot } from './ephemeral-vaults'
import { isAtomicWriteTempPath, renameWithRetry, writeFileAtomic } from '@zennotes/cloud-node/atomic-write'
import { followMove, forgetTrashed, forgetTrashedUnder, restoreTarget } from '@shared/trash-origins'
import { readTrashOrigins, updateTrashOrigins } from './trash-origins-file'
import { fileIdentity, isSameFile } from './same-file'
import {
  isFolderArea,
  moveFolderBetweenAreas,
  rekeyFolderMapForAreaMove,
  type FolderAreaMoveIO,
  type FolderMoveStep
} from '@shared/folder-area-move'

export { renameWithRetry }
import {
  resolveWikilinkTarget,
  rewriteWikilinksForRename,
  type RenameNoteRef
} from './wikilink-rename'
import {
  DEFAULT_DAILY_NOTE_LOCALE,
  DEFAULT_DAILY_NOTE_TITLE_PATTERN,
  DEFAULT_DAILY_NOTES_DIRECTORY,
  DEFAULT_WEEKLY_NOTE_LOCALE,
  DEFAULT_WEEKLY_NOTE_TITLE_PATTERN,
  DEFAULT_WEEKLY_NOTES_DIRECTORY,
  DEFAULT_MONTHLY_NOTE_LOCALE,
  DEFAULT_MONTHLY_NOTE_TITLE_PATTERN,
  DEFAULT_MONTHLY_NOTES_DIRECTORY,
  AssetMeta,
  DeletedAsset,
  type FolderIconId,
  type FolderColorId,
  type PrimaryNotesLocation,
  type VaultSettings,
  type VaultViewSettings,
  type FileLocationSetting,
  FolderEntry,
  ImportedAsset,
  ImportedAssetKind,
  NoteComment,
  NoteCommentInput,
  NoteContent,
  NoteFolder,
  NoteMeta,
  PastedImageInput,
  LocalVaultEntry,
  VaultDemoTourResult,
  VaultTextSearchBackendPreference,
  VaultTextSearchCapabilities,
  VaultTextSearchBackendResolved,
  VaultTextSearchToolPaths,
  VaultTextSearchMatch,
  VaultChangeEvent,
  VaultInfo
} from '@shared/ipc'
import { currentDemoTourPath, DEMO_TOUR_DIR, demoTourNestedDirs } from '@shared/demo-tour'
import { normalizeNoteComments } from '@shared/note-comments'
import { sanitizeNoteFileTitle } from '@shared/note-file-title'
import { normalizeShareLocation } from '@shared/share-location'
import { parseVaultTextQuery } from '@shared/vault-text-query'
import { extractMarkdownLinkHrefs } from '@shared/markdown-hrefs'
import { FRONTMATTER_BLOCK_RE, frontmatterAliases, frontmatterTags } from '@shared/frontmatter'
import { rewriteAssetReferences } from '@shared/asset-link-rename'
import { resolveAssetPathAmong } from '@shared/asset-path-resolution'
import { IMAGE_FILE_EXTENSIONS, pastedImageFilename } from '@shared/pasted-image'
import {
  DATABASE_SIDECAR_SUFFIX,
  databaseCsvPathFor,
  databaseSchemaPathFor,
  FORM_DATA_FILE,
  FORM_DIR_SUFFIX,
  FORM_SCHEMA_FILE,
  isDatabaseInternalPath,
  isFormDirName
} from '@shared/databases'
import {
  isExcalidrawPath,
  emptyExcalidrawDocument,
  extractObsidianExcalidrawScene,
  isObsidianExcalidrawPath,
  isObsidianExcalidrawMarkdown
} from '@shared/excalidraw'
import { DEMO_TOUR_ASSETS, DEMO_TOUR_NOTES } from './demo-tour-data'
import {
  DEFAULT_FOLDER_PATHS,
  describeSystemFolderPathIssue,
  normalizeSystemFolderPaths,
  resolveFolderPath,
  systemFolderForDirName,
  type SystemFolderPaths
} from '@shared/system-folder-paths'
import {
  normalizeTasksExcludedFolders,
  normalizeTasksIncludedFolders,
  rewriteTasksFoldersForRename
} from '@shared/tasks-excluded-folders'
import { normalizeVaultDisplayName, resolveVaultName } from '@shared/vault-display-name'
import {
  isTypstPreamblePath,
  normalizeTypstPreambleSettings,
  resolveTypstPreambleFolder
} from '@shared/typst-preamble-folder'
import {
  isPathInTemplateFolder,
  normalizeTemplateFolderSettings,
  resolveTemplateFolder,
  rewriteTemplateFolderForRename
} from '@shared/template-folder'
import { normalizeLinkSettings, resolveWikilinkOrder } from '@shared/wikilink-order'
import { normalizeHarperVaultState } from '@shared/harper-settings'
import { normalizeOneLineSettings, rewriteOneLineForRename } from '@shared/one-line'

const CONFIG_FILE = 'zennotes.config.json'
const FOLDERS: NoteFolder[] = ['inbox', 'quick', 'archive', 'trash']
const SYSTEM_FOLDERS = new Set<NoteFolder>(FOLDERS)
// Assets are unified under a top-level `assets/` folder. `attachements`/`_assets`
// are recognized legacy dirs (read + migrated, never the import target). (#185)
const ASSETS_DIR = 'assets'
const PRIMARY_ATTACHMENTS_DIR = 'attachements'
const LEGACY_ATTACHMENTS_DIRS = [PRIMARY_ATTACHMENTS_DIR, '_assets']
const ATTACHMENTS_DIRS = [ASSETS_DIR, ...LEGACY_ATTACHMENTS_DIRS]
const INTERNAL_VAULT_DIR = '.zennotes'
const DELETED_ASSETS_DIR = 'deleted-assets'
// Sidecar metadata written next to each deleted asset so it survives a restart
// and can be listed + restored to its original location from the Trash view.
// A dotfile with an app-specific name so it never collides with an asset file.
const DELETED_ASSET_META = '.zn-deleted.json'
const VAULT_SETTINGS_FILE = 'vault.json'
const NOTE_META_CACHE_FILE = 'note-meta-cache-v1.json'
// Version 6 adds aliases and Markdown links. The server owns version 5.
const NOTE_META_CACHE_VERSION = 6
const RESERVED_ROOT_NAMES = new Set<string>([...FOLDERS, ...ATTACHMENTS_DIRS, INTERNAL_VAULT_DIR])
// The subset that stays reserved however the system folders are remapped:
// asset dirs and our own internal dir are never user note folders, while
// `inbox`/`archive`/… are reserved only while a system folder actually
// resolves there (see systemFolderForDirName).
const RESERVED_NON_SYSTEM_ROOT_NAMES = new Set<string>([
  ...ATTACHMENTS_DIRS,
  INTERNAL_VAULT_DIR
])
const IMAGE_EXTENSIONS = IMAGE_FILE_EXTENSIONS
const PDF_EXTENSIONS = new Set(['.pdf'])
const AUDIO_EXTENSIONS = new Set(['.aac', '.flac', '.m4a', '.mp3', '.ogg', '.wav'])
const VIDEO_EXTENSIONS = new Set(['.m4v', '.mov', '.mp4', '.ogv', '.webm'])
const execFileAsync = promisify(execFile)
const SEARCHABLE_TEXT_FOLDERS: NoteFolder[] = ['inbox', 'quick', 'archive']
const COMMAND_CHECK_TIMEOUT_MS = 1500
const SEARCH_EXEC_MAX_BUFFER = 64 * 1024 * 1024
const SEARCH_CANDIDATE_CACHE_TTL_MS = 30_000
const NOTE_META_READ_CONCURRENCY = 256
const SEARCH_CANDIDATE_READ_CONCURRENCY = 256
const SEARCH_EXECUTABLE_NAMES = {
  ripgrep: new Set(['rg', 'rg.exe']),
  fzf: new Set(['fzf', 'fzf.exe'])
} as const
const VALID_FOLDER_ICON_IDS = new Set<FolderIconId>([
  'folder',
  'bolt',
  'tray',
  'archive',
  'trash',
  'book',
  'bookmark',
  'calendar',
  'briefcase',
  'tag',
  'document',
  'sparkle',
  'code',
  'user',
  'star',
  'heart',
  'link',
  'lightbulb',
  'flask',
  'graduation',
  'music',
  'image',
  'palette',
  'terminal',
  'wrench',
  'globe',
  'map',
  'chart',
  'home'
])

function isFolderIconId(value: unknown): value is FolderIconId {
  return typeof value === 'string' && VALID_FOLDER_ICON_IDS.has(value as FolderIconId)
}

const VALID_FOLDER_COLOR_IDS = new Set<FolderColorId>([
  'red',
  'orange',
  'amber',
  'green',
  'teal',
  'sky',
  'blue',
  'indigo',
  'violet',
  'pink'
])

function isFolderColorId(value: unknown): value is FolderColorId {
  return typeof value === 'string' && VALID_FOLDER_COLOR_IDS.has(value as FolderColorId)
}

function normalizeFolderColors(value: unknown): Record<string, FolderColorId> {
  const out: Record<string, FolderColorId> = {}
  if (value && typeof value === 'object') {
    for (const [key, colorId] of Object.entries(value as Record<string, unknown>)) {
      if (!key || !isFolderColorId(colorId)) continue
      out[key] = colorId
    }
  }
  return out
}

const DEFAULT_VAULT_SETTINGS: VaultSettings = {
  primaryNotesLocation: 'inbox',
  dailyNotes: {
    enabled: false,
    directory: DEFAULT_DAILY_NOTES_DIRECTORY,
    titlePattern: DEFAULT_DAILY_NOTE_TITLE_PATTERN,
    locale: DEFAULT_DAILY_NOTE_LOCALE,
    tasksDueOnNoteDate: true,
    rolloverUnfinishedTasks: false
  },
  weeklyNotes: {
    enabled: false,
    directory: DEFAULT_WEEKLY_NOTES_DIRECTORY,
    titlePattern: DEFAULT_WEEKLY_NOTE_TITLE_PATTERN,
    locale: DEFAULT_WEEKLY_NOTE_LOCALE
  },
  monthlyNotes: {
    enabled: false,
    directory: DEFAULT_MONTHLY_NOTES_DIRECTORY,
    titlePattern: DEFAULT_MONTHLY_NOTE_TITLE_PATTERN,
    locale: DEFAULT_MONTHLY_NOTE_LOCALE
  },
  folderIcons: {},
  folderColors: {},
  favorites: []
}

interface VaultTextSearchCandidate {
  path: string
  title: string
  folder: NoteFolder
  lineNumber: number
  lineText: string
  offset?: number
}

interface ScoredVaultTextSearchCandidate extends VaultTextSearchCandidate {
  score: number
}

let cachedVaultTextSearchCapabilities:
  | { at: number; key: string; value: VaultTextSearchCapabilities }
  | null = null
let cachedVaultTextSearchCandidates:
  | {
      at: number
      key: string
      root: string
      value: VaultTextSearchCandidate[]
    }
  | null = null
const noteMetaCache = new Map<
  string,
  {
    mtimeMs: number
    size: number
    meta: NoteMeta
  }
>()
const loadedPersistedNoteMetaCacheRoots = new Set<string>()
const noteMetaCachePersistTimers = new Map<string, ReturnType<typeof setTimeout>>()
const vaultSettingsCache = new Map<string, { settings: VaultSettings; mtimeMs: number }>()
// Keyed by root, not by vault.json's mtime: what it answers depends on the
// vault's ROOT ENTRIES, which vault.json's mtime says nothing about.
const inferredPrimaryCache = new Map<string, PrimaryNotesLocation>()

export interface PersistedWindowState {
  x: number
  y: number
  width: number
  height: number
  isMaximized: boolean
}

export interface PersistedRemoteWorkspaceConfig {
  baseUrl: string
  authToken?: string | null
}

export interface PersistedRemoteWorkspaceProfile extends PersistedRemoteWorkspaceConfig {
  id: string
  name: string
  vaultPath: string | null
  lastConnectedAt: number | null
}

export type PersistedLocalVault = LocalVaultEntry

export interface PersistedConfig {
  workspaceMode: 'local' | 'remote'
  vaultRoot: string | null
  localVaults: PersistedLocalVault[]
  remoteWorkspace: PersistedRemoteWorkspaceConfig | null
  remoteWorkspaceProfileId: string | null
  remoteWorkspaceProfiles: PersistedRemoteWorkspaceProfile[]
  windowState: PersistedWindowState | null
  zoomFactor: number
  /** Electron accelerator string for the system-wide quick capture hotkey.
   *  Empty string disables the global shortcut. */
  quickCaptureHotkey: string
  /** When true, the quick-capture window stays pinned on top of all windows
   *  and does not auto-hide when it loses focus. */
  quickCapturePinned: boolean
  /** Install newer `zn` releases into the managed CLI as they appear. Off
   *  still checks and reports one in Settings, installing only on request.
   *  Kept here, not in the portable config.toml, because it governs this
   *  machine's managed copy under userData, like the install location. */
  cliAutoUpdate: boolean
  /** Closing the last window hides it to the tray instead (#947). Kept here,
   *  not in the portable config.toml: main needs it before any renderer runs,
   *  and whether a tray exists at all depends on this machine's desktop. */
  keepRunningInTray: boolean
}

export const DEFAULT_QUICK_CAPTURE_HOTKEY = 'CommandOrControl+Shift+Space'

const DEFAULT_CONFIG: PersistedConfig = {
  workspaceMode: 'local',
  vaultRoot: null,
  localVaults: [],
  remoteWorkspace: null,
  remoteWorkspaceProfileId: null,
  remoteWorkspaceProfiles: [],
  windowState: null,
  zoomFactor: 1,
  quickCaptureHotkey: DEFAULT_QUICK_CAPTURE_HOTKEY,
  quickCapturePinned: false,
  cliAutoUpdate: true,
  keepRunningInTray: false
}

let configWriteQueue = Promise.resolve()

function configPath(): string {
  return path.join(app.getPath('userData'), CONFIG_FILE)
}

function normalizeWindowState(value: unknown): PersistedWindowState | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Record<string, unknown>
  const x = candidate['x']
  const y = candidate['y']
  const width = candidate['width']
  const height = candidate['height']
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  ) {
    return null
  }
  return {
    x,
    y,
    width,
    height,
    isMaximized: Boolean(candidate['isMaximized'])
  }
}

function normalizePersistedConfig(value: unknown): PersistedConfig {
  if (!value || typeof value !== 'object') return { ...DEFAULT_CONFIG }
  const candidate = value as Partial<PersistedConfig>
  const zoomFactor =
    typeof candidate.zoomFactor === 'number' && Number.isFinite(candidate.zoomFactor)
      ? Math.min(3, Math.max(0.5, Math.round(candidate.zoomFactor * 100) / 100))
      : DEFAULT_CONFIG.zoomFactor
  const normalizeProfile = (candidate: unknown): PersistedRemoteWorkspaceProfile | null => {
    if (!candidate || typeof candidate !== 'object') return null
    const value = candidate as Record<string, unknown>
    const baseUrl = typeof value.baseUrl === 'string' ? value.baseUrl.trim() : ''
    const name = typeof value.name === 'string' ? value.name.trim() : ''
    if (!baseUrl || !name) return null
    return {
      id: typeof value.id === 'string' && value.id.trim() ? value.id : randomUUID(),
      name,
      baseUrl,
      authToken: typeof value.authToken === 'string' ? value.authToken : null,
      vaultPath: typeof value.vaultPath === 'string' && value.vaultPath.trim() ? value.vaultPath : null,
      lastConnectedAt:
        typeof value.lastConnectedAt === 'number' && Number.isFinite(value.lastConnectedAt)
          ? value.lastConnectedAt
          : null
    }
  }
  const normalizeLocalVault = (candidate: unknown): PersistedLocalVault | null => {
    if (!candidate || typeof candidate !== 'object') return null
    const value = candidate as Record<string, unknown>
    const rawRoot = typeof value.root === 'string' ? value.root.trim() : ''
    if (!rawRoot) return null
    const root = path.resolve(rawRoot)
    const name =
      typeof value.name === 'string' && value.name.trim()
        ? value.name.trim()
        : path.basename(root)
    const lastOpenedAt =
      typeof value.lastOpenedAt === 'number' && Number.isFinite(value.lastOpenedAt)
        ? value.lastOpenedAt
        : 0
    return { root, name, lastOpenedAt }
  }
  const legacyRemoteWorkspace =
    candidate.remoteWorkspace &&
    typeof candidate.remoteWorkspace === 'object' &&
    typeof candidate.remoteWorkspace.baseUrl === 'string'
      ? {
          baseUrl: candidate.remoteWorkspace.baseUrl,
          authToken:
            typeof candidate.remoteWorkspace.authToken === 'string'
              ? candidate.remoteWorkspace.authToken
              : null
        }
      : null
  const remoteWorkspaceProfiles = Array.isArray(candidate.remoteWorkspaceProfiles)
    ? candidate.remoteWorkspaceProfiles
        .map((entry) => normalizeProfile(entry))
        .filter((entry): entry is PersistedRemoteWorkspaceProfile => !!entry)
    : []
  // Only a config from before saved remote workspaces existed (no
  // `remoteWorkspaceProfiles` key at all) gets a profile made up for its
  // connection. In a current config `remoteWorkspace` is just the live
  // connection, which Quick Connect writes a moment before it saves the real
  // profile, so making one up here turned one Quick Connect into two saved
  // workspaces: the real one and a tokenless "ZenNotes Server" that took a new
  // random id on every load until some other write kept it (#870).
  const isPreProfileConfig = !Array.isArray(candidate.remoteWorkspaceProfiles)
  if (
    isPreProfileConfig &&
    legacyRemoteWorkspace &&
    !remoteWorkspaceProfiles.some((entry) => entry.baseUrl === legacyRemoteWorkspace.baseUrl)
  ) {
    remoteWorkspaceProfiles.unshift({
      id: randomUUID(),
      name: 'ZenNotes Server',
      baseUrl: legacyRemoteWorkspace.baseUrl,
      authToken: legacyRemoteWorkspace.authToken,
      vaultPath: null,
      lastConnectedAt: null
    })
  }
  const localVaultsByRoot = new Map<string, PersistedLocalVault>()
  const rawLocalVaults = Array.isArray(candidate.localVaults) ? candidate.localVaults : []
  for (const raw of rawLocalVaults) {
    const entry = normalizeLocalVault(raw)
    if (!entry) continue
    const existing = localVaultsByRoot.get(entry.root)
    if (!existing || entry.lastOpenedAt > existing.lastOpenedAt) {
      localVaultsByRoot.set(entry.root, entry)
    }
  }
  const quickCaptureHotkey =
    typeof candidate.quickCaptureHotkey === 'string'
      ? candidate.quickCaptureHotkey.trim()
      : DEFAULT_QUICK_CAPTURE_HOTKEY
  const quickCapturePinned = candidate.quickCapturePinned === true
  const cliAutoUpdate = candidate.cliAutoUpdate !== false
  const keepRunningInTray = candidate.keepRunningInTray === true
  return {
    workspaceMode: candidate.workspaceMode === 'remote' ? 'remote' : 'local',
    vaultRoot: typeof candidate.vaultRoot === 'string' ? candidate.vaultRoot : null,
    localVaults: [...localVaultsByRoot.values()].sort(
      (a, b) => b.lastOpenedAt - a.lastOpenedAt || a.name.localeCompare(b.name)
    ),
    remoteWorkspace: legacyRemoteWorkspace,
    remoteWorkspaceProfileId:
      typeof candidate.remoteWorkspaceProfileId === 'string' &&
      remoteWorkspaceProfiles.some((entry) => entry.id === candidate.remoteWorkspaceProfileId)
        ? candidate.remoteWorkspaceProfileId
        : null,
    remoteWorkspaceProfiles,
    windowState: normalizeWindowState(candidate.windowState),
    zoomFactor,
    quickCaptureHotkey,
    quickCapturePinned,
    cliAutoUpdate,
    keepRunningInTray
  }
}

export function rememberLocalVault(
  entries: PersistedLocalVault[],
  vault: VaultInfo,
  openedAt = Date.now()
): PersistedLocalVault[] {
  const root = path.resolve(vault.root)
  const next: PersistedLocalVault = {
    root,
    name: vault.name || path.basename(root),
    lastOpenedAt: openedAt
  }
  return [
    next,
    ...entries
      .filter((entry) => path.resolve(entry.root) !== root)
      .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt || a.name.localeCompare(b.name))
  ].slice(0, 20)
}

export function forgetLocalVault(
  entries: PersistedLocalVault[],
  root: string
): PersistedLocalVault[] {
  const target = path.resolve(root)
  return entries.filter((entry) => path.resolve(entry.root) !== target)
}

/**
 * The remembered list with one vault's name replaced, in place: order and
 * `lastOpenedAt` are untouched, because a rename is not a visit (#692). A
 * vault the list does not hold is left for the next open to add.
 */
export function renameLocalVault(
  entries: PersistedLocalVault[],
  root: string,
  name: string
): PersistedLocalVault[] {
  const target = path.resolve(root)
  return entries.map((entry) =>
    path.resolve(entry.root) === target ? { ...entry, name } : entry
  )
}

function configBackupPath(): string {
  return `${configPath()}.bak`
}

function isMissingFileError(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { code?: string }).code === 'ENOENT'
}

async function readConfigFile(target: string): Promise<PersistedConfig | null> {
  try {
    const raw = await fs.readFile(target, 'utf8')
    const trimmed = raw.trim()
    if (!trimmed) return null
    return normalizePersistedConfig(JSON.parse(trimmed))
  } catch (err) {
    if (isMissingFileError(err)) return null
    throw err
  }
}

/** Internal: reads the persisted config and reports whether the bytes on
 *  disk were actually readable. Distinguishes three states:
 *  - `{ readable: true, config }`           — a valid config was read (primary or backup)
 *  - `{ readable: true, config: defaults }` — neither file exists (first run)
 *  - `{ readable: false }`                  — file exists but couldn't be parsed/read
 *
 *  `readable: false` is the dangerous state: returning defaults here lets a
 *  subsequent `saveConfig` clobber the (recoverable) on-disk vault path. */
async function loadConfigSafely(): Promise<
  { readable: true; config: PersistedConfig } | { readable: false }
> {
  const target = configPath()
  const backup = configBackupPath()
  try {
    const primary = await readConfigFile(target)
    if (primary) return { readable: true, config: primary }
  } catch (err) {
    // Primary file exists but is unreadable/corrupt. Try the backup before
    // giving up — losing settings is bad, losing the vault is worse.
    console.error('Failed to read primary config; trying backup', err)
    try {
      const fromBackup = await readConfigFile(backup)
      if (fromBackup) {
        console.warn('Restored config from backup after primary read failure')
        return { readable: true, config: fromBackup }
      }
    } catch (backupErr) {
      console.error('Backup config also unreadable', backupErr)
    }
    return { readable: false }
  }
  // Primary missing or empty. Try backup as a last resort (e.g. crash mid-rename).
  try {
    const fromBackup = await readConfigFile(backup)
    if (fromBackup) {
      console.warn('Primary config missing; restored from backup')
      return { readable: true, config: fromBackup }
    }
  } catch (backupErr) {
    console.error('Backup config unreadable', backupErr)
  }
  return { readable: true, config: { ...DEFAULT_CONFIG } }
}

/** Reads the persisted config, returning defaults if nothing readable is on
 *  disk. Read callers (createWindow, listLocalVaults, etc.) tolerate a stale
 *  view of the config — only writes need the stricter contract enforced in
 *  `updateConfig`. */
export async function loadConfig(): Promise<PersistedConfig> {
  const result = await loadConfigSafely()
  if (result.readable) return result.config
  // Unreadable: callers reading for display can fall back to defaults rather
  // than crashing. Writes go through `updateConfig`, which uses
  // `loadConfigSafely` directly and aborts instead of clobbering.
  return { ...DEFAULT_CONFIG }
}

function sanitizeForPersist(cfg: PersistedConfig): PersistedConfig {
  const normalized = normalizePersistedConfig(cfg)
  return {
    ...normalized,
    remoteWorkspace: normalized.remoteWorkspace
      ? {
          baseUrl: normalized.remoteWorkspace.baseUrl
        }
      : null,
    remoteWorkspaceProfiles: normalized.remoteWorkspaceProfiles.map((profile) => ({
      id: profile.id,
      name: profile.name,
      baseUrl: profile.baseUrl,
      vaultPath: profile.vaultPath,
      lastConnectedAt: profile.lastConnectedAt
    }))
  }
}

const CONFIG_TMP_SUFFIX_RE = /\.\d+\.\d+\.tmp$/

/** Removes orphaned `<configPath>.<pid>.<ts>.tmp` files left behind when a
 *  previous save was interrupted between `fs.open` and `fs.rename`. Best
 *  effort — a missing parent dir or unreadable entries are not fatal. */
async function cleanupStaleConfigTmpFiles(): Promise<void> {
  const dir = path.dirname(configPath())
  const prefix = `${path.basename(configPath())}.`
  let entries: Dirent[]
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  await Promise.all(
    entries
      .filter(
        (entry) =>
          entry.isFile() &&
          entry.name.startsWith(prefix) &&
          CONFIG_TMP_SUFFIX_RE.test(entry.name)
      )
      .map(async (entry) => {
        try {
          await fs.unlink(path.join(dir, entry.name))
        } catch {
          /* ignore */
        }
      })
  )
}

/** Persists the config atomically: write to a temp file, fsync, then rename
 *  over the live file. Before the rename, the previous live file is copied
 *  to `<path>.bak` so a crash mid-rename can't strand the user without a
 *  recoverable config. */
export async function saveConfig(cfg: PersistedConfig): Promise<void> {
  const sanitized = sanitizeForPersist(cfg)
  const target = configPath()
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
  const backup = configBackupPath()
  const payload = JSON.stringify(sanitized, null, 2)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await cleanupStaleConfigTmpFiles()

  // Write + fsync the temp file so the bytes are on disk before we rename.
  const handle = await fs.open(tmp, 'w')
  try {
    await handle.writeFile(payload, 'utf8')
    try {
      await handle.sync()
    } catch (syncErr) {
      // fsync isn't supported on every filesystem. Don't abort the save.
      console.warn('fsync failed for config temp file', syncErr)
    }
  } finally {
    await handle.close()
  }

  // Keep the previous good file as a backup before overwriting. Best-effort:
  // missing primary just means there's nothing to back up yet.
  try {
    await fs.copyFile(target, backup)
  } catch (err) {
    if (!isMissingFileError(err)) {
      console.warn('Failed to refresh config backup', err)
    }
  }

  try {
    await fs.rename(tmp, target)
  } catch (err) {
    // Rename failed — clean up the temp file so it doesn't accumulate.
    try {
      await fs.unlink(tmp)
    } catch {
      /* ignore */
    }
    throw err
  }
  for (const listener of configSavedListeners) {
    try {
      listener(sanitized)
    } catch (err) {
      console.warn('Config listener failed', err)
    }
  }
}

const configSavedListeners = new Set<(cfg: PersistedConfig) => void>()

/** Hears each config save once it is on disk. The macOS share sheet's vault
 *  list follows the remembered vaults this way (share-inbox.ts). */
export function onConfigSaved(listener: (cfg: PersistedConfig) => void): () => void {
  configSavedListeners.add(listener)
  return () => configSavedListeners.delete(listener)
}

export { isAtomicWriteTempPath, writeFileAtomic }


export async function updateConfig(
  updater: (cfg: PersistedConfig) => PersistedConfig | Promise<PersistedConfig>
): Promise<PersistedConfig> {
  let nextConfig = { ...DEFAULT_CONFIG }
  configWriteQueue = configWriteQueue
    .catch(() => {})
    .then(async () => {
      // If the existing config is on disk but unreadable, refuse to write —
      // otherwise a transient read failure (or a half-written file from a
      // crash) would clobber the user's vault path. The in-memory update
      // is still returned so callers behave as expected this session; only
      // persistence is skipped.
      const result = await loadConfigSafely()
      if (!result.readable) {
        nextConfig = normalizePersistedConfig(await updater({ ...DEFAULT_CONFIG }))
        throw new Error('Refusing to persist over unreadable config')
      }
      nextConfig = normalizePersistedConfig(await updater(result.config))
      await saveConfig(nextConfig)
    })
  try {
    await configWriteQueue
  } catch (err) {
    // Don't propagate: a single failed write shouldn't crash the caller.
    // The queue's own `.catch(() => {})` on the next call clears the
    // rejection so subsequent writes can still proceed.
    if (
      !(err instanceof Error) ||
      err.message !== 'Refusing to persist over unreadable config'
    ) {
      console.error('updateConfig failed', err)
    }
  }
  return nextConfig
}

function vaultSettingsPath(root: string): string {
  return path.join(root, INTERNAL_VAULT_DIR, VAULT_SETTINGS_FILE)
}

function noteMetaCachePath(root: string): string {
  return path.join(root, INTERNAL_VAULT_DIR, NOTE_META_CACHE_FILE)
}

/** Absolute path of a database's `.csv` data file (a normal vault file). */
export function databaseDataPath(root: string, rel: string): string {
  return resolveSafe(root, toPosix(rel))
}

/**
 * Absolute path of a database's schema/sidecar. New layout: `<Name>.base/
 * schema.json`. A legacy loose `.csv` (not in a `.base` folder) falls back to
 * the co-located `<rel>.csv.base.json` so old vaults still read.
 */
export function databaseSidecarPath(root: string, rel: string): string {
  const schemaRel = databaseSchemaPathFor(toPosix(rel))
  return resolveSafe(root, schemaRel ?? `${toPosix(rel)}${DATABASE_SIDECAR_SUFFIX}`)
}

function cloneVaultSettings(settings: VaultSettings): VaultSettings {
  return {
    ...(settings.displayName ? { displayName: settings.displayName } : {}),
    primaryNotesLocation: settings.primaryNotesLocation,
    dailyNotes: {
      enabled: settings.dailyNotes.enabled,
      directory: settings.dailyNotes.directory,
      titlePattern: settings.dailyNotes.titlePattern,
      locale: settings.dailyNotes.locale,
      legacyPatterns: settings.dailyNotes.legacyPatterns?.map((pattern) => ({ ...pattern })),
      templateId: settings.dailyNotes.templateId,
      tasksDueOnNoteDate: settings.dailyNotes.tasksDueOnNoteDate,
      rolloverUnfinishedTasks: settings.dailyNotes.rolloverUnfinishedTasks
    },
    weeklyNotes: {
      enabled: settings.weeklyNotes.enabled,
      directory: settings.weeklyNotes.directory,
      titlePattern: settings.weeklyNotes.titlePattern,
      locale: settings.weeklyNotes.locale,
      legacyPatterns: settings.weeklyNotes.legacyPatterns?.map((pattern) => ({ ...pattern })),
      templateId: settings.weeklyNotes.templateId
    },
    monthlyNotes: {
      enabled: settings.monthlyNotes.enabled,
      directory: settings.monthlyNotes.directory,
      titlePattern: settings.monthlyNotes.titlePattern,
      locale: settings.monthlyNotes.locale,
      legacyPatterns: settings.monthlyNotes.legacyPatterns?.map((pattern) => ({ ...pattern })),
      templateId: settings.monthlyNotes.templateId
    },
    folderIcons: { ...settings.folderIcons },
    folderColors: { ...settings.folderColors },
    favorites: [...settings.favorites],
    ...(settings.view ? { view: cloneVaultViewSettings(settings.view) } : {}),
    ...(settings.drawingsLocation
      ? { drawingsLocation: { ...settings.drawingsLocation } }
      : {}),
    ...(settings.databasesLocation
      ? { databasesLocation: { ...settings.databasesLocation } }
      : {}),
    // The value handed back is what the renderer keeps until its next full
    // reload, so every optional field that was written has to come back too.
    ...(settings.tasksLocation ? { tasksLocation: { ...settings.tasksLocation } } : {}),
    ...(settings.sharesLocation ? { sharesLocation: { ...settings.sharesLocation } } : {}),
    ...(settings.systemFolderPaths
      ? { systemFolderPaths: { ...settings.systemFolderPaths } }
      : {}),
    ...(settings.tasks
      ? {
          tasks: {
            ...settings.tasks,
            ...(settings.tasks.excludedFolders
              ? { excludedFolders: [...settings.tasks.excludedFolders] }
              : {}),
            ...(settings.tasks.includedFolders
              ? { includedFolders: [...settings.tasks.includedFolders] }
              : {})
          }
        }
      : {}),
    ...(settings.typstPreambles ? { typstPreambles: { ...settings.typstPreambles } } : {}),
    ...(settings.templates ? { templates: { ...settings.templates } } : {}),
    ...(settings.oneLine ? { oneLine: { ...settings.oneLine } } : {}),
    ...(settings.links ? { links: { ...settings.links } } : {}),
    ...(settings.harper
      ? {
          harper: {
            words: [...settings.harper.words],
            ignoredLints: [...settings.harper.ignoredLints]
          }
        }
      : {})
  }
}

/** Deep-clone the per-vault view overrides (#292) — plain data, but the nested
 *  records need their own copies so callers can't mutate the stored object. */
function cloneVaultViewSettings(view: VaultViewSettings): VaultViewSettings {
  return {
    ...view,
    ...(view.kanbanColumnTitles ? { kanbanColumnTitles: { ...view.kanbanColumnTitles } } : {}),
    ...(view.kanbanColumnOrder
      ? {
          kanbanColumnOrder: Object.fromEntries(
            Object.entries(view.kanbanColumnOrder).map(([group, ids]) => [group, [...ids]])
          )
        }
      : {}),
    ...(view.kanbanCardOrder
      ? {
          kanbanCardOrder: Object.fromEntries(
            Object.entries(view.kanbanCardOrder).map(([column, keys]) => [column, [...keys]])
          )
        }
      : {}),
    ...(view.systemFolderLabels ? { systemFolderLabels: { ...view.systemFolderLabels } } : {})
  }
}

function normalizeDailyNotesDirectory(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_DAILY_NOTES_DIRECTORY
  const trimmed = value.trim().replace(/^\/+|\/+$/g, '')
  return trimmed || DEFAULT_DAILY_NOTES_DIRECTORY
}

function normalizeDailyNoteTitlePattern(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_DAILY_NOTE_TITLE_PATTERN
  const trimmed = value.trim().replace(/[\\/]+/g, '-')
  return trimmed || DEFAULT_DAILY_NOTE_TITLE_PATTERN
}

function normalizeDailyNoteLocale(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_DAILY_NOTE_LOCALE
  const trimmed = value.trim()
  return trimmed || DEFAULT_DAILY_NOTE_LOCALE
}

function normalizeWeeklyNoteTitlePattern(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_WEEKLY_NOTE_TITLE_PATTERN
  const trimmed = value.trim().replace(/[\\/]+/g, '-')
  return trimmed || DEFAULT_WEEKLY_NOTE_TITLE_PATTERN
}

function normalizeWeeklyNoteLocale(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_WEEKLY_NOTE_LOCALE
  const trimmed = value.trim()
  return trimmed || DEFAULT_WEEKLY_NOTE_LOCALE
}

function normalizeWeeklyNotesDirectory(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_WEEKLY_NOTES_DIRECTORY
  const trimmed = value.trim().replace(/^\/+|\/+$/g, '')
  return trimmed || DEFAULT_WEEKLY_NOTES_DIRECTORY
}

function normalizeMonthlyNoteTitlePattern(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_MONTHLY_NOTE_TITLE_PATTERN
  const trimmed = value.trim().replace(/[\\/]+/g, '-')
  return trimmed || DEFAULT_MONTHLY_NOTE_TITLE_PATTERN
}

function normalizeMonthlyNoteLocale(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_MONTHLY_NOTE_LOCALE
  const trimmed = value.trim()
  return trimmed || DEFAULT_MONTHLY_NOTE_LOCALE
}

function normalizeMonthlyNotesDirectory(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_MONTHLY_NOTES_DIRECTORY
  const trimmed = value.trim().replace(/^\/+|\/+$/g, '')
  return trimmed || DEFAULT_MONTHLY_NOTES_DIRECTORY
}

function normalizeTemplateId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

function normalizeDailyNoteLegacyPatterns(value: unknown): VaultSettings['dailyNotes']['legacyPatterns'] {
  if (!Array.isArray(value)) return []
  const out: NonNullable<VaultSettings['dailyNotes']['legacyPatterns']> = []
  const seen = new Set<string>()
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const pattern = item as { directory?: unknown; titlePattern?: unknown; locale?: unknown }
    const next = {
      directory: normalizeDailyNotesDirectory(pattern.directory),
      titlePattern: normalizeDailyNoteTitlePattern(pattern.titlePattern),
      locale: normalizeDailyNoteLocale(pattern.locale)
    }
    const key = `${next.directory}\0${next.titlePattern}\0${next.locale}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(next)
  }
  return out
}

function normalizeWeeklyNoteLegacyPatterns(value: unknown): VaultSettings['weeklyNotes']['legacyPatterns'] {
  if (!Array.isArray(value)) return []
  const out: NonNullable<VaultSettings['weeklyNotes']['legacyPatterns']> = []
  const seen = new Set<string>()
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const pattern = item as { directory?: unknown; titlePattern?: unknown; locale?: unknown }
    const next = {
      directory: normalizeWeeklyNotesDirectory(pattern.directory),
      titlePattern: normalizeWeeklyNoteTitlePattern(pattern.titlePattern),
      locale: normalizeWeeklyNoteLocale(pattern.locale)
    }
    const key = `${next.directory}\0${next.titlePattern}\0${next.locale}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(next)
  }
  return out
}

function normalizeMonthlyNoteLegacyPatterns(
  value: unknown
): VaultSettings['monthlyNotes']['legacyPatterns'] {
  if (!Array.isArray(value)) return []
  const out: NonNullable<VaultSettings['monthlyNotes']['legacyPatterns']> = []
  const seen = new Set<string>()
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const pattern = item as { directory?: unknown; titlePattern?: unknown; locale?: unknown }
    const next = {
      directory: normalizeMonthlyNotesDirectory(pattern.directory),
      titlePattern: normalizeMonthlyNoteTitlePattern(pattern.titlePattern),
      locale: normalizeMonthlyNoteLocale(pattern.locale)
    }
    const key = `${next.directory}\0${next.titlePattern}\0${next.locale}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(next)
  }
  return out
}

function normalizePrimaryNotesLocation(value: unknown): PrimaryNotesLocation {
  return value === 'root' ? 'root' : 'inbox'
}

/** Persist a drawings/databases file-location setting; mirrors the renderer's
 *  normalizer so the round-trip through vault.json keeps the value. (#362) */
function normalizeFileLocation(value: unknown): FileLocationSetting {
  const v = value as { mode?: unknown; folder?: unknown } | null | undefined
  if (v?.mode === 'active-note') return { mode: 'active-note' }
  if (v?.mode === 'folder') {
    // Keep `folder` mode even when empty so the setting sticks while the user is
    // still typing the folder; an empty folder resolves to the primary root.
    const folder = (typeof v.folder === 'string' ? v.folder : '')
      .trim()
      .replace(/^\/+|\/+$/g, '')
    return { mode: 'folder', folder }
  }
  return { mode: 'primary' }
}

function normalizeVaultSettings(
  value: unknown,
  fallbackPrimary: PrimaryNotesLocation = DEFAULT_VAULT_SETTINGS.primaryNotesLocation
): VaultSettings {
  if (!value || typeof value !== 'object') {
    return {
      primaryNotesLocation: fallbackPrimary,
      dailyNotes: {
        enabled: DEFAULT_VAULT_SETTINGS.dailyNotes.enabled,
        directory: DEFAULT_DAILY_NOTES_DIRECTORY,
        titlePattern: DEFAULT_DAILY_NOTE_TITLE_PATTERN,
        locale: DEFAULT_DAILY_NOTE_LOCALE,
        tasksDueOnNoteDate: DEFAULT_VAULT_SETTINGS.dailyNotes.tasksDueOnNoteDate,
        rolloverUnfinishedTasks: DEFAULT_VAULT_SETTINGS.dailyNotes.rolloverUnfinishedTasks
      },
      weeklyNotes: {
        enabled: DEFAULT_VAULT_SETTINGS.weeklyNotes.enabled,
        directory: DEFAULT_WEEKLY_NOTES_DIRECTORY,
        titlePattern: DEFAULT_WEEKLY_NOTE_TITLE_PATTERN,
        locale: DEFAULT_WEEKLY_NOTE_LOCALE
      },
      monthlyNotes: {
        enabled: DEFAULT_VAULT_SETTINGS.monthlyNotes.enabled,
        directory: DEFAULT_MONTHLY_NOTES_DIRECTORY,
        titlePattern: DEFAULT_MONTHLY_NOTE_TITLE_PATTERN,
        locale: DEFAULT_MONTHLY_NOTE_LOCALE
      },
      drawingsLocation: { mode: 'primary' },
      databasesLocation: { mode: 'primary' },
      tasksLocation: { mode: 'primary' },
      sharesLocation: { mode: 'quick' },
      folderIcons: {},
      folderColors: {},
      favorites: []
    }
  }
  const candidate = value as {
    displayName?: unknown
    primaryNotesLocation?: unknown
    dailyNotes?: {
      enabled?: unknown
      directory?: unknown
      titlePattern?: unknown
      locale?: unknown
      legacyPatterns?: unknown
      templateId?: unknown
      tasksDueOnNoteDate?: unknown
      rolloverUnfinishedTasks?: unknown
    } | null
    weeklyNotes?: {
      enabled?: unknown
      directory?: unknown
      titlePattern?: unknown
      locale?: unknown
      legacyPatterns?: unknown
      templateId?: unknown
    } | null
    monthlyNotes?: {
      enabled?: unknown
      directory?: unknown
      titlePattern?: unknown
      locale?: unknown
      legacyPatterns?: unknown
      templateId?: unknown
    } | null
    drawingsLocation?: unknown
    databasesLocation?: unknown
    tasksLocation?: unknown
    sharesLocation?: unknown
    folderIcons?: Record<string, unknown> | null
    folderColors?: Record<string, unknown> | null
    favorites?: unknown
    view?: unknown
    systemFolderPaths?: unknown
    tasks?: unknown
    typstPreambles?: unknown
    templates?: unknown
    oneLine?: unknown
    links?: unknown
    harper?: unknown
  }
  const folderIcons: Record<string, FolderIconId> = {}
  if (candidate.folderIcons && typeof candidate.folderIcons === 'object') {
    for (const [key, iconId] of Object.entries(candidate.folderIcons)) {
      if (!key || !isFolderIconId(iconId)) continue
      folderIcons[key] = iconId
    }
  }
  return {
    // Undefined when unset, which JSON.stringify leaves out, so a vault that
    // never named itself keeps a vault.json without the key (#692).
    displayName: normalizeVaultDisplayName(candidate.displayName),
    primaryNotesLocation: normalizePrimaryNotesLocation(
      candidate.primaryNotesLocation ?? fallbackPrimary
    ),
    dailyNotes: {
      enabled:
        typeof candidate.dailyNotes?.enabled === 'boolean'
          ? candidate.dailyNotes.enabled
          : DEFAULT_VAULT_SETTINGS.dailyNotes.enabled,
      directory: normalizeDailyNotesDirectory(candidate.dailyNotes?.directory),
      titlePattern: normalizeDailyNoteTitlePattern(candidate.dailyNotes?.titlePattern),
      locale: normalizeDailyNoteLocale(candidate.dailyNotes?.locale),
      legacyPatterns: normalizeDailyNoteLegacyPatterns(candidate.dailyNotes?.legacyPatterns),
      templateId: normalizeTemplateId(candidate.dailyNotes?.templateId),
      tasksDueOnNoteDate: candidate.dailyNotes?.tasksDueOnNoteDate !== false,
      rolloverUnfinishedTasks: candidate.dailyNotes?.rolloverUnfinishedTasks === true
    },
    weeklyNotes: {
      enabled:
        typeof candidate.weeklyNotes?.enabled === 'boolean'
          ? candidate.weeklyNotes.enabled
          : DEFAULT_VAULT_SETTINGS.weeklyNotes.enabled,
      directory: normalizeWeeklyNotesDirectory(candidate.weeklyNotes?.directory),
      titlePattern: normalizeWeeklyNoteTitlePattern(candidate.weeklyNotes?.titlePattern),
      locale: normalizeWeeklyNoteLocale(candidate.weeklyNotes?.locale),
      legacyPatterns: normalizeWeeklyNoteLegacyPatterns(candidate.weeklyNotes?.legacyPatterns),
      templateId: normalizeTemplateId(candidate.weeklyNotes?.templateId)
    },
    monthlyNotes: {
      enabled:
        typeof candidate.monthlyNotes?.enabled === 'boolean'
          ? candidate.monthlyNotes.enabled
          : DEFAULT_VAULT_SETTINGS.monthlyNotes.enabled,
      directory: normalizeMonthlyNotesDirectory(candidate.monthlyNotes?.directory),
      titlePattern: normalizeMonthlyNoteTitlePattern(candidate.monthlyNotes?.titlePattern),
      locale: normalizeMonthlyNoteLocale(candidate.monthlyNotes?.locale),
      legacyPatterns: normalizeMonthlyNoteLegacyPatterns(candidate.monthlyNotes?.legacyPatterns),
      templateId: normalizeTemplateId(candidate.monthlyNotes?.templateId)
    },
    drawingsLocation: normalizeFileLocation(candidate.drawingsLocation),
    databasesLocation: normalizeFileLocation(candidate.databasesLocation),
    tasksLocation: normalizeFileLocation(candidate.tasksLocation),
    sharesLocation: normalizeShareLocation(candidate.sharesLocation),
    folderIcons,
    folderColors: normalizeFolderColors(candidate.folderColors),
    favorites: normalizeFavorites(candidate.favorites),
    view: normalizeVaultViewSettings(candidate.view),
    systemFolderPaths: normalizeSystemFolderPaths(candidate.systemFolderPaths),
    tasks: normalizeTasksSettings(candidate.tasks),
    typstPreambles: normalizeTypstPreambleSettings(candidate.typstPreambles),
    // The template folder (#1024): undefined unless a usable path is set, so
    // JSON.stringify leaves the key out of an untouched vault.json.
    templates: normalizeTemplateFolderSettings(candidate.templates),
    oneLine: normalizeOneLineSettings(candidate.oneLine),
    // The wikilink order (#1189): undefined at the default, so it stays out.
    links: normalizeLinkSettings(candidate.links),
    harper: normalizeHarperVaultState(candidate.harper)
  }
}

/** Carry the Tasks-system settings through the round-trip: validated
 *  excludedFolders (#458) and includedFolders (#962) lists, each left out when
 *  empty, or undefined when nothing survives so vault.json stays free of empty
 *  stubs. */
function normalizeTasksSettings(raw: unknown): VaultSettings['tasks'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const lists = raw as { excludedFolders?: unknown; includedFolders?: unknown }
  const excluded = normalizeTasksExcludedFolders(lists.excludedFolders)
  const included = normalizeTasksIncludedFolders(lists.includedFolders)
  if (excluded.length === 0 && included.length === 0) return undefined
  return {
    ...(excluded.length > 0 ? { excludedFolders: excluded } : {}),
    ...(included.length > 0 ? { includedFolders: included } : {})
  }
}

/** Carry the per-vault view overrides (#292) through the round-trip, keeping
 *  only known keys. The renderer validates the values strictly; here we just
 *  preserve a clean object (or undefined when there are no overrides). Every
 *  key of VaultViewSettings must be listed: a key missing here is dropped on
 *  every save, so the renderer's per-vault choice silently never sticks. */
function normalizeVaultViewSettings(raw: unknown): VaultViewSettings | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const c = raw as Record<string, unknown>
  const view: VaultViewSettings = {}
  if (typeof c.noteSortOrder === 'string') view.noteSortOrder = c.noteSortOrder
  if (typeof c.assetSortOrder === 'string') view.assetSortOrder = c.assetSortOrder
  if (typeof c.groupByKind === 'boolean') view.groupByKind = c.groupByKind
  if (typeof c.tasksViewMode === 'string') view.tasksViewMode = c.tasksViewMode
  if (typeof c.kanbanGroupBy === 'string') view.kanbanGroupBy = c.kanbanGroupBy
  if (typeof c.kanbanFolderRoot === 'string') view.kanbanFolderRoot = c.kanbanFolderRoot
  if (Array.isArray(c.kanbanStatuses)) {
    view.kanbanStatuses = c.kanbanStatuses.filter(
      (status): status is string => typeof status === 'string'
    )
  }
  if (c.kanbanColumnTitles && typeof c.kanbanColumnTitles === 'object') {
    view.kanbanColumnTitles = c.kanbanColumnTitles as Record<string, string>
  }
  if (c.kanbanColumnOrder && typeof c.kanbanColumnOrder === 'object') {
    view.kanbanColumnOrder = c.kanbanColumnOrder as Record<string, string[]>
  }
  if (c.kanbanCardOrder && typeof c.kanbanCardOrder === 'object') {
    view.kanbanCardOrder = c.kanbanCardOrder as Record<string, string[]>
  }
  if (typeof c.autoReveal === 'boolean') view.autoReveal = c.autoReveal
  if (c.systemFolderLabels && typeof c.systemFolderLabels === 'object') {
    view.systemFolderLabels = c.systemFolderLabels as Record<string, unknown>
  }
  if (typeof c.unifiedSidebar === 'boolean') view.unifiedSidebar = c.unifiedSidebar
  return Object.keys(view).length > 0 ? view : undefined
}

function normalizeFavorites(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string' || !entry || seen.has(entry)) continue
    seen.add(entry)
    out.push(entry)
  }
  return out
}

function folderIconKey(folder: NoteFolder, subpath: string): string {
  return `${folder}:${subpath}`
}

function rewriteFolderIconsForRename(
  folderIcons: Record<string, FolderIconId>,
  folder: NoteFolder,
  oldSubpath: string,
  newSubpath: string
): Record<string, FolderIconId> {
  const next: Record<string, FolderIconId> = {}
  const exactKey = folderIconKey(folder, oldSubpath)
  const prefix = `${exactKey}/`
  for (const [key, value] of Object.entries(folderIcons)) {
    if (key === exactKey) {
      next[folderIconKey(folder, newSubpath)] = value
      continue
    }
    if (key.startsWith(prefix)) {
      next[folderIconKey(folder, newSubpath) + key.slice(exactKey.length)] = value
      continue
    }
    next[key] = value
  }
  return next
}

function removeFolderIcons(
  folderIcons: Record<string, FolderIconId>,
  folder: NoteFolder,
  subpath: string
): Record<string, FolderIconId> {
  const next: Record<string, FolderIconId> = {}
  const exactKey = folderIconKey(folder, subpath)
  const prefix = `${exactKey}/`
  for (const [key, value] of Object.entries(folderIcons)) {
    if (key === exactKey || key.startsWith(prefix)) continue
    next[key] = value
  }
  return next
}

function rewriteFolderColorsForRename(
  folderColors: Record<string, FolderColorId>,
  folder: NoteFolder,
  oldSubpath: string,
  newSubpath: string
): Record<string, FolderColorId> {
  const next: Record<string, FolderColorId> = {}
  const exactKey = folderIconKey(folder, oldSubpath)
  const prefix = `${exactKey}/`
  for (const [key, value] of Object.entries(folderColors)) {
    if (key === exactKey) {
      next[folderIconKey(folder, newSubpath)] = value
      continue
    }
    if (key.startsWith(prefix)) {
      next[folderIconKey(folder, newSubpath) + key.slice(exactKey.length)] = value
      continue
    }
    next[key] = value
  }
  return next
}

function removeFolderColors(
  folderColors: Record<string, FolderColorId>,
  folder: NoteFolder,
  subpath: string
): Record<string, FolderColorId> {
  const next: Record<string, FolderColorId> = {}
  const exactKey = folderIconKey(folder, subpath)
  const prefix = `${exactKey}/`
  for (const [key, value] of Object.entries(folderColors)) {
    if (key === exactKey || key.startsWith(prefix)) continue
    next[key] = value
  }
  return next
}

function duplicateFolderIcons(
  folderIcons: Record<string, FolderIconId>,
  folder: NoteFolder,
  sourceSubpath: string,
  targetSubpath: string
): Record<string, FolderIconId> {
  const next: Record<string, FolderIconId> = { ...folderIcons }
  const exactKey = folderIconKey(folder, sourceSubpath)
  const prefix = `${exactKey}/`
  for (const [key, value] of Object.entries(folderIcons)) {
    if (key === exactKey) {
      next[folderIconKey(folder, targetSubpath)] = value
      continue
    }
    if (key.startsWith(prefix)) {
      next[folderIconKey(folder, targetSubpath) + key.slice(exactKey.length)] = value
    }
  }
  return next
}

async function inferPrimaryNotesLocation(
  root: string,
  systemFolderPaths?: SystemFolderPaths | null
): Promise<PrimaryNotesLocation> {
  let entries: Dirent[]
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch {
    return DEFAULT_VAULT_SETTINGS.primaryNotesLocation
  }
  // Remapped system folders (vault.json `systemFolderPaths`) are system
  // directories, not loose user content: without this, a vault whose inbox is
  // `01 - Entry` reads as a flat root-mode vault and the "notes at your vault
  // root aren't shown" banner fires on a perfectly configured vault.
  const customDirs = new Set<string>()
  if (systemFolderPaths) {
    for (const value of Object.values(systemFolderPaths)) {
      if (value) customDirs.add(value.toLowerCase())
    }
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    if (RESERVED_ROOT_NAMES.has(entry.name)) continue
    if (customDirs.has(entry.name.toLowerCase())) continue
    if (entry.isDirectory()) return 'root'
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) return 'root'
  }
  return DEFAULT_VAULT_SETTINGS.primaryNotesLocation
}

/**
 * True when the vault is in `inbox` primary-notes mode but its root holds
 * markdown files or non-system folders that only `root` mode would surface —
 * i.e. an Obsidian-style flat vault that was detected as Inbox (e.g. a flaky
 * first directory read on an iCloud/symlinked folder fell back to the default)
 * and is now silently hiding the user's notes. Drives the "Switch to Vault
 * root" banner so an empty-looking vault is explained instead of silent.
 */
export async function rootContentHiddenByInboxMode(root: string): Promise<boolean> {
  const settings = await getVaultSettings(root)
  if (settings.primaryNotesLocation !== 'inbox') return false
  return (await inferPrimaryNotesLocation(root, settings.systemFolderPaths)) === 'root'
}

async function vaultLooksEmpty(root: string): Promise<boolean> {
  let entries: Dirent[]
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch {
    return true
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    if (entry.name === INTERNAL_VAULT_DIR) continue
    return false
  }
  return true
}

/** True when vault.json answers the primary-notes question itself, so nothing
 *  has to be inferred from the vault's layout. */
function statesPrimaryNotesLocation(parsed: unknown): boolean {
  if (!parsed || typeof parsed !== 'object') return false
  return (parsed as { primaryNotesLocation?: unknown }).primaryNotesLocation != null
}

function statesRootMode(parsed: unknown): boolean {
  return (parsed as { primaryNotesLocation?: unknown } | null)?.primaryNotesLocation === 'root'
}

/** The remap stated by a parsed (or caller-supplied) settings object, for the
 *  inference (a remapped system dir is not loose root content). */
function statedSystemFolderPaths(parsed: unknown): SystemFolderPaths {
  if (!parsed || typeof parsed !== 'object') return {}
  return normalizeSystemFolderPaths((parsed as { systemFolderPaths?: unknown }).systemFolderPaths)
}

/**
 * `inferPrimaryNotesLocation` memoized per root.
 *
 * The inference is a whole-root `readdir`, and `folderOf()` awaits
 * `getVaultSettings` on every note read and write, so an un-memoized inference
 * turned a save burst into one directory listing per file. The answer only
 * changes when the root's own entries do, which is what
 * `vaultChangeAffectsSettings` watches for.
 */
async function inferredPrimaryNotesLocation(
  root: string,
  systemFolderPaths?: SystemFolderPaths | null
): Promise<PrimaryNotesLocation> {
  const cached = inferredPrimaryCache.get(root)
  if (cached) return cached
  const inferred = await inferPrimaryNotesLocation(root, systemFolderPaths)
  inferredPrimaryCache.set(root, inferred)
  return inferred
}

export async function getVaultSettings(root: string): Promise<VaultSettings> {
  const settingsFile = vaultSettingsPath(root)
  // One handle serves both the mtime check and the read, so the mtime that
  // keys the cache always describes the bytes that were parsed. A stat of the
  // path followed by a read of the path leaves a window where the file is
  // swapped in between, caching version A's mtime with version B's content
  // (js/file-system-race; same treatment as readWorkflowImportFile).
  let handle
  try {
    handle = await fs.open(settingsFile, 'r')
  } catch {
    const cached = vaultSettingsCache.get(root)
    if (cached) {
      vaultSettingsCache.delete(root)
    }
    return normalizeVaultSettings(null, await inferredPrimaryNotesLocation(root))
  }
  try {
    const stat = await handle.stat()
    const cached = vaultSettingsCache.get(root)
    if (cached && sameMtimeMs(cached.mtimeMs, stat.mtimeMs)) {
      return cached.settings
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(await handle.readFile({ encoding: 'utf8' }))
    } catch {
      return normalizeVaultSettings(null, await inferredPrimaryNotesLocation(root))
    }
    // The layout is only consulted for a question vault.json left unanswered.
    // A file that states its primaryNotesLocation therefore costs no readdir at
    // all, and the remap it also states keeps the inference honest when it is
    // needed (a remapped inbox is a system dir, not loose root content).
    const fallbackPrimary = statesPrimaryNotesLocation(parsed)
      ? DEFAULT_VAULT_SETTINGS.primaryNotesLocation
      : await inferredPrimaryNotesLocation(root, statedSystemFolderPaths(parsed))
    const settings = normalizeVaultSettings(parsed, fallbackPrimary)
    warnAboutDiscardedFolderPaths(parsed, settings)
    vaultSettingsCache.set(root, { settings, mtimeMs: stat.mtimeMs })
    return settings
  } finally {
    await handle.close().catch(() => {})
  }
}


/**
 * Say something when a hand-written `systemFolderPaths` entry is thrown away.
 *
 * Normalization drops what it cannot use, which is the right way to read a file
 * a person may have edited with any text editor, and it used to be completely
 * silent: someone who wrote `"quick": "docs/zennotes/quick"` got the default
 * `quick/` back with no hint that their line had been refused, and reasonably
 * concluded the setting did not work (#533). The Settings screen explains a
 * rejected value as it is typed; this is the same courtesy for the file.
 *
 * Runs only where vault.json is actually parsed, which the mtime cache above
 * makes once per change rather than once per read.
 */
function warnAboutDiscardedFolderPaths(parsed: unknown, settings: VaultSettings): void {
  // The RAW object, deliberately: `statedSystemFolderPaths` normalizes, which
  // is exactly the step that throws the bad value away, so asking it what the
  // file said reports only what survived.
  if (!parsed || typeof parsed !== 'object') return
  const stated = (parsed as { systemFolderPaths?: unknown }).systemFolderPaths
  if (!stated || typeof stated !== 'object') return
  for (const [folder, value] of Object.entries(stated as Record<string, unknown>)) {
    if (!(folder in DEFAULT_FOLDER_PATHS)) continue
    if (typeof value !== 'string' || value.trim() === '') continue
    const kept = settings.systemFolderPaths?.[folder as NoteFolder]
    if (kept === value.trim()) continue
    // Its own default is not a rejection, just a redundant line.
    if (value.trim() === DEFAULT_FOLDER_PATHS[folder as NoteFolder]) continue
    const reason =
      describeSystemFolderPathIssue(folder as NoteFolder, value, settings.systemFolderPaths) ??
      'it could not be used'
    console.warn(
      `[zen] vault.json: systemFolderPaths.${folder} = ${JSON.stringify(value)} was ignored. ${reason}`
    )
  }
}

export async function setVaultSettings(
  root: string,
  next: VaultSettings
): Promise<VaultSettings> {
  const previousPrimary = (await getVaultSettings(root)).primaryNotesLocation
  const fallbackPrimary = statesPrimaryNotesLocation(next)
    ? DEFAULT_VAULT_SETTINGS.primaryNotesLocation
    : await inferredPrimaryNotesLocation(root, statedSystemFolderPaths(next))
  const normalized = normalizeVaultSettings(next, fallbackPrimary)
  // A note's tags now depend on the preamble folder (#562), so cached metas
  // describe the OLD setting the moment it moves: renaming the folder has to
  // drop them or the vault keeps serving tags it no longer believes in, and
  // pointing the setting away from `typst` would never give those notes their
  // tags back. Read before the write, while the cache still holds the old value.
  const previousPreambleFolder = await typstPreambleFolderFor(root)
  // Temporary folder session (#): never write .zennotes/vault.json into a
  // folder the user only dropped in to read. Keep the change in memory.
  if (isEphemeralRoot(root)) return cloneVaultSettings(normalized)
  await fs.mkdir(path.dirname(vaultSettingsPath(root)), { recursive: true })
  await fs.writeFile(vaultSettingsPath(root), JSON.stringify(normalized, null, 2), 'utf8')
  const writeStat = await fs.stat(vaultSettingsPath(root))
  vaultSettingsCache.set(root, { settings: normalized, mtimeMs: writeStat.mtimeMs })
  if (resolveTypstPreambleFolder(normalized.typstPreambles?.folder) !== previousPreambleFolder) {
    invalidateNoteMetaCache(root)
  }
  if (normalized.primaryNotesLocation === 'inbox') {
    // The RESOLVED inbox, not the literal one: creating `<root>/inbox` while
    // the settings point the inbox at `01 - Entry/` left a stray directory
    // that every classifier then read as the system inbox, and the remap did
    // nothing at all.
    await fs.mkdir(
      path.join(root, resolveFolderPath('inbox', normalized.systemFolderPaths)),
      { recursive: true }
    )
    // A new root-level directory is exactly what the inference reads.
    inferredPrimaryCache.delete(root)
  } else if (previousPrimary === 'inbox') {
    await removeSeedOnlyInbox(root, normalized.systemFolderPaths, { explicit: true })
  }
  return cloneVaultSettings(normalized)
}

export function invalidateVaultSettingsCache(root: string): void {
  vaultSettingsCache.delete(root)
  inferredPrimaryCache.delete(root)
}

/** The vault's Typst preamble folder (#562), resolved without touching disk
 *  while the settings cache is warm. `readMeta` runs once per note, so reading
 *  vault.json there would add an open()+stat() per file to every scan; the
 *  cache is invalidated on write and by the watcher, so the fast path can only
 *  serve a value someone has already validated. */
async function typstPreambleFolderFor(root: string): Promise<string> {
  const cached = vaultSettingsCache.get(root)
  const settings = cached ? cached.settings : await getVaultSettings(root)
  return resolveTypstPreambleFolder(settings.typstPreambles?.folder)
}

/**
 * Whether a watcher event can change what `getVaultSettings` answers.
 *
 * Two things can: `.zennotes/vault.json` itself, and, only for a vault whose
 * vault.json leaves `primaryNotesLocation` unstated, the root's own entries,
 * which `inferPrimaryNotesLocation` reads. Everything else (a note saved three
 * folders deep, a comment, a database row) cannot, and dropping the cache for
 * those turned every write burst into a re-read plus a whole-root readdir on
 * the path `folderOf()` awaits for each file.
 */
export function vaultChangeAffectsSettings(ev: VaultChangeEvent): boolean {
  if (ev.scope === 'vault-settings') return true
  if (ev.scope === 'comments' || ev.scope === 'agent-edits' || ev.scope === 'database') return false
  // A root-level entry (`Notes.md`, or a directory named `Notes`) is what the
  // inference looks at; anything nested carries a separator.
  return !ev.path.includes('/')
}

/** Where a note with no folder of its own belongs: the same directory
 *  `folderRoot(root, 'inbox')` resolves to, remap included. */
async function primaryNotesRoot(root: string): Promise<string> {
  return await folderRoot(root, 'inbox')
}

/**
 * Directory names skipped while walking the vault root in `root` primary mode,
 * where the root itself is the inbox: the asset dirs, our internal dir, and
 * the RESOLVED directory of every other system folder. A default name whose
 * folder has been remapped away (`quick/` once quick lives in `Fast/`) is an
 * ordinary user folder and must not be hidden.
 */
function hiddenPrimaryRootNames(settings: VaultSettings): Set<string> {
  const names = new Set<string>([...ATTACHMENTS_DIRS, INTERNAL_VAULT_DIR])
  for (const f of ['quick', 'archive', 'trash'] as NoteFolder[]) {
    names.add(resolveFolderPath(f, settings.systemFolderPaths))
  }
  return names
}

export async function folderRoot(root: string, folder: NoteFolder): Promise<string> {
  if (folder === 'inbox') {
    const settings = await getVaultSettings(root)
    if (settings.primaryNotesLocation === 'root') return root
    return path.join(root, resolveFolderPath('inbox', settings.systemFolderPaths))
  }
  const settings = await getVaultSettings(root)
  return path.join(root, resolveFolderPath(folder, settings.systemFolderPaths))
}

export function folderForRelativePath(
  rel: string,
  settings?: VaultSettings | null
): NoteFolder | null {
  const normalized = normalizeVaultRelativePath(rel)
  const top = normalized.split('/')[0]
  if (!top || top.startsWith('.')) return null
  const system = systemFolderForDirName(top, settings?.systemFolderPaths)
  if (system) return system
  // Only the dirs that are reserved no matter where the system folders live.
  // A default name whose folder has moved (`inbox/` once inbox is `01 - Entry`)
  // is an ordinary user folder and must classify as one.
  if (RESERVED_NON_SYSTEM_ROOT_NAMES.has(top)) return null
  return 'inbox'
}

/**
 * SHA-256 of every Welcome note this app has seeded, the current text included
 * (a test holds it to that). None ever leaves: these bytes are the proof that a
 * vault's Welcome is still ours and that nobody wrote in it.
 */
const WELCOME_SEED_SHA256 = new Set([
  '50c264c87b2790dbb685cd9a699118e1d62e84eb5532701e96d5b1ab55373fac',
  'a5d1b711723c817947c48b844ddc789b9889ce13645a060f33e6e6c4362cf1af',
  'f1d62f8864688c0c51d627c1156c8a00b0c3925eddf0678dfe3da84dd5e6a9e8',
  '04fabc332abe4b892d548782ecfcec27b77cf157ec59c7f0663b5774fae01aa9'
])

/**
 * Takes away `inbox/` when it only holds what this app put there, so it does not
 * sit among the notes as a plain folder in a vault that keeps them at its root.
 * Anything else in it stays where it is, a note you edited included: such a vault
 * shows `inbox` as an ordinary folder, and nothing in it is hidden. A folder the
 * inbox was remapped to is theirs by name, and so is `Inbox/`, which a
 * case-insensitive volume would otherwise answer for.
 *
 * An empty folder goes only when someone asked, by switching to root mode: without
 * a Welcome there is no sign this app made it, and it can be a capture tool's. The
 * Welcome goes only beside something else to look at, since a vault switched to root
 * before anything is in it (onboarding) would otherwise open on nothing, and
 * switching back could not bring it back. A later look removes it once there is more.
 */
async function removeSeedOnlyInbox(
  root: string,
  systemFolderPaths: SystemFolderPaths | null | undefined,
  { explicit }: { explicit: boolean }
): Promise<boolean> {
  const inboxDir = resolveFolderPath('inbox', systemFolderPaths)
  if (inboxDir !== 'inbox') return false
  const inbox = path.join(root, inboxDir)
  try {
    const top = await fs.readdir(root, { withFileTypes: true })
    if (!top.some((entry) => entry.name === 'inbox' && entry.isDirectory())) return false
    const entries = await fs.readdir(inbox, { withFileTypes: true })
    // Finder writes this into any folder it shows; it says nothing about the folder.
    const inside = entries.filter((entry) => entry.name !== '.DS_Store')
    if (inside.length > 1) return false
    const [only] = inside
    if (!only && !explicit) return false
    if (only) {
      if (only.name !== 'Welcome.md' || !only.isFile()) return false
      if ((await inferPrimaryNotesLocation(root, systemFolderPaths)) !== 'root') return false
      if (await pathExists(noteCommentsPath(root, 'inbox/Welcome.md'))) return false
      if (!(await takeAwayUntouchedWelcome(inbox, only.name))) return false
      await removeNoteCreation(root, 'inbox/Welcome.md')
    }
    await fs.rm(path.join(inbox, '.DS_Store'), { force: true })
    // Not recursive: a file landing after the look stays, and so does the folder.
    await fs.rmdir(inbox)
    return true
  } catch {
    return false
  }
}

const pathExists = (target: string): Promise<boolean> =>
  fs.lstat(target).then(
    () => true,
    () => false
  )

const sha256 = async (file: string): Promise<string> =>
  createHash('sha256').update(await fs.readFile(file)).digest('hex')

/**
 * Deletes the Welcome if it is still a seed. It is hashed where nothing can save to
 * it any more: an edit landing between a hash and a delete would be lost. A save
 * after the rename makes a new file, which keeps the folder. An edit the rename
 * carried with it goes back, beside any newer file rather than over it.
 */
async function takeAwayUntouchedWelcome(inbox: string, name: string): Promise<boolean> {
  const welcome = path.join(inbox, name)
  if (!WELCOME_SEED_SHA256.has(await sha256(welcome))) return false
  const aside = path.join(inbox, `.Welcome.settling-${randomUUID()}`)
  await fs.rename(welcome, aside)
  if (WELCOME_SEED_SHA256.has(await sha256(aside))) {
    await fs.rm(aside)
    return true
  }
  const taken = await pathExists(welcome)
  await fs.rename(aside, taken ? path.join(inbox, `Welcome ${randomUUID()}.md`) : welcome)
  return false
}

/**
 * A folder opened empty is seeded in inbox mode without saying so in vault.json,
 * so the layout is still inferred when folders are copied in, and it turns to root
 * mode. That is right, it shows what was copied. What it must not leave behind is
 * the system Inbox as a lowercase `inbox` folder holding a Welcome nobody asked for.
 * Stating inbox mode at the seed instead would hide everything copied in behind a
 * banner, and inferring inbox mode from a non-empty `inbox/` would turn a flat
 * Obsidian vault with a folder of that name upside down.
 */
export async function settleSeededInbox(root: string): Promise<boolean> {
  if (isEphemeralRoot(root)) return false
  let parsed: unknown = null
  try {
    parsed = JSON.parse(await fs.readFile(vaultSettingsPath(root), 'utf8'))
  } catch (err) {
    // A vault.json that does not parse states nothing we can read, and leaves
    // its owner a problem that is not this function's to act on.
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return false
  }
  // A vault that says root has no Inbox to keep. One that says inbox keeps it, however
  // much is at its root: that is what the banner is for.
  if (statesPrimaryNotesLocation(parsed) && !statesRootMode(parsed)) return false
  const paths = statedSystemFolderPaths(parsed)
  if ((await inferPrimaryNotesLocation(root, paths)) !== 'root') return false
  return await removeSeedOnlyInbox(root, paths, { explicit: false })
}

/**
 * Ensure the expected vault folder layout exists and seed a welcome note
 * the very first time a vault is opened.
 */
export async function ensureVaultLayout(root: string): Promise<void> {
  await fs.mkdir(root, { recursive: true })
  const wasEmpty = await vaultLooksEmpty(root)
  const settings = await getVaultSettings(root)
  for (const f of FOLDERS) {
    if (f === 'inbox' && settings.primaryNotesLocation === 'root') continue
    const dirPath = resolveFolderPath(f, settings.systemFolderPaths)
    await fs.mkdir(path.join(root, dirPath), { recursive: true })
  }
  if (wasEmpty) {
    const welcomeDir = await primaryNotesRoot(root)
    await fs.mkdir(welcomeDir, { recursive: true })
    const welcomePath = path.join(welcomeDir, 'Welcome.md')
    try {
      await fs.access(welcomePath)
    } catch {
      await fs.writeFile(welcomePath, WELCOME_NOTE, 'utf8')
    }
  }
  if (!wasEmpty) {
    await settleSeededInbox(root)
    try {
      await migrateLegacyDatabases(root)
    } catch (err) {
      console.error('legacy database migration failed', err)
    }
    try {
      await migrateLooseAssets(root)
    } catch (err) {
      console.error('loose asset migration failed', err)
    }
  }
}

/**
 * One-time, idempotent migration: unify assets under `assets/`. Moves loose
 * root-level attachments and any files in the legacy `attachements/` / `_assets/`
 * dirs into `assets/`, skipping a file whose basename already exists there (so
 * the basename-fallback resolution of `![[…]]`/`![](…)` embeds stays
 * unambiguous). Never touches notes (`.md`) or database files. Safe on every
 * open. Returns the moved (assets-relative) and skipped (source) paths.
 */
export async function migrateLooseAssets(
  root: string
): Promise<{ moved: string[]; skipped: string[] }> {
  const moved: string[] = []
  const skipped: string[] = []
  const assetsAbs = path.join(root, ASSETS_DIR)

  const moveIntoAssets = async (srcRel: string): Promise<void> => {
    const destRel = `${ASSETS_DIR}/${path.basename(srcRel)}`
    if (toPosix(srcRel) === destRel) return
    const destAbs = resolveSafe(root, destRel)
    try {
      await fs.access(destAbs) // a same-named asset already exists — don't clobber/rename
      skipped.push(toPosix(srcRel))
      return
    } catch {
      /* destination free */
    }
    await fs.mkdir(assetsAbs, { recursive: true })
    await fs.rename(resolveSafe(root, srcRel), destAbs)
    moved.push(destRel)
  }

  // 1. Loose asset files sitting directly at the vault root.
  //
  // Skip this for a vault managed by another app — an `.obsidian/` directory
  // marks an Obsidian vault. Those loose root files (`.canvas`, images, PDFs,
  // anything) are the user's own, not ZenNotes' legacy attachments, and
  // silently relocating them into `assets/` surprised users who pointed
  // ZenNotes at an existing Obsidian vault (#202). The legacy ZenNotes
  // attachment dirs below never exist in such a vault, so they stay safe.
  let isExternalVault = false
  try {
    await fs.access(path.join(root, '.obsidian'))
    isExternalVault = true
  } catch {
    /* not an Obsidian vault */
  }
  if (!isExternalVault) {
    let rootEntries: Dirent[] = []
    try {
      rootEntries = await fs.readdir(root, { withFileTypes: true })
    } catch {
      rootEntries = []
    }
    for (const entry of rootEntries) {
      if (entry.name.startsWith('.') || !entry.isFile()) continue
      if (isAtomicWriteTempPath(entry.name)) continue
      if (entry.name.toLowerCase().endsWith('.md')) continue // a note
      // A drawing is listed with notes, and in a Vault Root vault the root is
      // where New Drawing writes it. `assets/` is walked by neither the note
      // list nor listAssets (which leaves drawings to the note list), so a
      // moved drawing vanished from the app on the next launch (#1086).
      if (isExcalidrawPath(entry.name)) continue
      if (databaseCsvPathFor(entry.name) || isDatabaseInternalPath(entry.name)) continue // a database
      await moveIntoAssets(entry.name)
    }
  }

  // 2. Files in the legacy attachment dirs, then drop the dir if it empties.
  for (const dir of LEGACY_ATTACHMENTS_DIRS) {
    let entries: Dirent[]
    try {
      entries = await fs.readdir(path.join(root, dir), { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || !entry.isFile()) continue
      if (isAtomicWriteTempPath(entry.name)) continue
      await moveIntoAssets(`${dir}/${entry.name}`)
    }
    try {
      await fs.rmdir(path.join(root, dir))
    } catch {
      /* not empty — leave it */
    }
  }

  if (moved.length > 0) {
    console.log(`[zen] migrated ${moved.length} asset(s) into ${ASSETS_DIR}/`)
  }
  return { moved, skipped }
}

/**
 * One-time, idempotent migration: convert legacy loose databases — a
 * `<dir>/<Name>.csv` + co-located `<dir>/<Name>.csv.base.json` sidecar, with
 * record-page notes under `<dir>/<Name>/` — into the self-contained
 * `<dir>/<Name>.base/` folder (data.csv + schema.json + record `.md` pages).
 * Safe to run on every open: anything already in `.base` form, or whose target
 * folder exists, is skipped. Per-database failures are logged, not fatal.
 * Returns the number of databases migrated.
 */
export async function migrateLegacyDatabases(root: string): Promise<number> {
  let migrated = 0
  const walk = async (dirRel: string): Promise<void> => {
    const dirAbs = dirRel ? path.join(root, dirRel) : root
    let entries: Dirent[]
    try {
      entries = await fs.readdir(dirAbs, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const name = entry.name
      if (name.startsWith('.')) continue
      const childRel = dirRel ? `${dirRel}/${name}` : name
      if (entry.isDirectory()) {
        if (isFormDirName(name)) continue // already a database folder
        await walk(childRel)
        continue
      }
      const lower = name.toLowerCase()
      if (!lower.endsWith('.csv') || lower.endsWith(`.csv${DATABASE_SIDECAR_SUFFIX}`)) continue
      // Only migrate a managed database (a `.csv` with a sibling sidecar); a
      // plain CSV without one is left as a file.
      const sidecarRel = `${childRel}${DATABASE_SIDECAR_SUFFIX}`
      try {
        await fs.access(resolveSafe(root, sidecarRel))
      } catch {
        continue
      }
      try {
        if (await migrateOneLegacyDatabase(root, childRel, sidecarRel)) migrated++
      } catch (err) {
        console.error(`database migration failed for ${childRel}`, err)
      }
    }
  }
  await walk('')
  if (migrated > 0) {
    console.log(`[zen] migrated ${migrated} database(s) to the .base folder layout`)
  }
  return migrated
}

async function migrateOneLegacyDatabase(
  root: string,
  csvRel: string,
  sidecarRel: string
): Promise<boolean> {
  const name = path.basename(csvRel).replace(/\.csv$/i, '')
  const parentRel = csvRel.includes('/') ? csvRel.slice(0, csvRel.lastIndexOf('/')) : ''
  const formDirRel = parentRel ? `${parentRel}/${name}${FORM_DIR_SUFFIX}` : `${name}${FORM_DIR_SUFFIX}`
  const formDirAbs = resolveSafe(root, formDirRel)
  // Idempotent / collision safety: never clobber an existing folder.
  try {
    await fs.access(formDirAbs)
    return false
  } catch {
    /* target free — proceed */
  }

  let sidecar: Record<string, unknown> = {}
  try {
    sidecar = JSON.parse(await fs.readFile(resolveSafe(root, sidecarRel), 'utf8')) as Record<
      string,
      unknown
    >
  } catch {
    /* unreadable sidecar — still migrate the data, infer schema on next open */
  }

  await fs.mkdir(formDirAbs, { recursive: true })

  // Move record-page notes into the folder; rewrite pages → relative basenames.
  const pages =
    sidecar.pages && typeof sidecar.pages === 'object'
      ? (sidecar.pages as Record<string, unknown>)
      : {}
  const newPages: Record<string, string> = {}
  const oldPageDirs = new Set<string>()
  for (const [rowId, p] of Object.entries(pages)) {
    if (typeof p !== 'string') continue
    const srcAbs = resolveSafe(root, p)
    try {
      await fs.access(srcAbs)
    } catch {
      continue // page note already gone — drop the mapping
    }
    const finalTitle = await uniqueTitle(formDirAbs, sanitizeNoteTitle(path.basename(p, '.md')))
    await fs.rename(srcAbs, resolveSafe(root, `${formDirRel}/${finalTitle}.md`))
    newPages[rowId] = `${finalTitle}.md`
    if (p.includes('/')) oldPageDirs.add(p.slice(0, p.lastIndexOf('/')))
  }

  // Move the data file, write schema.json (relative pages), drop the old sidecar.
  await fs.rename(resolveSafe(root, csvRel), resolveSafe(root, `${formDirRel}/${FORM_DATA_FILE}`))
  const outSidecar: Record<string, unknown> = { ...sidecar }
  if (Object.keys(newPages).length > 0) outSidecar.pages = newPages
  else delete outSidecar.pages
  await writeFileAtomic(
    resolveSafe(root, `${formDirRel}/${FORM_SCHEMA_FILE}`),
    `${JSON.stringify(outSidecar, null, 2)}\n`
  )
  await fs.rm(resolveSafe(root, sidecarRel), { force: true })

  // Remove now-empty legacy per-database page folders (e.g. `<dir>/<Name>/`).
  for (const d of oldPageDirs) {
    try {
      await fs.rmdir(resolveSafe(root, d))
    } catch {
      /* not empty / not ours — leave it */
    }
  }
  return true
}

/** A vault by its folder: the name is the directory's own. Cheap and sync;
 *  where the app shows the vault, `describeVault` is the one to call. */
export function vaultInfo(root: string): VaultInfo {
  return { root, name: path.basename(root) }
}

/**
 * The vault as the app names it: its display name from vault.json when it
 * has one (#692), else the folder name. Reads through the settings cache, so
 * after the first open it costs one stat. A folder that cannot be read still
 * describes itself by name, the way it always did.
 */
export async function describeVault(root: string): Promise<VaultInfo> {
  const info = vaultInfo(root)
  try {
    const settings = await getVaultSettings(root)
    return { ...info, name: resolveVaultName(settings.displayName, info.name) }
  } catch {
    return info
  }
}

function toPosix(p: string): string {
  return p.split(path.sep).join('/')
}

function normalizeVaultRelativePath(rel: string): string {
  const normalized = toPosix(path.normalize(rel)).replace(/^(\.\/)+/, '')
  return normalized === '.' ? '' : normalized
}

function markdownDestination(p: string): string {
  return `<${p.replace(/>/g, '%3E')}>`
}

async function folderOf(root: string, absPath: string): Promise<NoteFolder | null> {
  const settings = await getVaultSettings(root)
  return folderForRelativePath(path.relative(root, absPath), settings)
}

/**
 * Blank out fenced and inline code spans so the #tag / [[link]] / asset
 * scanners never read code as content. Fence detection is line-based and
 * indentation-tolerant: a fence nested under a list item is still a code block,
 * so its contents (e.g. a C `#include` line) must not be scanned. A
 * column-0-anchored regex missed indented fences and leaked them as tags (#293).
 * Mirrors `stripCodeContent` in packages/shared-domain/src/tag-scan.ts,
 * apps/desktop/src/mcp/vault-ops.ts, packages/app-core/src/lib/wikilinks.ts and
 * internal/vault/parse.go in ZenNotes/znserver: keep all five in sync.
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
        // A backtick fence's info string may not contain a backtick (CommonMark),
        // which keeps a single-line ``` ```inline``` ``` out of fence handling.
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

function localAssetTargetKind(target: string): ImportedAssetKind | null {
  const clean = target.split('#')[0]?.split('?')[0] ?? target
  const lastDot = clean.lastIndexOf('.')
  if (lastDot === -1) return null
  const ext = clean.slice(lastDot).toLowerCase()
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (PDF_EXTENSIONS.has(ext)) return 'pdf'
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio'
  if (VIDEO_EXTENSIONS.has(ext)) return 'video'
  return 'file'
}

/** Pull unique tags out of a note: its frontmatter `tags` field plus every
 *  inline `#tag`, ignoring fenced/inline code. The frontmatter block itself is
 *  excluded from the inline scan, so a `#` in another field is not a tag.
 *  `frontmatterTags` is shared with the renderer's live extraction (#444). */
function extractTags(body: string): string[] {
  const seen = new Set<string>()
  for (const tag of frontmatterTags(body)) seen.add(tag)

  const markdownBody = body.replace(FRONTMATTER_BLOCK_RE, '')
  if (markdownBody.includes('#')) {
    const stripped = stripCodeContent(markdownBody)
    const matches = stripped.match(/(?:^|\s)#(\p{L}[\p{L}\d_/-]*)/gu) || []
    for (const m of matches) seen.add(m.trim().slice(1))
  }
  return [...seen]
}

/**
 * Whether a note body references at least one local asset (any
 * markdown link / image whose href looks like a relative file path
 * with a known asset extension). Quick heuristic — used purely for
 * the sidebar "has attachments" indicator. Skips fenced / inline code.
 */
function bodyHasLocalAsset(body: string): boolean {
  if (!body.includes('](') && !body.includes('![[')) return false
  const stripped = stripCodeContent(body)
  const linkRe = /(!?)\[[^\]]*\]\((<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\)/g
  const embedRe = /!\[\[([^\]|]+?)(?:\\?\|[^\]]+)?\]\]/g
  let m: RegExpExecArray | null
  while ((m = linkRe.exec(stripped)) !== null) {
    let href = (m[2] ?? '').trim()
    if (href.startsWith('<') && href.endsWith('>')) href = href.slice(1, -1)
    if (!href || href.startsWith('#') || href.startsWith('//')) continue
    // Skip URLs (anything with a scheme like http:, mailto:, file:, …).
    if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(href)) continue
    if (localAssetTargetKind(href)) return true
  }
  while ((m = embedRe.exec(stripped)) !== null) {
    if (localAssetTargetKind((m[1] ?? '').trim())) return true
  }
  return false
}

/** Pull unique `[[wikilink]]` targets out of markdown text. Supports
 *  `[[target|label]]` by discarding the label, and the `[[target\|label]]` a
 *  table writes to keep the pipe in its cell. Ignores fenced/inline code. */
function extractWikilinks(body: string): string[] {
  if (!body.includes('[[')) return []
  const stripped = stripCodeContent(body)
  const re = /(!?)\[\[([^\]|]+?)(?:\\?\|[^\]]+)?\]\]/g
  const seen = new Set<string>()
  let m: RegExpExecArray | null
  while ((m = re.exec(stripped)) !== null) {
    const bang = m[1] ?? ''
    const target = (m[2] ?? '').trim()
    if (!target || target === '\\') continue
    if (bang === '!' && localAssetTargetKind(target)) continue
    seen.add(target)
  }
  return [...seen]
}

/** Pull unique asset-embed targets out of markdown — both `![[asset]]` (which
 *  extractWikilinks deliberately skips) and `![](path)` image/file embeds. The
 *  raw targets are resolved to assets per-note by the renderer (relative path +
 *  basename fallback), to show which notes use each asset. */
function extractAssetEmbeds(body: string): string[] {
  const stripped = stripCodeContent(body)
  const seen = new Set<string>()
  if (stripped.includes('![[')) {
    const re = /!\[\[([^\]|]+?)(?:\\?\|[^\]]+)?\]\]/g
    let m: RegExpExecArray | null
    while ((m = re.exec(stripped)) !== null) {
      const t = (m[1] ?? '').trim()
      if (t && localAssetTargetKind(t)) seen.add(t)
    }
  }
  if (stripped.includes('](')) {
    const re = /!\[[^\]]*\]\(\s*<?([^)>\s]+)>?[^)]*\)/g
    let m: RegExpExecArray | null
    while ((m = re.exec(stripped)) !== null) {
      const raw = (m[1] ?? '').trim()
      if (!raw || raw.startsWith('#') || /^[a-zA-Z][\w+.-]*:/.test(raw)) continue // skip URLs/anchors
      try {
        seen.add(decodeURIComponent(raw))
      } catch {
        seen.add(raw)
      }
    }
  }
  return [...seen]
}

/** Build a short plaintext preview from markdown. */
function buildExcerpt(body: string): string {
  const withoutFront = body.startsWith('---\n') ? body.replace(/^---\n[\s\S]*?\n---\n/, '') : body
  let text = stripCodeContent(withoutFront)
  if (text.includes('](')) {
    text = text
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  }
  if (text.includes('![[')) {
    text = text.replace(/!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a)
  }
  if (text.includes('[[')) {
    text = text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a)
  }
  if (text.includes('#')) text = text.replace(/^#{1,6}\s+/gm, '')
  if (/[*_~>]/.test(text)) text = text.replace(/[*_~>]+/g, '')
  text = text.replace(/\s+/g, ' ').trim()
  return text.slice(0, 220)
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function scoreMatch(query: string, text: string): number {
  if (!query) return 1
  if (!text) return 0
  const q = query.toLowerCase()
  const t = text.toLowerCase()
  if (t === q) return 1000
  if (t.startsWith(q)) return 900 - t.length * 0.5
  const wordBoundary = new RegExp(`(?:^|[\\s·:_\\-/])${escapeRegex(q)}`)
  if (wordBoundary.test(t)) return 700 - t.length * 0.5
  if (t.includes(q)) return 500 - t.length * 0.5

  let i = 0
  let gaps = 0
  let prev = -1
  for (let j = 0; j < t.length && i < q.length; j++) {
    if (t[j] === q[i]) {
      if (prev === -1) gaps += j
      else gaps += j - prev - 1
      prev = j
      i++
    }
  }
  if (i === q.length) return Math.max(1, 200 - gaps * 3 - t.length * 0.2)
  return 0
}

function firstMatchColumn(query: string, text: string): number {
  const q = query.trim().toLowerCase()
  const t = text.toLowerCase()
  const direct = t.indexOf(q)
  if (direct >= 0) return direct

  let qi = 0
  let start = -1
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] !== q[qi]) continue
    if (start === -1) start = i
    qi++
  }
  return start >= 0 ? start : 0
}

function collapseSearchLine(line: string): string {
  return line.replace(/\s+/g, ' ').trim()
}

function normalizeToolPath(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed) return null
  if (trimmed === '~') return app.getPath('home')
  if (trimmed.startsWith('~/')) return path.join(app.getPath('home'), trimmed.slice(2))
  return trimmed
}

function normalizeVaultTextSearchToolPaths(
  paths: VaultTextSearchToolPaths | null | undefined
): Required<VaultTextSearchToolPaths> {
  return {
    ripgrepPath: normalizeToolPath(paths?.ripgrepPath),
    fzfPath: normalizeToolPath(paths?.fzfPath)
  }
}

function capabilityCacheKey(paths: Required<VaultTextSearchToolPaths>): string {
  return JSON.stringify(paths)
}

function candidateCacheKey(
  root: string,
  source: 'builtin' | 'ripgrep',
  paths: Required<VaultTextSearchToolPaths>
): string {
  return JSON.stringify({
    root: path.resolve(root),
    source,
    paths
  })
}

export function invalidateVaultTextSearchCache(root?: string): void {
  if (!cachedVaultTextSearchCandidates) return
  if (!root || path.resolve(cachedVaultTextSearchCandidates.root) === path.resolve(root)) {
    cachedVaultTextSearchCandidates = null
  }
}

function noteMetaCacheKey(root: string, abs: string): string {
  return `${path.resolve(root)}\0${path.resolve(abs)}`
}

function sameMtimeMs(left: number, right: number): boolean {
  return Math.abs(left - right) < 0.001
}

function normalizeCachedNoteMeta(value: unknown): NoteMeta | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Partial<NoteMeta>
  if (
    typeof candidate.path !== 'string' ||
    typeof candidate.title !== 'string' ||
    !SYSTEM_FOLDERS.has(candidate.folder as NoteFolder) ||
    typeof candidate.siblingOrder !== 'number' ||
    typeof candidate.createdAt !== 'number' ||
    typeof candidate.updatedAt !== 'number' ||
    typeof candidate.size !== 'number' ||
    !Array.isArray(candidate.tags) ||
    !candidate.tags.every((tag) => typeof tag === 'string') ||
    !Array.isArray(candidate.wikilinks) ||
    !candidate.wikilinks.every((wikilink) => typeof wikilink === 'string') ||
    ![candidate.aliases, candidate.markdownHrefs].every((list) =>
      list === undefined || (Array.isArray(list) && list.every((entry) => typeof entry === 'string'))
    ) ||
    !Array.isArray(candidate.assetEmbeds) ||
    !candidate.assetEmbeds.every((embed) => typeof embed === 'string') ||
    typeof candidate.hasAttachments !== 'boolean' ||
    typeof candidate.excerpt !== 'string'
  ) {
    return null
  }
  return {
    path: candidate.path,
    title: candidate.title,
    folder: candidate.folder as NoteFolder,
    siblingOrder: candidate.siblingOrder,
    createdAt: candidate.createdAt,
    updatedAt: candidate.updatedAt,
    size: candidate.size,
    tags: candidate.tags,
    wikilinks: candidate.wikilinks,
    aliases: candidate.aliases ?? [],
    markdownHrefs: candidate.markdownHrefs ?? [],
    assetEmbeds: candidate.assetEmbeds,
    hasAttachments: candidate.hasAttachments,
    excerpt: candidate.excerpt
  }
}

async function hydratePersistedNoteMetaCache(root: string): Promise<void> {
  const rootAbs = path.resolve(root)
  if (loadedPersistedNoteMetaCacheRoots.has(rootAbs)) return
  loadedPersistedNoteMetaCacheRoots.add(rootAbs)

  try {
    const raw = await fs.readFile(noteMetaCachePath(root), 'utf8')
    const parsed = JSON.parse(raw) as {
      version?: unknown
      preambleFolder?: unknown
      entries?: unknown
    }
    if (parsed.version !== NOTE_META_CACHE_VERSION || !Array.isArray(parsed.entries)) return
    if (parsed.preambleFolder !== (await typstPreambleFolderFor(root))) return

    for (const entry of parsed.entries) {
      if (!entry || typeof entry !== 'object') continue
      const candidate = entry as {
        path?: unknown
        mtimeMs?: unknown
        size?: unknown
        meta?: unknown
      }
      if (
        typeof candidate.path !== 'string' ||
        typeof candidate.mtimeMs !== 'number' ||
        typeof candidate.size !== 'number'
      ) {
        continue
      }
      const meta = normalizeCachedNoteMeta(candidate.meta)
      if (!meta || meta.path !== candidate.path) continue
      try {
        const abs = resolveSafe(root, candidate.path)
        noteMetaCache.set(noteMetaCacheKey(root, abs), {
          mtimeMs: candidate.mtimeMs,
          size: candidate.size,
          meta
        })
      } catch {
        /* ignore invalid cache paths */
      }
    }
  } catch {
    /* missing or corrupt cache files should never block vault loading */
  }
}

function snapshotNoteMetaCache(root: string, metas: NoteMeta[]): Array<{
  path: string
  mtimeMs: number
  size: number
  meta: NoteMeta
}> {
  const entries: Array<{ path: string; mtimeMs: number; size: number; meta: NoteMeta }> = []
  for (const meta of metas) {
    try {
      const abs = resolveSafe(root, meta.path)
      const cached = noteMetaCache.get(noteMetaCacheKey(root, abs))
      if (!cached) continue
      entries.push({
        path: meta.path,
        mtimeMs: cached.mtimeMs,
        size: cached.size,
        meta: { ...cached.meta, siblingOrder: meta.siblingOrder }
      })
    } catch {
      /* ignore invalid paths */
    }
  }
  return entries
}

async function persistNoteMetaCacheSnapshot(
  root: string,
  entries: Array<{ path: string; mtimeMs: number; size: number; meta: NoteMeta }>
): Promise<void> {
  const target = noteMetaCachePath(root)
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`
  try {
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(
      temp,
      `${JSON.stringify({
        version: NOTE_META_CACHE_VERSION,
        // A note's tags depend on which folder holds Typst preambles (#562),
        // so the file records the folder it was built under. Clearing the
        // in-memory cache is not enough on its own: whole-root invalidation
        // re-arms hydration, and without this stamp the next scan would load
        // these very tags straight back off disk.
        preambleFolder: await typstPreambleFolderFor(root),
        entries
      })}\n`,
      'utf8'
    )
    await fs.rename(temp, target)
  } catch {
    await fs.rm(temp, { force: true }).catch(() => {})
  }
}

function schedulePersistNoteMetaCache(root: string, metas: NoteMeta[]): void {
  if (process.env.ZEN_PERF_DISABLE_PERSISTED_META_CACHE === '1') return
  // Temporary folder session (#): keep the note-meta cache in memory; don't
  // write .zennotes/ into a folder the user is only browsing.
  if (isEphemeralRoot(root)) return
  const rootAbs = path.resolve(root)
  clearScheduledPersistNoteMetaCache(rootAbs)

  const timer = setTimeout(() => {
    noteMetaCachePersistTimers.delete(rootAbs)
    const entries = snapshotNoteMetaCache(root, metas)
    if (entries.length === 0) return
    void persistNoteMetaCacheSnapshot(root, entries)
  }, 1000)
  if (typeof timer === 'object' && 'unref' in timer) timer.unref()
  noteMetaCachePersistTimers.set(rootAbs, timer)
}

function clearScheduledPersistNoteMetaCache(rootAbs: string): void {
  const existing = noteMetaCachePersistTimers.get(rootAbs)
  if (existing) clearTimeout(existing)
  noteMetaCachePersistTimers.delete(rootAbs)
}

export function invalidateNoteMetaCache(root: string, rel?: string): void {
  const rootAbs = path.resolve(root)
  clearScheduledPersistNoteMetaCache(rootAbs)
  if (!rel) {
    for (const key of noteMetaCache.keys()) {
      if (key.startsWith(`${rootAbs}\0`)) noteMetaCache.delete(key)
    }
    loadedPersistedNoteMetaCacheRoots.delete(rootAbs)
    return
  }

  try {
    noteMetaCache.delete(noteMetaCacheKey(root, resolveSafe(root, rel)))
  } catch {
    /* ignore invalid relative paths */
  }
}

async function getCachedVaultTextSearchCandidates(
  root: string,
  source: 'builtin' | 'ripgrep',
  paths: Required<VaultTextSearchToolPaths>,
  collect: () => Promise<VaultTextSearchCandidate[]>
): Promise<VaultTextSearchCandidate[]> {
  const key = candidateCacheKey(root, source, paths)
  const now = Date.now()
  if (
    cachedVaultTextSearchCandidates &&
    cachedVaultTextSearchCandidates.key === key &&
    now - cachedVaultTextSearchCandidates.at < SEARCH_CANDIDATE_CACHE_TTL_MS
  ) {
    recordMainPerf('main.vaultTextSearch.candidates.cacheHit', 0, {
      source,
      candidates: cachedVaultTextSearchCandidates.value.length
    })
    return cachedVaultTextSearchCandidates.value
  }

  const startedAt = performance.now()
  const value = await collect()
  cachedVaultTextSearchCandidates = {
    at: Date.now(),
    key,
    root: path.resolve(root),
    value
  }
  recordMainPerf('main.vaultTextSearch.candidates.refresh', performance.now() - startedAt, {
    source,
    candidates: value.length
  })
  return value
}

async function searchExecutable(
  kind: 'ripgrep' | 'fzf',
  paths: Required<VaultTextSearchToolPaths>
): Promise<string | null> {
  const configured = kind === 'ripgrep' ? paths.ripgrepPath : paths.fzfPath
  if (!configured) {
    // Auto mode. GUI apps launched from Finder/Dock inherit only a minimal
    // PATH (/usr/bin:/bin:/usr/sbin:/sbin), so the bare command name often
    // isn't resolvable even when rg/fzf are installed in a non-standard place
    // (Homebrew, cargo, nix, …). Resolve through the user's login shell so the
    // absolute path flows into both detection and execution; fall back to the
    // bare name so an already-correct PATH (and Windows) keeps working. (#73)
    const command = kind === 'ripgrep' ? 'rg' : 'fzf'
    return (await resolveCommandViaLoginShell(command)) ?? command
  }
  if (!path.isAbsolute(configured)) return null

  const normalized = path.resolve(configured)
  const basename = path.basename(normalized).toLowerCase()
  if (!SEARCH_EXECUTABLE_NAMES[kind].has(basename)) return null

  try {
    const stat = await fs.stat(normalized)
    return stat.isFile() ? normalized : null
  } catch {
    return null
  }
}

async function commandAvailable(command: string): Promise<boolean> {
  try {
    await execFileAsync(command, ['--version'], {
      timeout: COMMAND_CHECK_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 256 * 1024
    })
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return false
    return false
  }
}

export async function searchVaultTextCapabilities(
  rawPaths: VaultTextSearchToolPaths = {},
  force = false
): Promise<VaultTextSearchCapabilities> {
  const paths = normalizeVaultTextSearchToolPaths(rawPaths)
  const key = capabilityCacheKey(paths)
  const now = Date.now()
  if (
    !force &&
    cachedVaultTextSearchCapabilities &&
    cachedVaultTextSearchCapabilities.key === key &&
    now - cachedVaultTextSearchCapabilities.at < 30_000
  ) {
    return cachedVaultTextSearchCapabilities.value
  }

  const ripgrep = await searchExecutable('ripgrep', paths)
  const fzf = await searchExecutable('fzf', paths)
  const value = {
    ripgrep: ripgrep ? await commandAvailable(ripgrep) : false,
    fzf: fzf ? await commandAvailable(fzf) : false
  }
  cachedVaultTextSearchCapabilities = { at: now, key, value }
  return value
}

function resolveSearchBackend(
  preferred: VaultTextSearchBackendPreference,
  capabilities: VaultTextSearchCapabilities
): VaultTextSearchBackendResolved {
  if (preferred === 'builtin') return 'builtin'
  if (preferred === 'ripgrep') return capabilities.ripgrep ? 'ripgrep' : 'builtin'
  if (preferred === 'fzf') return capabilities.fzf ? 'fzf' : 'builtin'
  if (capabilities.fzf) return 'fzf'
  if (capabilities.ripgrep) return 'ripgrep'
  return 'builtin'
}

function noteFolderFromRelPath(relPath: string, settings?: VaultSettings | null): NoteFolder | null {
  return folderForRelativePath(relPath, settings)
}

// A directory entry counts as a markdown note when it's a real .md file
// or a symlink that resolves to one. readdir's Dirent reports a symlink
// as isSymbolicLink() (never isFile()), so without this stat fallback a
// note symlinked into the vault is invisible.
async function isMarkdownNoteEntry(full: string, entry: Dirent): Promise<boolean> {
  if (!entry.name.toLowerCase().endsWith('.md')) return false
  if (entry.isFile()) return true
  if (entry.isSymbolicLink()) {
    try {
      return (await fs.stat(full)).isFile()
    } catch {
      return false
    }
  }
  return false
}

// `.excalidraw` drawings are listed alongside notes (so they show in the sidebar
// tree); the sidebar/editor route them by extension to the drawing view.
async function isExcalidrawFileEntry(full: string, entry: Dirent): Promise<boolean> {
  if (!isExcalidrawPath(entry.name)) return false
  if (entry.isFile()) return true
  if (entry.isSymbolicLink()) {
    try {
      return (await fs.stat(full)).isFile()
    } catch {
      return false
    }
  }
  return false
}

async function realpathOrResolve(p: string): Promise<string> {
  try {
    return await fs.realpath(p)
  } catch {
    return path.resolve(p)
  }
}

// Decide whether a readdir entry is a directory the vault walk should
// descend into, returning its resolved real path (for cycle tracking) or
// null. Real directories always qualify; a symlink qualifies only when it
// resolves to a directory. Returns null when descending would revisit an
// ancestor on the current path — that's a cycle (a link back into the
// vault, or an external loop) that would otherwise recurse forever.
async function resolveDirDescent(
  full: string,
  entry: Dirent,
  parentReal: string,
  ancestors: Set<string>
): Promise<string | null> {
  let real: string
  if (entry.isDirectory()) {
    real = path.join(parentReal, entry.name)
  } else if (entry.isSymbolicLink()) {
    try {
      if (!(await fs.stat(full)).isDirectory()) return null
      real = await fs.realpath(full)
    } catch {
      return null
    }
  } else {
    return null
  }
  return ancestors.has(real) ? null : real
}

async function collectBuiltinSearchCandidates(root: string): Promise<VaultTextSearchCandidate[]> {
  const files: Array<{ full: string; folder: NoteFolder }> = []
  const settings = await getVaultSettings(root)
  const hiddenRootNames = hiddenPrimaryRootNames(settings)
  const walkFolder = async (
    folder: NoteFolder,
    dirAbs: string,
    dirReal: string,
    topAbs: string,
    isPrimaryRoot: boolean,
    ancestors: Set<string>
  ): Promise<void> => {
    let entries: Dirent[]
    try {
      entries = await fs.readdir(dirAbs, { withFileTypes: true })
    } catch {
      return
    }

    for (const entry of entries) {
      const full = path.join(dirAbs, entry.name)
      const childReal = await resolveDirDescent(full, entry, dirReal, ancestors)
      if (childReal !== null) {
        if (entry.name.startsWith('.')) continue
        if (isPrimaryRoot && dirAbs === topAbs && hiddenRootNames.has(entry.name)) continue
        ancestors.add(childReal)
        await walkFolder(folder, full, childReal, topAbs, isPrimaryRoot, ancestors)
        ancestors.delete(childReal)
        continue
      }
      if (!(await isMarkdownNoteEntry(full, entry))) continue
      files.push({ full, folder })
    }
  }

  for (const folder of SEARCHABLE_TEXT_FOLDERS) {
    const topAbs = await folderRoot(root, folder)
    const isPrimaryRoot = folder === 'inbox' && path.resolve(topAbs) === path.resolve(root)
    const topReal = await realpathOrResolve(topAbs)
    await walkFolder(folder, topAbs, topReal, topAbs, isPrimaryRoot, new Set([topReal]))
  }

  const candidateGroups = await mapLimit(
    files,
    SEARCH_CANDIDATE_READ_CONCURRENCY,
    async ({ full, folder }) => {
      let body = ''
      try {
        body = await fs.readFile(full, 'utf8')
      } catch {
        return []
      }

      const candidates: VaultTextSearchCandidate[] = []
      const relPath = toPosix(path.relative(root, full))
      const title = path.basename(full, path.extname(full))
      const lines = body.split('\n')
      let lineOffset = 0

      for (let index = 0; index < lines.length; index += 1) {
        const rawLine = lines[index] ?? ''
        candidates.push({
          path: relPath,
          title,
          folder,
          lineNumber: index + 1,
          offset: lineOffset,
          lineText: collapseSearchLine(rawLine).slice(0, 220)
        })
        lineOffset += rawLine.length + 1
      }
      return candidates
    }
  )
  return candidateGroups.flat()
}

async function collectRipgrepSearchCandidates(
  root: string,
  paths: Required<VaultTextSearchToolPaths>
): Promise<VaultTextSearchCandidate[]> {
  const settings = await getVaultSettings(root)
  let stdout = ''
  try {
    const ripgrep = await searchExecutable('ripgrep', paths)
    if (!ripgrep) return []
    const resolvedSearchRoots = await Promise.all(
      SEARCHABLE_TEXT_FOLDERS.map(async (folder) => {
        const dir = await folderRoot(root, folder)
        return normalizeVaultRelativePath(path.relative(root, dir)) || '.'
      })
    )
    const searchRoots = resolvedSearchRoots.includes('.') ? ['.'] : resolvedSearchRoots
    const result = await execFileAsync(
      ripgrep,
      [
        '--json',
        '--line-number',
        '--with-filename',
        '--no-heading',
        '--color=never',
        '-g',
        '*.md',
        '^',
        ...searchRoots
      ],
      {
        cwd: root,
        windowsHide: true,
        maxBuffer: SEARCH_EXEC_MAX_BUFFER
      }
    )
    stdout = result.stdout
  } catch (error) {
    if ((error as { code?: number }).code === 1) return []
    throw error
  }

  const candidates: VaultTextSearchCandidate[] = []
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue
    let event: unknown
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (!event || typeof event !== 'object') continue
    const type = (event as { type?: unknown }).type
    if (type !== 'match') continue
    const data = (event as { data?: Record<string, unknown> }).data
    const rawPath = data?.path
    const rawLines = data?.lines
    const lineNumber = data?.line_number
    const relPath =
      rawPath && typeof rawPath === 'object' && typeof (rawPath as { text?: unknown }).text === 'string'
        ? normalizeVaultRelativePath((rawPath as { text: string }).text)
        : null
    const rawLineText =
      rawLines && typeof rawLines === 'object' && typeof (rawLines as { text?: unknown }).text === 'string'
        ? (rawLines as { text: string }).text.replace(/\r?\n$/, '')
        : null
    if (!relPath || rawLineText == null || typeof lineNumber !== 'number') continue
    const folder = noteFolderFromRelPath(relPath, settings)
    if (!folder || !SEARCHABLE_TEXT_FOLDERS.includes(folder)) continue
    candidates.push({
      path: relPath,
      title: path.basename(relPath, path.extname(relPath)),
      folder,
      lineNumber,
      lineText: collapseSearchLine(rawLineText).slice(0, 220)
    })
  }
  return candidates
}

function rankSearchCandidates(
  query: string,
  candidates: VaultTextSearchCandidate[],
  limit: number
): ScoredVaultTextSearchCandidate[] {
  const ranked: ScoredVaultTextSearchCandidate[] = []
  for (const candidate of candidates) {
    const bodyScore = scoreMatch(query, candidate.lineText)
    if (bodyScore <= 0) continue
    const titleScore = scoreMatch(query, candidate.title) * 0.18
    const pathScore = scoreMatch(query, candidate.path) * 0.1
    ranked.push({
      ...candidate,
      score: bodyScore + titleScore + pathScore
    })
  }
  ranked.sort((a, b) => b.score - a.score)
  return ranked.slice(0, limit)
}

async function runFzfSearch(
  query: string,
  candidates: VaultTextSearchCandidate[],
  limit: number,
  paths: Required<VaultTextSearchToolPaths>
): Promise<VaultTextSearchCandidate[]> {
  const fzf = await searchExecutable('fzf', paths)
  if (!fzf) {
    return rankSearchCandidates(query, candidates, limit).map(
      ({ score: _score, ...candidate }) => candidate
    )
  }
  return await new Promise((resolve, reject) => {
    const child = spawn(
      fzf,
      ['--filter', query, '--delimiter=\t', '--nth=1,2,5', '--tiebreak=index'],
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
    )

    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString()
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0 && code !== 1) {
        reject(new Error(stderr.trim() || `fzf exited with code ${code ?? 'unknown'}`))
        return
      }
      const matches = stdout
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(0, limit)
        .map((line) => {
          const [pathValue, title, folderValue, lineNumberValue, lineText] = line.split('\t')
          const folder = folderValue === 'quick' || folderValue === 'archive' ? folderValue : 'inbox'
          return {
            path: pathValue,
            title,
            folder,
            lineNumber: Number(lineNumberValue),
            lineText
          } as VaultTextSearchCandidate
        })
      if (matches.length > 0) {
        resolve(matches)
        return
      }
      resolve(
        rankSearchCandidates(query, candidates, limit).map(
          ({ score: _score, ...candidate }) => candidate
        )
      )
    })

    for (const candidate of candidates) {
      const row = [
        candidate.path.replace(/\t/g, ' '),
        candidate.title.replace(/\t/g, ' '),
        candidate.folder,
        String(candidate.lineNumber),
        candidate.lineText.replace(/\t/g, ' ')
      ].join('\t')
      child.stdin.write(`${row}\n`)
    }
    child.stdin.end()
  })
}

async function hydrateSearchOffsets(
  root: string,
  query: string,
  candidates: VaultTextSearchCandidate[]
): Promise<VaultTextSearchMatch[]> {
  // Several hits often belong to one document. Share in-flight reads and
  // split once even when all the offsets arrive in the same batch.
  const linesByPath = new Map<string, Promise<string[]>>()
  return await Promise.all(
    candidates.map(async (candidate) => {
      let pending = linesByPath.get(candidate.path)
      if (!pending) {
        pending = fs.readFile(resolveSafe(root, candidate.path), 'utf8').then((body) => body.split('\n'))
        linesByPath.set(candidate.path, pending)
      }
      const lines = await pending
      let lineOffset = candidate.offset ?? 0
      for (let index = 0; candidate.offset == null && index < candidate.lineNumber - 1; index += 1) {
        lineOffset += (lines[index] ?? '').length + 1
      }
      const rawLine = lines[candidate.lineNumber - 1] ?? ''
      return {
        path: candidate.path,
        title: candidate.title,
        folder: candidate.folder,
        lineNumber: candidate.lineNumber,
        offset: lineOffset + Math.max(0, Math.min(firstMatchColumn(query, rawLine), rawLine.length)),
        lineText: candidate.lineText
      }
    })
  )
}

async function readMeta(
  root: string,
  abs: string,
  folder: NoteFolder,
  siblingOrder?: number,
  isSymlink?: boolean
): Promise<NoteMeta> {
  const stat = await fs.stat(abs)
  const relPath = toPosix(path.relative(root, abs))
  const cacheKey = noteMetaCacheKey(root, abs)
  const cached = noteMetaCache.get(cacheKey)
  const createdAt = await readNoteCreatedAt(root, relPath, stat.birthtimeMs || stat.ctimeMs)
  const resolvedSiblingOrder = siblingOrder ?? (await readSiblingOrder(abs))
  // stat() follows symlinks, so it can't tell us whether `abs` itself is a
  // link. The walk already knows from the readdir entry and passes it in;
  // fall back to lstat for callers that don't. Resolved fresh every call so
  // it can't go stale behind the body cache (like siblingOrder).
  let linked = isSymlink
  if (linked === undefined) {
    try {
      linked = (await fs.lstat(abs)).isSymbolicLink()
    } catch {
      linked = false
    }
  }
  if (
    cached &&
    sameMtimeMs(cached.mtimeMs, stat.mtimeMs) &&
    cached.size === stat.size &&
    cached.meta.path === relPath &&
    cached.meta.folder === folder
  ) {
    return { ...cached.meta, createdAt, siblingOrder: resolvedSiblingOrder, isSymlink: linked }
  }

  // Excalidraw drawings are JSON, not Markdown — don't parse their body for
  // tags/links/excerpt (that would be garbage) or even read it for meta.
  if (isExcalidrawPath(relPath)) {
    const meta: NoteMeta = {
      path: relPath,
      title: path.basename(abs, path.extname(abs)),
      folder,
      siblingOrder: resolvedSiblingOrder,
      createdAt,
      updatedAt: stat.mtimeMs,
      size: stat.size,
      tags: [],
      wikilinks: [],
      aliases: [],
      markdownHrefs: [],
      assetEmbeds: [],
      hasAttachments: false,
      excerpt: '',
      isSymlink: linked
    }
    noteMetaCache.set(cacheKey, { mtimeMs: stat.mtimeMs, size: stat.size, meta })
    return meta
  }

  let body = ''
  try {
    body = await fs.readFile(abs, 'utf8')
  } catch {
    /* ignore — treat as empty */
  }
  // A Typst preamble is Typst source, not prose: `#let vec(x) = bold(x)` and
  // the `#var` references in its formulas are variables, and indexing them
  // filled the vault's tag list with `let` and every variable name (#562).
  // Same reasoning as the Excalidraw skip above, but tags ONLY: a preamble
  // keeps its excerpt, wikilinks and searchability, which is the whole reason
  // #486 made preambles ordinary notes rather than hidden files.
  const isPreamble = isTypstPreamblePath(relPath, await typstPreambleFolderFor(root))
  const meta: NoteMeta = {
    path: relPath,
    title: path.basename(abs, path.extname(abs)),
    folder,
    siblingOrder: resolvedSiblingOrder,
    createdAt,
    updatedAt: stat.mtimeMs,
    size: stat.size,
    tags: isPreamble ? [] : extractTags(body),
    wikilinks: extractWikilinks(body),
    aliases: frontmatterAliases(body),
    markdownHrefs: extractMarkdownLinkHrefs(body),
    assetEmbeds: extractAssetEmbeds(body),
    hasAttachments: bodyHasLocalAsset(body),
    excerpt: buildExcerpt(body),
    isSymlink: linked
  }
  noteMetaCache.set(cacheKey, {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    meta
  })
  return meta
}

// Concurrent readNote calls from Connections often share a parent. Use one
// listing for overlapping reads only. A later read must see directory changes.
const pendingSiblingOrders = new Map<string, Promise<Map<string, number>>>()

async function readSiblingOrder(abs: string): Promise<number> {
  const directory = path.dirname(abs)
  try {
    let pending = pendingSiblingOrders.get(directory)
    if (!pending) {
      pending = fs.readdir(directory, { withFileTypes: true })
        .then((entries) => new Map(entries.map((entry, i) => [entry.name, i])))
        .finally(() => pendingSiblingOrders.delete(directory))
      pendingSiblingOrders.set(directory, pending)
    }
    return (await pending).get(path.basename(abs)) ?? Number.MAX_SAFE_INTEGER
  } catch {
    return Number.MAX_SAFE_INTEGER
  }
}

async function mapLimit<T, U>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<U>
): Promise<U[]> {
  const results = new Array<U>(items.length)
  let nextIndex = 0

  const run = async (): Promise<void> => {
    while (nextIndex < items.length) {
      const index = nextIndex
      nextIndex += 1
      results[index] = await worker(items[index], index)
    }
  }

  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    () => run()
  )
  await Promise.all(workers)
  return results
}

/**
 * Walk every directory under the three top-level folders and return a
 * flat list of folder entries. This is the source of truth for the
 * sidebar tree — empty folders that contain no notes are otherwise
 * invisible, because notes are the only things we track per-file.
 */
export async function listFolders(root: string): Promise<FolderEntry[]> {
  const out: FolderEntry[] = []
  const settings = await getVaultSettings(root)
  const hiddenRootNames = hiddenPrimaryRootNames(settings)
  for (const folder of FOLDERS) {
    const topAbs = await folderRoot(root, folder)
    const isPrimaryRoot = folder === 'inbox' && path.resolve(topAbs) === path.resolve(root)
    const topReal = await realpathOrResolve(topAbs)
    const ancestors = new Set<string>([topReal])
    const walk = async (dirAbs: string, dirReal: string, subpath: string): Promise<void> => {
      let entries: Dirent[]
      try {
        entries = await fs.readdir(dirAbs, { withFileTypes: true })
      } catch {
        return
      }
      for (const [index, e] of entries.entries()) {
        const full = path.join(dirAbs, e.name)
        const childReal = await resolveDirDescent(full, e, dirReal, ancestors)
        if (childReal === null) continue
        if (e.name.startsWith('.')) continue
        if (isPrimaryRoot && dirAbs === topAbs && hiddenRootNames.has(e.name)) continue
        const nextSub = subpath ? `${subpath}/${e.name}` : e.name
        out.push({ folder, subpath: nextSub, siblingOrder: index, isSymlink: e.isSymbolicLink() })
        // A `<Name>.base` database folder is listed (the renderer shows it as a
        // database), but we don't descend — its data.csv/schema.json internals
        // aren't folders, and its record-page notes are surfaced via listNotes.
        if (isFormDirName(e.name)) continue
        ancestors.add(childReal)
        await walk(full, childReal, nextSub)
        ancestors.delete(childReal)
      }
    }
    await walk(topAbs, topReal, '')
  }
  return out
}

export async function listNotes(root: string): Promise<NoteMeta[]> {
  const startedAt = performance.now()
  await hydratePersistedNoteMetaCache(root)
  const settings = await getVaultSettings(root)
  const hiddenRootNames = hiddenPrimaryRootNames(settings)
  const noteFiles: Array<{
    full: string
    folder: NoteFolder
    siblingOrder: number
    isSymlink: boolean
  }> = []
  const walkFolder = async (
    folder: NoteFolder,
    dirAbs: string,
    dirReal: string,
    topAbs: string,
    isPrimaryRoot: boolean,
    ancestors: Set<string>
  ): Promise<void> => {
    let entries: Dirent[]
    try {
      entries = await fs.readdir(dirAbs, { withFileTypes: true })
    } catch {
      return
    }
    for (const [index, entry] of entries.entries()) {
      const full = path.join(dirAbs, entry.name)
      const childReal = await resolveDirDescent(full, entry, dirReal, ancestors)
      if (childReal !== null) {
        if (entry.name.startsWith('.')) continue
        if (isPrimaryRoot && dirAbs === topAbs && hiddenRootNames.has(entry.name)) continue
        ancestors.add(childReal)
        await walkFolder(folder, full, childReal, topAbs, isPrimaryRoot, ancestors)
        ancestors.delete(childReal)
        continue
      }
      if (
        (await isMarkdownNoteEntry(full, entry)) ||
        (await isExcalidrawFileEntry(full, entry))
      ) {
        noteFiles.push({ full, folder, siblingOrder: index, isSymlink: entry.isSymbolicLink() })
      }
    }
  }

  for (const folder of FOLDERS) {
    const topAbs = await folderRoot(root, folder)
    const isPrimaryRoot = folder === 'inbox' && path.resolve(topAbs) === path.resolve(root)
    const topReal = await realpathOrResolve(topAbs)
    await walkFolder(folder, topAbs, topReal, topAbs, isPrimaryRoot, new Set([topReal]))
  }

  const metas = (
    await mapLimit(noteFiles, NOTE_META_READ_CONCURRENCY, async (file) => {
      try {
        return await readMeta(root, file.full, file.folder, file.siblingOrder, file.isSymlink)
      } catch {
        return null
      }
    })
  ).filter((meta): meta is NoteMeta => meta !== null)

  recordMainPerf('main.vault.listNotes', performance.now() - startedAt, {
    notes: metas.length
  })
  schedulePersistNoteMetaCache(root, metas)
  return metas
}

export async function searchVaultText(
  root: string,
  query: string,
  preferredBackend: VaultTextSearchBackendPreference = 'auto',
  rawPaths: VaultTextSearchToolPaths = {},
  limit = 80
): Promise<VaultTextSearchMatch[]> {
  if (!query.trim()) return []
  const filters = parseVaultTextQuery(query)
  const trimmed = filters.text
  const paths = normalizeVaultTextSearchToolPaths(rawPaths)
  const capabilities = await searchVaultTextCapabilities(paths)
  const backend = resolveSearchBackend(preferredBackend, capabilities)
  // Template notes (#1024) are placeholders nobody is searching for. They are
  // dropped before ranking, after the cache, so the cached candidates stay
  // valid when the setting moves and the limit is spent on real notes.
  const templateFolder = resolveTemplateFolder(await getVaultSettings(root))
  const useRipgrep = backend === 'ripgrep' || (backend === 'fzf' && capabilities.ripgrep)
  const candidates = useRipgrep
    ? await getCachedVaultTextSearchCandidates(root, 'ripgrep', paths, () =>
        collectRipgrepSearchCandidates(root, paths))
    : await getCachedVaultTextSearchCandidates(root, 'builtin', paths, () =>
        collectBuiltinSearchCandidates(root))

  // Resolve tags once per path, before ranking, so filters can reach hits
  // beyond the first page. The index may still be loading on first launch.
  const tagged = new Set<string>()
  if (filters.hasTags) {
    const files = new Set(candidates.map((line) => line.path))
    const meta = (file: string) => noteMetaCache.get(noteMetaCacheKey(root, resolveSafe(root, file)))?.meta
    if ([...files].some((file) => !meta(file))) await listNotes(root)
    for (const file of files) {
      if (filters.matchesTags(meta(file)?.tags ?? [])) tagged.add(file)
    }
  }
  const searchable = templateFolder || filters.filtered
    ? candidates.filter((line) =>
        !isPathInTemplateFolder(line.path, templateFolder) &&
        (!filters.hasTags || tagged.has(line.path)) &&
        filters.matchesPath(line.path) && filters.matchesLine(line.lineText))
    : candidates
  const ranked = !trimmed
    ? searchable.slice(0, limit)
    : backend === 'fzf' && !filters.filtered
      ? await runFzfSearch(trimmed, searchable, limit, paths)
      : rankSearchCandidates(trimmed, searchable, limit)
  return await hydrateSearchOffsets(root, trimmed, ranked)
}

function resolveSafe(root: string, rel: string): string {
  const abs = path.resolve(root, rel)
  const rootAbs = path.resolve(root)
  if (abs !== rootAbs && !abs.startsWith(rootAbs + path.sep)) {
    throw new Error(`Path escapes vault: ${rel}`)
  }
  return abs
}

export async function readNote(root: string, rel: string): Promise<NoteContent> {
  const abs = resolveSafe(root, rel)
  const folder = await folderOf(root, abs)
  if (!folder) throw new Error(`Note not in a known folder: ${rel}`)
  const body = await fs.readFile(abs, 'utf8')
  const meta = await readMeta(root, abs, folder)
  return { ...meta, body }
}

export async function writeNote(root: string, rel: string, body: string): Promise<NoteMeta> {
  const abs = resolveSafe(root, rel)
  await fs.mkdir(path.dirname(abs), { recursive: true })
  // Atomic on purpose (#585): a plain writeFile truncates first, and the
  // watcher echo of the PREVIOUS save can read the file inside that window.
  // The renderer then sees an empty "external change" and replaces the open
  // buffer with it, wiping the note. With temp-file + rename, no reader can
  // ever observe a half-written note.
  if (!isEphemeralRoot(root)) await prepareNoteCreation(root, toPosix(path.relative(root, abs)))
  await writeFileAtomic(abs, body)
  invalidateNoteMetaCache(root, rel)
  invalidateVaultTextSearchCache(root)
  const folder = await folderOf(root, abs)
  if (!folder) throw new Error(`Note not in a known folder: ${rel}`)
  return await readMeta(root, abs, folder)
}

export async function readNoteComments(root: string, rel: string): Promise<NoteComment[]> {
  const notePath = toPosix(rel)
  const abs = noteCommentsPath(root, notePath)
  try {
    const raw = await fs.readFile(abs, 'utf8')
    return normalizeNoteComments(JSON.parse(raw), notePath)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    if (err instanceof SyntaxError) return []
    throw err
  }
}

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

async function removeNoteComments(root: string, rel: string): Promise<void> {
  await fs.rm(noteCommentsPath(root, rel), { force: true })
}

async function moveNoteComments(root: string, oldRel: string, nextRel: string): Promise<void> {
  const oldAbs = noteCommentsPath(root, oldRel)
  const nextAbs = noteCommentsPath(root, nextRel)
  if (oldAbs === nextAbs) return
  try {
    await fs.access(oldAbs)
  } catch {
    return
  }
  await fs.mkdir(path.dirname(nextAbs), { recursive: true })
  try {
    await fs.access(nextAbs)
    const [existing, moving] = await Promise.all([
      readNoteComments(root, nextRel),
      readNoteComments(root, oldRel)
    ])
    await writeNoteComments(root, nextRel, [...existing, ...moving])
    await fs.rm(oldAbs, { force: true })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    await fs.rename(oldAbs, nextAbs)
  }
}

async function copyNoteComments(root: string, sourceRel: string, nextRel: string): Promise<void> {
  const source = await readNoteComments(root, sourceRel)
  if (source.length === 0) return
  const now = Date.now()
  await writeNoteComments(
    root,
    nextRel,
    source.map((comment) => ({
      ...comment,
      id: randomUUID(),
      notePath: nextRel,
      createdAt: now,
      updatedAt: now
    }))
  )
}

export async function appendToNote(
  root: string,
  rel: string,
  body: string,
  position: 'start' | 'end'
): Promise<NoteMeta> {
  const abs = resolveSafe(root, rel)
  const folder = await folderOf(root, abs)
  if (!folder) throw new Error(`Note not in a known folder: ${rel}`)
  const existing = await fs.readFile(abs, 'utf8')
  const trimmedAddition = body.replace(/\s+$/u, '')
  if (!trimmedAddition) return await readMeta(root, abs, folder)
  const next =
    position === 'end'
      ? `${existing}${existing.endsWith('\n') ? '' : '\n'}\n${trimmedAddition}\n`
      : `${trimmedAddition}\n\n${existing}`
  await fs.writeFile(abs, next, 'utf8')
  invalidateNoteMetaCache(root, rel)
  invalidateVaultTextSearchCache(root)
  return await readMeta(root, abs, folder)
}

export async function uniqueTitle(dir: string, baseTitle: string): Promise<string> {
  let candidate = baseTitle
  let n = 1
  while (true) {
    try {
      await fs.access(path.join(dir, `${candidate}.md`))
      n += 1
      candidate = `${baseTitle} ${n}`
    } catch {
      return candidate
    }
  }
}

async function uniqueFilename(dir: string, filename: string): Promise<string> {
  const ext = path.extname(filename)
  const base = path.basename(filename, ext)
  let candidate = filename
  let n = 2
  while (true) {
    try {
      await fs.access(path.join(dir, candidate))
      candidate = `${base} ${n}${ext}`
      n += 1
    } catch {
      return candidate
    }
  }
}

function classifyImportedAsset(filename: string): ImportedAssetKind {
  const ext = path.extname(filename).toLowerCase()
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (PDF_EXTENSIONS.has(ext)) return 'pdf'
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio'
  if (VIDEO_EXTENSIONS.has(ext)) return 'video'
  return 'file'
}

async function assetMetaForPath(root: string, abs: string): Promise<AssetMeta> {
  const stat = await fs.stat(abs)
  const rel = toPosix(path.relative(root, abs))
  return {
    path: rel,
    name: path.basename(abs),
    kind: classifyImportedAsset(abs),
    siblingOrder: 0,
    size: stat.size,
    updatedAt: stat.mtimeMs
  }
}

async function assertAssetFile(root: string, rel: string): Promise<{ rel: string; abs: string }> {
  const normalized = normalizeVaultRelativePath(rel)
  if (!normalized) throw new Error('Asset path is required.')
  if (normalized.split('/').includes(INTERNAL_VAULT_DIR)) {
    throw new Error('Cannot modify internal ZenNotes files.')
  }
  if (path.extname(normalized).toLowerCase() === '.md') {
    throw new Error('Use note actions to modify markdown notes.')
  }
  const abs = resolveSafe(root, normalized)
  const info = await fs.stat(abs)
  if (!info.isFile()) throw new Error('Asset path is not a file.')
  return { rel: normalized, abs }
}

function cleanAssetFilename(name: string): string {
  const raw = name.trim()
  if (/[\\/]/.test(raw)) throw new Error('Use only a file name.')
  const trimmed = path.basename(raw)
  if (!trimmed || trimmed === '.' || trimmed === '..') throw new Error('Asset name is required.')
  if (path.extname(trimmed).toLowerCase() === '.md') {
    throw new Error('Use note actions for markdown notes.')
  }
  return trimmed
}

function cleanAssetTargetDir(root: string, targetDir: string): string {
  const normalized = normalizeVaultRelativePath(targetDir).replace(/^\/+|\/+$/g, '')
  // No explicit target → the unified `assets/` folder (not loose at the root).
  if (!normalized) return resolveSafe(root, ASSETS_DIR)
  if (normalized.split('/').includes(INTERNAL_VAULT_DIR)) {
    throw new Error('Cannot move assets into internal ZenNotes files.')
  }
  return resolveSafe(root, normalized)
}

function cleanDeletedAssetPath(rel: string): string {
  const normalized = normalizeVaultRelativePath(rel)
  if (!normalized) throw new Error('Deleted asset path is required.')
  if (normalized.split('/').includes(INTERNAL_VAULT_DIR)) {
    throw new Error('Cannot restore internal ZenNotes files.')
  }
  if (path.extname(normalized).toLowerCase() === '.md') {
    throw new Error('Use note actions to restore markdown notes.')
  }
  return normalized
}

function cleanDeletedAssetToken(token: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(token)) {
    throw new Error('Deleted asset restore token is invalid.')
  }
  return token
}

/**
 * The link written for a file dragged or attached into a note, by VAULT-relative
 * path: an image, PDF, audio or video file as an embed, which the note shows in
 * place (a picture, a document, a player), anything else as a markdown link.
 * Media used to land as a bare link, so a video attached on a phone showed up
 * as its file name instead of something you could play.
 *
 * This is the one rule every route now follows, on every platform: paste here,
 * an existing asset dragged in from the sidebar
 * (`importedAssetForExistingVaultAsset`), the server's own import, and both
 * mobile apps. A drop used to be the odd one out, writing a path relative to
 * the note, so the same file looked different depending on how it entered the
 * note and the link broke as soon as the note moved to another depth, because
 * nothing rewrites relative asset paths on move. Both forms resolve
 * (`resolveAssetVaultRelativePath` tries note-relative, then vault-root, then a
 * unique basename), so this is safe for links already in existing notes.
 */
function markdownForImportedAsset(
  vaultRelPath: string,
  filename: string,
  kind: ImportedAssetKind
): string {
  if (EMBEDDED_ASSET_KINDS.has(kind)) return `![[${vaultRelPath}]]`
  return `[${filename}](${markdownDestination(vaultRelPath)})`
}

const EMBEDDED_ASSET_KINDS: ReadonlySet<ImportedAssetKind> = new Set([
  'image',
  'pdf',
  'audio',
  'video'
])

/** A raw OS filename can contain characters that terminate or retarget a
 * wikilink. Apply the same scrub used for pasted-image names before the file is
 * copied, so the saved path and the emitted embed always agree. */
function importedAssetFilename(filename: string): string {
  const leaf = path.basename(filename)
  const safe = leaf
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:%\u0000-\u001f*?"<>|[\]#^]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
  return safe && safe !== '.' && safe !== '..' ? safe : 'file'
}

// The naming lives in @shared/pasted-image so the web client produces the
// same filenames; re-exported for the remote-workspace paste path, which
// uploads the bytes but must name the file exactly like a local paste would.
export { pastedImageFilename }

function pastedImageBuffer(data: PastedImageInput['data']): Buffer {
  if (data instanceof ArrayBuffer) return Buffer.from(data)
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  }
  throw new Error('Clipboard image data is invalid.')
}

/** See `@shared/note-file-title`: the renderer finds notes by the same rule. */
export const sanitizeNoteTitle = sanitizeNoteFileTitle

export async function createNote(
  root: string,
  folder: NoteFolder,
  title?: string,
  subpath = ''
): Promise<NoteMeta> {
  const base = sanitizeNoteTitle(title)
  const clean = subpath.replace(/^\/+|\/+$/g, '')
  const topRoot = await folderRoot(root, folder)
  const dir = clean ? resolveSafe(topRoot, clean) : topRoot
  await fs.mkdir(dir, { recursive: true })
  const finalTitle = await uniqueTitle(dir, base)
  const abs = path.join(dir, `${finalTitle}.md`)
  const body = `# ${finalTitle}\n\n`
  await startNoteCreation(root, toPosix(path.relative(root, abs)))
  await removeAgentEditRecord(root, toPosix(path.relative(root, abs)))
  await fs.writeFile(abs, body, 'utf8')
  invalidateNoteMetaCache(root, toPosix(path.relative(root, abs)))
  invalidateVaultTextSearchCache(root)
  return await readMeta(root, abs, folder)
}

// Create a new `.excalidraw` drawing seeded with an empty scene. Mirrors
// createNote (unique title, same folder/subpath resolution) but writes the
// Excalidraw JSON instead of a Markdown stub.
export async function createExcalidraw(
  root: string,
  folder: NoteFolder,
  subpath = '',
  title?: string
): Promise<NoteMeta> {
  const base = sanitizeNoteTitle(title) || 'Untitled drawing'
  const clean = subpath.replace(/^\/+|\/+$/g, '')
  const topRoot = await folderRoot(root, folder)
  const dir = clean ? resolveSafe(topRoot, clean) : topRoot
  await fs.mkdir(dir, { recursive: true })
  let finalTitle = base
  for (let n = 2; ; n++) {
    try {
      await fs.access(path.join(dir, `${finalTitle}.excalidraw`))
      finalTitle = `${base} ${n}`
    } catch {
      break
    }
  }
  const abs = path.join(dir, `${finalTitle}.excalidraw`)
  await startNoteCreation(root, toPosix(path.relative(root, abs)))
  await removeAgentEditRecord(root, toPosix(path.relative(root, abs)))
  await fs.writeFile(abs, JSON.stringify(emptyExcalidrawDocument(), null, 2), 'utf8')
  invalidateNoteMetaCache(root, toPosix(path.relative(root, abs)))
  return await readMeta(root, abs, folder)
}

/**
 * Convert an Obsidian Excalidraw markdown drawing (`*.excalidraw.md`, or a `.md`
 * carrying `excalidraw-plugin` frontmatter) into a native `.excalidraw` file so
 * it renders in ZenNotes' drawing editor. Non-destructive: the original markdown
 * is left in place. Returns the new drawing's metadata. (#266)
 */
export async function convertObsidianExcalidraw(root: string, rel: string): Promise<NoteMeta> {
  const abs = resolveSafe(root, rel)
  const folder = await folderOf(root, abs)
  if (!folder) throw new Error(`Drawing is not in a known folder: ${rel}`)
  const markdown = await fs.readFile(abs, 'utf8')
  if (!isObsidianExcalidrawPath(rel) && !isObsidianExcalidrawMarkdown(markdown)) {
    throw new Error('This file is not an Obsidian Excalidraw drawing.')
  }
  const scene = extractObsidianExcalidrawScene(markdown)
  if (!scene) {
    throw new Error('Could not read an Excalidraw scene from this file.')
  }

  const fileName = path.basename(abs)
  const base =
    (fileName.toLowerCase().endsWith('.excalidraw.md')
      ? fileName.slice(0, -'.excalidraw.md'.length)
      : path.basename(fileName, path.extname(fileName))) || 'Untitled drawing'
  const dir = path.dirname(abs)
  let finalTitle = base
  for (let n = 2; ; n++) {
    try {
      await fs.access(path.join(dir, `${finalTitle}.excalidraw`))
      finalTitle = `${base} ${n}`
    } catch {
      break
    }
  }
  const destAbs = path.join(dir, `${finalTitle}.excalidraw`)
  await startNoteCreation(root, toPosix(path.relative(root, destAbs)))
  await removeAgentEditRecord(root, toPosix(path.relative(root, destAbs)))
  await fs.writeFile(destAbs, JSON.stringify(scene, null, 2), 'utf8')
  invalidateNoteMetaCache(root, toPosix(path.relative(root, destAbs)))
  return await readMeta(root, destAbs, folder)
}

/**
 * Move a markdown file that lives outside the vault into the vault's
 * primary notes area, de-duplicating the title on collision. The source
 * file is removed once copied. Returns the new note's metadata.
 */
export async function importExternalNote(root: string, sourceAbsPath: string): Promise<NoteMeta> {
  const source = path.resolve(sourceAbsPath)
  const destDir = await folderRoot(root, 'inbox')
  await fs.mkdir(destDir, { recursive: true })
  const baseTitle = path.basename(source, path.extname(source)) || 'Untitled'
  const finalTitle = await uniqueTitle(destDir, baseTitle)
  const destAbs = path.join(destDir, `${finalTitle}.md`)
  const body = await fs.readFile(source, 'utf8')
  await startNoteCreation(root, toPosix(path.relative(root, destAbs)))
  await removeAgentEditRecord(root, toPosix(path.relative(root, destAbs)))
  await fs.writeFile(destAbs, body, 'utf8')
  await fs.rm(source, { force: true })
  const rel = toPosix(path.relative(root, destAbs))
  invalidateNoteMetaCache(root, rel)
  invalidateVaultTextSearchCache(root)
  return await readMeta(root, destAbs, folderForRelativePath(rel, await getVaultSettings(root)) ?? 'inbox')
}

export async function renameNote(
  root: string,
  rel: string,
  nextTitle: string
): Promise<NoteMeta> {
  const abs = resolveSafe(root, rel)
  const folder = await folderOf(root, abs)
  if (!folder) throw new Error(`Note not in a known folder: ${rel}`)
  const dir = path.dirname(abs)
  const trimmed = sanitizeNoteTitle(nextTitle)
  // Preserve the file's type on rename: a `.excalidraw` drawing must stay a
  // drawing, not get turned into a `.md` note (which would render its JSON).
  const ext = isExcalidrawPath(abs) ? '.excalidraw' : '.md'
  const target = path.join(dir, `${trimmed}${ext}`)
  const willRename = target !== abs
  if (willRename) {
    // Said plainly, since the app shows this reason to whoever is renaming. A
    // case-only rename finds the note itself on a case-insensitive disk.
    const [source, taken] = await Promise.all([
      fileIdentity(abs),
      fileIdentity(target).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null
        throw error
      })
    ])
    if (taken && !isSameFile(taken, source))
      throw new Error(`A note named “${trimmed}” already exists in this folder`)
  }
  // Snapshot the vault before the rename so inbound [[wikilinks]] still
  // resolve to this note under its current name; we rewrite them afterwards.
  const notesBefore = willRename ? await listNotes(root) : []
  let meta!: NoteMeta
  await relocateNote(root, rel, target, async () => {
    meta = await readMeta(root, target, folder)
  })
  invalidateNoteMetaCache(root, rel)
  invalidateNoteMetaCache(root, meta.path)
  invalidateVaultTextSearchCache(root)
  if (folder === 'trash') {
    await updateTrashOrigins(root, (origins) => followMove(origins, toPosix(rel), folder, meta.path, folder))
  }
  if (willRename) {
    await updateInboundWikilinks(root, notesBefore, rel, meta.title)
  }
  return meta
}

/**
 * Rewrite every `[[wikilink]]` across the vault that pointed to a note's old
 * name so it points to the new one. `notesBefore` is the pre-rename snapshot
 * (the renamed note still under `oldPath`), used so links resolve to what they
 * currently target. Only notes that actually link to it are read and rewritten.
 */
async function updateInboundWikilinks(
  root: string,
  notesBefore: NoteMeta[],
  oldPath: string,
  newTitle: string
): Promise<void> {
  const refs: RenameNoteRef[] = notesBefore.map((n) => ({
    path: n.path,
    title: n.title,
    folder: n.folder
  }))
  const order = resolveWikilinkOrder(await getVaultSettings(root))
  // The index keeps the part of each link before its pipe, which is the note
  // only in the default order. In the GitLab wiki order (#1189) it is the
  // label, so every note with links is read rather than trusting it.
  const candidates = notesBefore.filter(
    (n) =>
      n.path !== oldPath &&
      n.folder !== 'trash' &&
      (order === 'alias-target'
        ? (n.wikilinks ?? []).length > 0
        : (n.wikilinks ?? []).some(
            (t) => resolveWikilinkTarget(refs, t.split(/[|#^]/, 1)[0])?.path === oldPath
          ))
  )
  for (const candidate of candidates) {
    try {
      const content = await readNote(root, candidate.path)
      const { body, changed } = rewriteWikilinksForRename(
        content.body,
        refs,
        oldPath,
        newTitle,
        order
      )
      if (changed > 0) await writeNote(root, candidate.path, body)
    } catch (err) {
      console.error('updateInboundWikilinks: failed for', candidate.path, err)
    }
  }
}

/**
 * The note's directory relative to its top-level folder root ('' when
 * it sits at the folder root). Carried along on archive/trash moves so
 * the reverse move puts the note back in the subfolder it came from.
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
  const abs = resolveSafe(root, rel)
  const filename = path.basename(abs)
  const from = (await folderOf(root, abs)) ?? 'inbox'
  // Mirror the source subfolder in the destination: archiving
  // inbox/demo/X.md lands at archive/demo/X.md, so unarchiving (or
  // restoring from trash) returns it to demo/ instead of the top level.
  const subpath = await folderSubpathOf(root, abs)
  const targetRoot = await folderRoot(root, target)
  const destDir = subpath ? resolveSafe(targetRoot, subpath) : targetRoot
  await fs.mkdir(destDir, { recursive: true })
  const destAbs = path.join(destDir, await uniqueFilename(destDir, filename))
  let meta!: NoteMeta
  await relocateNote(root, rel, destAbs, async () => {
    meta = await readMeta(root, destAbs, target)
  })
  invalidateNoteMetaCache(root, rel)
  invalidateNoteMetaCache(root, meta.path)
  invalidateVaultTextSearchCache(root)
  // Where a trashed note came from, so Restore puts it back there; a note
  // leaving the trash takes its entry with it (shared-domain/trash-origins).
  if (from === 'trash' || target === 'trash') {
    await updateTrashOrigins(root, (origins) => followMove(origins, toPosix(rel), from, meta.path, target))
  }
  return meta
}

export function moveToTrash(root: string, rel: string): Promise<NoteMeta> {
  return moveBetweenFolders(root, rel, 'trash')
}

/**
 * Send a note to the operating system's Trash instead of the vault's own
 * `trash/` folder. Temporary folder sessions use this: they must not grow a
 * trash folder inside whatever directory was opened, yet Move to Trash has to
 * do something visible (#650). The OS can still bring the file back. The
 * returned meta describes the note as it was, since nothing remains in place.
 */
export async function trashNoteToSystem(root: string, rel: string): Promise<NoteMeta> {
  const abs = resolveSafe(root, rel)
  const folder = (await folderOf(root, abs)) ?? 'inbox'
  const meta = await readMeta(root, abs, folder)
  const comments = noteCommentsPath(root, rel)
  const hasComments = await fs.stat(comments).then(() => true, (error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return false
    throw error
  })
  if (hasComments) {
    const temporary = await fs.mkdtemp(path.join(root, INTERNAL_VAULT_DIR, 'note-delete-'))
    await relocateFolderTrees([[comments, path.join(temporary, 'comments')]], () => shell.trashItem(abs))
    await fs.rm(temporary, { recursive: true, force: true }).catch(error => console.warn('Note cleanup pending', error))
  } else {
    await shell.trashItem(abs)
  }
  await removeAgentEditRecord(root, rel).catch((error) => console.warn('Agent edit cleanup pending', error))
  invalidateNoteMetaCache(root, rel)
  invalidateVaultTextSearchCache(root)
  return meta
}

export async function restoreFromTrash(root: string, rel: string): Promise<NoteMeta> {
  const target = restoreTarget(await readTrashOrigins(root), toPosix(rel))
  return await moveBetweenFolders(root, rel, target)
}

export function archiveNote(root: string, rel: string): Promise<NoteMeta> {
  return moveBetweenFolders(root, rel, 'archive')
}

export function unarchiveNote(root: string, rel: string): Promise<NoteMeta> {
  return moveBetweenFolders(root, rel, 'inbox')
}

export async function emptyTrash(root: string): Promise<void> {
  const trashDir = await folderRoot(root, 'trash')
  const trashRel = toPosix(path.relative(root, trashDir))
  const comments = resolveSafe(noteCommentsRoot(root), trashRel)
  await fs.mkdir(path.join(root, INTERNAL_VAULT_DIR), { recursive: true })
  const temporary = await fs.mkdtemp(path.join(root, INTERNAL_VAULT_DIR, 'trash-delete-'))
  await relocateFolderTrees([
    [trashDir, path.join(temporary, 'content')],
    [comments, path.join(temporary, 'comments')],
    [await noteMetadataPath(root, trashRel, true), path.join(temporary, 'metadata')]
  ], async () => {})
  await fs.rm(temporary, { recursive: true, force: true }).catch(error => console.warn('Trash cleanup pending', error))
  await removeAgentEditRecord(root, trashRel, true).catch((error) => console.warn('Agent edit cleanup pending', error))
  await updateTrashOrigins(root, (origins) => forgetTrashedUnder(origins, trashRel))
  invalidateNoteMetaCache(root)
  invalidateVaultTextSearchCache(root)
}

export async function deleteNote(root: string, rel: string): Promise<void> {
  const abs = resolveSafe(root, rel)
  const source = await fs.lstat(abs).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (source?.isDirectory()) throw new Error('Use the folder action to delete a directory.')
  const comments = noteCommentsPath(root, rel)
  const hasComments = await fs.stat(comments).then(() => true, (error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return false
    throw error
  })
  if (isEphemeralRoot(root) && !hasComments) {
    await fs.rm(abs, { force: true })
  } else {
    await fs.mkdir(path.join(root, INTERNAL_VAULT_DIR), { recursive: true })
    const temporary = await fs.mkdtemp(path.join(root, INTERNAL_VAULT_DIR, 'note-delete-'))
    await relocateFolderTrees([
      [abs, path.join(temporary, 'content')],
      [comments, path.join(temporary, 'comments')],
      [await noteMetadataPath(root, toPosix(path.relative(root, abs)), source?.isDirectory() ?? false), path.join(temporary, 'metadata')]
    ], async () => {})
    // Once detached, cleanup cannot attach the old discussion to a new note.
    await fs.rm(temporary, { recursive: true, force: true }).catch(error => console.warn('Note cleanup pending', error))
  }
  await removeAgentEditRecord(root, toPosix(path.relative(root, abs))).catch((error) =>
    console.warn('Agent edit cleanup pending', error)
  )
  // A note deleted for good from the trash takes its entry with it.
  await updateTrashOrigins(root, (origins) => forgetTrashed(origins, toPosix(path.relative(root, abs))))
  invalidateNoteMetaCache(root, rel)
  invalidateVaultTextSearchCache(root)
}

export async function renameAsset(
  root: string,
  rel: string,
  nextName: string
): Promise<AssetMeta> {
  const source = await assertAssetFile(root, rel)
  const cleanName = cleanAssetFilename(nextName)
  const destAbs = path.join(path.dirname(source.abs), cleanName)
  const willRename = destAbs !== source.abs
  // Snapshot the vault before the move so references still resolve to the
  // asset under its current name; they are rewritten afterwards, the way a
  // note rename handles its inbound wikilinks (#785).
  const [assetsBefore, notesBefore] = willRename
    ? await Promise.all([listAssets(root), listNotes(root)])
    : [[], []]
  if (willRename) {
    try {
      await fs.access(destAbs)
      const [srcStat, dstStat] = await Promise.all([fileIdentity(source.abs), fileIdentity(destAbs)])
      if (!isSameFile(srcStat, dstStat)) {
        throw new Error(`An asset named "${cleanName}" already exists in this folder.`)
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
    if (source.abs.toLowerCase() === destAbs.toLowerCase() && source.abs !== destAbs) {
      const tmp = `${source.abs}_rename_tmp_${Date.now()}`
      await fs.rename(source.abs, tmp)
      await fs.rename(tmp, destAbs)
    } else {
      await fs.rename(source.abs, destAbs)
    }
  }
  const meta = await assetMetaForPath(root, destAbs)
  if (willRename && meta.path !== source.rel) {
    await updateAssetReferences(root, notesBefore, assetsBefore, source.rel, meta.path)
  }
  return meta
}

/**
 * Rewrite every reference to a renamed or moved asset across the vault (#785): the
 * `![[embed]]` / `[[link]]` wikilinks and `![](href)` / `[](href)` markdown
 * destinations that resolve to it. Only notes that can hold one are read: the
 * ones flagged `hasAttachments` or carrying `assetEmbeds` (both cover embeds
 * and file links), plus any whose plain wikilinks name a file that resolves to
 * the asset. `notesBefore` / `assetsBefore` are the pre-rename snapshots, so
 * resolution sees the asset under its old name.
 */
async function updateAssetReferences(
  root: string,
  notesBefore: NoteMeta[],
  assetsBefore: AssetMeta[],
  oldRel: string,
  newRel: string
): Promise<void> {
  const order = resolveWikilinkOrder(await getVaultSettings(root))
  // In the GitLab wiki order (#1189) the index's wikilinks are the labels of
  // `[[label|file]]`, so a note with any link is read.
  const candidates = notesBefore.filter(
    (n) =>
      n.folder !== 'trash' &&
      (n.hasAttachments ||
        (n.assetEmbeds ?? []).length > 0 ||
        (order === 'alias-target' && (n.wikilinks ?? []).length > 0) ||
        (n.wikilinks ?? []).some(
          (t) =>
            localAssetTargetKind(t) !== null &&
            resolveAssetPathAmong(assetsBefore, n.path, t) === oldRel
        ))
  )
  for (const candidate of candidates) {
    try {
      const content = await readNote(root, candidate.path)
      const { body, changed } = rewriteAssetReferences(
        content.body,
        assetsBefore,
        candidate.path,
        oldRel,
        newRel,
        { notes: notesBefore.filter((note) => note.folder !== 'trash'), wikilinkOrder: order }
      )
      if (changed > 0) await writeNote(root, candidate.path, body)
    } catch (err) {
      console.error('updateAssetReferences: failed for', candidate.path, err)
    }
  }
}

export async function moveAsset(
  root: string,
  rel: string,
  targetDir: string
): Promise<AssetMeta> {
  const source = await assertAssetFile(root, rel)
  const destDir = cleanAssetTargetDir(root, targetDir)
  await fs.mkdir(destDir, { recursive: true })
  if (path.resolve(destDir) === path.dirname(source.abs)) return await assetMetaForPath(root, source.abs)
  // Snapshot before the move so references still resolve to the asset where
  // it currently is; they are rewritten to the new location afterwards (#785).
  const [assetsBefore, notesBefore] = await Promise.all([listAssets(root), listNotes(root)])
  const finalName = await uniqueFilename(destDir, path.basename(source.abs))
  const destAbs = path.join(destDir, finalName)
  if (destAbs !== source.abs) await fs.rename(source.abs, destAbs)
  const meta = await assetMetaForPath(root, destAbs)
  if (meta.path !== source.rel) {
    await updateAssetReferences(root, notesBefore, assetsBefore, source.rel, meta.path)
  }
  return meta
}

export async function duplicateAsset(root: string, rel: string): Promise<AssetMeta> {
  const source = await assertAssetFile(root, rel)
  const ext = path.extname(source.abs)
  const base = path.basename(source.abs, ext)
  const finalName = await uniqueFilename(path.dirname(source.abs), `${base} copy${ext}`)
  const destAbs = path.join(path.dirname(source.abs), finalName)
  await fs.copyFile(source.abs, destAbs)
  return await assetMetaForPath(root, destAbs)
}

export async function deleteAsset(root: string, rel: string): Promise<DeletedAsset> {
  const source = await assertAssetFile(root, rel)
  const undoToken = randomUUID()
  const trashDir = resolveSafe(root, `${INTERNAL_VAULT_DIR}/${DELETED_ASSETS_DIR}/${undoToken}`)
  await fs.mkdir(trashDir, { recursive: true })
  const name = path.basename(source.abs)
  const deletedAt = new Date().toISOString()
  // Persist the original location so the asset can be listed + restored from the
  // Trash view even after a restart (not just via the in-session undo stack).
  // Metadata first, file move last: a failure anywhere leaves the asset still
  // in the vault. The old order (rename, then metadata) could hit a write
  // error after the move and strand the asset in a token dir the Trash view
  // skips, gone from the vault with no in-app way back.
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

/** Enumerate assets in the deleted-assets store that carry restore metadata,
 *  newest first. Entries without metadata (pre-2.11 deletes) are skipped. */
export async function listDeletedAssets(root: string): Promise<DeletedAsset[]> {
  const baseDir = resolveSafe(root, `${INTERNAL_VAULT_DIR}/${DELETED_ASSETS_DIR}`)
  let tokens: string[]
  try {
    tokens = await fs.readdir(baseDir)
  } catch {
    return []
  }
  const out: DeletedAsset[] = []
  for (const undoToken of tokens) {
    try {
      const raw = await fs.readFile(path.join(baseDir, undoToken, DELETED_ASSET_META), 'utf8')
      const meta = JSON.parse(raw) as { path?: unknown; name?: unknown; deletedAt?: unknown }
      if (typeof meta.path !== 'string' || typeof meta.name !== 'string') continue
      // The asset file itself must still be present to be restorable.
      await fs.access(path.join(baseDir, undoToken, meta.name))
      out.push({
        path: meta.path,
        name: meta.name,
        undoToken,
        deletedAt: typeof meta.deletedAt === 'string' ? meta.deletedAt : undefined
      })
    } catch {
      // Missing/invalid metadata or file — not listable from the Trash view.
    }
  }
  out.sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? ''))
  return out
}

/** Permanently delete one asset from the deleted-assets store. */
export async function purgeDeletedAsset(root: string, undoToken: string): Promise<void> {
  const token = cleanDeletedAssetToken(undoToken)
  const trashDir = resolveSafe(root, `${INTERNAL_VAULT_DIR}/${DELETED_ASSETS_DIR}/${token}`)
  await fs.rm(trashDir, { recursive: true, force: true })
}

/** Permanently delete every asset in the deleted-assets store. */
export async function emptyDeletedAssets(root: string): Promise<void> {
  const baseDir = resolveSafe(root, `${INTERNAL_VAULT_DIR}/${DELETED_ASSETS_DIR}`)
  await fs.rm(baseDir, { recursive: true, force: true }).catch(() => {})
}

export async function restoreDeletedAsset(root: string, deleted: DeletedAsset): Promise<AssetMeta> {
  const undoToken = cleanDeletedAssetToken(deleted.undoToken)
  const trashDir = resolveSafe(root, `${INTERNAL_VAULT_DIR}/${DELETED_ASSETS_DIR}/${undoToken}`)
  // Only the token comes from the caller; the stored metadata decides what
  // gets restored and where. Trusting a caller-supplied name here once let a
  // request naming the metadata file itself "restore" that file and then
  // destroy the real asset bytes with the trash dir cleanup (the Go server
  // shared the hole; the two stores are one disk contract).
  let storedMeta: { path: string; name: string }
  try {
    const raw = await fs.readFile(path.join(trashDir, DELETED_ASSET_META), 'utf8')
    const parsed = JSON.parse(raw) as { path?: unknown; name?: unknown }
    if (typeof parsed.path !== 'string' || typeof parsed.name !== 'string') throw new Error()
    storedMeta = { path: parsed.path, name: parsed.name }
  } catch {
    throw new Error('This deleted asset can no longer be restored.')
  }
  const targetRel = cleanDeletedAssetPath(storedMeta.path)
  const name = cleanAssetFilename(storedMeta.name)
  if (name === DELETED_ASSET_META) {
    throw new Error('This deleted asset can no longer be restored.')
  }
  const sourceAbs = path.join(trashDir, name)
  const targetAbs = resolveSafe(root, targetRel)
  const targetDir = path.dirname(targetAbs)
  await fs.mkdir(targetDir, { recursive: true })
  const finalName = await uniqueFilename(targetDir, path.basename(targetAbs))
  const finalAbs = path.join(targetDir, finalName)
  await fs.rename(sourceAbs, finalAbs)
  await fs.rm(trashDir, { recursive: true, force: true })
  return await assetMetaForPath(root, finalAbs)
}

/* ---------- Folder operations ---------------------------------------- */

/**
 * Create a subfolder at `{topFolder}/{subpath}`. Missing parents are
 * created recursively (so the caller can pass `Work/Research/2026`
 * and it just works).
 */
export async function createFolder(
  root: string,
  topFolder: NoteFolder,
  subpath: string
): Promise<void> {
  const trimmed = subpath.replace(/^\/+|\/+$/g, '')
  if (!trimmed) throw new Error('Folder name is required')
  const abs = resolveSafe(await folderRoot(root, topFolder), trimmed)
  await fs.mkdir(abs, { recursive: true })
}

/** Shared local folder move for ordinary folders and database containers. */
export async function renameFolderTrees(
  root: string, oldRelative: string, newRelative: string,
  persistSettings: () => Promise<unknown> = async () => {}
): Promise<void> {
  const oldAbs = resolveSafe(root, oldRelative)
  const newAbs = resolveSafe(root, newRelative)
  if (oldAbs === root || newAbs === root) throw new Error('Cannot rename the vault root')
  await fs.stat(oldAbs)
  if (oldAbs === newAbs) return
  if ((newAbs + path.sep).startsWith(oldAbs + path.sep)) throw new Error('Cannot move a folder into itself')
  const oldComments = resolveSafe(noteCommentsRoot(root), toPosix(path.relative(root, oldAbs)))
  const newComments = resolveSafe(noteCommentsRoot(root), toPosix(path.relative(root, newAbs)))
  await relocateFolderTrees([[oldAbs, newAbs], [oldComments, newComments],
    [await noteMetadataPath(root, oldRelative, true), await noteMetadataPath(root, newRelative, true)],
    [agentEditFolderPath(root, toPosix(path.relative(root, oldAbs))), agentEditFolderPath(root, toPosix(path.relative(root, newAbs)))]], persistSettings)
  invalidateNoteMetaCache(root)
  invalidateVaultTextSearchCache(root)
}

/**
 * Rename or move a subfolder. `newSubpath` is the full target path
 * relative to `{topFolder}`, for example rename `Work/Research` → `Projects/Research`
 * also moves it into `Projects`. Refuses to move into itself or a
 * descendant, and refuses to touch the top-level folder.
 */
export async function renameFolder(
  root: string,
  topFolder: NoteFolder,
  oldSubpath: string,
  newSubpath: string
): Promise<string> {
  const oldClean = oldSubpath.replace(/^\/+|\/+$/g, '')
  const newClean = newSubpath.replace(/^\/+|\/+$/g, '')
  if (!oldClean) throw new Error('Cannot rename the top-level folder')
  if (!newClean) throw new Error('Target folder name is required')

  const topRoot = await folderRoot(root, topFolder)
  const oldAbs = resolveSafe(topRoot, oldClean)
  const newAbs = resolveSafe(topRoot, newClean)
  await fs.stat(oldAbs)
  if (newAbs === oldAbs) return newClean

  const sep = path.sep
  if ((newAbs + sep).startsWith(oldAbs + sep)) {
    throw new Error('Cannot move a folder into itself')
  }

  // Refuse to overwrite a different existing folder.
  // On case-insensitive filesystems (macOS), a case-only rename
  // (e.g. "Work" → "work") is fine — same underlying directory.
  try {
    await fs.access(newAbs)
    // Check if old and new are the same file (case-only rename)
    const [oldStat, newStat] = await Promise.all([fileIdentity(oldAbs), fileIdentity(newAbs)])
    if (!isSameFile(oldStat, newStat)) {
      throw new Error(`A folder already exists at "${newClean}"`)
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }

  const settings = await getVaultSettings(root)
  const oldRel = toPosix(path.relative(root, oldAbs))
  const newRel = toPosix(path.relative(root, newAbs))
  const nextSettings: VaultSettings = {
    ...settings,
    folderIcons: rewriteFolderIconsForRename(settings.folderIcons, topFolder, oldClean, newClean),
    folderColors: rewriteFolderColorsForRename(settings.folderColors, topFolder, oldClean, newClean),
    // The Tasks folder lists name on-disk paths, so they follow the folder too.
    tasks: rewriteTasksFoldersForRename(settings.tasks, oldRel, newRel),
    // So does the template folder (#1024).
    templates: rewriteTemplateFolderForRename(settings.templates, oldRel, newRel),
    // And the one line a day journal, whose name is its folder's.
    oneLine: rewriteOneLineForRename(settings.oneLine, topFolder, oldClean, newClean)
  }
  await renameFolderTrees(root, oldRel, newRel, () => setVaultSettings(root, nextSettings))
  if (topFolder === 'trash') {
    await updateTrashOrigins(root, (origins) => followMove(origins, oldRel, 'trash', newRel, 'trash'))
  }
  return newClean
}

function folderAreaMoveIO(root: string): FolderAreaMoveIO {
  const at = (rel: string): string => resolveSafe(root, rel)
  return {
    stat: async (rel) => {
      try {
        return (await fs.lstat(at(rel))).isDirectory() ? 'directory' : 'file'
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    },
    mkdir: async (rel) => void (await fs.mkdir(at(rel), { recursive: true })),
    rename: (from, to) => renameDirectory(at(from), at(to)),
    list: (rel) => fs.readdir(at(rel)),
    removeFile: (rel) => fs.rm(at(rel)),
    removeEmptyFolder: (rel) => fs.rmdir(at(rel))
  }
}

/**
 * Move a whole folder between the notes area and the Archive (#1188), keeping
 * its path inside the area the way an archived note keeps its own. Answers
 * what moved where: one step for the folder, or several when it was merged
 * into a folder already there (shared-domain/folder-area-move).
 */
export async function moveFolder(
  root: string,
  folder: NoteFolder,
  subpath: string,
  target: NoteFolder
): Promise<FolderMoveStep[]> {
  const clean = subpath.replace(/^\/+|\/+$/g, '')
  if (!clean) throw new Error('Cannot move the top-level folder')
  if (folder === target || !isFolderArea(folder) || !isFolderArea(target))
    throw new Error('A folder can only move between the notes area and the Archive')
  const from = toPosix(path.relative(root, resolveSafe(await folderRoot(root, folder), clean)))
  const to = toPosix(path.relative(root, resolveSafe(await folderRoot(root, target), clean)))
  const settings = await getVaultSettings(root)
  // With notes at the vault root, `quick` or `assets` is not a notes folder,
  // on either side of the move.
  if (folderForRelativePath(from, settings) !== folder || folderForRelativePath(to, settings) !== target)
    throw new Error(`“${clean.split('/')[0]}” is a reserved name there. Rename the folder first.`)
  // Refuses a sidecar tree that is a link, as every other move does.
  await noteMetadataPath(root, from, true)
  await noteMetadataPath(root, to, true)
  const nextSettings: VaultSettings = {
    ...settings,
    folderIcons: rekeyFolderMapForAreaMove(settings.folderIcons, folder, target, clean),
    folderColors: rekeyFolderMapForAreaMove(settings.folderColors, folder, target, clean),
    tasks: rewriteTasksFoldersForRename(settings.tasks, from, to),
    templates: rewriteTemplateFolderForRename(settings.templates, from, to)
  }
  const steps = await moveFolderBetweenAreas(folderAreaMoveIO(root), from, to, () =>
    setVaultSettings(root, nextSettings)
  )
  invalidateNoteMetaCache(root)
  invalidateVaultTextSearchCache(root)
  return steps
}

/**
 * Delete a subfolder and everything inside. Refuses to touch the
 * top-level `inbox`/`archive`/`trash` folders themselves.
 */
export async function deleteFolder(
  root: string,
  topFolder: NoteFolder,
  subpath: string
): Promise<void> {
  const clean = subpath.replace(/^\/+|\/+$/g, '')
  if (!clean) throw new Error('Cannot delete the top-level folder')
  const abs = resolveSafe(await folderRoot(root, topFolder), clean)
  const comments = resolveSafe(noteCommentsRoot(root), toPosix(path.relative(root, abs)))
  const hasComments = await fs.stat(comments).then(() => true, (error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return false
    throw error
  })
  if (isEphemeralRoot(root) && !hasComments) {
    await fs.rm(abs, { recursive: true, force: true })
    await removeAgentEditRecord(root, toPosix(path.relative(root, abs)), true)
    invalidateNoteMetaCache(root)
    invalidateVaultTextSearchCache(root)
    return
  }
  const settings = await getVaultSettings(root)
  const nextSettings: VaultSettings = {
    ...settings,
    folderIcons: removeFolderIcons(settings.folderIcons, topFolder, clean),
    folderColors: removeFolderColors(settings.folderColors, topFolder, clean)
  }
  await fs.mkdir(path.join(root, INTERNAL_VAULT_DIR), { recursive: true })
  const temporary = await fs.mkdtemp(path.join(root, INTERNAL_VAULT_DIR, 'folder-delete-'))
  await relocateFolderTrees(
    [
      [abs, path.join(temporary, 'content')],
      [comments, path.join(temporary, 'comments')],
      [await noteMetadataPath(root, toPosix(path.relative(root, abs)), true), path.join(temporary, 'metadata')]
    ],
    () => setVaultSettings(root, nextSettings)
  )
  // Cleanup can be retried safely: neither tree remains at a live note path.
  await fs
    .rm(temporary, { recursive: true, force: true })
    .catch((error) => console.warn('Folder cleanup pending', error))
  await removeAgentEditRecord(root, toPosix(path.relative(root, abs)), true).catch((error) =>
    console.warn('Agent edit cleanup pending', error)
  )
  if (topFolder === 'trash') {
    await updateTrashOrigins(root, (origins) => forgetTrashedUnder(origins, toPosix(path.relative(root, abs))))
  }
  invalidateNoteMetaCache(root)
  invalidateVaultTextSearchCache(root)
}

/**
 * Duplicate a subfolder (recursively, with all its contents) next to
 * itself, appending " copy" (and " copy 2", " copy 3" on conflict) to
 * the leaf name.
 */
export async function duplicateFolder(
  root: string,
  topFolder: NoteFolder,
  subpath: string
): Promise<string> {
  const clean = subpath.replace(/^\/+|\/+$/g, '')
  if (!clean) throw new Error('Cannot duplicate the top-level folder')
  const topRoot = await folderRoot(root, topFolder)
  const oldAbs = resolveSafe(topRoot, clean)
  const parentAbs = path.dirname(oldAbs)
  const baseName = path.basename(oldAbs)
  let copyName = `${baseName} copy`
  let n = 1
  while (true) {
    try {
      await fs.access(path.join(parentAbs, copyName))
      n += 1
      copyName = `${baseName} copy ${n}`
    } catch {
      break
    }
  }
  const newAbs = path.join(parentAbs, copyName)
  await fs.cp(oldAbs, newAbs, { recursive: true })
  const newSubpath = path.relative(topRoot, newAbs).split(path.sep).join('/')
  const settings = await getVaultSettings(root)
  const nextSettings: VaultSettings = {
    ...settings,
    folderIcons: duplicateFolderIcons(settings.folderIcons, topFolder, clean, newSubpath)
  }
  await setVaultSettings(root, nextSettings)
  invalidateNoteMetaCache(root)
  invalidateVaultTextSearchCache(root)
  return newSubpath
}

/** Build the absolute on-disk path for a vault folder / subfolder. */
export function folderAbsolutePath(
  root: string,
  topFolder: NoteFolder,
  subpath: string
): Promise<string> {
  const clean = subpath.replace(/^\/+|\/+$/g, '')
  return (async () => {
    const topRoot = await folderRoot(root, topFolder)
    return clean ? resolveSafe(topRoot, clean) : topRoot
  })()
}

export function assetsAbsolutePath(root: string): string {
  return path.join(root, ASSETS_DIR)
}

async function removeFileIfExists(abs: string): Promise<void> {
  try {
    await fs.rm(abs, { force: true })
  } catch {
    /* ignore */
  }
}

async function removeDirIfEmpty(abs: string): Promise<void> {
  try {
    const entries = await fs.readdir(abs)
    if (entries.length === 0) await fs.rmdir(abs)
  } catch {
    /* ignore */
  }
}

/** Tour notes still on disk under their older names (see currentDemoTourPath). */
async function olderDemoTourNotePaths(root: string): Promise<string[]> {
  const current = new Set(DEMO_TOUR_NOTES.map((note) => note.path))
  let names: string[]
  try {
    names = await fs.readdir(resolveSafe(root, DEMO_TOUR_DIR))
  } catch {
    return []
  }
  return names
    .map((name) => `${DEMO_TOUR_DIR}/${name}`)
    .filter((rel) => rel !== currentDemoTourPath(rel) && current.has(currentDemoTourPath(rel)))
}

export async function generateDemoTour(root: string): Promise<VaultDemoTourResult> {
  await ensureVaultLayout(root)

  // Regenerating replaces a tour seeded under the older names rather than
  // writing a second copy beside it.
  for (const rel of await olderDemoTourNotePaths(root)) {
    await removeFileIfExists(resolveSafe(root, rel))
  }

  for (const note of DEMO_TOUR_NOTES) {
    const abs = resolveSafe(root, note.path)
    await fs.mkdir(path.dirname(abs), { recursive: true })
    await fs.writeFile(abs, note.body, 'utf8')
  }

  for (const asset of DEMO_TOUR_ASSETS) {
    const abs = resolveSafe(root, asset.path)
    await fs.mkdir(path.dirname(abs), { recursive: true })
    await fs.writeFile(abs, asset.body, 'utf8')
  }

  invalidateNoteMetaCache(root)
  invalidateVaultTextSearchCache(root)
  return {
    notePaths: DEMO_TOUR_NOTES.map((note) => note.path),
    assetPaths: DEMO_TOUR_ASSETS.map((asset) => asset.path)
  }
}

export async function removeDemoTour(root: string): Promise<VaultDemoTourResult> {
  const notePaths = [
    ...DEMO_TOUR_NOTES.map((note) => note.path),
    ...(await olderDemoTourNotePaths(root))
  ]
  for (const rel of notePaths) {
    await removeFileIfExists(resolveSafe(root, rel))
  }

  for (const asset of DEMO_TOUR_ASSETS) {
    await removeFileIfExists(resolveSafe(root, asset.path))
  }

  for (const dir of demoTourNestedDirs(DEMO_TOUR_ASSETS.map((asset) => asset.path))) {
    await removeDirIfEmpty(resolveSafe(root, dir))
  }
  await removeDirIfEmpty(resolveSafe(root, DEMO_TOUR_DIR))

  invalidateNoteMetaCache(root)
  invalidateVaultTextSearchCache(root)
  return {
    notePaths,
    assetPaths: DEMO_TOUR_ASSETS.map((asset) => asset.path)
  }
}

export async function hasAssetsDir(root: string): Promise<boolean> {
  for (const dirName of ATTACHMENTS_DIRS) {
    try {
      const stat = await fs.stat(path.join(root, dirName))
      if (stat.isDirectory()) return true
    } catch {
      /* ignore */
    }
  }
  return false
}

export async function listAssets(root: string): Promise<AssetMeta[]> {
  const out: AssetMeta[] = []
  const walk = async (dirAbs: string, dirReal: string, ancestors: Set<string>): Promise<void> => {
    let entries: Dirent[]
    try {
      entries = await fs.readdir(dirAbs, { withFileTypes: true })
    } catch {
      return
    }
    for (const [index, entry] of entries.entries()) {
      if (entry.name.startsWith('.')) continue
      const full = path.join(dirAbs, entry.name)
      const childReal = await resolveDirDescent(full, entry, dirReal, ancestors)
      if (childReal !== null) {
        if (dirAbs === root && entry.name === INTERNAL_VAULT_DIR) continue
        // A `<Name>.base` database folder isn't an asset container — its
        // data.csv/schema.json/record notes never appear in the assets list.
        if (isFormDirName(entry.name)) continue
        ancestors.add(childReal)
        await walk(full, childReal, ancestors)
        ancestors.delete(childReal)
        continue
      }
      if (!entry.isFile() && !entry.isSymbolicLink()) continue
      if (isAtomicWriteTempPath(entry.name)) continue
      if (entry.name.toLowerCase().endsWith('.md')) continue
      // Excalidraw drawings are a first-class file type (listed with notes), not
      // a generic attachment.
      if (isExcalidrawPath(entry.name)) continue
      // Legacy co-located sidecar/.bak (pre-migration) — not a user asset.
      if (isDatabaseInternalPath(entry.name)) continue
      let stat
      try {
        stat = await fs.stat(full)
      } catch {
        continue
      }
      // A link to a file is an attachment like any other: zen-asset serves it,
      // and an embed of a file missing from this list says the file is not on
      // this device. A broken link, or one to anything but a file, is not one.
      if (!stat.isFile()) continue
      const rel = toPosix(path.relative(root, full))
      out.push({
        path: rel,
        name: path.basename(full),
        kind: classifyImportedAsset(entry.name),
        siblingOrder: index,
        size: stat.size,
        updatedAt: stat.mtimeMs
      })
    }
  }

  const rootReal = await realpathOrResolve(root)
  await walk(root, rootReal, new Set([rootReal]))
  out.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
  return out
}

/* ---------- Notes ---------------------------------------------------- */

/**
 * Move a note to a different folder / subfolder. Renames on disk
 * (preserving the filename, appending a numeric suffix if there's a
 * collision), then re-reads meta for the new location.
 */
export async function moveNote(
  root: string,
  oldRel: string,
  targetFolder: NoteFolder,
  targetSubpath: string
): Promise<NoteMeta> {
  const oldAbs = resolveSafe(root, oldRel)
  const filename = path.basename(oldAbs)
  const cleanSub = targetSubpath.replace(/^\/+|\/+$/g, '')
  const targetRoot = await folderRoot(root, targetFolder)
  const destDir = cleanSub ? resolveSafe(targetRoot, cleanSub) : targetRoot

  // No-op if the source already lives at the destination.
  if (path.dirname(oldAbs) === destDir) {
    const folder = await folderOf(root, oldAbs)
    if (!folder) throw new Error(`Note not in a known folder: ${oldRel}`)
    return await readMeta(root, oldAbs, folder)
  }

  const from = (await folderOf(root, oldAbs)) ?? 'inbox'
  await fs.mkdir(destDir, { recursive: true })
  const finalName = await uniqueFilename(destDir, filename)
  const destAbs = path.join(destDir, finalName)
  let meta!: NoteMeta
  await relocateNote(root, oldRel, destAbs, async () => {
    meta = await readMeta(root, destAbs, targetFolder)
  })
  invalidateNoteMetaCache(root, oldRel)
  invalidateNoteMetaCache(root, meta.path)
  invalidateVaultTextSearchCache(root)
  if (from === 'trash' || targetFolder === 'trash') {
    await updateTrashOrigins(root, (origins) => followMove(origins, toPosix(oldRel), from, meta.path, targetFolder))
  }
  return meta
}

export async function duplicateNote(root: string, rel: string): Promise<NoteMeta> {
  const abs = resolveSafe(root, rel)
  const folder = await folderOf(root, abs)
  if (!folder) throw new Error(`Note not in a known folder: ${rel}`)
  const dir = path.dirname(abs)
  const ext = path.extname(abs)
  const baseTitle = path.basename(abs, ext)
  const copyTitle = await uniqueTitle(dir, `${baseTitle} copy`)
  const destAbs = path.join(dir, `${copyTitle}${ext}`)
  const body = await fs.readFile(abs, 'utf8')
  await startNoteCreation(root, toPosix(path.relative(root, destAbs)))
  await removeAgentEditRecord(root, toPosix(path.relative(root, destAbs)))
  await fs.writeFile(destAbs, body, 'utf8')
  const meta = await readMeta(root, destAbs, folder)
  await copyNoteComments(root, rel, meta.path)
  invalidateNoteMetaCache(root, meta.path)
  invalidateVaultTextSearchCache(root)
  return meta
}

export async function importFiles(
  root: string,
  noteRelPath: string,
  sourcePaths: string[]
): Promise<ImportedAsset[]> {
  await fs.mkdir(root, { recursive: true })

  const imported: ImportedAsset[] = []
  // Dropped files land in the unified `assets/` folder, matching pasted images
  // (`importPastedImage`). They used to be copied to the vault root, which in
  // Vault Root mode dumped them right next to your notes and was inconsistent
  // with paste. (#377)
  const assetsDir = path.join(root, ASSETS_DIR)

  for (const sourcePath of sourcePaths) {
    const sourceAbs = path.resolve(sourcePath)
    const stat = await fs.stat(sourceAbs)
    if (!stat.isFile()) continue

    await fs.mkdir(assetsDir, { recursive: true })
    const finalName = await uniqueFilename(assetsDir, importedAssetFilename(sourceAbs))
    const destAbs = path.join(assetsDir, finalName)
    await fs.copyFile(sourceAbs, destAbs)

    const vaultRelPath = toPosix(path.relative(root, destAbs))
    const kind = classifyImportedAsset(finalName)
    imported.push({
      name: finalName,
      path: vaultRelPath,
      markdown: markdownForImportedAsset(vaultRelPath, finalName, kind),
      kind
    })
  }

  return imported
}

export async function importPastedImage(
  root: string,
  input: PastedImageInput,
  now = new Date()
): Promise<ImportedAsset> {
  const bytes = pastedImageBuffer(input.data)
  if (bytes.byteLength === 0) throw new Error('Clipboard image is empty.')

  // Pasted images land in the unified `assets/` folder.
  const assetsDir = path.join(root, ASSETS_DIR)
  await fs.mkdir(assetsDir, { recursive: true })
  const finalName = await uniqueFilename(assetsDir, pastedImageFilename(input, now))
  const destAbs = path.join(assetsDir, finalName)
  await fs.writeFile(destAbs, bytes)

  const vaultRelPath = toPosix(path.relative(root, destAbs))
  return {
    name: finalName,
    path: vaultRelPath,
    markdown: `![[${vaultRelPath}]]`,
    kind: 'image'
  }
}

/**
 * Returns the absolute path for a note, for use with `shell.showItemInFolder`
 * (Finder reveal). Path resolution is validated the same way as other
 * vault operations.
 */
export function absolutePath(root: string, rel: string): string {
  return resolveSafe(root, rel)
}

const WELCOME_NOTE = `# Welcome to ZenNotes

ZenNotes is a **file-based** markdown notes app made for focus and deep work. Every note is a plain \`.md\` file in your vault, yours to keep, sync, and version however you like.

## What you get

- **GitHub-flavored markdown**: tables, task lists, footnotes, strikethrough
- **Wiki links**: jump between notes with [[double brackets]]
- **Tags**: write a hashtag like \`#project\` in any note and it appears in the sidebar
- **Math**: inline like $e^{i\\pi}+1=0$ or as blocks
- **Callouts**: Obsidian-style \`> [!note]\` blocks
- **Mermaid diagrams**: code-fenced \`\`\`mermaid blocks render inline
- **Full-text search**: press \`Space s t\` in Vim mode, or run **Search Text in Vault** from the command palette

## Try it

- [ ] Write your first note
- [ ] Link to [[another note]]

> [!tip]
> Press the + button in the sidebar to create a new note. Your changes save automatically.

\`\`\`js
// Syntax-highlighted code blocks just work
function hello(name) {
  return \`Hello, \${name}!\`
}
\`\`\`

Enjoy the quiet.
`
