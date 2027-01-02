import {
  app,
  autoUpdater as nativeAutoUpdater,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  powerMonitor,
  protocol,
  screen,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type WebContents,
} from "electron";
import { AsyncLocalStorage } from "node:async_hooks";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { openAsBlob, promises as fsp, watch as watchPath } from "node:fs";
import { homedir, hostname } from "node:os";
import path from "node:path";
import { showOpenDialog } from "./open-dialog";
import {
  createTaskReminderScheduler,
  type TaskReminderScheduler,
} from "./task-reminders";
import type { TaskReminderTarget } from "@zennotes/bridge-contract/tasks";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { IPC } from "@shared/ipc";
import { flashPdfLocation, readPdfViewLocation } from "./pdf-view-location";
import { openExternalUrl } from "./external-urls";
import type {
  CloudAccountStatus,
  CloudBackupItemsQuery,
  CloudPublishNoteInput,
  CloudSyncBootstrapConflict,
  CloudSyncBootstrapConflictResolution,
  CloudSyncPendingConflictResolution,
  CloudSyncSettingsChoice,
} from "@zennotes/bridge-contract/cloud-sync";
import type {
  NoteMeta,
  NoteCommentInput,
  WriteNoteOptions,
  NoteFolder,
  DeletedAsset,
  ExternalFileContent,
  MoveExternalFileResult,
  PastedImageInput,
  LocalVaultEntry,
  RemoteWorkspaceInfo,
  RemoteWorkspaceProfile,
  RemoteWorkspaceProfileInput,
  ServerCapabilities,
  RemoteMirrorOrigin,
  RemoteOfflineCopyState,
  VaultSettings,
  VaultChangeEvent,
  VaultInfo,
  VaultTextSearchBackendPreference,
  VaultTextSearchToolPaths,
} from "@shared/ipc";
import {
  absolutePath,
  appendToNote,
  archiveNote,
  createFolder,
  createNote,
  createExcalidraw,
  convertObsidianExcalidraw,
  deleteAsset,
  DEFAULT_QUICK_CAPTURE_HOTKEY,
  deleteFolder,
  deleteNote,
  describeVault,
  duplicateAsset,
  duplicateFolder,
  duplicateNote,
  emptyTrash,
  ensureVaultLayout,
  forgetLocalVault,
  folderAbsolutePath,
  generateDemoTour,
  getVaultSettings,
  hasAssetsDir,
  importExternalNote,
  importFiles,
  importPastedImage,
  pastedImageFilename,
  invalidateNoteMetaCache,
  invalidateVaultSettingsCache,
  vaultChangeAffectsSettings,
  invalidateVaultTextSearchCache,
  listAssets,
  listFolders,
  listNotes,
  loadConfig,
  onConfigSaved,
  moveNote,
  moveAsset,
  moveToTrash,
  trashNoteToSystem,
  readNoteComments,
  readNote,
  moveFolder,
  renameFolder,
  renameNote,
  renameAsset,
  removeDemoTour,
  restoreDeletedAsset,
  listDeletedAssets,
  purgeDeletedAsset,
  emptyDeletedAssets,
  restoreFromTrash,
  searchVaultTextCapabilities,
  searchVaultText,
  writeFileAtomic,
  setVaultSettings,
  rootContentHiddenByInboxMode,
  settleSeededInbox,
  type PersistedRemoteWorkspaceConfig,
  type PersistedRemoteWorkspaceProfile,
  type PersistedWindowState,
  rememberLocalVault,
  renameLocalVault,
  updateConfig,
  unarchiveNote,
  vaultInfo,
  writeNoteComments,
  writeNote,
} from "./vault";
import {
  listAgentEditRecords,
  readAgentEditRecord,
  writeAgentEditRecord,
} from "./agent-edit-files";
import { parseAgentEditRecord } from "@shared/agent-edits";
import {
  formatRemoteHeaders,
  parseRemoteHeaders,
  type RemoteHeader,
} from "@shared/remote-headers";
import {
  initAppConfig,
  getPortableConfigSnapshot,
  setPortableConfig,
  getConfigFilePath,
  ensureConfigFile,
  getConfigDir,
} from "./app-config";
import {
  getCustomThemesDir,
  ensureCustomThemesDir,
  listCustomThemes,
  startWatchingCustomThemes,
  deleteCustomTheme,
  customThemeRevealTarget,
  createCustomTheme,
  resolveThemeAssetPath,
} from "./custom-themes";
import {
  ensureOverridesDir,
  listOverrides,
  startWatchingOverrides,
  overrideRevealTarget,
  deleteOverride,
} from "./overrides";
import type { AppConfigPortable } from "@shared/app-config";
import type { CustomTheme } from "@shared/custom-themes";
import type { Override } from "@shared/overrides";
import type {
  CustomCodeLanguage,
  CustomCodeLanguageInstallInput,
  CustomCodeLanguageUpdateInput,
} from "@shared/custom-code-languages";
import {
  ensureCustomCodeLanguagesDir,
  listCustomCodeLanguages,
  installCustomCodeLanguage,
  updateCustomCodeLanguage,
  deleteCustomCodeLanguage,
  customCodeLanguageRevealTarget,
  startWatchingCustomCodeLanguages,
} from "./custom-code-languages";
import {
  listCustomTemplates,
  readCustomTemplate,
  writeCustomTemplate,
  deleteCustomTemplate,
} from "./templates";
import type { WriteTemplateInput } from "@zennotes/bridge-contract/templates";
import {
  deleteWorkflowFile,
  listWorkflowFiles,
  readWorkflowImportFile,
  safeExportFilename,
  writeWorkflowFile,
} from "./workflows";
import {
  applyWorkflowOps,
  deleteWorkflowRuns,
  listWorkflowRuns,
  undoWorkflowRun,
} from "./workflow-apply";
import { renderNoteDocx, type ResolvedImage } from "./note-docx";
import { writeMarkdownExport } from "./note-markdown-export";
import { printHeadingLook } from "@shared/heading-styles";
import { isDrawingEmbedTarget } from "@shared/embed-size";
import type {
  ApplyWorkflowInput,
  ExportWorkflowInput,
  ImportedWorkflowFile,
  WriteWorkflowInput,
} from "@zennotes/bridge-contract/workflows";
import {
  deleteCloudServiceSecret,
  deleteCloudAccountKeySecrets,
  getCloudAccountKeySecret,
  setCloudAccountKeySecret,
  deleteCloudAccountKeySecret,
  deleteRemoteWorkspaceHeaders,
  deleteRemoteWorkspaceSecret,
  getCloudServiceSecret,
  getRemoteWorkspaceHeaders,
  getRemoteWorkspaceSecret,
  setCloudServiceSecret,
  setRemoteWorkspaceHeaders,
  setRemoteWorkspaceSecret,
} from "./secret-store";
import { CloudAuthManager, resolveCloudBaseUrl } from "@zennotes/cloud-node/cloud-auth";
import { shouldForceGnomeLibsecret } from "./linux-password-store";
import { CloudAuthLoopbackServer } from "@zennotes/cloud-node/cloud-auth-loopback";
import type { DesktopPublishAssetFiles } from "@zennotes/cloud-node/cloud-publish-assets";
import { createCloudSyncClient } from "@zennotes/cloud-node/cloud-sync-client";
import { DesktopCloudSyncService } from "@zennotes/cloud-node/cloud-sync-service";
import { refuseCommandLineFolder } from "./cloud-other-host";
import { RemoteMirrorSyncService } from "./remote-mirror/service";
import { remoteMirrorAttachmentOfflineMessage } from "@zennotes/shared-domain/remote-mirror-copy";
import type {
  CloudAccountKeyStore,
  CloudEncryptionSecret,
  StoredCloudAccountKey,
} from "@zennotes/shared-domain/cloud-e2ee-account";
import {
  describeCloudError,
  encodeCloudErrorMessage,
} from "@zennotes/shared-domain/cloud-error-copy";
import { CloudSyncWindowBarrier } from "./cloud-sync-window-barrier";
import { scanAllTasks, scanTasksForPath } from "./tasks";
import {
  readDatabase,
  writeDatabaseRows,
  writeDatabaseSchema,
  createDatabase,
  renameDatabase,
  createRecordPage,
  listDatabases,
} from "./databases";
import {
  createDatabaseOps as createSharedDatabaseOps,
  type DatabaseOps as SharedDatabaseOps,
} from "@shared/database-ops";
import { createAbsenceAwareReader } from "@shared/remote-absence";
import { rewriteNoteOnServer, validBaseSha256 } from "@shared/remote-conditional-write";
import type {
  DatabaseSeed,
  DatabaseSidecar,
  DbRow,
} from "@shared/databases";
import { VaultWatcher } from "./watcher";
import { WindowVaultRegistry } from "./window-vaults";
import { windowFrameOptions } from "./window-frame";
import { resolveKnownVaultRoot } from "./known-vault-root";
import { registerEphemeralRoot, isEphemeralRoot } from "./ephemeral-vaults";
import {
  clearUndoHistories,
  pruneUndoHistories,
  readUndoHistory,
  writeUndoHistory,
} from "./undo-history-store";
import { renderTikz } from "./tikz";
import { fetchLinkMetadata } from "./link-metadata";
import {
  drainShareInbox,
  remoteShareKey,
  SHARE_CAPTURES_FOLDER,
  shareInboxFromInfoPlist,
  shareVaultsFile,
  withShareDestinations,
  writeShareVaults,
} from "./share-inbox";
import { resolveShareLocation, shareLocationLabel } from "@shared/share-location";
import { createClipLinkHandler, type ClipWindow } from "./clip-links";
import type { ShareTarget } from "./share-inbox";
import { BUILTIN_TEMPLATES } from "@shared/builtin-templates";
import { findTemplate, mergeTemplates, parseCustomTemplate } from "@shared/template-files";
import { renderTemplate } from "@renderer/lib/template-render";
import {
  RemoteRequestError,
  RemoteServerClient,
  secureServerAddress,
  syncServerAddress,
} from "./remote/server-client";
import {
  getMcpClientStatuses,
  getMcpServerRuntime,
  installMcpForClient,
  uninstallMcpForClient,
} from "./mcp-integrations";
import {
  followAppServerToken,
  getServerTokenState,
  moveServerToken,
  removeServerToken,
  shareServerToken,
  type ServerTokenPaths,
  type ServerTokenTarget,
} from "./mcp-server-token";
import {
  exportAgentSkills,
  getAgentSkillsStatuses,
  installAgentSkills,
  refreshInstalledAgentSkills,
  uninstallAgentSkills,
  type AgentSkillsContext,
} from "./agent-skills";
import { AGENT_SKILLS_BUNDLE } from "./agent-skills-bundle";
import {
  isAgentSkillsClientId,
  type AgentSkillsClientId,
} from "@shared/agent-skills-clients";
import { normalizeBaseUrl } from "./remote/connection";
import { httpsAddressFor, sameServerAddress } from "@shared/server-address";
import {
  getCliInstallStatus,
  installCli,
  migrateInstalledCli,
  migrateLegacyCliLink,
  uninstallCli,
} from "./cli-install";
import {
  checkForCliUpdate,
  getCliUpdateState,
  scheduleCliUpdateChecks,
  setCliAutoUpdate,
} from "./cli-update";
import {
  getRaycastExtensionStatus,
  installRaycastExtension,
} from "./raycast-integration";
import { sendUsageCount } from "./usage-count";
import { unsplash } from "./unsplash";
import { notionImport } from "./notion-import";
import { obsidianImport } from "./obsidian-import";
import { logseqImport } from "./logseq-import";
import {
  hideTray,
  parseTraySyncStatus,
  SessionEndWatch,
  setTraySyncStatus,
  shouldHideOnClose,
  showTray,
} from "./tray";
import {
  UnsavedNotesLedger,
  unsavedNotesPrompt,
} from "./unsaved-notes-guard";
import { shouldQuitWithOnlyQuickCaptureLeft } from "./last-window";
import { quickCaptureBoundsOnDisplay } from "./quick-capture-placement";
import {
  checkForAppUpdates,
  describeInstall,
  downloadAppUpdate,
  getAppUpdateState,
  initAppUpdater,
  installAppUpdate,
  scheduleBackgroundAppUpdateCheck,
} from "./updater";
import { showClickableNotification } from "./native-notification";
import {
  createInstalledBundleGuard,
  replacedBundleDialog,
  staleBundlePageHtml,
} from "./installed-bundle";
import type { McpClientId, McpInstructionsPayload } from "@shared/mcp-clients";
import {
  instructionsFilePath,
  readCustomInstructions,
  writeCustomInstructions,
  MCP_SERVER_INSTRUCTIONS,
} from "../mcp/instructions-store";
import { recordBootMark, recordMainPerf } from "./perf";
import {
  cloudSignInUsesLoopback,
  parseCloudAuthDeepLink,
  parseOpenNoteDeepLink,
  parseQuickCaptureDeepLink,
  registersDeepLinkSchemeAtLaunch,
  ZENNOTES_DEEP_LINK_SCHEME,
} from "./deep-links";
import {
  argvRequestsNewWindow,
  isMarkdownFilePath,
  MARKDOWN_FILE_EXTENSIONS,
  candidatePathsFromArgv,
  resolveMarkdownOpenTarget,
} from "./file-open";
import { isStandaloneLink, resolveStandaloneLink } from "./standalone-links";
import { trustSystemCertificates } from "./system-trust";
import { findMcpEntryLaunch } from "./mcp-launch-guard";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

// An MCP client started `ZenNotes <...>/out/main/mcp.js` but lost
// ELECTRON_RUN_AS_NODE on the way (Codex's exec-server does), so Electron
// booted the app instead of the script. Run the MCP entry as plain Node in a
// child that shares our stdio, never open a window or take the
// single-instance lock, and exit with the child. Rationale in
// mcp-launch-guard.ts.
const mcpEntryLaunch = findMcpEntryLaunch({
  argv: process.argv,
  env: process.env,
  mainDir: __dirname,
  defaultApp:
    (process as NodeJS.Process & { defaultApp?: boolean }).defaultApp === true,
  platform: process.platform,
});
if (mcpEntryLaunch) {
  // stdout belongs to the MCP protocol now: anything this process still logs
  // while the rest of the module loads goes to stderr instead.
  process.stdout.write = process.stderr.write.bind(process.stderr);
  app.dock?.hide();
  const mcpChild = spawn(
    process.execPath,
    [mcpEntryLaunch.entry, ...mcpEntryLaunch.args],
    {
      stdio: "inherit",
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      windowsHide: true,
    },
  );
  // Electron quits on SIGTERM/SIGINT before a JS handler sees them, so stop
  // the child whenever this process goes, however it goes.
  process.on("exit", () => {
    if (mcpChild.exitCode === null && mcpChild.signalCode === null) {
      mcpChild.kill();
    }
  });
  mcpChild.on("error", (err) => {
    console.error("[zennotes-mcp] could not start the MCP server", err);
    app.exit(1);
  });
  mcpChild.on("exit", (code, signal) => app.exit(code ?? (signal ? 1 : 0)));
}

// First point our code runs: everything before this is Electron/Node binary
// startup (and, on Linux AppImages, the runtime's FUSE mount).
recordBootMark("main.boot.module-loaded");
const LOCAL_ASSET_SCHEME = "zen-asset";
const THEME_ASSET_SCHEME = "zen-theme";
const EXCALIDRAW_ASSET_SCHEME = "zen-excalidraw";
// Serves the Typst renderer's bundled assets (the compiler + renderer WASM and
// the New Computer Modern fonts) to the renderer. On the packaged app the window
// loads over file://, whose opaque origin makes the CSP `connect-src 'self'`
// reject a plain fetch of these assets, so the Typst renderer requests them
// through this scheme instead (added to connect-src in the renderer's
// index.html). Web keeps fetching the same-origin http assets.
const TYPST_ASSET_SCHEME = "zen-typst";
// Harper's grammar checker fetches its wasm from a worker; same delivery as Typst.
const HARPER_ASSET_SCHEME = "zen-harper";

const PRIVILEGED_ASSET_PRIVILEGES = {
  standard: true,
  secure: true,
  supportFetchAPI: true,
  stream: true,
  corsEnabled: true,
} as const;

protocol.registerSchemesAsPrivileged([
  { scheme: LOCAL_ASSET_SCHEME, privileges: PRIVILEGED_ASSET_PRIVILEGES },
  { scheme: THEME_ASSET_SCHEME, privileges: PRIVILEGED_ASSET_PRIVILEGES },
  { scheme: EXCALIDRAW_ASSET_SCHEME, privileges: PRIVILEGED_ASSET_PRIVILEGES },
  { scheme: TYPST_ASSET_SCHEME, privileges: PRIVILEGED_ASSET_PRIVILEGES },
  { scheme: HARPER_ASSET_SCHEME, privileges: PRIVILEGED_ASSET_PRIVILEGES },
]);

// The archive this process booted from, watched for a package manager
// replacing it while ZenNotes runs. Captured here, before any window loads,
// because what it defends is the header Electron cached at startup (see
// installed-bundle.ts). Unpackaged runs get an inert guard.
const installedBundle = createInstalledBundleGuard(
  app.isPackaged && app.getAppPath().endsWith(".asar")
    ? app.getAppPath()
    : null,
);

let mainWindow: BrowserWindow | null = null;
let mainWindowReadyForAppEvents = false;
let creatingMainWindow: Promise<BrowserWindow> | null = null;
// "Keep running in the tray" (#947), mirrored from the persisted config so a
// window's close handler can decide synchronously.
let keepRunningInTray = false;
// Set once the app is really exiting, so close-to-tray stands aside: the
// tray's Quit, Cmd+Q, or an update's restart.
let appQuitting = false;
// Windows signing out, restarting or shutting down stands it aside too, but
// only while the session is really ending: a cancelled sign-out lapses.
const sessionEnd = new SessionEndWatch();
// Workspace windows a close hid to the tray, so the tray brings back exactly
// those and never a window that is still loading behind `show: false`.
const trayHiddenWindowIds = new Set<number>();
// Notes whose save failed in each window (#1108): their buffers are the only
// copy, so a quit or a close asks first. Once the user says to leave anyway,
// the windows that quit closes do not ask again.
const unsavedNotes = new UnsavedNotesLedger();
let unsavedNotesLeaveConfirmed = false;
let unsavedNotesPromptOpen = false;
// An update install drives its own quit (Squirrel.Mac closes the windows
// itself, electron-updater relaunches); a question in the middle of that
// would stall it, so the guard stands aside once the user chose to install.
let installingUpdate = false;
let currentVault: VaultInfo | null = null;
let currentWorkspaceMode: "local" | "remote" = "local";
let remoteWorkspaceConfig: PersistedRemoteWorkspaceConfig | null = null;
let currentRemoteWorkspaceProfileId: string | null = null;
// Set when the configured remote workspace could not be reached at boot (or
// on an explicit retry); cleared by any successful connect. Rides on
// RemoteWorkspaceInfo so the renderer can offer reconnect instead of Welcome.
let remoteWorkspaceBootError: string | null = null;
let remoteWorkspaceClient: RemoteServerClient | null = null;
let remoteServerCapabilities: ServerCapabilities | null = null;
let stopRemoteVaultWatch: (() => void) | null = null;
const ipcWindowContext = new AsyncLocalStorage<BrowserWindow>();
const windowVaults = new WindowVaultRegistry({
  makeWatcher: () => new VaultWatcher(),
  invalidateVault: (root, ev) => {
    invalidateNoteMetaCache(
      root,
      ev.scope === "vault-settings" ? undefined : ev.path,
    );
    invalidateVaultTextSearchCache(root);
    // Only for events that can actually change the settings: this cache backs
    // a whole-root readdir that every note read and write already awaits, so
    // dropping it per event made a save burst pay for one listing per file.
    if (vaultChangeAffectsSettings(ev)) {
      invalidateVaultSettingsCache(root);
      scheduleShareVaultsRefresh();
      scheduleSeededInboxSettle(root);
    }
  },
  sendVaultChange: (windowId, ev) => {
    const win = BrowserWindow.fromId(windowId);
    if (!win || win.isDestroyed()) return;
    win.webContents.send(IPC.VAULT_ON_CHANGE, ev);
  },
});
// A copy arrives as a burst of root-level events; one look after it is enough.
const SEEDED_INBOX_SETTLE_DELAY_MS = 400;
const seededInboxSettles = new Map<string, NodeJS.Timeout>();
function scheduleSeededInboxSettle(root: string): void {
  clearTimeout(seededInboxSettles.get(root));
  seededInboxSettles.set(
    root,
    setTimeout(() => {
      seededInboxSettles.delete(root);
      void settleSeededInbox(root).catch((err) =>
        console.error("settling a seeded inbox failed", err),
      );
    }, SEEDED_INBOX_SETTLE_DELAY_MS),
  );
}

const DEFAULT_WINDOW_WIDTH = 1280;
const DEFAULT_WINDOW_HEIGHT = 820;
// A tiling window manager can give a window less than its minimum. The page is
// then still laid out at the minimum, and whatever is past the tile is cut off
// (#1164). On Linux, where such window managers live, the minimum is therefore
// far below a useful tile. Elsewhere it is the smallest size Settings fits in.
const MIN_WINDOW_WIDTH = process.platform === "linux" ? 360 : 640;
const MIN_WINDOW_HEIGHT = process.platform === "linux" ? 300 : 400;
const WINDOW_STATE_PERSIST_DELAY_MS = 150;
const DEFAULT_ZOOM_FACTOR = 1;
const MIN_ZOOM_FACTOR = 0.5;
const MAX_ZOOM_FACTOR = 3;
const ZOOM_STEP = 0.1;
const MAC_WINDOW_BACKGROUND_COLOR = "#1f1f1f";
const MAIN_WINDOW_TABBING_IDENTIFIER = "zennotes-vault-window";
const APP_WEBSITE_URL = "https://zennotes.org";
const APP_DISCORD_URL = "https://discord.gg/W4fWzapKS6";
const APP_REPOSITORY_URL = "https://github.com/ZenNotes/zennotes";
const APP_RELEASES_URL = "https://github.com/ZenNotes/zennotes/releases/latest";
const APP_ISSUES_URL = "https://github.com/ZenNotes/zennotes/issues";
const userDataPathOverride = process.env["ZENNOTES_USER_DATA_PATH"]?.trim();
if (
  userDataPathOverride &&
  (process.env["ZEN_PERF"] === "1" || !app.isPackaged)
) {
  app.setPath("userData", path.resolve(userDataPathOverride));
}
let currentZoomFactor = DEFAULT_ZOOM_FACTOR;
const pendingOpenNoteRequests: string[] = [];
const pendingFloatingNoteRequests: string[] = [];
const pendingCloudAuthCallbacks: NonNullable<
  ReturnType<typeof parseCloudAuthDeepLink>
>[] = [];
let flushingFloatingNoteRequests = false;
let flushingCloudAuthCallbacks = false;
let cloudAuthManager: CloudAuthManager | null = null;
let cloudAuthLoopbackServer: CloudAuthLoopbackServer | null = null;
let cloudSyncService: DesktopCloudSyncService | null = null;
// Markdown files handed to us by the OS (Finder "Open With", a file
// double-click, drag onto the dock, or a Windows/Linux argv launch).
// `newWindow` is the `--new-window` ask (#815): open a fresh window even when
// one already shows the same vault or folder, instead of raising that one.
const pendingFileOpens: {
  absPath: string;
  reuseMainWindow: boolean;
  newWindow: boolean;
}[] = [];
// windowId -> absolute path of the standalone external file it edits.
const externalFileWindows = new Map<number, string>();
// Per-window renderer readiness, so note-open requests can target any
// window (not just the main one) without racing the renderer mount.
const readyWindowIds = new Set<number>();
const pendingWindowNoteOpens = new Map<number, string[]>();
let appStartupComplete = false;
const gotSingleInstanceLock =
  !mcpEntryLaunch && app.requestSingleInstanceLock();
// A denied lock means ZenNotes is already running and our argv has already
// been handed to it: requestSingleInstanceLock delivers the notification
// synchronously before returning false. Exit right here rather than waiting
// for `ready` — on macOS (Electron 41) a lock-losing process doesn't get
// `ready` for ~90 seconds, so quitting from whenReady left every `zn open`
// against a running app as a zombie in the Dock for a minute and a half,
// and a burst of opens looked like ZenNotes multiplying (#511). app.exit
// skips before-quit/will-quit, which is correct: this process created
// nothing to clean up.
if (!gotSingleInstanceLock && !mcpEntryLaunch) {
  app.exit(0);
}

function getCloudAuthManager(): CloudAuthManager {
  cloudAuthManager ??= new CloudAuthManager({
    storageDirectory: path.join(app.getPath("userData"), "cloud"),
    appVersion: app.getVersion(),
    deviceName: `ZenNotes Desktop on ${hostname() || "this computer"}`,
    openExternal: async (url) => await shell.openExternal(url),
    getSecret: getCloudServiceSecret,
    setSecret: setCloudServiceSecret,
    // Signing out also forgets this device's end-to-end encryption keys for
    // that service; the passphrase or recovery key unlocks it again.
    deleteSecret: async (baseUrl) => {
      await deleteCloudServiceSecret(baseUrl);
      await deleteCloudAccountKeySecrets(baseUrl);
    },
    allowInsecureLocalDevelopment: !app.isPackaged,
  });
  return cloudAuthManager;
}

function getCloudAuthLoopbackServer(): CloudAuthLoopbackServer {
  cloudAuthLoopbackServer ??= new CloudAuthLoopbackServer();
  return cloudAuthLoopbackServer;
}

function getCloudSyncService(): DesktopCloudSyncService {
  cloudSyncService ??= new DesktopCloudSyncService({
    storageDirectory: path.join(app.getPath("userData"), "cloud-sync"),
    accountStatus: () => getCloudAuthManager().status(),
    getSecret: getCloudServiceSecret,
    createClient: (baseUrl, token, options) =>
      createCloudSyncClient(baseUrl, token, fetch, options),
    withWindowSync: (root, run) => cloudSyncWindowBarrier.run(root, run),
    // The sync service applies settings in one case, a settings conflict
    // answered with the Cloud's copy, and it goes through the vault layer.
    setVaultSettings,
    accountKeyStore: (account) => cloudAccountKeyStore(account.base_url, account.user.email),
  });
  return cloudSyncService;
}

/**
 * This device's unlocked end-to-end encryption key for one account, in the
 * OS-protected secret store. It never crosses to the renderer.
 */
function cloudAccountKeyStore(baseUrl: string, email: string): CloudAccountKeyStore {
  return {
    load: async () => {
      const raw = await getCloudAccountKeySecret(baseUrl, email);
      if (!raw) return null;
      try {
        const value = JSON.parse(raw) as StoredCloudAccountKey;
        return value?.format === 1 && typeof value.key === "string" && Number.isInteger(value.version)
          ? value
          : null;
      } catch {
        return null;
      }
    },
    save: async (value) => {
      if (!(await setCloudAccountKeySecret(baseUrl, email, JSON.stringify(value)))) {
        throw new Error(
          "ZenNotes could not store the encryption key securely on this device. Check that the system keychain is available.",
        );
      }
    },
    clear: () => deleteCloudAccountKeySecret(baseUrl, email),
  };
}

/** IPC arguments are untrusted: exactly one of the two secrets, as text. */
function encryptionSecret(value: unknown): CloudEncryptionSecret {
  const record =
    value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (record && typeof record.passphrase === "string" && !("recoveryWords" in record)) {
    return { passphrase: record.passphrase };
  }
  if (record && typeof record.recoveryWords === "string" && !("passphrase" in record)) {
    return { recoveryWords: record.recoveryWords };
  }
  throw new Error("Enter your encryption passphrase or recovery key.");
}

/**
 * A published note's attachments, by the vault-relative paths the renderer
 * names: resolved through the vault's traversal guard, never trusted as given.
 */
function publishAssetFiles(): DesktopPublishAssetFiles {
  return {
    localPath: (rel) =>
      isRemoteWorkspaceActive()
        ? null
        : absolutePath(requireVault().root, String(rel ?? "")),
    readRemote: async (rel) => {
      const response =
        await requireRemoteWorkspaceClient().fetchAssetResponse(String(rel ?? ""));
      return new Uint8Array(await response.arrayBuffer());
    },
  };
}

function requireLocalCloudVaultRoot(): string {
  if (isRemoteWorkspaceActive()) {
    throw new Error("ZenNotes Cloud sync is only available for local vaults.");
  }
  const vault = requireVault();
  // Two engines on one folder would each read the other's writes as edits.
  if (vault.mirrorOf || isRemoteMirrorPath(vault.root)) {
    throw new Error(
      `This window shows the offline copy of ${vault.mirrorOf?.profileName ?? "a server vault"}, which syncs with that server. ZenNotes Cloud syncs local vaults.`,
    );
  }
  if (vault.temporary) {
    throw new Error(
      "Save this folder as a local vault before enabling ZenNotes Cloud sync.",
    );
  }
  return vault.root;
}

/**
 * The vault's folder, for everything that makes this app a sync client of
 * it: linking, syncing, and whatever writes into the folder or sends what is
 * in it (settling a waiting file, restoring a backup, encrypting the vault).
 * The command line client may already be the folder's sync client on this
 * computer, and a folder has room for one. Reading, and unlinking, which is
 * the way out, stay open.
 */
async function requireUncontestedCloudVaultRoot(): Promise<string> {
  const root = requireLocalCloudVaultRoot();
  await refuseCommandLineFolder(root);
  return root;
}

/**
 * The renderer's question about a backup's notes, rebuilt from fields checked
 * here. The service refuses a search longer than 200 characters as well.
 */
function cloudBackupItemsQuery(raw: unknown): CloudBackupItemsQuery {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("Invalid backup notes query.");
  }
  const { page, search } = raw as { page?: unknown; search?: unknown };
  if (
    page !== undefined &&
    !(typeof page === "number" && Number.isSafeInteger(page) && page > 0)
  ) {
    throw new Error("Invalid backup notes page.");
  }
  if (
    search !== undefined &&
    (typeof search !== "string" || search.length > 200)
  ) {
    throw new Error("Invalid backup notes search.");
  }
  return { page, search };
}

function broadcastCloudAccountChange(
  status: Awaited<ReturnType<CloudAuthManager["status"]>>,
): void {
  if (status.state === "connected") cloudSyncService?.resume();
  else cloudSyncService?.stop();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed())
      win.webContents.send(IPC.CLOUD_ACCOUNT_ON_CHANGE, status);
  }
}

function queueCloudAuthCallback(
  request: NonNullable<ReturnType<typeof parseCloudAuthDeepLink>>,
): void {
  pendingCloudAuthCallbacks.push(request);
  if (app.isReady()) void flushPendingCloudAuthCallbacks();
}

async function completeCloudAuthCallback(
  request: NonNullable<ReturnType<typeof parseCloudAuthDeepLink>>,
): Promise<void> {
  let status: CloudAccountStatus;
  try {
    status = await getCloudAuthManager().complete(request);
  } catch (error) {
    // The browser only says sign-in failed; the reason is told here, on
    // every platform, and the app stops waiting for the browser. Not
    // awaited: the loopback page answers the browser only after this.
    broadcastCloudAccountChange(await getCloudAuthManager().status());
    void dialog.showMessageBox({
      type: "error",
      title: "ZenNotes Cloud sign-in failed",
      message: "ZenNotes Cloud sign-in failed",
      detail: encodeCloudErrorMessage(describeCloudError(error)),
    });
    throw error;
  }
  broadcastCloudAccountChange(status);
}

/**
 * A Cloud failure as the window receives it. IPC carries only the message,
 * and the status and code that say what went wrong are on the error here, so
 * it is worded now; the technical line follows a marker app-core splits off.
 * A cancelled request stays one, so the window can keep ignoring it.
 */
function cloudIpcError(error: unknown): unknown {
  if (error instanceof Error && error.name === "AbortError") return error;
  return new Error(encodeCloudErrorMessage(describeCloudError(error)));
}

async function flushPendingCloudAuthCallbacks(): Promise<void> {
  if (flushingCloudAuthCallbacks || pendingCloudAuthCallbacks.length === 0)
    return;
  flushingCloudAuthCallbacks = true;
  try {
    while (pendingCloudAuthCallbacks.length > 0) {
      const request = pendingCloudAuthCallbacks.shift();
      if (!request) continue;
      try {
        await completeCloudAuthCallback(request);
      } catch {
        // completeCloudAuthCallback already told the person why.
      }
    }
  } finally {
    flushingCloudAuthCallbacks = false;
  }
}

function isMac(): boolean {
  return process.platform === "darwin";
}

function windowIconPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, "icon.png")
    : path.join(__dirname, "../../build/icon.png");
}

function openAllowedExternalUrl(url: string): void {
  void openExternalUrl(url, getPortableConfigSnapshot().externalApplicationSchemes,
    (target) => shell.openExternal(target));
}

function registerAppDeepLinkProtocol(): void {
  if (!registersDeepLinkSchemeAtLaunch(process.platform, app.isPackaged)) return;

  try {
    const defaultApp =
      (process as NodeJS.Process & { defaultApp?: boolean }).defaultApp ===
      true;
    const didRegister =
      defaultApp && process.argv[1]
        ? app.setAsDefaultProtocolClient(
            ZENNOTES_DEEP_LINK_SCHEME,
            process.execPath,
            [path.resolve(process.argv[1])],
          )
        : app.setAsDefaultProtocolClient(ZENNOTES_DEEP_LINK_SCHEME);

    if (!didRegister) {
      console.warn(
        `Failed to register ${ZENNOTES_DEEP_LINK_SCHEME} URL handler`,
      );
    }
  } catch (err) {
    console.warn(
      `Failed to register ${ZENNOTES_DEEP_LINK_SCHEME} URL handler`,
      err,
    );
  }
}

