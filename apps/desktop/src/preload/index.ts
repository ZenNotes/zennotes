import { contextBridge, ipcRenderer, webUtils } from 'electron'
import path from 'node:path'
import appPackage from '../../package.json'
import type {
  ZenAppInfo,
  ZenBridge,
  ZenCapabilities,
  PdfFlashTarget,
  PdfViewLocation
} from '@zennotes/bridge-contract/bridge'
import type {
  CustomTemplateFile,
  WriteTemplateInput
} from '@zennotes/bridge-contract/templates'
import type { ClipApplyRequest, ClipNotice } from '@zennotes/bridge-contract/clip'
import type {
  UnsplashKeyCheck,
  UnsplashKeySaveResult,
  UnsplashKeyStatus,
  UnsplashSearchResult
} from '@zennotes/bridge-contract/unsplash'
import type {
  NotionImportProgress,
  NotionImportStatus,
  NotionImportTokenResult,
  NotionImportTree,
  LogseqImportScan,
  LogseqImportStartOptions,
  NotionTreeItem,
  ObsidianImportScan
} from '@zennotes/bridge-contract/notion-import'
import type {
  CloudAccountConnectResult,
  CloudAccountStatus,
  CloudBackupItemsPage,
  CloudBackupItemsQuery,
  CloudBackupNoteRestoreResult,
  CloudBackupRestoreResult,
  CloudBackupSchedule,
  CloudBackupSnapshot,
  CloudBackupSnapshotItem,
  CloudPublishedNote,
  CloudPublishedNoteResult,
  CloudPublishNoteInput,
  CloudServiceAccount,
  CloudSyncBootstrapConflict,
  CloudSyncBootstrapConflictDetails,
  CloudSyncBootstrapConflictResolution,
  CloudSyncPendingConflictDetails,
  CloudSyncPendingConflictResolution,
  CloudSyncRunSummary,
  CloudSyncWindowEvent,
  CloudSyncWindowHandlers,
  CloudSyncSettingsChoice,
  CloudSyncSettingsConflict,
  CloudSyncVault,
  CloudEncryptionRecoveryPrompt,
  CloudEncryptionSecretInput,
  CloudEncryptionStatus,
  CloudVaultLink
} from '@zennotes/bridge-contract/cloud-sync'
import type {
  ApplyWorkflowInput,
  ExportWorkflowInput,
  ImportedWorkflowFile,
  WorkflowFile,
  WorkflowRunReceipt,
  WorkflowRunSummary,
  WorkflowUndoResult,
  WriteWorkflowInput
} from '@zennotes/bridge-contract/workflows'
import { IPC } from '@shared/ipc'
import type { TaskReminder, TaskReminderTarget } from '@zennotes/bridge-contract/tasks'
import type { AppConfigPortable } from '@shared/app-config'
import type { ExternalUrlResult } from '@shared/application-links'
import type { CustomTheme } from '@shared/custom-themes'
import type { Override } from '@shared/overrides'
import type {
  CustomCodeLanguage,
  CustomCodeLanguageInstallInput,
  CustomCodeLanguageUpdateInput
} from '@shared/custom-code-languages'
import type {
  AppUpdateState,
  AssetMeta,
  CliInstallStatus,
  CliUpdateCheckRequest,
  CliUpdateState,
  CliInstallRequest,
  DeletedAsset,
  DirectoryBrowseResult,
  ExternalFileContent,
  ExternalFileLink,
  FolderEntry,
  FolderMoveStep,
  ImportedAsset,
  LinkMetadata,
  LocalVaultEntry,
  MoveExternalFileResult,
  ListNotesPageRequest,
  ListNotesPageResponse,
  NoteComment,
  NoteCommentInput,
  AgentEditRecord,
  AgentEditSummary,
  NoteContent,
  NoteFolder,
  NoteMeta,
  WriteNoteOptions,
  PastedImageInput,
  RaycastExtensionStatus,
  RemoteWorkspaceInfo,
  RemoteWorkspaceProfile,
  RemoteMirrorStatus,
  RemoteOfflineCopyState,
  RemoteHeaderInput,
  RemoteWorkspaceProfileInput,
  ServerCapabilities,
  ServerSessionStatus,
  VaultChangeEvent,
  VaultDemoTourResult,
  VaultInfo,
  VaultSettings,
  VaultTextSearchBackendPreference,
  VaultTextSearchCapabilities,
  VaultTextSearchMatch,
  VaultTextSearchToolPaths,
  TraySyncStatus
} from '@shared/ipc'
import type { VaultTask } from '@shared/tasks'
import type {
  DatabaseDoc,
  DatabaseSeed,
  DatabaseSidecar,
  DatabaseSummary,
  DbRow
} from '@shared/databases'
import type {
  McpClientId,
  McpClientStatus,
  McpInstructionsPayload,
  McpServerRuntime,
  McpServerTokenState
} from '@shared/mcp-clients'
import type {
  AgentSkillsClientId,
  AgentSkillsExportResult,
  AgentSkillsStatus
} from '@shared/agent-skills-clients'

const DESKTOP_CAPABILITIES: ZenCapabilities = {
  supportsHarper: true,
  supportsUpdater: true,
  supportsNativeMenus: true,
  supportsFloatingWindows: true,
  supportsLocalFilesystemPickers: true,
  supportsRemoteWorkspace: true,
  supportsRemoteHeaders: true,
  supportsCloudSync: true,
  supportsImport: true,
  // CLI install is supported on macOS and Linux via /usr/local/bin or
  // ~/.local/bin symlinks. Windows uses a different model (PATH munging)
  // and is gated to a follow-up.
  // Windows since 2.97.0 (#1141): zn.exe in the app's cli\bin, on the user PATH.
  supportsCliInstall:
    process.platform === 'darwin' || process.platform === 'linux' || process.platform === 'win32',
  supportsCustomTemplates: true,
  supportsTemplateFolder: true,
  supportsOneLineFolder: true,
  supportsFolderMove: true,
  supportsCustomCodeLanguages: true,
  supportsWorkflows: true,
  supportsUndoFile: true,
  supportsAgentEditReview: true,
  supportsEncryptedBackupArchive: true
}

const DESKTOP_APP_INFO: ZenAppInfo = {
  name: appPackage.name,
  productName: appPackage.productName,
  version: appPackage.version,
  description: appPackage.description,
  homepage: appPackage.homepage,
  runtime: 'desktop',
  hostKind: 'desktop',
  arch: process.arch,
  engine: `Electron ${process.versions.electron} (Chromium ${process.versions.chrome}, Node ${process.versions.node})`
}

// The OS version and install format live in main (os-release, resourcesPath,
// app.isPackaged). Fetched once, on the first getAppInfo() call, so the many
// `getAppInfo().runtime` checks at boot do not each pay for a sync IPC (#814).
let installInfo: Pick<ZenAppInfo, 'os' | 'install'> | null = null
function getInstallInfo(): Pick<ZenAppInfo, 'os' | 'install'> {
  if (installInfo) return installInfo
  try {
    const result = ipcRenderer.sendSync(IPC.APP_INSTALL_INFO_SYNC) as {
      os: string
      install: string
    } | null
    installInfo = result ? { os: result.os, install: result.install } : {}
  } catch {
    installInfo = {}
  }
  return installInfo
}

let remoteWorkspaceInfo: RemoteWorkspaceInfo | null = null
const LIST_NOTES_STREAM_CHUNK_SIZE = 250

async function refreshRemoteWorkspaceInfo(): Promise<RemoteWorkspaceInfo | null> {
  try {
    remoteWorkspaceInfo = await ipcRenderer.invoke(IPC.WORKSPACE_GET_INFO)
  } catch {
    remoteWorkspaceInfo = null
  }
  return remoteWorkspaceInfo
}

void refreshRemoteWorkspaceInfo()

function yieldRendererTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

async function listNotesStreamed(): Promise<NoteMeta[]> {
  const requestId = `${Date.now()}-${Math.random().toString(16).slice(2)}`
  const notes: NoteMeta[] = []
  let offset = 0

  for (;;) {
    const page = (await ipcRenderer.invoke(IPC.VAULT_LIST_NOTES_STREAM, {
      requestId,
      offset,
      chunkSize: LIST_NOTES_STREAM_CHUNK_SIZE
    })) as ListNotesPageResponse
    if (Array.isArray(page.notes) && page.notes.length > 0) {
      notes.push(...page.notes)
    }
    if (page.done) return notes
    offset = page.nextOffset
    await yieldRendererTask()
  }
}

