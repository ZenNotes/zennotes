// Shared IPC channel names and types between main + renderer.
// Keeping these in one file gives us a single source of truth.

import type { ZenPlatform } from './platform.js'

export const IPC = {
  WORKSPACE_GET_INFO: 'workspace:get-info',
  WORKSPACE_CONNECT_REMOTE: 'workspace:connect-remote',
  WORKSPACE_DISCONNECT_REMOTE: 'workspace:disconnect-remote',
  WORKSPACE_RETRY_BOOT: 'workspace:retry-boot',
  WORKSPACE_LIST_REMOTE_PROFILES: 'workspace:list-remote-profiles',
  WORKSPACE_SAVE_REMOTE_PROFILE: 'workspace:save-remote-profile',
  WORKSPACE_DELETE_REMOTE_PROFILE: 'workspace:delete-remote-profile',
  WORKSPACE_CONNECT_REMOTE_PROFILE: 'workspace:connect-remote-profile',
  REMOTE_MIRROR_STATUS: 'remote-mirror:status',
  REMOTE_MIRROR_OFFLINE_COPY_GET: 'remote-mirror:offline-copy-get',
  REMOTE_MIRROR_OFFLINE_COPY_SET: 'remote-mirror:offline-copy-set',
  REMOTE_MIRROR_PAUSE: 'remote-mirror:pause',
  REMOTE_MIRROR_OPEN_ONLINE: 'remote-mirror:open-online',
  REMOTE_MIRROR_ON_CHANGE: 'remote-mirror:on-change',
  VAULT_LIST_LOCAL: 'vault:list-local',
  VAULT_OPEN_LOCAL: 'vault:open-local',
  VAULT_CLOSE: 'vault:close',
  VAULT_PICK: 'vault:pick',
  VAULT_SELECT_PATH: 'vault:select-path',
  VAULT_BROWSE_SERVER_DIRECTORIES: 'vault:browse-server-directories',
  VAULT_GET_CURRENT: 'vault:get-current',
  VAULT_GET_SETTINGS: 'vault:get-settings',
  VAULT_SET_SETTINGS: 'vault:set-settings',
  VAULT_ROOT_CONTENT_HIDDEN: 'vault:root-content-hidden',
  VAULT_LIST_NOTES: 'vault:list-notes',
  VAULT_LIST_NOTES_STREAM: 'vault:list-notes-stream',
  VAULT_LIST_FOLDERS: 'vault:list-folders',
  VAULT_LIST_ASSETS: 'vault:list-assets',
  VAULT_HAS_ASSETS_DIR: 'vault:has-assets-dir',
  VAULT_GENERATE_DEMO_TOUR: 'vault:generate-demo-tour',
  VAULT_REMOVE_DEMO_TOUR: 'vault:remove-demo-tour',
  VAULT_LIST_WORKFLOWS: 'vault:list-workflows',
  VAULT_APPLY_WORKFLOW: 'vault:apply-workflow',
  VAULT_UNDO_WORKFLOW_RUN: 'vault:undo-workflow-run',
  VAULT_LIST_WORKFLOW_RUNS: 'vault:list-workflow-runs',
  VAULT_DELETE_WORKFLOW_RUNS: 'vault:delete-workflow-runs',
  VAULT_WRITE_WORKFLOW: 'vault:write-workflow',
  VAULT_DELETE_WORKFLOW: 'vault:delete-workflow',
  VAULT_EXPORT_WORKFLOW: 'vault:export-workflow',
  VAULT_IMPORT_WORKFLOW_FILE: 'vault:import-workflow-file',
  VAULT_LIST_TEMPLATES: 'vault:list-templates',
  VAULT_READ_TEMPLATE: 'vault:read-template',
  VAULT_WRITE_TEMPLATE: 'vault:write-template',
  VAULT_DELETE_TEMPLATE: 'vault:delete-template',
  VAULT_TEXT_SEARCH_CAPABILITIES: 'vault:text-search-capabilities',
  VAULT_SEARCH_TEXT: 'vault:search-text',
  VAULT_READ_NOTE: 'vault:read-note',
  VAULT_READ_COMMENTS: 'vault:read-comments',
  VAULT_WRITE_COMMENTS: 'vault:write-comments',
  VAULT_LIST_AGENT_EDITS: 'vault:list-agent-edits',
  VAULT_READ_AGENT_EDIT: 'vault:read-agent-edit',
  VAULT_WRITE_AGENT_EDIT: 'vault:write-agent-edit',
  VAULT_WRITE_NOTE: 'vault:write-note',
  VAULT_APPEND_NOTE: 'vault:append-note',
  VAULT_CREATE_NOTE: 'vault:create-note',
  VAULT_CREATE_EXCALIDRAW: 'vault:create-excalidraw',
  VAULT_CONVERT_OBSIDIAN_EXCALIDRAW: 'vault:convert-obsidian-excalidraw',
  VAULT_RENAME_NOTE: 'vault:rename-note',
  VAULT_DELETE_NOTE: 'vault:delete-note',
  VAULT_MOVE_TO_TRASH: 'vault:move-to-trash',
  VAULT_RESTORE_FROM_TRASH: 'vault:restore-from-trash',
  VAULT_EMPTY_TRASH: 'vault:empty-trash',
  VAULT_ARCHIVE_NOTE: 'vault:archive-note',
  VAULT_UNARCHIVE_NOTE: 'vault:unarchive-note',
  VAULT_DUPLICATE_NOTE: 'vault:duplicate-note',
  VAULT_EXPORT_NOTE_PDF: 'vault:export-note-pdf',
  VAULT_EXPORT_NOTE_DOCX: 'vault:export-note-docx',
  VAULT_REVEAL_NOTE: 'vault:reveal-note',
  VAULT_REVEAL_NOTE_TARGET: 'vault:reveal-note-target',
  VAULT_MOVE_NOTE: 'vault:move-note',
  VAULT_IMPORT_FILES: 'vault:import-files',
  VAULT_IMPORT_PASTED_IMAGE: 'vault:import-pasted-image',
  VAULT_READ_ASSET_BASE64: 'vault:read-asset-base64',
  VAULT_RENAME_ASSET: 'vault:rename-asset',
  VAULT_MOVE_ASSET: 'vault:move-asset',
  VAULT_DUPLICATE_ASSET: 'vault:duplicate-asset',
  VAULT_DELETE_ASSET: 'vault:delete-asset',
  VAULT_RESTORE_DELETED_ASSET: 'vault:restore-deleted-asset',
  VAULT_LIST_DELETED_ASSETS: 'vault:list-deleted-assets',
  VAULT_PURGE_DELETED_ASSET: 'vault:purge-deleted-asset',
  VAULT_EMPTY_DELETED_ASSETS: 'vault:empty-deleted-assets',
  VAULT_CREATE_FOLDER: 'vault:create-folder',
  VAULT_RENAME_FOLDER: 'vault:rename-folder',
  VAULT_DELETE_FOLDER: 'vault:delete-folder',
  VAULT_MOVE_FOLDER: 'vault:move-folder',
  VAULT_DUPLICATE_FOLDER: 'vault:duplicate-folder',
  VAULT_REVEAL_FOLDER: 'vault:reveal-folder',
  VAULT_REVEAL_FILE_PATH: 'vault:reveal-file-path',
  VAULT_OPEN_EXTERNAL_FILE: 'vault:open-external-file',
  VAULT_OPEN_ASSET_EXTERNALLY: 'vault:open-asset-externally',
  VAULT_FETCH_LINK_METADATA: 'vault:fetch-link-metadata',
  VAULT_REVEAL_FOLDER_TARGET: 'vault:reveal-folder-target',
  VAULT_REVEAL_ASSETS_DIR: 'vault:reveal-assets-dir',
  VAULT_OPEN_IN_FILE_MANAGER: 'vault:open-in-file-manager',
  VAULT_SCAN_TASKS: 'vault:scan-tasks',
  VAULT_SCAN_TASKS_FOR: 'vault:scan-tasks-for',
  VAULT_OPEN_DATABASE: 'vault:open-database',
  VAULT_WRITE_DATABASE_ROWS: 'vault:write-database-rows',
  VAULT_WRITE_DATABASE_SCHEMA: 'vault:write-database-schema',
  VAULT_CREATE_DATABASE: 'vault:create-database',
  VAULT_RENAME_DATABASE: 'vault:rename-database',
  VAULT_CREATE_RECORD_PAGE: 'vault:create-record-page',
  VAULT_LIST_DATABASES: 'vault:list-databases',
  APP_LIST_FONTS: 'app:list-fonts',
  APP_ICON_DATA_URL: 'app:icon-data-url',
  APP_OPEN_SETTINGS: 'app:open-settings',
  APP_OPEN_EXTERNAL_URL: 'app:open-external-url',
  APP_OPEN_NOTE_REQUESTED: 'app:open-note-requested',
  /** A clip link for this window's vault (main -> renderer). */
  APP_CLIP_REQUESTED: 'app:clip-requested',
  /** A clip outcome main reports itself (main -> renderer). */
  APP_CLIP_NOTICE: 'app:clip-notice',
  APP_FRAME_ESCAPE: 'app:frame-escape',
  /** Where a PDF frame of this window is scrolled to (#1085). */
  APP_PDF_VIEW_LOCATION: 'app:pdf-view-location',
  /** Briefly mark the spot a followed PDF link landed on (#1085). */
  APP_PDF_FLASH_LOCATION: 'app:pdf-flash-location',
  APP_RENDERER_READY: 'app:renderer-ready',
  APP_ZOOM_IN: 'app:zoom-in',
  APP_ZOOM_OUT: 'app:zoom-out',
  APP_ZOOM_RESET: 'app:zoom-reset',
  APP_UPDATER_GET_STATE: 'app-updater:get-state',
  APP_UPDATER_CHECK: 'app-updater:check',
  APP_USAGE_COUNT: 'app:usage-count',
  OBSIDIAN_IMPORT_STATUS: 'obsidian-import:status',
  OBSIDIAN_IMPORT_PICK: 'obsidian-import:pick',
  OBSIDIAN_IMPORT_START: 'obsidian-import:start',
  OBSIDIAN_IMPORT_STOP: 'obsidian-import:stop',
  OBSIDIAN_IMPORT_DISMISS: 'obsidian-import:dismiss',
  OBSIDIAN_IMPORT_ON_PROGRESS: 'obsidian-import:on-progress',
  LOGSEQ_IMPORT_STATUS: 'logseq-import:status',
  LOGSEQ_IMPORT_PICK: 'logseq-import:pick',
  LOGSEQ_IMPORT_START: 'logseq-import:start',
  LOGSEQ_IMPORT_STOP: 'logseq-import:stop',
  LOGSEQ_IMPORT_DISMISS: 'logseq-import:dismiss',
  LOGSEQ_IMPORT_ON_PROGRESS: 'logseq-import:on-progress',
  NOTION_IMPORT_STATUS: 'notion-import:status',
  NOTION_IMPORT_SAVE_TOKEN: 'notion-import:save-token',
  NOTION_IMPORT_SIGN_IN: 'notion-import:sign-in',
  NOTION_IMPORT_CANCEL_SIGN_IN: 'notion-import:cancel-sign-in',
  NOTION_IMPORT_SIGN_OUT: 'notion-import:sign-out',
  NOTION_IMPORT_TREE: 'notion-import:tree',
  NOTION_IMPORT_TREE_CHILDREN: 'notion-import:tree-children',
  NOTION_IMPORT_START: 'notion-import:start',
  NOTION_IMPORT_STOP: 'notion-import:stop',
  NOTION_IMPORT_DISCARD: 'notion-import:discard',
  NOTION_IMPORT_ON_PROGRESS: 'notion-import:on-progress',
  UNSPLASH_SEARCH: 'unsplash:search',
  UNSPLASH_TRACK_DOWNLOAD: 'unsplash:track-download',
  UNSPLASH_KEY_STATUS: 'unsplash:key-status',
  UNSPLASH_KEY_SAVE: 'unsplash:key-save',
  UNSPLASH_KEY_TEST: 'unsplash:key-test',
  UNSPLASH_KEY_CLEAR: 'unsplash:key-clear',
  APP_UPDATER_CHECK_WITH_UI: 'app-updater:check-with-ui',
  APP_UPDATER_DOWNLOAD: 'app-updater:download',
  APP_UPDATER_INSTALL: 'app-updater:install',
  APP_UPDATER_ON_STATE: 'app-updater:on-state',
  CLOUD_ACCOUNT_GET: 'cloud-account:get',
  CLOUD_ACCOUNT_CONNECT: 'cloud-account:connect',
  CLOUD_ACCOUNT_LOGOUT: 'cloud-account:logout',
  CLOUD_ACCOUNT_ON_CHANGE: 'cloud-account:on-change',
  CLOUD_VAULTS_LIST: 'cloud-vaults:list',
  CLOUD_ENCRYPTION_STATUS: 'cloud-encryption:status',
  CLOUD_ENCRYPTION_SETUP_PREPARE: 'cloud-encryption:setup-prepare',
  CLOUD_ENCRYPTION_SETUP_FINISH: 'cloud-encryption:setup-finish',
  CLOUD_ENCRYPTION_UNLOCK: 'cloud-encryption:unlock',
  CLOUD_ENCRYPTION_PASSPHRASE_CHANGE: 'cloud-encryption:passphrase-change',
  CLOUD_ENCRYPTION_RECOVERY_PREPARE: 'cloud-encryption:recovery-prepare',
  CLOUD_ENCRYPTION_RECOVERY_FINISH: 'cloud-encryption:recovery-finish',
  CLOUD_ENCRYPTION_LOCK: 'cloud-encryption:lock',
  CLOUD_VAULT_ENCRYPT: 'cloud-vault:encrypt',
  CLOUD_SERVICE_ACCOUNT_GET: 'cloud-service-account:get',
  CLOUD_PUBLISHED_NOTES_LIST: 'cloud-published-notes:list',
  CLOUD_PUBLISHED_NOTE_CREATE: 'cloud-published-note:create',
  CLOUD_PUBLISHED_NOTE_UPDATE: 'cloud-published-note:update',
  CLOUD_PUBLISHED_NOTE_DELETE: 'cloud-published-note:delete',
  CLOUD_VAULT_LINK_GET: 'cloud-vault-link:get',
  CLOUD_VAULT_LINK_SET: 'cloud-vault-link:set',
  CLOUD_VAULT_LINK_CREATE: 'cloud-vault-link:create',
  CLOUD_VAULT_LINK_DELETE: 'cloud-vault-link:delete',
  CLOUD_VAULT_DELETE: 'cloud-vault:delete',
  CLOUD_VAULT_SYNC: 'cloud-vault:sync',
  CLOUD_VAULT_HAS_CHANGES: 'cloud-vault:has-changes',
  CLOUD_VAULT_SYNC_WINDOW: 'cloud-vault:sync-window',
  CLOUD_VAULT_SYNC_WINDOW_ACK: 'cloud-vault:sync-window-ack',
  CLOUD_VAULT_CONFLICT_REVIEW_RELEASE: 'cloud-vault:conflict-review-release',
  CLOUD_VAULT_BOOTSTRAP_CONFLICT_GET: 'cloud-vault-bootstrap-conflict:get',
  CLOUD_VAULT_BOOTSTRAP_CONFLICT_RESOLVE: 'cloud-vault-bootstrap-conflict:resolve',
  CLOUD_VAULT_CONFLICT_GET: 'cloud-vault-conflict:get',
  CLOUD_VAULT_CONFLICT_DRAFT_SAVE: 'cloud-vault-conflict-draft:save',
  CLOUD_VAULT_CONFLICT_RESOLVE: 'cloud-vault-conflict:resolve',
  CLOUD_VAULT_SETTINGS_CONFLICT_GET: 'cloud-vault-settings-conflict:get',
  CLOUD_VAULT_SETTINGS_CONFLICT_RESOLVE: 'cloud-vault-settings-conflict:resolve',
  CLOUD_BACKUPS_LIST: 'cloud-backups:list',
  CLOUD_BACKUP_SCHEDULE_GET: 'cloud-backup-schedule:get',
  CLOUD_BACKUP_SCHEDULE_UPDATE: 'cloud-backup-schedule:update',
  CLOUD_BACKUP_ITEMS_LIST: 'cloud-backup-items:list',
  CLOUD_BACKUP_ITEMS_PAGE: 'cloud-backup-items:page',
  CLOUD_BACKUP_CREATE: 'cloud-backup:create',
  CLOUD_BACKUP_DOWNLOAD: 'cloud-backup:download',
  CLOUD_BACKUP_DELETE: 'cloud-backup:delete',
  CLOUD_BACKUP_RESTORE: 'cloud-backup:restore',
  CLOUD_BACKUP_NOTE_RESTORE: 'cloud-backup-note:restore',
  VAULT_ON_CHANGE: 'vault:on-change',
  WINDOW_TOGGLE_MAXIMIZE: 'window:toggle-maximize',
  WINDOW_MINIMIZE: 'window:minimize',
  WINDOW_CLOSE: 'window:close',
  WINDOW_OPEN_NOTE: 'window:open-note',
  WINDOW_OPEN_VAULT: 'window:open-vault',
  WINDOW_TOGGLE_QUICK_CAPTURE: 'window:toggle-quick-capture',
  APP_PLATFORM: 'app:platform',
  APP_GET_QUICK_CAPTURE_HOTKEY: 'app:get-quick-capture-hotkey',
  APP_SET_QUICK_CAPTURE_HOTKEY: 'app:set-quick-capture-hotkey',
  APP_GET_QUICK_CAPTURE_PINNED: 'app:get-quick-capture-pinned',
  APP_SET_QUICK_CAPTURE_PINNED: 'app:set-quick-capture-pinned',
  APP_GET_KEEP_RUNNING_IN_TRAY: 'app:get-keep-running-in-tray',
  APP_SET_KEEP_RUNNING_IN_TRAY: 'app:set-keep-running-in-tray',
  APP_TRAY_SYNC_STATUS: 'app:tray-sync-status',
  TASK_REMINDERS_SET: 'tasks:set-reminders',
  TASK_REMINDER_OPEN: 'tasks:reminder-open',
  WINDOW_HIDE_TO_TRAY: 'window:hide-to-tray',
  APP_QUIT: 'app:quit',
  NOTES_REPORT_UNSAVED: 'notes:report-unsaved',
  APP_READ_EXTERNAL_FILE: 'app:read-external-file',
  APP_WRITE_EXTERNAL_FILE: 'app:write-external-file',
  APP_MOVE_EXTERNAL_FILE_TO_VAULT: 'app:move-external-file-to-vault',
  APP_FOLLOW_EXTERNAL_FILE_LINK: 'app:follow-external-file-link',
  APP_OPEN_MARKDOWN_FILE: 'app:open-markdown-file',
  APP_OPEN_FILE_DIALOG: 'app:open-file-dialog',
  APP_OPEN_FOLDER_TEMPORARY: 'app:open-folder-temporary',
  TIKZ_RENDER: 'tikz:render',
  MCP_STATUS: 'mcp:status',
  MCP_INSTALL: 'mcp:install',
  MCP_UNINSTALL: 'mcp:uninstall',
  MCP_RUNTIME: 'mcp:runtime',
  MCP_SERVER_TOKEN_STATE: 'mcp:server-token-state',
  MCP_SHARE_SERVER_TOKEN: 'mcp:share-server-token',
  MCP_REMOVE_SERVER_TOKEN: 'mcp:remove-server-token',
  MCP_GET_INSTRUCTIONS: 'mcp:get-instructions',
  MCP_SET_INSTRUCTIONS: 'mcp:set-instructions',
  AGENT_SKILLS_STATUS: 'agent-skills:status',
  AGENT_SKILLS_INSTALL: 'agent-skills:install',
  AGENT_SKILLS_UNINSTALL: 'agent-skills:uninstall',
  AGENT_SKILLS_EXPORT: 'agent-skills:export',
  CLI_GET_STATUS: 'cli:get-status',
  CLI_INSTALL: 'cli:install',
  CLI_UNINSTALL: 'cli:uninstall',
  CLI_UPDATE_GET_STATE: 'cli:update-get-state',
  CLI_UPDATE_CHECK: 'cli:update-check',
  CLI_SET_AUTO_UPDATE: 'cli:set-auto-update',
  CLI_UPDATE_ON_STATE: 'cli:update-on-state',
  RAYCAST_GET_STATUS: 'raycast:get-status',
  RAYCAST_INSTALL: 'raycast:install',
  CONFIG_GET_SYNC: 'config:get-sync',
  APP_INSTALL_INFO_SYNC: 'app:install-info-sync',
  CONFIG_SET: 'config:set',
  CONFIG_GET_PATH: 'config:get-path',
  CONFIG_REVEAL: 'config:reveal',
  CONFIG_ON_CHANGE: 'config:on-change',
  CUSTOM_THEMES_LIST: 'custom-themes:list',
  CUSTOM_THEMES_GET_DIR: 'custom-themes:get-dir',
  CUSTOM_THEMES_REVEAL: 'custom-themes:reveal',
  CUSTOM_THEMES_DELETE: 'custom-themes:delete',
  CUSTOM_THEMES_CREATE: 'custom-themes:create',
  CUSTOM_THEMES_ON_CHANGE: 'custom-themes:on-change',
  CUSTOM_CODE_LANGUAGES_LIST: 'custom-code-languages:list',
  CUSTOM_CODE_LANGUAGES_INSTALL: 'custom-code-languages:install',
  CUSTOM_CODE_LANGUAGES_UPDATE: 'custom-code-languages:update',
  CUSTOM_CODE_LANGUAGES_REVEAL: 'custom-code-languages:reveal',
  CUSTOM_CODE_LANGUAGES_DELETE: 'custom-code-languages:delete',
  CUSTOM_CODE_LANGUAGES_ON_CHANGE: 'custom-code-languages:on-change',
  OVERRIDES_LIST: 'overrides:list',
  OVERRIDES_REVEAL: 'overrides:reveal',
  OVERRIDES_DELETE: 'overrides:delete',
  OVERRIDES_ON_CHANGE: 'overrides:on-change',
  DEVTOOLS_TOGGLE: 'devtools:toggle',
  // Per-vault workspace state (open tabs, layout, cursor) persisted to
  // <vault>/.zennotes/workspace.json so it syncs with the vault. (#292)
  WORKSPACE_STATE_READ: 'workspace-state:read',
  WORKSPACE_STATE_WRITE: 'workspace-state:write',
  // Per-note undo history kept between launches, in the app's own user-data
  // folder and never in the vault (Vim's `undofile`). (#793)
  UNDO_HISTORY_READ: 'undo-history:read',
  UNDO_HISTORY_WRITE: 'undo-history:write',
  UNDO_HISTORY_CLEAR: 'undo-history:clear'
} as const