function dispatchOpenNoteRequest(win: BrowserWindow, relPath: string): void {
  if (win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  win.webContents.send(IPC.APP_OPEN_NOTE_REQUESTED, relPath);
}

function flushPendingOpenNoteRequests(win = mainWindow): void {
  if (!win || win.isDestroyed() || !mainWindowReadyForAppEvents) return;

  const requests = pendingOpenNoteRequests.splice(0);
  for (const relPath of requests) dispatchOpenNoteRequest(win, relPath);
}

function queueOpenNoteRequest(relPath: string): void {
  pendingOpenNoteRequests.push(relPath);

  if (mainWindow && !mainWindow.isDestroyed()) {
    flushPendingOpenNoteRequests(mainWindow);
    return;
  }

  if (app.isReady()) {
    void ensureMainWindow().then(() => flushPendingOpenNoteRequests());
  }
}

function queueFloatingNoteRequest(relPath: string): void {
  pendingFloatingNoteRequests.push(relPath);
  if (app.isReady()) void flushPendingFloatingNoteRequests();
}

async function flushPendingFloatingNoteRequests(): Promise<void> {
  if (flushingFloatingNoteRequests || pendingFloatingNoteRequests.length === 0)
    return;
  flushingFloatingNoteRequests = true;
  try {
    const vault = await loadCurrentVaultFromConfig();
    if (!vault) {
      await ensureMainWindow();
      return;
    }

    const requests = pendingFloatingNoteRequests.splice(0);
    for (const relPath of requests) openFloatingNoteWindow(relPath);
  } finally {
    flushingFloatingNoteRequests = false;
  }
}

// Clip links, `zennotes://new` and `zennotes://daily` (clip-links.ts): the
// web clipper's handoff. They wait for startup to finish (the first window
// must know its vault before one can be picked), then go to the window that
// shows the vault they name, or are written here when no window shows it.
const liveClipNotifications = new Set<Notification>();

function showClipNotification(body: string, onClick?: () => void): void {
  if (!Notification.isSupported()) return;
  const notification = new Notification({ title: "ZenNotes", body });
  showClickableNotification(notification, liveClipNotifications, onClick);
}

/** The workspace window a clip toast belongs in: the focused one, else the
 *  main window, else any ready one. */
function clipNoticeWindow(): BrowserWindow | null {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed() && isWorkspaceWindow(focused) && readyWindowIds.has(focused.id)) {
    return focused;
  }
  if (mainWindow && !mainWindow.isDestroyed() && readyWindowIds.has(mainWindow.id)) return mainWindow;
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && isWorkspaceWindow(win) && readyWindowIds.has(win.id)) return win;
  }
  return null;
}

/** The ready workspace window showing `target`. A window still opening, or
 *  not yet told its vault, is waited for (a cold start's first window), up to
 *  20 s; after that the clip is written without it. */
async function clipWindowFor(target: ShareTarget): Promise<ClipWindow | null> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    let opening = false;
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed() || !isWorkspaceWindow(win)) continue;
      const vault = windowVaults.vaultForWindow(win.id);
      if (!readyWindowIds.has(win.id) || !vault) {
        opening = true;
        continue;
      }
      const remote = windowVaults.isRemoteWindow(win.id);
      if (target.kind === "local" && !remote && path.resolve(vault.root) === path.resolve(target.root)) {
        return win;
      }
      if (target.kind === "remote" && remote && currentRemoteWorkspaceProfileId === target.profileId) {
        return win;
      }
    }
    if (!opening || Date.now() > deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

function windowById(id: number): BrowserWindow | null {
  const win = BrowserWindow.fromId(id);
  return win && !win.isDestroyed() ? win : null;
}

const clipLinks = createClipLinkHandler({
  loadConfig,
  readClipboard: () => clipboard.readText(),
  windowFor: clipWindowFor,
  sendClip: (ref, request) => {
    windowById(ref.id)?.webContents.send(IPC.APP_CLIP_REQUESTED, request);
  },
  focus: (ref) => {
    const win = windowById(ref.id);
    if (win) {
      trayHiddenWindowIds.delete(win.id);
      focusWindow(win);
    }
  },
  io: {
    createNote: (root, folder, title, subpath) => createNote(root, folder, title, subpath),
    writeNote,
    readNote,
    listNotes,
    getVaultSettings,
    // Only the vault's `.zennotes/templates` and the built-ins: a vault no
    // window shows has no template-folder listing loaded to look in.
    dailyTemplateBody: async (root, templateId, title, date) => {
      if (!templateId) return "";
      try {
        const custom = (await listCustomTemplates(root)).map((file) =>
          parseCustomTemplate(file.raw, file.sourcePath),
        );
        const template = findTemplate(mergeTemplates(BUILTIN_TEMPLATES, custom), templateId);
        return template ? renderTemplate(template.body, { title, now: date }).body : "";
      } catch {
        return "";
      }
    },
  },
  openLocal: (root, relPath) => {
    void (async () => {
      const win = await createWindow({ initialVaultRoot: root, persistInitialVault: true });
      focusWindow(win);
      queueNoteOpenForWindow(win, relPath);
    })();
  },
  notifyProblem: (notice) => {
    const win = clipNoticeWindow();
    if (win) win.webContents.send(IPC.APP_CLIP_NOTICE, notice);
    else showClipNotification(notice.message);
  },
  notifyLanded: (message, open) => showClipNotification(message, open),
  log: (message) => console.log(message),
});

type ExternalOpenUrlResult =
  | "none"
  | "note"
  | "quick-capture"
  | "auth"
  | "clip"
  | "clip-silent";

function handleExternalOpenUrl(rawUrl: string): ExternalOpenUrlResult {
  const cloudAuthRequest = parseCloudAuthDeepLink(rawUrl);
  if (cloudAuthRequest) {
    queueCloudAuthCallback(cloudAuthRequest);
    return "auth";
  }
  if (parseQuickCaptureDeepLink(rawUrl)) {
    void toggleQuickCaptureWindow();
    return "quick-capture";
  }
  const clip = clipLinks.handle(rawUrl);
  if (clip !== "none") return clip;
  const request = parseOpenNoteDeepLink(rawUrl);
  if (!request) return "none";
  if (request.target === "window") queueFloatingNoteRequest(request.path);
  else queueOpenNoteRequest(request.path);
  return "note";
}

function handleStartupDeepLinks(argv: string[]): ExternalOpenUrlResult {
  let result: ExternalOpenUrlResult = "none";
  for (const arg of argv) {
    if (arg.startsWith(`${ZENNOTES_DEEP_LINK_SCHEME}:`)) {
      const next = handleExternalOpenUrl(arg);
      if (next !== "none") result = next;
    }
  }
  return result;
}

// Share > ZenNotes from the macOS Share menu (share-inbox.ts). The share
// extension leaves each share in the share inbox; they are filed where each
// vault says (Quick Notes by default) at startup, as they arrive, and when a
// server one names connects. A share made while the app was closed waits for
// the next launch.
let shareInboxDir: string | null = null;
let shareDrainRunning = false;
let shareDrainAgain = false;
let shareDrainTimer: ReturnType<typeof setTimeout> | null = null;

async function resolveShareInboxDir(): Promise<string | null> {
  if (process.platform !== "darwin") return null;
  // A scratch inbox for tests, gated like the user-data override: a packaged
  // app honors it only with ZEN_PERF=1.
  const override = process.env["ZENNOTES_SHARE_INBOX_DIR"]?.trim();
  if (override && (process.env["ZEN_PERF"] === "1" || !app.isPackaged)) {
    return path.resolve(override);
  }
  if (!app.isPackaged) return null;
  try {
    const plist = await fsp.readFile(
      path.join(
        process.resourcesPath,
        "..",
        "PlugIns",
        "ZenNotesShare.appex",
        "Contents",
        "Info.plist",
      ),
      "utf8",
    );
    const inbox = shareInboxFromInfoPlist(plist);
    return inbox ? path.join(app.getPath("home"), inbox) : null;
  } catch {
    return null; // this build carries no share extension
  }
}

function scheduleShareDrain(): void {
  if (!shareInboxDir) return;
  if (shareDrainTimer) clearTimeout(shareDrainTimer);
  shareDrainTimer = setTimeout(() => {
    shareDrainTimer = null;
    void runShareDrain();
  }, 150);
}

async function runShareDrain(): Promise<void> {
  const dir = shareInboxDir;
  if (!dir) return;
  if (shareDrainRunning) {
    shareDrainAgain = true;
    return;
  }
  shareDrainRunning = true;
  try {
    do {
      shareDrainAgain = false;
      const result = await drainShareInbox({
        capturesDir: path.join(dir, SHARE_CAPTURES_FOLDER),
        loadConfig,
        fetchTitle: async (url) => {
          const meta = await fetchLinkMetadata(url);
          return meta.ok ? meta.title : undefined;
        },
        // Each vault says where its shares go (Settings > Notes > Default
        // shares location); Quick Notes when it says nothing.
        fileLocal: async (root, title, body) => {
          const { folder, subpath } = resolveShareLocation(
            (await getVaultSettings(root)).sharesLocation,
          );
          const meta = await createNote(root, folder, title, subpath);
          await writeNote(root, meta.path, body);
          return meta.path;
        },
        fileRemote: async (profileId, title, body) => {
          const client = remoteWorkspaceClient;
          if (!client || currentRemoteWorkspaceProfileId !== profileId) {
            return null;
          }
          const { folder, subpath } = resolveShareLocation(
            (await client.getVaultSettings()).sharesLocation,
          );
          const meta = await client.createNote(folder, title, subpath);
          await client.writeNote(meta.path, body);
          return meta.path;
        },
        isDirectory: (candidate) =>
          fsp.stat(candidate).then(
            (stat) => stat.isDirectory(),
            () => false,
          ),
      });
      if (result.filed.length > 0 || result.setAside > 0) {
        console.log(
          `[share] filed ${result.filed.length}, waiting ${result.waiting}, set aside ${result.setAside}`,
        );
      }
    } while (shareDrainAgain);
  } catch (err) {
    console.warn("Share inbox drain failed", err);
  } finally {
    shareDrainRunning = false;
  }
}

let shareVaultsTimer: ReturnType<typeof setTimeout> | null = null;

/** Rewrites the sheet's vault list: the remembered vaults, the current one,
 *  and where each files a share. A server vault names its own setting only
 *  while it is the connected one and keeps the setting (2.79 and later,
 *  `supportsSharesLocation`); otherwise it says Quick Notes, which is where an
 *  older server files shares. A server that is not connected may have chosen
 *  another place: its shares wait for the connection, and the label is
 *  corrected as it connects. */
async function refreshShareVaults(): Promise<void> {
  const dir = shareInboxDir;
  if (!dir) return;
  try {
    const file = await withShareDestinations(
      shareVaultsFile(await loadConfig()),
      async (choice) => {
        if (choice.kind === "remote") {
          const client = remoteWorkspaceClient;
          if (
            client &&
            remoteServerCapabilities?.supportsSharesLocation === true &&
            currentRemoteWorkspaceProfileId !== null &&
            choice.id === remoteShareKey(currentRemoteWorkspaceProfileId)
          ) {
            const settings = await client.getVaultSettings().catch(() => null);
            if (settings) {
              return shareLocationLabel(
                settings.sharesLocation,
                settings.primaryNotesLocation,
                choice.name,
              );
            }
          }
          return shareLocationLabel(undefined, "inbox", choice.name);
        }
        const root = choice.id.slice("local:".length);
        const settings = await getVaultSettings(root);
        return shareLocationLabel(settings.sharesLocation, settings.primaryNotesLocation, choice.name);
      },
    );
    await writeShareVaults(dir, file);
  } catch (err) {
    console.warn("Could not update the share sheet's vaults", err);
  }
}

function scheduleShareVaultsRefresh(): void {
  if (!shareInboxDir) return;
  if (shareVaultsTimer) clearTimeout(shareVaultsTimer);
  shareVaultsTimer = setTimeout(() => {
    shareVaultsTimer = null;
    void refreshShareVaults();
  }, 300);
}

async function startShareInbox(): Promise<void> {
  const dir = await resolveShareInboxDir();
  if (!dir) return;
  const captures = path.join(dir, SHARE_CAPTURES_FOLDER);
  try {
    await fsp.mkdir(captures, { recursive: true });
  } catch (err) {
    console.warn("Share inbox unavailable", err);
    return;
  }
  shareInboxDir = dir;
  await refreshShareVaults();
  onConfigSaved(() => scheduleShareVaultsRefresh());
  try {
    // An unhandled watcher error (the inbox deleted under it) would throw in
    // main; shares made after it still file at the next launch.
    watchPath(captures, () => scheduleShareDrain()).on("error", (err) =>
      console.warn("Share inbox watch stopped", err),
    );
  } catch (err) {
    console.warn("Share inbox watch failed", err);
  }
  await runShareDrain();
}

function focusWindow(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  // Wayland compositors (Hyprland in particular) ignore a client's own
  // show()/focus() unless it holds an xdg-activation token, which Electron
  // does not plumb for a second instance's argv hand-off. The always-on-top
  // pulse is the portable nudge that survives that: momentarily claiming the
  // top layer forces the compositor to raise the window, and dropping it
  // immediately leaves stacking normal. A no-op visually where focus()
  // already worked, so it runs on Linux unconditionally.
  if (process.platform === "linux" && !win.isFocused()) {
    win.setAlwaysOnTop(true);
    win.focus();
    win.setAlwaysOnTop(false);
  }
}

// A real hide, not a minimise: a tiling window manager has nowhere to
// minimise to, which is the case the tray exists for (#947).
function hideWindowToTray(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  trayHiddenWindowIds.add(win.id);
  win.hide();
}

function hasVisibleWorkspaceWindow(): boolean {
  return BrowserWindow.getAllWindows().some(
    (win) => !win.isDestroyed() && isWorkspaceWindow(win) && win.isVisible(),
  );
}

/** Bring back every window the tray is holding, the main one in front. With
 *  none held and none open, open the main window. */
function revealTrayHiddenWindows(): void {
  const held = BrowserWindow.getAllWindows().filter(
    (win) => !win.isDestroyed() && trayHiddenWindowIds.has(win.id),
  );
  trayHiddenWindowIds.clear();
  for (const win of held) if (win !== mainWindow) win.show();
  if (mainWindow && !mainWindow.isDestroyed()) {
    focusWindow(mainWindow);
    return;
  }
  const last = held.at(-1);
  if (last) {
    focusWindow(last);
    return;
  }
  void ensureMainWindow();
}

// Task reminders (#1036): the renderer computes the schedule, this process
// times it, so a window hidden in the tray still reminds. The notifications
// are kept referenced until clicked or closed, or a collected one would
// forget its click handler.
let taskReminders: TaskReminderScheduler | null = null;
const liveReminderNotifications = new Set<Notification>();

/** A clicked reminder: bring the main window up and open the task (a folded
 *  notification opens the Tasks view). Without a window ready for it, the
 *  task's note opens the way a deep link would. */
function openTaskReminder(target: TaskReminderTarget): void {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  if (win) {
    trayHiddenWindowIds.delete(win.id);
    focusWindow(win);
    if (mainWindowReadyForAppEvents) {
      win.webContents.send(IPC.TASK_REMINDER_OPEN, target);
      return;
    }
  }
  if (target) queueOpenNoteRequest(target.path);
  else void ensureMainWindow();
}

function startTaskReminders(): void {
  const statePath = path.join(app.getPath("userData"), "task-reminders.json");
  taskReminders = createTaskReminderScheduler({
    now: () => Date.now(),
    notify: ({ title, body, target }) => {
      if (!Notification.isSupported()) return;
      const notification = new Notification({ title, body });
      showClickableNotification(notification, liveReminderNotifications, () => openTaskReminder(target));
    },
    readState: () => fsp.readFile(statePath, "utf8").catch(() => null),
    writeState: (text) => writeFileAtomic(statePath, text),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  });
  void taskReminders.start();
  powerMonitor.on("resume", () => taskReminders?.check());
  powerMonitor.on("unlock-screen", () => taskReminders?.check());
}

function applyKeepRunningInTray(enabled: boolean): void {
  keepRunningInTray = enabled;
  if (!enabled) {
    hideTray();
    // Nothing would bring a held window back once the icon is gone, even
    // with another window still open: closing that one later would leave
    // the app running with no window and no icon.
    if (trayHiddenWindowIds.size > 0) revealTrayHiddenWindows();
    return;
  }
  showTray({
    showWindows: revealTrayHiddenWindows,
    openQuickCapture: () => void toggleQuickCaptureWindow(),
    quit: () => {
      appQuitting = true;
      app.quit();
    },
  });
}

// Dispatch a note-open to a specific window, deferring until that
// window's renderer reports ready so the request isn't dropped on a
// freshly created window.
function queueNoteOpenForWindow(win: BrowserWindow, relPath: string): void {
  if (win.isDestroyed()) return;
  if (readyWindowIds.has(win.id)) {
    dispatchOpenNoteRequest(win, relPath);
    return;
  }
  const list = pendingWindowNoteOpens.get(win.id) ?? [];
  list.push(relPath);
  pendingWindowNoteOpens.set(win.id, list);
}

function flushWindowNoteOpens(win: BrowserWindow): void {
  const list = pendingWindowNoteOpens.get(win.id);
  if (!list || list.length === 0) return;
  pendingWindowNoteOpens.delete(win.id);
  for (const relPath of list) dispatchOpenNoteRequest(win, relPath);
}

// Full workspace windows created via createWindow. Utility windows —
// quick capture, floating notes, PDF export, external-file editors —
// inherit the vault session in windowVaults so they can read the vault,
// but they must never be picked as the target for opening a note: a
// Finder "Open in ZenNotes" that lands in the hidden quick-capture
// panel looks like the app opened a quick note instead of the file.
const workspaceWindowIds = new Set<number>();

const cloudSyncWindowBarrier = new CloudSyncWindowBarrier({
  participants: (root) => BrowserWindow.getAllWindows()
    .filter((win) => !win.isDestroyed() && isWorkspaceWindow(win) &&
      windowVaults.vaultForWindow(win.id)?.root === root)
    .map((win) => ({
      id: win.webContents.id,
      send(event) {
        if (win.isDestroyed() || windowVaults.vaultForWindow(win.id)?.root !== root) {
          throw new Error("The vault window closed or changed vaults.");
        }
        win.webContents.send(IPC.CLOUD_VAULT_SYNC_WINDOW, event);
      },
    })),
});

function isWorkspaceWindow(win: BrowserWindow): boolean {
  return workspaceWindowIds.has(win.id);
}

function findWindowForVaultRoot(root: string): BrowserWindow | null {
  const target = path.resolve(root);
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || !isWorkspaceWindow(win)) continue;
    const vault = windowVaults.vaultForWindow(win.id);
    if (vault && path.resolve(vault.root) === target) return win;
  }
  return null;
}

function queueMarkdownFileOpen(
  rawPath: string,
  reuseMainWindow: boolean,
  newWindow = false,
): void {
  pendingFileOpens.push({
    absPath: path.resolve(rawPath),
    reuseMainWindow,
    newWindow,
  });
  // Only flush eagerly once startup is finished. During startup `app.isReady()`
  // is already true (we're inside whenReady), so an eager flush here would
  // drain the queue before whenReady's own flush runs — that flush would then
  // report "nothing opened" and open a redundant default window alongside the
  // file's window, so `zen open` (and double-clicking a .md) opened two. (#178)
  if (app.isReady() && appStartupComplete) void flushPendingFileOpens();
}

function handleStartupMarkdownArgs(
  argv: string[],
  reuseMainWindow: boolean,
): number {
  // Candidates include directories (temporary folder session); the opener stats
  // each path and ignores anything that isn't a markdown file or a folder. The
  // app's own path is filtered by value (#579): launchers that run
  // `electron <appdir>` can put Chromium switches before the app directory, so
  // skipping by index alone let the app dir through as a folder to open.
  const isUnpackagedElectronLaunch =
    (process as NodeJS.Process & { defaultApp?: boolean }).defaultApp === true;
  // `--new-window` covers every path of this launch (#815). On a cold start it
  // changes nothing: there is no window to reuse yet.
  const newWindow = argvRequestsNewWindow(argv);
  let queued = 0;
  for (const candidate of candidatePathsFromArgv(
    argv,
    isUnpackagedElectronLaunch,
    app.getAppPath(),
  )) {
    queueMarkdownFileOpen(candidate, reuseMainWindow, newWindow);
    queued += 1;
  }
  return queued;
}

// Returns true when at least one file produced (or focused) a window, so
// the caller can skip opening a redundant default-vault window.
// Flushes still opening their windows. `second-instance` waits on these
// before deciding whether a default window is needed at all (#649).
const inFlightFileOpens = new Set<Promise<boolean>>();

function flushPendingFileOpens(): Promise<boolean> {
  const run = drainPendingFileOpens();
  inFlightFileOpens.add(run);
  void run.finally(() => inFlightFileOpens.delete(run));
  return run;
}

async function settleFileOpens(): Promise<void> {
  while (inFlightFileOpens.size > 0) {
    await Promise.allSettled([...inFlightFileOpens]);
  }
}

function hasWorkspaceWindow(): boolean {
  // Count only real workspace windows: a hidden quick-capture panel (or
  // other utility window) must not pass for a usable window.
  return BrowserWindow.getAllWindows().some(
    (win) => !win.isDestroyed() && isWorkspaceWindow(win),
  );
}

async function drainPendingFileOpens(): Promise<boolean> {
  if (!app.isReady() || pendingFileOpens.length === 0) return false;
  const items = pendingFileOpens.splice(0);
  let openedAny = false;
  for (const item of items) {
    try {
      if (
        await openMarkdownFileFromOS(
          item.absPath,
          item.reuseMainWindow,
          item.newWindow,
        )
      ) {
        openedAny = true;
      }
    } catch (err) {
      console.error("Failed to open markdown file", item.absPath, err);
    }
  }
  return openedAny;
}

// `newWindow` (#815) opens a fresh window on the vault or folder even when one
// already shows it. A file outside every vault keeps reusing its window on
// purpose: nothing keeps two standalone editors of one file in sync, so the
// second would silently overwrite the first's saves.
async function openMarkdownFileFromOS(
  absPath: string,
  reuseMainWindow: boolean,
  newWindow = false,
): Promise<boolean> {
  let stat;
  try {
    stat = await fsp.stat(absPath);
  } catch {
    return false;
  }
  // A dropped folder opens as a temporary, non-persisted session.
  if (stat.isDirectory()) {
    return await openTemporaryFolder(absPath, reuseMainWindow, newWindow);
  }
  if (!stat.isFile() || !isMarkdownFilePath(absPath)) return false;

  const cfg = await loadConfig();
  const knownRoots: string[] = [];
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    const vault = windowVaults.vaultForWindow(win.id);
    if (vault) knownRoots.push(vault.root);
  }
  for (const entry of cfg.localVaults ?? []) knownRoots.push(entry.root);
  if (cfg.vaultRoot) knownRoots.push(cfg.vaultRoot);

  const target = resolveMarkdownOpenTarget(absPath, knownRoots);

  if (target.kind === "vault") {
    const existing = newWindow ? null : findWindowForVaultRoot(target.vaultRoot);
    if (existing) {
      focusWindow(existing);
      queueNoteOpenForWindow(existing, target.relPath);
      return true;
    }
    const win = await createWindow({
      initialVaultRoot: target.vaultRoot,
      persistInitialVault: true,
    });
    if (!reuseMainWindow) focusWindow(win);
    queueNoteOpenForWindow(win, target.relPath);
    return true;
  }

  openExternalFileWindow(target.absPath);
  return true;
}

/**
 * In-app "Open File…" (#449) — show a native picker for a markdown file and
 * route the choice through the same vault-aware opener as the Finder "Open in
 * ZenNotes" entry and drag-and-drop: a file inside a known vault opens against
 * that vault, anything else opens in a standalone external-file window.
 * Resolves true when a file was opened.
 */
async function openMarkdownFileViaDialog(
  parentWindow?: BrowserWindow | null,
): Promise<boolean> {
  const options: Electron.OpenDialogOptions = {
    title: "Open Markdown File",
    buttonLabel: "Open",
    properties: ["openFile"],
    filters: [
      {
        name: "Markdown",
        extensions: MARKDOWN_FILE_EXTENSIONS.map((e) => e.replace(/^\./, "")),
      },
      { name: "All Files", extensions: ["*"] },
    ],
  };
  const result = await showOpenDialog(parentWindow, options);
  if (result.canceled || result.filePaths.length === 0) return false;
  return await openMarkdownFileFromOS(path.resolve(result.filePaths[0]), false);
}

// A folder dropped on the app icon (or `zn open <dir>`) opens as a temporary
// session: its markdown is browsable and editable in place, but nothing is
// written into the folder except the user's own note edits, it is never
// remembered as a vault, and closing the window (or the next launch) returns to
// the saved vault. `ephemeralVault` + `persistInitialVault: false` do the work.
async function openTemporaryFolder(
  dir: string,
  reuseMainWindow: boolean,
  newWindow = false,
): Promise<boolean> {
  const resolved = path.resolve(dir);
  const existing = findWindowForVaultRoot(resolved);
  if (existing && !newWindow) {
    focusWindow(existing);
    return true;
  }
  if (existing && windowVaults.vaultForWindow(existing.id)?.temporary !== true) {
    // `zn open -n <vault>` on a vault a window has open for real (#815). A
    // temporary session on that root is not an option: the ephemeral registry
    // is keyed by root, not by window, so it would also switch the first
    // window's workspace-state and settings writes off and send its deleted
    // notes to the system Trash. Open a second real window on the vault
    // instead, exactly what "Open Vault in New Window" does.
    const win = await createWindow({
      initialVaultRoot: resolved,
      persistInitialVault: true,
    });
    if (!reuseMainWindow) focusWindow(win);
    return true;
  }
  // No markdown-content gate here anymore. It used to bail when a bounded scan
  // found no markdown, which read as protection against opening junk folders,
  // but every caller is an explicit ask (`zn open <dir>`, a folder handed to
  // the app by the OS), and the scan's bounds made it lie: notes behind 4000
  // other files, or inside a dot-directory, read as "no markdown" and the
  // folder was dropped without a word while the CLI had already printed
  // success (#498-adjacent, reported on Discord). An empty session that shows
  // exactly what the folder holds is the honest answer either way.
  const win = await createWindow({
    initialVaultRoot: resolved,
    persistInitialVault: false,
    ephemeralVault: true,
  });
  if (!reuseMainWindow) focusWindow(win);
  return true;
}

// Pick a local vault to move an external file into: any open local
// vault, else the active local vault, else the last-used vault on disk.
async function resolveActiveLocalVault(): Promise<VaultInfo | null> {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    if (windowVaults.modeForWindow(win.id) !== "local") continue;
    const vault = windowVaults.vaultForWindow(win.id);
    if (vault) return vault;
  }
  if (currentVault && currentWorkspaceMode === "local") return currentVault;
  const cfg = await loadConfig();
  if (cfg.vaultRoot) {
    try {
      await ensureVaultLayout(cfg.vaultRoot);
      return vaultInfo(path.resolve(cfg.vaultRoot));
    } catch {
      return null;
    }
  }
  return null;
}

// Open a standalone editor window for a markdown file that lives outside
// any vault. The window edits the file in place; the path is held here
// per-window so the renderer can read/write/move it without ever passing
// an arbitrary path back over IPC.
function openExternalFileWindow(absPath: string): void {
  const resolved = path.resolve(absPath);
  for (const [winId, file] of externalFileWindows) {
    if (path.resolve(file) !== resolved) continue;
    const existing = BrowserWindow.fromId(winId);
    if (existing && !existing.isDestroyed()) {
      focusWindow(existing);
      return;
    }
    externalFileWindows.delete(winId);
  }

  const mac = isMac();
  const win = new BrowserWindow({
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    show: false,
    autoHideMenuBar: true,
    ...windowFrameOptions(),
    titleBarStyle: mac ? "hiddenInset" : "hidden",
    trafficLightPosition: { x: 16, y: 16 },
    ...(mac
      ? { backgroundColor: MAC_WINDOW_BACKGROUND_COLOR }
      : { backgroundColor: "#faf7f0", icon: windowIconPath() }),
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      // Same reason as the main window: keep this editor renderer live when the
      // OS backgrounds/occludes it, so Vim keys and shortcuts don't freeze. (#350)
      backgroundThrottling: false,
    },
  });

  externalFileWindows.set(win.id, resolved);
  win.on("closed", () => {
    externalFileWindows.delete(win.id);
    readyWindowIds.delete(win.id);
    pendingWindowNoteOpens.delete(win.id);
    windowVaults.clearWindow(win.id);
  });
  win.webContents.on("did-start-loading", () => {
    readyWindowIds.delete(win.id);
  });
  win.on("ready-to-show", () => win.show());

  installNavigationGuards(win);
  installZoomControls(win);
  installFrameEscape(win);
  applyZoomFactor(win, currentZoomFactor);

  void loadRenderer(win, `externalFile=${encodeURIComponent(resolved)}`);
}

function decodeLocalAssetRequestPath(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== `${LOCAL_ASSET_SCHEME}:`) return null;
    if (parsed.hostname && parsed.hostname !== "local") return null;
    const encoded = parsed.searchParams.get("path");
    if (!encoded) return null;
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

function decodeRemoteAssetRequest(
  url: string,
): { baseUrl: string; relPath: string } | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== `${LOCAL_ASSET_SCHEME}:`) return null;
    if (parsed.hostname !== "remote") return null;
    const baseUrl = parsed.searchParams.get("baseUrl")?.trim();
    const relPath = parsed.searchParams.get("path")?.trim();
    if (!baseUrl || !relPath) return null;
    return { baseUrl, relPath };
  } catch {
    return null;
  }
}

function currentIpcWindow(): BrowserWindow | null {
  const win = ipcWindowContext.getStore();
  return win && !win.isDestroyed() ? win : null;
}

function requireEventWindow(
  event: IpcMainEvent | IpcMainInvokeEvent,
): BrowserWindow {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) {
    throw new Error("No window is associated with this IPC call.");
  }
  return win;
}

function isPathInsideVault(absPath: string): boolean {
  const win = currentIpcWindow();
  if (win) return windowVaults.isPathInsideWindowVault(win.id, absPath);
  if (windowVaults.isPathInsideOpenLocalVault(absPath)) return true;
  if (!currentVault) return false;
  const resolved = path.resolve(absPath);
  const root = path.resolve(currentVault.root);
  return resolved === root || resolved.startsWith(root + path.sep);
}

function isPathInsideWindowVault(win: BrowserWindow, absPath: string): boolean {
  if (windowVaults.isPathInsideWindowVault(win.id, absPath)) return true;
  const vault = windowVaults.vaultForWindow(win.id);
  if (!vault) return false;
  const resolved = path.resolve(absPath);
  const root = path.resolve(vault.root);
  return resolved === root || resolved.startsWith(root + path.sep);
}

/**
 * Ask whether to leave edits that could not be saved. Resolves true to go on
 * with the quit or the close. One question at a time: a second Cmd+Q while
 * the first is open answers "keep open" rather than stacking dialogs.
 */
async function askToLeaveUnsavedNotes(
  win: BrowserWindow | null,
  count: number,
  action: "quit" | "close",
): Promise<boolean> {
  if (unsavedNotesPromptOpen) return false;
  unsavedNotesPromptOpen = true;
  try {
    const prompt = unsavedNotesPrompt(count, action);
    const options: Electron.MessageBoxOptions = {
      type: "warning",
      buttons: prompt.buttons,
      defaultId: 0,
      cancelId: 0,
      title: "Unsaved Changes",
      message: prompt.message,
      detail: prompt.detail,
    };
    const { response } =
      win && !win.isDestroyed()
        ? await dialog.showMessageBox(win, options)
        : await dialog.showMessageBox(options);
    return response === 1;
  } finally {
    unsavedNotesPromptOpen = false;
  }
}

function installNavigationGuards(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(`${LOCAL_ASSET_SCHEME}://`)) {
      const abs = decodeLocalAssetRequestPath(url);
      if (abs && isPathInsideWindowVault(win, abs)) {
        void shell.openPath(abs);
      }
      return { action: "deny" };
    }
    if (url.startsWith(`${THEME_ASSET_SCHEME}://`)) return { action: "deny" };
    openAllowedExternalUrl(url);
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, url) => {
    if (url === win.webContents.getURL()) return;
    event.preventDefault();
    if (url.startsWith(`${LOCAL_ASSET_SCHEME}://`)) {
      const abs = decodeLocalAssetRequestPath(url);
      if (abs && isPathInsideWindowVault(win, abs)) {
        void shell.openPath(abs);
      }
      return;
    }
    if (url.startsWith(`${THEME_ASSET_SCHEME}://`)) return;
    openAllowedExternalUrl(url);
  });
}

/**
 * Every window is the same renderer entry with a query string saying what to
 * be, and this is the one place it is loaded from. That makes it the place a
 * load through a stale archive header is turned away: a packaged ZenNotes
 * whose app.asar was replaced on disk (see installed-bundle.ts) would
 * otherwise open a window on whatever bytes now sit at the old offsets, which
 * is the 2.41.0 "white screen" on Arch. Resolves false when the load was
 * refused; the window shows a plain explanation instead and the user is asked
 * to restart.
 */