function stripQueryAndHash(value: string): string {
  const hashIdx = value.indexOf('#')
  const queryIdx = value.indexOf('?')
  const cutIdx =
    hashIdx === -1
      ? queryIdx
      : queryIdx === -1
        ? hashIdx
        : Math.min(hashIdx, queryIdx)
  return cutIdx === -1 ? value : value.slice(0, cutIdx)
}

function decodeHrefPath(value: string): string {
  const cleaned = stripQueryAndHash(value)
  try {
    return decodeURIComponent(cleaned)
  } catch {
    return cleaned
  }
}

function resolveVaultRelativeAssetPath(notePath: string, href: string): string | null {
  const trimmed = href.trim()
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) return null
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed)) return null

  const normalizedNotePath = notePath.split(path.sep).join('/')
  const noteDir = path.posix.dirname(normalizedNotePath)
  const decodedHref = decodeHrefPath(trimmed)
  const relativeTarget = decodedHref.startsWith('/')
    ? decodedHref.replace(/^\/+/, '')
    : path.posix.normalize(path.posix.join(noteDir === '.' ? '' : noteDir, decodedHref))
  if (relativeTarget === '..' || relativeTarget.startsWith('../')) return null
  return relativeTarget
}

function remoteAssetUrl(assetPath: string): string | null {
  if (remoteWorkspaceInfo?.mode !== 'remote' || !remoteWorkspaceInfo.baseUrl) return null
  const trimmed = assetPath.trim()
  if (!trimmed) return null
  return `zen-asset://remote?baseUrl=${encodeURIComponent(
    remoteWorkspaceInfo.baseUrl.replace(/\/+$/, '')
  )}&path=${encodeURIComponent(trimmed)}`
}