export interface TikzRenderResponse {
  ok: boolean
  svg?: string
  error?: string
}

export type AppUpdatePhase =
  | 'unsupported'
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  /**
   * The last check could not reach GitHub at all (no network, DNS down,
   * connection refused). Not an error the user has to act on: the host keeps
   * watching and checks again on its own once the connection is back.
   */
  | 'offline'
  | 'error'

/** What a window reports about its Cloud sync for the tray icon (#947). Only
 *  a connected, linked vault has a state worth showing; anything else is
 *  reported as null and leaves the tray without a sync line. */
export type TraySyncState = 'idle' | 'syncing' | 'attention' | 'error'

export interface TraySyncStatus {
  state: TraySyncState
  vaultName: string | null
  /** Epoch milliseconds of the last finished sync, when there was one. */
  lastSyncedAt: number | null
}

export interface CliInstallRequest {
  /** Main-issued approval for a specific dangling historical shortcut. */
  repairToken: string
}

/** Where on disk the `zn` shim is currently installed (or could be). */
/**
 * The desktop-managed `zn` and its updates. ZenNotes installs newer CLI
 * releases itself from a signed manifest on the latest ZenNotes/tui release,
 * so a CLI fix no longer waits for a desktop release.
 */
export interface CliUpdateState {
  /** False on platforms without a managed CLI (Windows). */
  supported: boolean
  /** Install newer releases as they appear, or only report them. */
  autoUpdate: boolean
  phase:
    | 'idle'
    | 'checking'
    | 'up-to-date'
    | 'available'
    | 'updated'
    | 'incompatible'
    | 'not-installed'
    | 'error'
  /** The version `zn` runs now, from this build's bundle or a later update. */
  installedVersion: string | null
  /** The version this desktop build ships, the floor it always keeps. */
  bundledVersion: string | null
  /** Set when a newer release was found, installed or not. */
  availableVersion: string | null
  /** Epoch ms of the last finished check. */
  lastCheckedAt: number | null
  message: string | null
}