async function loadRenderer(
  win: BrowserWindow,
  query?: string,
): Promise<boolean> {
  const devServerUrl = process.env["ELECTRON_RENDERER_URL"];
  if (devServerUrl) {
    await win.loadURL(query ? `${devServerUrl}?${query}` : devServerUrl);
    return true;
  }
  if (installedBundle.status() === "replaced") {
    console.warn(
      "[install] app.asar was replaced on disk; refusing to load the renderer through this process's stale header",
    );
    const page = staleBundlePageHtml(
      app.getVersion(),
      installedBundle.installedVersion(),
    );
    await win.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(page)}`,
    );
    if (win.isVisible()) void promptRestartForReplacedBundle(win);
    else win.once("show", () => void promptRestartForReplacedBundle(win));
    return false;
  }
  await win.loadFile(
    path.join(__dirname, "../renderer/index.html"),
    query ? { search: query } : undefined,
  );
  return true;
}

let replacedBundlePrompt: Promise<void> | null = null;
let replacedBundlePromptDeclined = false;
let replacedBundleRestartChosen = false;

/**
 * Asks to restart into the archive that replaced ours, as a sheet on a window
 * the user can see. One dialog at a time, and once declined the passive
 * checks (focus, the poll) stay quiet; only an action that would actually
 * load through the stale header asks again.
 *
 * Never an app-level alert. With no parent, macOS runs the alert as a nested
 * modal session, and anything that ends that session from outside comes back
 * as NSModalResponseCancel, which is 0, which is the Restart button: observed
 * relaunching the app with nobody at the keyboard. A sheet reports an outside
 * dismissal as the cancel button instead. With no visible window there is
 * nobody to ask anyway; the next window to open carries the same explanation
 * on its page and asks then.
 */
function promptRestartForReplacedBundle(
  parent: BrowserWindow | null | undefined,
  options: { passive?: boolean } = {},
): Promise<void> {
  // Quitting closes windows and moves focus around, which would otherwise
  // raise the question again on the way out.
  if (replacedBundleRestartChosen) return Promise.resolve();
  if (options.passive && replacedBundlePromptDeclined) return Promise.resolve();
  if (replacedBundlePrompt) return replacedBundlePrompt;
  const owner = visibleWindowFor(parent);
  if (!owner) return Promise.resolve();
  const copy = replacedBundleDialog(
    app.getVersion(),
    installedBundle.installedVersion(),
  );
  const dialogOptions: Electron.MessageBoxOptions = {
    type: "info",
    buttons: copy.buttons,
    defaultId: 0,
    cancelId: 1,
    title: copy.title,
    message: copy.message,
    detail: copy.detail,
  };
  console.warn(`[install] ${copy.message} Asking to restart.`);
  replacedBundlePrompt = dialog
    .showMessageBox(owner, dialogOptions)
    .then(({ response }) => {
      if (response === 0) {
        replacedBundleRestartChosen = true;
        console.log("[install] restarting into the replaced app.asar");
        app.relaunch();
        app.quit();
        return;
      }
      replacedBundlePromptDeclined = true;
    })
    .finally(() => {
      replacedBundlePrompt = null;
    });
  return replacedBundlePrompt;
}

/** The preferred window when it can carry a sheet, else any window that can. */
function visibleWindowFor(
  preferred: BrowserWindow | null | undefined,
): BrowserWindow | null {
  if (preferred && !preferred.isDestroyed() && preferred.isVisible()) {
    return preferred;
  }
  return (
    BrowserWindow.getAllWindows().find(
      (win) => !win.isDestroyed() && win.isVisible(),
    ) ?? null
  );
}

/** View > Reload. The stock roles reload straight through a stale archive
 *  header (see loadRenderer), so the same question is asked first. */
function reloadFocusedWindow(ignoringCache: boolean): void {
  const win = BrowserWindow.getFocusedWindow();
  if (!win) return;
  if (installedBundle.status() === "replaced") {
    void promptRestartForReplacedBundle(win);
    return;
  }
  if (ignoringCache) win.webContents.reloadIgnoringCache();
  else win.reload();
}

const INSTALLED_BUNDLE_POLL_MS = 30_000;

/**
 * Notices the replacement soon after it happens rather than at the next
 * window: on focus, which is the user coming back from the terminal that ran
 * the upgrade, and on a slow poll for a process left with no window to focus.
 */
function watchInstalledBundle(): void {
  if (!app.isPackaged) return;
  const check = () => {
    if (installedBundle.status() !== "replaced") return;
    void promptRestartForReplacedBundle(
      BrowserWindow.getFocusedWindow() ?? mainWindow,
      { passive: true },
    );
  };
  app.on("browser-window-focus", check);
  setInterval(check, INSTALLED_BUNDLE_POLL_MS).unref();
}

function mimeTypeForPath(absPath: string): string {
  const ext = path.extname(absPath).toLowerCase();
  switch (ext) {
    case ".apng":
      return "image/apng";
    case ".avif":
      return "image/avif";
    case ".gif":
      return "image/gif";
    case ".jpeg":
    case ".jpg":
      return "image/jpeg";
    case ".png":
      return "image/png";
    case ".svg":
      return "image/svg+xml";
    case ".webp":
      return "image/webp";
    case ".pdf":
      return "application/pdf";
    case ".aac":
      return "audio/aac";
    case ".flac":
      return "audio/flac";
    case ".m4a":
      return "audio/mp4";
    case ".mp3":
      return "audio/mpeg";
    case ".ogg":
      return "audio/ogg";
    case ".wav":
      return "audio/wav";
    case ".m4v":
    case ".mp4":
      return "video/mp4";
    case ".mov":
      return "video/quicktime";
    case ".ogv":
      return "video/ogg";
    case ".webm":
      return "video/webm";
    case ".woff2":
      return "font/woff2";
    case ".woff":
      return "font/woff";
    case ".ttf":
      return "font/ttf";
    case ".otf":
      return "font/otf";
    case ".eot":
      return "application/vnd.ms-fontobject";
    default:
      return "application/octet-stream";
  }
}

function isTrustedRendererUrl(url: string): boolean {
  if (!url) return false;
  const devServerUrl = process.env["ELECTRON_RENDERER_URL"];
  if (devServerUrl) {
    return url.startsWith(devServerUrl);
  }
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "file:" &&
      parsed.pathname.endsWith("/out/renderer/index.html")
    );
  } catch {
    return false;
  }
}

function isTrustedIpcSender(sender: WebContents): boolean {
  const ownerWindow = BrowserWindow.fromWebContents(sender);
  if (!ownerWindow || ownerWindow.isDestroyed()) return false;
  return isTrustedRendererUrl(sender.getURL());
}

function assertTrustedIpcEvent(event: IpcMainEvent | IpcMainInvokeEvent): void {
  if (!isTrustedIpcSender(event.sender)) {
    throw new Error("Blocked IPC call from an untrusted renderer.");
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function normalizeZoomFactor(value: number): number {
  return Math.round(clamp(value, MIN_ZOOM_FACTOR, MAX_ZOOM_FACTOR) * 100) / 100;
}

async function persistZoomFactor(factor: number): Promise<number> {
  const normalized = normalizeZoomFactor(factor);
  currentZoomFactor = normalized;
  await updateConfig((cfg) => ({ ...cfg, zoomFactor: normalized }));
  return normalized;
}

function applyZoomFactor(win: BrowserWindow, factor: number): number {
  const normalized = normalizeZoomFactor(factor);
  win.webContents.setZoomFactor(normalized);
  currentZoomFactor = normalized;
  return normalized;
}

async function setWindowZoom(
  win: BrowserWindow | null | undefined,
  factor: number,
): Promise<number> {
  const target = win && !win.isDestroyed() ? win : mainWindow;
  const normalized = normalizeZoomFactor(factor);
  const windows = BrowserWindow.getAllWindows();
  if (windows.length > 0) {
    for (const openWin of windows) {
      if (!openWin.isDestroyed()) applyZoomFactor(openWin, normalized);
    }
  } else if (target && !target.isDestroyed()) {
    applyZoomFactor(target, normalized);
  }
  return await persistZoomFactor(normalized);
}

async function adjustWindowZoom(
  win: BrowserWindow | null | undefined,
  delta: number,
): Promise<number> {
  const target = win && !win.isDestroyed() ? win : mainWindow;
  const base =
    target && !target.isDestroyed()
      ? target.webContents.getZoomFactor()
      : currentZoomFactor;
  return await setWindowZoom(target, base + delta);
}

function isZoomShortcut(
  input: Electron.Input,
  key: string,
  code: string,
): boolean {
  return input.key === key || input.code === code;
}

function installZoomControls(win: BrowserWindow): void {
  win.webContents.on("before-input-event", (event, input) => {
    const mod = input.control || input.meta;
    if (!mod || input.alt) return;

    if (
      isZoomShortcut(input, "0", "Digit0") ||
      isZoomShortcut(input, ")", "Digit0") ||
      isZoomShortcut(input, "0", "Numpad0") ||
      isZoomShortcut(input, "Insert", "Numpad0")
    ) {
      event.preventDefault();
      void setWindowZoom(win, DEFAULT_ZOOM_FACTOR);
      return;
    }

    if (
      isZoomShortcut(input, "=", "Equal") ||
      isZoomShortcut(input, "+", "Equal") ||
      isZoomShortcut(input, "+", "NumpadAdd")
    ) {
      event.preventDefault();
      void adjustWindowZoom(win, ZOOM_STEP);
      return;
    }

    if (
      isZoomShortcut(input, "-", "Minus") ||
      isZoomShortcut(input, "_", "Minus") ||
      isZoomShortcut(input, "-", "NumpadSubtract")
    ) {
      event.preventDefault();
      void adjustWindowZoom(win, -ZOOM_STEP);
    }
  });
}

/**
 * A key pressed inside an embedded video player (a cross-origin iframe) is
 * delivered to the player's frame and never to the page, Escape included, so
 * once a click lands in a player the renderer has no way to hand the keyboard
 * back to the note on its own. The browser process still sees every key before
 * it is routed: relay a bare Escape whenever a subframe owns focus and let the
 * renderer decide what to refocus (see `escapeEmbedFrame` in app-core). The
 * key is not swallowed, so a fullscreen player still leaves fullscreen on it.
 */
function installFrameEscape(win: BrowserWindow): void {
  win.webContents.on("before-input-event", (_event, input) => {
    if (input.type !== "keyDown" || input.key !== "Escape") return;
    if (input.control || input.meta || input.alt || input.shift) return;
    let inSubframe = false;
    try {
      // A frame mid-navigation can already be disposed when read; treat that
      // as "not a subframe" rather than letting the throw escape the handler.
      inSubframe = win.webContents.focusedFrame?.parent != null;
    } catch {
      inSubframe = false;
    }
    if (!inSubframe || win.isDestroyed()) return;
    win.webContents.send(IPC.APP_FRAME_ESCAPE);
  });
}

function sanitizeWindowState(
  state: PersistedWindowState | null,
): PersistedWindowState | null {
  if (!state) return null;

  const width = Math.max(MIN_WINDOW_WIDTH, Math.round(state.width));
  const height = Math.max(MIN_WINDOW_HEIGHT, Math.round(state.height));
  const display = screen.getDisplayMatching({
    x: Math.round(state.x),
    y: Math.round(state.y),
    width,
    height,
  });
  const workArea = display.workArea;
  const clampedWidth = Math.min(width, workArea.width);
  const clampedHeight = Math.min(height, workArea.height);
  const x = clamp(
    Math.round(state.x),
    workArea.x,
    Math.max(workArea.x, workArea.x + workArea.width - clampedWidth),
  );
  const y = clamp(
    Math.round(state.y),
    workArea.y,
    Math.max(workArea.y, workArea.y + workArea.height - clampedHeight),
  );

  return {
    x,
    y,
    width: clampedWidth,
    height: clampedHeight,
    isMaximized: state.isMaximized,
  };
}

async function persistWindowState(win: BrowserWindow): Promise<void> {
  if (win.isDestroyed()) return;
  const isMaximized = win.isMaximized();
  const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
  await updateConfig((cfg) => ({
    ...cfg,
    windowState: {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      isMaximized,
    },
  }));
}

interface CreateWindowOptions {
  initialVaultRoot?: string | null;
  inheritWorkspaceFrom?: BrowserWindow | null;
  persistInitialVault?: boolean;
  /** Open initialVaultRoot as a temporary folder session (read a folder without
   *  turning it into a vault). Implies no persistence and no writes into it. */
  ephemeralVault?: boolean;
}

async function createWindow(
  options: CreateWindowOptions = {},
): Promise<BrowserWindow> {
  const createWindowStartedAt = performance.now();
  const mac = isMac();
  const cfg = await loadConfig();
  const restoredState = sanitizeWindowState(cfg.windowState);
  currentZoomFactor = normalizeZoomFactor(cfg.zoomFactor);
  const win = new BrowserWindow({
    width: restoredState?.width ?? DEFAULT_WINDOW_WIDTH,
    height: restoredState?.height ?? DEFAULT_WINDOW_HEIGHT,
    ...(restoredState ? { x: restoredState.x, y: restoredState.y } : {}),
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    show: false,
    autoHideMenuBar: true,
    ...windowFrameOptions(),
    titleBarStyle: mac ? "hiddenInset" : "hidden",
    trafficLightPosition: { x: 16, y: 16 },
    ...(mac
      ? {
          // The renderer now runs fully opaque, so keeping the
          // BrowserWindow transparent forces macOS into an unnecessary
          // compositing path that makes typing feel mushy on large
          // displays. Use a solid background instead.
          backgroundColor: MAC_WINDOW_BACKGROUND_COLOR,
          tabbingIdentifier: MAIN_WINDOW_TABBING_IDENTIFIER,
        }
      : {
          backgroundColor: "#faf7f0",
          icon: windowIconPath(),
        }),
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      // Keep the renderer isolated and node-free, but the current preload
      // still relies on Node/Electron APIs that are not available inside a
      // fully sandboxed preload context.
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      // Don't let Chromium throttle/freeze this renderer when it decides the
      // window is "background" — that can happen while the window is still
      // visually open (occlusion misdetection, display idle, some Wayland
      // compositors). When throttled, the renderer's JS input pipeline stalls,
      // so window-level shortcuts and CodeMirror's Vim keymap stop receiving
      // keys and keystrokes fall through as literal text, until a focus event
      // wakes it. The editor is the primary surface here, so keep it live. (#350)
      backgroundThrottling: false,
    },
  });

  workspaceWindowIds.add(win.id);
  applyWorkspaceWindowTitleBar(win);
  // AppKit can restore traffic lights after a native fullscreen transition.
  win.on("enter-full-screen", () => applyWorkspaceWindowTitleBar(win));
  win.on("leave-full-screen", () => applyWorkspaceWindowTitleBar(win));

  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = win;
    mainWindowReadyForAppEvents = false;
  }

  let persistWindowStateTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleWindowStatePersist = () => {
    if (persistWindowStateTimer) clearTimeout(persistWindowStateTimer);
    persistWindowStateTimer = setTimeout(() => {
      persistWindowStateTimer = null;
      void persistWindowState(win);
    }, WINDOW_STATE_PERSIST_DELAY_MS);
  };
  const flushWindowStatePersist = () => {
    if (persistWindowStateTimer) {
      clearTimeout(persistWindowStateTimer);
      persistWindowStateTimer = null;
    }
    void persistWindowState(win);
  };

  win.on("ready-to-show", () => {
    recordMainPerf(
      "main.window.ready-to-show",
      performance.now() - createWindowStartedAt,
      {
        restored: !!restoredState,
        uptimeMs: Math.round(process.uptime() * 1000),
      },
    );
    if (restoredState?.isMaximized) win.maximize();
    win.show();
    // Cloud, updates and link previews trust the system's certificates too,
    // read once the window is up rather than on the boot path (#1009).
    setTimeout(trustSystemCertificates, 2000);
  });
  win.webContents.on("did-start-loading", () => {
    readyWindowIds.delete(win.id);
    if (mainWindow === win) mainWindowReadyForAppEvents = false;
  });
  win.webContents.once("did-finish-load", () => {
    recordMainPerf(
      "main.window.did-finish-load",
      performance.now() - createWindowStartedAt,
      {
        restored: !!restoredState,
        uptimeMs: Math.round(process.uptime() * 1000),
      },
    );
  });

  win.on("move", scheduleWindowStatePersist);
  win.on("resize", scheduleWindowStatePersist);
  win.on("maximize", scheduleWindowStatePersist);
  win.on("unmaximize", scheduleWindowStatePersist);
  win.on("close", flushWindowStatePersist);
  win.on("close", (event) => {
    const hide = shouldHideOnClose({
      keepRunningInTray,
      quitting: appQuitting,
      sessionEnding: sessionEnd.isEnding(performance.now()),
      isWorkspaceWindow: isWorkspaceWindow(win),
      otherVisibleWorkspaceWindows: BrowserWindow.getAllWindows().filter(
        (other) =>
          other !== win &&
          !other.isDestroyed() &&
          isWorkspaceWindow(other) &&
          other.isVisible(),
      ).length,
    });
    if (!hide) {
      const unsaved = unsavedNotes.countFor(win.webContents.id);
      if (
        unsaved > 0 &&
        !unsavedNotesLeaveConfirmed &&
        !installingUpdate &&
        !sessionEnd.isEnding(performance.now())
      ) {
        event.preventDefault();
        void askToLeaveUnsavedNotes(win, unsaved, "close").then((leave) => {
          if (!leave || win.isDestroyed()) return;
          unsavedNotes.forget(win.webContents.id);
          win.close();
        });
      }
      return;
    }
    event.preventDefault();
    hideWindowToTray(win);
  });
  // Windows asks every window before logging off; a close we prevent there
  // would hold up the session ending. Asking is not ending, so the question
  // lapses unless `session-end` follows.
  win.on("query-session-end", () => sessionEnd.query(performance.now()));
  win.on("session-end", () => sessionEnd.end());
  const unsavedNotesKey = win.webContents.id;
  win.on("closed", () => {
    unsavedNotes.forget(unsavedNotesKey);
    if (persistWindowStateTimer) clearTimeout(persistWindowStateTimer);
    trayHiddenWindowIds.delete(win.id);
    workspaceWindowIds.delete(win.id);
    windowVaults.clearWindow(win.id);
    readyWindowIds.delete(win.id);
    pendingWindowNoteOpens.delete(win.id);
    if (mainWindow === win) {
      // Promote only a real workspace window — never quick capture,
      // floating notes, or other utility windows. With none left,
      // mainWindow stays null and the next open recreates one.
      mainWindow =
        BrowserWindow.getAllWindows().find(
          (candidate) =>
            candidate.id !== win.id &&
            !candidate.isDestroyed() &&
            isWorkspaceWindow(candidate),
        ) ?? null;
      mainWindowReadyForAppEvents = mainWindow != null;
    }
  });

  installNavigationGuards(win);
  installZoomControls(win);
  installFrameEscape(win);
  applyZoomFactor(win, currentZoomFactor);

  if (
    options.inheritWorkspaceFrom &&
    !options.inheritWorkspaceFrom.isDestroyed()
  ) {
    inheritWindowWorkspaceSession(options.inheritWorkspaceFrom, win);
  } else if (options.initialVaultRoot) {
    try {
      await setVaultForWindow(win, options.initialVaultRoot, {
        persist: options.persistInitialVault !== false,
        ephemeral: options.ephemeralVault === true,
      });
    } catch (err) {
      if (!win.isDestroyed()) win.destroy();
      throw err;
    }
  }

  void loadRenderer(win);

  return win;
}

async function ensureMainWindow(): Promise<void> {
  if (mainWindow && !mainWindow.isDestroyed()) return;
  if (!app.isReady()) return;
  if (!creatingMainWindow) {
    creatingMainWindow = createWindow().finally(() => {
      creatingMainWindow = null;
    });
  }
  await creatingMainWindow;
}

async function openVaultInNewWindow(
  parentWindow?: BrowserWindow | null,
  root?: string | null,
): Promise<VaultInfo | null> {
  // A known vault root opens directly in a new window; otherwise fall back to
  // the folder picker (the "Browse for a folder…" path). (#244)
  let target = typeof root === "string" && root.trim() ? root.trim() : null;
  if (!target) {
    const options: Electron.OpenDialogOptions = {
      title: "Open Vault in New Window",
      properties: ["openDirectory", "createDirectory"],
      buttonLabel: "Open Vault",
    };
    const result = await showOpenDialog(parentWindow, options);
    if (result.canceled || result.filePaths.length === 0) return null;
    target = result.filePaths[0];
  }

  const win = await createWindow({
    initialVaultRoot: target,
    persistInitialVault: true,
  });
  if (parentWindow && !parentWindow.isDestroyed()) {
    win.moveTop();
  }
  return windowVaults.vaultForWindow(win.id);
}

async function currentRemoteWorkspaceInfo(): Promise<RemoteWorkspaceInfo | null> {
  const win = currentIpcWindow();
  const windowMode = win ? windowVaults.modeForWindow(win.id) : null;
  if (windowMode === "local") return null;
  if (!remoteWorkspaceConfig) {
    const cfg = await loadConfig();
    if (cfg.workspaceMode !== "remote" || !cfg.remoteWorkspace?.baseUrl)
      return null;
    remoteWorkspaceConfig = cfg.remoteWorkspace;
    currentRemoteWorkspaceProfileId = cfg.remoteWorkspaceProfileId;
  }
  if (win && windowMode && windowMode !== "remote") return null;
  if (!remoteWorkspaceConfig) return null;
  return {
    mode: "remote",
    baseUrl: remoteWorkspaceConfig.baseUrl,
    authConfigured: Boolean(remoteWorkspaceClient?.authToken),
    capabilities: remoteServerCapabilities,
    profileId: currentRemoteWorkspaceProfileId,
    bootError: remoteWorkspaceBootError,
  };
}

function deriveRemoteWorkspaceProfileName(
  input: {
    id?: string;
    baseUrl: string;
    vaultPath?: string | null;
  },
  existingProfiles: PersistedRemoteWorkspaceProfile[],
): string {
  let host = "ZenNotes Server";
  try {
    host = new URL(normalizeBaseUrl(input.baseUrl)).host || host;
  } catch {
    host = input.baseUrl.trim() || host;
  }

  const trimmedVaultPath = input.vaultPath?.trim() || null;
  let baseName = host;
  if (trimmedVaultPath) {
    const normalizedVaultPath = trimmedVaultPath
      .replace(/\\/g, "/")
      .replace(/\/+$/, "");
    const vaultName = path.posix.basename(normalizedVaultPath);
    if (vaultName && vaultName !== "." && vaultName !== "/") {
      baseName = `${vaultName} (${host})`;
    }
  }

  const otherProfiles = existingProfiles.filter(
    (entry) => entry.id !== input.id,
  );
  if (!otherProfiles.some((entry) => entry.name === baseName)) return baseName;

  let suffix = 2;
  while (otherProfiles.some((entry) => entry.name === `${baseName} ${suffix}`))
    suffix += 1;
  return `${baseName} ${suffix}`;
}

function profileMatchesConnection(
  profile: PersistedRemoteWorkspaceProfile,
  connection: PersistedRemoteWorkspaceConfig,
  vaultPath: string | null,
): boolean {
  return (
    normalizeBaseUrl(profile.baseUrl) ===
      normalizeBaseUrl(connection.baseUrl) &&
    (profile.vaultPath ?? null) === (vaultPath ?? null)
  );
}

function findRemoteProfileById(
  profiles: PersistedRemoteWorkspaceProfile[],
  id: string | null,
): PersistedRemoteWorkspaceProfile | null {
  if (!id) return null;
  return profiles.find((entry) => entry.id === id) ?? null;
}

/**
 * A server answered at its https address, so everything saved under the http
 * one goes there from now on. Call it only after that answer: a hotel's sign-in
 * page can redirect to https too. Tokens and extra headers are kept by profile
 * id and stay as they are; the token zn and the MCP servers read goes by
 * address and moves along. Never worth failing a connection over.
 */
async function keepServerAddress(saved: string, answered: string): Promise<void> {
  const from = normalizeBaseUrl(saved);
  if (from === answered) return;
  const moved = <T extends { baseUrl: string }>(entry: T): T =>
    normalizeBaseUrl(entry.baseUrl) === from
      ? { ...entry, baseUrl: answered }
      : entry;
  try {
    await updateConfig((cfg) => ({
      ...cfg,
      remoteWorkspace: cfg.remoteWorkspace && moved(cfg.remoteWorkspace),
      remoteWorkspaceProfiles: cfg.remoteWorkspaceProfiles.map(moved),
    }));
  } catch (err) {
    console.warn(
      "[remote] could not save the server's https address:",
      (err as Error).message,
    );
    return;
  }
  await carryServerToken(from, answered);
}

/** The token zn and the MCP servers look up by address, for a server that went
 *  from its http address to its https one. */
async function carryServerToken(from: string, to: string): Promise<void> {
  try {
    const stillUsed = (await loadConfig()).remoteWorkspaceProfiles.some(
      (entry) => normalizeBaseUrl(entry.baseUrl) === normalizeBaseUrl(from),
    );
    await moveServerToken(from, to, serverTokenPaths(), stillUsed);
  } catch (err) {
    console.warn(
      "[mcp] could not move the saved server token:",
      (err as Error).message,
    );
  }
}

async function migrateLegacyRemoteWorkspaceSecrets(): Promise<void> {
  const cfg = await loadConfig();
  let changed = false;
  let nextProfiles = [...cfg.remoteWorkspaceProfiles];
  let nextRemoteWorkspace = cfg.remoteWorkspace;
  let nextProfileId = cfg.remoteWorkspaceProfileId;

  for (const profile of nextProfiles) {
    if (profile.authToken && profile.authToken.trim()) {
      await setRemoteWorkspaceSecret(profile.id, profile.authToken);
      delete profile.authToken;
      changed = true;
    }
  }

  if (nextRemoteWorkspace?.authToken && nextRemoteWorkspace.authToken.trim()) {
    let targetProfile =
      findRemoteProfileById(nextProfiles, nextProfileId) ??
      nextProfiles.find(
        (entry) =>
          normalizeBaseUrl(entry.baseUrl) ===
          normalizeBaseUrl(nextRemoteWorkspace!.baseUrl),
      ) ??
      null;

    if (!targetProfile) {
      targetProfile = {
        id: randomUUID(),
        name: deriveRemoteWorkspaceProfileName(
          {
            baseUrl: nextRemoteWorkspace.baseUrl,
            vaultPath: currentVault?.root ?? null,
          },
          nextProfiles,
        ),
        baseUrl: normalizeBaseUrl(nextRemoteWorkspace.baseUrl),
        vaultPath: currentVault?.root ?? null,
        lastConnectedAt: null,
      };
      nextProfiles = [...nextProfiles, targetProfile].sort((a, b) =>
        a.name.localeCompare(b.name),
      );
    }

    // After this write the target profile holds the only copy of the
    // credential (the config's own copy is stripped right below). For a
    // config from before saved profiles existed, the config parser
    // synthesizes the legacy workspace's profile with a fresh random id on
    // every load and keeps remoteWorkspaceProfileId only when it matches a
    // profile, so the common legacy case arrives here with a found profile
    // and a null selection. Leaving the selection null strands the
    // credential: boot resolves the token through the selected profile and
    // lands on the reconnect screen asking for a token the user already
    // saved. Never steal an existing valid selection, though.
    if (!findRemoteProfileById(nextProfiles, nextProfileId)) {
      nextProfileId = targetProfile.id;
    }

    await setRemoteWorkspaceSecret(
      targetProfile.id,
      nextRemoteWorkspace.authToken,
    );
    nextRemoteWorkspace = { baseUrl: nextRemoteWorkspace.baseUrl };
    changed = true;
  }

  if (!changed) return;

  await updateConfig((current) => ({
    ...current,
    remoteWorkspace: nextRemoteWorkspace
      ? {
          baseUrl: normalizeBaseUrl(nextRemoteWorkspace.baseUrl),
        }
      : null,
    remoteWorkspaceProfiles: nextProfiles.map((profile) => ({
      id: profile.id,
      name: profile.name,
      baseUrl: normalizeBaseUrl(profile.baseUrl),
      vaultPath: profile.vaultPath ?? null,
      lastConnectedAt: profile.lastConnectedAt ?? null,
    })),
    remoteWorkspaceProfileId: nextProfileId,
  }));
}

function stopRemoteWatch(): void {
  if (stopRemoteVaultWatch) {
    stopRemoteVaultWatch();
    stopRemoteVaultWatch = null;
  }
}

/** Tell every remote window to re-pull the vault: its list is behind the server. */
function sendRemoteResync(): void {
  windowVaults.sendRemoteVaultChange({
    kind: "change",
    path: "",
    folder: "inbox",
    scope: "resync",
  });
}

function startRemoteWatch(
  client: RemoteServerClient,
  capabilities: ServerCapabilities,
): void {
  stopRemoteWatch();
  if (!capabilities.supportsWatch) {
    // A server can run with its watcher disabled (inotify-restricted hosts,
    // ZENNOTES_DISABLE_WATCHER). Say so once, or "no live updates" has no
    // trace anywhere.
    console.warn(
      `[remote] ${client.baseUrl} reports no watch support; live updates are off for this workspace`,
    );
    return;
  }
  stopRemoteVaultWatch = client.watchVaultChanges(
    (ev) => {
      windowVaults.sendRemoteVaultChange(ev);
    },
    {
      onReconnect: () => sendRemoteResync(),
    },
  );
}

async function setVaultForWindow(
  win: BrowserWindow,
  root: string,
  options: { persist?: boolean; ephemeral?: boolean } = {},
): Promise<VaultInfo> {
  // A temporary folder session (drag a folder onto the app to read it) must not
  // write anything into the folder: skip the vault layout, and register the
  // root so the settings/tab/cache writers stay hands-off. persist:false keeps
  // it out of the saved config and the remembered-vaults list.
  if (isRemoteMirrorPath(root)) {
    throw new Error(
      "This folder is the offline copy of a server vault. Open it from its remote under Settings → Vault.",
    );
  }
  if (options.ephemeral) {
    registerEphemeralRoot(root);
  } else {
    await ensureVaultLayout(root);
  }
  const vault = {
    ...(await describeVault(path.resolve(root))),
    temporary: options.ephemeral === true,
  };
  windowVaults.setLocalVault(win.id, vault);
  currentVault = vault;
  currentWorkspaceMode = "local";
  if (!windowVaults.hasRemoteWindows()) {
    remoteWorkspaceClient = null;
    remoteWorkspaceConfig = null;
    currentRemoteWorkspaceProfileId = null;
    remoteServerCapabilities = null;
    stopRemoteWatch();
  }
  if (options.persist !== false) {
    await updateConfig((cfg) => ({
      ...cfg,
      workspaceMode: "local",
      vaultRoot: vault.root,
      localVaults: rememberLocalVault(cfg.localVaults, vault),
      remoteWorkspaceProfileId: null,
    }));
  }
  return vault;
}

async function setVault(root: string): Promise<VaultInfo> {
  const win = currentIpcWindow() ?? mainWindow;
  if (win && !win.isDestroyed()) return await setVaultForWindow(win, root);

  if (isRemoteMirrorPath(root)) {
    throw new Error("This folder is the offline copy of a server vault.");
  }
  await ensureVaultLayout(root);
  const vault = await describeVault(path.resolve(root));
  currentVault = vault;
  currentWorkspaceMode = "local";
  remoteWorkspaceClient = null;
  remoteWorkspaceConfig = null;
  currentRemoteWorkspaceProfileId = null;
  remoteServerCapabilities = null;
  stopRemoteWatch();
  await updateConfig((cfg) => ({
    ...cfg,
    workspaceMode: "local",
    vaultRoot: vault.root,
    localVaults: rememberLocalVault(cfg.localVaults, vault),
    remoteWorkspaceProfileId: null,
  }));
  return vault;
}

async function closeLocalVaultForWindow(): Promise<VaultInfo | null> {
  const win = currentIpcWindow() ?? mainWindow;
  if (win && !win.isDestroyed() && windowVaults.isRemoteWindow(win.id))
    return null;
  if ((!win || win.isDestroyed()) && currentWorkspaceMode === "remote")
    return null;
  const vault =
    win && !win.isDestroyed()
      ? windowVaults.vaultForWindow(win.id)
      : currentVault;
  if (!vault) return null;

  const cfg = await loadConfig();
  const candidates = new Map<string, { root: string; name: string }>();
  const remainingLocalVaults = forgetLocalVault(cfg.localVaults, vault.root);
  for (const entry of remainingLocalVaults) {
    candidates.set(path.resolve(entry.root), entry);
  }
  for (const entry of windowVaults.localVaultsExcept(vault.root)) {
    if (isRemoteMirrorPath(entry.root)) continue;
    const root = path.resolve(entry.root);
    if (!candidates.has(root)) candidates.set(root, entry);
  }
  const nextLocalVault = candidates.values().next().value ?? null;
  const nextVault =
    nextLocalVault && win && !win.isDestroyed()
      ? await setVaultForWindow(win, nextLocalVault.root, { persist: false })
      : nextLocalVault
        ? await setVault(nextLocalVault.root)
        : null;

  if (!nextVault) {
    if (win && !win.isDestroyed()) {
      windowVaults.clearWindow(win.id);
    }
    if (
      currentVault &&
      path.resolve(currentVault.root) === path.resolve(vault.root)
    ) {
      currentVault = null;
    }
    currentWorkspaceMode = "local";
  }

  await updateConfig((cfg) => ({
    ...cfg,
    workspaceMode: "local",
    vaultRoot: nextVault ? nextVault.root : null,
    localVaults: forgetLocalVault(cfg.localVaults, vault.root),
    remoteWorkspaceProfileId: null,
  }));

  return nextVault;
}

async function listLocalVaults(): Promise<LocalVaultEntry[]> {
  // The asking window's vault first: a display name that changed on disk
  // (#692) reaches the remembered list here, so the switcher and the sidebar
  // header, which read that list, never lag behind the vault they show.
  const win = currentIpcWindow();
  const open = win ? windowVaults.vaultForWindow(win.id) : currentVault;
  if (open && (win ? windowVaults.modeForWindow(win.id) : currentWorkspaceMode) === "local") {
    await syncLocalVaultName(open.root);
  }
  const cfg = await loadConfig();
  let entries = cfg.localVaults;
  if (
    cfg.vaultRoot &&
    !entries.some(
      (entry) => path.resolve(entry.root) === path.resolve(cfg.vaultRoot!),
    )
  ) {
    try {
      entries = rememberLocalVault(entries, await describeVault(cfg.vaultRoot), 0);
    } catch {
      entries = [
        {
          root: path.resolve(cfg.vaultRoot),
          name: path.basename(cfg.vaultRoot),
          lastOpenedAt: 0,
        },
        ...entries,
      ];
    }
  }
  return entries;
}

/** Every local folder this app is known to treat as a vault: what the windows
 *  have open, a temporary folder session included, and what the switcher lists. */
async function knownLocalVaultRoots(): Promise<string[]> {
  const cfg = await loadConfig();
  return [
    ...windowVaults.localRoots(),
    ...cfg.localVaults.map((entry) => entry.root),
    ...(cfg.vaultRoot ? [cfg.vaultRoot] : []),
  ];
}

async function setRemoteWorkspace(
  baseUrl: string,
  authToken?: string | null,
  options: {
    persist?: boolean;
    profileId?: string | null;
    vaultPath?: string | null;
    headers?: readonly RemoteHeader[];
  } = {},
): Promise<{ vault: VaultInfo | null; capabilities: ServerCapabilities }> {
  const client = new RemoteServerClient({
    baseUrl: await secureServerAddress(baseUrl),
    authToken,
    headers: options.headers,
    onStalePath: () => sendRemoteResync(),
  });
  let capabilities = await client.getCapabilities();
  await keepServerAddress(baseUrl, client.baseUrl);
  remoteWorkspaceBootError = null;
  let vault = await client.getCurrentVault();
  const preferredVaultPath = options.vaultPath?.trim() || null;
  if (
    capabilities.supportsVaultSelection &&
    preferredVaultPath &&
    vault?.root !== preferredVaultPath
  ) {
    vault = await client.selectVaultPath(preferredVaultPath);
    // supportsWatch is per-watcher on the server (a root where fsnotify
    // fails falls back to a no-op watcher), so the snapshot taken before
    // the selection can be wrong in either direction for the vault we
    // actually landed on. Re-ask before the watch decision below.
    capabilities = await client.getCapabilities();
  }

  const win = currentIpcWindow() ?? mainWindow;
  const passCopy = options.profileId
    ? openOnlineOnce.delete(options.profileId)
    : false;
  const mirrorOrigin =
    options.profileId && !passCopy && (capabilities.supportsSync ?? 0) >= 1
      ? await getRemoteMirrorService()
          .openableOrigin(options.profileId)
          .catch(() => null)
      : null;
  if (mirrorOrigin && win && !win.isDestroyed()) {
    const profileId = mirrorOrigin.profileId;
    mirrorCapabilities.set(profileId, capabilities);
    if (!mirrorClients.has(profileId)) {
      mirrorClients.set(profileId, client);
      startMirrorWatch(profileId, client, capabilities);
    }
    currentRemoteWorkspaceProfileId = profileId;
    remoteWorkspaceConfig = { baseUrl: client.baseUrl };
    const mirrorVault = await openMirrorForWindow(win, mirrorOrigin);
    if (options.persist !== false) {
      await updateConfig((cfg) => ({
        ...cfg,
        workspaceMode: "remote",
        remoteWorkspace: remoteWorkspaceConfig,
        remoteWorkspaceProfileId: profileId,
      }));
    }
    return { vault: mirrorVault, capabilities };
  }
  currentWorkspaceMode = "remote";
  currentVault = vault;
  if (win && !win.isDestroyed()) {
    windowVaults.setRemoteVault(win.id, vault);
  }
  remoteWorkspaceClient = client;
  remoteServerCapabilities = capabilities;
  currentRemoteWorkspaceProfileId = options.profileId ?? null;
  remoteWorkspaceConfig = {
    baseUrl: client.baseUrl,
  };
  startRemoteWatch(client, capabilities);
  // Shares sent to this server while it was not connected file now, and the
  // sheet learns where this server files them.
  scheduleShareDrain();
  scheduleShareVaultsRefresh();

  if (options.persist !== false) {
    await updateConfig((cfg) => ({
      ...cfg,
      workspaceMode: "remote",
      remoteWorkspace: remoteWorkspaceConfig,
      remoteWorkspaceProfileId: currentRemoteWorkspaceProfileId,
    }));
  }

  return { vault, capabilities };
}

async function disconnectRemoteWorkspace(): Promise<VaultInfo | null> {
  const cfg = await loadConfig();
  const win = currentIpcWindow() ?? mainWindow;
  currentWorkspaceMode = "local";

  if (cfg.vaultRoot) {
    if (win && !win.isDestroyed()) {
      return await setVaultForWindow(win, cfg.vaultRoot);
    }
    return await setVault(cfg.vaultRoot);
  }

  if (win && !win.isDestroyed()) {
    windowVaults.clearWindow(win.id);
  }
  if (!windowVaults.hasRemoteWindows()) {
    remoteWorkspaceClient = null;
    remoteWorkspaceConfig = null;
    currentRemoteWorkspaceProfileId = null;
    remoteServerCapabilities = null;
  }
  currentVault = null;
  await updateConfig((current) => ({
    ...current,
    workspaceMode: "local",
    remoteWorkspaceProfileId: null,
  }));
  return null;
}

function inheritWindowWorkspaceSession(
  source: BrowserWindow,
  target: BrowserWindow,
): void {
  const vault = windowVaults.vaultForWindow(source.id);
  const mode = windowVaults.modeForWindow(source.id);
  if (!vault || !mode) return;
  if (mode === "remote") {
    windowVaults.setRemoteVault(target.id, vault);
  } else {
    windowVaults.setLocalVault(target.id, vault);
  }
}

function noteTitleFromRelPath(relPath: string): string {
  const base = path.posix.basename(relPath);
  return base.replace(/\.md$/i, "") || "Note";
}

function sanitizePdfFilename(name: string): string {
  const sanitized = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return sanitized || "Note";
}

/**
 * Export a note as a Word document with real Word styles.
 *
 * Rendering happens here in the main process (markdown → docx via
 * `note-docx.ts`) because the two things the renderer cannot do live here:
 * the save dialog, and reading local image files for embedding. Local vaults
 * only for now: the serializer reads assets straight off disk.
 */

const ASSET_SEARCH_DIRS = ["assets", "attachements", "_assets"];

/** First file under the asset folders whose basename matches, case-insensitive.
 *  Bounded depth so a stray symlink loop cannot hold the export hostage. */
async function findAssetByBasename(
  rootAbs: string,
  name: string,
): Promise<string | null> {
  const wanted = name.toLowerCase();
  const walk = async (dir: string, depth: number): Promise<string | null> => {
    if (depth > 6) return null;
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase() === wanted) {
        return path.join(dir, entry.name);
      }
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const hit = await walk(path.join(dir, entry.name), depth + 1);
      if (hit) return hit;
    }
    return null;
  };
  for (const sub of ASSET_SEARCH_DIRS) {
    const hit = await walk(path.join(rootAbs, sub), 0);
    if (hit) return hit;
  }
  return null;
}

/**
 * Size a picture for the Word document, or null when its bytes do not decode.
 * It fits the printable Letter column (6.5in at Word's 96dpi), scaling only
 * ever DOWN so small images keep their intrinsic size, which is the bitmap's
 * size over `pixelRatio`. An author's `|600` hint is honoured inside that
 * column; `|600x400` fixes both.
 */
function fitDocxImage(
  data: Buffer,
  type: ResolvedImage["type"],
  size: { width: number; height?: number } | undefined,
  pixelRatio = 1,
): ResolvedImage | null {
  const bitmap = nativeImage.createFromBuffer(data).getSize();
  if (bitmap.width === 0 || bitmap.height === 0) return null;
  const imageSize = {
    width: bitmap.width / pixelRatio,
    height: bitmap.height / pixelRatio,
  };
  const maxWidth = 624;
  const requestedWidth = size?.width
    ? Math.min(size.width, maxWidth)
    : Math.min(imageSize.width, maxWidth);
  const scale = requestedWidth / imageSize.width;
  const height =
    size?.width && size.height
      ? Math.round((size.height * requestedWidth) / size.width)
      : Math.round(imageSize.height * scale);
  return { data, width: Math.round(requestedWidth), height, type };
}

/**
 * Every drawing a note embeds, as the PNG the export window rendered for it,
 * keyed by the embed's target as written (`diagram.excalidraw`). Word export
 * has no drawing renderer of its own, so it borrows the PDF export's hidden
 * preview, which already waits for each drawing to finish or fail (#1078). A
 * drawing that failed, or did not finish in time, is missing from the map and
 * exports as its alt text.
 */
async function renderNoteDrawingPngs(
  relPath: string,
  parentWindow: BrowserWindow | null | undefined,
): Promise<Map<string, Buffer>> {
  return withExportWindow(relPath, parentWindow, async (exportWindow) => {
    const found: unknown = await exportWindow.webContents.executeJavaScript(
      `Array.from(document.querySelectorAll('[data-excalidraw-embed]')).map((host) => [
        (host.getAttribute('data-excalidraw-embed') || '').trim(),
        host.querySelector('img[data-excalidraw-state="ready"]')?.getAttribute('src') || ''
      ])`,
      true,
    );
    const pngs = new Map<string, Buffer>();
    if (!Array.isArray(found)) return pngs;
    for (const entry of found) {
      if (!Array.isArray(entry)) continue;
      const [target, src] = entry as unknown[];
      if (typeof target !== "string" || typeof src !== "string") continue;
      if (!target || pngs.has(target)) continue;
      const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(src);
      if (match) pngs.set(target, Buffer.from(match[1], "base64"));
    }
    return pngs;
  });
}

async function exportNoteDocx(
  relPath: string,
  parentWindow: BrowserWindow | null | undefined,
): Promise<string | null> {
  if (isRemoteWorkspaceActive()) {
    throw new Error("Word export is available for local vaults only, for now.");
  }
  const v = requireVault();

  const suggestedName = `${sanitizePdfFilename(noteTitleFromRelPath(relPath))}.docx`;
  const saveDialogOptions = {
    title: "Export Note as Word Document",
    defaultPath: path.join(app.getPath("documents"), suggestedName),
    buttonLabel: "Export Word Document",
    filters: [{ name: "Word Document", extensions: ["docx"] }],
  };
  const result = parentWindow
    ? await dialog.showSaveDialog(parentWindow, saveDialogOptions)
    : await dialog.showSaveDialog(saveDialogOptions);
  if (result.canceled || !result.filePath) return null;
  const targetPath = result.filePath.toLowerCase().endsWith(".docx")
    ? result.filePath
    : `${result.filePath}.docx`;

  const note = await readNote(v.root, relPath);
  const noteDir = path.posix.dirname(relPath);
  const rootAbs = path.resolve(v.root);

  // Drawings are rendered once, on the first drawing the document reaches,
  // and only for a note that embeds one (#1078).
  let drawings: Promise<Map<string, Buffer>> | null = null;

  // Resolve a markdown image src to bytes + pixel size, or null for anything
  // that cannot be embedded (remote URLs, files outside the vault, formats
  // Word rejects that nativeImage cannot decode either). Null degrades to the
  // image's alt text in the document rather than failing the export.
  const resolveImage = async (
    src: string,
    size?: { width: number; height?: number },
  ): Promise<ResolvedImage | null> => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return null;
    const decoded = decodeURIComponent(src);
    if (isDrawingEmbedTarget(decoded)) {
      drawings ??= renderNoteDrawingPngs(relPath, parentWindow).catch((err) => {
        console.warn("[export] drawings did not render for Word export", err);
        return new Map<string, Buffer>();
      });
      const png = (await drawings).get(decoded.trim());
      // The preview exports a drawing at 2x, so its natural size is half the bitmap.
      return png ? fitDocxImage(png, "png", size, 2) : null;
    }
    const candidates = [
      path.resolve(rootAbs, noteDir === "." ? "" : noteDir, decoded),
      path.resolve(rootAbs, decoded.replace(/^\/+/, "")),
    ];
    // A wikilink embed names the file, not its folder (`![[chart.png]]`),
    // the way the editor resolves it: look through the asset folders for the
    // basename when neither literal path exists (#629).
    if (!decoded.includes("/")) {
      const found = await findAssetByBasename(rootAbs, decoded);
      if (found) candidates.push(found);
    }
    for (const abs of candidates) {
      if (abs !== rootAbs && !abs.startsWith(rootAbs + path.sep)) continue;
      let data: Buffer;
      try {
        data = await fsp.readFile(abs);
      } catch {
        continue;
      }
      const ext = path.extname(abs).toLowerCase();
      let type: "png" | "jpg" | "gif" | "bmp";
      if (ext === ".png") type = "png";
      else if (ext === ".jpg" || ext === ".jpeg") type = "jpg";
      else if (ext === ".gif") type = "gif";
      else if (ext === ".bmp") type = "bmp";
      else {
        // Word will not take this format directly; if Chromium can decode it
        // (webp, icns…), re-encode to PNG. An empty result means it could not.
        const converted = nativeImage.createFromBuffer(data);
        if (converted.isEmpty()) return null;
        data = converted.toPNG();
        type = "png";
      }
      return fitDocxImage(data, type, size);
    }
    return null;
  };

  // Settings → Typography → Headings, in print shades (the main process has
  // no theme to read); levels with nothing set keep Word's own heading look.
  const portable = getPortableConfigSnapshot();
  const headingLook = printHeadingLook(portable.headingStyles, portable.colorHeadings === true);
  const buffer = await renderNoteDocx(note.body, note.title, resolveImage, headingLook);
  await fsp.mkdir(path.dirname(targetPath), { recursive: true });
  await fsp.writeFile(targetPath, buffer);
  return targetPath;
}

/**
 * Save a copy of a note's Markdown anywhere on disk (#1216). The text goes out
 * untouched, byte for byte from a local vault, so links and embeds still point
 * at the vault. It is read before the dialog opens: the copy is the note as it
 * was when the person asked for it.
 */
async function exportNoteMarkdown(
  relPath: string,
  parentWindow: BrowserWindow | null | undefined,
): Promise<string | null> {
  if (!/\.md$/i.test(relPath)) {
    throw new Error("Only notes can be exported as Markdown.");
  }
  const vaultRoot = isRemoteWorkspaceActive() ? null : requireVault().root;
  const data =
    vaultRoot === null
      ? (await requireRemoteWorkspaceClient().readNote(relPath)).body
      : await fsp.readFile(absolutePath(vaultRoot, relPath));

  const suggestedName = `${sanitizePdfFilename(noteTitleFromRelPath(relPath))}.md`;
  const saveDialogOptions = {
    title: "Export Note as Markdown",
    defaultPath: path.join(app.getPath("documents"), suggestedName),
    buttonLabel: "Export Markdown",
    filters: [{ name: "Markdown", extensions: ["md"] }],
  };
  const result = parentWindow
    ? await dialog.showSaveDialog(parentWindow, saveDialogOptions)
    : await dialog.showSaveDialog(saveDialogOptions);
  if (result.canceled || !result.filePath) return null;
  return await writeMarkdownExport(result.filePath, data, vaultRoot);
}

function ensurePdfExtension(targetPath: string): string {
  return targetPath.toLowerCase().endsWith(".pdf")
    ? targetPath
    : `${targetPath}.pdf`;
}

async function waitForExportWindowState(
  win: BrowserWindow,
  timeoutMs = 15000,
): Promise<void> {
  const startedAt = Date.now();
  while (!win.isDestroyed()) {
    const state = await win.webContents.executeJavaScript(
      'document.body?.dataset.exportState ?? ""',
      true,
    );
    if (state === "ready") return;
    if (state === "error") {
      const message = await win.webContents.executeJavaScript(
        'document.body?.dataset.exportError ?? "The export renderer reported an error."',
        true,
      );
      throw new Error(
        typeof message === "string"
          ? message
          : "The export renderer reported an error.",
      );
    }
    if (Date.now() - startedAt >= timeoutMs) {
      throw new Error(
        "Timed out while preparing the note preview for export.",
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The export window closed before the export completed.");
}

async function exportNotePdf(
  relPath: string,
  parentWindow: BrowserWindow | null | undefined,
): Promise<string | null> {
  const current =
    parentWindow && !parentWindow.isDestroyed()
      ? windowVaults.vaultForWindow(parentWindow.id)
      : (currentVault ??
        (isRemoteWorkspaceActive()
          ? await requireRemoteWorkspaceClient().getCurrentVault()
          : null));
  if (!current) {
    throw new Error("No active vault is available for PDF export.");
  }

  const suggestedName = `${sanitizePdfFilename(noteTitleFromRelPath(relPath))}.pdf`;
  const saveDialogOptions = {
    title: "Export Note as PDF",
    defaultPath: path.join(app.getPath("documents"), suggestedName),
    buttonLabel: "Export PDF",
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  };
  const result = parentWindow
    ? await dialog.showSaveDialog(parentWindow, saveDialogOptions)
    : await dialog.showSaveDialog(saveDialogOptions);
  if (result.canceled || !result.filePath) return null;

  const targetPath = ensurePdfExtension(result.filePath);
  return withExportWindow(relPath, parentWindow, async (exportWindow) => {
    await exportWindow.webContents.executeJavaScript(
      "document.fonts ? document.fonts.ready.then(() => true) : Promise.resolve(true)",
      true,
    );
    const pdf = await exportWindow.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
    });
    await fsp.mkdir(path.dirname(targetPath), { recursive: true });
    await fsp.writeFile(targetPath, pdf);
    return targetPath;
  });
}

/**
 * Open the hidden export window on a note, run `use` once its preview has
 * rendered (every image and drawing settled), then close it. PDF export prints
 * it; Word export reads the drawings out of it.
 */
async function withExportWindow<T>(
  relPath: string,
  parentWindow: BrowserWindow | null | undefined,
  use: (exportWindow: BrowserWindow) => Promise<T>,
): Promise<T> {
  const mac = isMac();
  const exportWindow = new BrowserWindow({
    width: 1024,
    height: 1400,
    show: false,
    autoHideMenuBar: true,
    ...windowFrameOptions(),
    titleBarStyle: mac ? "hiddenInset" : "hidden",
    trafficLightPosition: { x: 12, y: 12 },
    ...(mac
      ? {
          backgroundColor: "#ffffff",
        }
      : {
          backgroundColor: "#ffffff",
          icon: windowIconPath(),
        }),
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  try {
    if (parentWindow && !parentWindow.isDestroyed()) {
      inheritWindowWorkspaceSession(parentWindow, exportWindow);
    }
    installNavigationGuards(exportWindow);
    applyZoomFactor(exportWindow, currentZoomFactor);
    const loaded = await loadRenderer(
      exportWindow,
      `exportNote=${encodeURIComponent(relPath)}`,
    );
    if (!loaded) {
      throw new Error(
        "ZenNotes was updated on disk. Restart it to finish the update, then export again.",
      );
    }

    await waitForExportWindowState(exportWindow);
    return await use(exportWindow);
  } finally {
    windowVaults.clearWindow(exportWindow.id);
    if (!exportWindow.isDestroyed()) {
      exportWindow.destroy();
    }
  }
}

/** Where a shared server token lives, and the app's receipts for it (#830). */
function serverTokenPaths(): ServerTokenPaths {
  return {
    configDir: getConfigDir(),
    receiptsPath: path.join(
      app.getPath("userData"),
      "mcp",
      "shared-server-tokens.json",
    ),
  };
}

/** What Settings → Connectors → Agent skills works from: this machine's home
 *  and environment, the skills this build carries, and the app's record of
 *  the copies it installed. */
function agentSkillsContext(): AgentSkillsContext {
  return {
    homeDir: app.getPath("home"),
    env: process.env,
    receiptsPath: path.join(
      app.getPath("userData"),
      "agent-skills",
      "installed.json",
    ),
    bundle: AGENT_SKILLS_BUNDLE,
  };
}

/** The renderer names an agent and nothing else. An id the list does not
 *  hold is refused before any path is built from it. */
function requireAgentSkillsClient(id: unknown): AgentSkillsClientId {
  if (!isAgentSkillsClientId(id)) throw new Error("Unknown agent.");
  return id;
}

/** The server Settings → Connectors → Server token is about: the persisted
 *  workspace, because that is what both MCP servers read to follow the app,
 *  picked the same way (the configured profile, else one with the same URL),
 *  with the token the app connects to it with. */
async function serverTokenTarget(): Promise<ServerTokenTarget | null> {
  const cfg = await loadConfig();
  if (cfg.workspaceMode !== "remote" || !cfg.remoteWorkspace?.baseUrl) {
    return null;
  }
  const baseUrl = normalizeBaseUrl(cfg.remoteWorkspace.baseUrl);
  const profile =
    findRemoteProfileById(
      cfg.remoteWorkspaceProfiles,
      cfg.remoteWorkspaceProfileId,
    ) ??
    cfg.remoteWorkspaceProfiles.find(
      (entry) => normalizeBaseUrl(entry.baseUrl) === baseUrl,
    ) ??
    null;
  const token =
    (profile && (await getRemoteWorkspaceSecret(profile.id))) ??
    cfg.remoteWorkspace.authToken ??
    null;
  return { baseUrl, token: token?.trim() || null };
}

/** A shared token follows the app's; the file is never worth failing a
 *  profile change over. */
async function followSharedServerToken(
  baseUrl: string,
  previous: string | null,
  next: string | null,
): Promise<void> {
  try {
    await followAppServerToken(baseUrl, previous, next, serverTokenPaths());
  } catch (err) {
    console.warn(
      "[mcp] could not update the shared server token:",
      (err as Error).message,
    );
  }
}

async function listRemoteWorkspaceProfiles(): Promise<
  RemoteWorkspaceProfile[]
> {
  const cfg = await loadConfig();
  return await Promise.all(
    cfg.remoteWorkspaceProfiles.map(async (profile) => ({
      id: profile.id,
      name: profile.name,
      baseUrl: profile.baseUrl,
      vaultPath: profile.vaultPath ?? null,
      lastConnectedAt: profile.lastConnectedAt ?? null,
      hasCredential: Boolean(await getRemoteWorkspaceSecret(profile.id)),
      headerNames: (await getRemoteWorkspaceHeaders(profile.id)).map(
        (header) => header.name,
      ),
    })),
  );
}

/**
 * Headers from a renderer are re-read here: main never trusts the renderer's
 * list, and a list that does not parse is refused with the reason instead of
 * being sent in part. `undefined` and `null` mean "not given".
 */
function remoteHeadersFromRenderer(value: unknown): RemoteHeader[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    throw new Error("Extra headers must be a list of name and value pairs.");
  }
  const pairs = value.map((entry) => {
    const { name, value: headerValue } = (entry ?? {}) as Record<
      string,
      unknown
    >;
    if (typeof name !== "string" || typeof headerValue !== "string") {
      throw new Error("Extra headers must be a list of name and value pairs.");
    }
    return { name, value: headerValue };
  });
  const parsed = parseRemoteHeaders(formatRemoteHeaders(pairs));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.headers;
}

async function saveRemoteWorkspaceProfile(
  input: RemoteWorkspaceProfileInput & { lastConnectedAt?: number | null },
): Promise<RemoteWorkspaceProfile> {
  const normalizedId = input.id?.trim() || randomUUID();
  const nextHeaders = remoteHeadersFromRenderer(input.headers);
  const nextToken = input.clearAuthToken
    ? null
    : typeof input.authToken === "string" && input.authToken.trim()
      ? input.authToken.trim()
      : undefined;
  const previousToken =
    nextToken === undefined
      ? null
      : await getRemoteWorkspaceSecret(normalizedId);
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  const previousBaseUrl = findRemoteProfileById(
    (await loadConfig()).remoteWorkspaceProfiles,
    normalizedId,
  )?.baseUrl;
  await updateConfig((cfg) => {
    const normalizedBaseUrl = baseUrl;
    const trimmedName = input.name?.trim() || "";
    const normalizedVaultPath = input.vaultPath?.trim() || null;
    if (!normalizedId || !input.baseUrl.trim()) {
      throw new Error("Remote workspace profiles need a server URL.");
    }
    const nextNormalized: PersistedRemoteWorkspaceProfile = {
      id: normalizedId,
      name:
        trimmedName ||
        deriveRemoteWorkspaceProfileName(
          {
            id: normalizedId,
            baseUrl: normalizedBaseUrl,
            vaultPath: normalizedVaultPath,
          },
          cfg.remoteWorkspaceProfiles,
        ),
      baseUrl: normalizedBaseUrl,
      vaultPath: normalizedVaultPath,
      lastConnectedAt:
        typeof input.lastConnectedAt === "number" &&
        Number.isFinite(input.lastConnectedAt)
          ? input.lastConnectedAt
          : null,
    };
    const others = cfg.remoteWorkspaceProfiles.filter(
      (entry) => entry.id !== nextNormalized.id,
    );
    const nextProfiles = [...others, nextNormalized].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    let nextCurrentProfileId = cfg.remoteWorkspaceProfileId;
    if (remoteWorkspaceConfig) {
      if (
        profileMatchesConnection(
          nextNormalized,
          remoteWorkspaceConfig,
          currentVault?.root ?? null,
        )
      ) {
        nextCurrentProfileId = nextNormalized.id;
      } else if (cfg.remoteWorkspaceProfileId === nextNormalized.id) {
        nextCurrentProfileId = null;
      }
    }
    currentRemoteWorkspaceProfileId = nextCurrentProfileId;
    return {
      ...cfg,
      remoteWorkspaceProfiles: nextProfiles,
      remoteWorkspaceProfileId: nextCurrentProfileId,
    };
  });
  if (input.clearAuthToken) {
    await deleteRemoteWorkspaceSecret(normalizedId);
  } else if (typeof input.authToken === "string" && input.authToken.trim()) {
    await setRemoteWorkspaceSecret(normalizedId, input.authToken.trim());
  }
  if (nextHeaders !== undefined) {
    const stored = await setRemoteWorkspaceHeaders(normalizedId, nextHeaders);
    if (nextHeaders.length > 0 && !stored) {
      throw new Error(
        "ZenNotes could not store the extra headers securely, because no OS secret store is available.",
      );
    }
  }
  if (
    previousBaseUrl &&
    sameServerAddress(httpsAddressFor(previousBaseUrl) ?? "", baseUrl)
  ) {
    await carryServerToken(previousBaseUrl, baseUrl);
  }
  if (nextToken !== undefined) {
    await followSharedServerToken(input.baseUrl, previousToken, nextToken);
  }
  const cfg = await loadConfig();
  const normalized = findRemoteProfileById(
    cfg.remoteWorkspaceProfiles,
    normalizedId,
  );
  if (!normalized) {
    throw new Error("Remote workspace profile could not be saved.");
  }
  return {
    id: normalized.id,
    name: normalized.name,
    baseUrl: normalized.baseUrl,
    vaultPath: normalized.vaultPath ?? null,
    lastConnectedAt: normalized.lastConnectedAt ?? null,
    hasCredential: input.clearAuthToken
      ? false
      : typeof input.authToken === "string" && input.authToken.trim()
        ? true
        : Boolean(await getRemoteWorkspaceSecret(normalized.id)),
    headerNames: (await getRemoteWorkspaceHeaders(normalized.id)).map(
      (header) => header.name,
    ),
  };
}

async function deleteRemoteWorkspaceProfile(id: string): Promise<void> {
  const deletedSecret = await getRemoteWorkspaceSecret(id);
  let forgottenServer = null as string | null;
  await updateConfig((cfg) => {
    const deletedProfile = findRemoteProfileById(
      cfg.remoteWorkspaceProfiles,
      id,
    );
    const nextProfiles = cfg.remoteWorkspaceProfiles.filter(
      (entry) => entry.id !== id,
    );
    // Another saved vault on the same server still needs its token.
    if (
      deletedProfile &&
      !nextProfiles.some(
        (entry) =>
          normalizeBaseUrl(entry.baseUrl) ===
          normalizeBaseUrl(deletedProfile.baseUrl),
      )
    ) {
      forgottenServer = deletedProfile.baseUrl;
    }
    const nextCurrentProfileId =
      cfg.remoteWorkspaceProfileId === id ? null : cfg.remoteWorkspaceProfileId;
    const shouldClearLegacyRemoteWorkspace =
      !!deletedProfile &&
      !!cfg.remoteWorkspace &&
      normalizeBaseUrl(cfg.remoteWorkspace.baseUrl) ===
        normalizeBaseUrl(deletedProfile.baseUrl) &&
      !nextProfiles.some(
        (entry) =>
          normalizeBaseUrl(entry.baseUrl) ===
          normalizeBaseUrl(deletedProfile.baseUrl),
      );
    currentRemoteWorkspaceProfileId = nextCurrentProfileId;
    return {
      ...cfg,
      remoteWorkspace: shouldClearLegacyRemoteWorkspace
        ? null
        : cfg.remoteWorkspace,
      remoteWorkspaceProfiles: nextProfiles,
      remoteWorkspaceProfileId: nextCurrentProfileId,
    };
  });
  await deleteRemoteWorkspaceSecret(id);
  await deleteRemoteWorkspaceHeaders(id);
  if (forgottenServer) {
    await followSharedServerToken(forgottenServer, deletedSecret, null);
  }
  if (deletedSecret && currentRemoteWorkspaceProfileId === id) {
    remoteWorkspaceClient = null;
  }
}

async function connectRemoteWorkspaceProfile(
  profileId: string,
): Promise<{ vault: VaultInfo | null; capabilities: ServerCapabilities }> {
  const cfg = await loadConfig();
  const profile = findRemoteProfileById(cfg.remoteWorkspaceProfiles, profileId);
  if (!profile) {
    throw new Error("That saved remote workspace no longer exists.");
  }
  const authToken = await getRemoteWorkspaceSecret(profile.id);
  const headers = await getRemoteWorkspaceHeaders(profile.id);
  let result: Awaited<ReturnType<typeof setRemoteWorkspace>>;
  try {
    result = await setRemoteWorkspace(profile.baseUrl, authToken, {
      profileId: profile.id,
      vaultPath: profile.vaultPath,
      headers,
    });
  } catch (err) {
    // A profile with no saved token that the server turns away is missing a
    // token, not holding a wrong one: name the profile and where to add it,
    // instead of "check the auth token" for a token that was never sent (#870).
    if (!authToken && err instanceof RemoteRequestError && err.status === 401) {
      throw new Error(
        `No auth token is saved for "${profile.name}", and ${profile.baseUrl} needs one. Choose Edit on it under Settings → Vault → Saved Remote Workspaces and add the server's token.`,
      );
    }
    throw err;
  }
  const connectedAt = Date.now();
  await updateConfig((current) => ({
    ...current,
    remoteWorkspaceProfileId: profile.id,
    remoteWorkspaceProfiles: current.remoteWorkspaceProfiles.map((entry) =>
      entry.id === profile.id
        ? { ...entry, lastConnectedAt: connectedAt }
        : entry,
    ),
  }));
  currentRemoteWorkspaceProfileId = profile.id;
  return result;
}