const api: ZenBridge = {
  getCapabilities: (): ZenCapabilities => DESKTOP_CAPABILITIES,
  getAppInfo: (): ZenAppInfo => ({ ...DESKTOP_APP_INFO, ...getInstallInfo() }),
  platform: (): Promise<NodeJS.Platform> => ipcRenderer.invoke(IPC.APP_PLATFORM),
  platformSync: (): NodeJS.Platform => process.platform,
  listSystemFonts: (): Promise<string[]> => ipcRenderer.invoke(IPC.APP_LIST_FONTS),
  getAppIconDataUrl: (): Promise<string | null> => ipcRenderer.invoke(IPC.APP_ICON_DATA_URL),
  zoomInApp: (): Promise<number> => ipcRenderer.invoke(IPC.APP_ZOOM_IN),
  zoomOutApp: (): Promise<number> => ipcRenderer.invoke(IPC.APP_ZOOM_OUT),
  resetAppZoom: (): Promise<number> => ipcRenderer.invoke(IPC.APP_ZOOM_RESET),
  getAppUpdateState: (): Promise<AppUpdateState> => ipcRenderer.invoke(IPC.APP_UPDATER_GET_STATE),
  checkForAppUpdates: (): Promise<AppUpdateState> => ipcRenderer.invoke(IPC.APP_UPDATER_CHECK),
  sendUsageCount: (event: 'install' | 'update'): Promise<void> => ipcRenderer.invoke(IPC.APP_USAGE_COUNT, event),
  obsidianImportStatus: (): Promise<{ running: boolean; progress: NotionImportProgress | null }> =>
    ipcRenderer.invoke(IPC.OBSIDIAN_IMPORT_STATUS),
  obsidianImportPick: (): Promise<ObsidianImportScan | null> => ipcRenderer.invoke(IPC.OBSIDIAN_IMPORT_PICK),
  obsidianImportStart: (options: { includeTasks: boolean; excluded: string[] }): Promise<void> =>
    ipcRenderer.invoke(IPC.OBSIDIAN_IMPORT_START, options),
  obsidianImportStop: (): Promise<void> => ipcRenderer.invoke(IPC.OBSIDIAN_IMPORT_STOP),
  obsidianImportDismiss: (): Promise<void> => ipcRenderer.invoke(IPC.OBSIDIAN_IMPORT_DISMISS),
  onObsidianImportProgress: (cb: (progress: NotionImportProgress) => void): (() => void) => {
    const listener = (_: unknown, progress: NotionImportProgress): void => cb(progress)
    ipcRenderer.on(IPC.OBSIDIAN_IMPORT_ON_PROGRESS, listener)
    return () => ipcRenderer.removeListener(IPC.OBSIDIAN_IMPORT_ON_PROGRESS, listener)
  },
  logseqImportStatus: (): Promise<{ running: boolean; progress: NotionImportProgress | null }> =>
    ipcRenderer.invoke(IPC.LOGSEQ_IMPORT_STATUS),
  logseqImportPick: (): Promise<LogseqImportScan | null> => ipcRenderer.invoke(IPC.LOGSEQ_IMPORT_PICK),
  logseqImportStart: (options: LogseqImportStartOptions): Promise<void> =>
    ipcRenderer.invoke(IPC.LOGSEQ_IMPORT_START, options),
  logseqImportStop: (): Promise<void> => ipcRenderer.invoke(IPC.LOGSEQ_IMPORT_STOP),
  logseqImportDismiss: (): Promise<void> => ipcRenderer.invoke(IPC.LOGSEQ_IMPORT_DISMISS),
  onLogseqImportProgress: (cb: (progress: NotionImportProgress) => void): (() => void) => {
    const listener = (_: unknown, progress: NotionImportProgress): void => cb(progress)
    ipcRenderer.on(IPC.LOGSEQ_IMPORT_ON_PROGRESS, listener)
    return () => ipcRenderer.removeListener(IPC.LOGSEQ_IMPORT_ON_PROGRESS, listener)
  },
  notionImportStatus: (): Promise<NotionImportStatus> => ipcRenderer.invoke(IPC.NOTION_IMPORT_STATUS),
  notionImportSaveToken: (token: string): Promise<NotionImportTokenResult> =>
    ipcRenderer.invoke(IPC.NOTION_IMPORT_SAVE_TOKEN, token),
  notionImportSignIn: (): Promise<void> => ipcRenderer.invoke(IPC.NOTION_IMPORT_SIGN_IN),
  notionImportCancelSignIn: (): Promise<void> => ipcRenderer.invoke(IPC.NOTION_IMPORT_CANCEL_SIGN_IN),
  notionImportSignOut: (): Promise<void> => ipcRenderer.invoke(IPC.NOTION_IMPORT_SIGN_OUT),
  notionImportTree: (): Promise<NotionImportTree> => ipcRenderer.invoke(IPC.NOTION_IMPORT_TREE),
  notionImportTreeChildren: (pageId: string): Promise<NotionTreeItem[]> =>
    ipcRenderer.invoke(IPC.NOTION_IMPORT_TREE_CHILDREN, pageId),
  notionImportStart: (options: { includeTasks: boolean; excluded: string[] }): Promise<void> =>
    ipcRenderer.invoke(IPC.NOTION_IMPORT_START, options),
  notionImportStop: (): Promise<void> => ipcRenderer.invoke(IPC.NOTION_IMPORT_STOP),
  notionImportDiscard: (): Promise<void> => ipcRenderer.invoke(IPC.NOTION_IMPORT_DISCARD),
  onNotionImportProgress: (cb: (progress: NotionImportProgress) => void): (() => void) => {
    const listener = (_: unknown, progress: NotionImportProgress): void => cb(progress)
    ipcRenderer.on(IPC.NOTION_IMPORT_ON_PROGRESS, listener)
    return () => ipcRenderer.removeListener(IPC.NOTION_IMPORT_ON_PROGRESS, listener)
  },
  searchUnsplash: (query: string, page: number): Promise<UnsplashSearchResult> =>
    ipcRenderer.invoke(IPC.UNSPLASH_SEARCH, query, page),
  trackUnsplashDownload: (downloadLocation: string): Promise<void> =>
    ipcRenderer.invoke(IPC.UNSPLASH_TRACK_DOWNLOAD, downloadLocation),
  getUnsplashKeyStatus: (): Promise<UnsplashKeyStatus> => ipcRenderer.invoke(IPC.UNSPLASH_KEY_STATUS),
  saveUnsplashKey: (key: string): Promise<UnsplashKeySaveResult> => ipcRenderer.invoke(IPC.UNSPLASH_KEY_SAVE, key),
  testUnsplashKey: (): Promise<UnsplashKeyCheck> => ipcRenderer.invoke(IPC.UNSPLASH_KEY_TEST),
  clearUnsplashKey: (): Promise<void> => ipcRenderer.invoke(IPC.UNSPLASH_KEY_CLEAR),
  checkForAppUpdatesWithUi: (): Promise<void> =>
    ipcRenderer.invoke(IPC.APP_UPDATER_CHECK_WITH_UI),
  downloadAppUpdate: (): Promise<AppUpdateState> => ipcRenderer.invoke(IPC.APP_UPDATER_DOWNLOAD),
  installAppUpdate: (): Promise<void> => ipcRenderer.invoke(IPC.APP_UPDATER_INSTALL),
  getCloudAccountStatus: (): Promise<CloudAccountStatus> =>
    ipcRenderer.invoke(IPC.CLOUD_ACCOUNT_GET),
  connectCloudAccount: (baseUrl?: string): Promise<CloudAccountConnectResult> =>
    ipcRenderer.invoke(IPC.CLOUD_ACCOUNT_CONNECT, baseUrl),
  logoutCloudAccount: (): Promise<CloudAccountStatus> =>
    ipcRenderer.invoke(IPC.CLOUD_ACCOUNT_LOGOUT),
  onCloudAccountChange: (cb: (status: CloudAccountStatus) => void): (() => void) => {
    const listener = (_: unknown, status: CloudAccountStatus): void => cb(status)
    ipcRenderer.on(IPC.CLOUD_ACCOUNT_ON_CHANGE, listener)
    return () => ipcRenderer.removeListener(IPC.CLOUD_ACCOUNT_ON_CHANGE, listener)
  },
  getCloudServiceAccount: (): Promise<CloudServiceAccount> =>
    ipcRenderer.invoke(IPC.CLOUD_SERVICE_ACCOUNT_GET),
  listCloudPublishedNotes: (): Promise<CloudPublishedNote[]> =>
    ipcRenderer.invoke(IPC.CLOUD_PUBLISHED_NOTES_LIST),
  publishCloudNote: (input: CloudPublishNoteInput): Promise<CloudPublishedNoteResult> =>
    ipcRenderer.invoke(IPC.CLOUD_PUBLISHED_NOTE_CREATE, input),
  updateCloudPublishedNote: (
    shareId: number,
    input: CloudPublishNoteInput
  ): Promise<CloudPublishedNoteResult> =>
    ipcRenderer.invoke(IPC.CLOUD_PUBLISHED_NOTE_UPDATE, shareId, input),
  unpublishCloudNote: (shareId: number): Promise<void> =>
    ipcRenderer.invoke(IPC.CLOUD_PUBLISHED_NOTE_DELETE, shareId),
  listCloudVaults: (): Promise<CloudSyncVault[]> => ipcRenderer.invoke(IPC.CLOUD_VAULTS_LIST),
  getCloudVaultLink: (): Promise<CloudVaultLink | null> =>
    ipcRenderer.invoke(IPC.CLOUD_VAULT_LINK_GET),
  linkCloudVault: (vaultId: string): Promise<CloudVaultLink> =>
    ipcRenderer.invoke(IPC.CLOUD_VAULT_LINK_SET, vaultId),
  createAndLinkCloudVault: (name: string, options?: { encrypted?: boolean }): Promise<CloudVaultLink> =>
    ipcRenderer.invoke(IPC.CLOUD_VAULT_LINK_CREATE, name, options),
  getCloudEncryptionStatus: (): Promise<CloudEncryptionStatus> =>
    ipcRenderer.invoke(IPC.CLOUD_ENCRYPTION_STATUS),
  prepareCloudEncryptionSetup: (passphrase: string): Promise<CloudEncryptionRecoveryPrompt> =>
    ipcRenderer.invoke(IPC.CLOUD_ENCRYPTION_SETUP_PREPARE, passphrase),
  finishCloudEncryptionSetup: (setupId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.CLOUD_ENCRYPTION_SETUP_FINISH, setupId),
  unlockCloudEncryption: (secret: CloudEncryptionSecretInput): Promise<void> =>
    ipcRenderer.invoke(IPC.CLOUD_ENCRYPTION_UNLOCK, secret),
  changeCloudEncryptionPassphrase: (current: CloudEncryptionSecretInput, next: string): Promise<void> =>
    ipcRenderer.invoke(IPC.CLOUD_ENCRYPTION_PASSPHRASE_CHANGE, current, next),
  prepareNewCloudRecoveryKey: (current: CloudEncryptionSecretInput): Promise<CloudEncryptionRecoveryPrompt> =>
    ipcRenderer.invoke(IPC.CLOUD_ENCRYPTION_RECOVERY_PREPARE, current),
  finishNewCloudRecoveryKey: (setupId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.CLOUD_ENCRYPTION_RECOVERY_FINISH, setupId),
  lockCloudEncryption: (): Promise<void> => ipcRenderer.invoke(IPC.CLOUD_ENCRYPTION_LOCK),
  encryptCloudVault: (): Promise<CloudVaultLink> => ipcRenderer.invoke(IPC.CLOUD_VAULT_ENCRYPT),
  unlinkCloudVault: (): Promise<void> => ipcRenderer.invoke(IPC.CLOUD_VAULT_LINK_DELETE),
  deleteCloudVault: (): Promise<void> => ipcRenderer.invoke(IPC.CLOUD_VAULT_DELETE),
  syncCloudVault: (): Promise<CloudSyncRunSummary> => ipcRenderer.invoke(IPC.CLOUD_VAULT_SYNC),
  hasCloudVaultChanges: (): Promise<boolean> => ipcRenderer.invoke(IPC.CLOUD_VAULT_HAS_CHANGES),
  onCloudSyncWindow: (handlers: CloudSyncWindowHandlers): (() => void) => {
    const active = new Set<string>()
    const listener = (_event: Electron.IpcRendererEvent, event: CloudSyncWindowEvent): void => {
      if (event.phase === 'finished') {
        if (active.delete(event.requestId)) handlers.finished(event.summary, event.error)
        return
      }
      active.add(event.requestId)
      void Promise.resolve().then(() => handlers.prepare()).then(
        () => ipcRenderer.send(IPC.CLOUD_VAULT_SYNC_WINDOW_ACK, event.requestId, null),
        () => ipcRenderer.send(IPC.CLOUD_VAULT_SYNC_WINDOW_ACK, event.requestId,
          'A review draft could not be saved in another window. Sync paused; try again.')
      )
    }
    ipcRenderer.on(IPC.CLOUD_VAULT_SYNC_WINDOW, listener)
    return () => {
      for (const requestId of active) {
        ipcRenderer.send(IPC.CLOUD_VAULT_SYNC_WINDOW_ACK, requestId, 'A ZenNotes window opened or closed while sync was starting. Choose Sync now to try again.')
      }
      active.clear()
      ipcRenderer.removeListener(IPC.CLOUD_VAULT_SYNC_WINDOW, listener)
    }
  },
  getCloudBootstrapConflict: (
    conflict: CloudSyncBootstrapConflict
  ): Promise<CloudSyncBootstrapConflictDetails> =>
    ipcRenderer.invoke(IPC.CLOUD_VAULT_BOOTSTRAP_CONFLICT_GET, conflict),
  resolveCloudBootstrapConflict: (
    resolution: CloudSyncBootstrapConflictResolution
  ): Promise<void> =>
    ipcRenderer.invoke(IPC.CLOUD_VAULT_BOOTSTRAP_CONFLICT_RESOLVE, resolution),
  getCloudConflict: (conflictId: string, reviewId?: string): Promise<CloudSyncPendingConflictDetails> =>
    ipcRenderer.invoke(IPC.CLOUD_VAULT_CONFLICT_GET, conflictId, reviewId),
  releaseCloudConflictReview: (conflictId: string, reviewId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.CLOUD_VAULT_CONFLICT_REVIEW_RELEASE, conflictId, reviewId),
  saveCloudConflictDraft: (conflictId: string, draftText: string | null): Promise<void> =>
    ipcRenderer.invoke(IPC.CLOUD_VAULT_CONFLICT_DRAFT_SAVE, conflictId, draftText),
  resolveCloudConflict: (resolution: CloudSyncPendingConflictResolution): Promise<void> =>
    ipcRenderer.invoke(IPC.CLOUD_VAULT_CONFLICT_RESOLVE, resolution),
  getCloudSettingsConflict: (): Promise<CloudSyncSettingsConflict | null> =>
    ipcRenderer.invoke(IPC.CLOUD_VAULT_SETTINGS_CONFLICT_GET),
  resolveCloudSettingsConflict: (choice: CloudSyncSettingsChoice): Promise<void> =>
    ipcRenderer.invoke(IPC.CLOUD_VAULT_SETTINGS_CONFLICT_RESOLVE, choice),
  listCloudBackups: (): Promise<CloudBackupSnapshot[]> =>
    ipcRenderer.invoke(IPC.CLOUD_BACKUPS_LIST),
  getCloudBackupSchedule: (): Promise<CloudBackupSchedule> =>
    ipcRenderer.invoke(IPC.CLOUD_BACKUP_SCHEDULE_GET),
  updateCloudBackupSchedule: (enabled: boolean): Promise<CloudBackupSchedule> =>
    ipcRenderer.invoke(IPC.CLOUD_BACKUP_SCHEDULE_UPDATE, enabled),
  listCloudBackupItems: (backupId: string): Promise<CloudBackupSnapshotItem[]> =>
    ipcRenderer.invoke(IPC.CLOUD_BACKUP_ITEMS_LIST, backupId),
  listCloudBackupItemsPage: (
    backupId: string,
    query: CloudBackupItemsQuery
  ): Promise<CloudBackupItemsPage> =>
    ipcRenderer.invoke(IPC.CLOUD_BACKUP_ITEMS_PAGE, backupId, query),
  createCloudBackup: (label?: string): Promise<CloudBackupSnapshot> =>
    ipcRenderer.invoke(IPC.CLOUD_BACKUP_CREATE, label),
  downloadCloudBackup: (backupId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.CLOUD_BACKUP_DOWNLOAD, backupId),
  deleteCloudBackup: (backupId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.CLOUD_BACKUP_DELETE, backupId),
  restoreCloudBackup: (backupId: string): Promise<CloudBackupRestoreResult> =>
    ipcRenderer.invoke(IPC.CLOUD_BACKUP_RESTORE, backupId),
  restoreCloudBackupNote: (
    backupId: string,
    snapshotItemId: number,
  ): Promise<CloudBackupNoteRestoreResult> =>
    ipcRenderer.invoke(IPC.CLOUD_BACKUP_NOTE_RESTORE, backupId, snapshotItemId),
  getServerCapabilities: async (): Promise<ServerCapabilities | null> =>
    (await refreshRemoteWorkspaceInfo())?.capabilities ?? null,
  getServerSession: async (): Promise<ServerSessionStatus> => ({
    authenticated: true,
    authRequired: false,
    supportsSessionLogin: false
  }),
  loginServerSession: async (): Promise<ServerSessionStatus> => ({
    authenticated: true,
    authRequired: false,
    supportsSessionLogin: false
  }),
  logoutServerSession: async (): Promise<ServerSessionStatus> => ({
    authenticated: true,
    authRequired: false,
    supportsSessionLogin: false
  }),
  getRemoteWorkspaceInfo: async (): Promise<RemoteWorkspaceInfo | null> =>
    await refreshRemoteWorkspaceInfo(),
  connectRemoteWorkspace: async (
    baseUrl: string,
    authToken?: string | null,
    headers?: RemoteHeaderInput[] | null
  ): Promise<{ vault: VaultInfo | null; capabilities: ServerCapabilities }> => {
    const result = await ipcRenderer.invoke(
      IPC.WORKSPACE_CONNECT_REMOTE,
      baseUrl,
      authToken ?? null,
      headers ?? null
    )
    await refreshRemoteWorkspaceInfo()
    return result
  },
  disconnectRemoteWorkspace: async (): Promise<VaultInfo | null> => {
    const result = await ipcRenderer.invoke(IPC.WORKSPACE_DISCONNECT_REMOTE)
    await refreshRemoteWorkspaceInfo()
    return result
  },
  retryWorkspaceBoot: async (): Promise<VaultInfo | null> => {
    const result = await ipcRenderer.invoke(IPC.WORKSPACE_RETRY_BOOT)
    await refreshRemoteWorkspaceInfo()
    return result
  },
  listRemoteWorkspaceProfiles: async (): Promise<RemoteWorkspaceProfile[]> =>
    ipcRenderer.invoke(IPC.WORKSPACE_LIST_REMOTE_PROFILES),
  saveRemoteWorkspaceProfile: async (
    input: RemoteWorkspaceProfileInput
  ): Promise<RemoteWorkspaceProfile> => {
    const result = await ipcRenderer.invoke(IPC.WORKSPACE_SAVE_REMOTE_PROFILE, input)
    await refreshRemoteWorkspaceInfo()
    return result
  },
  deleteRemoteWorkspaceProfile: async (id: string): Promise<void> => {
    await ipcRenderer.invoke(IPC.WORKSPACE_DELETE_REMOTE_PROFILE, id)
    await refreshRemoteWorkspaceInfo()
  },
  connectRemoteWorkspaceProfile: async (
    id: string
  ): Promise<{ vault: VaultInfo | null; capabilities: ServerCapabilities }> => {
    const result = await ipcRenderer.invoke(IPC.WORKSPACE_CONNECT_REMOTE_PROFILE, id)
    await refreshRemoteWorkspaceInfo()
    return result
  },
  getRemoteMirrorStatus: (): Promise<RemoteMirrorStatus | null> =>
    ipcRenderer.invoke(IPC.REMOTE_MIRROR_STATUS),
  getRemoteOfflineCopy: (profileId: string): Promise<RemoteOfflineCopyState> =>
    ipcRenderer.invoke(IPC.REMOTE_MIRROR_OFFLINE_COPY_GET, profileId),
  setRemoteOfflineCopy: (
    profileId: string,
    enabled: boolean,
    options?: { discardUnsynced?: boolean }
  ): Promise<RemoteOfflineCopyState> =>
    ipcRenderer.invoke(IPC.REMOTE_MIRROR_OFFLINE_COPY_SET, profileId, enabled, options ?? {}),
  openRemoteMirrorOnline: (): Promise<string | null> =>
    ipcRenderer.invoke(IPC.REMOTE_MIRROR_OPEN_ONLINE),
  setRemoteMirrorPaused: (paused: boolean): Promise<RemoteMirrorStatus | null> =>
    ipcRenderer.invoke(IPC.REMOTE_MIRROR_PAUSE, paused),
  onRemoteMirrorChange: (cb: (event: { remote: boolean; removed?: boolean }) => void): (() => void) => {
    const listener = (_: unknown, event: { remote: boolean; removed?: boolean }): void => cb(event)
    ipcRenderer.on(IPC.REMOTE_MIRROR_ON_CHANGE, listener)
    return () => ipcRenderer.removeListener(IPC.REMOTE_MIRROR_ON_CHANGE, listener)
  },

  getCurrentVault: async (): Promise<VaultInfo | null> => {
    const vault = await ipcRenderer.invoke(IPC.VAULT_GET_CURRENT)
    await refreshRemoteWorkspaceInfo()
    return vault
  },
  listLocalVaults: async (): Promise<LocalVaultEntry[]> => {
    return await ipcRenderer.invoke(IPC.VAULT_LIST_LOCAL)
  },
  openLocalVault: async (root: string): Promise<VaultInfo | null> => {
    const vault = await ipcRenderer.invoke(IPC.VAULT_OPEN_LOCAL, root)
    await refreshRemoteWorkspaceInfo()
    return vault
  },
  closeVault: async (): Promise<VaultInfo | null> => {
    const vault = await ipcRenderer.invoke(IPC.VAULT_CLOSE)
    await refreshRemoteWorkspaceInfo()
    return vault
  },
  pickVault: async (): Promise<VaultInfo | null> => {
    const vault = await ipcRenderer.invoke(IPC.VAULT_PICK)
    await refreshRemoteWorkspaceInfo()
    return vault
  },
  selectVaultPath: async (targetPath: string): Promise<VaultInfo> => {
    const vault = await ipcRenderer.invoke(IPC.VAULT_SELECT_PATH, targetPath)
    await refreshRemoteWorkspaceInfo()
    return vault
  },
  browseServerDirectories: async (targetPath = ''): Promise<DirectoryBrowseResult> => {
    return await ipcRenderer.invoke(IPC.VAULT_BROWSE_SERVER_DIRECTORIES, targetPath)
  },
  getVaultSettings: (): Promise<VaultSettings> => ipcRenderer.invoke(IPC.VAULT_GET_SETTINGS),
  setVaultSettings: (next: VaultSettings): Promise<VaultSettings> =>
    ipcRenderer.invoke(IPC.VAULT_SET_SETTINGS, next),
  readWorkspaceState: (): Promise<string | null> =>
    ipcRenderer.invoke(IPC.WORKSPACE_STATE_READ),
  writeWorkspaceState: (json: string): Promise<void> =>
    ipcRenderer.invoke(IPC.WORKSPACE_STATE_WRITE, json),
  readNoteUndoHistory: (path: string): Promise<string | null> =>
    ipcRenderer.invoke(IPC.UNDO_HISTORY_READ, path),
  writeNoteUndoHistory: (path: string, json: string | null): Promise<void> =>
    ipcRenderer.invoke(IPC.UNDO_HISTORY_WRITE, path, json),
  clearNoteUndoHistories: (): Promise<void> => ipcRenderer.invoke(IPC.UNDO_HISTORY_CLEAR),
  rootContentHiddenByInboxMode: (): Promise<boolean> =>
    ipcRenderer.invoke(IPC.VAULT_ROOT_CONTENT_HIDDEN),

  listNotes: (): Promise<NoteMeta[]> => listNotesStreamed(),
  listNotesPage: (request: ListNotesPageRequest): Promise<ListNotesPageResponse> =>
    ipcRenderer.invoke(IPC.VAULT_LIST_NOTES_STREAM, request),
  listFolders: (): Promise<FolderEntry[]> => ipcRenderer.invoke(IPC.VAULT_LIST_FOLDERS),
  listAssets: (): Promise<AssetMeta[]> => ipcRenderer.invoke(IPC.VAULT_LIST_ASSETS),
  hasAssetsDir: (): Promise<boolean> => ipcRenderer.invoke(IPC.VAULT_HAS_ASSETS_DIR),
  generateDemoTour: (): Promise<VaultDemoTourResult> =>
    ipcRenderer.invoke(IPC.VAULT_GENERATE_DEMO_TOUR),
  removeDemoTour: (): Promise<VaultDemoTourResult> =>
    ipcRenderer.invoke(IPC.VAULT_REMOVE_DEMO_TOUR),
  listWorkflows: (): Promise<WorkflowFile[]> => ipcRenderer.invoke(IPC.VAULT_LIST_WORKFLOWS),
  writeWorkflow: (input: WriteWorkflowInput): Promise<WorkflowFile> =>
    ipcRenderer.invoke(IPC.VAULT_WRITE_WORKFLOW, input),
  deleteWorkflow: (sourcePath: string): Promise<void> =>
    ipcRenderer.invoke(IPC.VAULT_DELETE_WORKFLOW, sourcePath),
  // Sharing, both directions. A workflow is a plain `.md` file, so export is a
  // save dialog over the bytes already on disk and import is an open dialog
  // that READS one. Nothing here parses, and nothing here writes into the
  // vault: an imported file goes through the review and then `writeWorkflow`.
  exportWorkflow: (input: ExportWorkflowInput): Promise<string | null> =>
    ipcRenderer.invoke(IPC.VAULT_EXPORT_WORKFLOW, input),
  importWorkflowFile: (): Promise<ImportedWorkflowFile | null> =>
    ipcRenderer.invoke(IPC.VAULT_IMPORT_WORKFLOW_FILE),
  // Planning happens in the renderer and writes nothing; this is the separate,
  // explicit call that applies what the dry run showed.
  applyWorkflow: (input: ApplyWorkflowInput): Promise<WorkflowRunReceipt> =>
    ipcRenderer.invoke(IPC.VAULT_APPLY_WORKFLOW, input),
  undoWorkflowRun: (runId: string): Promise<WorkflowUndoResult> =>
    ipcRenderer.invoke(IPC.VAULT_UNDO_WORKFLOW_RUN, runId),
  listWorkflowRuns: (): Promise<WorkflowRunSummary[]> =>
    ipcRenderer.invoke(IPC.VAULT_LIST_WORKFLOW_RUNS),
  deleteWorkflowRuns: (workflowId: string): Promise<number> =>
    ipcRenderer.invoke(IPC.VAULT_DELETE_WORKFLOW_RUNS, workflowId),
  listTemplates: (): Promise<CustomTemplateFile[]> =>
    ipcRenderer.invoke(IPC.VAULT_LIST_TEMPLATES),
  readTemplate: (sourcePath: string): Promise<string> =>
    ipcRenderer.invoke(IPC.VAULT_READ_TEMPLATE, sourcePath),
  writeTemplate: (input: WriteTemplateInput): Promise<CustomTemplateFile> =>
    ipcRenderer.invoke(IPC.VAULT_WRITE_TEMPLATE, input),
  deleteTemplate: (sourcePath: string): Promise<void> =>
    ipcRenderer.invoke(IPC.VAULT_DELETE_TEMPLATE, sourcePath),
  getVaultTextSearchCapabilities: (
    paths: VaultTextSearchToolPaths = {}
  ): Promise<VaultTextSearchCapabilities> =>
    ipcRenderer.invoke(IPC.VAULT_TEXT_SEARCH_CAPABILITIES, paths),
  searchVaultText: (
    query: string,
    backend: VaultTextSearchBackendPreference = 'auto',
    paths: VaultTextSearchToolPaths = {}
  ): Promise<VaultTextSearchMatch[]> =>
    ipcRenderer.invoke(IPC.VAULT_SEARCH_TEXT, query, backend, paths),
  readNote: (relPath: string): Promise<NoteContent> => ipcRenderer.invoke(IPC.VAULT_READ_NOTE, relPath),
  readNoteComments: (relPath: string): Promise<NoteComment[]> =>
    ipcRenderer.invoke(IPC.VAULT_READ_COMMENTS, relPath),
  writeNoteComments: (relPath: string, comments: NoteCommentInput[]): Promise<NoteComment[]> =>
    ipcRenderer.invoke(IPC.VAULT_WRITE_COMMENTS, relPath, comments),
  listAgentEdits: (): Promise<AgentEditSummary[]> => ipcRenderer.invoke(IPC.VAULT_LIST_AGENT_EDITS),
  readAgentEdit: (relPath: string): Promise<AgentEditRecord | null> =>
    ipcRenderer.invoke(IPC.VAULT_READ_AGENT_EDIT, relPath),
  writeAgentEdit: (relPath: string, record: AgentEditRecord | null): Promise<void> =>
    ipcRenderer.invoke(IPC.VAULT_WRITE_AGENT_EDIT, relPath, record),
  scanTasks: (): Promise<VaultTask[]> => ipcRenderer.invoke(IPC.VAULT_SCAN_TASKS),
  scanTasksForPath: (relPath: string): Promise<VaultTask[]> =>
    ipcRenderer.invoke(IPC.VAULT_SCAN_TASKS_FOR, relPath),
  openDatabase: (
    relPath: string,
    options?: { pageFlags?: boolean }
  ): Promise<DatabaseDoc | null> => ipcRenderer.invoke(IPC.VAULT_OPEN_DATABASE, relPath, options),
  writeDatabaseRows: (relPath: string, rows: DbRow[]): Promise<DatabaseDoc> =>
    ipcRenderer.invoke(IPC.VAULT_WRITE_DATABASE_ROWS, relPath, rows),
  writeDatabaseSchema: (
    relPath: string,
    sidecar: DatabaseSidecar,
    rows: DbRow[]
  ): Promise<DatabaseDoc> =>
    ipcRenderer.invoke(IPC.VAULT_WRITE_DATABASE_SCHEMA, relPath, sidecar, rows),
  createDatabase: (
    folder: NoteFolder,
    subpath: string,
    title?: string,
    seed?: DatabaseSeed
  ): Promise<DatabaseDoc> =>
    ipcRenderer.invoke(IPC.VAULT_CREATE_DATABASE, folder, subpath, title, seed),
  renameDatabase: (csvPath: string, newTitle: string): Promise<string> =>
    ipcRenderer.invoke(IPC.VAULT_RENAME_DATABASE, csvPath, newTitle),
  createRecordPage: (csvPath: string, title: string, body: string): Promise<string> =>
    ipcRenderer.invoke(IPC.VAULT_CREATE_RECORD_PAGE, csvPath, title, body),
  listDatabases: (): Promise<DatabaseSummary[]> => ipcRenderer.invoke(IPC.VAULT_LIST_DATABASES),
  writeNote: (relPath: string, body: string, options?: WriteNoteOptions): Promise<NoteMeta> =>
    ipcRenderer.invoke(IPC.VAULT_WRITE_NOTE, relPath, body, options),
  appendToNote: (relPath: string, body: string, position: 'start' | 'end'): Promise<NoteMeta> =>
    ipcRenderer.invoke(IPC.VAULT_APPEND_NOTE, relPath, body, position),
  createNote: (folder: NoteFolder, title?: string, subpath?: string): Promise<NoteMeta> =>
    ipcRenderer.invoke(IPC.VAULT_CREATE_NOTE, folder, title, subpath),
  createExcalidraw: (folder: NoteFolder, subpath?: string, title?: string): Promise<NoteMeta> =>
    ipcRenderer.invoke(IPC.VAULT_CREATE_EXCALIDRAW, folder, subpath, title),
  convertObsidianExcalidraw: (relPath: string): Promise<NoteMeta> =>
    ipcRenderer.invoke(IPC.VAULT_CONVERT_OBSIDIAN_EXCALIDRAW, relPath),
  renameNote: (relPath: string, nextTitle: string): Promise<NoteMeta> =>
    ipcRenderer.invoke(IPC.VAULT_RENAME_NOTE, relPath, nextTitle),
  deleteNote: (relPath: string): Promise<void> => ipcRenderer.invoke(IPC.VAULT_DELETE_NOTE, relPath),
  moveToTrash: (relPath: string): Promise<NoteMeta> =>
    ipcRenderer.invoke(IPC.VAULT_MOVE_TO_TRASH, relPath),
  restoreFromTrash: (relPath: string): Promise<NoteMeta> =>
    ipcRenderer.invoke(IPC.VAULT_RESTORE_FROM_TRASH, relPath),
  emptyTrash: (): Promise<void> => ipcRenderer.invoke(IPC.VAULT_EMPTY_TRASH),
  archiveNote: (relPath: string): Promise<NoteMeta> =>
    ipcRenderer.invoke(IPC.VAULT_ARCHIVE_NOTE, relPath),
  unarchiveNote: (relPath: string): Promise<NoteMeta> =>
    ipcRenderer.invoke(IPC.VAULT_UNARCHIVE_NOTE, relPath),
  duplicateNote: (relPath: string): Promise<NoteMeta> =>
    ipcRenderer.invoke(IPC.VAULT_DUPLICATE_NOTE, relPath),
  exportNotePdf: (relPath: string): Promise<string | null> =>
    ipcRenderer.invoke(IPC.VAULT_EXPORT_NOTE_PDF, relPath),
  exportNoteDocx: (relPath: string): Promise<string | null> =>
    ipcRenderer.invoke(IPC.VAULT_EXPORT_NOTE_DOCX, relPath),
  exportNoteMarkdown: (relPath: string): Promise<string | null> =>
    ipcRenderer.invoke(IPC.VAULT_EXPORT_NOTE_MARKDOWN, relPath),
  revealNote: (relPath: string): Promise<void> => ipcRenderer.invoke(IPC.VAULT_REVEAL_NOTE, relPath),
  revealNoteTarget: (relPath: string): Promise<void> =>
    ipcRenderer.invoke(IPC.VAULT_REVEAL_NOTE_TARGET, relPath),
  revealFilePath: (absPath: string): Promise<void> =>
    ipcRenderer.invoke(IPC.VAULT_REVEAL_FILE_PATH, absPath),
  openExternalUrl: (url: string): Promise<ExternalUrlResult> =>
    ipcRenderer.invoke(IPC.APP_OPEN_EXTERNAL_URL, url),
  openExternalFile: (href: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke(IPC.VAULT_OPEN_EXTERNAL_FILE, href),
  openAssetExternally: (relPath: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke(IPC.VAULT_OPEN_ASSET_EXTERNALLY, relPath),
  fetchLinkMetadata: (url: string): Promise<LinkMetadata> =>
    ipcRenderer.invoke(IPC.VAULT_FETCH_LINK_METADATA, url),
  moveNote: (
    relPath: string,
    targetFolder: NoteFolder,
    targetSubpath: string
  ): Promise<NoteMeta> =>
    ipcRenderer.invoke(IPC.VAULT_MOVE_NOTE, relPath, targetFolder, targetSubpath),
  importFilesToNote: (notePath: string, sourcePaths: string[]): Promise<ImportedAsset[]> =>
    ipcRenderer.invoke(IPC.VAULT_IMPORT_FILES, notePath, sourcePaths),
  importPastedImage: (input: PastedImageInput): Promise<ImportedAsset> =>
    ipcRenderer.invoke(IPC.VAULT_IMPORT_PASTED_IMAGE, input),
  readVaultAssetBase64: (assetPath: string): Promise<string> =>
    ipcRenderer.invoke(IPC.VAULT_READ_ASSET_BASE64, assetPath),
  renameAsset: (relPath: string, nextName: string): Promise<AssetMeta> =>
    ipcRenderer.invoke(IPC.VAULT_RENAME_ASSET, relPath, nextName),
  moveAsset: (relPath: string, targetDir: string): Promise<AssetMeta> =>
    ipcRenderer.invoke(IPC.VAULT_MOVE_ASSET, relPath, targetDir),
  duplicateAsset: (relPath: string): Promise<AssetMeta> =>
    ipcRenderer.invoke(IPC.VAULT_DUPLICATE_ASSET, relPath),
  deleteAsset: (relPath: string): Promise<DeletedAsset> =>
    ipcRenderer.invoke(IPC.VAULT_DELETE_ASSET, relPath),
  restoreDeletedAsset: (asset: DeletedAsset): Promise<AssetMeta> =>
    ipcRenderer.invoke(IPC.VAULT_RESTORE_DELETED_ASSET, asset),
  listDeletedAssets: (): Promise<DeletedAsset[]> =>
    ipcRenderer.invoke(IPC.VAULT_LIST_DELETED_ASSETS),
  purgeDeletedAsset: (undoToken: string): Promise<void> =>
    ipcRenderer.invoke(IPC.VAULT_PURGE_DELETED_ASSET, undoToken),
  emptyDeletedAssets: (): Promise<void> => ipcRenderer.invoke(IPC.VAULT_EMPTY_DELETED_ASSETS),
  createFolder: (folder: NoteFolder, subpath: string): Promise<void> =>
    ipcRenderer.invoke(IPC.VAULT_CREATE_FOLDER, folder, subpath),
  renameFolder: (folder: NoteFolder, oldSubpath: string, newSubpath: string): Promise<string> =>
    ipcRenderer.invoke(IPC.VAULT_RENAME_FOLDER, folder, oldSubpath, newSubpath),
  moveFolder: (folder: NoteFolder, subpath: string, target: NoteFolder): Promise<FolderMoveStep[]> =>
    ipcRenderer.invoke(IPC.VAULT_MOVE_FOLDER, folder, subpath, target),
  deleteFolder: (folder: NoteFolder, subpath: string): Promise<void> =>
    ipcRenderer.invoke(IPC.VAULT_DELETE_FOLDER, folder, subpath),
  duplicateFolder: (folder: NoteFolder, subpath: string): Promise<string> =>
    ipcRenderer.invoke(IPC.VAULT_DUPLICATE_FOLDER, folder, subpath),
  revealFolder: (folder: NoteFolder, subpath: string): Promise<void> =>
    ipcRenderer.invoke(IPC.VAULT_REVEAL_FOLDER, folder, subpath),
  revealFolderTarget: (folder: NoteFolder, subpath: string): Promise<void> =>
    ipcRenderer.invoke(IPC.VAULT_REVEAL_FOLDER_TARGET, folder, subpath),
  revealAssetsDir: (): Promise<void> => ipcRenderer.invoke(IPC.VAULT_REVEAL_ASSETS_DIR),
  openVaultInFileManager: (root: string): Promise<void> =>
    ipcRenderer.invoke(IPC.VAULT_OPEN_IN_FILE_MANAGER, root),
  getPathForFile: (file: File): string | null => {
    try {
      return webUtils.getPathForFile(file) || null
    } catch {
      return null
    }
  },
  resolveLocalAssetUrl: (vaultRoot: string, notePath: string, href: string): string | null => {
    if (remoteWorkspaceInfo?.mode === 'remote') {
      const resolved = resolveVaultRelativeAssetPath(notePath, href)
      return resolved ? remoteAssetUrl(resolved) : null
    }

    const trimmed = href.trim()
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) return null
    if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed)) return null

    const relativeTarget = resolveVaultRelativeAssetPath(notePath, href)
    if (!relativeTarget) return null
    const resolved = path.resolve(vaultRoot, relativeTarget.split('/').join(path.sep))
    const rootAbs = path.resolve(vaultRoot)
    if (resolved !== rootAbs && !resolved.startsWith(rootAbs + path.sep)) return null
    return `zen-asset://local?path=${encodeURIComponent(resolved)}`
  },
  resolveVaultAssetUrl: (vaultRoot: string, assetPath: string): string | null => {
    const trimmed = assetPath.trim()
    if (!trimmed) return null
    if (remoteWorkspaceInfo?.mode === 'remote') {
      return remoteAssetUrl(trimmed)
    }
    const resolved = path.resolve(vaultRoot, trimmed.split('/').join(path.sep))
    const rootAbs = path.resolve(vaultRoot)
    if (resolved !== rootAbs && !resolved.startsWith(rootAbs + path.sep)) return null
    return `zen-asset://local?path=${encodeURIComponent(resolved)}`
  },

  onVaultChange: (cb: (ev: VaultChangeEvent) => void): (() => void) => {
    const listener = (_: unknown, ev: VaultChangeEvent): void => cb(ev)
    ipcRenderer.on(IPC.VAULT_ON_CHANGE, listener)
    return () => ipcRenderer.removeListener(IPC.VAULT_ON_CHANGE, listener)
  },
  onOpenSettings: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on(IPC.APP_OPEN_SETTINGS, listener)
    return () => ipcRenderer.removeListener(IPC.APP_OPEN_SETTINGS, listener)
  },
  onOpenNoteRequested: (cb: (relPath: string) => void): (() => void) => {
    const listener = (_: unknown, relPath: string): void => cb(relPath)
    ipcRenderer.on(IPC.APP_OPEN_NOTE_REQUESTED, listener)
    return () => ipcRenderer.removeListener(IPC.APP_OPEN_NOTE_REQUESTED, listener)
  },
  onClipRequested: (cb: (request: ClipApplyRequest) => void): (() => void) => {
    const listener = (_: unknown, request: ClipApplyRequest): void => cb(request)
    ipcRenderer.on(IPC.APP_CLIP_REQUESTED, listener)
    return () => ipcRenderer.removeListener(IPC.APP_CLIP_REQUESTED, listener)
  },
  onClipNotice: (cb: (notice: ClipNotice) => void): (() => void) => {
    const listener = (_: unknown, notice: ClipNotice): void => cb(notice)
    ipcRenderer.on(IPC.APP_CLIP_NOTICE, listener)
    return () => ipcRenderer.removeListener(IPC.APP_CLIP_NOTICE, listener)
  },
  onFrameEscape: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on(IPC.APP_FRAME_ESCAPE, listener)
    return () => ipcRenderer.removeListener(IPC.APP_FRAME_ESCAPE, listener)
  },
  notifyRendererReady: (): void => ipcRenderer.send(IPC.APP_RENDERER_READY),
  onAppUpdateState: (cb: (state: AppUpdateState) => void): (() => void) => {
    const listener = (_: unknown, state: AppUpdateState): void => cb(state)
    ipcRenderer.on(IPC.APP_UPDATER_ON_STATE, listener)
    return () => ipcRenderer.removeListener(IPC.APP_UPDATER_ON_STATE, listener)
  },

  windowMinimize: (): void => ipcRenderer.send(IPC.WINDOW_MINIMIZE),
  windowToggleMaximize: (): void => ipcRenderer.send(IPC.WINDOW_TOGGLE_MAXIMIZE),
  windowClose: (): void => ipcRenderer.send(IPC.WINDOW_CLOSE),
  openNoteWindow: (relPath: string): Promise<void> => ipcRenderer.invoke(IPC.WINDOW_OPEN_NOTE, relPath),
  openVaultWindow: async (root?: string): Promise<VaultInfo | null> => {
    const vault = await ipcRenderer.invoke(IPC.WINDOW_OPEN_VAULT, root ?? null)
    await refreshRemoteWorkspaceInfo()
    return vault
  },
  readExternalFile: (): Promise<ExternalFileContent> =>
    ipcRenderer.invoke(IPC.APP_READ_EXTERNAL_FILE),
  writeExternalFile: (body: string): Promise<void> =>
    ipcRenderer.invoke(IPC.APP_WRITE_EXTERNAL_FILE, body),
  moveExternalFileToVault: (): Promise<MoveExternalFileResult> =>
    ipcRenderer.invoke(IPC.APP_MOVE_EXTERNAL_FILE_TO_VAULT),
  followExternalFileLink: (link: ExternalFileLink): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke(IPC.APP_FOLLOW_EXTERNAL_FILE_LINK, link),
  openMarkdownFile: (absPath: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC.APP_OPEN_MARKDOWN_FILE, absPath),
  openFileDialog: (): Promise<boolean> => ipcRenderer.invoke(IPC.APP_OPEN_FILE_DIALOG),
  openFolderTemporary: (absPath: string): Promise<void> =>
    ipcRenderer.invoke(IPC.APP_OPEN_FOLDER_TEMPORARY, absPath),
  toggleQuickCapture: (): Promise<void> =>
    ipcRenderer.invoke(IPC.WINDOW_TOGGLE_QUICK_CAPTURE),
  getQuickCaptureHotkey: (): Promise<string> =>
    ipcRenderer.invoke(IPC.APP_GET_QUICK_CAPTURE_HOTKEY),
  setQuickCaptureHotkey: (
    hotkey: string
  ): Promise<{ ok: boolean; hotkey: string; error?: string }> =>
    ipcRenderer.invoke(IPC.APP_SET_QUICK_CAPTURE_HOTKEY, hotkey),
  getQuickCapturePinned: (): Promise<boolean> =>
    ipcRenderer.invoke(IPC.APP_GET_QUICK_CAPTURE_PINNED),
  setQuickCapturePinned: (pinned: boolean): Promise<boolean> =>
    ipcRenderer.invoke(IPC.APP_SET_QUICK_CAPTURE_PINNED, pinned),
  getKeepRunningInTray: (): Promise<boolean> =>
    ipcRenderer.invoke(IPC.APP_GET_KEEP_RUNNING_IN_TRAY),
  setKeepRunningInTray: (enabled: boolean): Promise<boolean> =>
    ipcRenderer.invoke(IPC.APP_SET_KEEP_RUNNING_IN_TRAY, enabled),
  hideWindowToTray: (): Promise<boolean> =>
    ipcRenderer.invoke(IPC.WINDOW_HIDE_TO_TRAY),
  reportTraySyncStatus: (status: TraySyncStatus | null): void =>
    ipcRenderer.send(IPC.APP_TRAY_SYNC_STATUS, status),
  setTaskReminders: (reminders: TaskReminder[]): void =>
    ipcRenderer.send(IPC.TASK_REMINDERS_SET, reminders),
  onTaskReminderOpen: (cb: (target: TaskReminderTarget) => void): (() => void) => {
    const listener = (_: unknown, target: TaskReminderTarget): void => cb(target)
    ipcRenderer.on(IPC.TASK_REMINDER_OPEN, listener)
    return () => ipcRenderer.removeListener(IPC.TASK_REMINDER_OPEN, listener)
  },
  quitApp: (): void => ipcRenderer.send(IPC.APP_QUIT),
  reportUnsavedNotes: (count: number): void =>
    ipcRenderer.send(IPC.NOTES_REPORT_UNSAVED, count),
  renderTikz: (source: string): Promise<{ ok: boolean; svg?: string; error?: string }> =>
    ipcRenderer.invoke(IPC.TIKZ_RENDER, source),

  mcpGetRuntime: (): Promise<McpServerRuntime> => ipcRenderer.invoke(IPC.MCP_RUNTIME),
  mcpGetStatuses: (): Promise<McpClientStatus[]> => ipcRenderer.invoke(IPC.MCP_STATUS),
  mcpInstall: (id: McpClientId): Promise<McpClientStatus> => ipcRenderer.invoke(IPC.MCP_INSTALL, id),
  mcpUninstall: (id: McpClientId): Promise<McpClientStatus> =>
    ipcRenderer.invoke(IPC.MCP_UNINSTALL, id),
  mcpGetServerTokenState: (): Promise<McpServerTokenState> =>
    ipcRenderer.invoke(IPC.MCP_SERVER_TOKEN_STATE),
  mcpShareServerToken: (): Promise<McpServerTokenState> =>
    ipcRenderer.invoke(IPC.MCP_SHARE_SERVER_TOKEN),
  mcpRemoveServerToken: (): Promise<McpServerTokenState> =>
    ipcRenderer.invoke(IPC.MCP_REMOVE_SERVER_TOKEN),
  mcpGetInstructions: (): Promise<McpInstructionsPayload> =>
    ipcRenderer.invoke(IPC.MCP_GET_INSTRUCTIONS),
  mcpSetInstructions: (next: string | null): Promise<McpInstructionsPayload> =>
    ipcRenderer.invoke(IPC.MCP_SET_INSTRUCTIONS, next),
  agentSkillsGetStatuses: (): Promise<AgentSkillsStatus[]> =>
    ipcRenderer.invoke(IPC.AGENT_SKILLS_STATUS),
  agentSkillsInstall: (id: AgentSkillsClientId): Promise<AgentSkillsStatus> =>
    ipcRenderer.invoke(IPC.AGENT_SKILLS_INSTALL, id),
  agentSkillsUninstall: (id: AgentSkillsClientId): Promise<AgentSkillsStatus> =>
    ipcRenderer.invoke(IPC.AGENT_SKILLS_UNINSTALL, id),
  agentSkillsExport: (): Promise<AgentSkillsExportResult | null> =>
    ipcRenderer.invoke(IPC.AGENT_SKILLS_EXPORT),
  cliGetStatus: (): Promise<CliInstallStatus> => ipcRenderer.invoke(IPC.CLI_GET_STATUS),
  cliInstall: (request?: CliInstallRequest): Promise<CliInstallStatus> =>
    ipcRenderer.invoke(IPC.CLI_INSTALL, request),
  cliUninstall: (): Promise<CliInstallStatus> => ipcRenderer.invoke(IPC.CLI_UNINSTALL),
  cliUpdateGetState: (): Promise<CliUpdateState> => ipcRenderer.invoke(IPC.CLI_UPDATE_GET_STATE),
  cliUpdateCheck: (request: CliUpdateCheckRequest): Promise<CliUpdateState> =>
    ipcRenderer.invoke(IPC.CLI_UPDATE_CHECK, request),
  cliSetAutoUpdate: (enabled: boolean): Promise<CliUpdateState> =>
    ipcRenderer.invoke(IPC.CLI_SET_AUTO_UPDATE, enabled),
  onCliUpdateState: (cb: (state: CliUpdateState) => void): (() => void) => {
    const listener = (_: unknown, state: CliUpdateState): void => cb(state)
    ipcRenderer.on(IPC.CLI_UPDATE_ON_STATE, listener)
    return () => ipcRenderer.removeListener(IPC.CLI_UPDATE_ON_STATE, listener)
  },
  raycastGetStatus: (): Promise<RaycastExtensionStatus> =>
    ipcRenderer.invoke(IPC.RAYCAST_GET_STATUS),
  raycastInstall: (): Promise<RaycastExtensionStatus> =>
    ipcRenderer.invoke(IPC.RAYCAST_INSTALL),
  // Electron 44 took the clipboard module out of preloads. These stay
  // synchronous, as they were: a paste right after a copy sees the new text.
  clipboardWriteText: (text: string): void => {
    if (ipcRenderer.sendSync(IPC.CLIPBOARD_WRITE_TEXT_SYNC, text) !== true) {
      throw new Error('Could not write to the clipboard.')
    }
  },
  clipboardReadText: (): string => ipcRenderer.sendSync(IPC.CLIPBOARD_READ_TEXT_SYNC) as string,
  readPdfViewLocation: (frameName: string): Promise<PdfViewLocation | null> =>
    ipcRenderer.invoke(IPC.APP_PDF_VIEW_LOCATION, frameName),
  flashPdfLocation: (frameName: string, target: PdfFlashTarget): Promise<boolean> =>
    ipcRenderer.invoke(IPC.APP_PDF_FLASH_LOCATION, frameName, target),

  getConfigSync: (): AppConfigPortable | null => {
    try {
      return ipcRenderer.sendSync(IPC.CONFIG_GET_SYNC) as AppConfigPortable | null
    } catch {
      return null
    }
  },
  setConfig: (next: AppConfigPortable): Promise<void> =>
    ipcRenderer.invoke(IPC.CONFIG_SET, next),
  getConfigPath: (): Promise<string | null> => ipcRenderer.invoke(IPC.CONFIG_GET_PATH),
  revealConfigFile: (): Promise<void> => ipcRenderer.invoke(IPC.CONFIG_REVEAL),
  onConfigChange: (cb: (next: AppConfigPortable) => void): (() => void) => {
    const listener = (_: unknown, next: AppConfigPortable): void => cb(next)
    ipcRenderer.on(IPC.CONFIG_ON_CHANGE, listener)
    return () => ipcRenderer.removeListener(IPC.CONFIG_ON_CHANGE, listener)
  },

  listCustomThemes: (): Promise<CustomTheme[]> => ipcRenderer.invoke(IPC.CUSTOM_THEMES_LIST),
  getCustomThemesDir: (): Promise<string | null> =>
    ipcRenderer.invoke(IPC.CUSTOM_THEMES_GET_DIR),
  revealCustomThemesDir: (slug?: string): Promise<void> =>
    ipcRenderer.invoke(IPC.CUSTOM_THEMES_REVEAL, slug),
  deleteCustomTheme: (slug: string): Promise<void> =>
    ipcRenderer.invoke(IPC.CUSTOM_THEMES_DELETE, slug),
  createCustomTheme: (input: { name?: string }): Promise<string | null> =>
    ipcRenderer.invoke(IPC.CUSTOM_THEMES_CREATE, input),
  onCustomThemesChange: (cb: (next: CustomTheme[]) => void): (() => void) => {
    const listener = (_: unknown, next: CustomTheme[]): void => cb(next)
    ipcRenderer.on(IPC.CUSTOM_THEMES_ON_CHANGE, listener)
    return () => ipcRenderer.removeListener(IPC.CUSTOM_THEMES_ON_CHANGE, listener)
  },

  listCustomCodeLanguages: (): Promise<CustomCodeLanguage[]> =>
    ipcRenderer.invoke(IPC.CUSTOM_CODE_LANGUAGES_LIST),
  installCustomCodeLanguage: (
    input: CustomCodeLanguageInstallInput
  ): Promise<CustomCodeLanguage> =>
    ipcRenderer.invoke(IPC.CUSTOM_CODE_LANGUAGES_INSTALL, input),
  updateCustomCodeLanguage: (
    input: CustomCodeLanguageUpdateInput
  ): Promise<CustomCodeLanguage> => ipcRenderer.invoke(IPC.CUSTOM_CODE_LANGUAGES_UPDATE, input),
  revealCustomCodeLanguagesDir: (id?: string): Promise<void> =>
    ipcRenderer.invoke(IPC.CUSTOM_CODE_LANGUAGES_REVEAL, id),
  deleteCustomCodeLanguage: (id: string): Promise<void> =>
    ipcRenderer.invoke(IPC.CUSTOM_CODE_LANGUAGES_DELETE, id),
  onCustomCodeLanguagesChange: (
    cb: (next: CustomCodeLanguage[]) => void
  ): (() => void) => {
    const listener = (_: unknown, next: CustomCodeLanguage[]): void => cb(next)
    ipcRenderer.on(IPC.CUSTOM_CODE_LANGUAGES_ON_CHANGE, listener)
    return () => ipcRenderer.removeListener(IPC.CUSTOM_CODE_LANGUAGES_ON_CHANGE, listener)
  },

  listOverrides: (): Promise<Override[]> => ipcRenderer.invoke(IPC.OVERRIDES_LIST),
  revealOverridesDir: (name?: string): Promise<void> =>
    ipcRenderer.invoke(IPC.OVERRIDES_REVEAL, name),
  deleteOverride: (name: string): Promise<void> => ipcRenderer.invoke(IPC.OVERRIDES_DELETE, name),
  onOverridesChange: (cb: (next: Override[]) => void): (() => void) => {
    const listener = (_: unknown, next: Override[]): void => cb(next)
    ipcRenderer.on(IPC.OVERRIDES_ON_CHANGE, listener)
    return () => ipcRenderer.removeListener(IPC.OVERRIDES_ON_CHANGE, listener)
  },

  toggleDevTools: (): Promise<void> => ipcRenderer.invoke(IPC.DEVTOOLS_TOGGLE)
}

export type ZenApi = ZenBridge

contextBridge.exposeInMainWorld('zen', api)