export interface CliUpdateCheckRequest {
  /** Install a newer compatible release instead of only reporting it. */
  install: boolean
}

export interface CliInstallStatus {
  /** Runtime supplied by this desktop build or its retained managed install. */
  runtime?: 'go' | 'node'
  runtimeVersion?: string
  runtimeError?: string
  /** Offered only for a missing historical app target without an ownership receipt. */
  repair?: {
    token: string
    oldTarget: string
    newTarget: string
    backupPath: string
  }
  /** True if the wrapper script is shipped with this build. False in
   *  dev runs where electron-vite has not bundled the CLI yet. */
  available: boolean
  /** Reason the wrapper is unavailable, if available is false. */
  reason: string | null
  /** Where the next install would land. Picked dynamically from the
   *  user's PATH preferring user-writable locations like ~/.local/bin
   *  so installs don't need a sudo prompt. */
  defaultTarget: string
  /** True when defaultTarget is not user-writable and we'd need to
   *  invoke osascript / pkexec to symlink there. */
  requiresSudo: boolean
  /** Whether the directory containing defaultTarget is on the user's
   *  $PATH. False means we'd install but the binary wouldn't be
   *  callable until the user updates their shell config. */
  targetOnPath: boolean
  /** Shell override the user can paste into ~/.zshrc / ~/.bashrc to
   *  put the chosen directory on PATH. Null when targetOnPath is true
   *  or when nothing helpful applies. */
  pathHint: string | null
  /** Absolute path of an existing install if found. Null when none. */
  installedAt: string | null
  /** True when an install exists AND points at the wrapper for this
   *  build. False when something else owns the symlink. */
  installedByThisApp: boolean
  /** Whether this platform supports installing the CLI from Settings. */
  supportedPlatform: boolean
  /** Windows (#1141): installing adds a folder to the user PATH instead
   *  of linking into one, and only terminals opened afterwards see it. */
  pathModel?: 'link' | 'user-path'
}