/**
 * Re-read a local vault's display name (#692) and give every window on the
 * root, `currentVault` and the remembered-vaults list the result. After a
 * settings save this is what makes a rename land everywhere at once; on a
 * renderer's getCurrentVault and on every listing it is what makes an edit
 * to vault.json from outside (a git pull, another machine) show up. The
 * remembered list is compared on its own, not inferred from the windows: a
 * boot opens the vault without persisting, so the windows can already carry
 * the name while the list still holds the one from the last visit, and the
 * sidebar header reads the list. Returns the name in effect.
 */
async function syncLocalVaultName(root: string): Promise<string> {
  if (isRemoteMirrorPath(root)) {
    // A copy is named after its remote, not its folder, and is never in the
    // remembered list.
    const shown = windowVaults
      .localVaultsExcept("")
      .find((entry) => path.resolve(entry.root) === path.resolve(root));
    return shown?.name ?? path.basename(root);
  }
  const { name } = await describeVault(root);
  windowVaults.renameLocalVault(root, name);
  if (
    currentVault &&
    currentWorkspaceMode === "local" &&
    path.resolve(currentVault.root) === path.resolve(root) &&
    currentVault.name !== name
  ) {
    currentVault = { ...currentVault, name };
  }
  const remembered = (await loadConfig()).localVaults.find(
    (entry) => path.resolve(entry.root) === path.resolve(root),
  );
  if (remembered && remembered.name !== name) {
    await updateConfig((cfg) => ({
      ...cfg,
      localVaults: renameLocalVault(cfg.localVaults, root, name),
    }));
  }
  return name;
}

async function loadCurrentVaultFromConfig(): Promise<VaultInfo | null> {
  const win = currentIpcWindow() ?? mainWindow;
  if (win && !win.isDestroyed()) {
    const existing = windowVaults.vaultForWindow(win.id);
    if (existing) {
      if (windowVaults.modeForWindow(win.id) !== "local") return existing;
      if (existing.mirrorOf) return existing;
      return { ...existing, name: await syncLocalVaultName(existing.root) };
    }
  } else if (currentVault) {
    if (currentWorkspaceMode !== "local" || currentVault.mirrorOf) return currentVault;
    return { ...currentVault, name: await syncLocalVaultName(currentVault.root) };
  }
  const cfg = await loadConfig();
  remoteWorkspaceConfig = cfg.remoteWorkspace;
  currentRemoteWorkspaceProfileId = cfg.remoteWorkspaceProfileId;
  if (cfg.workspaceMode === "remote" && cfg.remoteWorkspace?.baseUrl) {
    const remoteProfile = findRemoteProfileById(
      cfg.remoteWorkspaceProfiles,
      cfg.remoteWorkspaceProfileId,
    );
    const authToken =
      (remoteProfile && (await getRemoteWorkspaceSecret(remoteProfile.id))) ??
      cfg.remoteWorkspace.authToken ??
      null;
    const headers = remoteProfile
      ? await getRemoteWorkspaceHeaders(remoteProfile.id)
      : [];
    // A remote with an offline copy opens the copy at once, reachable or
    // not (#1108): the copy comes first, and its sync reaches the server in
    // the background. A boot never waits on a server that is away.
    if (remoteProfile && win && !win.isDestroyed()) {
      const origin = await getRemoteMirrorService()
        .openableOrigin(remoteProfile.id)
        .catch(() => null);
      if (origin) {
        remoteWorkspaceBootError = null;
        currentRemoteWorkspaceProfileId = remoteProfile.id;
        const vault = await openMirrorForWindow(win, origin);
        void connectMirrorClient(remoteProfile.id);
        return vault;
      }
    }
    try {
      const loadRemote = async () =>
        await setRemoteWorkspace(cfg.remoteWorkspace!.baseUrl, authToken, {
          persist: false,
          profileId: remoteProfile?.id ?? cfg.remoteWorkspaceProfileId,
          vaultPath: remoteProfile?.vaultPath ?? null,
          headers,
        });
      const result =
        win && !win.isDestroyed()
          ? await ipcWindowContext.run(win, loadRemote)
          : await loadRemote();
      remoteWorkspaceBootError = null;
      return result.vault;
    } catch (err) {
      // The workspace stays CONFIGURED: an unreachable server is a state to
      // recover from, not a reason to pretend nothing was set up. The
      // renderer reads bootError off getRemoteWorkspaceInfo and shows a
      // reconnect screen instead of the first-boot Welcome; the profile id
      // is kept so a retry reuses the saved credential.
      remoteWorkspaceBootError =
        err instanceof Error && err.message.trim()
          ? err.message
          : `Could not connect to the ZenNotes server at ${cfg.remoteWorkspace.baseUrl}.`;
      return null;
    }
  }
  if (cfg.vaultRoot) {
    try {
      if (win && !win.isDestroyed()) {
        return await setVaultForWindow(win, cfg.vaultRoot, { persist: false });
      }
      return await setVault(cfg.vaultRoot);
    } catch {
      return null;
    }
  }
  return null;
}

function requireVault(): VaultInfo {
  const win = currentIpcWindow();
  const vault = win ? windowVaults.vaultForWindow(win.id) : currentVault;
  if (!vault) throw new Error("No vault is open");
  return vault;
}

function isRemoteWorkspaceActive(): boolean {
  const win = currentIpcWindow();
  if (win && !windowVaults.isRemoteWindow(win.id)) return false;
  return (
    remoteWorkspaceClient != null &&
    (win ? true : currentWorkspaceMode === "remote")
  );
}

function requireRemoteWorkspaceClient(): RemoteServerClient {
  if (!isRemoteWorkspaceActive() || !remoteWorkspaceClient) {
    throw new Error("No remote workspace is connected");
  }
  return remoteWorkspaceClient;
}

/** The delete/duplicate/restore endpoints shipped with server 2.24; against
 *  an older server the request would just 404. Name the real remedy instead. */
function requireRemoteAssetOps(action: string): RemoteServerClient {
  const client = requireAssetServerClient();
  const mirrorProfileId = currentMirrorProfileId();
  const capabilities = mirrorProfileId
    ? mirrorCapabilities.get(mirrorProfileId)
    : remoteServerCapabilities;
  if (!capabilities?.supportsAssetOps) {
    throw new Error(
      `${action} needs a newer ZenNotes server. Update the server and reconnect this workspace.`,
    );
  }
  return client;
}

// --- Offline copies of remote vaults (#1108) ---------------------------
//
// A window on a remote whose copy is on is a LOCAL window rooted at the copy,
// with `mirrorOf` naming the server: every vault handler takes the local path,
// so the vault reads and saves while the server is away. What still needs the
// server goes through the client below: attachments (not in the copy in this
// phase) and the change feed that tells the windows to pull.

let remoteMirrorService: RemoteMirrorSyncService | null = null;
/** One live client per remote whose copy a window shows. */
const mirrorClients = new Map<string, RemoteServerClient>();
const mirrorCapabilities = new Map<string, ServerCapabilities>();
const mirrorWatchStops = new Map<string, () => void>();
const mirrorConnecting = new Map<string, Promise<RemoteServerClient | null>>();
/** Remotes whose next connect opens the server online, past their copy: the
 *  server switched to a vault the copy was not made from (Open Online). */
const openOnlineOnce = new Set<string>();

function getRemoteMirrorService(): RemoteMirrorSyncService {
  remoteMirrorService ??= new RemoteMirrorSyncService({
    storageDirectory: path.join(app.getPath("userData"), "remote-mirrors"),
    profileName: async (id) =>
      findRemoteProfileById((await loadConfig()).remoteWorkspaceProfiles, id)
        ?.name ?? null,
    connection: async (id) => {
      const capabilities =
        mirrorCapabilities.get(id) ?? (await probeServerCapabilities(id));
      // Read after the probe, which can move the server to its https address.
      const profile = findRemoteProfileById(
        (await loadConfig()).remoteWorkspaceProfiles,
        id,
      );
      if (!profile) return null;
      return {
        baseUrl: await syncServerAddress(profile.baseUrl),
        authToken: await getRemoteWorkspaceSecret(profile.id),
        headers: await getRemoteWorkspaceHeaders(profile.id),
        // Unreachable: the request that follows says so. A copy exists only
        // for a server that spoke the protocol, so assume version 1.
        syncVersion: capabilities ? (capabilities.supportsSync ?? 0) : 1,
      };
    },
    withWindowSync: (root, run) => cloudSyncWindowBarrier.run(root, run),
  });
  return remoteMirrorService;
}

function isRemoteMirrorPath(candidate: string): boolean {
  return getRemoteMirrorService().isMirrorPath(candidate);
}

/** The remote whose offline copy the asking window shows, if any. */
function currentMirrorProfileId(win = currentIpcWindow()): string | null {
  if (!win || win.isDestroyed()) return null;
  if (windowVaults.modeForWindow(win.id) !== "local") return null;
  return windowVaults.vaultForWindow(win.id)?.mirrorOf?.profileId ?? null;
}

function mirrorWindows(profileId: string): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter(
    (win) => !win.isDestroyed() && currentMirrorProfileId(win) === profileId,
  );
}

function notifyMirrorWindows(
  profileId: string,
  event: { remote: boolean; removed?: boolean },
): void {
  for (const win of mirrorWindows(profileId)) {
    win.webContents.send(IPC.REMOTE_MIRROR_ON_CHANGE, event);
  }
}

/** A client for a saved remote, and what its server answered. Throws while the
 *  server cannot be reached. */
async function reachMirrorProfile(
  profileId: string,
): Promise<{ client: RemoteServerClient; capabilities: ServerCapabilities } | null> {
  const profile = findRemoteProfileById(
    (await loadConfig()).remoteWorkspaceProfiles,
    profileId,
  );
  if (!profile) return null;
  const client = new RemoteServerClient({
    baseUrl: await secureServerAddress(profile.baseUrl),
    authToken: await getRemoteWorkspaceSecret(profile.id),
    headers: await getRemoteWorkspaceHeaders(profile.id),
  });
  const capabilities = await client.getCapabilities();
  await keepServerAddress(profile.baseUrl, client.baseUrl);
  return { client, capabilities };
}

/** What a saved remote's server can do, asked without changing anything on it. */
async function probeServerCapabilities(
  profileId: string,
): Promise<ServerCapabilities | null> {
  try {
    const reached = await reachMirrorProfile(profileId);
    if (!reached) return null;
    mirrorCapabilities.set(profileId, reached.capabilities);
    return reached.capabilities;
  } catch {
    return null;
  }
}

/**
 * Reach the server behind a copy the way connecting to the remote does: pick
 * the remote's vault on a server that serves several (the choice is global to
 * the server), keep the client for attachments, and listen to its change
 * feed. Null while the server cannot be reached; the next sync tries again.
 */
function connectMirrorClient(
  profileId: string,
): Promise<RemoteServerClient | null> {
  const existing = mirrorClients.get(profileId);
  if (existing) return Promise.resolve(existing);
  const pending = mirrorConnecting.get(profileId);
  if (pending) return pending;
  const attempt = (async () => {
    const profile = findRemoteProfileById(
      (await loadConfig()).remoteWorkspaceProfiles,
      profileId,
    );
    try {
      const reached = await reachMirrorProfile(profileId);
      if (!profile || !reached) return null;
      const { client } = reached;
      let { capabilities } = reached;
      const vaultPath = profile.vaultPath?.trim() || null;
      if (capabilities.supportsVaultSelection && vaultPath) {
        const served = await client.getCurrentVault();
        if (served?.root !== vaultPath) {
          await client.selectVaultPath(vaultPath);
          capabilities = await client.getCapabilities();
        }
      }
      mirrorCapabilities.set(profileId, capabilities);
      mirrorClients.set(profileId, client);
      startMirrorWatch(profileId, client, capabilities);
      return client;
    } catch {
      return null;
    }
  })().finally(() => mirrorConnecting.delete(profileId));
  mirrorConnecting.set(profileId, attempt);
  return attempt;
}

function startMirrorWatch(
  profileId: string,
  client: RemoteServerClient,
  capabilities: ServerCapabilities,
): void {
  mirrorWatchStops.get(profileId)?.();
  mirrorWatchStops.delete(profileId);
  if (!capabilities.supportsWatch) return;
  // A feed event means "pull now"; the server's change log is the authority.
  mirrorWatchStops.set(
    profileId,
    client.watchVaultChanges(
      () => notifyMirrorWindows(profileId, { remote: true }),
      { onReconnect: () => notifyMirrorWindows(profileId, { remote: true }) },
    ),
  );
}

function forgetMirrorClient(profileId: string): void {
  mirrorWatchStops.get(profileId)?.();
  mirrorWatchStops.delete(profileId);
  mirrorClients.delete(profileId);
}

/** Show the copy in `win`. It never becomes a remembered local vault. */
async function openMirrorForWindow(
  win: BrowserWindow,
  origin: RemoteMirrorOrigin,
): Promise<VaultInfo> {
  const root = path.resolve(
    getRemoteMirrorService().mirrorRoot(origin.profileId, origin.vaultId),
  );
  await fsp.mkdir(root, { recursive: true });
  const vault: VaultInfo = {
    root,
    name: origin.profileName,
    mirrorOf: origin,
  };
  windowVaults.setLocalVault(win.id, vault);
  currentVault = vault;
  currentWorkspaceMode = "local";
  if (!windowVaults.hasRemoteWindows()) {
    remoteWorkspaceClient = null;
    remoteServerCapabilities = null;
    stopRemoteWatch();
  }
  return vault;
}

/** A remote's offline copy row, for the profile dialog. */
async function remoteOfflineCopyState(
  profileId: string,
): Promise<RemoteOfflineCopyState> {
  const service = getRemoteMirrorService();
  const settings = await service.profileSettings(profileId);
  const capabilities =
    mirrorCapabilities.get(profileId) ??
    (currentRemoteWorkspaceProfileId === profileId && remoteServerCapabilities
      ? remoteServerCapabilities
      : await probeServerCapabilities(profileId));
  return {
    supported: capabilities ? (capabilities.supportsSync ?? 0) >= 1 : null,
    serverVersion: capabilities?.version ?? null,
    enabled: settings?.enabled === true,
    status: await service.status(profileId),
  };
}

/** Attachments of a remote window, or of a window on a copy: both live on
 *  the server in this phase. */
function isAssetServerWindow(): boolean {
  return isRemoteWorkspaceActive() || currentMirrorProfileId() !== null;
}

function requireAssetServerClient(): RemoteServerClient {
  if (isRemoteWorkspaceActive()) return requireRemoteWorkspaceClient();
  const profileId = currentMirrorProfileId();
  if (!profileId) throw new Error("No remote workspace is connected");
  const client = mirrorClients.get(profileId);
  if (!client) {
    const name = windowVaults.vaultForWindow(currentIpcWindow()!.id)?.mirrorOf
      ?.profileName;
    throw new Error(remoteMirrorAttachmentOfflineMessage(name ?? "the server"));
  }
  return client;
}

/**
 * An attachment a note in an offline copy embeds. The copy holds notes only,
 * so its bytes come from the server; while the server is away an image says
 * so in its place instead of showing as broken. Null for a path in no copy.
 */
async function mirrorAssetResponse(abs: string): Promise<Response | null> {
  const resolved = path.resolve(abs);
  for (const win of BrowserWindow.getAllWindows()) {
    const vault = win.isDestroyed() ? null : windowVaults.vaultForWindow(win.id);
    if (!vault?.mirrorOf) continue;
    const root = path.resolve(vault.root);
    if (!resolved.startsWith(`${root}${path.sep}`)) continue;
    const rel = path.relative(root, resolved).split(path.sep).join("/");
    const client =
      mirrorClients.get(vault.mirrorOf.profileId) ??
      (await connectMirrorClient(vault.mirrorOf.profileId));
    if (client) {
      try {
        return await client.fetchAssetResponse(rel);
      } catch {
        // Away: the placeholder below says so.
      }
    }
    if (!/\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(rel)) {
      return new Response("Not in the offline copy", { status: 404 });
    }
    return new Response(offlineAttachmentSvg(), {
      headers: { "content-type": "image/svg+xml", "cache-control": "no-store" },
    });
  }
  return null;
}

function offlineAttachmentSvg(): string {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="72" viewBox="0 0 320 72">',
    '<rect x="0.5" y="0.5" width="319" height="71" rx="6" fill="none" stroke="#8a8a8a" stroke-dasharray="4 3"/>',
    '<text x="160" y="32" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="#8a8a8a">Not in the offline copy</text>',
    '<text x="160" y="52" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" fill="#8a8a8a">It shows when the server can be reached.</text>',
    "</svg>",
  ].join("");
}

/** A file the copy holds itself, for a window on a copy; null otherwise. */
async function mirrorLocalFile(rel: string): Promise<string | null> {
  if (!currentMirrorProfileId()) return null;
  const abs = absolutePath(requireVault().root, rel);
  try {
    return (await fsp.stat(abs)).isFile() ? abs : null;
  } catch {
    return null;
  }
}

/** A listing on a copy: the server's while it answers, the folder's (notes
 *  only, so usually nothing) while it is away, never a failed vault load. */
async function mirrorListing<T>(
  remote: (client: RemoteServerClient) => Promise<T>,
  local: () => Promise<T>,
): Promise<T> {
  const profileId = currentMirrorProfileId();
  const client = profileId ? mirrorClients.get(profileId) : null;
  if (!client) return await local();
  try {
    return await remote(client);
  } catch {
    return await local();
  }
}

/** The copy's server-side half of a Cloud vault call, or null for a window
 *  that shows no copy. Cloud's review and status run unchanged on a copy. */
function mirrorCloudProfile(): string | null {
  return currentMirrorProfileId();
}

/**
 * Enumerate installed font families for the font picker.
 *
 * On macOS we call `system_profiler SPFontsDataType -json` and pull the
 * `typefaces[].family` field out of each entry — that's the actual
 * family name users see in Font Book (`JetBrains Mono`, `SF Mono`),
 * not the raw filename. Falls back to the `font-list` package on other
 * platforms.
 */
function listFontFamiliesMac(): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(
      "/usr/sbin/system_profiler",
      ["SPFontsDataType", "-json"],
      { maxBuffer: 200 * 1024 * 1024 },
      async (err, stdout) => {
        if (err) {
          console.error("system_profiler failed", err);
          resolve([]);
          return;
        }
        try {
          const data = JSON.parse(stdout) as {
            SPFontsDataType: Array<{
              _name?: string;
              typefaces?: Array<{ family?: string; _name?: string }>;
            }>;
          };
          const entries = data.SPFontsDataType || [];
          const families = new Set<string>();
          for (const entry of entries) {
            const faces = entry.typefaces || [];
            for (const f of faces) {
              const name = f.family?.trim();
              if (!name) continue;
              // Skip macOS private system fonts (leading dot, e.g.
              // `.SF NS`, `.SF Arabic`) — they're meant for the OS,
              // not user-selectable text.
              if (name.startsWith(".")) continue;
              families.add(name);
            }
          }
          // Also include every file name that might not appear as a
          // registered typeface — rare but gives us an extra safety net
          // for fonts that were activated after boot and aren't yet in
          // the system_profiler cache.
          try {
            const homeFonts = path.join(
              app.getPath("home"),
              "Library",
              "Fonts",
            );
            const files = await fsp.readdir(homeFonts);
            for (const f of files) {
              if (/\.(ttf|otf|ttc|otc)$/i.test(f)) {
                // Not a family name but a filename — only add if we
                // can't find any family that shares its stem.
                const stem = f.replace(/\.(ttf|otf|ttc|otc)$/i, "");
                const guess = stem
                  .replace(/[-_]/g, " ")
                  .replace(/\s+/g, " ")
                  .trim();
                if (
                  guess &&
                  ![...families].some((fam) =>
                    guess.toLowerCase().startsWith(fam.toLowerCase()),
                  )
                ) {
                  // leave unmatched file stems out of the picker — they
                  // rarely map cleanly to a family the user would pick.
                }
              }
            }
          } catch {
            /* ignore */
          }
          resolve(
            [...families].sort((a, b) =>
              a.localeCompare(b, undefined, { sensitivity: "base" }),
            ),
          );
        } catch (e) {
          console.error("failed to parse system_profiler JSON", e);
          resolve([]);
        }
      },
    );
  });
}

async function listFontFamilies(): Promise<string[]> {
  if (process.platform === "darwin") {
    const list = await listFontFamiliesMac();
    if (list.length > 0) return list;
  }
  // Cross-platform fallback via the `font-list` package.
  try {
    const mod = (await import("font-list")) as unknown as {
      getFonts?: () => Promise<string[]>;
      default?: { getFonts?: () => Promise<string[]> };
    };
    const getFonts = mod.getFonts ?? mod.default?.getFonts;
    if (!getFonts) return [];
    const raw = await getFonts();
    const unique = new Set<string>();
    for (const f of raw) {
      const name = f.replace(/^"|"$/g, "").trim();
      if (name) unique.add(name);
    }
    return [...unique].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: "base" }),
    );
  } catch (err) {
    console.error("font-list fallback failed", err);
    return [];
  }
}

interface ListNotesStreamRequest {
  requestId?: unknown;
  chunkSize?: unknown;
  offset?: unknown;
}

interface ListNotesStreamState {
  notes: NoteMeta[];
  touchedAt: number;
}

const DEFAULT_LIST_NOTES_STREAM_CHUNK_SIZE = 500;
const MAX_LIST_NOTES_STREAM_CHUNK_SIZE = 1000;
const LIST_NOTES_STREAM_STATE_TTL_MS = 60_000;
const listNotesStreamStates = new Map<string, ListNotesStreamState>();

function listNotesStreamChunkSize(raw: unknown): number {
  const parsed = Number.parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(parsed) || parsed <= 0)
    return DEFAULT_LIST_NOTES_STREAM_CHUNK_SIZE;
  return Math.min(MAX_LIST_NOTES_STREAM_CHUNK_SIZE, parsed);
}