export interface RaycastExtensionStatus {
  /** True when this build can attempt a local Raycast extension install. */
  available: boolean
  /** Reason installation is unavailable, if available is false. */
  reason: string | null
  /** Raycast extensions are macOS-only. */
  supportedPlatform: boolean
  /** True when the copied local extension exists in app data. */
  installed: boolean
  /** True when the local copy was installed from the current app version. */
  upToDate: boolean
  /** App-data path where ZenNotes copies the local Raycast extension. */
  extensionPath: string
  /** Bundled extension source path used for the next install, if present. */
  sourcePath: string | null
  /** Whether Raycast.app was found on this Mac. */
  raycastInstalled: boolean
  /** Whether a user-installed Node.js binary is visible to login shells. */
  nodeAvailable: boolean
  /** Whether a user-installed npm binary is visible to login shells. */
  npmAvailable: boolean
  nodePath: string | null
  npmPath: string | null
  nodeVersion: string | null
  npmVersion: string | null
  /** True when the user Node.js version meets Raycast's extension tooling requirements. */
  nodeMeetsMinimum: boolean
  /** True when npm meets Raycast's extension tooling requirements. */
  npmMeetsMinimum: boolean
  installedVersion: string | null
  bundledVersion: string
  lastInstalledAt: string | null
}

export interface AppUpdateState {
  phase: AppUpdatePhase
  /**
   * Whether the host can download and install an update itself. False for
   * installs a package manager owns (the AUR package, a tarball install):
   * there the app only reports that a newer version exists, and the user
   * installs it the way they installed ZenNotes.
   */
  installable: boolean
  currentVersion: string
  availableVersion: string | null
  releaseName: string | null
  releaseDate: string | null
  releaseNotes: string | null
  progressPercent: number | null
  transferredBytes: number | null
  totalBytes: number | null
  bytesPerSecond: number | null
  message: string
  /**
   * The original text of a failed check or download (headers, stack and
   * all), for a Details disclosure and bug reports. Never part of `message`,
   * which stays a sentence a person can act on (#1003). Optional because a
   * host that never updates itself has nothing to put here.
   */
  detail?: string | null
}

export type NoteFolder ='inbox' | 'quick' | 'archive' | 'trash'

export type PrimaryNotesLocation = 'inbox' | 'root'