function listNotesStreamOffset(raw: unknown): number {
  const parsed = Number.parseInt(String(raw ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function pruneListNotesStreamStates(): void {
  const cutoff = Date.now() - LIST_NOTES_STREAM_STATE_TTL_MS;
  for (const [requestId, state] of listNotesStreamStates) {
    if (state.touchedAt < cutoff) listNotesStreamStates.delete(requestId);
  }
}

function registerIpc(): void {
  const handle = <Args extends unknown[], Result>(
    channel: string,
    listener: (
      event: IpcMainInvokeEvent,
      ...args: Args
    ) => Result | Promise<Result>,
  ): void => {
    const cloud = channel.startsWith("cloud");
    ipcMain.handle(channel, async (event, ...args) => {
      assertTrustedIpcEvent(event);
      const win = requireEventWindow(event);
      try {
        return await ipcWindowContext.run(
          win,
          async () => await listener(event, ...(args as Args)),
        );
      } catch (error) {
        throw cloud ? cloudIpcError(error) : error;
      }
    });
  };

  const on = <Args extends unknown[]>(
    channel: string,
    listener: (event: IpcMainEvent, ...args: Args) => void,
  ): void => {
    ipcMain.on(channel, (event, ...args) => {
      assertTrustedIpcEvent(event);
      const win = requireEventWindow(event);
      ipcWindowContext.run(win, () => listener(event, ...(args as Args)));
    });
  };

  handle(IPC.APP_PLATFORM, () => process.platform);

  handle(IPC.CLOUD_ACCOUNT_GET, () => getCloudAuthManager().status());
  handle(
    IPC.CLOUD_ACCOUNT_CONNECT,
    async (_event, requestedBaseUrl?: string) => {
      const baseUrl = resolveCloudBaseUrl(
        requestedBaseUrl,
        app.isPackaged,
        process.env["ZENNOTES_CLOUD_BASE_URL"],
      );
      const callbackUrl = cloudSignInUsesLoopback(app.isPackaged, process.platform)
        ? await getCloudAuthLoopbackServer().start(
            async (request) => await completeCloudAuthCallback(request),
          )
        : undefined;
      let result;
      try {
        result = await getCloudAuthManager().connect(baseUrl, callbackUrl);
      } catch (error) {
        if (callbackUrl) await getCloudAuthLoopbackServer().stop();
        throw error;
      }
      broadcastCloudAccountChange(await getCloudAuthManager().status());
      return result;
    },
  );
  handle(IPC.CLOUD_ACCOUNT_LOGOUT, async () => {
    cloudSyncService?.stop();
    await cloudAuthLoopbackServer?.stop();
    const status = await getCloudAuthManager().logout();
    broadcastCloudAccountChange(status);
    return status;
  });
  handle(IPC.CLOUD_VAULTS_LIST, () => getCloudSyncService().listVaults());
  handle(IPC.CLOUD_SERVICE_ACCOUNT_GET, () =>
    getCloudSyncService().serviceAccount(),
  );
  handle(IPC.CLOUD_PUBLISHED_NOTES_LIST, () =>
    getCloudSyncService().listPublishedNotes(),
  );
  handle(
    IPC.CLOUD_PUBLISHED_NOTE_CREATE,
    (_event, input: CloudPublishNoteInput) =>
      getCloudSyncService().publishNote(input, publishAssetFiles()),
  );
  handle(
    IPC.CLOUD_PUBLISHED_NOTE_UPDATE,
    (_event, shareId: number, input: CloudPublishNoteInput) =>
      getCloudSyncService().updatePublishedNote(
        shareId,
        input,
        publishAssetFiles(),
      ),
  );
  handle(IPC.CLOUD_PUBLISHED_NOTE_DELETE, (_event, shareId: number) =>
    getCloudSyncService().unpublishNote(shareId),
  );
  handle(IPC.CLOUD_VAULT_LINK_GET, () => {
    const mirror = mirrorCloudProfile();
    if (mirror) return getRemoteMirrorService().link(mirror);
    return getCloudSyncService().linkedVault(requireLocalCloudVaultRoot());
  });
  handle(IPC.CLOUD_VAULT_LINK_SET, async (_event, vaultId: string) =>
    getCloudSyncService().link(await requireUncontestedCloudVaultRoot(), vaultId),
  );
  handle(
    IPC.CLOUD_VAULT_LINK_CREATE,
    async (_event, name: string, options?: { encrypted?: boolean }) =>
      getCloudSyncService().createAndLink(await requireUncontestedCloudVaultRoot(), name, {
        encrypted: options?.encrypted === true,
      }),
  );
  handle(IPC.CLOUD_ENCRYPTION_STATUS, () =>
    getCloudSyncService().encryptionStatus(),
  );
  handle(IPC.CLOUD_ENCRYPTION_SETUP_PREPARE, (_event, passphrase: string) =>
    getCloudSyncService().prepareEncryptionSetup(String(passphrase ?? "")),
  );
  handle(IPC.CLOUD_ENCRYPTION_SETUP_FINISH, (_event, setupId: string) =>
    getCloudSyncService().finishEncryptionSetup(String(setupId ?? "")),
  );
  handle(IPC.CLOUD_ENCRYPTION_UNLOCK, (_event, secret: unknown) =>
    getCloudSyncService().unlockEncryption(encryptionSecret(secret)),
  );
  handle(
    IPC.CLOUD_ENCRYPTION_PASSPHRASE_CHANGE,
    (_event, current: unknown, next: string) =>
      getCloudSyncService().changeEncryptionPassphrase(
        encryptionSecret(current),
        String(next ?? ""),
      ),
  );
  handle(IPC.CLOUD_ENCRYPTION_RECOVERY_PREPARE, (_event, current: unknown) =>
    getCloudSyncService().prepareNewRecoveryKey(encryptionSecret(current)),
  );
  handle(IPC.CLOUD_ENCRYPTION_RECOVERY_FINISH, (_event, setupId: string) =>
    getCloudSyncService().finishNewRecoveryKey(String(setupId ?? "")),
  );
  handle(IPC.CLOUD_ENCRYPTION_LOCK, () =>
    getCloudSyncService().lockEncryption(),
  );
  handle(IPC.CLOUD_VAULT_ENCRYPT, async () =>
    getCloudSyncService().encryptLinkedVault(await requireUncontestedCloudVaultRoot()),
  );
  handle(IPC.CLOUD_VAULT_LINK_DELETE, () =>
    getCloudSyncService().unlink(requireLocalCloudVaultRoot()),
  );
  handle(IPC.CLOUD_VAULT_DELETE, () =>
    getCloudSyncService().deleteLinkedVault(requireLocalCloudVaultRoot()),
  );
  handle(IPC.CLOUD_VAULT_SYNC, async () => {
    const mirror = mirrorCloudProfile();
    if (mirror) {
      try {
        const summary = await getRemoteMirrorService().sync(mirror);
        // A server that came back gets its client and change feed again,
        // before the window lists what only the server holds.
        await connectMirrorClient(mirror);
        return summary;
      } finally {
        notifyMirrorWindows(mirror, { remote: false });
      }
    }
    return await getCloudSyncService().sync(await requireUncontestedCloudVaultRoot());
  });
  handle(IPC.CLOUD_VAULT_HAS_CHANGES, () => {
    const mirror = mirrorCloudProfile();
    if (mirror) return getRemoteMirrorService().hasRemoteChanges(mirror);
    return getCloudSyncService().hasRemoteChanges(requireLocalCloudVaultRoot());
  });
  on(IPC.CLOUD_VAULT_SYNC_WINDOW_ACK, (event, requestId: unknown, error: unknown) => {
    if (typeof requestId !== "string" || requestId.length > 100 ||
      (error !== null && (typeof error !== "string" || error.length > 2000))) return;
    cloudSyncWindowBarrier.acknowledge(event.sender.id, requestId, error);
  });
  handle(
    IPC.CLOUD_VAULT_BOOTSTRAP_CONFLICT_GET,
    (_event, conflict: CloudSyncBootstrapConflict) => {
      const mirror = mirrorCloudProfile();
      if (mirror) return getRemoteMirrorService().getBootstrapConflict(mirror, conflict);
      return getCloudSyncService().getBootstrapConflict(
        requireLocalCloudVaultRoot(),
        conflict,
      );
    },
  );
  handle(
    IPC.CLOUD_VAULT_BOOTSTRAP_CONFLICT_RESOLVE,
    async (_event, resolution: CloudSyncBootstrapConflictResolution) => {
      const mirror = mirrorCloudProfile();
      if (mirror) return getRemoteMirrorService().resolveBootstrapConflict(mirror, resolution);
      return getCloudSyncService().resolveBootstrapConflict(
        await requireUncontestedCloudVaultRoot(),
        resolution,
      );
    },
  );
  const reviewWindows = new Set<number>();
  handle(IPC.CLOUD_VAULT_CONFLICT_GET, async (event, conflictId: string, reviewId = "legacy") => {
    if (typeof conflictId !== "string" || conflictId.length > 200) throw new Error("Invalid conflict ID.");
    if (typeof reviewId !== "string" || reviewId.length > 100) throw new Error("Invalid review ID.");
    const owner = event.sender.id;
    const mirror = mirrorCloudProfile();
    const root = mirror ? requireVault().root : requireLocalCloudVaultRoot();
    cloudSyncWindowBarrier.claimReview(owner, root, conflictId, reviewId);
    if (!reviewWindows.has(owner)) {
      reviewWindows.add(owner);
      event.sender.once("destroyed", () => {
        cloudSyncWindowBarrier.releaseReview(owner);
        reviewWindows.delete(owner);
      });
    }
    try {
      if (mirror) return await getRemoteMirrorService().getConflict(mirror, conflictId);
      return await getCloudSyncService().getConflict(root, conflictId);
    } catch (error) {
      cloudSyncWindowBarrier.releaseReview(owner, conflictId, reviewId);
      throw error;
    }
  });
  handle(IPC.CLOUD_VAULT_CONFLICT_REVIEW_RELEASE, (event, conflictId: unknown, reviewId: unknown) => {
    if (typeof conflictId !== "string" || conflictId.length > 200) return;
    if (typeof reviewId !== "string" || reviewId.length > 100) return;
    cloudSyncWindowBarrier.releaseReview(event.sender.id, conflictId, reviewId);
  });
  handle(
    IPC.CLOUD_VAULT_CONFLICT_DRAFT_SAVE,
    (_event, conflictId: string, draftText: string | null) => {
      const mirror = mirrorCloudProfile();
      if (mirror) return getRemoteMirrorService().saveConflictDraft(mirror, conflictId, draftText);
      return getCloudSyncService().saveConflictDraft(
        requireLocalCloudVaultRoot(),
        conflictId,
        draftText,
      );
    },
  );
  handle(
    IPC.CLOUD_VAULT_CONFLICT_RESOLVE,
    async (_event, resolution: CloudSyncPendingConflictResolution) => {
      const mirror = mirrorCloudProfile();
      if (mirror) return getRemoteMirrorService().resolveConflict(mirror, resolution);
      return getCloudSyncService().resolveConflict(
        await requireUncontestedCloudVaultRoot(),
        resolution,
      );
    },
  );
  handle(IPC.CLOUD_VAULT_SETTINGS_CONFLICT_GET, () => {
    const mirror = mirrorCloudProfile();
    if (mirror) return getRemoteMirrorService().settingsConflict(mirror);
    return getCloudSyncService().settingsConflict(requireLocalCloudVaultRoot());
  });
  handle(
    IPC.CLOUD_VAULT_SETTINGS_CONFLICT_RESOLVE,
    async (_event, choice: CloudSyncSettingsChoice) => {
      const settled = choice === "cloud" ? "cloud" : "local";
      const mirror = mirrorCloudProfile();
      if (mirror) return getRemoteMirrorService().resolveSettingsConflict(mirror, settled);
      return getCloudSyncService().resolveSettingsConflict(
        await requireUncontestedCloudVaultRoot(),
        settled,
      );
    },
  );
  handle(IPC.CLOUD_BACKUPS_LIST, () =>
    getCloudSyncService().listBackups(requireLocalCloudVaultRoot()),
  );
  handle(IPC.CLOUD_BACKUP_SCHEDULE_GET, () =>
    getCloudSyncService().backupSchedule(requireLocalCloudVaultRoot()),
  );
  handle(IPC.CLOUD_BACKUP_SCHEDULE_UPDATE, (_event, enabled: boolean) =>
    getCloudSyncService().updateBackupSchedule(
      requireLocalCloudVaultRoot(),
      enabled,
    ),
  );
  handle(IPC.CLOUD_BACKUP_ITEMS_LIST, (_event, backupId: string) =>
    getCloudSyncService().listBackupItems(
      requireLocalCloudVaultRoot(),
      backupId,
    ),
  );
  handle(
    IPC.CLOUD_BACKUP_ITEMS_PAGE,
    (_event, backupId: unknown, query: unknown) => {
      if (typeof backupId !== "string" || !backupId || backupId.length > 200) {
        throw new Error("That backup identifier is invalid.");
      }
      return getCloudSyncService().listBackupItemsPage(
        requireLocalCloudVaultRoot(),
        backupId,
        cloudBackupItemsQuery(query),
      );
    },
  );
  handle(IPC.CLOUD_BACKUP_CREATE, (_event, label?: string) =>
    getCloudSyncService().createBackup(requireLocalCloudVaultRoot(), label),
  );
  handle(IPC.CLOUD_BACKUP_DOWNLOAD, async (event, backupId: string) => {
    const safeBackupId = backupId.replace(/[^a-zA-Z0-9-]/g, "");
    if (!safeBackupId) throw new Error("That backup identifier is invalid.");
    const result = await dialog.showSaveDialog(requireEventWindow(event), {
      title: "Save ZenNotes backup",
      defaultPath: path.join(
        app.getPath("downloads"),
        `zennotes-backup-${safeBackupId}.json.gz`,
      ),
      filters: [{ name: "ZenNotes backup", extensions: ["json.gz"] }],
    });
    if (result.canceled || !result.filePath) return;
    await getCloudSyncService().downloadBackup(
      requireLocalCloudVaultRoot(),
      backupId,
      result.filePath,
    );
  });
  handle(IPC.CLOUD_BACKUP_DELETE, (_event, backupId: string) =>
    getCloudSyncService().deleteBackup(requireLocalCloudVaultRoot(), backupId),
  );
  handle(IPC.CLOUD_BACKUP_RESTORE, async (_event, backupId: string) =>
    getCloudSyncService().restoreBackup(await requireUncontestedCloudVaultRoot(), backupId),
  );
  handle(
    IPC.CLOUD_BACKUP_NOTE_RESTORE,
    async (_event, backupId: string, snapshotItemId: number) =>
      getCloudSyncService().restoreBackupNote(
        await requireUncontestedCloudVaultRoot(),
        backupId,
        snapshotItemId,
      ),
  );

  handle(IPC.APP_PDF_VIEW_LOCATION, (event, frameName: unknown) =>
    readPdfViewLocation(event.sender, frameName),
  );
  handle(IPC.APP_PDF_FLASH_LOCATION, (event, frameName: unknown, target: unknown) =>
    flashPdfLocation(event.sender, frameName, target),
  );
  handle(IPC.APP_LIST_FONTS, async () => {
    return await listFontFamilies();
  });
  handle(IPC.APP_ICON_DATA_URL, async () => {
    try {
      const png = await fsp.readFile(windowIconPath());
      return `data:image/png;base64,${png.toString("base64")}`;
    } catch {
      return null;
    }
  });
  on(IPC.APP_RENDERER_READY, (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    readyWindowIds.add(win.id);
    flushWindowNoteOpens(win);
    if (win !== mainWindow) return;
    mainWindowReadyForAppEvents = true;
    flushPendingOpenNoteRequests(win);
    void flushPendingFloatingNoteRequests();
  });
  handle(IPC.APP_ZOOM_IN, async (e) => {
    return await adjustWindowZoom(
      BrowserWindow.fromWebContents(e.sender),
      ZOOM_STEP,
    );
  });
  handle(IPC.APP_ZOOM_OUT, async (e) => {
    return await adjustWindowZoom(
      BrowserWindow.fromWebContents(e.sender),
      -ZOOM_STEP,
    );
  });
  handle(IPC.APP_ZOOM_RESET, async (e) => {
    return await setWindowZoom(
      BrowserWindow.fromWebContents(e.sender),
      DEFAULT_ZOOM_FACTOR,
    );
  });
  handle(IPC.APP_UPDATER_GET_STATE, () => getAppUpdateState());
  handle(IPC.APP_UPDATER_CHECK, async () => await checkForAppUpdates());
  handle(IPC.APP_USAGE_COUNT, async (_e, event: unknown) => await sendUsageCount(event));
  // The vault comes from main-process state, like every other handler. A token
  // goes in and never comes back out.
  handle(IPC.OBSIDIAN_IMPORT_STATUS, () => obsidianImport.status());
  handle(IPC.OBSIDIAN_IMPORT_PICK, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const vault = isRemoteWorkspaceActive() ? null : win ? windowVaults.vaultForWindow(win.id) : currentVault;
    return await obsidianImport.pick(win, vault?.root ?? null);
  });
  handle(IPC.OBSIDIAN_IMPORT_START, async (_e, options: { includeTasks?: unknown; excluded?: unknown } | undefined) => {
    if (isRemoteWorkspaceActive()) throw new Error("Imports write to a local vault.");
    await obsidianImport.start(requireVault().root, options ?? {});
  });
  handle(IPC.OBSIDIAN_IMPORT_STOP, () => {
    obsidianImport.stop();
  });
  handle(IPC.OBSIDIAN_IMPORT_DISMISS, () => {
    obsidianImport.dismiss();
  });
  handle(IPC.LOGSEQ_IMPORT_STATUS, () => logseqImport.status());
  handle(IPC.LOGSEQ_IMPORT_PICK, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const vault = isRemoteWorkspaceActive() ? null : win ? windowVaults.vaultForWindow(win.id) : currentVault;
    return await logseqImport.pick(win, vault?.root ?? null);
  });
  handle(
    IPC.LOGSEQ_IMPORT_START,
    async (
      _e,
      options: { folder?: unknown; dailyNotes?: unknown; bullets?: unknown; includeTasks?: unknown } | undefined,
    ) => {
      if (isRemoteWorkspaceActive()) throw new Error("Imports write to a local vault.");
      await logseqImport.start(requireVault().root, options ?? {});
    },
  );
  handle(IPC.LOGSEQ_IMPORT_STOP, () => {
    logseqImport.stop();
  });
  handle(IPC.LOGSEQ_IMPORT_DISMISS, () => {
    logseqImport.dismiss();
  });
  handle(IPC.NOTION_IMPORT_STATUS, async () => {
    const remote = isRemoteWorkspaceActive();
    const win = currentIpcWindow();
    const vault = win ? windowVaults.vaultForWindow(win.id) : currentVault;
    return await notionImport.status(remote ? null : (vault?.root ?? null), remote);
  });
  handle(IPC.NOTION_IMPORT_SAVE_TOKEN, async (_e, token: unknown) => await notionImport.saveToken(token));
  handle(IPC.NOTION_IMPORT_SIGN_IN, async () => {
    await notionImport.signIn();
  });
  handle(IPC.NOTION_IMPORT_CANCEL_SIGN_IN, () => {
    notionImport.cancelSignIn();
  });
  handle(IPC.NOTION_IMPORT_SIGN_OUT, async () => {
    await notionImport.signOut();
  });
  handle(IPC.NOTION_IMPORT_TREE, async () => await notionImport.tree());
  handle(IPC.NOTION_IMPORT_TREE_CHILDREN, async (_e, pageId: unknown) => await notionImport.treeChildren(pageId));
  handle(IPC.NOTION_IMPORT_START, async (_e, options: { includeTasks?: unknown; excluded?: unknown } | undefined) => {
    if (isRemoteWorkspaceActive()) throw new Error("Imports write to a local vault.");
    await notionImport.start(requireVault().root, options ?? {});
  });
  handle(IPC.NOTION_IMPORT_STOP, () => {
    notionImport.stop();
  });
  handle(IPC.NOTION_IMPORT_DISCARD, async () => {
    if (isRemoteWorkspaceActive()) return;
    await notionImport.discard(requireVault().root);
  });
  handle(IPC.UNSPLASH_SEARCH, async (_e, query: unknown, page: unknown) => await unsplash.search(query, page));
  handle(IPC.UNSPLASH_TRACK_DOWNLOAD, async (_e, downloadLocation: unknown) => {
    await unsplash.trackDownload(downloadLocation);
  });
  // The key goes in and never comes back out: status answers only whether
  // one is set.
  handle(IPC.UNSPLASH_KEY_STATUS, async () => await unsplash.status());
  handle(IPC.UNSPLASH_KEY_SAVE, async (_e, key: unknown) => await unsplash.save(key));
  handle(IPC.UNSPLASH_KEY_TEST, async () => await unsplash.test());
  handle(IPC.UNSPLASH_KEY_CLEAR, async () => {
    await unsplash.clear();
  });
  handle(IPC.APP_UPDATER_CHECK_WITH_UI, async () => {
    await runMenuUpdateCheck();
  });
  handle(IPC.APP_UPDATER_DOWNLOAD, async () => await downloadAppUpdate());
  handle(IPC.APP_UPDATER_INSTALL, () => {
    installingUpdate = true;
    installAppUpdate();
  });

  handle(IPC.WORKSPACE_GET_INFO, async () => currentRemoteWorkspaceInfo());
  handle(
    IPC.WORKSPACE_CONNECT_REMOTE,
    async (
      _e,
      baseUrl: string,
      authToken?: string | null,
      headers?: unknown,
    ) => {
      return await setRemoteWorkspace(baseUrl, authToken, {
        headers: remoteHeadersFromRenderer(headers) ?? [],
      });
    },
  );
  handle(IPC.WORKSPACE_DISCONNECT_REMOTE, async () => {
    return await disconnectRemoteWorkspace();
  });
  handle(IPC.WORKSPACE_RETRY_BOOT, async () => {
    // Same path as boot: re-read config and secrets, attempt the connect.
    // On failure loadCurrentVaultFromConfig refreshes bootError itself.
    return await loadCurrentVaultFromConfig();
  });
  handle(IPC.WORKSPACE_LIST_REMOTE_PROFILES, async () => {
    return await listRemoteWorkspaceProfiles();
  });
  handle(
    IPC.WORKSPACE_SAVE_REMOTE_PROFILE,
    async (_e, input: RemoteWorkspaceProfileInput) => {
      return await saveRemoteWorkspaceProfile(input);
    },
  );
  handle(IPC.WORKSPACE_DELETE_REMOTE_PROFILE, async (_e, id: string) => {
    // Refuses while the copy holds changes the server has not taken; the
    // dialog asks first and removes the copy itself when told to.
    await getRemoteMirrorService().disable(String(id ?? ""));
    forgetMirrorClient(String(id ?? ""));
    await deleteRemoteWorkspaceProfile(id);
  });
  handle(IPC.REMOTE_MIRROR_STATUS, async () => {
    const profileId = currentMirrorProfileId();
    return profileId ? await getRemoteMirrorService().status(profileId) : null;
  });
  handle(IPC.REMOTE_MIRROR_OFFLINE_COPY_GET, async (_e, profileId: unknown) => {
    if (typeof profileId !== "string" || !profileId || profileId.length > 200) {
      throw new Error("Invalid remote.");
    }
    return await remoteOfflineCopyState(profileId);
  });
  handle(
    IPC.REMOTE_MIRROR_OFFLINE_COPY_SET,
    async (_e, profileId: unknown, enabled: unknown, options: unknown) => {
      if (typeof profileId !== "string" || !profileId || profileId.length > 200) {
        throw new Error("Invalid remote.");
      }
      const service = getRemoteMirrorService();
      if (enabled === true) {
        await connectMirrorClient(profileId);
        await service.enable(profileId);
      } else {
        const discardUnsynced =
          !!options && typeof options === "object" &&
          (options as { discardUnsynced?: unknown }).discardUnsynced === true;
        await service.disable(profileId, { discardUnsynced });
        notifyMirrorWindows(profileId, { remote: false, removed: true });
        forgetMirrorClient(profileId);
      }
      return await remoteOfflineCopyState(profileId);
    },
  );
  handle(IPC.REMOTE_MIRROR_OPEN_ONLINE, async () => {
    const profileId = currentMirrorProfileId();
    if (!profileId) return null;
    openOnlineOnce.add(profileId);
    return profileId;
  });
  handle(IPC.REMOTE_MIRROR_PAUSE, async (_e, paused: unknown) => {
    const profileId = currentMirrorProfileId();
    if (!profileId) return null;
    await getRemoteMirrorService().setPaused(profileId, paused === true);
    notifyMirrorWindows(profileId, { remote: false });
    return await getRemoteMirrorService().status(profileId);
  });
  handle(IPC.WORKSPACE_CONNECT_REMOTE_PROFILE, async (_e, id: string) => {
    return await connectRemoteWorkspaceProfile(id);
  });

  handle(IPC.VAULT_GET_CURRENT, async () => {
    return await loadCurrentVaultFromConfig();
  });

  handle(IPC.VAULT_LIST_LOCAL, async () => {
    return await listLocalVaults();
  });

  handle(IPC.VAULT_OPEN_LOCAL, async (_event, root: string) => {
    const trimmed = typeof root === "string" ? root.trim() : "";
    if (!trimmed) return null;
    return await setVault(trimmed);
  });

  handle(IPC.VAULT_CLOSE, async () => {
    return await closeLocalVaultForWindow();
  });

  handle(IPC.VAULT_PICK, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: "Choose a vault folder",
      properties: ["openDirectory", "createDirectory"],
      buttonLabel: "Open Vault",
    };
    const result = await showOpenDialog(win, options);
    if (result.canceled || result.filePaths.length === 0) return null;
    return await setVault(result.filePaths[0]);
  });

  handle(IPC.VAULT_SELECT_PATH, async (_e, targetPath: string) => {
    const client = requireRemoteWorkspaceClient();
    const vault = await client.selectVaultPath(targetPath);
    currentVault = vault;
    // supportsWatch is per-watcher on the server: selecting a vault swaps
    // the watcher, and the new root may have watch where the old one did
    // not (or the reverse). Deciding from the connect-time snapshot left
    // whole sessions without live updates, or watching a feed that
    // structurally never emits.
    try {
      remoteServerCapabilities = await client.getCapabilities();
    } catch {
      // Keep the stale snapshot rather than failing the vault selection;
      // the watch decision degrades to connect-time behavior.
    }
    if (remoteServerCapabilities) {
      startRemoteWatch(client, remoteServerCapabilities);
    }
    return vault;
  });

  handle(
    IPC.VAULT_BROWSE_SERVER_DIRECTORIES,
    async (_e, targetPath: string = "") => {
      const client = requireRemoteWorkspaceClient();
      return await client.browseDirectories(targetPath);
    },
  );

  handle(IPC.VAULT_GET_SETTINGS, async () => {
    if (isRemoteWorkspaceActive()) {
      return await requireRemoteWorkspaceClient().getVaultSettings();
    }
    const v = requireVault();
    return await getVaultSettings(v.root);
  });

  handle(IPC.VAULT_SET_SETTINGS, async (_e, next: VaultSettings) => {
    if (isRemoteWorkspaceActive()) {
      const saved = await requireRemoteWorkspaceClient().setVaultSettings(next);
      scheduleShareVaultsRefresh();
      return saved;
    }
    const v = requireVault();
    const saved = await setVaultSettings(v.root, next);
    // The display name may have moved with this save (#692); the windows on
    // this root and the remembered list follow before the renderer hears back.
    await syncLocalVaultName(v.root);
    scheduleShareVaultsRefresh();
    return saved;
  });

  // Per-vault workspace state (#292): open tabs, pane layout, sidebar, cursors.
  // Stored as <vault>/.zennotes/workspace.json so it travels with the vault.
  // Local vaults only — remote workspaces manage their session server-side.
  handle(IPC.WORKSPACE_STATE_READ, async (): Promise<string | null> => {
    if (isRemoteWorkspaceActive()) return null;
    const v = requireVault();
    // Temporary folder session: start fresh, don't read/write .zennotes.
    if (isEphemeralRoot(v.root)) return null;
    try {
      return await fsp.readFile(
        path.join(v.root, ".zennotes", "workspace.json"),
        "utf8",
      );
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  });

  handle(IPC.WORKSPACE_STATE_WRITE, async (_e, json: string): Promise<void> => {
    if (isRemoteWorkspaceActive()) return;
    if (typeof json !== "string") return;
    const v = requireVault();
    // Temporary folder session: don't write .zennotes/workspace.json into it.
    if (isEphemeralRoot(v.root)) return;
    const dir = path.join(v.root, ".zennotes");
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, "workspace.json"), json, "utf8");
  });

  // Undo history between launches (#793). It is keyed by the vault of the
  // calling window, taken from main-process state like every other handler,
  // and the note path only ever feeds a hash, so nothing the renderer sends
  // can steer a read or a write outside <userData>/undo-history.
  const undoHistoryVault = (): string => {
    const v = requireVault();
    return isRemoteWorkspaceActive()
      ? `remote:${currentRemoteWorkspaceProfileId ?? ""}:${v.root}`
      : v.root;
  };
  handle(
    IPC.UNDO_HISTORY_READ,
    async (_e, notePath: unknown): Promise<string | null> =>
      await readUndoHistory(app.getPath("userData"), undoHistoryVault(), notePath),
  );
  handle(
    IPC.UNDO_HISTORY_WRITE,
    async (_e, notePath: unknown, json: unknown): Promise<void> =>
      await writeUndoHistory(
        app.getPath("userData"),
        undoHistoryVault(),
        notePath,
        json,
      ),
  );
  handle(IPC.UNDO_HISTORY_CLEAR, async (): Promise<void> => {
    await clearUndoHistories(app.getPath("userData"));
  });

  handle(IPC.VAULT_ROOT_CONTENT_HIDDEN, async () => {
    // Local-vault only: a remote workspace manages its own layout server-side.
    if (isRemoteWorkspaceActive()) return false;
    const v = requireVault();
    return await rootContentHiddenByInboxMode(v.root);
  });

  handle(IPC.VAULT_LIST_NOTES, async () => {
    if (isRemoteWorkspaceActive())
      return await requireRemoteWorkspaceClient().listNotes();
    const v = requireVault();
    return await listNotes(v.root);
  });

  handle(
    IPC.VAULT_LIST_NOTES_STREAM,
    async (_event, request: ListNotesStreamRequest) => {
      if (
        typeof request?.requestId !== "string" ||
        request.requestId.length === 0
      ) {
        throw new Error("Missing list-notes stream request id");
      }
      const requestId = request.requestId;
      const chunkSize = listNotesStreamChunkSize(request.chunkSize);
      const offset = listNotesStreamOffset(request.offset);
      pruneListNotesStreamStates();

      let state = listNotesStreamStates.get(requestId);
      if (!state || offset === 0) {
        const notes = isRemoteWorkspaceActive()
          ? await requireRemoteWorkspaceClient().listNotes()
          : await listNotes(requireVault().root);
        state = { notes, touchedAt: Date.now() };
        listNotesStreamStates.set(requestId, state);
      } else {
        state.touchedAt = Date.now();
      }

      const nextOffset = Math.min(state.notes.length, offset + chunkSize);
      const done = nextOffset >= state.notes.length;
      const notes = state.notes.slice(offset, nextOffset);
      if (done) listNotesStreamStates.delete(requestId);
      return {
        notes,
        nextOffset,
        done,
        total: state.notes.length,
      };
    },
  );

  handle(IPC.VAULT_LIST_FOLDERS, async () => {
    if (isRemoteWorkspaceActive())
      return await requireRemoteWorkspaceClient().listFolders();
    const v = requireVault();
    return await listFolders(v.root);
  });

  handle(IPC.VAULT_LIST_ASSETS, async () => {
    if (isRemoteWorkspaceActive())
      return await requireRemoteWorkspaceClient().listAssets();
    const v = requireVault();
    if (v.mirrorOf)
      return await mirrorListing((client) => client.listAssets(), () => listAssets(v.root));
    return await listAssets(v.root);
  });

  handle(IPC.VAULT_READ_ASSET_BASE64, async (_e, assetPath: string) => {
    const rel = String(assetPath ?? "").trim();
    if (!rel) throw new Error("Asset path is required.");

    // Text files (drawings, CSV, SVG) are in an offline copy; the rest is
    // read from the server.
    const local = await mirrorLocalFile(rel);
    if (local) return (await fsp.readFile(local)).toString("base64");
    if (isAssetServerWindow()) {
      const response = await requireAssetServerClient().fetchAssetResponse(rel);
      return Buffer.from(await response.arrayBuffer()).toString("base64");
    }

    const v = requireVault();
    return (await fsp.readFile(absolutePath(v.root, rel))).toString("base64");
  });

  handle(IPC.VAULT_HAS_ASSETS_DIR, async () => {
    if (isRemoteWorkspaceActive())
      return await requireRemoteWorkspaceClient().hasAssetsDir();
    const v = requireVault();
    if (v.mirrorOf)
      return await mirrorListing((client) => client.hasAssetsDir(), () => hasAssetsDir(v.root));
    return await hasAssetsDir(v.root);
  });

  handle(IPC.VAULT_GENERATE_DEMO_TOUR, async () => {
    if (isRemoteWorkspaceActive()) {
      return await requireRemoteWorkspaceClient().generateDemoTour();
    }
    const v = requireVault();
    return await generateDemoTour(v.root);
  });

  handle(IPC.VAULT_REMOVE_DEMO_TOUR, async () => {
    if (isRemoteWorkspaceActive()) {
      return await requireRemoteWorkspaceClient().removeDemoTour();
    }
    const v = requireVault();
    return await removeDemoTour(v.root);
  });

  // Workflows are authored as files in the vault, so remote workspaces (which
  // have no local `.zennotes/workflows`) simply have none.
  // Remote workspaces delegate every workflow call to the server's journalled
  // workflow API from #608 when it is advertised; older servers stay
  // read-only, matching the web client. (#618)
  const requireRemoteWorkflows = async () => {
    const client = requireRemoteWorkspaceClient();
    if (!(await client.supportsWorkflows())) {
      throw new Error(
        "This ZenNotes server does not support workflows yet. Update the server and reconnect.",
      );
    }
    return client;
  };

  handle(IPC.VAULT_LIST_WORKFLOWS, async () => {
    if (isRemoteWorkspaceActive()) {
      const client = requireRemoteWorkspaceClient();
      return (await client.supportsWorkflows()) ? await client.listWorkflows() : [];
    }
    const v = requireVault();
    return await listWorkflowFiles(v.root);
  });

  handle(IPC.VAULT_WRITE_WORKFLOW, async (_e, input: WriteWorkflowInput) => {
    if (isRemoteWorkspaceActive()) {
      return await (await requireRemoteWorkflows()).writeWorkflow(input);
    }
    const v = requireVault();
    return await writeWorkflowFile(v.root, input);
  });

  handle(IPC.VAULT_DELETE_WORKFLOW, async (_e, sourcePath: string) => {
    if (isRemoteWorkspaceActive()) {
      return await (await requireRemoteWorkflows()).deleteWorkflow(sourcePath);
    }
    const v = requireVault();
    return await deleteWorkflowFile(v.root, sourcePath);
  });

  // Export is a save dialog and a file copy, and deliberately nothing more: a
  // workflow IS a `.md` file, so the shareable artifact is the file. The bytes
  // come from the renderer, which read them from the vault, so this never
  // reinterprets a format it does not own.
  handle(
    IPC.VAULT_EXPORT_WORKFLOW,
    async (event, input: ExportWorkflowInput) => {
      if (isRemoteWorkspaceActive()) {
        throw new Error("Workflows are unavailable on remote vaults");
      }
      const win = BrowserWindow.fromWebContents(event.sender);
      const options: Electron.SaveDialogOptions = {
        title: "Export Workflow",
        defaultPath: path.join(
          app.getPath("documents"),
          safeExportFilename(input.suggestedName),
        ),
        buttonLabel: "Export",
        filters: [{ name: "Markdown", extensions: ["md"] }],
      };
      const result = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) return null;
      // The dialog already asked about overwriting, and the user picked the path,
      // so this writes exactly where they said and reports back where that was.
      await fsp.writeFile(result.filePath, input.raw, "utf8");
      return result.filePath;
    },
  );

  // Import READS. It does not write into the vault, it does not parse, and it
  // certainly does not run: the renderer reviews the text (parse, validate, and
  // "here is every note this would change") and only then writes through
  // `writeWorkflow` like any other create. Keeping the read separate is what
  // makes "an import is never a silent install" a property of the plumbing
  // rather than a promise in a comment.
  handle(
    IPC.VAULT_IMPORT_WORKFLOW_FILE,
    async (event): Promise<ImportedWorkflowFile | null> => {
      if (isRemoteWorkspaceActive()) {
        throw new Error("Workflows are unavailable on remote vaults");
      }
      const win = BrowserWindow.fromWebContents(event.sender);
      const options: Electron.OpenDialogOptions = {
        title: "Import Workflow",
        properties: ["openFile"],
        buttonLabel: "Choose",
        filters: [
          { name: "Workflow", extensions: ["md"] },
          { name: "All Files", extensions: ["*"] },
        ],
      };
      const result = await showOpenDialog(win, options);
      if (result.canceled || result.filePaths.length === 0) return null;
      return await readWorkflowImportFile(result.filePaths[0]);
    },
  );

  // Applying is deliberately a separate call from planning: the engine returns
  // ops and cannot write, so nothing reaches the vault until the user has seen
  // the dry run and asked for it here.
  handle(IPC.VAULT_APPLY_WORKFLOW, async (_e, input: ApplyWorkflowInput) => {
    if (isRemoteWorkspaceActive()) {
      return await (await requireRemoteWorkflows()).applyWorkflow(input);
    }
    const v = requireVault();
    return await applyWorkflowOps(v.root, input);
  });

  // Undo restores the bytes the run recorded, so it is safe to offer for any
  // run still in the ledger, and an error (never a silent success) for one that
  // is unknown or already undone.
  handle(IPC.VAULT_UNDO_WORKFLOW_RUN, async (_e, runId: string) => {
    if (isRemoteWorkspaceActive()) {
      return await (await requireRemoteWorkflows()).undoWorkflowRun(runId);
    }
    const v = requireVault();
    return await undoWorkflowRun(v.root, runId);
  });

  // Run history is read from files in the vault, so a remote workspace simply
  // has none, matching how it reports workflows themselves.
  handle(IPC.VAULT_LIST_WORKFLOW_RUNS, async () => {
    if (isRemoteWorkspaceActive()) {
      const client = requireRemoteWorkspaceClient();
      return (await client.supportsWorkflows()) ? await client.listWorkflowRuns() : [];
    }
    const v = requireVault();
    return await listWorkflowRuns(v.root);
  });

  handle(IPC.VAULT_DELETE_WORKFLOW_RUNS, async (_e, workflowId: string) => {
    if (isRemoteWorkspaceActive()) {
      if (typeof workflowId !== "string" || !workflowId) {
        throw new Error("deleteWorkflowRuns needs a workflow id");
      }
      return await (await requireRemoteWorkflows()).deleteWorkflowRuns(workflowId);
    }
    if (typeof workflowId !== "string" || !workflowId) {
      throw new Error("deleteWorkflowRuns needs a workflow id");
    }
    const v = requireVault();
    return await deleteWorkflowRuns(v.root, workflowId);
  });

  // Custom templates are the vault's .zennotes/templates/ on both sides of
  // the bridge: a local vault reads the disk, and a remote workspace asks the
  // server, which serves the same files through its /templates routes since
  // 2.46 (#723). An older server has no such routes: it lists nothing, keeps
  // the built-in templates (renderer constants), and names the remedy on a
  // write instead of answering a bare 404.
  const requireRemoteTemplates = (action: string): RemoteServerClient => {
    const client = requireRemoteWorkspaceClient();
    if (!remoteServerCapabilities?.supportsCustomTemplates) {
      throw new Error(
        `${action} needs ZenNotes server 2.46 or later. Update the server and reconnect this workspace.`,
      );
    }
    return client;
  };

  handle(IPC.VAULT_LIST_TEMPLATES, async () => {
    if (isRemoteWorkspaceActive()) {
      if (!remoteServerCapabilities?.supportsCustomTemplates) return [];
      return await requireRemoteWorkspaceClient().listTemplates();
    }
    const v = requireVault();
    return await listCustomTemplates(v.root);
  });

  handle(IPC.VAULT_READ_TEMPLATE, async (_e, sourcePath: string) => {
    if (isRemoteWorkspaceActive()) {
      return await requireRemoteTemplates("Editing a custom template").readTemplate(
        sourcePath,
      );
    }
    const v = requireVault();
    return await readCustomTemplate(v.root, sourcePath);
  });

  handle(IPC.VAULT_WRITE_TEMPLATE, async (_e, input: WriteTemplateInput) => {
    if (isRemoteWorkspaceActive()) {
      return await requireRemoteTemplates("Saving a custom template").writeTemplate(
        input,
      );
    }
    const v = requireVault();
    return await writeCustomTemplate(v.root, input);
  });

  handle(IPC.VAULT_DELETE_TEMPLATE, async (_e, sourcePath: string) => {
    if (isRemoteWorkspaceActive()) {
      return await requireRemoteTemplates("Deleting a custom template").deleteTemplate(
        sourcePath,
      );
    }
    const v = requireVault();
    return await deleteCustomTemplate(v.root, sourcePath);
  });

  handle(
    IPC.VAULT_TEXT_SEARCH_CAPABILITIES,
    async (_e, paths: VaultTextSearchToolPaths = {}) => {
      if (isRemoteWorkspaceActive()) {
        return await requireRemoteWorkspaceClient().getVaultTextSearchCapabilities();
      }
      return await searchVaultTextCapabilities(paths);
    },
  );

  handle(
    IPC.VAULT_SEARCH_TEXT,
    async (
      _e,
      query: string,
      backend: VaultTextSearchBackendPreference = "auto",
      paths: VaultTextSearchToolPaths = {},
    ) => {
      if (isRemoteWorkspaceActive()) {
        return await requireRemoteWorkspaceClient().searchVaultText(
          query,
          backend,
          paths,
        );
      }
      const v = requireVault();
      return await searchVaultText(v.root, query, backend, paths);
    },
  );

  handle(IPC.VAULT_READ_NOTE, async (_e, relPath: string) => {
    if (isRemoteWorkspaceActive())
      return await requireRemoteWorkspaceClient().readNote(relPath);
    const v = requireVault();
    return await readNote(v.root, relPath);
  });

  handle(IPC.VAULT_READ_COMMENTS, async (_e, relPath: string) => {
    if (isRemoteWorkspaceActive()) {
      return await requireRemoteWorkspaceClient().readNoteComments(relPath);
    }
    const v = requireVault();
    return await readNoteComments(v.root, relPath);
  });

  handle(
    IPC.VAULT_WRITE_COMMENTS,
    async (_e, relPath: string, comments: NoteCommentInput[]) => {
      if (isRemoteWorkspaceActive()) {
        return await requireRemoteWorkspaceClient().writeNoteComments(
          relPath,
          comments,
        );
      }
      const v = requireVault();
      // Comments live under .zennotes/; skip in a temporary session so the folder
      // stays pristine (they aren't persisted for a temporary browse).
      if (isEphemeralRoot(v.root)) return;
      return await writeNoteComments(v.root, relPath, comments);
    },
  );

  // Agent edit records (docs/ideas/agent-edit-review.md), local vaults only: a
  // remote vault's notes are edited through its server, which does not record
  // assistant edits yet, so there is nothing to review there.
  handle(IPC.VAULT_LIST_AGENT_EDITS, async () => {
    if (isRemoteWorkspaceActive()) return [];
    return await listAgentEditRecords(requireVault().root);
  });

  handle(IPC.VAULT_READ_AGENT_EDIT, async (_e, relPath: string) => {
    if (isRemoteWorkspaceActive() || typeof relPath !== "string") return null;
    return await readAgentEditRecord(requireVault().root, relPath);
  });

  handle(
    IPC.VAULT_WRITE_AGENT_EDIT,
    async (_e, relPath: string, record: unknown) => {
      if (isRemoteWorkspaceActive()) return;
      if (typeof relPath !== "string") throw new Error("A note path is required");
      const v = requireVault();
      if (isEphemeralRoot(v.root)) return;
      // The renderer is not trusted with the shape: only a well-formed record
      // (or null, which deletes it) reaches the vault, and only inside
      // .zennotes/agent-edits (agentEditPath refuses anything else).
      const parsed = record === null ? null : parseAgentEditRecord(record);
      if (record !== null && !parsed) throw new Error("Not an agent edit record");
      await writeAgentEditRecord(v.root, relPath, parsed);
    },
  );

  handle(IPC.VAULT_SCAN_TASKS, async () => {
    if (isRemoteWorkspaceActive())
      return await requireRemoteWorkspaceClient().scanTasks();
    const v = requireVault();
    return await scanAllTasks(v.root);
  });

  handle(IPC.VAULT_SCAN_TASKS_FOR, async (_e, relPath: string) => {
    if (isRemoteWorkspaceActive()) {
      return await requireRemoteWorkspaceClient().scanTasksForPath(relPath);
    }
    const v = requireVault();
    return await scanTasksForPath(v.root, relPath);
  });

  // Databases on a remote workspace compose from the same generic file
  // primitives the web app uses (@shared/database-ops): reads and writes go
  // through the server's note endpoints (which accept any vault path,
  // including `.base/` internals) and the `.base` folder rides the folder
  // endpoints, so ANY server version works — no database endpoints exist or
  // are needed (#499). Local vaults keep the direct-fs implementation in
  // ./databases untouched. The ops are memoized per client so reconnecting
  // (a new client instance) rebuilds them.
  let remoteDbOps: {
    client: RemoteServerClient;
    ops: SharedDatabaseOps;
  } | null = null;
  const databaseOpsForRemote = (): SharedDatabaseOps => {
    const client = requireRemoteWorkspaceClient();
    if (remoteDbOps?.client === client) return remoteDbOps.ops;
    const ops = createSharedDatabaseOps({
      // 404 is absence; anything else is absence only if THIS server cannot
      // say 404 for a missing file, which the reader settles by asking it
      // once. See remote-absence.ts: a 2.20+ server distinguishes, so its
      // 500s surface rather than overwriting a schema, while a pre-2.20
      // server (which answers 500 for both) stays usable instead of failing
      // every database read. Scoped to this client, so a reconnect re-asks.
      readFileTextOrNull: createAbsenceAwareReader({
        read: async (relPath) => (await client.readNote(relPath)).body,
        statusOf: (err) =>
          err instanceof RemoteRequestError ? err.status : null,
        serverReportsMissingAsNotFound: () =>
          remoteServerCapabilities?.reportsMissingAsNotFound === true,
      }),
      writeFile: async (relPath, text) => {
        await client.writeNote(relPath, text);
      },
      createFolder: (folder, subpath) => client.createFolder(folder, subpath),
      renameFolder: (folder, oldSubpath, newSubpath) =>
        client.renameFolder(folder, oldSubpath, newSubpath),
      listFolders: () => client.listFolders(),
      // Errors propagate: answering "defaults" for an unreachable server sends
      // every database path composition to a literal `inbox/`, writing
      // sidecars where nothing will ever look for them.
      vaultLayout: async () => {
        const settings = await client.getVaultSettings();
        return {
          primaryNotesAtRoot: settings.primaryNotesLocation === "root",
          systemFolderPaths: settings.systemFolderPaths,
        };
      },
    });
    remoteDbOps = { client, ops };
    return ops;
  };

  handle(IPC.VAULT_OPEN_DATABASE, async (_e, relPath: string, options?: { pageFlags?: boolean }) => {
    try {
      if (isRemoteWorkspaceActive())
        return await databaseOpsForRemote().openDatabase(relPath, options);
      return await readDatabase(requireVault().root, relPath);
    } catch (err) {
      // A missing database isn't exceptional — its tab can simply outlive the
      // file (deleted by us or another client). Return null so the renderer
      // forgets it, instead of rejecting and logging a noisy
      // "Error occurred in handler for 'vault:open-database'". Real errors
      // (parse/permission) still throw.
      if (err instanceof Error && err.message.startsWith("Database not found"))
        return null;
      throw err;
    }
  });

  handle(
    IPC.VAULT_WRITE_DATABASE_ROWS,
    async (_e, relPath: string, rows: DbRow[]) => {
      if (isRemoteWorkspaceActive()) {
        return await databaseOpsForRemote().writeDatabaseRows(relPath, rows);
      }
      return await writeDatabaseRows(requireVault().root, relPath, rows);
    },
  );

  handle(
    IPC.VAULT_WRITE_DATABASE_SCHEMA,
    async (_e, relPath: string, sidecar: DatabaseSidecar, rows: DbRow[]) => {
      if (isRemoteWorkspaceActive()) {
        return await databaseOpsForRemote().writeDatabaseSchema(
          relPath,
          sidecar,
          rows,
        );
      }
      return await writeDatabaseSchema(
        requireVault().root,
        relPath,
        sidecar,
        rows,
      );
    },
  );

  handle(
    IPC.VAULT_CREATE_DATABASE,
    async (
      _e,
      folder: NoteFolder,
      subpath: string,
      title?: string,
      seed?: DatabaseSeed,
    ) => {
      if (isRemoteWorkspaceActive()) {
        return await databaseOpsForRemote().createDatabase(
          folder,
          subpath,
          title,
          seed,
        );
      }
      return await createDatabase(
        requireVault().root,
        folder,
        subpath,
        title,
        seed,
      );
    },
  );

  handle(
    IPC.VAULT_RENAME_DATABASE,
    async (_e, csvPath: string, newTitle: string) => {
      if (isRemoteWorkspaceActive()) {
        return await databaseOpsForRemote().renameDatabase(csvPath, newTitle);
      }
      return await renameDatabase(requireVault().root, csvPath, newTitle);
    },
  );

  handle(
    IPC.VAULT_CREATE_RECORD_PAGE,
    async (_e, csvPath: string, title: string, body: string) => {
      if (isRemoteWorkspaceActive()) {
        return await databaseOpsForRemote().createRecordPage(
          csvPath,
          title,
          body,
        );
      }
      return await createRecordPage(requireVault().root, csvPath, title, body);
    },
  );

  handle(IPC.VAULT_LIST_DATABASES, async () => {
    if (isRemoteWorkspaceActive())
      return await databaseOpsForRemote().listDatabases();
    return await listDatabases(requireVault().root);
  });

  handle(
    IPC.VAULT_WRITE_NOTE,
    async (_e, relPath: string, body: string, options?: WriteNoteOptions) => {
      if (isRemoteWorkspaceActive()) {
        // Only a well-formed hash goes to the server. A local vault has no
        // server version to compare with and writes as it always has.
        return await requireRemoteWorkspaceClient().writeNote(
          relPath,
          body,
          validBaseSha256(options?.baseSha256),
        );
      }
      const v = requireVault();
      return await writeNote(v.root, relPath, body);
    },
  );

  handle(
    IPC.VAULT_APPEND_NOTE,
    async (_e, relPath: string, body: string, position: "start" | "end") => {
      const safePosition = position === "start" ? "start" : "end";
      if (isRemoteWorkspaceActive()) {
        // Remote vaults don't expose appendToNote, so it is a read and a
        // write, the write made on the version read (#1108): an edit another
        // device saved in between is appended to, never written over.
        const client = requireRemoteWorkspaceClient();
        const trimmed = body.replace(/\s+$/u, "");
        if (!trimmed) return await client.readNote(relPath);
        return (await rewriteNoteOnServer(
          {
            read: () => client.readNote(relPath),
            write: (next, base) => client.writeNote(relPath, next, base),
          },
          (current) =>
            safePosition === "end"
              ? `${current}${current.endsWith("\n") ? "" : "\n"}\n${trimmed}\n`
              : `${trimmed}\n\n${current}`,
        ))!;
      }
      const v = requireVault();
      return await appendToNote(v.root, relPath, body, safePosition);
    },
  );

  handle(
    IPC.VAULT_CREATE_NOTE,
    async (
      _e,
      folder: NoteFolder,
      title: string | undefined,
      subpath: string = "",
    ) => {
      if (isRemoteWorkspaceActive()) {
        return await requireRemoteWorkspaceClient().createNote(
          folder,
          title,
          subpath,
        );
      }
      const v = requireVault();
      return await createNote(v.root, folder, title, subpath);
    },
  );

  handle(
    IPC.VAULT_CREATE_EXCALIDRAW,
    async (_e, folder: NoteFolder, subpath: string = "", title?: string) => {
      if (isRemoteWorkspaceActive()) {
        return await requireRemoteWorkspaceClient().createExcalidraw(
          folder,
          subpath,
          title,
        );
      }
      const v = requireVault();
      return await createExcalidraw(v.root, folder, subpath, title);
    },
  );

  handle(IPC.VAULT_CONVERT_OBSIDIAN_EXCALIDRAW, async (_e, relPath: string) => {
    if (isRemoteWorkspaceActive()) {
      throw new Error(
        "Converting Obsidian drawings is only available for local vaults.",
      );
    }
    const v = requireVault();
    return await convertObsidianExcalidraw(v.root, relPath);
  });

  handle(
    IPC.VAULT_RENAME_NOTE,
    async (_e, relPath: string, nextTitle: string) => {
      if (isRemoteWorkspaceActive()) {
        return await requireRemoteWorkspaceClient().renameNote(
          relPath,
          nextTitle,
        );
      }
      const v = requireVault();
      return await renameNote(v.root, relPath, nextTitle);
    },
  );

  handle(IPC.VAULT_DELETE_NOTE, async (_e, relPath: string) => {
    if (isRemoteWorkspaceActive()) {
      await requireRemoteWorkspaceClient().deleteNote(relPath);
      return;
    }
    const v = requireVault();
    await deleteNote(v.root, relPath);
  });

  handle(IPC.VAULT_MOVE_TO_TRASH, async (_e, relPath: string) => {
    if (isRemoteWorkspaceActive()) {
      return await requireRemoteWorkspaceClient().moveToTrash(relPath);
    }
    const v = requireVault();
    // A vault trash would create a `trash/` folder inside a temporary
    // session's folder. Keep it pristine, but do not refuse: refusing used to
    // be silent, so the note stayed put with nothing to explain why (#650).
    // The operating system's Trash takes the file instead, and can give it
    // back.
    if (isEphemeralRoot(v.root)) {
      return await trashNoteToSystem(v.root, relPath);
    }
    return await moveToTrash(v.root, relPath);
  });

  handle(IPC.VAULT_RESTORE_FROM_TRASH, async (_e, relPath: string) => {
    if (isRemoteWorkspaceActive()) {
      return await requireRemoteWorkspaceClient().restoreFromTrash(relPath);
    }
    const v = requireVault();
    return await restoreFromTrash(v.root, relPath);
  });

  handle(IPC.VAULT_EMPTY_TRASH, async () => {
    if (isRemoteWorkspaceActive()) {
      await requireRemoteWorkspaceClient().emptyTrash();
      return;
    }
    const v = requireVault();
    await emptyTrash(v.root);
  });

  handle(IPC.VAULT_ARCHIVE_NOTE, async (_e, relPath: string) => {
    if (isRemoteWorkspaceActive()) {
      return await requireRemoteWorkspaceClient().archiveNote(relPath);
    }
    const v = requireVault();
    return await archiveNote(v.root, relPath);
  });

  handle(IPC.VAULT_UNARCHIVE_NOTE, async (_e, relPath: string) => {
    if (isRemoteWorkspaceActive()) {
      return await requireRemoteWorkspaceClient().unarchiveNote(relPath);
    }
    const v = requireVault();
    return await unarchiveNote(v.root, relPath);
  });

  handle(IPC.VAULT_DUPLICATE_NOTE, async (_e, relPath: string) => {
    if (isRemoteWorkspaceActive()) {
      return await requireRemoteWorkspaceClient().duplicateNote(relPath);
    }
    const v = requireVault();
    return await duplicateNote(v.root, relPath);
  });

  handle(IPC.VAULT_EXPORT_NOTE_PDF, async (event, relPath: string) => {
    return await exportNotePdf(
      relPath,
      BrowserWindow.fromWebContents(event.sender),
    );
  });

  handle(IPC.VAULT_EXPORT_NOTE_DOCX, async (event, relPath: string) => {
    return await exportNoteDocx(
      relPath,
      BrowserWindow.fromWebContents(event.sender),
    );
  });

  handle(IPC.VAULT_EXPORT_NOTE_MARKDOWN, async (event, relPath: string) => {
    return await exportNoteMarkdown(
      relPath,
      BrowserWindow.fromWebContents(event.sender),
    );
  });

  handle(IPC.VAULT_REVEAL_NOTE, async (_e, relPath: string) => {
    if (isRemoteWorkspaceActive()) {
      throw new Error(
        "Reveal in file manager is only available for local vaults.",
      );
    }
    const v = requireVault();
    const abs = absolutePath(v.root, relPath);
    shell.showItemInFolder(abs);
  });

  handle(IPC.VAULT_REVEAL_NOTE_TARGET, async (_e, relPath: string) => {
    if (isRemoteWorkspaceActive()) {
      throw new Error(
        "Reveal in file manager is only available for local vaults.",
      );
    }
    const v = requireVault();
    const abs = absolutePath(v.root, relPath);
    let target: string;
    try {
      target = await fsp.realpath(abs);
    } catch {
      throw new Error(
        "Could not resolve the symlink target (it may be broken).",
      );
    }
    shell.showItemInFolder(target);
  });

  handle(IPC.VAULT_REVEAL_FILE_PATH, async (_e, absPath: string) => {
    shell.showItemInFolder(absPath);
  });

  handle(IPC.APP_OPEN_EXTERNAL_URL, (_e, url: unknown) =>
    openExternalUrl(url, getPortableConfigSnapshot().externalApplicationSchemes,
      (target) => shell.openExternal(target)));

  // Open a file linked from a note but living outside the vault, with the OS
  // default app. The renderer confirms with the user first (this could launch
  // an app), so here we only resolve the href to an absolute path and open it.
  handle(IPC.VAULT_OPEN_EXTERNAL_FILE, async (_e, href: string) => {
    try {
      const raw = String(href ?? "").trim();
      if (!raw) return { ok: false, error: "Empty path." };
      let abs: string;
      if (/^file:\/\//i.test(raw)) {
        abs = fileURLToPath(raw);
      } else if (raw === "~" || raw.startsWith("~/")) {
        abs = path.join(homedir(), raw.slice(1));
      } else {
        abs = path.resolve(raw);
      }
      const error = await shell.openPath(abs);
      return error ? { ok: false, error } : { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  handle(IPC.VAULT_OPEN_ASSET_EXTERNALLY, async (_e, relPath: string) => {
    try {
      const rel = String(relPath ?? "").trim();
      if (!rel) return { ok: false, error: "Empty path." };
      const local = await mirrorLocalFile(rel);
      if (local) {
        const error = await shell.openPath(local);
        return error ? { ok: false, error } : { ok: true };
      }
      if (isAssetServerWindow()) {
        // The asset lives on the server; the OS opener needs local bytes.
        // Joining the remote vault root onto this machine's filesystem is
        // exactly the "Failed to open path" the reporter hit. Download into
        // a fresh temp dir per open (a second open must not clobber a file
        // the first app still has mapped); the OS owns temp cleanup.
        const client = requireAssetServerClient();
        const response = await client.fetchAssetResponse(rel);
        const dir = await fsp.mkdtemp(
          path.join(app.getPath("temp"), "zennotes-remote-open-"),
        );
        const target = path.join(dir, path.basename(rel) || "attachment");
        await fsp.writeFile(target, Buffer.from(await response.arrayBuffer()));
        const error = await shell.openPath(target);
        return error ? { ok: false, error } : { ok: true };
      }
      const v = requireVault();
      const error = await shell.openPath(absolutePath(v.root, rel));
      return error ? { ok: false, error } : { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  handle(IPC.VAULT_FETCH_LINK_METADATA, async (_e, url: string) => {
    return await fetchLinkMetadata(url);
  });

  handle(
    IPC.VAULT_MOVE_NOTE,
    async (
      _e,
      relPath: string,
      targetFolder: NoteFolder,
      targetSubpath: string,
    ) => {
      if (isRemoteWorkspaceActive()) {
        return await requireRemoteWorkspaceClient().moveNote(
          relPath,
          targetFolder,
          targetSubpath,
        );
      }
      const v = requireVault();
      return await moveNote(v.root, relPath, targetFolder, targetSubpath);
    },
  );

  handle(
    IPC.VAULT_IMPORT_FILES,
    async (_e, notePath: string, sourcePaths: string[]) => {
      if (isAssetServerWindow()) {
        // The dropped files live on THIS machine; the vault does not. Hand
        // each one to the server's upload endpoint. openAsBlob streams the
        // bytes (the local path streams via fs.copyFile too), so a large
        // screen recording neither sits fully in main-process memory nor
        // hits readFile's 2 GiB cap. Failures are collected per file: a
        // whole-batch rejection after some files already uploaded stranded
        // those uploads on the server with no markdown inserted for any.
        const client = requireAssetServerClient();
        const imported = [];
        const failures: string[] = [];
        for (const sourcePath of sourcePaths) {
          const abs = path.resolve(sourcePath);
          try {
            const stat = await fsp.stat(abs);
            if (!stat.isFile()) continue;
            const blob = await openAsBlob(abs, {
              type: "application/octet-stream",
            });
            imported.push(
              await client.uploadAsset(notePath, path.basename(abs), blob),
            );
          } catch (err) {
            failures.push(
              `${path.basename(abs)}: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
        if (imported.length === 0 && failures.length > 0) {
          throw new Error(`Import failed. ${failures.join("; ")}`);
        }
        if (failures.length > 0) {
          console.warn(
            "[remote] some dropped files failed to import:",
            failures.join("; "),
          );
        }
        return imported;
      }
      const v = requireVault();
      return await importFiles(v.root, notePath, sourcePaths);
    },
  );

  handle(IPC.VAULT_IMPORT_PASTED_IMAGE, async (_e, input: PastedImageInput) => {
    if (isAssetServerWindow()) {
      const client = requireAssetServerClient();
      const bytes =
        input.data instanceof ArrayBuffer
          ? new Uint8Array(input.data)
          : ArrayBuffer.isView(input.data)
            ? new Uint8Array(
                input.data.buffer,
                input.data.byteOffset,
                input.data.byteLength,
              )
            : null;
      if (!bytes) throw new Error("Clipboard image data is invalid.");
      if (bytes.byteLength === 0) throw new Error("Clipboard image is empty.");
      const filename = pastedImageFilename(input, new Date());
      const uploaded = await client.uploadAsset(
        "",
        filename,
        bytes,
        input.mimeType,
      );
      // A paste embeds as a wikilink exactly like the local path does; the
      // server's markdown is note-relative and meant for drag-drop imports.
      return {
        name: uploaded.name,
        path: uploaded.path,
        markdown: `![[${uploaded.path}]]`,
        kind: "image" as const,
      };
    }
    const v = requireVault();
    return await importPastedImage(v.root, input);
  });

  handle(
    IPC.VAULT_RENAME_ASSET,
    async (_e, relPath: string, nextName: string) => {
      if (isAssetServerWindow()) {
        return await requireAssetServerClient().renameAsset(
          relPath,
          nextName,
        );
      }
      const v = requireVault();
      return await renameAsset(v.root, relPath, nextName);
    },
  );

  handle(
    IPC.VAULT_MOVE_ASSET,
    async (_e, relPath: string, targetDir: string) => {
      if (isAssetServerWindow()) {
        return await requireAssetServerClient().moveAsset(
          relPath,
          targetDir,
        );
      }
      const v = requireVault();
      return await moveAsset(v.root, relPath, targetDir);
    },
  );

  handle(IPC.VAULT_DUPLICATE_ASSET, async (_e, relPath: string) => {
    if (isAssetServerWindow()) {
      return await requireRemoteAssetOps("Asset duplication").duplicateAsset(
        relPath,
      );
    }
    const v = requireVault();
    return await duplicateAsset(v.root, relPath);
  });

  handle(IPC.VAULT_DELETE_ASSET, async (_e, relPath: string) => {
    if (isAssetServerWindow()) {
      return await requireRemoteAssetOps("Asset deletion").deleteAsset(relPath);
    }
    const v = requireVault();
    return await deleteAsset(v.root, relPath);
  });

  handle(IPC.VAULT_RESTORE_DELETED_ASSET, async (_e, deleted: DeletedAsset) => {
    if (isAssetServerWindow()) {
      return await requireRemoteAssetOps("Asset restore").restoreDeletedAsset(
        deleted,
      );
    }
    const v = requireVault();
    return await restoreDeletedAsset(v.root, deleted);
  });

  handle(IPC.VAULT_LIST_DELETED_ASSETS, async () => {
    if (isRemoteWorkspaceActive()) {
      // Older servers have no deleted-assets store; an empty Trash view is
      // the truthful answer there, not an error.
      if (!remoteServerCapabilities?.supportsAssetOps) return [];
      return await requireRemoteWorkspaceClient().listDeletedAssets();
    }
    const v = requireVault();
    if (v.mirrorOf) {
      const profileId = v.mirrorOf.profileId;
      return await mirrorListing(
        (client) =>
          mirrorCapabilities.get(profileId)?.supportsAssetOps
            ? client.listDeletedAssets()
            : Promise.resolve([]),
        () => listDeletedAssets(v.root),
      );
    }
    return await listDeletedAssets(v.root);
  });

  handle(IPC.VAULT_PURGE_DELETED_ASSET, async (_e, undoToken: string) => {
    if (isAssetServerWindow()) {
      await requireRemoteAssetOps("Asset deletion").purgeDeletedAsset(
        undoToken,
      );
      return;
    }
    const v = requireVault();
    await purgeDeletedAsset(v.root, undoToken);
  });

  handle(IPC.VAULT_EMPTY_DELETED_ASSETS, async () => {
    if (isAssetServerWindow()) {
      await requireRemoteAssetOps("Asset deletion").emptyDeletedAssets();
      return;
    }
    const v = requireVault();
    await emptyDeletedAssets(v.root);
  });

  handle(
    IPC.VAULT_CREATE_FOLDER,
    async (_e, folder: NoteFolder, subpath: string) => {
      if (isRemoteWorkspaceActive()) {
        await requireRemoteWorkspaceClient().createFolder(folder, subpath);
        return;
      }
      const v = requireVault();
      await createFolder(v.root, folder, subpath);
    },
  );

  handle(
    IPC.VAULT_RENAME_FOLDER,
    async (_e, folder: NoteFolder, oldSubpath: string, newSubpath: string) => {
      if (isRemoteWorkspaceActive()) {
        return await requireRemoteWorkspaceClient().renameFolder(
          folder,
          oldSubpath,
          newSubpath,
        );
      }
      const v = requireVault();
      return await renameFolder(v.root, folder, oldSubpath, newSubpath);
    },
  );

  handle(
    IPC.VAULT_DELETE_FOLDER,
    async (_e, folder: NoteFolder, subpath: string) => {
      if (isRemoteWorkspaceActive()) {
        await requireRemoteWorkspaceClient().deleteFolder(folder, subpath);
        return;
      }
      const v = requireVault();
      await deleteFolder(v.root, folder, subpath);
    },
  );

  handle(
    IPC.VAULT_MOVE_FOLDER,
    async (_e, folder: NoteFolder, subpath: string, target: NoteFolder) => {
      if (isRemoteWorkspaceActive()) {
        return await requireRemoteWorkspaceClient().moveFolder(folder, subpath, target);
      }
      const v = requireVault();
      return await moveFolder(v.root, folder, subpath, target);
    },
  );

  handle(
    IPC.VAULT_DUPLICATE_FOLDER,
    async (_e, folder: NoteFolder, subpath: string) => {
      if (isRemoteWorkspaceActive()) {
        return await requireRemoteWorkspaceClient().duplicateFolder(
          folder,
          subpath,
        );
      }
      const v = requireVault();
      return await duplicateFolder(v.root, folder, subpath);
    },
  );

  handle(
    IPC.VAULT_REVEAL_FOLDER,
    async (_e, folder: NoteFolder, subpath: string) => {
      if (isRemoteWorkspaceActive()) {
        throw new Error(
          "Reveal in file manager is only available for local vaults.",
        );
      }
      const v = requireVault();
      const abs = await folderAbsolutePath(v.root, folder, subpath);
      // A system folder is on disk only once a note went into it (#1204). Asking
      // to see it is a use of it too; a folder that was only dropped in to be
      // read is never written to.
      if (!subpath && !isEphemeralRoot(v.root)) {
        await fsp.mkdir(abs, { recursive: true });
      }
      await shell.openPath(abs);
    },
  );

  handle(
    IPC.VAULT_REVEAL_FOLDER_TARGET,
    async (_e, folder: NoteFolder, subpath: string) => {
      if (isRemoteWorkspaceActive()) {
        throw new Error(
          "Reveal in file manager is only available for local vaults.",
        );
      }
      const v = requireVault();
      const abs = await folderAbsolutePath(v.root, folder, subpath);
      let target: string;
      try {
        target = await fsp.realpath(abs);
      } catch {
        throw new Error(
          "Could not resolve the symlink target (it may be broken).",
        );
      }
      await shell.openPath(target);
    },
  );

  handle(IPC.VAULT_REVEAL_ASSETS_DIR, async () => {
    if (isRemoteWorkspaceActive()) {
      throw new Error(
        "Reveal in file manager is only available for local vaults.",
      );
    }
    const v = requireVault();
    await shell.openPath(v.root);
  });

  // Any listed vault, not only this window's, so no requireVault() and no
  // remote check: a remote window can still open a local vault from its
  // switcher. The argument only picks from main's own list.
  handle(IPC.VAULT_OPEN_IN_FILE_MANAGER, async (_e, requested: unknown) => {
    const root = resolveKnownVaultRoot(requested, await knownLocalVaultRoots());
    if (!root) throw new Error("That folder is not one of your vaults.");
    const stat = await fsp.stat(root).catch(() => null);
    if (!stat?.isDirectory()) {
      throw new Error(`This vault's folder is missing: ${root}`);
    }
    // openPath reports a failure by resolving with its message.
    const failure = await shell.openPath(root);
    if (failure) throw new Error(failure);
  });

  // Route window chrome controls to the window that actually sent the
  // IPC (via `e.sender`) so that floating note windows can minimize /
  // maximize / close themselves without hijacking the main window.
  on(IPC.WINDOW_MINIMIZE, (e) => {
    BrowserWindow.fromWebContents(e.sender)?.minimize();
  });
  on(IPC.WINDOW_TOGGLE_MAXIMIZE, (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  on(IPC.WINDOW_CLOSE, (e) => {
    BrowserWindow.fromWebContents(e.sender)?.close();
  });

  handle(IPC.WINDOW_OPEN_NOTE, async (_e, relPath: string) => {
    openFloatingNoteWindow(relPath);
  });

  handle(IPC.WINDOW_OPEN_VAULT, async (event, root?: string | null) => {
    return await openVaultInNewWindow(
      BrowserWindow.fromWebContents(event.sender),
      typeof root === "string" ? root : null,
    );
  });

  handle(
    IPC.APP_READ_EXTERNAL_FILE,
    async (event): Promise<ExternalFileContent> => {
      const win = requireEventWindow(event);
      const abs = externalFileWindows.get(win.id);
      if (!abs || !isMarkdownFilePath(abs)) {
        throw new Error("No markdown file is bound to this window.");
      }
      const body = await fsp.readFile(abs, "utf8");
      return { path: abs, name: path.basename(abs), body };
    },
  );

  handle(
    IPC.APP_WRITE_EXTERNAL_FILE,
    async (event, body: string): Promise<void> => {
      const win = requireEventWindow(event);
      const abs = externalFileWindows.get(win.id);
      if (!abs || !isMarkdownFilePath(abs)) {
        throw new Error("No markdown file is bound to this window.");
      }
      await fsp.writeFile(abs, body, "utf8");
    },
  );

  // A link followed inside a standalone window resolves against that
  // window's own file, never against a path the renderer supplies (#626).
  handle(
    IPC.APP_FOLLOW_EXTERNAL_FILE_LINK,
    async (event, link: unknown): Promise<{ ok: boolean; error?: string }> => {
      const win = requireEventWindow(event);
      const abs = externalFileWindows.get(win.id);
      if (!abs || !isMarkdownFilePath(abs)) {
        throw new Error("No markdown file is bound to this window.");
      }
      if (!isStandaloneLink(link)) return { ok: false, error: "Not a link." };
      const target = await resolveStandaloneLink(abs, link);
      if (!target) {
        const named = link.kind === "wikilink" ? `[[${link.target}]]` : link.href;
        return {
          ok: false,
          error: `Nothing named ${named} next to ${path.basename(abs)}.`,
        };
      }
      if (target.kind === "markdown") {
        const opened = await openMarkdownFileFromOS(target.absPath, false);
        return opened
          ? { ok: true }
          : { ok: false, error: `Could not open ${target.absPath}.` };
      }
      const failure = await shell.openPath(target.absPath);
      return failure ? { ok: false, error: failure } : { ok: true };
    },
  );

  handle(
    IPC.APP_MOVE_EXTERNAL_FILE_TO_VAULT,
    async (event): Promise<MoveExternalFileResult> => {
      const win = requireEventWindow(event);
      const abs = externalFileWindows.get(win.id);
      if (!abs || !isMarkdownFilePath(abs)) {
        throw new Error("No markdown file is bound to this window.");
      }
      const vault = await resolveActiveLocalVault();
      if (!vault) {
        throw new Error("Open a vault first, then move this file into it.");
      }
      const meta = await importExternalNote(vault.root, abs);
      externalFileWindows.delete(win.id);
      const targetWin =
        findWindowForVaultRoot(vault.root) ??
        (await createWindow({
          initialVaultRoot: vault.root,
          persistInitialVault: true,
        }));
      focusWindow(targetWin);
      queueNoteOpenForWindow(targetWin, meta.path);
      if (!win.isDestroyed()) win.close();
      return { vaultRoot: vault.root, relPath: meta.path };
    },
  );

  // Drag-and-drop a markdown file onto a window. Routes through the same
  // vault-aware opener as the Finder "Open in ZenNotes" entry / `open-file`
  // event: a note inside a known vault opens against that vault, anything
  // else opens in a standalone external-file window. The absolute path comes
  // from `webUtils.getPathForFile` on the dropped File, and the stat +
  // markdown checks inside `openMarkdownFileFromOS` re-validate it.
  handle(
    IPC.APP_OPEN_MARKDOWN_FILE,
    async (_event, rawPath: string): Promise<boolean> => {
      if (
        typeof rawPath !== "string" ||
        !rawPath.trim() ||
        !isMarkdownFilePath(rawPath)
      ) {
        return false;
      }
      return await openMarkdownFileFromOS(path.resolve(rawPath), false);
    },
  );

  // In-app "Open File…" (#449): pop a native picker from the focused window and
  // open the chosen markdown file the same vault-aware way as drag-and-drop.
  handle(IPC.APP_OPEN_FILE_DIALOG, async (event): Promise<boolean> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return await openMarkdownFileViaDialog(win ?? undefined);
  });

  handle(
    IPC.APP_OPEN_FOLDER_TEMPORARY,
    async (_event, rawPath: string): Promise<void> => {
      if (typeof rawPath !== "string" || !rawPath.trim()) return;
      let stat;
      try {
        stat = await fsp.stat(rawPath);
      } catch {
        return;
      }
      if (!stat.isDirectory()) return;
      await openTemporaryFolder(path.resolve(rawPath), false);
    },
  );

  handle(IPC.WINDOW_TOGGLE_QUICK_CAPTURE, async () => {
    await toggleQuickCaptureWindow();
  });

  handle(IPC.APP_GET_QUICK_CAPTURE_HOTKEY, async () => {
    const cfg = await loadConfig();
    return cfg.quickCaptureHotkey;
  });

  handle(IPC.APP_SET_QUICK_CAPTURE_HOTKEY, async (_e, hotkey: string) => {
    const trimmed = typeof hotkey === "string" ? hotkey.trim() : "";
    const result = registerQuickCaptureHotkey(trimmed);
    if (result.ok) {
      await updateConfig((cfg) => ({ ...cfg, quickCaptureHotkey: trimmed }));
    }
    return { ok: result.ok, hotkey: trimmed, error: result.error };
  });

  handle(IPC.APP_GET_KEEP_RUNNING_IN_TRAY, () => keepRunningInTray);

  handle(IPC.APP_SET_KEEP_RUNNING_IN_TRAY, async (_e, enabled: unknown) => {
    const next = enabled === true;
    await updateConfig((cfg) => ({ ...cfg, keepRunningInTray: next }));
    applyKeepRunningInTray(next);
    return keepRunningInTray;
  });

  handle(IPC.WINDOW_HIDE_TO_TRAY, (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!keepRunningInTray || !win || !isWorkspaceWindow(win)) return false;
    hideWindowToTray(win);
    return true;
  });

  on(IPC.APP_QUIT, () => {
    appQuitting = true;
    app.quit();
  });

  on(IPC.NOTES_REPORT_UNSAVED, (event, count: unknown) => {
    unsavedNotes.report(event.sender.id, count);
  });

  // The whole reminder schedule of one window (#1036). Untrusted like any
  // renderer payload: the scheduler keeps only well-formed, vault-relative
  // items, and only ever shows their text and hands their path back.
  on(IPC.TASK_REMINDERS_SET, (event, raw: unknown) => {
    taskReminders?.setSchedule(event.sender.id, raw);
  });

  on(IPC.APP_TRAY_SYNC_STATUS, (event, raw: unknown) => {
    // One line for one app: the main window speaks for the tray, and a
    // second window's vault does not overwrite it.
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win !== mainWindow) return;
    setTraySyncStatus(parseTraySyncStatus(raw));
  });

  handle(IPC.APP_GET_QUICK_CAPTURE_PINNED, async () => {
    const cfg = await loadConfig();
    quickCapturePinned = cfg.quickCapturePinned;
    return quickCapturePinned;
  });

  handle(IPC.APP_SET_QUICK_CAPTURE_PINNED, async (_e, pinned: boolean) => {
    quickCapturePinned = pinned === true;
    applyQuickCapturePinned();
    await updateConfig((cfg) => ({ ...cfg, quickCapturePinned }));
    return quickCapturePinned;
  });

  handle(IPC.TIKZ_RENDER, async (_e, source: string) => {
    const result = await renderTikz(source);
    if (result.ok) return { ok: true, svg: result.svg };
    return { ok: false, error: result.error };
  });

  handle(IPC.MCP_RUNTIME, async () => await getMcpServerRuntime());
  handle(IPC.MCP_STATUS, async () => await getMcpClientStatuses());
  handle(
    IPC.MCP_INSTALL,
    async (_e, id: McpClientId) => await installMcpForClient(id),
  );
  handle(
    IPC.MCP_UNINSTALL,
    async (_e, id: McpClientId) => await uninstallMcpForClient(id),
  );
  // The renderer names no server and gets no token back: main reads both
  // from its own config and only reports which state the file is in.
  handle(
    IPC.MCP_SERVER_TOKEN_STATE,
    async () =>
      await getServerTokenState(await serverTokenTarget(), serverTokenPaths()),
  );
  handle(
    IPC.MCP_SHARE_SERVER_TOKEN,
    async () =>
      await shareServerToken(await serverTokenTarget(), serverTokenPaths()),
  );
  handle(
    IPC.MCP_REMOVE_SERVER_TOKEN,
    async () =>
      await removeServerToken(await serverTokenTarget(), serverTokenPaths()),
  );
  handle(
    IPC.AGENT_SKILLS_STATUS,
    async () => await getAgentSkillsStatuses(agentSkillsContext()),
  );
  handle(
    IPC.AGENT_SKILLS_INSTALL,
    async (_e, id: unknown) =>
      await installAgentSkills(
        requireAgentSkillsClient(id),
        agentSkillsContext(),
      ),
  );
  handle(
    IPC.AGENT_SKILLS_UNINSTALL,
    async (_e, id: unknown) =>
      await uninstallAgentSkills(
        requireAgentSkillsClient(id),
        agentSkillsContext(),
      ),
  );
  // Save a copy: the folder comes from the system picker, in this process.
  // The renderer never names where the skills are written.
  handle(IPC.AGENT_SKILLS_EXPORT, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: "Choose the agent’s skills folder",
      properties: ["openDirectory", "createDirectory"],
      buttonLabel: "Save Skills Here",
    };
    const result = await showOpenDialog(win, options);
    if (result.canceled || result.filePaths.length === 0) return null;
    return await exportAgentSkills(result.filePaths[0], AGENT_SKILLS_BUNDLE);
  });
  handle(
    IPC.MCP_GET_INSTRUCTIONS,
    async (): Promise<McpInstructionsPayload> => {
      const custom = await readCustomInstructions();
      return {
        defaultValue: MCP_SERVER_INSTRUCTIONS,
        current: custom ?? MCP_SERVER_INSTRUCTIONS,
        isCustom: custom != null,
        filePath: instructionsFilePath(),
      };
    },
  );
  handle(
    IPC.MCP_SET_INSTRUCTIONS,
    async (_e, next: string | null): Promise<McpInstructionsPayload> => {
      await writeCustomInstructions(next);
      const custom = await readCustomInstructions();
      return {
        defaultValue: MCP_SERVER_INSTRUCTIONS,
        current: custom ?? MCP_SERVER_INSTRUCTIONS,
        isCustom: custom != null,
        filePath: instructionsFilePath(),
      };
    },
  );

  handle(IPC.CLI_GET_STATUS, async () => await getCliInstallStatus());
  handle(IPC.CLI_INSTALL, async (_event, request: unknown) =>
    await installCli(request),
  );
  handle(IPC.CLI_UNINSTALL, async () => await uninstallCli());
  handle(IPC.CLI_UPDATE_GET_STATE, async () => await getCliUpdateState());
  handle(IPC.CLI_UPDATE_CHECK, async (_event, request: unknown) =>
    await checkForCliUpdate({
      install:
        typeof request === "object" &&
        request !== null &&
        (request as { install?: unknown }).install === true,
    }),
  );
  handle(IPC.CLI_SET_AUTO_UPDATE, async (_event, enabled: unknown) =>
    await setCliAutoUpdate(enabled === true),
  );
  handle(IPC.RAYCAST_GET_STATUS, async () => await getRaycastExtensionStatus());
  handle(IPC.RAYCAST_INSTALL, async () => await installRaycastExtension());

  // Synchronous getter so the preload can hydrate the renderer's prefs store
  // at startup without an async round-trip. Registered directly (not via the
  // `on` helper) because it must set `event.returnValue` and doesn't need the
  // window async-context the helper establishes.
  ipcMain.on(IPC.CONFIG_GET_SYNC, (event) => {
    try {
      assertTrustedIpcEvent(event);
      event.returnValue = getPortableConfigSnapshot();
    } catch {
      event.returnValue = null;
    }
  });
  // Same shape as CONFIG_GET_SYNC: the preload folds the OS and install
  // format into getAppInfo(), which renderer code calls synchronously (#814).
  ipcMain.on(IPC.APP_INSTALL_INFO_SYNC, (event) => {
    try {
      assertTrustedIpcEvent(event);
      event.returnValue = describeInstall();
    } catch {
      event.returnValue = null;
    }
  });
  // The preload waits on these with sendSync. returnValue may be set after an
  // await, but has to be set on every path or the page stays frozen.
  ipcMain.on(IPC.CLIPBOARD_WRITE_TEXT_SYNC, async (event, text: unknown) => {
    try {
      assertTrustedIpcEvent(event);
      await clipboard.writeText(String(text));
      event.returnValue = true;
    } catch {
      event.returnValue = false;
    }
  });
  ipcMain.on(IPC.CLIPBOARD_READ_TEXT_SYNC, async (event) => {
    try {
      assertTrustedIpcEvent(event);
      event.returnValue = await clipboard.readText();
    } catch {
      event.returnValue = "";
    }
  });
  handle(IPC.CONFIG_SET, async (_event, next: AppConfigPortable) => {
    const previousTitleBar =
      getPortableConfigSnapshot().showWindowTitleBar !== false;
    await setPortableConfig(next ?? {});
    const showWindowTitleBar =
      getPortableConfigSnapshot().showWindowTitleBar !== false;
    if (showWindowTitleBar !== previousTitleBar) {
      // Own writes bypass the file watcher. Keep other workspace windows and
      // their native controls in step without replacing their unrelated prefs.
      broadcastConfigChange({ showWindowTitleBar });
    }
  });
  handle(IPC.CONFIG_GET_PATH, () => getConfigFilePath());
  handle(IPC.CONFIG_REVEAL, async () => {
    const file = await ensureConfigFile();
    shell.showItemInFolder(file);
  });
  handle(IPC.CUSTOM_THEMES_LIST, () => listCustomThemes());
  handle(IPC.CUSTOM_THEMES_GET_DIR, () => getCustomThemesDir());
  handle(IPC.CUSTOM_THEMES_REVEAL, async (_event, slug?: string) => {
    shell.showItemInFolder(await customThemeRevealTarget(slug));
  });
  handle(IPC.CUSTOM_THEMES_DELETE, async (_event, slug: string) => {
    await deleteCustomTheme(slug);
  });
  handle(IPC.CUSTOM_THEMES_CREATE, (_event, input: { name?: string }) =>
    createCustomTheme(input),
  );
  handle(IPC.CUSTOM_CODE_LANGUAGES_LIST, () => listCustomCodeLanguages());
  handle(
    IPC.CUSTOM_CODE_LANGUAGES_INSTALL,
    (_event, input: CustomCodeLanguageInstallInput) =>
      installCustomCodeLanguage(input),
  );
  handle(
    IPC.CUSTOM_CODE_LANGUAGES_UPDATE,
    (_event, input: CustomCodeLanguageUpdateInput) =>
      updateCustomCodeLanguage(input),
  );
  handle(IPC.CUSTOM_CODE_LANGUAGES_REVEAL, async (_event, id?: string) => {
    shell.showItemInFolder(await customCodeLanguageRevealTarget(id));
  });
  handle(IPC.CUSTOM_CODE_LANGUAGES_DELETE, async (_event, id: string) => {
    await deleteCustomCodeLanguage(id);
  });
  handle(IPC.OVERRIDES_LIST, () => listOverrides());
  handle(IPC.OVERRIDES_REVEAL, async (_event, name?: string) => {
    shell.showItemInFolder(await overrideRevealTarget(name));
  });
  handle(IPC.OVERRIDES_DELETE, async (_event, name: string) => {
    await deleteOverride(name);
  });
  handle(IPC.DEVTOOLS_TOGGLE, (event) => {
    const wc = event.sender;
    if (wc.isDevToolsOpened()) wc.closeDevTools();
    else wc.openDevTools({ mode: "detach" });
  });
}

/** Push an externally-changed config (synced dotfile / hand-edit) to every
 *  open renderer so live-reload applies it without a restart. */
function broadcastConfigChange(next: AppConfigPortable): void {
  const config = {
    ...next,
    showWindowTitleBar: next.showWindowTitleBar !== false,
  };
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    applyWorkspaceWindowTitleBar(win);
    win.webContents.send(IPC.CONFIG_ON_CHANGE, config);
  }
}

function applyWorkspaceWindowTitleBar(win: BrowserWindow): void {
  if (!isMac() || win.isDestroyed() || !workspaceWindowIds.has(win.id)) return;
  win.setWindowButtonVisibility(
    getPortableConfigSnapshot().showWindowTitleBar !== false,
  );
}

/** Push the freshly-scanned custom themes to every renderer on a file change. */
function broadcastCustomThemesChange(next: CustomTheme[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed())
      win.webContents.send(IPC.CUSTOM_THEMES_ON_CHANGE, next);
  }
}

function broadcastCustomCodeLanguagesChange(next: CustomCodeLanguage[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed())
      win.webContents.send(IPC.CUSTOM_CODE_LANGUAGES_ON_CHANGE, next);
  }
}

/** Push the freshly-scanned overrides to every renderer on a file change. */
function broadcastOverridesChange(next: Override[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IPC.OVERRIDES_ON_CHANGE, next);
  }
}

/**
 * Pop a note out into a standalone always-visible window. The same
 * note is reused if a floating window is already showing it — we just
 * focus the existing one rather than spawning duplicates.
 */
const floatingNoteWindows = new Map<string, BrowserWindow>();
function openFloatingNoteWindow(relPath: string): void {
  const floatingWindowStartedAt = performance.now();
  const sourceWindow = currentIpcWindow() ?? mainWindow;
  const sourceVault =
    sourceWindow && !sourceWindow.isDestroyed()
      ? windowVaults.vaultForWindow(sourceWindow.id)
      : currentVault;
  const floatingKey = `${sourceVault?.root ?? "no-vault"}:${relPath}`;
  const existing = floatingNoteWindows.get(floatingKey);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return;
  }
  const mac = isMac();
  const win = new BrowserWindow({
    width: 720,
    height: 720,
    minWidth: 360,
    minHeight: 320,
    show: false,
    autoHideMenuBar: true,
    ...windowFrameOptions(),
    titleBarStyle: mac ? "hiddenInset" : "hidden",
    trafficLightPosition: { x: 12, y: 12 },
    ...(mac
      ? {
          backgroundColor: MAC_WINDOW_BACKGROUND_COLOR,
        }
      : {
          backgroundColor: "#faf7f0",
          icon: windowIconPath(),
        }),
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      // Keep the renderer isolated and node-free, but the current preload
      // still relies on Node/Electron APIs that are not available inside a
      // fully sandboxed preload context.
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      // Same reason as the main window: keep this editor renderer live when the
      // OS backgrounds/occludes it, so Vim keys and shortcuts don't freeze. (#350)
      backgroundThrottling: false,
    },
  });

  floatingNoteWindows.set(floatingKey, win);
  win.on("closed", () => {
    floatingNoteWindows.delete(floatingKey);
    windowVaults.clearWindow(win.id);
  });
  win.on("ready-to-show", () => {
    recordMainPerf(
      "main.floating-window.ready-to-show",
      performance.now() - floatingWindowStartedAt,
      {
        path: relPath,
      },
    );
    win.show();
  });
  win.webContents.once("did-finish-load", () => {
    recordMainPerf(
      "main.floating-window.did-finish-load",
      performance.now() - floatingWindowStartedAt,
      { path: relPath },
    );
  });
  installNavigationGuards(win);
  installZoomControls(win);
  installFrameEscape(win);
  applyZoomFactor(win, currentZoomFactor);
  if (sourceWindow && !sourceWindow.isDestroyed()) {
    inheritWindowWorkspaceSession(sourceWindow, win);
  }

  void loadRenderer(win, `floating=1&note=${encodeURIComponent(relPath)}`);
}

/**
 * Quick capture window — a small always-on-top floating panel that
 * appears anywhere via a system-wide hotkey. Singleton, hide-on-close
 * (so the second invocation is instant), and lets the user dump text
 * into a brand-new note or append to an existing one.
 */
let quickCaptureWindow: BrowserWindow | null = null;
let quickCaptureQuitting = false;
let registeredQuickCaptureHotkey: string | null = null;
/** When true, the quick-capture window stays pinned on top and does not
 *  auto-hide on blur. Mirrors PersistedConfig.quickCapturePinned. */
let quickCapturePinned = false;

async function ensureQuickCaptureWindow(): Promise<BrowserWindow> {
  if (quickCaptureWindow && !quickCaptureWindow.isDestroyed())
    return quickCaptureWindow;
  const mac = isMac();
  const sourceWindow = BrowserWindow.getFocusedWindow() ?? mainWindow;
  const win = new BrowserWindow({
    width: 620,
    // Tall enough to fully show the `/` slash-command menu (its list caps at
    // 320px) without it spilling past the window edge. (#182)
    height: 480,
    minWidth: 460,
    minHeight: 400,
    title: "ZenNotes Quick Capture",
    // A macOS panel joins native fullscreen Spaces and takes keyboard focus
    // without activating the main app or switching back to its desktop.
    ...(mac ? { type: "panel" } : {}),
    show: false,
    frame: false,
    ...windowFrameOptions(),
    titleBarStyle: mac ? "hiddenInset" : "hidden",
    trafficLightPosition: { x: 12, y: 12 },
    autoHideMenuBar: true,
    alwaysOnTop: true,
    skipTaskbar: !mac,
    resizable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: mac ? MAC_WINDOW_BACKGROUND_COLOR : "#faf7f0",
    ...(mac ? {} : { icon: windowIconPath() }),
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      // Same reason as the main window: keep this editor renderer live when the
      // OS backgrounds/occludes it, so Vim keys and shortcuts don't freeze. (#350)
      backgroundThrottling: false,
    },
  });

  // Restore the persisted pin state for this freshly created window.
  void loadConfig().then((cfg) => {
    quickCapturePinned = cfg.quickCapturePinned;
    applyQuickCapturePinned();
  });

  win.on("close", (event) => {
    if (quickCaptureQuitting) return;
    event.preventDefault();
    hideQuickCaptureWindow(win);
  });
  win.on("closed", () => {
    if (quickCaptureWindow === win) quickCaptureWindow = null;
    windowVaults.clearWindow(win.id);
  });
  // A panel left on screen after the last window closed holds the app only
  // until it hides.
  win.on("hide", scheduleQuitIfOnlyQuickCaptureLeft);
  win.on("blur", () => {
    // Focus-out hides the panel so the user's flow snaps back to whatever
    // they were doing — same UX as Spotlight / Raycast. When pinned, the
    // panel stays put so it floats on top while you work in other windows.
    if (quickCapturePinned) return;
    if (!win.isDestroyed() && win.isVisible()) win.hide();
  });

  installNavigationGuards(win);
  installZoomControls(win);
  installFrameEscape(win);
  applyZoomFactor(win, currentZoomFactor);
  if (sourceWindow && !sourceWindow.isDestroyed()) {
    inheritWindowWorkspaceSession(sourceWindow, win);
  } else {
    await ipcWindowContext.run(win, async () => {
      await loadCurrentVaultFromConfig();
    });
  }

  void loadRenderer(win, "quickCapture=1");

  quickCaptureWindow = win;
  return win;
}

/** Reflect the current pin state on the live quick-capture window. Pinned uses
 *  a higher always-on-top level so it floats above other apps and fullscreen. */
function applyQuickCapturePinned(): void {
  const win = quickCaptureWindow;
  if (!win || win.isDestroyed()) return;
  win.setAlwaysOnTop(true, quickCapturePinned ? "screen-saver" : "floating");
}

/** The macOS panel does not activate the app, so hiding just the panel returns
 *  keyboard focus to the previous window and leaves the current Space intact. */
function hideQuickCaptureWindow(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  win.hide();
}

async function showQuickCaptureWindow(): Promise<void> {
  const win = await ensureQuickCaptureWindow();
  const sourceWindow = BrowserWindow.getFocusedWindow() ?? mainWindow;
  if (
    sourceWindow &&
    sourceWindow.id !== win.id &&
    !sourceWindow.isDestroyed()
  ) {
    inheritWindowWorkspaceSession(sourceWindow, win);
  }
  // A hidden panel opens on the display under the pointer (#976). One already
  // on screen stays put: the user can see it, and a pinned panel sits where
  // it was placed.
  if (!win.isVisible()) moveQuickCaptureToPointerDisplay(win);
  win.show();
  win.focus();
}

/** Where the panel last sat on each display it left, by display id. */
const quickCaptureBoundsByDisplay = new Map<number, Electron.Rectangle>();