/** Where a newly created Drawing/Database file is stored. (#362) */
export type FileLocationMode = 'primary' | 'active-note' | 'folder'
export interface FileLocationSetting {
  /** `primary` → the primary notes location root; `active-note` → the folder of
   *  the note you're viewing; `folder` → the `folder` subfolder of the primary
   *  location. */
  mode: FileLocationMode
  /** Subfolder of the primary notes area used when `mode === 'folder'`, e.g. `Drawings`. */
  folder?: string
}
export const DEFAULT_FILE_LOCATION: FileLocationSetting = { mode: 'primary' }
/** Where a share from the macOS Share menu is filed: `quick` → Quick Notes
 *  (the default); `primary` → the primary notes location root; `folder` → the
 *  `folder` subfolder of the primary location. No `active-note`: the app
 *  files a share with no note in view. */
export type ShareLocationMode = 'quick' | 'primary' | 'folder'
export interface ShareLocationSetting {
  mode: ShareLocationMode
  /** Vault-relative subfolder used when `mode === 'folder'`, e.g. `Clippings`. */
  folder?: string
}
export type FolderIconId =
  | 'folder'
  | 'bolt'
  | 'tray'
  | 'archive'
  | 'trash'
  | 'book'
  | 'bookmark'
  | 'calendar'
  | 'briefcase'
  | 'tag'
  | 'document'
  | 'sparkle'
  | 'code'
  | 'user'
  | 'star'
  | 'heart'
  | 'link'
  | 'lightbulb'
  | 'flask'
  | 'graduation'
  | 'music'
  | 'image'
  | 'palette'
  | 'terminal'
  | 'wrench'
  | 'globe'
  | 'map'
  | 'chart'
  | 'home'

/** Preset folder accent colors (tints the folder's sidebar icon). */
export type FolderColorId =
  | 'red'
  | 'orange'
  | 'amber'
  | 'green'
  | 'teal'
  | 'sky'
  | 'blue'
  | 'indigo'
  | 'violet'
  | 'pink'

export interface DateNotePatternSettings {
  /** Directory or date-based directory pattern inside the primary notes area. */
  directory: string
  /** Date-based title/filename pattern. */
  titlePattern?: string
  /** BCP 47 locale used for localized pattern tokens. `system` = OS/browser locale. */
  locale?: string
}

export interface DailyNotesSettings {
  enabled: boolean
  /** Directory or date-based directory pattern inside the primary notes area. */
  directory: string
  /** Date-based title/filename pattern for new daily notes. */
  titlePattern?: string
  /** BCP 47 locale used for localized pattern tokens. `system` = OS/browser locale. */
  locale?: string
  /** Prior patterns used only to recognize existing daily notes after settings changes. */
  legacyPatterns?: DateNotePatternSettings[]
  /** Template applied to new daily notes. Empty/undefined = blank note. */
  templateId?: string
  /**
   * Treat a task written inside a daily note as due on that note's date, so it
   * shows up on the calendar without typing `due:`. The line is left untouched —
   * the due date is derived. An explicit `due:` token still wins. Default `true`.
   */
  tasksDueOnNoteDate?: boolean
  /**
   * When today's daily note opens, move every unfinished task from previous
   * daily notes into it (Obsidian-style). Off by default. */
  rolloverUnfinishedTasks?: boolean
}

export interface WeeklyNotesSettings {
  enabled: boolean
  /** Directory or date-based directory pattern inside the primary notes area. */
  directory: string
  /** Date-based title/filename pattern for new weekly notes. */
  titlePattern?: string
  /** BCP 47 locale used for localized pattern tokens. `system` = OS/browser locale. */
  locale?: string
  /** Prior patterns used only to recognize existing weekly notes after settings changes. */
  legacyPatterns?: DateNotePatternSettings[]
  /** Template applied to new weekly notes. Empty/undefined = blank note. */
  templateId?: string
}

export interface MonthlyNotesSettings {
  enabled: boolean
  /** Directory or date-based directory pattern inside the primary notes area. */
  directory: string
  /** Date-based title/filename pattern for new monthly notes. */
  titlePattern?: string
  /** BCP 47 locale used for localized pattern tokens. `system` = OS/browser locale. */
  locale?: string
  /** Prior patterns used only to recognize existing monthly notes after settings changes. */
  legacyPatterns?: DateNotePatternSettings[]
  /** Template applied to new monthly notes. Empty/undefined = blank note. */
  templateId?: string
}

/**
 * Per-vault overrides for "how this vault looks" — sort order, grouping, the
 * tasks view, etc. Each key falls back to the matching global preference
 * (config.toml) when unset, so a fresh vault inherits the global default and a
 * customized one keeps its own look. Stored in `<vault>/.zennotes/vault.json`
 * so it travels with the vault. Values are kept loose here (the IPC boundary)
 * and validated in the renderer's normalizer. (#292)
 */
export interface VaultViewSettings {
  noteSortOrder?: string
  assetSortOrder?: string
  groupByKind?: boolean
  tasksViewMode?: string
  kanbanGroupBy?: string
  /** Folder board: group by the children of this folder (relative to the
   *  notes area); empty groups by each note's own folder. (#730) */
  kanbanFolderRoot?: string
  kanbanColumnTitles?: Record<string, string>
  kanbanColumnOrder?: Record<string, string[]>
  kanbanCardOrder?: Record<string, string[]>
  kanbanStatuses?: string[]
  autoReveal?: boolean
  systemFolderLabels?: Record<string, unknown>
  unifiedSidebar?: boolean
}

export interface VaultSettings {
  /**
   * The name the vault goes by in the app (#692): the sidebar header, the
   * vault switcher, the title bar, the CLI's vault list. Absent means the
   * folder's own name, which is what every vault had before. It lives in
   * vault.json rather than the app's config so it travels with the vault
   * (a `docs/` folder inside a repo can be "Acme API docs" on every machine
   * that opens it), and it is deliberately not a portable app preference for
   * the same reason. Normalized by `normalizeVaultDisplayName` in
   * shared-domain: trimmed, inner whitespace collapsed, control characters
   * dropped, capped, and omitted rather than stored empty.
   */
  displayName?: string
  primaryNotesLocation: PrimaryNotesLocation
  dailyNotes: DailyNotesSettings
  weeklyNotes: WeeklyNotesSettings
  monthlyNotes: MonthlyNotesSettings
  /** Where new Excalidraw drawings are created; absent means the default
   *  (`primary`). Read through `normalizeVaultSettings`, which fills it in. (#362) */
  drawingsLocation?: FileLocationSetting
  /** Where new databases are created; absent means the default (`primary`). (#362) */
  databasesLocation?: FileLocationSetting
  /** Where new task files (`#task`-tagged notes) are created; absent means the
   *  default (`primary`, i.e. the inbox). */
  tasksLocation?: FileLocationSetting
  /** Where shares from the macOS Share menu are filed (share-inbox.ts); absent
   *  means Quick Notes. A self-hosted server keeps it from 2.79
   *  (`supportsSharesLocation`); an older one drops it on every save, so a
   *  vault there files shares in Quick Notes. */
  sharesLocation?: ShareLocationSetting
  /** Per-vault view overrides (#292); absent/empty means "inherit global". */
  view?: VaultViewSettings
  folderIcons: Record<string, FolderIconId>
  /** Per-folder accent color, keyed by `folder:subpath` (same key as folderIcons). */
  folderColors: Record<string, FolderColorId>
  /**
   * Favorited notes and folders, pinned to the top of the sidebar. Each entry is
   * either a note's vault-relative path (e.g. `inbox/Idea.md`) or a folder key
   * `folder:subpath` (e.g. `inbox:Projects`). Folder keys always contain a `:`;
   * note paths never do (`:` is a forbidden filename char), so the two are
   * distinguishable. Order is the display order in the Favorites section.
   */
  favorites: string[]
  /**
   * Per-system-folder on-disk path overrides (#115). Maps internal folder IDs
   * to vault-relative directory names (e.g. `{ inbox: '01 - Entry', archive: 'Archive' }`).
   * Absent entries fall back to the default folder name (same as the ID).
   * Notes stored in remapped folders retain their vault-relative paths as-is
   * (e.g. `01 - Entry/Projects/Idea.md`), while `NoteMeta.folder` remains the
   * internal ID (`inbox`).
   */
  systemFolderPaths?: Partial<Record<NoteFolder, string>>
  /**
   * Tasks-system settings (#458). `excludedFolders` lists vault-relative
   * directory paths (as they exist on disk) whose notes never feed the Tasks
   * surfaces, on any runtime. Absent means nothing is excluded.
   * `includedFolders`, the Task folders (#962), narrows Tasks to the notes
   * inside the folders it lists; absent or empty means the whole vault, and
   * `excludedFolders` still applies inside them. An object rather than a bare
   * list so the deferred per-vault `mode: all | tagged` can land beside it
   * without another migration.
   */
  tasks?: { excludedFolders?: string[]; includedFolders?: string[] }
  /**
   * Typst preamble settings (#486, #562). `folder` names the directory whose
   * notes are Typst preambles, matched at any depth; absent means `typst`.
   * Those notes are Typst source rather than prose, so no scanner reads their
   * `#let` / `#var` tokens as tags on any runtime. Configurable so a vault that
   * already keeps ordinary notes in a folder called `typst` can move the
   * preambles instead of losing those notes' tags. An object rather than a bare
   * string so later preamble settings land beside it without another migration.
   */
  typstPreambles?: { folder?: string }
  /**
   * The template folder (#1024). `folder` is a vault-relative directory path
   * exactly as it exists on disk (the Tasks folder lists' shape), such as
   * `Templates`. Every note inside it, at any depth, is a template in the
   * picker, beside the built-ins and `.zennotes/templates/`, and is left out
   * of Tasks and of search. Absent means no template folder. Normalized by
   * `normalizeTemplateFolderSettings` in shared-domain; a self-hosted server
   * keeps it from 2.80 (`supportsTemplateFolder`). An object rather than a
   * bare string so later template settings land beside it.
   */
  templates?: { folder?: string }
  /**
   * The one line a day journal. `folder` is where its year notes are kept, a
   * path inside the main notes area, and the folder's name is what the app
   * calls the journal. Absent means `One line a day`. Kept in step with folder
   * renames and moves, as the folder icons are. Normalized by
   * `normalizeOneLineSettings` in shared-domain.
   */
  oneLine?: { folder?: string }
  /**
   * Link settings that belong to the vault (#1189). `wikilinkOrder` says which
   * side of an aliased `[[a|b]]` names the note: absent is Obsidian's
   * `[[note|label]]`, `alias-target` the GitLab and Gollum wiki
   * `[[label|note]]`. Stored only when it is not the default. Normalized by
   * `normalizeLinkSettings` in shared-domain; a self-hosted server that does
   * not say `supportsWikilinkOrder` drops it, so the row stays hidden there.
   * The remote clients always send it to a server (`sayLinks`), `{}` at the
   * default, since a server keeps the order it has when the key is missing.
   */
  links?: { wikilinkOrder?: 'target-alias' | 'alias-target' }
  /**
   * Harper grammar checker data that belongs to the vault: the words added to
   * its dictionary and the context hashes of ignored suggestions (digit
   * strings; see shared-domain harper-settings). Absent means nothing yet.
   * Every runtime preserves it on a settings round-trip.
   */
  harper?: { words: string[]; ignoredLints: string[] }
}

export const DEFAULT_DAILY_NOTES_DIRECTORY = 'Daily Notes'
export const DEFAULT_DAILY_NOTE_TITLE_PATTERN = 'yyyy-MM-dd'
export const DEFAULT_DAILY_NOTE_LOCALE = 'system'
export const DEFAULT_WEEKLY_NOTES_DIRECTORY = 'Weekly Notes'
export const DEFAULT_WEEKLY_NOTE_TITLE_PATTERN = "yyyy-'W'ww"
export const DEFAULT_WEEKLY_NOTE_LOCALE = 'system'
export const DEFAULT_MONTHLY_NOTES_DIRECTORY = 'Monthly Notes'
export const DEFAULT_MONTHLY_NOTE_TITLE_PATTERN = 'yyyy-MM'
export const DEFAULT_MONTHLY_NOTE_LOCALE = 'system'

export const DEFAULT_VAULT_SETTINGS: VaultSettings = {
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
  drawingsLocation: { mode: 'primary' },
  databasesLocation: { mode: 'primary' },
  tasksLocation: { mode: 'primary' },
  sharesLocation: { mode: 'quick' },
  folderIcons: {},
  folderColors: {},
  favorites: [],
  systemFolderPaths: {}
}

export interface NoteMeta {
  /** Path relative to the vault root, always POSIX-style. */
  path: string
  /** File name without extension. */
  title: string
  folder: NoteFolder
  /** Zero-based order within the parent directory as read from disk. */
  siblingOrder: number
  createdAt: number
  updatedAt: number
  size: number
  /** Extracted #tags (unique, lowercase not enforced). */
  tags: string[]
  /** Outbound [[wikilink]] targets (note titles), unique. */
  wikilinks: string[]
  /** Local indexing. Older remote hosts may omit these fields. */
  markdownHrefs?: string[]
  aliases?: string[]
  /** Outbound asset-embed targets (`![[asset]]` / `![](asset)`), unique. Used to
   *  show which notes use a given asset in the Assets view. */
  assetEmbeds: string[]
  /** True when the body references at least one local non-text asset
   *  (PDF, image, audio, video, generic file). Surfaced in the sidebar
   *  as a small paperclip hint so attachments are discoverable. */
  hasAttachments: boolean
  /** First ~200 chars of the body stripped of markdown noise, for list previews. */
  excerpt: string
  /** True when this note's own directory entry is a symlink (the file itself
   *  is linked into the vault). Notes that merely live inside a symlinked
   *  folder are not flagged — the folder carries the marker instead. */
  isSymlink?: boolean
  /** The note's bytes as a self-hosted server names them (hex SHA-256), on
   *  a remote vault's note read and write only, from a server that
   *  advertises `supportsConditionalNoteWrites`. Sent back as a write's
   *  `baseSha256` to have it refused if the note changed since (#1108). */
  sha256?: string
}

/** Options for one note write. */
export interface WriteNoteOptions {
  /** Write only if the note is still the version a read or a write
   *  returned with this `sha256`; otherwise the write fails and changes
   *  nothing. Honoured by servers with `supportsConditionalNoteWrites`; an
   *  older server and a local vault write unconditionally. */
  baseSha256?: string
}

export interface ListNotesPageRequest {
  requestId: string
  offset: number
  chunkSize?: number
}