function moveQuickCaptureToPointerDisplay(win: BrowserWindow): void {
  const bounds = win.getBounds();
  const from = screen.getDisplayMatching(bounds);
  const to = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const next = quickCaptureBoundsOnDisplay({
    bounds,
    from,
    to,
    remembered: quickCaptureBoundsByDisplay.get(to.id),
  });
  if (!next) return;
  quickCaptureBoundsByDisplay.set(from.id, bounds);
  win.setBounds(next);
}

async function toggleQuickCaptureWindow(): Promise<void> {
  const win = quickCaptureWindow;
  if (win && !win.isDestroyed() && win.isVisible() && win.isFocused()) {
    hideQuickCaptureWindow(win);
    return;
  }
  await showQuickCaptureWindow();
}

function unregisterQuickCaptureHotkey(): void {
  if (!registeredQuickCaptureHotkey) return;
  try {
    globalShortcut.unregister(registeredQuickCaptureHotkey);
  } catch {
    // Ignore — Electron throws if the binding wasn't registered cleanly.
  }
  registeredQuickCaptureHotkey = null;
}

function registerQuickCaptureHotkey(hotkey: string): {
  ok: boolean;
  error?: string;
} {
  unregisterQuickCaptureHotkey();
  const trimmed = hotkey.trim();
  if (!trimmed) return { ok: true };
  try {
    const ok = globalShortcut.register(trimmed, () => {
      console.info(`[zen:quick-capture] hotkey pressed: ${trimmed}`);
      void toggleQuickCaptureWindow();
    });
    if (!ok) {
      return {
        ok: false,
        error: `Failed to register quick capture hotkey: ${trimmed}`,
      };
    }
    if (!globalShortcut.isRegistered(trimmed)) {
      return {
        ok: false,
        error: `Quick capture hotkey was not registered by the system: ${trimmed}`,
      };
    }
    registeredQuickCaptureHotkey = trimmed;
    console.info(`[zen:quick-capture] registered hotkey: ${trimmed}`);
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}

// Set the app name before the ready event so the dock / menu bar /
// About panel all show "ZenNotes" instead of the default "Electron"
// during dev. electron-builder handles this for packaged builds via
// `productName`, but in `npm run dev` we have to announce it ourselves.
app.setName("ZenNotes");
if (isMac()) {
  app.setAboutPanelOptions({
    applicationName: "ZenNotes",
    applicationVersion: app.getVersion(),
  });
}

function installAppMenu(): void {
  if (!isMac()) {
    // On Windows/Linux we keep `autoHideMenuBar: true` and skip the menu.
    Menu.setApplicationMenu(null);
    return;
  }
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: "ZenNotes",
      submenu: [
        { label: "About ZenNotes", role: "about" },
        { type: "separator" },
        {
          label: "Check for Updates…",
          click: () => {
            void runMenuUpdateCheck();
          },
        },
        { type: "separator" },
        {
          label: "Settings…",
          accelerator: "CmdOrCtrl+,",
          click: () => {
            const target = BrowserWindow.getFocusedWindow() ?? mainWindow;
            target?.webContents.send(IPC.APP_OPEN_SETTINGS);
          },
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide", label: "Hide ZenNotes" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit", label: "Quit ZenNotes" },
      ],
    },
    {
      label: "File",
      submenu: [
        {
          label: "Open File…",
          // The main renderer handles the configurable shortcut, including ⌘O.
          click: () => {
            void openMarkdownFileViaDialog(
              BrowserWindow.getFocusedWindow() ?? mainWindow,
            );
          },
        },
        {
          label: "Open Vault in New Window…",
          accelerator: "CmdOrCtrl+Shift+O",
          click: () => {
            void openVaultInNewWindow(
              BrowserWindow.getFocusedWindow() ?? mainWindow,
            );
          },
        },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "pasteAndMatchStyle" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Reload",
          accelerator: "CmdOrCtrl+R",
          click: () => reloadFocusedWindow(false),
        },
        {
          label: "Force Reload",
          accelerator: "CmdOrCtrl+Shift+R",
          click: () => reloadFocusedWindow(true),
        },
        ...(app.isPackaged
          ? []
          : ([
              { role: "toggleDevTools" },
            ] as Electron.MenuItemConstructorOptions[])),
        { type: "separator" },
        {
          label: "Actual Size",
          accelerator: "CmdOrCtrl+0",
          click: () => {
            void setWindowZoom(
              BrowserWindow.getFocusedWindow(),
              DEFAULT_ZOOM_FACTOR,
            );
          },
        },
        {
          label: "Zoom In",
          accelerator: "CmdOrCtrl+=",
          click: () => {
            void adjustWindowZoom(BrowserWindow.getFocusedWindow(), ZOOM_STEP);
          },
        },
        {
          label: "Zoom Out",
          accelerator: "CmdOrCtrl+-",
          click: () => {
            void adjustWindowZoom(BrowserWindow.getFocusedWindow(), -ZOOM_STEP);
          },
        },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        { type: "separator" },
        // Electron 41 leaves these macOS tab roles unlabeled unless the
        // template supplies text, which renders as blank Window menu rows.
        { role: "toggleTabBar", label: "Toggle Tab Bar" },
        { role: "selectNextTab", label: "Show Next Tab" },
        { role: "selectPreviousTab", label: "Show Previous Tab" },
        { role: "mergeAllWindows", label: "Merge All Windows" },
        { type: "separator" },
        { role: "front" },
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          label: "ZenNotes Website",
          click: () => {
            openAllowedExternalUrl(APP_WEBSITE_URL);
          },
        },
        {
          label: "Join Discord",
          click: () => {
            openAllowedExternalUrl(APP_DISCORD_URL);
          },
        },
        { type: "separator" },
        {
          label: "GitHub Repository",
          click: () => {
            openAllowedExternalUrl(APP_REPOSITORY_URL);
          },
        },
        {
          label: "Latest Release",
          click: () => {
            openAllowedExternalUrl(APP_RELEASES_URL);
          },
        },
        {
          label: "Report an Issue",
          click: () => {
            openAllowedExternalUrl(APP_ISSUES_URL);
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function runMenuUpdateCheck(): Promise<void> {
  const parent = BrowserWindow.getFocusedWindow() ?? mainWindow ?? undefined;
  const showDialog = async (
    options: Electron.MessageBoxOptions,
  ): Promise<Electron.MessageBoxReturnValue> => {
    return parent
      ? await dialog.showMessageBox(parent, options)
      : await dialog.showMessageBox(options);
  };
  const state = await checkForAppUpdates();

  if (state.phase === "available") {
    const { response } = await showDialog({
      type: "info",
      buttons: ["Download Update", "Later"],
      defaultId: 0,
      cancelId: 1,
      title: "ZenNotes Update Available",
      message: `ZenNotes ${state.availableVersion ?? ""} is available.`,
      detail: state.message,
    });
    if (response === 0) {
      void downloadAppUpdate();
      await showDialog({
        type: "info",
        buttons: ["OK"],
        defaultId: 0,
        title: "Downloading Update",
        message: `ZenNotes ${state.availableVersion ?? ""} is downloading in the background.`,
        detail:
          "Open Settings → About to track progress and install when the download finishes.",
      });
    }
    return;
  }

  if (state.phase === "downloaded") {
    const { response } = await showDialog({
      type: "info",
      buttons: ["Install and Relaunch", "Later"],
      defaultId: 0,
      cancelId: 1,
      title: "ZenNotes Update Ready",
      message: `ZenNotes ${state.availableVersion ?? ""} is ready to install.`,
      detail: state.message,
    });
    if (response === 0) {
      installAppUpdate();
    }
    return;
  }

  if (state.phase === "downloading" || state.phase === "checking") {
    await showDialog({
      type: "info",
      buttons: ["OK"],
      defaultId: 0,
      title: "ZenNotes Updates",
      message:
        state.phase === "checking"
          ? "Checking for updates…"
          : "Downloading update…",
      detail: state.message,
    });
    return;
  }

  await showDialog({
    type: state.phase === "error" ? "warning" : "info",
    buttons: ["OK"],
    defaultId: 0,
    title: "ZenNotes Updates",
    message:
      state.phase === "not-available"
        ? "ZenNotes is up to date."
        : state.phase === "unsupported"
          ? "Update checks are unavailable."
          : state.phase === "offline"
            ? "ZenNotes can't reach GitHub right now."
            : state.phase === "error"
              ? "Could not check for updates."
              : "ZenNotes Updates",
    detail: state.message,
  });
}

// On some Linux setups (notably NVIDIA + Fedora) Chromium's VAAPI probe fails
// with "vaInitialize failed: unknown libva error" because the driver doesn't
// expose a working libva. We don't use GPU video decode, so disable the VAAPI
// features to avoid the error and the failed-probe noise. Linux-only; must run
// before `app.whenReady()`.
if (process.platform === "linux") {
  app.commandLine.appendSwitch(
    "disable-features",
    "VaapiVideoDecoder,VaapiVideoEncoder",
  );
  // Wayland compositors (including Hyprland/Omarchy) expose global shortcuts
  // through xdg-desktop-portal, but Electron only wires that path when this
  // Chromium feature is enabled before app.whenReady().
  app.commandLine.appendSwitch("enable-features", "GlobalShortcutsPortal");
  // Chromium picks the safeStorage keyring backend from desktop detection,
  // not by probing the bus, so on compositors it does not recognize (Niri,
  // Hyprland, Sway) it falls back to plaintext and cloud sign-in cannot store
  // its credential even with a healthy gnome-keyring running. Point Chromium
  // at libsecret on those sessions; rationale and the safety argument live in
  // linux-password-store.ts. A user-supplied --password-store always wins.
  if (
    !app.commandLine.hasSwitch("password-store") &&
    shouldForceGnomeLibsecret(process.env)
  ) {
    app.commandLine.appendSwitch("password-store", "gnome-libsecret");
  }
}

app.whenReady().then(async () => {
  // Only relaying stdio to the MCP child started at module scope.
  if (mcpEntryLaunch) return;
  // The gap from `main.boot.module-loaded` to here is Chromium/GTK
  // initialization — on Linux this is where fontconfig cache rebuilds and
  // desktop-portal waits land, none of it our code.
  recordBootMark("main.boot.app-ready");
  // Backstop only: a lock-losing process already called app.exit(0) at
  // module scope (see requestSingleInstanceLock above). If a future
  // Electron ever defers that exit long enough for `ready` to fire, this
  // still keeps a second ZenNotes from booting a full app.
  if (!gotSingleInstanceLock) {
    app.quit();
    return;
  }

  await migrateLegacyRemoteWorkspaceSecrets();

  // Saved undo histories (#793) expire and are capped per vault. Off the boot
  // path: a slow or failing sweep must never delay the first window.
  void pruneUndoHistories(app.getPath("userData")).catch((err) =>
    console.error("[undo-history] prune failed", err),
  );

  // Heal the legacy command name and upgrade existing desktop-owned shortcuts.
  // A PATH or runtime staging failure must not delay or fail app startup.
  void migrateLegacyCliLink()
    .then(() => migrateInstalledCli())
    .then((linkPath) => {
      if (linkPath)
        console.log(`[cli] updated managed CLI shortcut at ${linkPath}`);
    })
    .catch((err) =>
      console.warn("[cli] managed CLI migration failed:", err),
    );

  protocol.handle(LOCAL_ASSET_SCHEME, async (request) => {
    const remote = decodeRemoteAssetRequest(request.url);
    if (remote) {
      const client = remoteWorkspaceClient;
      if (!client || client.baseUrl !== remote.baseUrl) {
        throw new Error(`No remote workspace client for ${remote.baseUrl}`);
      }
      const response = await client.fetchAssetResponse(remote.relPath);
      return response;
    }

    const abs = decodeLocalAssetRequestPath(request.url);
    if (!abs || !windowVaults.isPathInsideOpenLocalVault(abs)) {
      throw new Error(`Invalid local asset URL: ${request.url}`);
    }
    let data: Buffer;
    try {
      data = await fsp.readFile(abs);
    } catch (error) {
      const fromServer = await mirrorAssetResponse(abs);
      if (fromServer) return fromServer;
      throw error;
    }
    return new Response(data, {
      headers: {
        "content-type": mimeTypeForPath(abs),
        "cache-control": "no-cache",
      },
    });
  });

  // Theme-relative assets: url(zen-theme://<slug>/<file>) in a custom theme's
  // CSS, served sandboxed to that theme's own folder.
  protocol.handle(THEME_ASSET_SCHEME, async (request) => {
    // Parse host=slug + path by hand so the slug keeps its case (new URL()
    // would lowercase the hostname, breaking case-sensitive filesystems).
    const without = request.url
      .slice(`${THEME_ASSET_SCHEME}://`.length)
      .split(/[?#]/)[0];
    const slashIdx = without.indexOf("/");
    const rawSlug = slashIdx === -1 ? without : without.slice(0, slashIdx);
    const rel = slashIdx === -1 ? "" : without.slice(slashIdx + 1);
    let slug: string;
    try {
      slug = decodeURIComponent(rawSlug);
    } catch {
      throw new Error(`Invalid theme asset URL: ${request.url}`);
    }
    const abs = resolveThemeAssetPath(slug, rel);
    if (!abs) throw new Error(`Invalid theme asset URL: ${request.url}`);
    const data = await fsp.readFile(abs);
    return new Response(data, {
      headers: {
        "content-type": mimeTypeForPath(abs),
        "cache-control": "no-cache",
      },
    });
  });

  // Excalidraw's bundled fonts (dist/prod/fonts), served locally so the font
  // picker works offline. With EXCALIDRAW_ASSET_PATH unset Excalidraw fetches its
  // fonts from esm.sh, which the renderer CSP blocks, so nothing applied (#324). A
  // packaged build ships only out/**, so the fonts are copied to
  // resources/excalidraw-fonts (extraResources); dev reads them from node_modules.
  const excalidrawFontsDir = (): string => {
    if (app.isPackaged)
      return path.join(process.resourcesPath, "excalidraw-fonts");
    // The package `exports` map blocks resolving package.json, so derive the
    // fonts dir from the main entry (.../dist/prod/index.js -> .../dist/prod/fonts).
    const entry = nodeRequire.resolve("@excalidraw/excalidraw");
    return path.join(path.dirname(entry), "fonts");
  };
  const excalidrawFontMime = (p: string): string =>
    /\.woff2$/i.test(p)
      ? "font/woff2"
      : /\.woff$/i.test(p)
        ? "font/woff"
        : /\.otf$/i.test(p)
          ? "font/otf"
          : /\.ttf$/i.test(p)
            ? "font/ttf"
            : "application/octet-stream";
  protocol.handle(EXCALIDRAW_ASSET_SCHEME, async (request) => {
    // zen-excalidraw://assets/fonts/<Family>/<file> -> <fontsDir>/<Family>/<file>
    const rel = decodeURIComponent(new URL(request.url).pathname)
      .replace(/^\/+/, "")
      .replace(/^fonts\//, "");
    const root = path.resolve(excalidrawFontsDir());
    const abs = path.resolve(root, rel);
    if (
      (abs !== root && !abs.startsWith(root + path.sep)) ||
      !/\.(woff2?|otf|ttf)$/i.test(abs)
    ) {
      throw new Error(`Invalid Excalidraw font URL: ${request.url}`);
    }
    const data = await fsp.readFile(abs);
    return new Response(data, {
      headers: {
        "content-type": excalidrawFontMime(abs),
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  });

  // <scheme>://asset/<file> -> out/renderer/assets/<file> (the renderer's own
  // bundled assets, next to its JS chunks). The renderer only ever requests
  // the hashed wasm engines and .otf fonts it imported, so this is a fixed,
  // read-only view of the build output, scoped to those two asset kinds. One
  // handler serves every scheme so there is exactly one traversal check.
  const serveRendererAsset = async (request: Request): Promise<Response> => {
    const rel = decodeURIComponent(new URL(request.url).pathname).replace(
      /^\/+/,
      "",
    );
    const root = path.resolve(__dirname, "../renderer/assets");
    const abs = path.resolve(root, rel);
    if (abs !== root && !abs.startsWith(root + path.sep)) {
      throw new Error(`Invalid renderer asset URL: ${request.url}`);
    }
    const contentType = /\.wasm$/i.test(abs)
      ? "application/wasm"
      : /\.otf$/i.test(abs)
        ? "font/otf"
        : null;
    if (!contentType)
      throw new Error(`Invalid renderer asset URL: ${request.url}`);
    const data = await fsp.readFile(abs);
    return new Response(data, {
      headers: {
        "content-type": contentType,
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  };
  protocol.handle(TYPST_ASSET_SCHEME, serveRendererAsset);
  protocol.handle(HARPER_ASSET_SCHEME, serveRendererAsset);

  // Permissions this app grants to its own renderer (deny everything else —
  // it's our app talking to our own vault, no third-party surface):
  //   - 'local-fonts'   → queryLocalFonts() for the font picker
  //   - clipboard read/write → copy buttons and vim's "+y / "+p registers
  //     (without this, navigator.clipboard throws NotAllowedError, which on
  //     macOS and Wayland broke yank/paste to the system clipboard — #79)
  //   - 'fileSystem'    → the File System Access API (showSaveFilePicker +
  //     createWritable) behind Excalidraw's "Export image → Save to disk". The
  //     native picker shows regardless, but the *write* is gated on this
  //     permission check; denying it made every PNG/SVG drawing export fail
  //     right after the save dialog with a filesystem write error (#355). The
  //     path is user-initiated and user-picked, so granting it is safe.
  const GRANTED_PERMISSIONS = new Set<string>([
    "local-fonts",
    "clipboard-read",
    "clipboard-sanitized-write",
    "fileSystem",
  ]);
  session.defaultSession.setPermissionRequestHandler(
    (_wc, permission, callback) => {
      callback(GRANTED_PERMISSIONS.has(permission as string));
    },
  );
  // writeText()/readText() gate on the synchronous check handler, not the
  // async request handler — grant the same set here or they still fail.
  session.defaultSession.setPermissionCheckHandler((_wc, permission) =>
    GRANTED_PERMISSIONS.has(permission as string),
  );

  // `renderEmbeds` drops YouTube/Vimeo players into iframes. The packaged app
  // loads over file://, so those requests carry a null Referer/Origin and the
  // providers reject the embed (YouTube "Error 153"). Give them a valid
  // same-site referrer so the player loads, matching what a normal web embed
  // sends. Scoped to the exact embed hosts.
  const EMBED_REFERERS: Record<string, string> = {
    "www.youtube-nocookie.com": "https://zennotes.app/",
    "player.vimeo.com": "https://zennotes.app/",
  };
  session.defaultSession.webRequest.onBeforeSendHeaders(
    {
      urls: [
        "https://www.youtube-nocookie.com/*",
        "https://player.vimeo.com/*",
      ],
    },
    (details, callback) => {
      try {
        const referer = EMBED_REFERERS[new URL(details.url).hostname];
        if (referer) details.requestHeaders["Referer"] = referer;
      } catch {
        /* leave headers unchanged on a malformed URL */
      }
      callback({ requestHeaders: details.requestHeaders });
    },
  );

  // macOS dock icon. `BrowserWindow.icon` has no effect on macOS — the
  // dock picks up whatever the running binary advertises. During
  // `npm run dev` that's Electron's default, so we force our own.
  //
  // Dev only: a packaged app already advertises its bundle .icns, and
  // setIcon would replace it with a raw NSImage, bypassing the system's
  // icon treatment (#544 shipped an oversized dock tile this way).
  if (isMac() && app.dock && !app.isPackaged) {
    try {
      app.dock.setIcon(windowIconPath());
    } catch (err) {
      console.error("Failed to set dock icon", err);
    }
  }

  // Load the portable config from disk before any window opens so the
  // preload's synchronous getConfigSync() returns real data on first paint.
  await initAppConfig(broadcastConfigChange);

  // Custom user themes live alongside the config dotfile. Seed the dir on first
  // run, then watch it so edits apply live. Await the seed so the watcher
  // attaches to a directory that already exists.
  await ensureCustomThemesDir().catch(() => {});
  startWatchingCustomThemes(broadcastCustomThemesChange);

  await ensureCustomCodeLanguagesDir().catch(() => {});
  startWatchingCustomCodeLanguages(broadcastCustomCodeLanguagesChange);

  // CSS overrides live in a sibling dir; same seed-then-watch dance.
  await ensureOverridesDir().catch(() => {});
  startWatchingOverrides(broadcastOverridesChange);

  installAppMenu();
  registerIpc();
  startTaskReminders();
  initAppUpdater();
  watchInstalledBundle();
  registerAppDeepLinkProtocol();
  const startupDeepLinkResult = handleStartupDeepLinks(process.argv);
  void flushPendingCloudAuthCallbacks();
  handleStartupMarkdownArgs(process.argv, true);

  // Honor a file ZenNotes was launched to open before falling back to a
  // default-vault window, so double-clicking a .md doesn't also pop an
  // unrelated window.
  const openedFromFile = await flushPendingFileOpens();
  if (!openedFromFile && startupDeepLinkResult !== "quick-capture") {
    await ensureMainWindow();
  }
  void flushPendingFloatingNoteRequests();
  scheduleBackgroundAppUpdateCheck();
  scheduleCliUpdateChecks();
  // An app update may carry newer agent skills: bring the copies this app
  // installed up to them. Copies somebody edited, and copies the app never
  // wrote, are left as they are. It never throws and nothing waits on it.
  void refreshInstalledAgentSkills(agentSkillsContext());

  try {
    const { keepRunningInTray: trayOn } = await loadConfig();
    if (trayOn) applyKeepRunningInTray(true);
  } catch (err) {
    console.warn("Tray setup failed", err);
  }

  try {
    const cfg = await loadConfig();
    // loadConfig always yields a normalized string here, and empty string is
    // the user's explicit "disabled" choice — registerQuickCaptureHotkey("")
    // is a clean no-op. Falling back to the default on falsey re-registered
    // the shortcut on every launch, which on Wayland invoked the
    // global-shortcuts portal and popped GNOME's shortcut dialog. (#615)
    const desired = cfg.quickCaptureHotkey;
    const result = registerQuickCaptureHotkey(desired);
    if (!result.ok) console.warn(result.error ?? `Failed to bind ${desired}`);
  } catch (err) {
    console.warn("Quick capture hotkey registration failed", err);
  }

  app.on("browser-window-focus", () => windowVaults.rescanUnwatchedVaults());

  app.on("activate", () => {
    // A dock click must bring back a usable window when none is left, and
    // the windows the tray is holding when only those are left.
    if (!hasWorkspaceWindow()) void ensureMainWindow();
    else if (!hasVisibleWorkspaceWindow()) revealTrayHiddenWindows();
  });

  app.on("new-window-for-tab", () => {
    const sourceWindow = BrowserWindow.getFocusedWindow() ?? mainWindow;
    void createWindow({
      inheritWorkspaceFrom: sourceWindow,
      persistInitialVault: false,
    });
  });

  appStartupComplete = true;
  void startShareInbox();
  clipLinks.start();
  // A second instance that arrived while startup was still running queued its
  // paths (the eager flush stands down until here, #178) and nothing else
  // drains that queue: without this, `zn open` during app launch is silently
  // swallowed.
  if (pendingFileOpens.length > 0) void flushPendingFileOpens();
});

app.on("open-url", (event, url) => {
  event.preventDefault();
  if (handleExternalOpenUrl(url) === "none") {
    console.warn(
      `Ignoring unsupported ${ZENNOTES_DEEP_LINK_SCHEME} URL: ${url}`,
    );
  }
});

// macOS delivers Finder "Open With" / double-click / dock-drop here.
// During cold start this can fire before the app is ready, so the
// request is queued and flushed in whenReady; reuse the main window for
// the launch file but spawn a fresh window once we're already running.
app.on("open-file", (event, filePath) => {
  event.preventDefault();
  queueMarkdownFileOpen(filePath, !appStartupComplete);
});

// Windows/Linux: a relaunch (e.g. opening a .md while ZenNotes is
// already running) forwards its argv here instead of starting a second
// process.
app.on("second-instance", (_event, argv) => {
  const deepLinkResult = handleStartupDeepLinks(argv);
  const queued = handleStartupMarkdownArgs(argv, false);
  if (deepLinkResult === "quick-capture") return;
  // A clip raises the window it lands in itself, and a silent one raises
  // nothing; the main window is not necessarily the clip's vault.
  if (deepLinkResult === "clip" || deepLinkResult === "clip-silent") return;
  if (queued > 0) {
    // Every forwarded path opens or focuses a window of its own. Raising the
    // main window on top of that used to resurrect the last vault next to the
    // folder `zn open` asked for whenever every window had been closed first
    // (macOS keeps the app alive without windows, #649). A default window is
    // only the right answer when nothing could be opened and no workspace
    // window is left to show.
    void settleFileOpens().then(() => {
      if (!hasWorkspaceWindow()) return ensureMainWindow();
      // A path the opener ignored (not markdown, gone) leaves the windows
      // the tray holds out of sight; opening ZenNotes again must show one.
      if (!hasVisibleWorkspaceWindow()) revealTrayHiddenWindows();
    });
    return;
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    // Focuses the main window, and shows any the tray is holding (#947).
    revealTrayHiddenWindows();
    return;
  }
  void ensureMainWindow();
});

app.on("window-all-closed", () => {
  // Not awaited, here or before quitting: see `before-quit`.
  void windowVaults.stopAll();
  stopRemoteWatch();
  if (!isMac()) app.quit();
});

// Electron counts the hidden Quick capture panel as an open window, so
// `window-all-closed` above never fires once the panel has been used.
let windowClosedThisRun = false;

// Deferred so the closed window's own handlers finish and the panel's
// visibility settles before the windows are counted.
function scheduleQuitIfOnlyQuickCaptureLeft(): void {
  setImmediate(() => {
    const capture =
      quickCaptureWindow && !quickCaptureWindow.isDestroyed()
        ? quickCaptureWindow
        : null;
    const otherWindows = BrowserWindow.getAllWindows().filter(
      (win) => !win.isDestroyed() && win !== capture,
    ).length;
    let quickCapture: "none" | "hidden" | "visible" = "none";
    if (capture) quickCapture = capture.isVisible() ? "visible" : "hidden";
    const quit = shouldQuitWithOnlyQuickCaptureLeft({
      isMac: isMac(),
      keepRunningInTray,
      quitting: appQuitting,
      windowClosed: windowClosedThisRun,
      otherWindows,
      quickCapture,
    });
    if (quit) app.quit();
  });
}

app.on("browser-window-created", (_event, win) => {
  win.once("closed", () => {
    windowClosedThisRun = true;
    scheduleQuitIfOnlyQuickCaptureLeft();
  });
});

// Squirrel.Mac closes every window before `before-quit` fires when it
// installs an update, and a close hidden to the tray would stall that install.
if (process.platform === "darwin") {
  nativeAutoUpdater.on("before-quit-for-update", () => {
    installingUpdate = true;
    appQuitting = true;
  });
}

app.on("before-quit", (event) => {
  // Asked here, before anything below stops: a quit cancelled later would
  // leave the remote watcher and Cloud sync stopped in a running app.
  const unsaved = unsavedNotes.total();
  if (
    unsaved > 0 &&
    !unsavedNotesLeaveConfirmed &&
    !installingUpdate &&
    !sessionEnd.isEnding(performance.now())
  ) {
    event.preventDefault();
    // The tray's Quit and the in-app Quit set this before calling quit();
    // the user just chose to stay, so close-to-tray applies again.
    appQuitting = false;
    void askToLeaveUnsavedNotes(
      currentIpcWindow() ?? mainWindow,
      unsaved,
      "quit",
    ).then((leave) => {
      if (!leave) return;
      unsavedNotesLeaveConfirmed = true;
      appQuitting = true;
      app.quit();
    });
    return;
  }
  appQuitting = true;
  cloudSyncService?.stop();
  remoteMirrorService?.stop();
  void cloudAuthLoopbackServer?.stop();
  // Not awaited. Closing a watcher lets go of its native handles before
  // close() returns; the promise only waits out stats and scans already in
  // flight, which exit throws away anyway. Holding the quit for it would mean
  // cancelling this quit and calling app.quit() again later, and this is also
  // the path the updater's quit-and-install takes.
  void windowVaults.stopAll();
  stopRemoteWatch();
  quickCaptureQuitting = true;
  unregisterQuickCaptureHotkey();
});