export interface ListNotesPageResponse {
  notes: NoteMeta[]
  nextOffset: number
  done: boolean
  total: number
}

export interface NoteContent extends NoteMeta {
  /** Raw markdown body including any frontmatter. */
  body: string
}

/** One assistant edit in an agent edit record (docs/ideas/agent-edit-review.md). */
export interface AgentEditEntry {
  /** Epoch milliseconds. */
  at: number
  /** The assistant's display name, as comments carry it ("Claude Code"). */
  agent: string
  /** The MCP tool that made the edit. */
  tool: string
}

/** A change someone else made between two assistant edits. */
export interface AgentEditOutsideChange {
  from: string
  to: string
}

/** What a note said before an assistant changed it through MCP, kept beside
 *  the note at `.zennotes/agent-edits/<note>.json` until the user reviews the
 *  change. Built and read by `@shared/agent-edits`. */
export interface AgentEditRecord {
  version: 1
  before: string
  after: string | null
  edits: AgentEditEntry[]
  outside: AgentEditOutsideChange[]
}

/** A note with assistant edits to review, for the banner and the palette. */
export interface AgentEditSummary {
  notePath: string
  agent: string
  /** The newest edit, epoch milliseconds. */
  at: number
  edits: number
}

export interface NoteComment {
  id: string
  /** Path relative to the vault root for the note this comment belongs to. */
  notePath: string
  /** Zero-based editor offsets captured when the comment was created. */
  anchorStart: number
  anchorEnd: number
  /** Exact text selected when the comment was created. Used to re-anchor after edits. */
  anchorText: string
  body: string
  createdAt: number
  updatedAt: number
  resolvedAt: number | null
  /** Who wrote it. Absent for the vault's owner; an assistant's name (via the
   *  MCP server or the CLI) otherwise, so a discussion reads like one. (#738) */
  author?: string
  /** Threads a reply under a top-level comment's id. Absent on top-level comments. */
  parentId?: string | null
}

export interface NoteCommentInput {
  id?: string
  notePath: string
  anchorStart: number
  anchorEnd: number
  anchorText: string
  body: string
  createdAt?: number
  updatedAt?: number
  resolvedAt?: number | null
  author?: string
  parentId?: string | null
}

export type VaultTextSearchBackendPreference = 'auto' | 'builtin' | 'ripgrep' | 'fzf'
export type VaultTextSearchBackendResolved = 'builtin' | 'ripgrep' | 'fzf'

export interface VaultTextSearchToolPaths {
  ripgrepPath?: string | null
  fzfPath?: string | null
}

export interface VaultTextSearchCapabilities {
  ripgrep: boolean
  fzf: boolean
}

export interface VaultDemoTourResult {
  notePaths: string[]
  assetPaths: string[]
}

export interface VaultTextSearchMatch {
  /** Path relative to the vault root, always POSIX-style. */
  path: string
  /** File name without extension. */
  title: string
  folder: NoteFolder
  /** 1-based line number of the match inside the note body. */
  lineNumber: number
  /** Zero-based character offset into the raw markdown body. */
  offset: number
  /** Single-line preview of the matched line. */
  lineText: string
}

export type ImportedAssetKind = 'image' | 'pdf' | 'audio' | 'video' | 'file'

export interface AssetMeta {
  /** Vault-relative path to the asset, POSIX-style. */
  path: string
  /** File name only. */
  name: string
  kind: ImportedAssetKind
  /** Zero-based order within the parent directory as read from disk. */
  siblingOrder: number
  size: number
  updatedAt: number
}

export interface DeletedAsset {
  /** Original vault-relative path before the asset was removed. */
  path: string
  /** Original file name. */
  name: string
  /** Opaque restore token returned by the desktop bridge. */
  undoToken: string
  /** ISO timestamp of when the asset was deleted (present for 2.11+ deletes). */
  deletedAt?: string
}

export interface ImportedAsset {
  /** File name stored under the vault-root attachments directory. */
  name: string
  /** Vault-relative path to the imported asset, POSIX-style. */
  path: string
  /** Markdown override to insert into the note. */
  markdown: string
  kind: ImportedAssetKind
}

export interface PastedImageInput {
  /** Raw image bytes copied from the clipboard. */
  data: ArrayBuffer | Uint8Array
  /** Browser-provided MIME type, for example `image/png`. */
  mimeType: string
  /** Optional clipboard/file name, when the source provides one. */
  suggestedName?: string | null
}

export interface VaultInfo {
  root: string
  name: string
  /**
   * The folder's own name on disk, for a host whose `root` is not a path
   * (the phone shells describe a vault as "On this device › ZenNotes › docs").
   * The display name (#692) falls back to this when it is cleared, and the
   * Vault name field shows it as the placeholder; without it the app takes
   * the root's last path segment, which is right for every host whose root
   * is a path (desktop, the web client, a remote workspace) and wrong for
   * one whose root is a label.
   */
  folderName?: string
  /** True when this is a temporary folder session (a folder dropped on the app
   *  to read, not opened as a vault): edits save to the files in place, but no
   *  ZenNotes state is written into the folder and it isn't remembered. The
   *  renderer shows a banner and the next launch reopens the saved vault. */
  temporary?: boolean
  /** Set when this folder is the offline copy of a server's vault (#1108):
   *  the app keeps it in step with the server, so the window reads and saves
   *  it like a local vault while it names the server it belongs to. */
  mirrorOf?: RemoteMirrorOrigin
}

/** The server vault an offline copy was made from. */
export interface RemoteMirrorOrigin {
  profileId: string
  /** The saved remote's name ("Home server"), which the copy shows. */
  profileName: string
  baseUrl: string
  /** The server's sync id for the vault, from `/api/sync/manifest`. */
  vaultId: string
}

/** Where an offline copy stands, for the status bar and the profile dialog. */
export interface RemoteMirrorStatus {
  origin: RemoteMirrorOrigin
  /** Files changed in the copy that the server has not taken yet. */
  pendingChanges: number
  /** When the server last answered a sync request, or null if never. */
  lastReachedAt: number | null
  /** The last request reached the server. False means the copy is offline. */
  reachable: boolean
  /** When a sync last finished, or null before the first one. */
  lastSyncedAt: number | null
  /** Work Offline: sync is stopped on purpose until Work Online. */
  paused: boolean
  /** The server now serves a different vault than this copy was made from. */
  vaultMismatch: boolean
  /** Bytes the copy takes on this computer. */
  sizeBytes: number
}

/** The offline copy row of a saved remote. */
export interface RemoteOfflineCopyState {
  /** The server speaks the sync protocol; null when it could not be asked. */
  supported: boolean | null
  /** The version the server reported, when it answered. */
  serverVersion: string | null
  enabled: boolean
  status: RemoteMirrorStatus | null
}

/** Open-graph-ish metadata for a URL, used to render a bookmark card. All
 *  fields but `url` are best-effort; `ok: false` means the fetch failed and the
 *  card should fall back to just the link. */
export interface LinkMetadata {
  url: string
  ok: boolean
  title?: string
  description?: string
  /** Preview image URL (absolute). */
  image?: string
  /** Favicon URL (absolute). */
  favicon?: string
  /** Human site name, e.g. "GitHub". */
  siteName?: string
}

/** A markdown file opened from outside any vault (standalone editor window). */
export interface ExternalFileContent {
  /** Absolute path on disk. */
  path: string
  /** File name including extension. */
  name: string
  /** Raw markdown body. */
  body: string
}

export interface MoveExternalFileResult {
  /** Vault root the file was moved into. */
  vaultRoot: string
  /** Vault-relative path of the moved note, POSIX-style. */
  relPath: string
}

/**
 * A link clicked inside a standalone external-file window, for the host to
 * resolve against that file's own directory (#626): a `[[wikilink]]` target
 * (alias and anchors may still be attached) or a Markdown href.
 */
export type ExternalFileLink =
  | { kind: 'wikilink'; target: string }
  | { kind: 'href'; href: string }

export interface LocalVaultEntry extends VaultInfo {
  lastOpenedAt: number
}

export interface ServerCapabilities {
  version: string
  platform: ZenPlatform
  authRequired: boolean
  supportsSessionLogin: boolean
  browseRootsEnforced: boolean
  supportsVaultSelection: boolean
  supportsDirectoryBrowsing: boolean
  supportsWatch: boolean
  /** The server answers 404 (not 500) for a file that is not there. Optional
   *  because no server before 2.20.2 said so, and its ABSENCE is the useful
   *  half: it marks the servers whose 500 might only mean "missing". */
  reportsMissingAsNotFound?: boolean
  /** The full asset mutation family incl. the deleted-assets store
   *  (delete/duplicate/restore/purge). Absent on servers before 2.24, which
   *  is what turns a bare 404 into a "server needs an update" message. */
  supportsAssetOps?: boolean
  /** Server-side workflow file CRUD plus journalled apply/undo. Absent before
   *  2.29, where the web client must keep Workflows read-only. */
  supportsWorkflows?: boolean
  /** Custom-template CRUD under `.zennotes/templates/` (the `/templates`
   *  routes), the same files the desktop keeps for a local vault. Absent
   *  before 2.46, which keeps Settings, Templates read-only on the web client
   *  and on a desktop connected to that server (#723). */
  supportsCustomTemplates?: boolean
  /** vault.json's `sharesLocation` survives the server's settings round
   *  trip. Absent before 2.79, whose settings save drops it, so the desktop
   *  keeps Default shares location hidden and the Share sheet says Quick
   *  Notes for a vault on such a server. */
  supportsSharesLocation?: boolean
  /** vault.json's `templates.folder` survives the server's settings round
   *  trip, and the server leaves that folder out of its task scan and text
   *  search. Absent before 2.80, whose settings save drops it, so Settings
   *  keeps the Template folder row hidden for a vault on such a server. */
  supportsTemplateFolder?: boolean
  /** vault.json's `oneLine.folder` survives the server's settings round trip
   *  and follows a folder rename. Absent on a server that would drop it, where
   *  the journal keeps its first name. */
  supportsOneLineFolder?: boolean
  /** vault.json's `links.wikilinkOrder` (#1189) survives the server's
   *  settings round trip. Absent on a server that would drop it, where the
   *  vault keeps the default `[[note|label]]` order. */
  supportsWikilinkOrder?: boolean
  /** `POST /api/folders/move` moves a whole folder between the notes area and
   *  the Archive (#1188). Absent on a server without it, where the clients
   *  leave Move to Archive out of a folder's menu. */
  supportsFolderMove?: boolean
  /** Note reads and writes return `sha256`, and a write that sends it back
   *  as `baseSha256` is refused with 409 when the note changed in between
   *  (#1108). Absent before the server release that added it, which ignores
   *  the field and writes unconditionally. */
  supportsConditionalNoteWrites?: boolean
  /** The sync protocol version (#1108): 1 serves `/api/sync/manifest`,
   *  `changes` and `mutations`, which an offline copy needs; 2 adds
   *  `/api/sync/revision`, the base a three-way merge needs. Absent before
   *  server 2.91.1. */
  supportsSync?: number
}

export interface ServerSessionStatus {
  authenticated: boolean
  authRequired: boolean
  supportsSessionLogin: boolean
}

export type WorkspaceMode = 'local' | 'remote'

export interface RemoteWorkspaceInfo {
  mode: WorkspaceMode
  baseUrl: string | null
  authConfigured: boolean
  capabilities: ServerCapabilities | null
  profileId: string | null
  /** Why the configured remote workspace failed to connect at boot, or null
   *  when it connected (or was never tried). Lets the renderer show a
   *  reconnect screen instead of the first-boot Welcome (a configured
   *  workspace that is unreachable is not the same as no workspace). */
  bootError: string | null
}

/** One extra header sent to a remote workspace's server (#1091). The values
 *  are secrets: they go to main and never come back to a renderer. */
export interface RemoteHeaderInput {
  name: string
  value: string
}

export interface RemoteWorkspaceProfile {
  id: string
  name: string
  baseUrl: string
  hasCredential: boolean
  /** The names of the extra headers saved for this remote, never their
   *  values. Absent on hosts without remote headers. */
  headerNames?: string[]
  vaultPath: string | null
  lastConnectedAt: number | null
}

export interface RemoteWorkspaceProfileInput {
  id?: string
  name?: string
  baseUrl: string
  authToken?: string | null
  clearAuthToken?: boolean
  /** Replaces the saved headers when given (an empty list removes them);
   *  absent keeps what is saved, the way a blank token does. */
  headers?: RemoteHeaderInput[] | null
  vaultPath?: string | null
}

export interface DirectoryBrowseEntry {
  name: string
  path: string
}

export interface DirectoryBrowseShortcut {
  label: string
  path: string
}

export interface DirectoryBrowseResult {
  currentPath: string
  parentPath: string | null
  entries: DirectoryBrowseEntry[]
  shortcuts: DirectoryBrowseShortcut[]
}

/** One file or folder that moved whole when a folder changed area (#1188).
 *  Paths are vault-relative. Usually the folder itself; more when it was merged
 *  into one already there. */
export interface FolderMoveStep {
  from: string
  to: string
  directory: boolean
}

export interface FolderEntry {
  /** Top-level folder (inbox / quick / archive / trash). */
  folder: NoteFolder
  /** POSIX subpath relative to the top-level folder, "" for the top-level itself. */
  subpath: string
  /** Zero-based order within the parent directory as read from disk. */
  siblingOrder: number
  /** True when this folder's own directory entry is a symlink into the vault. */
  isSymlink?: boolean
}

export type VaultChangeKind = 'add' | 'change' | 'unlink'
/** `resync` is synthesized client-side after a change-feed gap (a dropped
 *  watch socket that reconnected): anything may have happened while the feed
 *  was down, so the renderer re-pulls every surface the feed keeps fresh.
 *  Servers never emit it. */
/** `templates` is a custom template under `.zennotes/templates/` changing on
 *  disk; the path is that file's vault-relative path, and the client re-lists
 *  templates rather than notes. */
/** `agent-edits` is a note's agent edit record under `.zennotes/agent-edits/`
 *  changing (an assistant edited the note through MCP, or a review moved on);
 *  like `comments`, the path is the NOTE's vault-relative path. */
export type VaultChangeScope =
  | 'content'
  | 'vault-settings'
  | 'comments'
  | 'agent-edits'
  | 'database'
  | 'folder'
  | 'templates'
  | 'resync'

export interface VaultChangeEvent {
  kind: VaultChangeKind
  path: string
  folder: NoteFolder
  scope?: VaultChangeScope
}
