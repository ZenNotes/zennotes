import { ObsidianShortcuts } from "./ObsidianShortcuts";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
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
} from "@shared/ipc";
import {
  PDF_EXPORT_FONT_SIZE_MAX,
  PDF_EXPORT_FONT_SIZE_MIN,
  normalizePdfExportFontSize,
  type VimWrappedLineMotionMode,
} from "@shared/app-config";
import { HARPER_DIALECTS } from "@shared/harper-settings";
import { harperSupported } from "../lib/harper-runtime";
import { setKeepRunningInTray, useTrayStore } from "../lib/tray-runtime";
import type {
  AppUpdateState,
  CliInstallStatus,
  CliUpdateState,
  NoteFolder,
  RaycastExtensionStatus,
  RemoteWorkspaceProfile,
  RemoteWorkspaceProfileInput,
  VaultSettings,
  VaultTextSearchBackendPreference,
  VaultTextSearchCapabilities,
  VaultTextSearchToolPaths,
} from "@shared/ipc";
import {
  MCP_CLIENTS,
  type McpClientId,
  type McpClientStatus,
  type McpInstructionsPayload,
  type McpServerRuntime,
  type McpServerTokenState,
} from "@shared/mcp-clients";
import {
  AGENT_SKILLS_CLIENTS,
  type AgentSkillsClientId,
  type AgentSkillsInstallState,
  type AgentSkillsStatus,
} from "@shared/agent-skills-clients";
import { humanIpcError } from "../lib/ipc-error";
import { normalizeTasksExcludedFolder } from "@shared/tasks-excluded-folders";
import {
  DEFAULT_TYPST_PREAMBLE_FOLDER as TYPST_PREAMBLE_FOLDER,
  normalizeTypstPreambleFolder,
  resolveTypstPreambleFolder,
} from "@shared/typst-preamble-folder";
import { useStore, refreshCustomThemes, refreshOverrides } from "../store";
import { vaultFolderName } from "../lib/rename-vault";
import { canRenameOneLine } from "../lib/one-line";
import { ONE_LINE_FOLDER, oneLineName } from "@shared/one-line";
import {
  canOpenCurrentVaultFolder,
  fileManagerName,
  openVaultFolder,
} from "../lib/vault-folder";
import {
  WORKFLOW_PRESETS,
  hiddenPresetsInOrder,
} from "@shared/workflows/presets";
import { startWorkflowTutorial } from "../lib/workflow-tutorial-flow";
import type { LineNumberMode, WhichKeyHintMode } from "../store";
import type { KeymapId, KeymapOverrides } from "../lib/keymaps";
import {
  findKeymapConflict,
  formatKeyToken,
  formatKeymapBinding,
  getDefaultKeymapBinding,
  getKeymapBinding,
  getKeymapDefinitionsByGroup,
  getKeymapDisplay,
  isMacPlatform,
  isUnboundBinding,
  keymapAvailableOnHost,
  shortcutBindingFromEvent,
  UNBOUND_BINDING,
  UNBOUND_LABEL,
} from "../lib/keymaps";
import { keymapBindingTakenBy } from "../lib/list-view-keys";
import { COMMAND_CATALOG } from "@shared/commands-catalog";
import {
  commandBindingKind,
  findActionCommandConflicts,
  findCommandBindingConflicts,
  formatCommandBinding,
  type CommandKeymaps,
} from "../lib/command-keymaps";
import { buildCommands } from "../lib/commands";
import {
  KeymapRecorderModal,
  type KeymapRecorderTarget,
} from "./KeymapRecorder";
import {
  resolveAuto,
  THEMES,
  type ThemeFamily,
  type ThemeMode,
} from "../lib/themes";
import { customThemeSlugFromId } from "../lib/custom-themes";
import { focusEditorNormalMode } from "../lib/editor-focus";
import {
  AtlasIcon,
  ExternalIcon,
  OneLineIcon,
  TrashIcon,
  WorkflowIcon,
  ZapIcon,
} from "./icons";
import {
  customThemeSupportsMode,
  type CustomTheme,
} from "@shared/custom-themes";
import {
  buildTweaksCss,
  isOverrideEnabled,
  TWEAKABLE_TOKENS,
  type Override,
  type TweakableToken,
} from "@shared/overrides";
import { hasSystemFontAccess, listSystemFonts } from "../lib/system-fonts";
import {
  dropdownRectForElement,
  type DropdownRect,
} from "../lib/dropdown-placement";
import {
  folderNameChoices,
  primaryFolderChoices,
  vaultFolderPathChoices,
  type FolderChoice,
} from "../lib/folder-picker";
import { FolderPickerInput } from "./FolderPickerInput";
import {
  DEFAULT_SYSTEM_FOLDER_LABELS,
  getSystemFolderLabel,
} from "../lib/system-folder-labels";
import {
  DEFAULT_FOLDER_PATHS,
  describeSystemFolderPathIssue,
  resolveFolderPath,
} from "@shared/system-folder-paths";
import {
  normalizeDailyNoteLocale,
  normalizeDailyNotesDirectory,
  normalizeDailyNoteTitlePattern,
  normalizeWeeklyNoteLocale,
  normalizeWeeklyNoteTitlePattern,
  normalizeWeeklyNotesDirectory,
  normalizeMonthlyNoteLocale,
  normalizeMonthlyNoteTitlePattern,
  normalizeMonthlyNotesDirectory,
  reservedCreateFolderTop,
  resolveNewTaskLocation,
  isDirectoryInTasksScope,
  specificFolderDestination,
  vaultRelativeFolderPath,
} from "../lib/vault-layout";
import { BUILTIN_TEMPLATES } from "@shared/builtin-templates";
import {
  composeTemplateFile,
  findTemplate,
  mergeTemplates,
  templateSettingId,
  templateSource,
  templateSourceLabel,
} from "@shared/template-files";
import { resolveTemplateFolder } from "@shared/template-folder";
import { TemplateEditorModal } from "./TemplateEditorModal";
import type { NoteTemplate } from "@bridge-contract/templates";
import {
  getSettingsSearchResults,
  inNavigationOrder,
  settingsResultSubTab,
  type SettingsSearchCategory,
} from "../lib/settings-search";
import { useAppUpdateState } from "../lib/app-update-state";
import { buildVersionReport } from "../lib/version-report";
import { writeClipboardText } from "../lib/clipboard-text";
import {
  getZenBridge,
  type ZenAppInfo,
} from "@zennotes/bridge-contract/bridge";
import companyLogo from "../assets/lumary-labs-logo.svg";
import { confirmApp } from "../lib/confirm-requests";
import { promptApp } from "../lib/prompt-requests";
import { isImeComposing } from "../lib/ime";
import {
  isSettingsFindKey,
  settingsSearchFieldAction,
  settingsSearchStep,
} from "../lib/settings-search-keys";
import { RemoteWorkspaceProfileModal } from "./RemoteWorkspaceProfileModal";
import { confirmRemoveOfflineCopy } from "./RemoteOfflineCopyRow";
import { Button } from "./ui/Button";
import { trapDialogTab, useDialogFocus } from "./ui/Modal";
import { isTouchPrimaryDevice } from "../lib/cm-vim-ime-guard";
import {
  ignoredKeyTokenFromEvent,
  setIgnoredKeysRecorderActive,
} from "../lib/ignored-keys";
import { CustomCodeLanguagesSettings } from "./CustomCodeLanguagesSettings";
import { TextReplacementsSettings } from "./TextReplacementsSettings";
import { CloudSettings } from "./CloudSettings";
import { ErrorDetails } from "./ErrorDetails";
import { consumeSettingsTarget } from "../lib/settings-navigation";
import { unsplashKeySupported } from "../lib/unsplash-key";
import { laneFieldLabel } from "../lib/kanban-lanes";
import type { KanbanLaneBy } from "../store";
import { minimalInterfaceOn } from "../lib/interface-style";
import { UnsplashKeySetting } from "./UnsplashKeySetting";
import { normalizeApplicationSchemes } from "@shared/application-links";
import {
  HEADING_COLOR_SWATCHES,
  HEADING_LEVELS,
  LEVEL_PRESET_SWATCH,
  headingColorCss,
  headingColorLabel,
  headingFontCss,
  headingStyleKey,
  type HeadingLevel,
} from "../lib/heading-styles";
import {
  MAX_SECTION_INDENT_WIDTH,
  MIN_SECTION_INDENT_WIDTH,
} from "../lib/section-indent-width";

type SettingsCategoryId =
  | "appearance"
  | "editor"
  | "vim"
  | "one-line"
  | "quick-notes"
  | "atlas"
  | "workflows"
  | "keymaps"
  | "tasks"
  | "typography"
  | "vault"
  | "cloud"
  | "templates"
  | "mcp"
  | "cli"
  | "about";

type ResolvedVaultTextSearchBackend = "builtin" | "ripgrep" | "fzf";

type SettingsSectionId = "look" | "editing" | "features" | "vault" | "system";

/** A focused sub-screen within a dense category (e.g. Vault → Location/Folders/Remote). */
interface SettingsSubTab {
  id: string;
  title: string;
  /** Shown in the modal header while this sub-tab is active, so the summary
   *  stays accurate as you move between sub-tabs. Falls back to the category
   *  description when omitted. */
  description?: string;
  /** Search-item ids that live on this sub-tab, so search-jump can open the right one. */
  searchIds?: string[];
  content: JSX.Element;
}

interface SettingsCategory extends SettingsSearchCategory<SettingsCategoryId> {
  id: SettingsCategoryId;
  title: string;
  description: string;
  keywords: string[];
  /** A category renders either a single `content` pane or a set of `subTabs`. */
  content?: JSX.Element;
  subTabs?: SettingsSubTab[];
}

/** Compact stroke icon used in the grouped settings rail. */
function NavIcon({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const SETTINGS_CATEGORY_ICONS: Record<SettingsCategoryId, JSX.Element> = {
  appearance: (
    <NavIcon>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3a9 9 0 0 0 0 18z" />
    </NavIcon>
  ),
  typography: (
    <NavIcon>
      <path d="M4 7V5h16v2" />
      <path d="M12 5v14" />
      <path d="M9 19h6" />
    </NavIcon>
  ),
  editor: (
    <NavIcon>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </NavIcon>
  ),
  vim: (
    <NavIcon>
      <path d="m5 7 5 5-5 5" />
      <path d="M13 17h6" />
    </NavIcon>
  ),
  "one-line": <OneLineIcon width={16} height={16} />,
  "quick-notes": <ZapIcon width={16} height={16} />,
  atlas: <AtlasIcon width={16} height={16} />,
  workflows: <WorkflowIcon width={16} height={16} />,
  keymaps: (
    <NavIcon>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" />
    </NavIcon>
  ),
  tasks: (
    <NavIcon>
      <rect x="3" y="4" width="5" height="16" rx="1" />
      <rect x="10" y="4" width="5" height="10" rx="1" />
      <rect x="17" y="4" width="4" height="13" rx="1" />
    </NavIcon>
  ),
  vault: (
    <NavIcon>
      <path d="M12 3 3 7v10l9 4 9-4V7Z" />
      <path d="M3 7l9 4 9-4M12 11v10" />
    </NavIcon>
  ),
  cloud: (
    <NavIcon>
      <path d="M6 18h11a4 4 0 0 0 .7-7.94A6 6 0 0 0 6.3 8.4 4.8 4.8 0 0 0 6 18Z" />
      <path d="m9.5 14 2.5-2.5 2.5 2.5M12 11.5V18" />
    </NavIcon>
  ),
  templates: (
    <NavIcon>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M4 9h16M9 9v11" />
    </NavIcon>
  ),
  mcp: (
    <NavIcon>
      <path d="M9 7V4M15 7V4M8 7h8v3a4 4 0 0 1-8 0Z" />
      <path d="M12 14v6" />
    </NavIcon>
  ),
  cli: (
    <NavIcon>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="m7 9 3 3-3 3M13 15h4" />
    </NavIcon>
  ),
  about: (
    <NavIcon>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 16v-4M12 8h.01" />
    </NavIcon>
  ),
};

const SETTINGS_SECTIONS: {
  id: SettingsSectionId;
  title: string;
  categoryIds: SettingsCategoryId[];
}[] = [
  {
    id: "look",
    title: "Look & feel",
    categoryIds: ["appearance", "typography"],
  },
  {
    id: "editing",
    title: "Editing",
    categoryIds: ["editor", "vim", "tasks", "keymaps"],
  },
  {
    id: "features",
    title: "Features",
    categoryIds: ["one-line", "quick-notes", "atlas", "workflows"],
  },
  { id: "vault", title: "Vault", categoryIds: ["vault", "cloud", "templates"] },
  { id: "system", title: "System", categoryIds: ["mcp", "cli", "about"] },
];

const SETTINGS_NAVIGATION_ORDER = SETTINGS_SECTIONS.flatMap(
  (section) => section.categoryIds,
);

function settingsSearchTargetProps(settingId: string | undefined): {
  "data-settings-search-id"?: string;
} {
  return settingId ? { "data-settings-search-id": settingId } : {};
}


function findSettingsSearchTarget(
  root: HTMLElement,
  targetId: string,
): HTMLElement | null {
  for (const element of root.querySelectorAll<HTMLElement>(
    "[data-settings-search-id]",
  )) {
    if (element.dataset.settingsSearchId === targetId) return element;
  }
  return null;
}

function clearSettingsSearchHighlights(root: HTMLElement): void {
  root
    .querySelectorAll<HTMLElement>('[data-settings-search-highlight="true"]')
    .forEach((element) => {
      delete element.dataset.settingsSearchHighlight;
    });
}

/** Where a `Specific folder` row's files really land, for its description. */
function specificFolderDestinationLabel(
  folder: string | undefined,
  settings: VaultSettings,
): string {
  const dir = specificFolderDestination(folder, settings);
  return dir ? `\`${dir}/\`` : "the vault root";
}

/** Where a `Specific folder` row's new files go, and why when a reserved
 *  folder sends them to the primary location instead. */
function specificFolderOutcome(
  folder: string | undefined,
  settings: VaultSettings,
  files: string,
): string {
  const where = specificFolderDestinationLabel(folder, settings);
  const reserved = reservedCreateFolderTop(folder, settings);
  if (!reserved) return `New ${files} go to ${where}.`;
  const why = reserved.startsWith(".") ? "is hidden" : "holds attachments";
  return `\`${reserved}/\` ${why}, so new ${files} go to ${where}.`;
}

/** The tasks location row's copy. With Task folders set (#962), a location
 *  Tasks cannot see either gives way to a Task folder or, when the user named
 *  it, keeps its tasks out of Tasks; the row says which (#1157). */
function newTasksLocationDescription(settings: VaultSettings): string {
  const base = "Where new task files are created.";
  if (!settings.tasks?.includedFolders?.length) return base;
  const location = resolveNewTaskLocation(null, settings);
  if (!location.inScope) return `${base} Tasks does not show this folder: it lists only your Task folders.`;
  const mode = settings.tasksLocation?.mode ?? "primary";
  if (mode === "folder") return base;
  if (mode === "primary" && isDirectoryInTasksScope(vaultRelativeFolderPath("inbox", "", settings), settings)) return base;
  const where = vaultRelativeFolderPath(location.folder, location.subpath, settings);
  return `${base} Outside your Task folders, they go to \`${where || "/"}\`.`;
}

function resolveVaultTextSearchBackend(
  preferred: VaultTextSearchBackendPreference,
  capabilities: VaultTextSearchCapabilities | null,
): ResolvedVaultTextSearchBackend | null {
  if (!capabilities) return null;
  if (preferred === "builtin") return "builtin";
  if (preferred === "ripgrep")
    return capabilities.ripgrep ? "ripgrep" : "builtin";
  if (preferred === "fzf") return capabilities.fzf ? "fzf" : "builtin";
  if (capabilities.fzf) return "fzf";
  if (capabilities.ripgrep) return "ripgrep";
  return "builtin";
}

function resolvedVaultTextSearchBackendLabel(
  backend: ResolvedVaultTextSearchBackend | null,
): string {
  if (backend === "ripgrep") return "ripgrep";
  if (backend === "fzf") return "fzf";
  if (backend === "builtin") return "Built-in";
  return "Checking…";
}

function formatUpdatePhaseLabel(phase: AppUpdateState["phase"]): string {
  switch (phase) {
    case "unsupported":
      return "Unavailable";
    case "checking":
      return "Checking";
    case "available":
      return "Update available";
    case "not-available":
      return "Up to date";
    case "downloading":
      return "Downloading";
    case "downloaded":
      return "Ready to install";
    case "installing":
      return "Installing";
    case "offline":
      return "Waiting for network";
    case "error":
      return "Update error";
    case "idle":
    default:
      return "Manual check";
  }
}

function updatePhaseBadgeClass(phase: AppUpdateState["phase"]): string {
  switch (phase) {
    case "available":
    case "downloaded":
      return "border-accent/30 bg-accent/10 text-accent";
    case "checking":
    case "downloading":
    case "installing":
      return "border-paper-300/70 bg-paper-100/85 text-ink-700";
    case "error":
      return "border-red-400/25 bg-red-500/10 text-red-700";
    case "offline":
      return "border-amber-500/30 bg-amber-500/10 text-amber-700";
    case "not-available":
      return "border-emerald-400/25 bg-emerald-500/10 text-emerald-700";
    case "unsupported":
      return "border-paper-300/70 bg-paper-100/80 text-ink-500";
    case "idle":
    default:
      return "border-paper-300/70 bg-paper-100/80 text-ink-600";
  }
}

function formatBytes(bytes: number | null): string | null {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return null;
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = units[0];
  for (let i = 1; i < units.length && value >= 1024; i += 1) {
    value /= 1024;
    unit = units[i];
  }
  const rounded =
    value >= 100
      ? value.toFixed(0)
      : value >= 10
        ? value.toFixed(1)
        : value.toFixed(2);
  return `${rounded} ${unit}`;
}

function formatReleaseNotesForDisplay(notes: string | null): string | null {
  if (!notes) return null;
  const trimmed = notes.trim();
  if (!trimmed) return null;
  if (!/[<&]/.test(trimmed)) return trimmed;

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(trimmed, "text/html");
    const text = (doc.body.innerText || doc.body.textContent || "")
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return text || trimmed;
  } catch {
    return trimmed;
  }
}

/**
 * The About page's update card. It owns the updater subscription so the
 * once-a-second progress broadcast of a download re-renders this card and not
 * the whole Settings dialog (#868).
 */
function AppUpdatesCard({ homepage }: { homepage?: string }): JSX.Element {
  const appUpdateState = useAppUpdateState();

  const triggerUpdateCheck = useCallback(() => {
    void window.zen.checkForAppUpdates().then(
      (state) => {
        if (state.phase === "available") {
          window.alert(
            state.installable
              ? `ZenNotes ${state.availableVersion ?? ""} is available. Use “Download Update” to fetch it.`
              : state.message,
          );
          return;
        }
        if (state.phase === "not-available") {
          window.alert(state.message);
          return;
        }
        if (
          state.phase === "unsupported" ||
          state.phase === "offline" ||
          state.phase === "error"
        ) {
          window.alert(state.message);
        }
      },
      (error) => {
        const message =
          error instanceof Error
            ? error.message
            : "Could not check for updates.";
        window.alert(message);
      },
    );
  }, []);

  const triggerUpdateDownload = useCallback(() => {
    void window.zen.downloadAppUpdate();
  }, []);

  const triggerUpdateInstall = useCallback(() => {
    void window.zen.installAppUpdate();
  }, []);

  const displayedReleaseNotes = useMemo(
    () => formatReleaseNotesForDisplay(appUpdateState?.releaseNotes ?? null),
    [appUpdateState?.releaseNotes],
  );

  return (
    <div
      className="mx-auto mt-5 max-w-[44rem] rounded-2xl border border-paper-300/65 bg-paper-50/65 p-4 text-left shadow-[0_10px_30px_rgba(15,23,42,0.04)]"
      {...settingsSearchTargetProps("updates")}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-medium uppercase tracking-[0.16em] text-ink-500">
            Updates
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span
              className={[
                "rounded-full border px-2.5 py-1 text-xs font-medium",
                updatePhaseBadgeClass(appUpdateState?.phase ?? "idle"),
              ].join(" ")}
            >
              {formatUpdatePhaseLabel(appUpdateState?.phase ?? "idle")}
            </span>
            {appUpdateState?.availableVersion && (
              <span className="text-xs text-ink-500">
                Latest: v{appUpdateState.availableVersion}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {appUpdateState?.phase === "available" &&
          appUpdateState.installable ? (
            <button
              onClick={triggerUpdateDownload}
              className="rounded-xl border border-accent/30 bg-accent/10 px-3.5 py-2 text-xs font-medium text-accent transition-colors hover:bg-accent/15"
            >
              Download Update
            </button>
          ) : appUpdateState?.phase === "downloaded" ? (
            <button
              onClick={triggerUpdateInstall}
              className="rounded-xl border border-accent/30 bg-accent/10 px-3.5 py-2 text-xs font-medium text-accent transition-colors hover:bg-accent/15"
            >
              Install and Relaunch
            </button>
          ) : (
            <button
              onClick={triggerUpdateCheck}
              disabled={
                appUpdateState?.phase === "checking" ||
                appUpdateState?.phase === "downloading" ||
                appUpdateState?.phase === "installing"
              }
              className={[
                "rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors",
                appUpdateState?.phase === "checking" ||
                appUpdateState?.phase === "downloading" ||
                appUpdateState?.phase === "installing"
                  ? "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400"
                  : "border-paper-300/70 bg-paper-100/80 text-ink-800 hover:bg-paper-200",
              ].join(" ")}
            >
              Check for Updates
            </button>
          )}
          <a
            href={
              homepage ?? "https://github.com/ZenNotes/zennotes/releases/latest"
            }
            target="_blank"
            rel="noreferrer"
            className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-700 transition-colors hover:bg-paper-200"
          >
            View Release
          </a>
        </div>
      </div>
      <p
        data-app-update-message=""
        className="mt-3 text-sm leading-6 text-ink-600"
      >
        {appUpdateState?.message ??
          "Check GitHub releases for a newer ZenNotes build."}
      </p>
      {appUpdateState?.phase === "error" && appUpdateState.detail && (
        <ErrorDetails
          detail={appUpdateState.detail}
          data-app-update-details=""
        />
      )}
      {appUpdateState?.phase === "downloading" && (
        <div className="mt-3">
          <div className="h-2 overflow-hidden rounded-full bg-paper-200/90">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-200"
              style={{
                width: `${Math.max(0, Math.min(100, appUpdateState.progressPercent ?? 0))}%`,
              }}
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-500">
            <span>{Math.round(appUpdateState.progressPercent ?? 0)}%</span>
            {formatBytes(appUpdateState.transferredBytes) &&
              formatBytes(appUpdateState.totalBytes) && (
                <span>
                  {formatBytes(appUpdateState.transferredBytes)} /{" "}
                  {formatBytes(appUpdateState.totalBytes)}
                </span>
              )}
            {formatBytes(appUpdateState.bytesPerSecond) && (
              <span>{formatBytes(appUpdateState.bytesPerSecond)}/s</span>
            )}
          </div>
        </div>
      )}
      {displayedReleaseNotes && (
        <details className="mt-3 rounded-xl border border-paper-300/60 bg-paper-100/60 px-3 py-2.5">
          <summary className="cursor-pointer text-xs font-medium uppercase tracking-[0.16em] text-ink-500">
            Release notes
          </summary>
          <pre className="mt-2 whitespace-pre-wrap font-sans text-sm leading-6 text-ink-600">
            {displayedReleaseNotes}
          </pre>
        </details>
      )}
      <div className="mt-3 text-xs leading-5 text-ink-500">
        In-app updates use the published GitHub release feed. For general users,
        that feed must be publicly reachable.
      </div>
    </div>
  );
}

/** Read a `--z-*` token's current resolved value off <html> as #rrggbb, for
 *  seeding the Quick-tweaks pickers from the active theme. */
function rgbVarToHex(token: string): string {
  if (typeof document === "undefined") return "#000000";
  const parts = getComputedStyle(document.documentElement)
    .getPropertyValue(token)
    .trim()
    .split(/\s+/)
    .map(Number);
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n)))
    return "#000000";
  const hex = (n: number): string =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `#${hex(parts[0])}${hex(parts[1])}${hex(parts[2])}`;
}

export function SettingsModal(): JSX.Element {
  const zenBridge = getZenBridge();
  const appInfo = zenBridge.getAppInfo();
  const supportsRemoteWorkspace =
    appInfo.runtime === "desktop" &&
    zenBridge.getCapabilities().supportsRemoteWorkspace;
  const supportsCloudSync = !!zenBridge.getCapabilities().supportsCloudSync;
  const setSettingsOpen = useStore((s) => s.setSettingsOpen);
  const openHelpView = useStore((s) => s.openHelpView);
  const selectNote = useStore((s) => s.selectNote);
  const vimMode = useStore((s) => s.vimMode);
  const setVimMode = useStore((s) => s.setVimMode);
  const vimInsertEscape = useStore((s) => s.vimInsertEscape);
  const setVimInsertEscape = useStore((s) => s.setVimInsertEscape);
  const vimYankToClipboard = useStore((s) => s.vimYankToClipboard);
  const setVimYankToClipboard = useStore((s) => s.setVimYankToClipboard);
  const vimBlockImeInNormalMode = useStore((s) => s.vimBlockImeInNormalMode);
  const setVimBlockImeInNormalMode = useStore((s) => s.setVimBlockImeInNormalMode);
  const vimWrappedLineMotions = useStore((s) => s.vimWrappedLineMotions);
  const setVimWrappedLineMotions = useStore(
    (s) => s.setVimWrappedLineMotions,
  );
  const keymapOverrides = useStore((s) => s.keymapOverrides);
  const setKeymapBinding = useStore((s) => s.setKeymapBinding);
  const commandKeymaps = useStore((s) => s.commandKeymaps);
  const setCommandKeymapBinding = useStore((s) => s.setCommandKeymapBinding);
  const resetAllKeymaps = useStore((s) => s.resetAllKeymaps);
  const whichKeyHints = useStore((s) => s.whichKeyHints);
  const setWhichKeyHints = useStore((s) => s.setWhichKeyHints);
  const whichKeyHintMode = useStore((s) => s.whichKeyHintMode);
  const setWhichKeyHintMode = useStore((s) => s.setWhichKeyHintMode);
  const whichKeyHintTimeoutMs = useStore((s) => s.whichKeyHintTimeoutMs);
  const setWhichKeyHintTimeoutMs = useStore((s) => s.setWhichKeyHintTimeoutMs);
  const vaultTextSearchBackend = useStore((s) => s.vaultTextSearchBackend);
  const setVaultTextSearchBackend = useStore(
    (s) => s.setVaultTextSearchBackend,
  );
  const ripgrepBinaryPath = useStore((s) => s.ripgrepBinaryPath);
  const setRipgrepBinaryPath = useStore((s) => s.setRipgrepBinaryPath);
  const fzfBinaryPath = useStore((s) => s.fzfBinaryPath);
  const setFzfBinaryPath = useStore((s) => s.setFzfBinaryPath);
  const searchTaggedBlocks = useStore((s) => s.searchTaggedBlocks);
  const setSearchTaggedBlocks = useStore((s) => s.setSearchTaggedBlocks);
  const externalApplicationSchemes = useStore((s) => s.externalApplicationSchemes);
  const setExternalApplicationSchemes = useStore((s) => s.setExternalApplicationSchemes);
  const [externalApplicationIssue, setExternalApplicationIssue] = useState<string | null>(null);
  const livePreview = useStore((s) => s.livePreview);
  const setLivePreview = useStore((s) => s.setLivePreview);
  const renderTablesInLivePreview = useStore(
    (s) => s.renderTablesInLivePreview,
  );
  const setRenderTablesInLivePreview = useStore(
    (s) => s.setRenderTablesInLivePreview,
  );
  const detectCodeLanguages = useStore((s) => s.detectCodeLanguages);
  const setDetectCodeLanguages = useStore((s) => s.setDetectCodeLanguages);
  const completedTaskStyle = useStore((s) => s.completedTaskStyle);
  const setCompletedTaskStyle = useStore((s) => s.setCompletedTaskStyle);
  const showArchivedTasks = useStore((s) => s.showArchivedTasks);
  const kanbanCardSort = useStore((s) => s.kanbanCardSort);
  const setKanbanCardSort = useStore((s) => s.setKanbanCardSort);
  const kanbanLanes = useStore((s) => s.kanbanLanes);
  const setKanbanLanes = useStore((s) => s.setKanbanLanes);
  const hideEmptyTasks = useStore((s) => s.hideEmptyTasks);
  const setHideEmptyTasks = useStore((s) => s.setHideEmptyTasks);
  const taskReminders = useStore((s) => s.taskReminders);
  const setTaskReminders = useStore((s) => s.setTaskReminders);
  const taskReminderTime = useStore((s) => s.taskReminderTime);
  const setTaskReminderTime = useStore((s) => s.setTaskReminderTime);
  const [reminderTimeIssue, setReminderTimeIssue] = useState<string | null>(null);
  const tasksListOrder = useStore((s) => s.tasksListOrder);
  const setTasksListOrder = useStore((s) => s.setTasksListOrder);
  const setShowArchivedTasks = useStore((s) => s.setShowArchivedTasks);
  const mathRenderer = useStore((s) => s.mathRenderer);
  const mathFontScale = useStore((s) => s.mathFontScale);
  const setMathFontScale = useStore((s) => s.setMathFontScale);
  const typstTagPreambles = useStore((s) => s.typstTagPreambles);
  const setTypstTagPreambles = useStore((s) => s.setTypstTagPreambles);
  const harperEnabled = useStore((s) => s.harperEnabled);
  const setHarperEnabled = useStore((s) => s.setHarperEnabled);
  const harperDialect = useStore((s) => s.harperDialect);
  const setHarperDialect = useStore((s) => s.setHarperDialect);
  const setMathRenderer = useStore((s) => s.setMathRenderer);
  const looseMathDelimiters = useStore((s) => s.looseMathDelimiters);
  const setLooseMathDelimiters = useStore((s) => s.setLooseMathDelimiters);
  const keepViewModeAcrossNotes = useStore((s) => s.keepViewModeAcrossNotes);
  const defaultPaneMode = useStore((s) => s.defaultPaneMode);
  const setDefaultPaneMode = useStore((s) => s.setDefaultPaneMode);
  const keepPanelsAcrossNotes = useStore((s) => s.keepPanelsAcrossNotes);
  const setKeepPanelsAcrossNotes = useStore((s) => s.setKeepPanelsAcrossNotes);
  const persistUndoHistory = useStore((s) => s.persistUndoHistory);
  const setPersistUndoHistory = useStore((s) => s.setPersistUndoHistory);
  const setKeepViewModeAcrossNotes = useStore(
    (s) => s.setKeepViewModeAcrossNotes,
  );
  const syncTitleHeadingOnRename = useStore((s) => s.syncTitleHeadingOnRename);
  const setSyncTitleHeadingOnRename = useStore(
    (s) => s.setSyncTitleHeadingOnRename,
  );
  const markdownSnippets = useStore((s) => s.markdownSnippets);
  const setMarkdownSnippets = useStore((s) => s.setMarkdownSnippets);
  const showHeadingLevelLabels = useStore((s) => s.showHeadingLevelLabels);
  const listIndentGuides = useStore((s) => s.listIndentGuides);
  const setShowHeadingLevelLabels = useStore(
    (s) => s.setShowHeadingLevelLabels,
  );
  const colorHeadings = useStore((s) => s.colorHeadings);
  const setColorHeadings = useStore((s) => s.setColorHeadings);
  const headingStyles = useStore((s) => s.headingStyles);
  const indentSections = useStore((s) => s.indentSections);
  const setIndentSections = useStore((s) => s.setIndentSections);
  const sectionIndentWidth = useStore((s) => s.sectionIndentWidth);
  const setSectionIndentWidth = useStore((s) => s.setSectionIndentWidth);
  const setHeadingStyle = useStore((s) => s.setHeadingStyle);
  const resetHeadingStyles = useStore((s) => s.resetHeadingStyles);
  const editorTabSize = useStore((s) => s.editorTabSize);
  const setEditorTabSize = useStore((s) => s.setEditorTabSize);
  const setListIndentGuides = useStore((s) => s.setListIndentGuides);
  const linkPopoverOnHover = useStore((s) => s.linkPopoverOnHover);
  const setLinkPopoverOnHover = useStore((s) => s.setLinkPopoverOnHover);
  const textReplacementsEnabled = useStore((s) => s.textReplacementsEnabled);
  const setTextReplacementsEnabled = useStore(
    (s) => s.setTextReplacementsEnabled,
  );
  const textReplacements = useStore((s) => s.textReplacements);
  const setTextReplacements = useStore((s) => s.setTextReplacements);
  const autoPairs = useStore((s) => s.autoPairs);
  const setAutoPairs = useStore((s) => s.setAutoPairs);
  const autoPairQuotesInProse = useStore((s) => s.autoPairQuotesInProse);
  const setAutoPairQuotesInProse = useStore((s) => s.setAutoPairQuotesInProse);
  const tabsEnabled = useStore((s) => s.tabsEnabled);
  const setTabsEnabled = useStore((s) => s.setTabsEnabled);
  const workflowsEnabled = useStore((s) => s.workflowsEnabled);
  const setWorkflowsEnabled = useStore((s) => s.setWorkflowsEnabled);
  const workflowEventTriggers = useStore((s) => s.workflowEventTriggers);
  const setWorkflowEventTriggers = useStore((s) => s.setWorkflowEventTriggers);
  const atlasEnabled = useStore((s) => s.atlasEnabled);
  const setAtlasEnabled = useStore((s) => s.setAtlasEnabled);
  const oneLineEnabled = useStore((s) => s.oneLineEnabled);
  const setOneLineEnabled = useStore((s) => s.setOneLineEnabled);
  const hiddenWorkflowPresets = useStore((s) => s.hiddenWorkflowPresets);
  const setHiddenWorkflowPresets = useStore((s) => s.setHiddenWorkflowPresets);
  const wrapTabs = useStore((s) => s.wrapTabs);
  const setWrapTabs = useStore((s) => s.setWrapTabs);
  const quickNoteDateTitle = useStore((s) => s.quickNoteDateTitle);
  const setQuickNoteDateTitle = useStore((s) => s.setQuickNoteDateTitle);
  const quickNoteTitlePrefix = useStore((s) => s.quickNoteTitlePrefix);
  const setQuickNoteTitlePrefix = useStore((s) => s.setQuickNoteTitlePrefix);
  const wordWrap = useStore((s) => s.wordWrap);
  const setWordWrap = useStore((s) => s.setWordWrap);
  const cursorBlink = useStore((s) => s.cursorBlink);
  const setCursorBlink = useStore((s) => s.setCursorBlink);
  const previewSmoothScroll = useStore((s) => s.previewSmoothScroll);
  const setPreviewSmoothScroll = useStore((s) => s.setPreviewSmoothScroll);
  const editorMaxWidth = useStore((s) => s.editorMaxWidth);
  const setEditorMaxWidth = useStore((s) => s.setEditorMaxWidth);
  const pdfEmbedInEditMode = useStore((s) => s.pdfEmbedInEditMode);
  const setPdfEmbedInEditMode = useStore((s) => s.setPdfEmbedInEditMode);
  const contentAlign = useStore((s) => s.contentAlign);
  const setContentAlign = useStore((s) => s.setContentAlign);
  const noteCoverPlacement = useStore((s) => s.noteCoverPlacement);
  const setNoteCoverPlacement = useStore((s) => s.setNoteCoverPlacement);
  const vault = useStore((s) => s.vault);
  const workspaceMode = useStore((s) => s.workspaceMode);
  const renameVault = useStore((s) => s.renameVault);
  const vaultDisplayName = useStore((s) => s.vaultSettings.displayName ?? "");
  const remoteWorkspaceInfo = useStore((s) => s.remoteWorkspaceInfo);
  // Share > ZenNotes is a macOS share extension inside the desktop app. A
  // self-hosted server keeps the setting from 2.79 (supportsSharesLocation);
  // an older one drops it on every save, so the row stays hidden there.
  const sharesLocationAvailable =
    appInfo.runtime === "desktop" &&
    zenBridge.platformSync() === "darwin" &&
    (workspaceMode !== "remote" ||
      remoteWorkspaceInfo?.capabilities?.supportsSharesLocation === true);
  const remoteWorkspaceProfiles = useStore((s) => s.remoteWorkspaceProfiles);
  const vaultSettings = useStore((s) => s.vaultSettings);
  const folders = useStore((s) => s.folders);
  // The `Specific folder` rows name a folder inside the primary notes area,
  // so their pickers offer exactly those (#1033).
  const primaryFolders = useMemo(
    () => primaryFolderChoices(folders, vaultSettings),
    [folders, vaultSettings],
  );
  const persistVaultSettings = useStore((s) => s.setVaultSettings);
  const openVaultPicker = useStore((s) => s.openVaultPicker);
  const connectRemoteWorkspace = useStore((s) => s.connectRemoteWorkspace);
  const connectRemoteWorkspaceProfile = useStore(
    (s) => s.connectRemoteWorkspaceProfile,
  );
  const changeRemoteWorkspaceVaultPath = useStore(
    (s) => s.changeRemoteWorkspaceVaultPath,
  );
  const disconnectRemoteWorkspace = useStore(
    (s) => s.disconnectRemoteWorkspace,
  );
  const saveRemoteWorkspaceProfile = useStore(
    (s) => s.saveRemoteWorkspaceProfile,
  );
  const refreshRemoteWorkspaceProfiles = useStore(
    (s) => s.refreshRemoteWorkspaceProfiles,
  );
  const deleteRemoteWorkspaceProfile = useStore(
    (s) => s.deleteRemoteWorkspaceProfile,
  );
  const openTodayDailyNote = useStore((s) => s.openTodayDailyNote);
  const openThisWeekWeeklyNote = useStore((s) => s.openThisWeekWeeklyNote);
  const openThisMonthMonthlyNote = useStore((s) => s.openThisMonthMonthlyNote);
  const autoCalendarPanel = useStore((s) => s.autoCalendarPanel);
  const setAutoCalendarPanel = useStore((s) => s.setAutoCalendarPanel);
  const calendarWeekStart = useStore((s) => s.calendarWeekStart);
  const setCalendarWeekStart = useStore((s) => s.setCalendarWeekStart);
  const calendarShowWeekNumbers = useStore((s) => s.calendarShowWeekNumbers);
  const setCalendarShowWeekNumbers = useStore(
    (s) => s.setCalendarShowWeekNumbers,
  );
  const customTemplates = useStore((s) => s.customTemplates);
  const deleteCustomTemplate = useStore((s) => s.deleteCustomTemplate);
  const hideBuiltinTemplates = useStore((s) => s.hideBuiltinTemplates);
  const setHideBuiltinTemplates = useStore((s) => s.setHideBuiltinTemplates);
  const allTemplates = useMemo(
    () =>
      mergeTemplates(
        hideBuiltinTemplates ? [] : BUILTIN_TEMPLATES,
        customTemplates,
      ),
    [customTemplates, hideBuiltinTemplates],
  );
  // A local vault's templates are a host feature (the desktop has a disk, the
  // web client asks its server); a remote vault's are the server's, advertised
  // since 2.46 (#723). The store keeps remoteWorkspaceInfo fresh across
  // connects and disconnects, so this re-renders with it.
  const supportsCustomTemplates =
    workspaceMode === "remote"
      ? remoteWorkspaceInfo?.capabilities?.supportsCustomTemplates === true
      : zenBridge.getCapabilities().supportsCustomTemplates === true;
  const oneLineRenamable = useStore(canRenameOneLine);
  // The template folder lives in vault.json (#1024). A self-hosted server
  // keeps it from 2.80 and an older one drops it on every settings save, so
  // the row stays hidden there; the web client asks its server the same way.
  const supportsTemplateFolder =
    workspaceMode === "remote"
      ? remoteWorkspaceInfo?.capabilities?.supportsTemplateFolder === true
      : zenBridge.getCapabilities().supportsTemplateFolder !== false;
  // A template-folder template is an ordinary note: it is edited in the
  // editor, not in the template editor, which writes to .zennotes/templates.
  const openTemplateNote = (template: NoteTemplate): void => {
    if (!template.sourcePath) return;
    setSettingsOpen(false);
    void selectNote(template.sourcePath);
  };
  const supportsCustomCodeLanguages =
    !!zenBridge.getCapabilities().supportsCustomCodeLanguages;
  // Undo history between launches needs somewhere machine-local that is not
  // the vault, which only the desktop app has. (#793)
  const supportsUndoFile = !!zenBridge.getCapabilities().supportsUndoFile;
  // Reminders fire from the desktop app's main process, the only host that
  // takes the schedule (the same check as task-reminders-runtime), so the
  // phones and the web app leave out a setting that would do nothing there.
  const supportsTaskReminders = !!window.zen.setTaskReminders;
  const [templateEditor, setTemplateEditor] = useState<{
    initialRaw?: string;
    sourcePath?: string;
  } | null>(null);
  const openTemplateEditor = async (template: NoteTemplate): Promise<void> => {
    if (!template.sourcePath) return;
    try {
      const raw = await window.zen.readTemplate(template.sourcePath);
      setTemplateEditor({ initialRaw: raw, sourcePath: template.sourcePath });
    } catch (err) {
      console.error("readTemplate failed", err);
    }
  };
  // Editing a built-in forks it into an editable custom file (carrying the
  // built-in's id), which then shadows the built-in everywhere.
  const editBuiltinTemplate = (template: NoteTemplate): void => {
    setTemplateEditor({
      initialRaw: composeTemplateFile({
        name: template.name,
        description: template.description,
        category: template.category,
        titleTemplate: template.titleTemplate,
        targetFolder: template.targetFolder,
        targetSubpath: template.targetSubpath,
        builtinId: template.id,
        body: template.body,
      }),
    });
  };
  const removeTemplate = async (template: NoteTemplate): Promise<void> => {
    if (!template.sourcePath) return;
    const isOverride = !!template.builtinId;
    const confirmed = await confirmApp({
      title: isOverride
        ? `Reset “${template.name}” to the built-in?`
        : `Delete template “${template.name}”?`,
      description: isOverride
        ? "This removes your customizations and restores the built-in template."
        : "This removes the template file. Notes already created from it are unaffected.",
      confirmLabel: isOverride ? "Reset" : "Delete",
      danger: true,
    });
    if (!confirmed) return;
    await deleteCustomTemplate(template.sourcePath);
  };
  const toggleBuiltinTemplates = async (): Promise<void> => {
    if (hideBuiltinTemplates) {
      setHideBuiltinTemplates(false);
      return;
    }
    const confirmed = await confirmApp({
      title: "Remove all built-in templates?",
      description:
        "The shipped templates will be hidden from the picker and palette. Your custom templates are unaffected, and you can restore the built-ins anytime.",
      confirmLabel: "Remove",
      danger: true,
    });
    if (!confirmed) return;
    setHideBuiltinTemplates(true);
  };
  const themeId = useStore((s) => s.themeId);
  const themeFamily = useStore((s) => s.themeFamily);
  const themeMode = useStore((s) => s.themeMode);
  const setTheme = useStore((s) => s.setTheme);
  const customThemes = useStore((s) => s.customThemes);
  const overrides = useStore((s) => s.overrides);
  const enabledOverrides = useStore((s) => s.enabledOverrides);
  const setOverrideEnabled = useStore((s) => s.setOverrideEnabled);
  const themeTweaks = useStore((s) => s.themeTweaks);
  const setThemeTweak = useStore((s) => s.setThemeTweak);
  const resetThemeTweaks = useStore((s) => s.resetThemeTweaks);
  const editorFontSize = useStore((s) => s.editorFontSize);
  const setEditorFontSize = useStore((s) => s.setEditorFontSize);
  const editorLineHeight = useStore((s) => s.editorLineHeight);
  const setEditorLineHeight = useStore((s) => s.setEditorLineHeight);
  const editorScrollOff = useStore((s) => s.editorScrollOff);
  const setEditorScrollOff = useStore((s) => s.setEditorScrollOff);
  const timeFormat = useStore((s) => s.timeFormat);
  const setTimeFormat = useStore((s) => s.setTimeFormat);
  const previewMaxWidth = useStore((s) => s.previewMaxWidth);
  const setPreviewMaxWidth = useStore((s) => s.setPreviewMaxWidth);
  const lineNumberMode = useStore((s) => s.lineNumberMode);
  const setLineNumberMode = useStore((s) => s.setLineNumberMode);
  const viewSettingsScope = useStore((s) => s.viewSettingsScope);
  const setViewSettingsScope = useStore((s) => s.setViewSettingsScope);
  const lineNumberPosition = useStore((s) => s.lineNumberPosition);
  const setLineNumberPosition = useStore((s) => s.setLineNumberPosition);
  const interfaceFont = useStore((s) => s.interfaceFont);
  const setInterfaceFont = useStore((s) => s.setInterfaceFont);
  const textFont = useStore((s) => s.textFont);
  const setTextFont = useStore((s) => s.setTextFont);
  const monoFont = useStore((s) => s.monoFont);
  const setMonoFont = useStore((s) => s.setMonoFont);
  const systemFolderLabels = useStore((s) => s.systemFolderLabels);
  const setSystemFolderLabel = useStore((s) => s.setSystemFolderLabel);
  const darkSidebar = useStore((s) => s.darkSidebar);
  const interfaceStyle = useStore((s) => s.interfaceStyle);
  const setInterfaceStyle = useStore((s) => s.setInterfaceStyle);
  const showQuickAccess = useStore((s) => s.showQuickAccess);
  const setShowQuickAccess = useStore((s) => s.setShowQuickAccess);
  const showHomeGreeting = useStore((s) => s.showHomeGreeting);
  const setShowHomeGreeting = useStore((s) => s.setShowHomeGreeting);
  // The phones have a layout of their own, so there is nothing to choose there.
  const offersMinimal = minimalInterfaceOn("minimal", zenBridge.platformSync());
  const minimalInterface = offersMinimal && interfaceStyle === "minimal";
  const showWindowTitleBar = useStore((s) => s.showWindowTitleBar);
  const keepRunningInTray = useTrayStore((s) => s.keepRunningInTray);
  const setShowWindowTitleBar = useStore((s) => s.setShowWindowTitleBar);
  const showStatusBar = useStore((s) => s.showStatusBar);
  const setShowStatusBar = useStore((s) => s.setShowStatusBar);
  const setDarkSidebar = useStore((s) => s.setDarkSidebar);
  const showSidebarChevrons = useStore((s) => s.showSidebarChevrons);
  const setShowSidebarChevrons = useStore((s) => s.setShowSidebarChevrons);
  const nestedTags = useStore((s) => s.nestedTags);
  const setNestedTags = useStore((s) => s.setNestedTags);
  const pdfExportUseTheme = useStore((s) => s.pdfExportUseTheme);
  const setPdfExportUseTheme = useStore((s) => s.setPdfExportUseTheme);
  const pdfExportFontSize = useStore((s) => s.pdfExportFontSize);
  const setPdfExportFontSize = useStore((s) => s.setPdfExportFontSize);
  const [editingRemoteProfile, setEditingRemoteProfile] = useState<{
    mode: "create" | "edit";
    value?: RemoteWorkspaceProfileInput;
    hasStoredCredential?: boolean;
    storedHeaderNames?: string[];
  } | null>(null);

  // Lazy-load the system font list on mount. Retried on every mount
  // when the list comes back empty (IPC failure / no fonts yet).
  const [systemFonts, setSystemFonts] = useState<string[]>([]);
  // Why a folder-path edit was refused, per folder. Cleared as soon as the same
  // row accepts a value (#533).
  const [folderPathIssues, setFolderPathIssues] = useState<
    Partial<Record<NoteFolder, string | null>>
  >({});
  const [vaultTextSearchCapabilities, setVaultTextSearchCapabilities] =
    useState<VaultTextSearchCapabilities | null>(null);
  const searchToolPaths = useMemo<VaultTextSearchToolPaths>(
    () => ({
      ripgrepPath: ripgrepBinaryPath,
      fzfPath: fzfBinaryPath,
    }),
    [fzfBinaryPath, ripgrepBinaryPath],
  );
  useEffect(() => {
    let cancelled = false;
    void listSystemFonts().then((fonts) => {
      if (!cancelled) setSystemFonts(fonts);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (typeof window.zen.getVaultTextSearchCapabilities !== "function") {
      setVaultTextSearchCapabilities({ ripgrep: false, fzf: false });
      return () => {
        cancelled = true;
      };
    }
    void window.zen.getVaultTextSearchCapabilities(searchToolPaths).then(
      (capabilities) => {
        if (!cancelled) setVaultTextSearchCapabilities(capabilities);
      },
      () => {
        if (!cancelled)
          setVaultTextSearchCapabilities({ ripgrep: false, fzf: false });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [searchToolPaths]);

  // A window on an offline copy (#1108) is a local window, and still on its
  // remote: the row says Offline copy where an online one says Connected.
  const currentRemoteProfileId =
    workspaceMode === "remote"
      ? (remoteWorkspaceInfo?.profileId ?? null)
      : (vault?.mirrorOf?.profileId ?? null);

  const openCreateRemoteProfile = useCallback(() => {
    setEditingRemoteProfile({
      mode: "create",
      value: {
        name: "",
        baseUrl: remoteWorkspaceInfo?.baseUrl ?? "http://localhost:7878",
        authToken: null,
        vaultPath: workspaceMode === "remote" ? (vault?.root ?? null) : null,
      },
      hasStoredCredential: false,
    });
  }, [remoteWorkspaceInfo?.baseUrl, vault?.root, workspaceMode]);

  const openEditRemoteProfile = useCallback(
    async ({ id }: RemoteWorkspaceProfile) => {
      // Read again: connecting can have moved the server to its https address,
      // and saving the dialog would put the old one back.
      const profile = (await refreshRemoteWorkspaceProfiles()).find((entry) => entry.id === id);
      if (!profile) return;
      setEditingRemoteProfile({
        mode: "edit",
        value: {
          id: profile.id,
          name: profile.name,
          baseUrl: profile.baseUrl,
          vaultPath: profile.vaultPath,
        },
        hasStoredCredential: profile.hasCredential,
        storedHeaderNames: profile.headerNames ?? [],
      });
    },
    [refreshRemoteWorkspaceProfiles],
  );

  const submitRemoteProfile = useCallback(
    async (input: RemoteWorkspaceProfileInput) => {
      await saveRemoteWorkspaceProfile(input);
      setEditingRemoteProfile(null);
    },
    [saveRemoteWorkspaceProfile],
  );

  const removeRemoteProfile = useCallback(
    async (profile: RemoteWorkspaceProfile) => {
      const confirmed = await confirmApp({
        title: `Remove “${profile.name}”?`,
        description:
          "This only removes the saved connection from ZenNotes. It does not delete anything on the server.",
        confirmLabel: "Remove",
        danger: true,
      });
      if (!confirmed) return;
      // Its offline copy goes with it (#1108), and changes that have not
      // reached the server are asked about first.
      const bridge = getZenBridge();
      if (bridge.getRemoteOfflineCopy && bridge.setRemoteOfflineCopy) {
        const copy = await bridge.getRemoteOfflineCopy(profile.id).catch(() => null);
        if (copy?.enabled) {
          if (!(await confirmRemoveOfflineCopy(copy, profile.name))) return;
          await bridge.setRemoteOfflineCopy(profile.id, false, { discardUnsynced: true });
        }
      }
      await deleteRemoteWorkspaceProfile(profile.id);
    },
    [deleteRemoteWorkspaceProfile],
  );

  // Family list — Apple is the default, followed by the other families.
  const familyOptions = useMemo<{ id: ThemeFamily; label: string }[]>(
    () => [
      { id: "apple", label: "Apple" },
      { id: "sage", label: "Sage" },
      { id: "gruvbox", label: "Gruvbox Material" },
      { id: "catppuccin", label: "Catppuccin" },
      { id: "github", label: "GitHub" },
      { id: "solarized", label: "Solarized" },
      { id: "one", label: "One" },
      { id: "nord", label: "Nord" },
      { id: "tokyo-night", label: "Tokyo Night" },
      { id: "kanagawa", label: "Kanagawa" },
      { id: "black-metal", label: "Black Metal" },
      { id: "rose-pine", label: "Rosé Pine" },
    ],
    [],
  );

  // Variants to show in the variant picker.
  //  - Gruvbox ships paired light/dark variants per contrast level, so
  //    we scope to the effective mode (hard+light / hard+dark / …).
  //  - Apple has only two variants (light / dark), which the Mode
  //    selector already handles — the variant picker stays hidden.
  //  - Catppuccin and GitHub each ship variants that ARE the theme
  //    choice (Latte, Frappé, Macchiato, Mocha / Dark, Dark Dimmed,
  //    Dark HC, Light, Light HC, …). Show them all regardless of mode
  //    so users can pick any variant and have the mode auto-align.
  // Track `prefers-color-scheme` so the picker reflects what the user
  // actually sees while in Auto mode. Without this, the contrast row
  // falls back to whatever mode the *stored* themeId belongs to — which
  // can drift away from the rendered theme (resolveAuto picks based on
  // family + system) and makes clicking a contrast variant feel like
  // it's flipping the whole theme to the wrong mode.
  const [prefersDark, setPrefersDark] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
      : false,
  );
  useEffect(() => {
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent): void =>
      setPrefersDark(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  /** What mode the app is *actually rendering* right now. */
  const effectiveMode: "light" | "dark" = useMemo(() => {
    if (themeMode === "auto") return prefersDark ? "dark" : "light";
    return themeMode;
  }, [themeMode, prefersDark]);

  /** Variant id to compare against when highlighting selection. In Auto
   *  mode this is whatever `resolveAuto` produced, since the stored
   *  themeId may not match what's painted on screen. */
  const renderedThemeId = useMemo(
    () =>
      themeMode === "auto"
        ? resolveAuto(themeFamily, prefersDark, themeId)
        : themeId,
    [themeId, themeFamily, themeMode, prefersDark],
  );

  const visibleVariants = useMemo(() => {
    if (themeFamily === "gruvbox") {
      return THEMES.filter(
        (t) => t.family === "gruvbox" && t.mode === effectiveMode,
      );
    }
    // Families with only a light/dark pair don't need a variant picker —
    // the Mode selector above already handles the toggle.
    const simpleFamilies: ThemeFamily[] = [
      "apple",
      "sage",
      "solarized",
      "one",
      "nord",
      "tokyo-night",
      "black-metal",
    ];
    if (simpleFamilies.includes(themeFamily)) return [];
    return THEMES.filter((t) => t.family === themeFamily);
  }, [themeFamily, effectiveMode]);

  const pickFamily = (family: ThemeFamily): void => {
    // Custom themes have their own picker section.
    if (family === "custom") return;
    // `resolveAuto` is the single source of truth for a family's default variant
    // (it also carries the current variant across modes), so every built-in
    // family resolves here automatically — no separate map to keep in sync.
    setTheme({
      id: resolveAuto(family, effectiveMode === "dark", themeId),
      family,
      mode: themeMode,
    });
  };

  const pickMode = (mode: ThemeMode): void => {
    if (mode === "auto") {
      setTheme({ id: themeId, family: themeFamily, mode: "auto" });
      return;
    }
    // A custom theme keeps its single id (`custom-<slug>`) and just changes the
    // mode — clamped to what the theme supports (a dark-only theme ignores a
    // "light" pick). Built-in families fall through to the variant logic below.
    if (themeFamily === "custom") {
      const slug = customThemeSlugFromId(themeId);
      const theme = slug ? customThemes.find((t) => t.slug === slug) : null;
      if (theme && customThemeSupportsMode(theme, mode)) {
        setTheme({ id: `custom-${theme.slug}`, family: "custom", mode });
      }
      return;
    }
    // Flip to the mode-equivalent variant in the same family. For
    // Gruvbox we also try to preserve the user's chosen contrast.
    const currentVariant = THEMES.find((t) => t.id === themeId)?.variant;
    const candidate =
      THEMES.find(
        (t) =>
          t.family === themeFamily &&
          t.mode === mode &&
          t.variant === currentVariant,
      ) ?? THEMES.find((t) => t.family === themeFamily && t.mode === mode);
    if (candidate) setTheme({ id: candidate.id, family: themeFamily, mode });
  };

  const pickVariant = (id: string): void => {
    const t = THEMES.find((x) => x.id === id);
    if (!t) return;
    // Preserve the user's mode toggle. In Auto we keep the mode auto and
    // store the picked variant — `resolveAuto` will carry the variant
    // forward when the system flips light/dark. In an explicit mode the
    // variant's native mode already matches because the picker filtered
    // by `effectiveMode`.
    const nextMode: ThemeMode = themeMode === "auto" ? "auto" : t.mode;
    setTheme({ id: t.id, family: t.family, mode: nextMode });
  };

  const pickCustomTheme = (theme: CustomTheme): void => {
    if (theme.error) return;
    // A both-mode theme follows the global light/dark/auto toggle; a single-mode
    // theme pins its one mode.
    const mode: ThemeMode = theme.modes === "both" ? themeMode : theme.modes;
    setTheme({ id: `custom-${theme.slug}`, family: "custom", mode });
  };

  const revealThemesFolder = (): void => {
    void window.zen.revealCustomThemesDir?.();
  };

  const revealCustomTheme = (theme: CustomTheme): void => {
    void window.zen.revealCustomThemesDir?.(theme.slug);
  };

  const removeCustomTheme = async (theme: CustomTheme): Promise<void> => {
    const ok = await confirmApp({
      title: `Remove “${theme.name}”?`,
      description: `This deletes the “${theme.slug}” folder from your themes folder. You can add it back any time.`,
      confirmLabel: "Remove",
      danger: true,
    });
    if (!ok) return;
    // If the theme being removed is the active one, step back to a built-in
    // first so the UI doesn't fall through to the default theme mid-delete.
    if (customThemeSlugFromId(themeId) === theme.slug) {
      setTheme({
        id: effectiveMode === "dark" ? "apple-dark" : "apple-light",
        family: "apple",
        mode: themeMode,
      });
    }
    await window.zen.deleteCustomTheme?.(theme.slug);
    refreshCustomThemes();
  };

  const createTheme = async (): Promise<void> => {
    const name = await promptApp({
      title: "New theme",
      description:
        "Creates a folder with a manifest.json and theme.css you can edit.",
      placeholder: "My Theme",
      initialValue: "My Theme",
      okLabel: "Create",
    });
    if (name === null) return;
    const slug = await window.zen.createCustomTheme?.({
      name: name.trim() || "My Theme",
    });
    if (slug) {
      refreshCustomThemes();
      void window.zen.revealCustomThemesDir?.(slug);
    }
  };

  // Keep the swatches showing the *active theme's* colors: re-read each token
  // whenever the applied theme changes (data-theme / data-theme-mode flip on
  // <html>), via an observer so it's robust to React effect ordering.
  const [themeColors, setThemeColors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const read = (): void => {
      const next: Record<string, string> = {};
      for (const t of TWEAKABLE_TOKENS) {
        if ((t.kind ?? "color") === "color")
          next[t.token] = rgbVarToHex(t.token);
      }
      setThemeColors(next);
    };
    read();
    const obs = new MutationObserver(read);
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-theme-mode"],
    });
    return () => obs.disconnect();
  }, []);

  const copyTweaksCss = (): void => {
    void navigator.clipboard
      ?.writeText(buildTweaksCss(themeTweaks))
      .catch(() => {});
  };

  const renderTweak = (t: TweakableToken) => {
    const tweaked = themeTweaks[t.slug] != null;
    const resetBtn = tweaked ? (
      <button
        type="button"
        onClick={() => setThemeTweak(t.slug, null)}
        title={`Reset ${t.label}`}
        className="shrink-0 text-ink-400 transition-colors hover:text-ink-800"
      >
        ↺
      </button>
    ) : null;

    if (t.kind === "preset") {
      const current = themeTweaks[t.slug] ?? "default";
      return (
        <div
          key={t.slug}
          className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-700"
        >
          <span className="w-32 shrink-0 truncate">{t.label}</span>
          <div className="inline-flex max-w-full flex-wrap rounded-xl border border-paper-300/70 bg-paper-100/75 p-1">
            {(t.options ?? []).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() =>
                  setThemeTweak(
                    t.slug,
                    opt.value === "default" ? null : opt.value,
                  )
                }
                className={[
                  "rounded-lg px-3 py-1 text-xs transition-colors",
                  current === opt.value
                    ? "bg-paper-50 text-ink-900 shadow-sm"
                    : "text-ink-600 hover:text-ink-900",
                ].join(" ")}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      );
    }

    return (
      <label
        key={t.slug}
        className="flex items-center gap-2 text-xs text-ink-700"
      >
        <input
          type="color"
          value={themeTweaks[t.slug] ?? themeColors[t.token] ?? "#000000"}
          onInput={(e) =>
            setThemeTweak(t.slug, (e.target as HTMLInputElement).value)
          }
          aria-label={`${t.label} color`}
          className="h-7 w-9 shrink-0 cursor-pointer rounded-md border border-paper-300/70 bg-transparent p-0"
        />
        <span className="flex-1 truncate">{t.label}</span>
        {resetBtn}
      </label>
    );
  };

  const openDevTools = (): void => {
    void window.zen.toggleDevTools?.();
  };

  const revealOverridesFolder = (): void => {
    void window.zen.revealOverridesDir?.();
  };

  const revealOverride = (override: Override): void => {
    void window.zen.revealOverridesDir?.(override.name);
  };

  const removeOverride = async (override: Override): Promise<void> => {
    const ok = await confirmApp({
      title: `Remove “${override.name}”?`,
      description: `This deletes ${override.name} from your overrides folder. You can add it back any time.`,
      confirmLabel: "Remove",
      danger: true,
    });
    if (!ok) return;
    await window.zen.deleteOverride?.(override.name);
    refreshOverrides();
  };

  const ref = useRef<HTMLDivElement | null>(null);
  const navSearchRef = useRef<HTMLInputElement | null>(null);
  const [initialSettingsTarget] = useState(consumeSettingsTarget);
  // A Cloud surface (Review or Set up on the Cloud status, Space r, the
  // palette) sends the person to This vault, which the Cloud page draws only
  // once its account and link have loaded. This vault takes the keyboard
  // then, once: coming back to the page later opens it at its top like any
  // other page.
  const opensOnCloudVault =
    supportsCloudSync && initialSettingsTarget === "cloud";
  const [cloudVaultReveal, setCloudVaultReveal] = useState(opensOnCloudVault);
  // The cover picker's Unsplash tab sends the person here to paste a key, so
  // the keyboard lands in the field itself rather than the settings search.
  const opensOnUnsplashKey =
    initialSettingsTarget === "unsplash" && unsplashKeySupported();
  const unsplashKeyInputRef = useRef<HTMLInputElement>(null);
  const settleCloudVaultReveal = useCallback(() => setCloudVaultReveal(false), []);
  // Settings draws its own backdrop and panel, so it never got the focus
  // handling the shared Modal shell gives every other dialog: the keyboard
  // stayed on the editor underneath and typing edited the note behind the
  // open window. Opening lands on the settings search, the first thing a
  // keyboard user reaches for. On a touch device a focused input would raise
  // the on-screen keyboard over the panel, and opened for This vault the
  // search is not what was asked for, so the panel holds focus instead.
  useDialogFocus(
    ref,
    isTouchPrimaryDevice() || opensOnCloudVault
      ? ref
      : opensOnUnsplashKey
        ? unsplashKeyInputRef
        : navSearchRef,
  );
  const settingsSearchHighlightTimerRef = useRef<number | null>(null);
  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>(
    () =>
      initialSettingsTarget === "external-links"
        ? "editor"
        : initialSettingsTarget === "periodic-notes"
          ? "vault"
          : initialSettingsTarget === "unsplash"
            ? "typography"
            : initialSettingsTarget === "connectors"
              ? "mcp"
              : initialSettingsTarget ?? "appearance",
  );
  // Per-category active sub-tab (dense categories split their content into sub-tabs).
  const [activeSubTabByCategory, setActiveSubTabByCategory] = useState<
    Partial<Record<SettingsCategoryId, string>>
  >(() =>
    initialSettingsTarget === "external-links"
      ? { editor: "links" }
      : initialSettingsTarget === "periodic-notes"
        ? { vault: "periodic" }
        : {},
  );
  const [activeSearchResultId, setActiveSearchResultId] = useState<
    string | null
  >(null);
  const [navQuery, setNavQuery] = useState("");
  const availableVaultTextSearchTools = [
    vaultTextSearchCapabilities?.ripgrep ? "ripgrep" : null,
    vaultTextSearchCapabilities?.fzf ? "fzf" : null,
  ].filter((value): value is string => !!value);
  const resolvedVaultTextSearchBackend = useMemo(
    () =>
      resolveVaultTextSearchBackend(
        vaultTextSearchBackend,
        vaultTextSearchCapabilities,
      ),
    [vaultTextSearchBackend, vaultTextSearchCapabilities],
  );
  const resolvedVaultTextSearchMessage = useMemo(() => {
    if (!vaultTextSearchCapabilities)
      return "Checking configured search tools…";
    if (vaultTextSearchBackend === "builtin") {
      return "Current runtime backend: Built-in, by explicit choice.";
    }
    if (vaultTextSearchBackend === "ripgrep") {
      return vaultTextSearchCapabilities.ripgrep
        ? "Current runtime backend: ripgrep."
        : "Current runtime backend: Built-in fallback, because ripgrep is not available from the configured path or PATH.";
    }
    if (vaultTextSearchBackend === "fzf") {
      return vaultTextSearchCapabilities.fzf
        ? "Current runtime backend: fzf."
        : "Current runtime backend: Built-in fallback, because fzf is not available from the configured path or PATH.";
    }
    if (vaultTextSearchCapabilities.fzf) {
      return "Current runtime backend: fzf, selected automatically.";
    }
    if (vaultTextSearchCapabilities.ripgrep) {
      return "Current runtime backend: ripgrep, selected automatically.";
    }
    return "Current runtime backend: Built-in, because no external search tool is available.";
  }, [vaultTextSearchBackend, vaultTextSearchCapabilities]);

  // Dismiss Settings and hand keyboard focus back to the editor so vim motions
  // and typing work immediately, matching how the palette modals close. Used by
  // the explicit dismiss actions (Esc, backdrop, Done) — not the "learn how"
  // link, which navigates to the Help view and manages its own focus. (#415)
  const closeSettings = useCallback((): void => {
    setSettingsOpen(false);
    focusEditorNormalMode();
  }, [setSettingsOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // Don't close Settings on Esc while a nested editor/modal is open —
      // that would discard in-progress work (e.g. a template draft). Those
      // modals handle Esc themselves (Vim normal mode, etc.).
      if (e.key === "Escape" && !templateEditor && !editingRemoteProfile) {
        closeSettings();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeSettings, templateEditor, editingRemoteProfile]);

  useEffect(() => {
    return () => {
      if (settingsSearchHighlightTimerRef.current != null) {
        window.clearTimeout(settingsSearchHighlightTimerRef.current);
      }
    };
  }, []);

  const jumpToSettingsSearchTarget = useCallback((targetId: string): void => {
    if (settingsSearchHighlightTimerRef.current != null) {
      window.clearTimeout(settingsSearchHighlightTimerRef.current);
      settingsSearchHighlightTimerRef.current = null;
    }

    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const root = ref.current;
        if (!root) return;

        const target = findSettingsSearchTarget(root, targetId);
        if (!target) return;

        clearSettingsSearchHighlights(root);
        target.dataset.settingsSearchHighlight = "true";
        target.scrollIntoView({ block: "center", behavior: "smooth" });

        settingsSearchHighlightTimerRef.current = window.setTimeout(() => {
          delete target.dataset.settingsSearchHighlight;
          settingsSearchHighlightTimerRef.current = null;
        }, 2000);
      });
    });
  }, []);

  useEffect(() => {
    if (opensOnUnsplashKey) jumpToSettingsSearchTarget("unsplash-access-key");
    // Once, for the page another surface asked for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const leaderKeyHintsTargetId = vimMode ? "leader-key-hints" : "vim-mode";
  const wrappedLineMotionsTargetId = vimMode
    ? "wrapped-line-motions"
    : "vim-mode";
  const vimYankToClipboardTargetId = vimMode
    ? "vim-yank-to-clipboard"
    : "vim-mode";
  const vimBlockImeTargetId = vimMode
    ? "vim-block-ime-in-normal-mode"
    : "vim-mode";
  const leaderHintBehaviorTargetId =
    vimMode && whichKeyHints ? "leader-hint-behavior" : leaderKeyHintsTargetId;
  const leaderHintDurationTargetId =
    vimMode && whichKeyHints && whichKeyHintMode === "timed"
      ? "leader-hint-duration"
      : leaderHintBehaviorTargetId;
  const dailyNotesTasksDueTargetId = vaultSettings.dailyNotes.enabled
    ? "daily-notes-tasks-due-on-date"
    : "enable-daily-notes";
  const dailyNotesRolloverTargetId = vaultSettings.dailyNotes.enabled
    ? "daily-notes-rollover"
    : "enable-daily-notes";

  const categories: SettingsCategory[] = [
    {
      id: "appearance",
      title: "Appearance",
      description: "Theme family, mode, and chrome surface styling.",
      keywords: ["theme", "mode", "variant", "dark sidebar", "surface", "look"],
      searchItems: [
        {
          id: "theme-family",
          title: "Theme family",
          description: "Pick the visual system ZenNotes uses across the app.",
          keywords: [
            "theme",
            "family",
            "apple",
            "sage",
            "gruvbox",
            "catppuccin",
            "github",
            "solarized",
            "nord",
            "tokyo night",
          ],
        },
        {
          id: "theme-mode",
          title: "Theme mode",
          description: "Choose light, dark, or automatic theme mode.",
          keywords: ["light", "dark", "auto", "mode"],
        },
        {
          id: "theme-variant",
          title: "Theme variant",
          description: "Choose a family-specific contrast, flavor, or variant.",
          keywords: ["variant", "contrast", "flavor"],
          available: visibleVariants.length > 1,
        },
        {
          id: "interface-style",
          title: "Interface",
          available: offersMinimal,
          description: "Minimal gives the title bar, status bar and sidebar footer back to your notes.",
          keywords: ["layout", "minimal", "default", "quiet", "clean", "simple", "chrome", "bars", "space", "distraction"],
        },
        {
          id: "quick-access",
          title: "Quick access",
          description: "Show Tasks, Atlas and Quick Notes in the sidebar.",
          keywords: ["sidebar", "section", "workflows", "one line a day", "daily notes", "hide", "minimal", "clean"],
        },
        {
          id: "home-greeting",
          title: "Home greeting",
          description: "Show the greeting and date when no note is open.",
          keywords: ["good morning", "good afternoon", "good evening", "welcome", "empty screen", "hide", "minimal", "clean"],
        },
        {
          id: "dark-sidebar",
          title: "Dark sidebar",
          description:
            "Tint the sidebar one step darker than the canvas so the chrome reads as a separate surface.",
        },
        {
          id: "window-title-bar",
          title: appInfo.runtime !== "desktop" ? "Title bar" : minimalInterface ? "Window buttons" : "Window title bar",
          available: appInfo.runtime === "desktop" || !minimalInterface,
          description:
            minimalInterface
              ? "Show the window's close, minimize and zoom buttons."
              : appInfo.runtime === "desktop"
              ? "Show the main window title and controls, or hide them to reclaim vertical space."
              : "Show the bar with the open note's title, or hide it to reclaim vertical space.",
          keywords: ["decorations", "frameless", "traffic lights", "tiling", "hyprland", "linux", "header"],
        },
        {
          id: "status-bar",
          title: "Status bar",
          available: !minimalInterface,
          description:
            "Show the bar along the bottom with Cloud sync status and the note's backlinks, words and position. Turned off, it still appears while Cloud needs you.",
          keywords: [
            "status bar",
            "footer",
            "bottom bar",
            "cloud",
            "sync",
            "cloud connected",
            "set up",
            "word count",
            "backlinks",
            "cursor position",
            "hide",
          ],
        },
        {
          id: "keep-running-in-tray",
          title: "Keep running in the tray",
          description:
            "Closing the last window hides it to the tray, so Cloud sync and the Quick capture hotkey keep working.",
          keywords: ["tray", "system tray", "menu bar", "background", "close", "quit", "minimize", "hide", "tiling", "waybar"],
          available: appInfo.runtime === "desktop",
        },
        {
          id: "sidebar-arrows",
          title: "Sidebar arrows",
          description:
            "Show disclosure arrows for collapsible folders and sidebar sections.",
          keywords: ["chevrons", "disclosure"],
        },
        {
          id: "nested-tags",
          title: "Nested tags (tree view)",
          description:
            "Show /-separated tags as a collapsible tree in the sidebar and Tags view instead of a flat list.",
          keywords: ["hierarchical", "tree", "tags", "nested", "hierarchy"],
        },
        {
          id: "pdf-export-use-theme",
          title: "Use theme for PDF export",
          description:
            "Export PDFs in your current theme, snippets, and color tweaks, or in a clean light theme for printing.",
          keywords: [
            "pdf",
            "export pdf",
            "pdf theme",
            "dark pdf",
            "print",
            "paper",
          ],
        },
        {
          id: "pdf-export-font-size",
          title: "Separate PDF font size",
          description: "Give PDF exports their own text size instead of the editor's.",
          keywords: ["pdf", "export pdf", "pdf font", "font size", "text size", "print"],
        },
      ],
      content: (
        <div className="space-y-6">
          <Section
            title="Theme"
            description="Pick the visual system ZenNotes uses across the app."
          >
            <div className="flex flex-col gap-5 px-5 py-5">
              <div {...settingsSearchTargetProps("theme-family")}>
                <div className="mb-2 text-xs font-medium uppercase tracking-[0.18em] text-ink-500">
                  Family
                </div>
                <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
                  {familyOptions.map((f) => (
                    <button
                      key={f.id}
                      onClick={() => pickFamily(f.id)}
                      className={[
                        "rounded-xl border px-3 py-2.5 text-left text-sm transition-colors",
                        themeFamily === f.id
                          ? "border-accent/45 bg-accent/10 text-ink-900"
                          : "border-paper-300/70 bg-paper-100/70 text-ink-700 hover:bg-paper-200/80",
                      ].join(" ")}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div {...settingsSearchTargetProps("theme-mode")}>
                <div className="mb-2 text-xs font-medium uppercase tracking-[0.18em] text-ink-500">
                  Mode
                </div>
                <div className="inline-flex rounded-xl border border-paper-300/70 bg-paper-100/75 p-1">
                  {(["light", "dark", "auto"] as ThemeMode[]).map((m) => (
                    <button
                      key={m}
                      onClick={() => pickMode(m)}
                      className={[
                        "rounded-lg px-3 py-1.5 text-xs capitalize transition-colors",
                        themeMode === m
                          ? "bg-paper-50 text-ink-900 shadow-sm"
                          : "text-ink-600 hover:text-ink-900",
                      ].join(" ")}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              {visibleVariants.length > 1 && (
                <div {...settingsSearchTargetProps("theme-variant")}>
                  <div className="mb-2 text-xs font-medium uppercase tracking-[0.18em] text-ink-500">
                    {themeFamily === "gruvbox"
                      ? "Contrast"
                      : themeFamily === "catppuccin"
                        ? "Flavor"
                        : "Variant"}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {visibleVariants.map((v) => (
                      <button
                        key={v.id}
                        onClick={() => pickVariant(v.id)}
                        className={[
                          "rounded-xl border px-3 py-1.5 text-xs transition-colors",
                          renderedThemeId === v.id
                            ? "border-accent/45 bg-accent/10 text-ink-900"
                            : "border-paper-300/70 bg-paper-100/70 text-ink-700 hover:bg-paper-200/80",
                        ].join(" ")}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="text-xs font-medium uppercase tracking-[0.18em] text-ink-500">
                    Custom
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => void createTheme()}
                      className="text-xs text-ink-500 transition-colors hover:text-ink-800"
                    >
                      New theme
                    </button>
                    <button
                      onClick={revealThemesFolder}
                      className="text-xs text-ink-500 transition-colors hover:text-ink-800"
                    >
                      Open themes folder
                    </button>
                  </div>
                </div>
                {customThemes.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-paper-300/70 px-3 py-3 text-xs leading-5 text-ink-500">
                    Create a theme, or drop a folder with a{" "}
                    <span className="font-mono text-ink-700">
                      manifest.json
                    </span>{" "}
                    + <span className="font-mono text-ink-700">theme.css</span>{" "}
                    into your themes folder. Start from the bundled{" "}
                    <span className="text-ink-700">Soft Paper</span> example or
                    its <span className="font-mono text-ink-700">README</span>.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
                    {customThemes.map((theme) => {
                      const isActive =
                        !theme.error &&
                        customThemeSlugFromId(themeId) === theme.slug;
                      const swatchLight = theme.preview?.light ?? "#d8d8dc";
                      const swatchDark = theme.preview?.dark ?? "#3a3a3c";
                      const left =
                        theme.modes === "dark" ? swatchDark : swatchLight;
                      const right =
                        theme.modes === "light" ? swatchLight : swatchDark;
                      return (
                        <div key={theme.slug} className="group relative">
                          {theme.error ? (
                            <div
                              className="rounded-xl border border-danger/40 bg-danger/5 px-3 py-2.5 pr-16 text-left"
                              title={theme.error}
                            >
                              <div className="truncate text-sm text-ink-800">
                                {theme.name}
                              </div>
                              <div className="mt-0.5 line-clamp-2 text-xs text-danger">
                                {theme.error}
                              </div>
                            </div>
                          ) : (
                            <button
                              onClick={() => pickCustomTheme(theme)}
                              className={[
                                "flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 pr-16 text-left text-sm transition-colors",
                                isActive
                                  ? "border-accent/45 bg-accent/10 text-ink-900"
                                  : "border-paper-300/70 bg-paper-100/70 text-ink-700 hover:bg-paper-200/80",
                              ].join(" ")}
                            >
                              <span className="relative flex h-6 w-6 shrink-0 overflow-hidden rounded-md border border-paper-300/70">
                                <span
                                  className="flex-1"
                                  style={{ background: left }}
                                />
                                <span
                                  className="flex-1"
                                  style={{ background: right }}
                                />
                              </span>
                              <span className="flex min-w-0 flex-1 flex-col">
                                <span className="truncate">{theme.name}</span>
                                {theme.author && (
                                  <span className="truncate text-[11px] text-ink-400">
                                    {theme.author}
                                  </span>
                                )}
                              </span>
                            </button>
                          )}
                          <div className="zn-hover-reveal absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
                            <button
                              type="button"
                              onClick={() => revealCustomTheme(theme)}
                              aria-label={`Reveal ${theme.name} in file manager`}
                              title="Reveal file"
                              className="flex h-6 w-6 items-center justify-center rounded-md text-ink-400 transition-colors hover:bg-paper-300/70 hover:text-ink-800 focus:opacity-100 focus:outline-none"
                            >
                              <ExternalIcon width={13} height={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void removeCustomTheme(theme)}
                              aria-label={`Remove ${theme.name}`}
                              title="Remove theme"
                              className="flex h-6 w-6 items-center justify-center rounded-md text-ink-400 transition-colors hover:bg-paper-300/70 hover:text-danger focus:opacity-100 focus:outline-none"
                            >
                              <TrashIcon width={13} height={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="text-xs font-medium uppercase tracking-[0.18em] text-ink-500">
                    Quick tweaks
                  </div>
                  {Object.keys(themeTweaks).length > 0 && (
                    <div className="flex items-center gap-3">
                      <button
                        onClick={copyTweaksCss}
                        title="Copy these tweaks as CSS you can paste into an override"
                        className="text-xs text-ink-500 transition-colors hover:text-ink-800"
                      >
                        Copy CSS
                      </button>
                      <button
                        onClick={resetThemeTweaks}
                        className="text-xs text-ink-500 transition-colors hover:text-ink-800"
                      >
                        Reset
                      </button>
                    </div>
                  )}
                </div>
                <p className="mb-2.5 text-xs leading-5 text-ink-500">
                  Adjust the active theme (colors and a few layout options)
                  with no CSS. These apply on top of whichever theme is
                  selected; reset any one with ↺.
                </p>
                <div className="flex flex-col gap-2.5">
                  {TWEAKABLE_TOKENS.filter((t) => t.group === "accent").map(
                    renderTweak,
                  )}
                  <div className="mt-1 text-xs uppercase tracking-wide text-ink-400">
                    Syntax &amp; diagnostic colors
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
                    {TWEAKABLE_TOKENS.filter((t) => t.group === "syntax").map(
                      renderTweak,
                    )}
                  </div>
                  <div className="mt-1 text-xs uppercase tracking-wide text-ink-400">
                    Layout
                  </div>
                  <div className="flex flex-col gap-2.5">
                    {TWEAKABLE_TOKENS.filter((t) => t.group === "layout").map(
                      renderTweak,
                    )}
                  </div>
                </div>
                {/* Live preview — built from the same --z-* tokens, so it reflects the tweaks
                    above instantly. Lets you see tab/row density, corner radius and accent
                    without closing the modal to look at the app behind it. */}
                <div className="mt-3 rounded-lg border border-paper-300/60 bg-paper-100/50 p-3">
                  <div className="mb-2 text-xs uppercase tracking-wide text-ink-400">
                    Preview
                  </div>
                  {/* mock tab strip — tracks tab density (height + padding) + corner radius */}
                  <div className="flex items-stretch overflow-hidden rounded-md bg-paper-200 p-1">
                    <div
                      className="flex items-center rounded bg-paper-50 px-[var(--z-tab-pad-x)] text-xs text-ink-900 shadow-sm"
                      style={{ height: "var(--z-tab-height)" }}
                    >
                      Welcome.md
                    </div>
                    <div
                      className="flex items-center px-[var(--z-tab-pad-x)] text-xs text-ink-500"
                      style={{ height: "var(--z-tab-height)" }}
                    >
                      Ideas.md
                    </div>
                  </div>
                  {/* mock note rows — track row density (height) + corner radius + accent */}
                  <div className="mt-2 flex flex-col gap-0.5">
                    {["Roadmap", "Meeting notes"].map((label, i) => (
                      <div
                        key={label}
                        className={`flex items-center gap-2 rounded-md px-2 text-xs ${
                          i === 0 ? "bg-paper-200 text-ink-900" : "text-ink-500"
                        }`}
                        style={{ height: "var(--z-sidebar-row-h)" }}
                      >
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent/70" />
                        {label}
                      </div>
                    ))}
                  </div>
                  {/* button + accent selection — track corner radius + accent color */}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-ink-900 px-3 py-1 text-xs font-medium text-paper-50">
                      Button
                    </span>
                    <span className="rounded-md border border-accent/45 bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent">
                      Selected
                    </span>
                    <span className="text-xs font-medium text-accent">
                      link
                    </span>
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="text-xs font-medium uppercase tracking-[0.18em] text-ink-500">
                    Overrides
                  </div>
                  <div className="flex items-center gap-3">
                    {appInfo.runtime === "desktop" && (
                      <button
                        onClick={openDevTools}
                        title="Inspect elements to find --z-* tokens and class names"
                        className="text-xs text-ink-500 transition-colors hover:text-ink-800"
                      >
                        Developer tools
                      </button>
                    )}
                    <button
                      onClick={revealOverridesFolder}
                      className="text-xs text-ink-500 transition-colors hover:text-ink-800"
                    >
                      Open overrides folder
                    </button>
                  </div>
                </div>
                {overrides.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-paper-300/70 px-3 py-3 text-xs leading-5 text-ink-500">
                    Drop a <span className="font-mono text-ink-700">.css</span>{" "}
                    file into your overrides folder to tweak any theme, then
                    toggle it on here. Overrides layer on top of whichever theme
                    is active.
                  </p>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {overrides.map((override) => (
                      <div
                        key={override.name}
                        className="group relative flex items-center rounded-xl border border-paper-300/70 bg-paper-100/70 px-3 py-2 pr-16"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={isOverrideEnabled(
                              enabledOverrides,
                              override.name,
                            )}
                            disabled={!!override.error}
                            onChange={(e) =>
                              setOverrideEnabled(
                                override.name,
                                e.target.checked,
                              )
                            }
                            className="h-4 w-4 shrink-0 accent-accent"
                          />
                          <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-700">
                            {override.name}
                          </span>
                          {override.error && (
                            <span
                              className="shrink-0 text-xs text-danger"
                              title={override.error}
                            >
                              error
                            </span>
                          )}
                        </label>
                        <div className="zn-hover-reveal absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
                          <button
                            type="button"
                            onClick={() => revealOverride(override)}
                            aria-label={`Reveal ${override.name} in file manager`}
                            title="Reveal file"
                            className="flex h-6 w-6 items-center justify-center rounded-md text-ink-400 transition-colors hover:bg-paper-300/70 hover:text-ink-800 focus:opacity-100 focus:outline-none"
                          >
                            <ExternalIcon width={13} height={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void removeOverride(override)}
                            aria-label={`Remove ${override.name}`}
                            title="Remove override"
                            className="flex h-6 w-6 items-center justify-center rounded-md text-ink-400 transition-colors hover:bg-paper-300/70 hover:text-danger focus:opacity-100 focus:outline-none"
                          >
                            <TrashIcon width={13} height={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </Section>

          <Section
            title="Chrome"
            description="Small visual adjustments that change how the shell feels."
          >
            {offersMinimal && (
              <SegmentedRow
                label="Interface"
                description="Minimal gives the title bar, status bar and sidebar footer back to your notes."
                value={interfaceStyle}
                options={[
                  { value: "default", label: "Default" },
                  { value: "minimal", label: "Minimal" },
                ]}
                settingId="interface-style"
                onChange={setInterfaceStyle}
              />
            )}
            <ToggleRow
              label="Quick access"
              description="Show Tasks, Atlas and Quick Notes in the sidebar."
              value={showQuickAccess}
              settingId="quick-access"
              onChange={setShowQuickAccess}
            />
            <ToggleRow
              label="Home greeting"
              description="Show the greeting and date when no note is open."
              value={showHomeGreeting}
              settingId="home-greeting"
              onChange={setShowHomeGreeting}
            />
            {minimalInterface ? (
              // No bar to show there, but the same choice still says whether
              // the window draws its buttons.
              appInfo.runtime === "desktop" && (
                <ToggleRow
                  label="Window buttons"
                  description="Show the window’s close, minimize and zoom buttons."
                  value={showWindowTitleBar}
                  settingId="window-title-bar"
                  onChange={setShowWindowTitleBar}
                />
              )
            ) : appInfo.runtime === "desktop" ? (
              <ToggleRow
                label="Window title bar"
                description="Show the main window’s title and controls. Turn off to reclaim vertical space. Drag blank space in the tab strip or the sidebar header to move the window, or use your window manager’s shortcuts."
                value={showWindowTitleBar}
                settingId="window-title-bar"
                onChange={setShowWindowTitleBar}
              />
            ) : (
              <ToggleRow
                label="Title bar"
                description="Show the bar with the open note’s title above the workspace. Turn off to reclaim vertical space."
                value={showWindowTitleBar}
                settingId="window-title-bar"
                onChange={setShowWindowTitleBar}
              />
            )}
            {!minimalInterface && <ToggleRow
              label="Status bar"
              description="Show the bar along the bottom with Cloud sync status and the note’s backlinks, words and position. Turned off, it still appears while Cloud needs you: a sync that stopped or failed, files to review, or a sign-in to redo."
              value={showStatusBar}
              settingId="status-bar"
              onChange={setShowStatusBar}
            />}
            <ToggleRow
              label="Dark sidebar"
              description="Tint the sidebar one step darker than the canvas so the chrome reads as a separate surface."
              value={darkSidebar}
              settingId="dark-sidebar"
              onChange={setDarkSidebar}
            />
            <ToggleRow
              label="Sidebar arrows"
              description="Show disclosure arrows for collapsible folders and sidebar sections."
              value={showSidebarChevrons}
              settingId="sidebar-arrows"
              onChange={setShowSidebarChevrons}
            />
            <ToggleRow
              label="Nested tags (tree view)"
              description="Show /-separated tags (like project/compiler) as a collapsible tree in the sidebar and Tags view. Turn off for a flat list of full tag names."
              value={nestedTags}
              settingId="nested-tags"
              onChange={setNestedTags}
            />
          </Section>

          {appInfo.runtime === "desktop" && (
            <Section
              title="Window"
              description="What closing the window does."
            >
              <ToggleRow
                label="Keep running in the tray"
                description={keepRunningInTrayDescription(zenBridge.platformSync())}
                value={keepRunningInTray}
                settingId="keep-running-in-tray"
                onChange={(next) => void setKeepRunningInTray(next)}
              />
            </Section>
          )}

          <Section
            title="PDF export"
            description="How notes look when you export them to PDF."
          >
            <ToggleRow
              label="Use theme for PDF export"
              description="On: exported PDFs match your preview, your current theme (colors and dark/light, including custom themes) plus your CSS snippets and color tweaks. Off: a clean light theme, best for printing on paper."
              value={pdfExportUseTheme}
              settingId="pdf-export-use-theme"
              onChange={setPdfExportUseTheme}
            />
            <ToggleRow
              label="Separate PDF font size"
              description="Off: PDFs use the editor's font size."
              value={pdfExportFontSize > 0}
              settingId="pdf-export-font-size"
              onChange={(on) =>
                setPdfExportFontSize(
                  on ? normalizePdfExportFontSize(editorFontSize) : 0,
                )
              }
            />
            {pdfExportFontSize > 0 && (
              <SliderRow
                label="PDF font size"
                value={pdfExportFontSize}
                min={PDF_EXPORT_FONT_SIZE_MIN}
                max={PDF_EXPORT_FONT_SIZE_MAX}
                step={1}
                unit="px"
                onChange={setPdfExportFontSize}
              />
            )}
          </Section>
        </div>
      ),
    },
    {
      id: "editor",
      title: "Editor",
      description:
        "How notes look and behave while you write.",
      keywords: [
        "typing",
        "preview",
        "tabs",
        "wrap",
        "pdf",
        "links",
        "math",
        "code",
        "rename",
        "title",
        "heading",
        "grammar",
        "spelling",
      ],
      searchItems: [
        {
          id: "external-application-links",
          title: "External application links",
          description: "Open links in enabled applications such as Zotero, Obsidian, and VS Code.",
          keywords: ["uri", "scheme", "protocol", "zotero", "obsidian", "vscode", "external"],
          available: appInfo.runtime === "desktop",
        },
        {
          id: "live-preview",
          title: "Live preview",
          description: "Hide markdown syntax on lines you are not editing.",
          keywords: ["preview", "markdown"],
        },
        {
          id: "render-tables",
          title: "Render tables in live preview",
          description:
            "Show Markdown tables as interactive widgets, or keep them as plain editable text.",
          keywords: [
            "table",
            "tables",
            "wysiwyg",
            "grid",
            "vim",
            "plain text",
            "source",
          ],
        },
        {
          id: "detect-code-languages",
          title: "Detect code block languages",
          description:
            "Guess the language of a code block that names none, and highlight it with the guess.",
          keywords: [
            "code",
            "code block",
            "fence",
            "language",
            "syntax",
            "highlight",
            "highlighting",
            "detect",
            "detection",
            "guess",
            "auto",
          ],
        },
        {
          id: "completed-task-style",
          title: "Completed task style",
          description:
            "Strike through or gray out a checked task's text in the editor and preview, or both.",
          keywords: [
            "checkbox",
            "done",
            "completed tasks",
            "checked",
            "strikethrough",
            "cross out",
            "gray",
            "grey",
            "dim",
            "todo",
          ],
        },
        {
          id: "math-font-scale",
          title: "Math size",
          description:
            "Scale inline and block math relative to the surrounding text.",
          keywords: ["math", "size", "scale", "font", "katex", "typst", "latex", "formula", "equation"],
        },
        {
          id: "math-renderer",
          title: "Math renderer",
          description:
            "Choose KaTeX or Typst to typeset $…$ and $$…$$ math in the editor and reading view.",
          keywords: [
            "math",
            "katex",
            "typst",
            "latex",
            "equation",
            "formula",
            "renderer",
            "typesetter",
          ],
        },
        ...(harperSupported()
          ? [
              {
                id: "harper-enabled",
                title: "Grammar and spelling with Harper",
                description:
                  "Underline grammar and spelling problems as you write, checked on this device by Harper. Off by default.",
                keywords: [
                  "harper",
                  "grammar",
                  "spelling",
                  "spell",
                  "check",
                  "lint",
                  "proofread",
                ],
              },
              {
                id: "harper-dialect",
                title: "Harper dialect",
                description:
                  "The English Harper checks against: American, British, Australian, Canadian, or Indian.",
                keywords: ["harper", "dialect", "english", "british", "american"],
              },
            ]
          : []),
        {
          id: "typst-tag-preambles",
          title: "Typst definitions from tags",
          description:
            "Let a note's tags decide which Typst definitions its formulas compile against. Preambles are ordinary notes in the preamble folder.",
          keywords: [
            "typst",
            "preamble",
            "math",
            "definitions",
            "tags",
            "vec",
            "notation",
          ],
        },
        {
          id: "typst-preamble-folder",
          title: "Typst preamble folder",
          description:
            "Which folder holds Typst preamble notes. Its notes are left out of the tag list, so rename it if you keep ordinary tagged notes in a folder called typst.",
          keywords: [
            "typst",
            "preamble",
            "folder",
            "tags",
            "tag list",
            "let",
            "variables",
            "rename",
          ],
        },
        {
          id: "loose-math-delimiters",
          title: "Relaxed $$ math delimiters",
          description:
            "Render $$…$$ display math even with text before or after the fences, like LaTeX.",
          keywords: [
            "math",
            "display",
            "dollar",
            "delimiter",
            "fence",
            "inline",
            "latex",
            "relaxed",
            "loose",
          ],
        },
        {
          id: "default-view-mode",
          title: "Default view mode",
          description:
            "The mode a note opens in before you pick one for it: Edit, Split, or Preview.",
          keywords: [
            "view mode",
            "edit",
            "split",
            "preview",
            "reading mode",
            "read mode",
            "open in preview",
            "start in preview",
          ],
        },
        {
          id: "keep-view-mode",
          title: "Keep view mode when switching notes",
          description:
            "Stay in the current Edit / Split / Preview mode when you open another note.",
          keywords: ["view mode", "edit", "split", "preview", "sticky", "switch", "per note"],
        },
        {
          id: "keep-panels",
          title: "Keep panels when switching notes",
          description:
            "Connections, Outline, Comments and Calendar stay as you set them, or each note remembers its own.",
          keywords: [
            "panels",
            "connections",
            "outline",
            "comments",
            "calendar",
            "sticky",
            "per note",
            "remember",
            "switch",
          ],
        },
        ...(supportsUndoFile
          ? [
              {
                id: "persist-undo-history",
                title: "Keep undo history after quitting",
                description:
                  "Undo still works on a note after you quit and reopen ZenNotes, like Vim's undofile.",
                keywords: [
                  "undofile",
                  "undo",
                  "redo",
                  "history",
                  "persistent",
                  "restart",
                  "quit",
                  "vim",
                ],
              },
            ]
          : []),
        {
          id: "sync-title-heading-on-rename",
          title: "Sync title heading on rename",
          description:
            "Renaming a note rewrites its leading # heading to the new name.",
          keywords: [
            "rename",
            "title",
            "heading",
            "h1",
            "sync",
            "filename",
            "first line",
          ],
        },
        {
          id: "markdown-overrides",
          title: "Auto-close Markdown",
          description:
            "Auto-close markdown delimiters as you type (** then Space, ``` then Enter).",
          keywords: [
            "overrides",
            "auto close",
            "autoclose",
            "auto-pair",
            "brackets",
            "markdown",
            "completion",
          ],
        },
        {
          id: "heading-level-labels",
          title: "Heading level labels",
          description:
            "Show H1, H2, H3, and other level labels beside headings.",
          keywords: ["heading", "header", "h1", "h2", "outline", "level"],
        },
        {
          id: "editor-tab-size",
          title: "Tab size",
          description: "Choose how many spaces a tab occupies in the editor.",
          keywords: ["tab", "indent", "spaces", "width"],
        },
        {
          id: "list-indent-guides",
          title: "Indent guides",
          description: "Vertical guide lines at each nested list level.",
          keywords: ["indent", "guides", "list", "nested", "outline", "lines"],
        },
        {
          id: "link-popover-on-hover",
          title: "Link popover on hover",
          description: "Rest the pointer on a [[wikilink]] to edit or create its note in place.",
          keywords: ["link", "popover", "hover", "preview", "wikilink", "peek", "floating", "create"],
        },
        {
          id: "text-replacements-enabled",
          title: "Text replacements",
          description: "Replace typed snippets such as -> with →.",
          keywords: [
            "snippet",
            "replacement",
            "arrow",
            "autocorrect",
            "expand",
          ],
        },
        {
          id: "auto-pairs",
          title: "Auto-pair brackets and delimiters",
          description:
            "Insert matching [] () and {} as you type; quotes pair in Markdown code.",
          keywords: [
            "auto pair",
            "autopair",
            "parentheses",
            "braces",
            "brackets",
            "quotes",
            "code blocks",
            "completion",
            "vim",
          ],
        },
        {
          id: "auto-pair-quotes-in-prose",
          title: "Auto-pair quotes in prose",
          description: "Also insert matching quotes outside Markdown code.",
          keywords: ["auto pair", "autopair", "quotes", "prose", "code blocks"],
        },
        {
          id: "note-tabs",
          title: "Note tabs",
          description:
            "Open notes in tabs and allow split-friendly tab workflows.",
          keywords: ["tabs"],
        },
        {
          id: "wrap-note-tabs",
          title: "Wrap note tabs",
          description:
            "Move overflowing tabs onto additional rows instead of horizontal scrolling.",
          keywords: ["tabs", "wrap", "new line", "overflow"],
        },
        {
          id: "word-wrap",
          title: "Word wrap",
          description:
            "Wrap long lines to the editor width. Turn off to scroll horizontally instead.",
          keywords: ["wrap", "nowrap", "line wrap", "vim"],
        },
        {
          id: "cursor-blink",
          title: "Blinking cursor",
          description:
            "Blink the editor caret and Vim block cursor, or keep it solid.",
          keywords: [
            "cursor",
            "caret",
            "blink",
            "blinking",
            "solid",
            "non-blinking",
            "accessibility",
          ],
        },
        {
          id: "smooth-preview-scroll",
          title: "Smooth preview scroll",
          description:
            "Animate Ctrl+D / Ctrl+U half-page jumps in preview mode.",
          keywords: ["preview", "scroll"],
        },
        {
          id: "pdfs-in-edit-mode",
          title: "PDFs in edit mode",
          description:
            "Compact keeps the editor focused. Full inlines the PDF viewer under your cursor.",
          keywords: ["pdf", "embed"],
        },
        {
          id: "time-format",
          title: "Time format",
          description: "Clock format the @time macro inserts.",
          keywords: [
            "time",
            "clock",
            "12 hour",
            "24 hour",
            "@time",
            "now",
            "macro",
          ],
        },
        {
          id: "custom-code-languages",
          title: "Custom code languages",
          description:
            "Import TextMate grammars for custom fenced code-block highlighting.",
          keywords: [
            "syntax",
            "highlight",
            "textmate",
            "grammar",
            "code fence",
            "language",
          ],
        },
      ],
      subTabs: [
        {
          id: "typing",
          title: "Typing",
          description:
            "What the editor does as you type.",
          searchIds: [
            "markdown-overrides",
            "auto-pairs",
            "auto-pair-quotes-in-prose",
            "editor-tab-size",
            "time-format",
            ...(harperSupported() ? ["harper-enabled", "harper-dialect"] : []),
          ],
          content: (
            <div className="space-y-6">
              <Section title="Typing">
                <ToggleRow
                  label="Auto-close Markdown"
                  description="Auto-close markdown as you type: ** / __ / ~~ / ` / == / [[ / %% then Space wrap the cursor, and ``` / ~~~ / $$ then Enter expand a fenced block. Never fires inside a code block or inline code, so a == comparison in code stays code. In Vim mode this only applies in insert mode."
                  value={markdownSnippets}
                  settingId="markdown-overrides"
                  onChange={setMarkdownSnippets}
                />
                <ToggleRow
                  label="Auto-pair brackets and delimiters"
                  description="Insert matching [] () and {} as you type, wrap selected text, and skip over a closing delimiter that is already present. Quotes pair inside inline code and fenced code blocks. In Vim mode this only applies in insert mode."
                  value={autoPairs}
                  settingId="auto-pairs"
                  onChange={setAutoPairs}
                />
                {autoPairs && (
                  <ToggleRow
                    label="Auto-pair quotes in prose"
                    description={
                      "Also insert matching \"\" and '' outside inline code and fenced code blocks."
                    }
                    value={autoPairQuotesInProse}
                    settingId="auto-pair-quotes-in-prose"
                    onChange={setAutoPairQuotesInProse}
                  />
                )}
                <SliderRow
                  label="Tab size"
                  description="How many spaces a tab occupies in the editor and when indenting. Nested list levels also render this many columns deep, whatever the note's source spacing."
                  value={editorTabSize}
                  min={1}
                  max={8}
                  step={1}
                  unit=" spaces"
                  settingId="editor-tab-size"
                  onChange={setEditorTabSize}
                />
                <SegmentedRow
                  label="Time format"
                  description="The clock @time and @now insert, and One line a day shows."
                  value={timeFormat}
                  settingId="time-format"
                  options={[
                    { value: "12h", label: "12-hour" },
                    { value: "24h", label: "24-hour" },
                  ]}
                  onChange={(next) => setTimeFormat(next)}
                />
              </Section>
              {harperSupported() && (
                <Section title="Grammar and spelling">
                  <ToggleRow
                    label="Grammar and spelling with Harper"
                    description="Underline grammar and spelling problems as you write. Harper (writewithharper.com) runs on this device; no text leaves the app. Hover a mark or press z= in Vim mode for the fixes, ]s and [s jump between them, zg adds a word to this vault's dictionary. Off by default."
                    value={harperEnabled}
                    settingId="harper-enabled"
                    onChange={setHarperEnabled}
                  />
                  {harperEnabled && (
                    <SegmentedRow
                      label="Harper dialect"
                      description="The English Harper checks against."
                      value={harperDialect}
                      settingId="harper-dialect"
                      options={HARPER_DIALECTS.map((dialect) => ({
                        value: dialect.value,
                        label: dialect.label,
                      }))}
                      onChange={setHarperDialect}
                    />
                  )}
                </Section>
              )}
            </div>
          ),
        },
        {
          id: "display",
          title: "Display",
          description:
            "How a note looks while you write and read it.",
          searchIds: [
            "live-preview",
            "render-tables",
            "heading-level-labels",
            "completed-task-style",
            "list-indent-guides",
            "word-wrap",
            "cursor-blink",
            "smooth-preview-scroll",
            "pdfs-in-edit-mode",
          ],
          content: (
            <div className="space-y-6">
              <Section title="Editor">
                <ToggleRow
                  label="Live preview"
                  description="Hide markdown syntax on lines you're not editing. Turn off to always see raw #, **, [[…]], and other source text."
                  value={livePreview}
                  settingId="live-preview"
                  onChange={setLivePreview}
                />
                {livePreview && (
                  <ToggleRow
                    label="Render tables in live preview"
                    description="Show Markdown tables as interactive widgets. Turn off to keep tables as plain markdown text, so you can edit them with the keyboard (and Vim motions) like any other line."
                    value={renderTablesInLivePreview}
                    settingId="render-tables"
                    onChange={setRenderTablesInLivePreview}
                  />
                )}
                <ToggleRow
                  label="Heading level labels"
                  description="Show H1, H2, H3, and other level labels before headings. Heading fold arrows remain available either way."
                  value={showHeadingLevelLabels}
                  settingId="heading-level-labels"
                  onChange={setShowHeadingLevelLabels}
                />
                <SegmentedRow
                  label="Completed task style"
                  description="How a checked task's text looks in the editor and preview: strike it through, gray it out, or both. The checkbox always shows checked."
                  value={completedTaskStyle}
                  settingId="completed-task-style"
                  options={[
                    { value: "none", label: "None" },
                    { value: "strikethrough", label: "Strikethrough" },
                    { value: "gray", label: "Gray" },
                    { value: "gray-strikethrough", label: "Both" },
                  ]}
                  onChange={(next) => setCompletedTaskStyle(next)}
                />
                <ToggleRow
                  label="Indent guides"
                  description="Draw a vertical guide line at each nested list level in the editor. Guides sit at the Tab size columns."
                  value={listIndentGuides}
                  settingId="list-indent-guides"
                  onChange={setListIndentGuides}
                />
                <ToggleRow
                  label="Word wrap"
                  description="Wrap long lines to the editor width. Turn off to scroll horizontally instead."
                  value={wordWrap}
                  settingId="word-wrap"
                  onChange={setWordWrap}
                />
                <ToggleRow
                  label="Blinking cursor"
                  description="Blink the editor caret and the Vim block cursor. Turn off for a solid cursor, e.g. to match the macOS 'Prefer non-blinking cursor' accessibility setting."
                  value={cursorBlink}
                  settingId="cursor-blink"
                  onChange={setCursorBlink}
                />
              </Section>
              <Section title="Preview and PDFs">
                <ToggleRow
                  label="Smooth preview scroll"
                  description="Animate Ctrl+D / Ctrl+U half-page jumps in preview mode. Turn off for an instant snap that keeps position predictable."
                  value={previewSmoothScroll}
                  settingId="smooth-preview-scroll"
                  onChange={setPreviewSmoothScroll}
                />
                <SegmentedRow
                  label="PDFs in edit mode"
                  description="Compact keeps the editor focused. Full inlines the PDF viewer under your cursor."
                  value={pdfEmbedInEditMode}
                  settingId="pdfs-in-edit-mode"
                  options={[
                    { value: "compact", label: "Compact" },
                    { value: "full", label: "Full" },
                  ]}
                  onChange={(next) => setPdfEmbedInEditMode(next)}
                />
              </Section>
            </div>
          ),
        },
        {
          id: "notes",
          title: "Notes and tabs",
          description:
            "How notes open, and what stays as you move between them.",
          searchIds: [
            "default-view-mode",
            "keep-view-mode",
            "keep-panels",
            "note-tabs",
            "wrap-note-tabs",
            "sync-title-heading-on-rename",
            ...(supportsUndoFile ? ["persist-undo-history"] : []),
          ],
          content: (
            <div className="space-y-6">
              <Section title="Opening notes">
                <SegmentedRow
                  label="Default view mode"
                  description="The mode a note opens in before you have picked one for it: Edit to write, Preview to read, Split for both. Each note still remembers the mode you last used on it."
                  value={defaultPaneMode}
                  settingId="default-view-mode"
                  options={[
                    { value: "edit", label: "Edit" },
                    { value: "split", label: "Split" },
                    { value: "preview", label: "Preview" },
                  ]}
                  onChange={(next) => setDefaultPaneMode(next)}
                />
                <ToggleRow
                  label="Keep view mode when switching notes"
                  description="Stay in the current Edit / Split / Preview mode when you open another note, instead of each note reopening in its own last mode. Handy if you like reading in Preview."
                  value={keepViewModeAcrossNotes}
                  settingId="keep-view-mode"
                  onChange={setKeepViewModeAcrossNotes}
                />
                <ToggleRow
                  label="Keep panels when switching notes"
                  description="Connections, Outline, Comments and Calendar stay as you set them while you move between notes. Turn off and each note remembers its own panels, across restarts too, so a note you have not opened yet starts with none."
                  value={keepPanelsAcrossNotes}
                  settingId="keep-panels"
                  onChange={setKeepPanelsAcrossNotes}
                />
              </Section>
              <Section title="Tabs">
                <ToggleRow
                  label="Note tabs"
                  description="Open notes in tabs and allow split-friendly tab workflows. Turn off to keep the simpler single-note behavior."
                  value={tabsEnabled}
                  settingId="note-tabs"
                  onChange={setTabsEnabled}
                />
                <ToggleRow
                  label="Wrap note tabs"
                  description="Move overflowing tabs onto additional rows instead of using a horizontal scrollbar."
                  value={wrapTabs}
                  settingId="wrap-note-tabs"
                  onChange={setWrapTabs}
                />
              </Section>
              <Section title="Renaming and undo">
                <ToggleRow
                  label="Sync title heading on rename"
                  description="Renaming a note also rewrites its leading `# heading` to the new name, so the title line stops drifting from the filename. Only an existing top-level heading is rewritten: a note that opens with prose, a list, or a deeper heading is left alone, so deleting the `#` line opts that note out for good."
                  value={syncTitleHeadingOnRename}
                  settingId="sync-title-heading-on-rename"
                  onChange={setSyncTitleHeadingOnRename}
                />
                {supportsUndoFile && (
                  <ToggleRow
                    label="Keep undo history after quitting"
                    description="Each note already keeps its undo history while ZenNotes is open. Turn this on and it also survives quitting, like Vim's undofile: reopen a note tomorrow and u / Mod+Z still steps back through your edits, as long as the note was not changed elsewhere in the meantime. The history is stored with the app on this computer, never in your vault, and it contains text you deleted. Turning this off erases it."
                    value={persistUndoHistory}
                    settingId="persist-undo-history"
                    onChange={setPersistUndoHistory}
                  />
                )}
              </Section>
            </div>
          ),
        },
        {
          id: "links",
          title: "Links",
          description:
            "Links between notes, and to other apps.",
          searchIds: [
            "link-popover-on-hover",
            ...(appInfo.runtime === "desktop" ? ["external-application-links"] : []),
          ],
          content: (
            <div className="space-y-6">
              <Section title="Links to notes">
                <ToggleRow
                  label="Link popover on hover"
                  description={`Rest the pointer on a [[wikilink]] in the editor to open its note in a small floating editor, or to create it when it does not exist yet. Off, the link popover still opens from the keyboard: ${vimMode && getKeymapDisplay(keymapOverrides, "vim.linkPopover") ? `${getKeymapDisplay(keymapOverrides, "vim.linkPopover")} on the link, or ` : ""}${getKeymapDisplay(keymapOverrides, "editor.linkPopover") || "the Open Link Popover command"}.`}
                  value={linkPopoverOnHover}
                  settingId="link-popover-on-hover"
                  onChange={setLinkPopoverOnHover}
                />
              </Section>
              {appInfo.runtime === "desktop" && (
                <Section title="Links to other apps">
                  <TextInputRow
                    label="External application links"
                    description="Enter application prefixes separated by commas, such as zotero, obsidian, or vscode. Enabled links open in the installed app. Saved in config.toml."
                    value={externalApplicationSchemes.join(", ")}
                    placeholder="zotero, obsidian, vscode"
                    settingId="external-application-links"
                    commitOnBlur
                    issue={externalApplicationIssue}
                    onChange={(value) => {
                      const entries = (value ?? "").split(/[,\s]+/).filter(Boolean);
                      const invalid = entries.find((entry) => normalizeApplicationSchemes([entry]).length === 0);
                      if (invalid) {
                        setExternalApplicationIssue(`“${invalid}” is not an available application prefix.`);
                        return;
                      }
                      setExternalApplicationIssue(null);
                      setExternalApplicationSchemes(normalizeApplicationSchemes(entries));
                    }}
                  />
                </Section>
              )}
            </div>
          ),
        },
        {
          id: "code",
          title: "Code",
          description:
            "Code blocks and the languages they are highlighted in.",
          searchIds: [
            "detect-code-languages",
            "custom-code-languages",
          ],
          content: (
            <div className="space-y-6">
              <Section title="Code blocks">
                <ToggleRow
                  label="Detect code block languages"
                  description="Guess the language of a code block that names none and highlight it, in the editor and the reading view. The guess is labeled “detected” and never written to the note; pick it from the block's language button to keep it."
                  value={detectCodeLanguages}
                  settingId="detect-code-languages"
                  onChange={setDetectCodeLanguages}
                />
              </Section>
              {supportsCustomCodeLanguages ? (
                <div {...settingsSearchTargetProps("custom-code-languages")}>
                  <CustomCodeLanguagesSettings />
                </div>
              ) : (
                <InlineNote>
                  Custom code languages are available in the desktop app.
                </InlineNote>
              )}
            </div>
          ),
        },
        {
          id: "math",
          title: "Math",
          description:
            "How math is typeset.",
          searchIds: [
            "math-renderer",
            "math-font-scale",
            "loose-math-delimiters",
            "typst-tag-preambles",
            "typst-preamble-folder",
          ],
          content: (
            <div className="space-y-6">
              <Section title="Math">
                <SegmentedRow
                  label="Math renderer"
                  description="Which typesetter draws $…$ and $$…$$ math, in both the editor and the reading view. KaTeX reads the math as LaTeX; Typst reads it as Typst markup, so switching reinterprets existing formulas, and each note's math is written for whichever engine you pick."
                  value={mathRenderer}
                  settingId="math-renderer"
                  options={[
                    { value: "katex", label: "KaTeX" },
                    { value: "typst", label: "Typst" },
                  ]}
                  onChange={(next) => setMathRenderer(next)}
                />
                <SliderRow
                  label="Math size"
                  description="Scale inline $…$ and block $$…$$ math relative to the surrounding text, in both the editor and the reading view."
                  value={mathFontScale}
                  min={50}
                  max={200}
                  step={5}
                  unit="%"
                  settingId="math-font-scale"
                  onChange={setMathFontScale}
                />
                <ToggleRow
                  label="Relaxed $$ math delimiters"
                  description="Render a $$…$$ display block even when text sits before the opening $$ (`Note: $$…$$`) or after the closing $$ (`$$…$$ done`), like LaTeX. Off by default; the surrounding text moves to its own line in the reading view, while the editor keeps showing the raw source. Leave off if you write literal $$ in prose."
                  value={looseMathDelimiters}
                  settingId="loose-math-delimiters"
                  onChange={setLooseMathDelimiters}
                />
                {mathRenderer === "typst" && (
                  <ToggleRow
                    label="Typst definitions from tags"
                    description="Prepend shared Typst definitions to a note's formulas based on its tags, so the same notation can mean different things per subject. Write a preamble as an ordinary note in the preamble folder (`typst` by default), titled with the tag path in dots: `typst/physics.md` applies to #physics, `typst/physics.mechanics.md` to #physics/mechanics, layered general to specific. Preamble notes sync and are editable like any other note, but they never contribute #tags, because their `#let` definitions are Typst variables."
                    value={typstTagPreambles}
                    settingId="typst-tag-preambles"
                    onChange={setTypstTagPreambles}
                  />
                )}
                {mathRenderer === "typst" && typstTagPreambles && (
                  <TypstPreambleFolderRow settingId="typst-preamble-folder" />
                )}
              </Section>
            </div>
          ),
        },
        {
          id: "text-replacements",
          title: "Text replacements",
          description:
            "Expand short triggers into symbols, words, or phrases as you type.",
          searchIds: ["text-replacements-enabled"],
          content: (
            <div className="space-y-6">
              <Section
                title="Text replacements"
                description="Create snippets that expand immediately in the note editor."
              >
                <ToggleRow
                  label="Enable text replacements"
                  description="Replace matching text as you type. The default rule turns -> into →. In Vim mode, replacements run only in insert mode."
                  value={textReplacementsEnabled}
                  settingId="text-replacements-enabled"
                  onChange={setTextReplacementsEnabled}
                />
                <TextReplacementsSettings
                  replacements={textReplacements}
                  onChange={setTextReplacements}
                />
              </Section>
            </div>
          ),
        },
      ],
    },
    {
      id: "vim",
      title: "Vim",
      description:
        "Vim motions, and the hints shown after the leader key.",
      keywords: [
        "vim",
        "motions",
        "leader",
        "which-key",
      ],
      searchItems: [
        {
          id: "vim-mode",
          title: "Vim mode",
          description: "First-class Vim motions in the markdown editor.",
          keywords: ["vim", "motions"],
        },
        {
          id: "wrapped-line-motions",
          title: "Wrapped line motions",
          description:
            "Choose whether $, I, A, and dependent operators follow a visible display row or the complete logical line.",
          keywords: ["vim", "word wrap", "display row", "logical line", "$", "I", "A"],
          targetId: wrappedLineMotionsTargetId,
        },
        {
          id: "vim-insert-escape",
          title: "Exit insert mode with",
          description:
            "Map a key sequence like jk or jj to Escape in insert mode.",
          keywords: ["vim", "jk", "jj", "escape", "insert mode", "esc"],
        },
        {
          id: "vim-yank-to-clipboard",
          title: "Sync clipboard with Vim registers",
          description:
            "Yank, delete, and change to the system clipboard, and paste from it with p / P.",
          keywords: [
            "vim",
            "yank",
            "copy",
            "paste",
            "system clipboard",
            "clipboard=unnamed",
            "unnamedplus",
          ],
          targetId: vimYankToClipboardTargetId,
        },
        {
          id: "vim-block-ime-in-normal-mode",
          title: "Keep the input method out of normal mode",
          description:
            "With a Korean, Chinese, or Japanese input method on, normal-mode keys stay Vim motions instead of composing text.",
          keywords: [
            "vim",
            "ime",
            "cjk",
            "korean",
            "chinese",
            "japanese",
            "hangul",
            "pinyin",
            "composition",
          ],
          targetId: vimBlockImeTargetId,
        },
        {
          id: "leader-key-hints",
          title: "Leader key hints",
          description:
            "Show a which-key style guide after pressing the Leader key so the next available actions stay visible.",
          keywords: ["leader", "which-key"],
          targetId: leaderKeyHintsTargetId,
        },
        {
          id: "leader-hint-behavior",
          title: "Leader hint behavior",
          description:
            "Timed auto-hides after a short delay. Sticky keeps the leader overlay open until you dismiss it.",
          keywords: ["leader", "sticky", "timed"],
          targetId: leaderHintBehaviorTargetId,
        },
        {
          id: "leader-hint-duration",
          title: "Leader hint duration",
          description:
            "How long the leader overlay stays visible, and how long the pending leader sequence remains armed.",
          keywords: ["leader", "timeout", "delay"],
          targetId: leaderHintDurationTargetId,
        },
        {
          id: "scroll-off",
          title: "Scroll offset",
          description: "Vim scrolloff: lines kept above and below the cursor.",
          keywords: ["scroll", "scrolloff", "vim", "cursor", "margin"],
        },
      ],
      content: (
        <div className="space-y-6">
          <Section
            title="Vim"
            description="Keyboard-first editing behavior and leader guidance."
          >
            <ToggleRow
              label="Vim mode"
              description="First-class Vim motions in the markdown editor."
              value={vimMode}
              settingId="vim-mode"
              onChange={setVimMode}
            />
            {vimMode ? (
              <>
                <SegmentedRow
                  label="Wrapped line motions"
                  description="Display row keeps $, I, A, v$, y$, d$, and c$ on the visible wrapped row. Logical line restores traditional Vim behavior; g0, g^, and g$ still target the display row."
                  value={vimWrappedLineMotions}
                  settingId="wrapped-line-motions"
                  options={[
                    { value: "display", label: "Display row" },
                    { value: "logical", label: "Logical line" },
                  ]}
                  onChange={(next) =>
                    setVimWrappedLineMotions(
                      next as VimWrappedLineMotionMode,
                    )
                  }
                />
                <TextInputRow
                  label="Exit insert mode with"
                  description="Type this key sequence in insert mode to act as Escape, e.g. jk or jj. Leave empty to disable."
                  value={vimInsertEscape}
                  placeholder="jk"
                  settingId="vim-insert-escape"
                  onChange={(next) => setVimInsertEscape(next ?? "")}
                />
                <ToggleRow
                  label="Sync clipboard with Vim registers"
                  description="Copy yanked, deleted, and changed text to the system clipboard, and paste from it with p / P (like Vim's clipboard=unnamed), so y/d/c/x/p work across apps."
                  value={vimYankToClipboard}
                  settingId="vim-yank-to-clipboard"
                  onChange={setVimYankToClipboard}
                />
                <ToggleRow
                  label="Keep the input method out of normal mode"
                  description="With a Korean, Chinese, or Japanese input method active, normal-mode keys were composed into syllables instead of running as motions. On, the editor takes no text input outside insert mode, so h j k l stay motions and i / a start a clean composition. Skipped on touch devices."
                  value={vimBlockImeInNormalMode}
                  settingId="vim-block-ime-in-normal-mode"
                  onChange={setVimBlockImeInNormalMode}
                />
                <SliderRow
                  label="Scroll offset"
                  description="Vim scrolloff: lines kept above and below the cursor while scrolling. 0 disables it."
                  value={editorScrollOff}
                  min={0}
                  max={20}
                  step={1}
                  unit=" lines"
                  settingId="scroll-off"
                  onChange={setEditorScrollOff}
                />
                <ToggleRow
                  label="Leader key hints"
                  description="Show a which-key style guide after pressing the Leader key so the next available actions stay visible."
                  value={whichKeyHints}
                  settingId="leader-key-hints"
                  onChange={setWhichKeyHints}
                />
                {whichKeyHints && (
                  <>
                    <SegmentedRow
                      label="Leader hint behavior"
                      description="Timed auto-hides after a short delay. Sticky keeps the leader overlay open until you dismiss it."
                      value={whichKeyHintMode}
                      settingId="leader-hint-behavior"
                      options={[
                        { value: "timed", label: "Timed" },
                        { value: "sticky", label: "Sticky" },
                      ]}
                      onChange={(next) =>
                        setWhichKeyHintMode(next as WhichKeyHintMode)
                      }
                    />
                    {whichKeyHintMode === "timed" && (
                      <SliderRow
                        label="Leader hint duration"
                        description="How long the leader overlay stays visible, and how long the pending leader sequence remains armed."
                        value={whichKeyHintTimeoutMs}
                        min={400}
                        max={3000}
                        step={100}
                        format={(v) => `${(v / 1000).toFixed(1)}s`}
                        settingId="leader-hint-duration"
                        onChange={setWhichKeyHintTimeoutMs}
                      />
                    )}
                  </>
                )}
              </>
            ) : (
              <InlineNote>
                Leader key hints are only available while Vim mode is
                enabled.
              </InlineNote>
            )}
          </Section>
        </div>
      ),
    },
    {
      id: "one-line",
      title: "One line a day",
      description:
        "Write one line about today, and look back through the years.",
      keywords: [
        "one line a day",
        "journal",
        "diary",
        "line",
      ],
      searchItems: [
        {
          id: "one-line-enabled",
          title: "One line a day",
          description: "A journal of one line a day that you can look back through by year.",
          keywords: ["one line", "journal", "diary", "memory", "five year", "daily"],
        },
        {
          id: "one-line-name",
          title: "One line a day name",
          description: "What your one line a day journal and its folder are called.",
          keywords: ["one line", "journal", "diary", "name", "rename", "title", "folder"],
          available: oneLineRenamable,
        },
      ],
      content: (
        <div className="space-y-6">
          <Section title="Journal">
            <ToggleRow
              label="One line a day"
              description="Lines are kept in your vault, one note per year."
              value={oneLineEnabled}
              settingId="one-line-enabled"
              onChange={setOneLineEnabled}
            />
            {oneLineRenamable && <OneLineNameRow settingId="one-line-name" />}
          </Section>
        </div>
      ),
    },
    {
      id: "quick-notes",
      title: "Quick Notes",
      description:
        "Capture a thought from any app, and choose how new Quick Notes are named.",
      keywords: [
        "quick note",
        "quick capture",
        "capture",
        "hotkey",
        "shortcut",
      ],
      searchItems: [
        {
          id: "quick-capture-hotkey",
          title: "Quick capture hotkey",
          description:
            "System-wide shortcut to open the floating capture window.",
          keywords: ["quick capture", "hotkey", "shortcut"],
        },
        {
          id: "date-titled-quick-notes",
          title: "Date-titled Quick Notes",
          description:
            "New Quick Notes use YYYY-MM-DD instead of timestamp-style titles.",
          keywords: ["quick note", "date", "title"],
        },
        {
          id: "quick-note-prefix",
          title: "Quick Note prefix",
          description: "Used when naming new Quick Notes.",
          keywords: ["quick note", "prefix"],
        },
      ],
      content: (
        <div className="space-y-6">
          <Section
            title="Quick capture"
            description="Floating capture window for thoughts you want in the vault without leaving whatever you're doing."
          >
            <QuickCaptureHotkeyRow settingId="quick-capture-hotkey" />
          </Section>
          <Section title="Quick Notes">
            <ToggleRow
              label="Date-titled Quick Notes"
              description="New Quick Notes use YYYY-MM-DD instead of timestamp-style titles."
              value={quickNoteDateTitle}
              settingId="date-titled-quick-notes"
              onChange={setQuickNoteDateTitle}
            />
            {/* A cleared field means no prefix, so the placeholder says so
                rather than showing the old default in grey, which read as
                if "Quick Note" were still set (#1008). */}
            <TextInputRow
              label="Quick Note prefix"
              description="Used when naming new Quick Notes. Leave blank for a bare timestamp or date."
              value={quickNoteTitlePrefix ?? ""}
              placeholder="No prefix"
              settingId="quick-note-prefix"
              onChange={setQuickNoteTitlePrefix}
            />
          </Section>
        </div>
      ),
    },
    {
      id: "atlas",
      title: "Atlas",
      description:
        "The Atlas map of the vault, and whether it appears in the app at all.",
      keywords: [
        "atlas",
        "map",
        "graph",
      ],
      searchItems: [
        {
          id: "atlas-enabled",
          title: "Atlas",
          description:
            "The Atlas map: the whole vault as notes and links, in 2D or 3D.",
          keywords: ["atlas", "map", "graph", "visualize", "links", "network", "sky", "3d"],
        },
      ],
      content: (
        <div className="space-y-6">
          <Section
            title="Atlas"
            description="The whole vault drawn as a map: every note a point, every wikilink a line, regions from your top-level folders. On by default."
          >
            <ToggleRow
              label="Atlas"
              description="Show the Atlas view: the sidebar row, the Open Atlas command, and the Space g leader binding in Vim mode. Custom themes can restyle it through the --z-atlas-region-1 to --z-atlas-region-8 and --z-atlas-bg CSS variables."
              value={atlasEnabled}
              settingId="atlas-enabled"
              onChange={setAtlasEnabled}
            />
          </Section>
        </div>
      ),
    },
    {
      id: "workflows",
      title: "Workflows",
      description:
        "The Workflows canvas, and whether it appears in the app at all.",
      keywords: [
        "workflow",
        "workflows",
        "automation",
        "recipes",
      ],
      searchItems: [
        {
          id: "workflows-enabled",
          title: "Workflows",
          description:
            "The Workflows canvas for running repeatable, file-changing steps over the vault.",
          keywords: [
            "workflow",
            "workflows",
            "automation",
            "canvas",
            "pipeline",
            "graph",
            "nodes",
            "run",
          ],
        },
        {
          id: "workflow-event-triggers",
          title: "Event triggers",
          description:
            "Let active workflows run on their own when you create, save, move, or tag a note in this app.",
          keywords: [
            "workflow",
            "workflows",
            "trigger",
            "automation",
            "automatic",
            "on save",
            "note-saved",
            "note-created",
            "note-moved",
            "tag-added",
          ],
        },
        {
          id: "workflow-tutorial",
          title: "Guided tutorial",
          description:
            "A hands-on Workflows walkthrough on a practice folder, cleaned up when you finish.",
          keywords: [
            "workflow",
            "workflows",
            "walkthrough",
            "learn",
            "practice",
            "onboarding",
            "start tutorial",
          ],
        },
        {
          id: "workflow-hidden-recipes",
          title: "Built-in recipes",
          description:
            "Hide or restore the shipped recipes in the recipe gallery behind New workflow.",
          keywords: [
            "workflow",
            "workflows",
            "recipe gallery",
            "gallery",
            "presets",
            "hide recipes",
            "restore recipes",
            "new workflow",
          ],
        },
      ],
      content: (
        <div className="space-y-6">
          <Section
            title="Workflows"
            description="Repeatable steps you write once and run over the vault, edited on a canvas in their own view."
          >
            <ToggleRow
              label="Workflows"
              description="Run saved, repeatable steps over your notes from a canvas view. Off by default; turning it on adds the Workflows view with its sidebar row, command, and Leader shortcut. Turning it off hides all of that again and closes the view if it is open."
              value={workflowsEnabled}
              settingId="workflows-enabled"
              onChange={setWorkflowsEnabled}
            />
            <ToggleRow
              label="Event triggers"
              description="Let an active workflow whose trigger is on note-created, note-saved, note-moved or tag-added run on its own when you make that change in this app. Each run sees only the note that changed, applies without a confirmation, and leaves a receipt with Undo. Off silences every event trigger on this device; a workflow of its own is silenced by trigger: manual or status: draft."
              value={workflowEventTriggers}
              settingId="workflow-event-triggers"
              onChange={setWorkflowEventTriggers}
            />
            <div
              className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-4"
              {...settingsSearchTargetProps("workflow-tutorial")}
            >
              <div className="min-w-0 flex-1 basis-56">
                <div className="text-sm font-medium text-ink-900">
                  Guided tutorial
                </div>
                <div className="mt-1 text-xs leading-5 text-ink-500">
                  A hands-on walkthrough of the whole loop: canvas, text,
                  editing, activating, the dry run, apply, and undo. It
                  seeds a small practice folder to learn on and removes
                  everything it created when you finish.
                </div>
              </div>
              <Button
                size="sm"
                variant="primary"
                className="shrink-0"
                onClick={() => void startWorkflowTutorial()}
              >
                Start tutorial
              </Button>
            </div>
            {(() => {
              const total = WORKFLOW_PRESETS.length;
              const hidden = hiddenPresetsInOrder(
                hiddenWorkflowPresets,
              ).length;
              const copy =
                hidden === 0
                  ? `All ${total} shipped recipes appear in the recipe gallery, behind New workflow in the Workflows view.`
                  : hidden === total
                    ? "Every shipped recipe is hidden; the recipe gallery (New workflow) starts from Blank."
                    : `${hidden} of ${total} recipes are hidden from the recipe gallery, behind New workflow (press x on a recipe there to hide one at a time).`;
              return (
                <div
                  className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-4"
                  {...settingsSearchTargetProps("workflow-hidden-recipes")}
                >
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="text-sm font-medium text-ink-900">
                      Built-in recipes
                    </div>
                    <div className="mt-1 text-xs leading-5 text-ink-500">
                      {copy}
                    </div>
                  </div>
                  <div className="flex max-w-full flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      disabled={hidden === total}
                      onClick={() =>
                        setHiddenWorkflowPresets(
                          WORKFLOW_PRESETS.map((preset) => preset.id),
                        )
                      }
                    >
                      Hide all
                    </Button>
                    <Button
                      size="sm"
                      disabled={hidden === 0}
                      onClick={() => setHiddenWorkflowPresets([])}
                    >
                      Restore all
                    </Button>
                  </div>
                </div>
              );
            })()}
          </Section>
        </div>
      ),
    },
    {
      id: "keymaps",
      title: "Keymap",
      description: "Remap global shortcuts, Vim bindings, and view navigation.",
      keywords: ["shortcuts", "bindings", "leader", "vim", "remap", "keyboard"],
      searchItems: [
        {
          id: "ignored-keys",
          title: "Ignored keys",
          description:
            "Keys the app never sees, such as the no-op a Kanata or QMK tap-hold layer sends with every keystroke.",
          keywords: [
            "ignore",
            "ignored",
            "no-op",
            "noop",
            "kanata",
            "qmk",
            "zmk",
            "tap-hold",
            "home row",
            "kanamode",
          ],
        },
        {
          id: "shortcut-editor",
          title: "Shortcut editor",
          description:
            "Record a new key or sequence for the app’s keyboard-first actions.",
          keywords: [
            "shortcuts",
            "bindings",
            "leader",
            "vim",
            "remap",
            "keyboard",
          ],
        },
        // One row per palette command (#971), found by its title or id and
        // landing on the command's row in the Commands group.
        ...COMMAND_CATALOG.map((entry) => ({
          id: `command-keymap:${entry.id}`,
          title: entry.title,
          description: `Give the ${entry.category} command a key · ${entry.id}`,
          keywords: [entry.id],
        })),
      ],
      content: (
        <div
          className="h-full"
          {...settingsSearchTargetProps("shortcut-editor")}
        >
          <KeymapSettings
            vimMode={vimMode}
            overrides={keymapOverrides}
            commandKeymaps={commandKeymaps ?? {}}
            onSetBinding={(id, binding) => setKeymapBinding(id, binding)}
            onSetCommandBinding={(id, binding) =>
              setCommandKeymapBinding(id, binding)
            }
            onResetAll={resetAllKeymaps}
          />
        </div>
      ),
    },
    {
      id: "tasks",
      title: "Tasks",
      description: "Kanban columns and workflow for the vault-wide Tasks view.",
      keywords: [
        "kanban",
        "status",
        "board",
        "columns",
        "tasks",
        "workflow",
        "sprint",
        "area",
      ],
      searchItems: [
        {
          id: "kanban-statuses",
          title: "Custom Kanban statuses",
          description:
            "Add, rename, reorder, and remove the columns for the Tasks Kanban Custom status board.",
          keywords: [
            "kanban",
            "status",
            "column",
            "board",
            "backlog",
            "in progress",
            "review",
            "done",
            "workflow",
          ],
        },
        {
          id: "kanban-folder-root",
          title: "Folder board root",
          description:
            "Group the Tasks Kanban Folder board by the folders inside one folder, such as Projects, instead of each note's own folder.",
          keywords: [
            "kanban",
            "folder",
            "board",
            "group",
            "projects",
            "root",
            "column",
            "directory",
          ],
        },
        {
          id: "tasks-list-order",
          title: "Tasks list order",
          description:
            "Order the tasks in each group of the Tasks list by their notes' line order or by priority.",
          keywords: [
            "tasks",
            "list",
            "sort",
            "order",
            "priority",
            "high",
            "note",
          ],
        },
        {
          id: "kanban-card-sort",
          title: "Kanban card order",
          description:
            "Order the cards in each Kanban column by hand or by due date.",
          keywords: [
            "kanban",
            "sort",
            "order",
            "due",
            "date",
            "deadline",
            "cards",
            "manual",
          ],
        },
        {
          id: "kanban-lanes",
          title: "Kanban lanes",
          description: "Split the board into rows by a second field.",
          keywords: [
            "kanban",
            "lanes",
            "swimlanes",
            "rows",
            "priority",
            "folder",
            "tag",
            "split",
          ],
        },
        ...(supportsTaskReminders
          ? [
              {
                id: "task-reminders",
                title: "Task reminders",
                description: "Notify for tasks with @remind.",
                keywords: [
                  "remind",
                  "reminder",
                  "notification",
                  "notify",
                  "alert",
                  "alarm",
                  "due",
                  "repeat",
                  "recurring",
                ],
              },
              {
                id: "task-reminder-time",
                title: "Reminder time",
                description: "For day-before reminders.",
                keywords: ["remind", "reminder", "time", "morning", "default", "notification"],
              },
            ]
          : []),
        {
          id: "hide-empty-tasks",
          title: "Hide empty tasks",
          description: "Leave blank checkboxes out of the Tasks views, Calendar, Timeline and home view.",
          keywords: [
            "empty",
            "empty task",
            "blank",
            "placeholder",
            "template",
            "daily note",
            "kanban",
            "hide",
          ],
        },
        {
          id: "show-archived-tasks",
          title: "Show tasks from archived notes",
          description:
            "Keep archived notes' tasks in the Tasks list, boards, and calendars instead of retiring them with the note.",
          keywords: [
            "archive",
            "archived",
            "retire",
            "hide",
            "done",
            "history",
            "old",
          ],
        },
        {
          id: "tasks-task-folders",
          title: "Task folders",
          description:
            "Collect tasks only from the folders you list and leave every other checkbox alone. Empty means the whole vault. Stored in the vault, honored by every runtime.",
          keywords: [
            "task folders",
            "only",
            "include",
            "included",
            "limit",
            "restrict",
            "checklist",
            "folder",
            "checkbox",
          ],
        },
        {
          id: "tasks-excluded-folders",
          title: "Folders excluded from Tasks",
          description:
            "Keep checkbox-heavy folders (reading lists, media backlogs) out of the Tasks list, boards, and calendars. Stored in the vault, honored by every runtime.",
          keywords: [
            "exclude",
            "excluded",
            "checklist",
            "reading list",
            "backlog",
            "folder",
            "hide",
            "checkbox",
          ],
        },
      ],
      content: (
        <div className="space-y-6">
          <Section
            title="Kanban statuses"
            description="Set up the columns for the Tasks Kanban Custom status board. Other @field boards (sprint, area, …) appear automatically as you tag tasks, with no setup needed."
          >
            <KanbanStatusesRow settingId="kanban-statuses" />
          </Section>
          <Section
            title="Folder board"
            description="The Kanban Folder board gives every note folder its own column. Point it at one folder to make that folder's children the columns instead."
          >
            <KanbanFolderRootRow settingId="kanban-folder-root" />
          </Section>
          <Section
            title="Card order"
            description="How the cards inside each Kanban column are ordered, on every board."
          >
            <SegmentedRow
              label="Kanban card order"
              description="Manual keeps the order you drag cards into, saved per column. Due date sorts each column by due date, earliest first and undated cards last; your manual order is kept and comes back when you switch back. On the board: the Order menu, or s in Vim mode."
              value={kanbanCardSort}
              settingId="kanban-card-sort"
              options={[
                { value: "manual", label: "Manual" },
                { value: "due", label: "Due date" },
              ]}
              onChange={(next) => setKanbanCardSort(next)}
            />
          </Section>
          <Section title="Lanes">
            <SegmentedRow<KanbanLaneBy>
              label="Kanban lanes"
              description="Split the board into rows by a second field."
              value={kanbanLanes}
              settingId="kanban-lanes"
              options={[
                { value: "none", label: "None" },
                { value: "priority", label: "Priority" },
                { value: "folder", label: "Folder" },
                { value: "tag", label: "Tag" },
                // An @field chosen on the board shows here too.
                ...(kanbanLanes.startsWith("field:")
                  ? [{ value: kanbanLanes, label: laneFieldLabel(kanbanLanes) }]
                  : []),
              ]}
              onChange={(next) => setKanbanLanes(next)}
            />
          </Section>
          <Section
            title="List order"
            description="How the tasks inside each group of the Tasks list are ordered."
          >
            <SegmentedRow
              label="Tasks list order"
              description="Note order follows each note's line order, which Shift+J/K and dragging rearrange. Priority puts high priority first, then medium, low, and none, with ties by due date; reordering works in Note order. In the list: the Order menu, or s in Vim mode."
              value={tasksListOrder}
              settingId="tasks-list-order"
              options={[
                { value: "note", label: "Note order" },
                { value: "priority", label: "Priority" },
              ]}
              onChange={(next) => setTasksListOrder(next)}
            />
          </Section>
          {supportsTaskReminders && (
            <Section title="Reminders">
              <ToggleRow
                label="Task reminders"
                description="Notify for tasks with @remind."
                value={taskReminders}
                settingId="task-reminders"
                onChange={setTaskReminders}
              />
              <TextInputRow
                label="Reminder time"
                description="For day-before reminders."
                value={taskReminderTime}
                placeholder="09:00"
                settingId="task-reminder-time"
                commitOnBlur
                issue={reminderTimeIssue}
                onChange={(next) => {
                  const m = /^(\d{1,2}):([0-5]\d)$/.exec(next ?? "");
                  const ok = m != null && Number(m[1]) <= 23;
                  setReminderTimeIssue(ok ? null : "Use HH:MM, like 09:00 or 18:30.");
                  if (ok) setTaskReminderTime(next ?? "");
                }}
              />
            </Section>
          )}
          <Section title="Empty tasks">
            <ToggleRow
              label="Hide empty tasks"
              description="Leave blank checkboxes out of the Tasks views, Calendar, Timeline and home view."
              value={hideEmptyTasks}
              settingId="hide-empty-tasks"
              onChange={setHideEmptyTasks}
            />
          </Section>
          <Section
            title="Archived notes"
            description="What happens to a note's tasks when the note moves to the Archive."
          >
            <ToggleRow
              label="Show tasks from archived notes"
              description="Keep archived notes' tasks in the Tasks list, boards, and calendars. Off by default: archiving a note retires its tasks with it (the markdown is untouched, and un-archiving brings them back). Archiving a note that still has open tasks always asks first."
              value={showArchivedTasks}
              settingId="show-archived-tasks"
              onChange={setShowArchivedTasks}
            />
          </Section>
          <Section
            title="Checklists"
            description="Not every checkbox is a task. Collect tasks only from your Task folders, exclude whole folders, or opt out a single note with tasks: false in its frontmatter (tasks: note keeps a #task note on the board while silencing its checklist)."
          >
            <TasksFolderListRow
              list="includedFolders"
              settingId="tasks-task-folders"
            />
            <TasksFolderListRow
              list="excludedFolders"
              settingId="tasks-excluded-folders"
            />
          </Section>
          <button
            type="button"
            onClick={() => {
              setSettingsOpen(false);
              void openHelpView();
            }}
            className="inline-flex items-center gap-1 px-1 text-xs font-medium text-accent hover:underline"
          >
            Learn how the Tasks Kanban and custom fields work →
          </button>
        </div>
      ),
    },
    {
      id: "typography",
      title: "Typography",
      description:
        "Fonts, heading colors and fonts, line height, reading width, alignment, line numbers, and note covers.",
      keywords: [
        "font",
        "heading",
        "size",
        "line height",
        "width",
        "alignment",
        "numbers",
        "cover",
      ],
      searchItems: [
        {
          id: "interface-font",
          title: "Interface font",
          description: "Used for the sidebar, menus, and window chrome.",
          keywords: ["font"],
        },
        {
          id: "text-font",
          title: "Text font",
          description: "Used for editing and reading views.",
          keywords: ["font"],
        },
        {
          id: "monospace-font",
          title: "Monospace font",
          description: "Used for code blocks, inline code, and frontmatter.",
          keywords: ["font", "mono", "code"],
        },
        {
          id: "heading-colors",
          title: "Color headings by level",
          description:
            "Give H1 through H6 the theme's own colors in the editor and Preview.",
          keywords: ["heading", "header", "color", "colour", "h1", "h2", "hierarchy", "rainbow"],
        },
        {
          id: "indent-sections",
          title: "Indent sections",
          description:
            "Indent each heading and everything under it by its level, like the outline.",
          keywords: ["indent", "indentation", "outline", "outliner", "heading", "section", "hierarchy", "nest"],
        },
        {
          id: "section-indent-width",
          title: "Indent width",
          description: "How many spaces each Indent sections level moves in.",
          keywords: ["indent", "indentation", "width", "spaces", "outline", "heading", "section", "nest"],
        },
        {
          id: "heading-styles",
          title: "Heading colors and fonts",
          description:
            "Pick a color and a font for each heading level, H1 through H6.",
          keywords: ["heading", "header", "color", "colour", "font", "typeface", "h1", "h2", "h3", "style"],
        },
        {
          id: "font-size",
          title: "Font size",
          description: "Editor and preview text size.",
          keywords: ["size"],
        },
        {
          id: "line-height",
          title: "Line height",
          description: "Editor and preview line spacing.",
          keywords: ["spacing"],
        },
        {
          id: "reading-width",
          title: "Reading width",
          description: "Maximum width for preview and split-preview content.",
          keywords: ["width", "preview"],
        },
        {
          id: "editor-width",
          title: "Editor width",
          description:
            "Caps and centers the editor column so lines do not stretch edge-to-edge on large windows.",
          keywords: ["width"],
        },
        {
          id: "content-alignment",
          title: "Content alignment",
          description:
            "Center note content within the column or left-align it to the pane edge.",
          keywords: ["alignment", "center", "left"],
        },
        {
          id: "note-covers",
          title: "Note covers",
          description:
            "Where a note's cover image shows: scrolling with the text, pinned above it, or hidden.",
          keywords: ["cover", "banner", "header", "image", "pinned", "hidden"],
        },
        {
          id: "unsplash-access-key",
          title: "Unsplash access key",
          description:
            "Your own Unsplash key, which the cover picker's Unsplash tab searches with.",
          keywords: [
            "unsplash",
            "cover",
            "api key",
            "access key",
            "photo",
            "banner",
          ],
          available: unsplashKeySupported(),
        },
        {
          id: "line-numbers",
          title: "Line numbers",
          description: "Show editor gutter numbers.",
          keywords: ["numbers", "gutter", "relative", "absolute"],
        },
        {
          id: "line-number-position",
          title: "Line number position",
          description:
            "Place the line-number gutter next to the text or at the editor edge.",
          keywords: ["numbers", "gutter", "position", "edge", "text", "align"],
        },
      ],
      content: (
        <div className="space-y-6">
          <Section
            title="Fonts"
            description="Separate the app chrome, reading text, and code treatment."
          >
            <FontRow
              label="Interface font"
              description="Used for the sidebar, menus, and window chrome."
              value={interfaceFont}
              options={systemFonts}
              settingId="interface-font"
              onChange={setInterfaceFont}
            />
            <FontRow
              label="Text font"
              description="Used for editing and reading views."
              value={textFont}
              options={systemFonts}
              settingId="text-font"
              onChange={setTextFont}
            />
            <FontRow
              label="Monospace font"
              description="Used for code blocks, inline code, and frontmatter."
              value={monoFont}
              options={systemFonts}
              settingId="monospace-font"
              onChange={setMonoFont}
            />
          </Section>

          <Section
            title="Headings"
            description="A color and a font for each heading level, in the editor and Preview."
          >
            <ToggleRow
              label="Color headings by level"
              description="Start each level on one of the theme's own colors. A color picked for a level below wins over it."
              value={colorHeadings}
              settingId="heading-colors"
              onChange={setColorHeadings}
            />
            <ToggleRow
              label="Indent sections"
              description="Indent each heading and everything under it by its level, like the outline."
              value={indentSections}
              settingId="indent-sections"
              onChange={setIndentSections}
            />
            <SliderRow
              label="Indent width"
              description="How many spaces each level moves in while Indent sections is on."
              value={sectionIndentWidth}
              min={MIN_SECTION_INDENT_WIDTH}
              max={MAX_SECTION_INDENT_WIDTH}
              step={1}
              unit=" spaces"
              settingId="section-indent-width"
              onChange={setSectionIndentWidth}
            />
            {HEADING_LEVELS.map((level) => (
              <HeadingStyleRow
                key={level}
                level={level}
                styles={headingStyles}
                presetOn={colorHeadings}
                fonts={systemFonts}
                settingId={level === 1 ? "heading-styles" : undefined}
                onChange={(prop, value) => setHeadingStyle(level, prop, value)}
              />
            ))}
            {Object.keys(headingStyles).length > 0 && (
              <div className="flex justify-end px-5 py-3">
                <Button onClick={resetHeadingStyles}>Reset heading styles</Button>
              </div>
            )}
          </Section>

          <Section
            title="Layout"
            description="Tune reading density and how notes sit in the pane."
          >
            <SliderRow
              label="Font size"
              description="Editor and preview text size."
              value={editorFontSize}
              min={12}
              max={32}
              step={1}
              unit="px"
              settingId="font-size"
              onChange={setEditorFontSize}
            />
            <SliderRow
              label="Line height"
              description="Editor and preview line spacing."
              value={editorLineHeight}
              min={1.2}
              max={2.4}
              step={0.05}
              settingId="line-height"
              onChange={setEditorLineHeight}
              format={(v) => v.toFixed(2)}
            />
            <SliderRow
              label="Reading width"
              description="Maximum width for preview and split-preview content."
              value={previewMaxWidth}
              min={640}
              max={1600}
              step={20}
              unit="px"
              settingId="reading-width"
              onChange={setPreviewMaxWidth}
            />
            <SliderRow
              label="Editor width"
              description="Caps and centers the editor column so lines do not stretch edge-to-edge on large windows."
              value={editorMaxWidth}
              min={640}
              max={1600}
              step={20}
              unit="px"
              settingId="editor-width"
              onChange={setEditorMaxWidth}
            />
            <SegmentedRow
              label="Content alignment"
              description="Center note content within the column or left-align it to the pane edge."
              value={contentAlign}
              settingId="content-alignment"
              options={[
                { value: "center", label: "Center" },
                { value: "left", label: "Left" },
              ]}
              onChange={(next) => setContentAlign(next)}
            />
            <SegmentedRow
              label="Line numbers"
              description="Show editor gutter numbers. Relative uses Vim-style numbering with the current line shown normally."
              value={lineNumberMode}
              settingId="line-numbers"
              options={[
                { value: "off", label: "Off" },
                { value: "absolute", label: "Absolute" },
                { value: "relative", label: "Relative" },
              ]}
              onChange={(next) => setLineNumberMode(next)}
            />
            {lineNumberMode !== "off" && (
              <SegmentedRow
                label="Line number position"
                description="With centered content, keep the numbers next to the text column or pin them to the editor's left edge."
                value={lineNumberPosition}
                settingId="line-number-position"
                options={[
                  { value: "text", label: "Next to text" },
                  { value: "edge", label: "Editor edge" },
                ]}
                onChange={(next) => setLineNumberPosition(next)}
              />
            )}
          </Section>

          <Section
            title="Covers"
            description={
              // A host without the Unsplash bridge (the phones) shows no key
              // row below, so the section does not promise one.
              unsplashKeySupported()
                ? "How a note's cover shows, and the Unsplash key the cover picker searches with."
                : "How a note's cover shows."
            }
          >
            <SegmentedRow
              label="Note covers"
              description="Where a note's cover image (its banner) shows: on top of the text, scrolling away with it; pinned above the editor and Read view; or hidden. Hiding it leaves the note's frontmatter alone."
              value={noteCoverPlacement}
              settingId="note-covers"
              options={[
                { value: "scroll", label: "Scroll with note" },
                { value: "pinned", label: "Pinned" },
                { value: "hidden", label: "Hidden" },
              ]}
              onChange={(next) => setNoteCoverPlacement(next)}
            />
            {unsplashKeySupported() && (
              <UnsplashKeySetting inputRef={unsplashKeyInputRef} />
            )}
          </Section>
        </div>
      ),
    },
    ...(supportsCloudSync
      ? [
          {
            id: "cloud" as const,
            title: "Cloud",
            description:
              "Connect your account, review plan access, and sync this vault.",
            keywords: [
              "cloud",
              "account",
              "sync",
              "backup",
              "publish",
              "subscription",
            ],
            searchItems: [
              {
                id: "cloud-account",
                title: "ZenNotes Cloud account",
                description:
                  "Connect or disconnect this app from ZenNotes Cloud.",
                keywords: ["login", "sign in", "account", "device"],
              },
              {
                id: "cloud-plan",
                title: "Cloud plan access",
                description:
                  "See whether sync, backup, and publishing are included.",
                keywords: ["subscription", "entitlement", "features"],
              },
              {
                id: "cloud-encryption",
                title: "End-to-end encryption",
                description:
                  "Encrypt Cloud vaults with a passphrase only you know, and unlock this device.",
                keywords: [
                  "encryption",
                  "e2ee",
                  "passphrase",
                  "recovery key",
                  "unlock",
                  "privacy",
                  "security",
                ],
              },
              {
                id: "cloud-vault",
                title: "Cloud vault link",
                description: "Link this local vault and run a manual sync.",
                keywords: ["sync", "link", "create", "conflict", "encrypt"],
              },
            ],
            content: (
              <div {...settingsSearchTargetProps("cloud-account")}>
                <CloudSettings
                  localVaultAvailable={
                    workspaceMode === "local" &&
                    !!vault &&
                    vault.temporary !== true &&
                    !vault.mirrorOf
                  }
                  offlineCopyOf={vault?.mirrorOf?.profileName ?? null}
                  localVaultName={vault?.name ?? "My notes"}
                  revealVault={cloudVaultReveal}
                  onVaultRevealed={settleCloudVaultReveal}
                />
              </div>
            ),
          },
        ]
      : []),
    {
      id: "vault",
      title: "Vault",
      description:
        "Vault location, note organization, periodic notes, folder labels, and search.",
      keywords: ["folder", "root", "location", "open vault", "change", "finder", "explorer", "file manager", "reveal"],
      searchItems: [
        {
          id: "vault-location",
          title: "Vault location",
          description:
            "ZenNotes reads markdown directly from the selected vault folder.",
          keywords: ["folder", "root", "location", "open vault", "change", "finder", "explorer", "file manager", "reveal"],
        },
        {
          id: "vault-name",
          title: "Vault name",
          description:
            "What the sidebar and the vault switcher call this vault; the folder keeps its own name.",
          keywords: ["vault name", "display name", "rename vault", "rename", "title", "label", "switcher"],
        },
        {
          id: "saved-remote-workspaces",
          title: "Saved Remote Workspaces",
          description:
            "Keep multiple ZenNotes servers and vaults ready to reconnect.",
          keywords: ["remote", "server", "workspace", "connect"],
          available: supportsRemoteWorkspace,
        },
        {
          id: "primary-notes-location",
          title: "Primary notes location",
          description:
            "Choose whether ZenNotes treats `inbox/` as the main notes area or uses the vault root directly.",
          keywords: ["primary notes", "inbox", "vault root"],
        },
        {
          id: "drawings-location",
          title: "Default drawings location",
          description:
            "Where new Excalidraw drawings are created: your primary notes area, the active note's folder, or a folder you name.",
          keywords: [
            "drawings",
            "drawing folder",
            "drawings folder",
            "excalidraw",
            "new drawing",
          ],
        },
        {
          id: "databases-location",
          title: "Default databases location",
          description:
            "Where new databases and Kanban boards are created: your primary notes area, the active note's folder, or a folder you name.",
          keywords: [
            "databases",
            "database folder",
            "databases folder",
            "database location",
            "new database",
          ],
        },
        {
          id: "tasks-location",
          title: "Default tasks location",
          description:
            "Where new task files are created: your primary notes area, the active note's folder, or a folder you name.",
          keywords: [
            "tasks",
            "task folder",
            "tasks folder",
            "task location",
            "task files",
            "new task",
            "todos",
          ],
        },
        {
          id: "shares-location",
          title: "Default shares location",
          description:
            "Where pages and text shared from Safari and other apps (Share > ZenNotes) are filed: Quick Notes, your primary notes area, or a folder you name.",
          keywords: [
            "share",
            "shares",
            "share menu",
            "share extension",
            "safari",
            "clippings",
            "web clipper",
          ],
          available: sharesLocationAvailable,
        },
        {
          id: "view-settings-scope",
          title: "View settings",
          description:
            "Apply note-list & view preferences (sort, grouping, the Tasks view) the same everywhere, or independently per vault.",
          keywords: [
            "view",
            "per vault",
            "global",
            "sort",
            "group",
            "scope",
            "tasks view",
          ],
        },
        {
          id: "enable-daily-notes",
          title: "Enable daily notes",
          description:
            "Adds a dedicated daily-notes workflow without changing ordinary note creation.",
          keywords: ["daily notes"],
        },
        {
          id: "daily-notes-directory",
          title: "Daily notes directory pattern",
          description: "Stored inside your primary notes area.",
          keywords: ["daily notes", "directory", "folder", "pattern", "date"],
        },
        {
          id: "daily-note-title-pattern",
          title: "Daily note naming pattern",
          description: "Used as the daily note title and filename.",
          keywords: ["daily notes", "title", "filename", "pattern", "date"],
        },
        {
          id: "daily-note-locale",
          title: "Daily note locale",
          description:
            "Used for localized month and weekday names in daily note patterns.",
          keywords: ["daily notes", "locale", "month", "weekday", "pattern"],
        },
        {
          id: "daily-note-pattern-support",
          title: "Supported date note pattern tokens",
          description:
            "Reference for supported date tokens, quoted literals, and example outputs.",
          keywords: [
            "daily notes",
            "weekly notes",
            "pattern",
            "tokens",
            "format",
            "yyyy",
            "mmm",
            "weekday",
            "week",
          ],
        },
        {
          id: "daily-note-pattern-reset",
          title: "Reset daily note patterns to defaults",
          description:
            "Restore the daily directory, naming, and locale patterns to their defaults.",
          keywords: [
            "daily notes",
            "reset",
            "default",
            "defaults",
            "restore",
            "pattern",
          ],
        },
        {
          id: "open-todays-daily-note",
          title: "Open today's daily note",
          description: "Opens today's note if it exists, otherwise creates it.",
          keywords: ["daily notes", "today"],
        },
        {
          id: "daily-notes-template",
          title: "Daily note template",
          description: "Template applied when a daily note is created.",
          keywords: ["daily notes", "template"],
        },
        {
          id: "daily-notes-tasks-due-on-date",
          title: "Tasks are due on the note's date",
          description:
            "A task written in a daily note shows on the calendar for that day, without typing a due date.",
          keywords: [
            "daily notes",
            "tasks",
            "due date",
            "calendar",
            "deadline",
            "schedule",
          ],
          targetId: dailyNotesTasksDueTargetId,
        },
        {
          id: "daily-notes-rollover",
          title: "Roll over unfinished tasks to today",
          description:
            "When today's daily note opens, move every unchecked task from past daily notes into it.",
          keywords: [
            "daily notes",
            "rollover",
            "carry over",
            "carry forward",
            "incomplete",
            "move tasks",
            "migrate",
            "todos",
          ],
          targetId: dailyNotesRolloverTargetId,
        },
        {
          id: "enable-weekly-notes",
          title: "Enable weekly notes",
          description:
            "Adds a dedicated weekly-notes workflow alongside daily notes.",
          keywords: ["weekly notes"],
        },
        {
          id: "weekly-notes-directory",
          title: "Weekly notes directory pattern",
          description: "Stored inside your primary notes area.",
          keywords: [
            "weekly notes",
            "directory",
            "folder",
            "pattern",
            "date",
            "week",
          ],
        },
        {
          id: "weekly-note-title-pattern",
          title: "Weekly note naming pattern",
          description: "Used as the weekly note title and filename.",
          keywords: [
            "weekly notes",
            "title",
            "filename",
            "pattern",
            "date",
            "week",
          ],
        },
        {
          id: "weekly-note-locale",
          title: "Weekly note locale",
          description:
            "Used for localized month and weekday names in weekly note patterns.",
          keywords: ["weekly notes", "locale", "month", "weekday", "pattern"],
        },
        {
          id: "weekly-note-pattern-support",
          title: "Supported date note pattern tokens",
          description:
            "Reference for supported date tokens, ISO week tokens, quoted literals, and example outputs.",
          keywords: [
            "weekly notes",
            "pattern",
            "tokens",
            "format",
            "yyyy",
            "ww",
            "iso week",
          ],
        },
        {
          id: "weekly-note-pattern-reset",
          title: "Reset weekly note patterns to defaults",
          description:
            "Restore the weekly directory, naming, and locale patterns to their defaults.",
          keywords: [
            "weekly notes",
            "reset",
            "default",
            "defaults",
            "restore",
            "pattern",
          ],
        },
        {
          id: "weekly-notes-template",
          title: "Weekly note template",
          description: "Template applied when a weekly note is created.",
          keywords: ["weekly notes", "template"],
        },
        {
          id: "open-this-week-note",
          title: "Open this week's note",
          description:
            "Opens this week's note if it exists, otherwise creates it.",
          keywords: ["weekly notes", "this week"],
        },
        {
          id: "enable-monthly-notes",
          title: "Enable monthly notes",
          description:
            "Adds a dedicated monthly-notes workflow alongside daily and weekly notes.",
          keywords: ["monthly notes", "month", "review", "reflection"],
        },
        {
          id: "monthly-notes-directory",
          title: "Monthly notes directory pattern",
          description: "Stored inside your primary notes area.",
          keywords: [
            "monthly notes",
            "directory",
            "folder",
            "pattern",
            "date",
            "month",
          ],
        },
        {
          id: "monthly-note-title-pattern",
          title: "Monthly note naming pattern",
          description: "Used as the monthly note title and filename.",
          keywords: [
            "monthly notes",
            "title",
            "filename",
            "pattern",
            "date",
            "month",
          ],
        },
        {
          id: "monthly-note-locale",
          title: "Monthly note locale",
          description:
            "Used for localized month names in monthly note patterns.",
          keywords: ["monthly notes", "locale", "month", "pattern"],
        },
        {
          id: "monthly-note-pattern-support",
          title: "Supported date note pattern tokens",
          description:
            "Reference for supported date tokens, quoted literals, and example outputs.",
          keywords: [
            "monthly notes",
            "pattern",
            "tokens",
            "format",
            "yyyy",
            "mm",
            "month",
          ],
        },
        {
          id: "monthly-note-pattern-reset",
          title: "Reset monthly note patterns to defaults",
          description:
            "Restore the monthly directory, naming, and locale patterns to their defaults.",
          keywords: [
            "monthly notes",
            "reset",
            "default",
            "defaults",
            "restore",
            "pattern",
          ],
        },
        {
          id: "monthly-notes-template",
          title: "Monthly note template",
          description: "Template applied when a monthly note is created.",
          keywords: ["monthly notes", "template"],
        },
        {
          id: "open-this-month-note",
          title: "Open this month's note",
          description:
            "Opens this month's note if it exists, otherwise creates it.",
          keywords: ["monthly notes", "this month"],
        },
        {
          id: "auto-calendar-panel",
          title: "Show calendar in daily & weekly notes",
          description:
            "Auto-open a calendar panel on the right while viewing a daily or weekly note.",
          keywords: [
            "calendar",
            "daily notes",
            "weekly notes",
            "date",
            "navigate",
          ],
        },
        {
          id: "calendar-week-start",
          title: "Calendar starts week on",
          description: "Which weekday the calendar grid begins with.",
          keywords: ["calendar", "week start", "monday", "sunday", "locale"],
        },
        {
          id: "calendar-week-numbers",
          title: "Show week numbers",
          description: "Display the ISO week-number column in the calendar.",
          keywords: ["calendar", "week numbers", "iso week", "weekly notes"],
        },
        {
          id: "search-tagged-blocks",
          title: "Show tagged blocks in note search",
          description:
            "When a Search notes query has a #tag, list the tagged blocks under each note, so a matching idea opens at its line.",
          keywords: ["search", "tags", "blocks", "palette", "note search", "ideas", "clutter"],
        },
        {
          id: "vault-text-search-backend",
          title: "Vault text search backend",
          description:
            "Auto prefers fzf when available, then ripgrep, and falls back to the built-in searcher.",
          keywords: ["search", "backend", "ripgrep", "rg", "fzf", "built-in"],
        },
        {
          id: "ripgrep-binary-path",
          title: "ripgrep binary path",
          description: "Optional. Leave blank to use `rg` from your PATH.",
          keywords: ["search", "rg", "path"],
        },
        {
          id: "fzf-binary-path",
          title: "fzf binary path",
          description: "Optional. Leave blank to use `fzf` from your PATH.",
          keywords: ["search", "path"],
        },
        {
          id: "inbox-label",
          title: "Inbox label",
          description:
            "Shown in the sidebar, breadcrumbs, commands, and note actions.",
          keywords: ["system folders", "folder label"],
        },
        {
          id: "quick-notes-label",
          title: "Quick Notes label",
          description: "Display name for the quick-capture area.",
          keywords: ["system folders", "folder label", "quick"],
        },
        {
          id: "archive-label",
          title: "Archive label",
          description: "Display name for cold-storage notes.",
          keywords: ["system folders", "folder label"],
        },
        {
          id: "trash-label",
          title: "Trash label",
          description: "Display name for deleted-note recovery.",
          keywords: ["system folders", "folder label"],
        },
        {
          id: "tasks-label",
          title: "Tasks label",
          description: "Display name for the vault-wide Tasks view.",
          keywords: ["system folders", "tasks", "todos", "goals", "rename"],
        },
        {
          id: "inbox-path",
          title: "Inbox path",
          description:
            "The top-level folder that holds the main notes area. Empty uses `inbox`.",
          keywords: [
            "system folders",
            "folder path",
            "inbox folder",
            "directory",
            "on disk",
          ],
        },
        {
          id: "quick-path",
          title: "Quick Notes path",
          description:
            "The top-level folder that holds Quick Notes. Empty uses `quick`.",
          keywords: [
            "system folders",
            "folder path",
            "quick notes folder",
            "directory",
            "on disk",
          ],
        },
        {
          id: "archive-path",
          title: "Archive path",
          description:
            "The top-level folder that holds archived notes. Empty uses `archive`.",
          keywords: [
            "system folders",
            "folder path",
            "archive folder",
            "directory",
            "on disk",
          ],
        },
        {
          id: "trash-path",
          title: "Trash path",
          description:
            "The top-level folder that holds deleted notes. Empty uses `trash`.",
          keywords: [
            "system folders",
            "folder path",
            "trash folder",
            "directory",
            "on disk",
          ],
        },
      ],
      subTabs: [
        {
          id: "location",
          title: "Location",
          description: "Where this vault lives, plus saved remote connections.",
          searchIds: ["vault-location", "vault-name", "saved-remote-workspaces"],
          content: (
            <div className="space-y-6">
              <Section
                title="Location"
                description="ZenNotes reads markdown directly from the selected vault folder."
              >
                {/* The buttons are one group that wraps under the label when
                    the row is too narrow (#871). On one unwrapping line, the
                    four remote-mode buttons squeezed the label to nothing and
                    ran past the card's edge. */}
                <div
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-5"
                  {...settingsSearchTargetProps("vault-location")}
                >
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="text-sm font-medium text-ink-900">
                      {workspaceMode === "remote"
                        ? "Remote workspace"
                        : vault?.mirrorOf
                          ? `Offline copy of ${vault.mirrorOf.profileName}`
                          : "Vault location"}
                    </div>
                    <div className="mt-1 truncate text-xs text-ink-500">
                      {vault?.root ?? "No vault selected"}
                    </div>
                    {workspaceMode === "remote" &&
                      remoteWorkspaceInfo?.baseUrl && (
                        <div className="mt-1 truncate text-xs text-ink-400">
                          Connected to {remoteWorkspaceInfo.baseUrl}
                        </div>
                      )}
                    {vault?.mirrorOf && (
                      <div className="mt-1 truncate text-xs text-ink-400">
                        Syncs with {vault.mirrorOf.baseUrl}. Turn it off under
                        Saved Remote Workspaces → Edit.
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {vault && canOpenCurrentVaultFolder({ vault, workspaceMode }) && (
                      <button
                        onClick={() => void openVaultFolder(vault.root)}
                        className="shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                      >
                        Open in {fileManagerName()}
                      </button>
                    )}
                    {/* A window on an offline copy (#1108) belongs to its
                        remote: it leaves the way a remote window does, and
                        picking another server folder needs the server. */}
                    {!vault?.mirrorOf && (
                      <button
                        onClick={() =>
                          void (workspaceMode === "remote"
                            ? changeRemoteWorkspaceVaultPath()
                            : openVaultPicker())
                        }
                        className="shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                      >
                        {workspaceMode === "remote"
                          ? "Change Remote Vault…"
                          : "Change…"}
                      </button>
                    )}
                    {(workspaceMode === "remote" || !!vault?.mirrorOf) && (
                      <button
                        onClick={() => void disconnectRemoteWorkspace()}
                        className="shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                      >
                        Return to Local Vault
                      </button>
                    )}
                    {(workspaceMode === "remote" || !!vault?.mirrorOf) && (
                      <button
                        onClick={() => void openVaultPicker()}
                        className="shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                      >
                        Open Local Vault…
                      </button>
                    )}
                    {supportsRemoteWorkspace && (
                      <button
                        onClick={() => void connectRemoteWorkspace()}
                        className="shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                      >
                        Quick Connect…
                      </button>
                    )}
                  </div>
                </div>
                {/* Local vaults only (#692): a temporary folder session writes
                    nothing into its folder, and a remote workspace's settings
                    belong to the server. */}
                {workspaceMode !== "remote" && vault && !vault.temporary && !vault.mirrorOf && (
                  <TextInputRow
                    label="Vault name"
                    description={`What the sidebar, the vault switcher and the title bar call this vault. The folder stays ${vaultFolderName(vault)} on disk; leave the field empty to use that name.`}
                    value={vaultDisplayName}
                    placeholder={vaultFolderName(vault)}
                    settingId="vault-name"
                    commitOnBlur
                    onChange={(next) => void renameVault(next)}
                  />
                )}
              </Section>

              {supportsRemoteWorkspace && (
                <Section
                  title="Saved Remote Workspaces"
                  description="Keep multiple ZenNotes servers and vaults ready to reconnect without re-entering URLs or tokens."
                  settingId="saved-remote-workspaces"
                >
                  <div className="space-y-3 px-5 py-5">
                    {/* New Remote wraps under the intro on a narrow card
                        instead of squeezing it to a word per line. */}
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
                      <div className="min-w-0 flex-1 basis-56 text-xs text-ink-500">
                        Saved connections can point at different servers or
                        different vaults on the same server.
                      </div>
                      <button
                        type="button"
                        onClick={openCreateRemoteProfile}
                        className="shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                      >
                        New Remote…
                      </button>
                    </div>
                    {remoteWorkspaceProfiles.length === 0 ? (
                      <div className="rounded-xl border border-paper-300/60 bg-paper-50/60 px-4 py-4 text-sm text-ink-500">
                        No saved remote workspaces yet. Use{" "}
                        <span className="font-medium text-ink-700">
                          Quick Connect…
                        </span>{" "}
                        once and ZenNotes will remember it here.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {remoteWorkspaceProfiles.map((profile) => {
                          const isCurrent =
                            currentRemoteProfileId === profile.id;
                          return (
                            <div
                              key={profile.id}
                              className="flex items-center justify-between gap-4 rounded-xl border border-paper-300/60 bg-paper-50/70 px-4 py-4"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <div className="truncate text-sm font-medium text-ink-900">
                                    {profile.name}
                                  </div>
                                  {isCurrent && (
                                    <span className="rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-700">
                                      {vault?.mirrorOf?.profileId === profile.id
                                        ? "Offline copy"
                                        : "Connected"}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-1 truncate text-xs text-ink-500">
                                  {profile.baseUrl}
                                </div>
                                <div className="mt-1 truncate text-xs text-ink-400">
                                  {profile.vaultPath
                                    ? profile.vaultPath
                                    : "Vault picked when connecting"}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                {!isCurrent && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void connectRemoteWorkspaceProfile(
                                        profile.id,
                                      )
                                    }
                                    className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                                  >
                                    Connect
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void openEditRemoteProfile(profile)}
                                  className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void removeRemoteProfile(profile)
                                  }
                                  className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                                >
                                  Remove
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </Section>
              )}
            </div>
          ),
        },
        {
          id: "notes",
          title: "Notes",
          description:
            "Where primary notes live, where new drawings, databases, and tasks are created, and how view preferences apply.",
          searchIds: [
            "primary-notes-location",
            "drawings-location",
            "databases-location",
            "tasks-location",
            ...(sharesLocationAvailable ? ["shares-location"] : []),
            "view-settings-scope",
          ],
          content: (
            <div className="space-y-6">
              <Section
                title="Primary Notes"
                description="Choose whether ZenNotes treats `inbox/` as the main notes area or uses the vault root directly for Obsidian-style flat vaults."
              >
                <SegmentedRow
                  label="Primary notes location"
                  description="`Inbox` keeps ZenNotes' original lifecycle structure. `Vault root` surfaces top-level markdown files and folders directly."
                  value={vaultSettings.primaryNotesLocation}
                  settingId="primary-notes-location"
                  options={[
                    { value: "inbox", label: "Inbox" },
                    { value: "root", label: "Vault root" },
                  ]}
                  onChange={(primaryNotesLocation) =>
                    void persistVaultSettings({
                      ...vaultSettings,
                      primaryNotesLocation,
                    })
                  }
                />
              </Section>
              <Section
                title="Default Locations"
                description="Where new files are created, so they don't clutter the root of your vault."
              >
                <SegmentedRow
                  label="Default drawings location"
                  description="`Primary location` uses your primary notes area, `Active note's folder` puts it beside the note you're viewing, `Specific folder` uses a folder you name inside your primary notes area."
                  value={vaultSettings.drawingsLocation?.mode ?? "primary"}
                  settingId="drawings-location"
                  options={[
                    { value: "primary", label: "Primary location" },
                    { value: "active-note", label: "Active note's folder" },
                    { value: "folder", label: "Specific folder" },
                  ]}
                  onChange={(mode) =>
                    void persistVaultSettings({
                      ...vaultSettings,
                      drawingsLocation: {
                        ...vaultSettings.drawingsLocation,
                        mode,
                      },
                    })
                  }
                />
                {vaultSettings.drawingsLocation?.mode === "folder" && (
                  <TextInputRow
                    label="Drawings folder"
                    description={`A folder inside your primary notes area, e.g. \`Drawings\`. ${specificFolderOutcome(vaultSettings.drawingsLocation?.folder, vaultSettings, "drawings")}`}
                    value={vaultSettings.drawingsLocation?.folder ?? ""}
                    placeholder="Drawings"
                    settingId="drawings-folder"
                    folderChoices={primaryFolders}
                    commitOnBlur
                    onChange={(next) =>
                      void persistVaultSettings({
                        ...vaultSettings,
                        drawingsLocation: {
                          mode: "folder",
                          folder: next ?? "",
                        },
                      })
                    }
                  />
                )}
                <SegmentedRow
                  label="Default databases location"
                  description="Where new databases and Kanban boards are created."
                  value={vaultSettings.databasesLocation?.mode ?? "primary"}
                  settingId="databases-location"
                  options={[
                    { value: "primary", label: "Primary location" },
                    { value: "active-note", label: "Active note's folder" },
                    { value: "folder", label: "Specific folder" },
                  ]}
                  onChange={(mode) =>
                    void persistVaultSettings({
                      ...vaultSettings,
                      databasesLocation: {
                        ...vaultSettings.databasesLocation,
                        mode,
                      },
                    })
                  }
                />
                {vaultSettings.databasesLocation?.mode === "folder" && (
                  <TextInputRow
                    label="Databases folder"
                    description={`A folder inside your primary notes area, e.g. \`Databases\`. ${specificFolderOutcome(vaultSettings.databasesLocation?.folder, vaultSettings, "databases")}`}
                    value={vaultSettings.databasesLocation?.folder ?? ""}
                    placeholder="Databases"
                    settingId="databases-folder"
                    folderChoices={primaryFolders}
                    commitOnBlur
                    onChange={(next) =>
                      void persistVaultSettings({
                        ...vaultSettings,
                        databasesLocation: {
                          mode: "folder",
                          folder: next ?? "",
                        },
                      })
                    }
                  />
                )}
                <SegmentedRow
                  label="Default tasks location"
                  description={newTasksLocationDescription(vaultSettings)}
                  value={vaultSettings.tasksLocation?.mode ?? "primary"}
                  settingId="tasks-location"
                  options={[
                    { value: "primary", label: "Primary location" },
                    { value: "active-note", label: "Active note's folder" },
                    { value: "folder", label: "Specific folder" },
                  ]}
                  onChange={(mode) =>
                    void persistVaultSettings({
                      ...vaultSettings,
                      tasksLocation: { ...vaultSettings.tasksLocation, mode },
                    })
                  }
                />
                {vaultSettings.tasksLocation?.mode === "folder" && (
                  <TextInputRow
                    label="Tasks folder"
                    description={`A folder inside your primary notes area, e.g. \`Tasks\` or \`Projects/Inbox\`. ${specificFolderOutcome(vaultSettings.tasksLocation?.folder, vaultSettings, "task files")}`}
                    value={vaultSettings.tasksLocation?.folder ?? ""}
                    placeholder="Tasks"
                    settingId="tasks-folder"
                    folderChoices={primaryFolders}
                    commitOnBlur
                    onChange={(next) =>
                      void persistVaultSettings({
                        ...vaultSettings,
                        tasksLocation: { mode: "folder", folder: next ?? "" },
                      })
                    }
                  />
                )}
                {sharesLocationAvailable && (
                  <SegmentedRow
                    label="Default shares location"
                    description="Where a page or text shared from Safari and other apps with Share > ZenNotes is filed. `Specific folder` uses a folder you name inside your primary notes area."
                    value={vaultSettings.sharesLocation?.mode ?? "quick"}
                    settingId="shares-location"
                    options={[
                      { value: "quick", label: "Quick Notes" },
                      { value: "primary", label: "Primary location" },
                      { value: "folder", label: "Specific folder" },
                    ]}
                    onChange={(mode) =>
                      void persistVaultSettings({
                        ...vaultSettings,
                        sharesLocation: { ...vaultSettings.sharesLocation, mode },
                      })
                    }
                  />
                )}
                {sharesLocationAvailable &&
                  vaultSettings.sharesLocation?.mode === "folder" && (
                    <TextInputRow
                      label="Shares folder"
                      description={`A folder inside your primary notes area, e.g. \`Clippings\`. Shares go to ${specificFolderDestinationLabel(vaultSettings.sharesLocation?.folder, vaultSettings)}.`}
                      value={vaultSettings.sharesLocation?.folder ?? ""}
                      placeholder="Clippings"
                      settingId="shares-folder"
                      folderChoices={primaryFolders}
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          sharesLocation: { mode: "folder", folder: next ?? "" },
                        })
                      }
                    />
                  )}
              </Section>
              <Section
                title="View settings"
                description="Whether note-list & view preferences are shared across all vaults or kept per vault."
              >
                <SegmentedRow
                  label="Apply view settings"
                  description="`Global` uses one set of view preferences (sort order, grouping, the Tasks view, kanban columns, …) everywhere. `Per vault` lets each vault keep its own, saved in its `.zennotes/`."
                  value={viewSettingsScope}
                  settingId="view-settings-scope"
                  options={[
                    { value: "global", label: "Global" },
                    { value: "vault", label: "Per vault" },
                  ]}
                  onChange={(next) =>
                    setViewSettingsScope(next as "global" | "vault")
                  }
                />
              </Section>
            </div>
          ),
        },
        {
          id: "periodic",
          title: "Periodic notes",
          description:
            "Daily, weekly, and monthly note workflows, plus the calendar panel.",
          searchIds: [
            "enable-daily-notes",
            "daily-notes-directory",
            "daily-note-title-pattern",
            "daily-note-locale",
            "daily-note-pattern-support",
            "daily-note-pattern-reset",
            "open-todays-daily-note",
            "daily-notes-template",
            "daily-notes-tasks-due-on-date",
            "daily-notes-rollover",
            "enable-weekly-notes",
            "weekly-notes-directory",
            "weekly-note-title-pattern",
            "weekly-note-locale",
            "weekly-note-pattern-support",
            "weekly-note-pattern-reset",
            "weekly-notes-template",
            "open-this-week-note",
            "enable-monthly-notes",
            "monthly-notes-directory",
            "monthly-note-title-pattern",
            "monthly-note-locale",
            "monthly-note-pattern-support",
            "monthly-note-pattern-reset",
            "monthly-notes-template",
            "open-this-month-note",
            "auto-calendar-panel",
            "calendar-week-start",
            "calendar-week-numbers",
          ],
          content: (
            <div className="space-y-6">
              <Section
                title="Daily Notes"
                description="Create one note per day with a simple date title and keep them in a dedicated directory."
              >
                <ToggleRow
                  label="Enable daily notes"
                  description="Adds a dedicated daily-notes workflow without changing ordinary note creation."
                  value={vaultSettings.dailyNotes.enabled}
                  settingId="enable-daily-notes"
                  onChange={(enabled) =>
                    void persistVaultSettings({
                      ...vaultSettings,
                      dailyNotes: {
                        ...vaultSettings.dailyNotes,
                        enabled,
                      },
                    })
                  }
                />
                {vaultSettings.dailyNotes.enabled && (
                  <>
                    <TextInputRow
                      label="Daily notes directory pattern"
                      description="Stored inside your primary notes area. The default is `Daily Notes`."
                      value={vaultSettings.dailyNotes.directory}
                      placeholder={DEFAULT_DAILY_NOTES_DIRECTORY}
                      settingId="daily-notes-directory"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          dailyNotes: {
                            ...vaultSettings.dailyNotes,
                            directory: normalizeDailyNotesDirectory(next),
                          },
                        })
                      }
                    />
                    <TextInputRow
                      label="Daily note naming pattern"
                      description="Used as the daily note title and filename. The default is `yyyy-MM-dd`."
                      value={
                        vaultSettings.dailyNotes.titlePattern ??
                        DEFAULT_DAILY_NOTE_TITLE_PATTERN
                      }
                      placeholder={DEFAULT_DAILY_NOTE_TITLE_PATTERN}
                      settingId="daily-note-title-pattern"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          dailyNotes: {
                            ...vaultSettings.dailyNotes,
                            titlePattern: normalizeDailyNoteTitlePattern(next),
                          },
                        })
                      }
                    />
                    <TextInputRow
                      label="Daily note locale"
                      description="Used for localized month and weekday names. Use `system`, `en-US`, or `pt-BR`."
                      value={
                        vaultSettings.dailyNotes.locale ??
                        DEFAULT_DAILY_NOTE_LOCALE
                      }
                      placeholder={DEFAULT_DAILY_NOTE_LOCALE}
                      settingId="daily-note-locale"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          dailyNotes: {
                            ...vaultSettings.dailyNotes,
                            locale: normalizeDailyNoteLocale(next),
                          },
                        })
                      }
                    />
                    <DateNotePatternResetRow
                      kind="daily"
                      settingId="daily-note-pattern-reset"
                      isDefault={
                        vaultSettings.dailyNotes.directory ===
                          DEFAULT_DAILY_NOTES_DIRECTORY &&
                        (vaultSettings.dailyNotes.titlePattern ??
                          DEFAULT_DAILY_NOTE_TITLE_PATTERN) ===
                          DEFAULT_DAILY_NOTE_TITLE_PATTERN &&
                        (vaultSettings.dailyNotes.locale ??
                          DEFAULT_DAILY_NOTE_LOCALE) ===
                          DEFAULT_DAILY_NOTE_LOCALE
                      }
                      onReset={() =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          dailyNotes: {
                            ...vaultSettings.dailyNotes,
                            directory: DEFAULT_DAILY_NOTES_DIRECTORY,
                            titlePattern: DEFAULT_DAILY_NOTE_TITLE_PATTERN,
                            locale: DEFAULT_DAILY_NOTE_LOCALE,
                          },
                        })
                      }
                    />
                    <DateNotePatternSupportRow
                      kind="daily"
                      settingId="daily-note-pattern-support"
                    />
                    <TemplateSelectRow
                      label="Daily note template"
                      description="Applied when a daily note is created. None creates a blank note."
                      value={vaultSettings.dailyNotes.templateId}
                      templates={allTemplates}
                      settingId="daily-notes-template"
                      onChange={(templateId) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          dailyNotes: {
                            ...vaultSettings.dailyNotes,
                            templateId,
                          },
                        })
                      }
                    />
                    <ToggleRow
                      label="Tasks are due on the note's date"
                      description="A task written inside a daily note is due that day automatically, in the Tasks list, board and calendar and on Home, without typing a due date. An explicit `due:YYYY-MM-DD` still wins."
                      value={
                        vaultSettings.dailyNotes.tasksDueOnNoteDate !== false
                      }
                      settingId="daily-notes-tasks-due-on-date"
                      onChange={(on) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          dailyNotes: {
                            ...vaultSettings.dailyNotes,
                            tasksDueOnNoteDate: on,
                          },
                        })
                      }
                    />
                    <ToggleRow
                      label="Roll over unfinished tasks to today"
                      description="When today's daily note opens, move every unchecked task from previous daily notes into it. Checked tasks stay where they are."
                      value={
                        vaultSettings.dailyNotes.rolloverUnfinishedTasks ===
                        true
                      }
                      settingId="daily-notes-rollover"
                      onChange={(on) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          dailyNotes: {
                            ...vaultSettings.dailyNotes,
                            rolloverUnfinishedTasks: on,
                          },
                        })
                      }
                    />
                    <div
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4"
                      {...settingsSearchTargetProps("open-todays-daily-note")}
                    >
                      <div className="min-w-0 flex-1 basis-56">
                        <div className="text-sm font-medium text-ink-900">
                          Open today's daily note
                        </div>
                        <div className="mt-1 text-xs leading-5 text-ink-500">
                          Opens today's note if it exists, otherwise creates it
                          with a YYYY-MM-DD title.
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!vaultSettings.dailyNotes.enabled}
                        onClick={() => void openTodayDailyNote()}
                        className={[
                          "shrink-0 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors",
                          vaultSettings.dailyNotes.enabled
                            ? "border-paper-300/70 bg-paper-100/80 text-ink-800 hover:bg-paper-200"
                            : "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400",
                        ].join(" ")}
                      >
                        Open today
                      </button>
                    </div>
                  </>
                )}
              </Section>

              <Section
                title="Weekly Notes"
                description="Create one note per ISO week with a configurable title and keep it in a dedicated directory."
              >
                <ToggleRow
                  label="Enable weekly notes"
                  description="Adds a dedicated weekly-notes workflow alongside daily notes."
                  value={vaultSettings.weeklyNotes.enabled}
                  settingId="enable-weekly-notes"
                  onChange={(enabled) =>
                    void persistVaultSettings({
                      ...vaultSettings,
                      weeklyNotes: {
                        ...vaultSettings.weeklyNotes,
                        enabled,
                      },
                    })
                  }
                />
                {vaultSettings.weeklyNotes.enabled && (
                  <>
                    <TextInputRow
                      label="Weekly notes directory pattern"
                      description="Stored inside your primary notes area. The default is `Weekly Notes`."
                      value={vaultSettings.weeklyNotes.directory}
                      placeholder={DEFAULT_WEEKLY_NOTES_DIRECTORY}
                      settingId="weekly-notes-directory"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          weeklyNotes: {
                            ...vaultSettings.weeklyNotes,
                            directory: normalizeWeeklyNotesDirectory(next),
                          },
                        })
                      }
                    />
                    <TextInputRow
                      label="Weekly note naming pattern"
                      description="Used as the weekly note title and filename. The default is `yyyy-'W'ww`."
                      value={
                        vaultSettings.weeklyNotes.titlePattern ??
                        DEFAULT_WEEKLY_NOTE_TITLE_PATTERN
                      }
                      placeholder={DEFAULT_WEEKLY_NOTE_TITLE_PATTERN}
                      settingId="weekly-note-title-pattern"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          weeklyNotes: {
                            ...vaultSettings.weeklyNotes,
                            titlePattern: normalizeWeeklyNoteTitlePattern(next),
                          },
                        })
                      }
                    />
                    <TextInputRow
                      label="Weekly note locale"
                      description="Used for localized month and weekday names. Use `system`, `en-US`, or `pt-BR`."
                      value={
                        vaultSettings.weeklyNotes.locale ??
                        DEFAULT_WEEKLY_NOTE_LOCALE
                      }
                      placeholder={DEFAULT_WEEKLY_NOTE_LOCALE}
                      settingId="weekly-note-locale"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          weeklyNotes: {
                            ...vaultSettings.weeklyNotes,
                            locale: normalizeWeeklyNoteLocale(next),
                          },
                        })
                      }
                    />
                    <DateNotePatternResetRow
                      kind="weekly"
                      settingId="weekly-note-pattern-reset"
                      isDefault={
                        vaultSettings.weeklyNotes.directory ===
                          DEFAULT_WEEKLY_NOTES_DIRECTORY &&
                        (vaultSettings.weeklyNotes.titlePattern ??
                          DEFAULT_WEEKLY_NOTE_TITLE_PATTERN) ===
                          DEFAULT_WEEKLY_NOTE_TITLE_PATTERN &&
                        (vaultSettings.weeklyNotes.locale ??
                          DEFAULT_WEEKLY_NOTE_LOCALE) ===
                          DEFAULT_WEEKLY_NOTE_LOCALE
                      }
                      onReset={() =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          weeklyNotes: {
                            ...vaultSettings.weeklyNotes,
                            directory: DEFAULT_WEEKLY_NOTES_DIRECTORY,
                            titlePattern: DEFAULT_WEEKLY_NOTE_TITLE_PATTERN,
                            locale: DEFAULT_WEEKLY_NOTE_LOCALE,
                          },
                        })
                      }
                    />
                    <DateNotePatternSupportRow
                      kind="weekly"
                      settingId="weekly-note-pattern-support"
                    />
                    <TemplateSelectRow
                      label="Weekly note template"
                      description="Applied when a weekly note is created. None creates a blank note."
                      value={vaultSettings.weeklyNotes.templateId}
                      templates={allTemplates}
                      settingId="weekly-notes-template"
                      onChange={(templateId) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          weeklyNotes: {
                            ...vaultSettings.weeklyNotes,
                            templateId,
                          },
                        })
                      }
                    />
                    <div
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4"
                      {...settingsSearchTargetProps("open-this-week-note")}
                    >
                      <div className="min-w-0 flex-1 basis-56">
                        <div className="text-sm font-medium text-ink-900">
                          Open this week's note
                        </div>
                        <div className="mt-1 text-xs leading-5 text-ink-500">
                          Opens this week's note if it exists, otherwise creates
                          it with the configured weekly title pattern.
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!vaultSettings.weeklyNotes.enabled}
                        onClick={() => void openThisWeekWeeklyNote()}
                        className={[
                          "shrink-0 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors",
                          vaultSettings.weeklyNotes.enabled
                            ? "border-paper-300/70 bg-paper-100/80 text-ink-800 hover:bg-paper-200"
                            : "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400",
                        ].join(" ")}
                      >
                        Open this week
                      </button>
                    </div>
                  </>
                )}
                {(vaultSettings.dailyNotes.enabled ||
                  vaultSettings.weeklyNotes.enabled) && (
                  <>
                    <ToggleRow
                      label="Show calendar in daily & weekly notes"
                      description="Auto-open a calendar panel on the right while viewing a daily or weekly note, for jumping between dates. Toggle it anytime with the calendar icon or the leader-c shortcut."
                      value={autoCalendarPanel}
                      settingId="auto-calendar-panel"
                      onChange={setAutoCalendarPanel}
                    />
                    <SegmentedRow
                      label="Calendar starts week on"
                      description="Which weekday the calendar grid begins with."
                      value={calendarWeekStart}
                      settingId="calendar-week-start"
                      options={[
                        { value: "monday", label: "Monday" },
                        { value: "sunday", label: "Sunday" },
                        { value: "locale", label: "Locale" },
                      ]}
                      onChange={setCalendarWeekStart}
                    />
                    <ToggleRow
                      label="Show week numbers"
                      description="Display the ISO week-number column in the calendar. Click a week number to open or create its weekly note."
                      value={calendarShowWeekNumbers}
                      settingId="calendar-week-numbers"
                      onChange={setCalendarShowWeekNumbers}
                    />
                  </>
                )}
              </Section>
              <Section
                title="Monthly Notes"
                description="Create one note per calendar month with a configurable title and keep it in a dedicated directory. Handy for monthly reviews and reflections."
              >
                <ToggleRow
                  label="Enable monthly notes"
                  description="Adds a dedicated monthly-notes workflow alongside daily and weekly notes."
                  value={vaultSettings.monthlyNotes.enabled}
                  settingId="enable-monthly-notes"
                  onChange={(enabled) =>
                    void persistVaultSettings({
                      ...vaultSettings,
                      monthlyNotes: {
                        ...vaultSettings.monthlyNotes,
                        enabled,
                      },
                    })
                  }
                />
                {vaultSettings.monthlyNotes.enabled && (
                  <>
                    <TextInputRow
                      label="Monthly notes directory pattern"
                      description="Stored inside your primary notes area. The default is `Monthly Notes`."
                      value={vaultSettings.monthlyNotes.directory}
                      placeholder={DEFAULT_MONTHLY_NOTES_DIRECTORY}
                      settingId="monthly-notes-directory"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          monthlyNotes: {
                            ...vaultSettings.monthlyNotes,
                            directory: normalizeMonthlyNotesDirectory(next),
                          },
                        })
                      }
                    />
                    <TextInputRow
                      label="Monthly note naming pattern"
                      description="Used as the monthly note title and filename. The default is `yyyy-MM`."
                      value={
                        vaultSettings.monthlyNotes.titlePattern ??
                        DEFAULT_MONTHLY_NOTE_TITLE_PATTERN
                      }
                      placeholder={DEFAULT_MONTHLY_NOTE_TITLE_PATTERN}
                      settingId="monthly-note-title-pattern"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          monthlyNotes: {
                            ...vaultSettings.monthlyNotes,
                            titlePattern:
                              normalizeMonthlyNoteTitlePattern(next),
                          },
                        })
                      }
                    />
                    <TextInputRow
                      label="Monthly note locale"
                      description="Used for localized month names. Use `system`, `en-US`, or `pt-BR`."
                      value={
                        vaultSettings.monthlyNotes.locale ??
                        DEFAULT_MONTHLY_NOTE_LOCALE
                      }
                      placeholder={DEFAULT_MONTHLY_NOTE_LOCALE}
                      settingId="monthly-note-locale"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          monthlyNotes: {
                            ...vaultSettings.monthlyNotes,
                            locale: normalizeMonthlyNoteLocale(next),
                          },
                        })
                      }
                    />
                    <DateNotePatternResetRow
                      kind="monthly"
                      settingId="monthly-note-pattern-reset"
                      isDefault={
                        vaultSettings.monthlyNotes.directory ===
                          DEFAULT_MONTHLY_NOTES_DIRECTORY &&
                        (vaultSettings.monthlyNotes.titlePattern ??
                          DEFAULT_MONTHLY_NOTE_TITLE_PATTERN) ===
                          DEFAULT_MONTHLY_NOTE_TITLE_PATTERN &&
                        (vaultSettings.monthlyNotes.locale ??
                          DEFAULT_MONTHLY_NOTE_LOCALE) ===
                          DEFAULT_MONTHLY_NOTE_LOCALE
                      }
                      onReset={() =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          monthlyNotes: {
                            ...vaultSettings.monthlyNotes,
                            directory: DEFAULT_MONTHLY_NOTES_DIRECTORY,
                            titlePattern: DEFAULT_MONTHLY_NOTE_TITLE_PATTERN,
                            locale: DEFAULT_MONTHLY_NOTE_LOCALE,
                          },
                        })
                      }
                    />
                    <DateNotePatternSupportRow
                      kind="monthly"
                      settingId="monthly-note-pattern-support"
                    />
                    <TemplateSelectRow
                      label="Monthly note template"
                      description="Applied when a monthly note is created. None creates a blank note."
                      value={vaultSettings.monthlyNotes.templateId}
                      templates={allTemplates}
                      settingId="monthly-notes-template"
                      onChange={(templateId) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          monthlyNotes: {
                            ...vaultSettings.monthlyNotes,
                            templateId,
                          },
                        })
                      }
                    />
                    <div
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4"
                      {...settingsSearchTargetProps("open-this-month-note")}
                    >
                      <div className="min-w-0 flex-1 basis-56">
                        <div className="text-sm font-medium text-ink-900">
                          Open this month's note
                        </div>
                        <div className="mt-1 text-xs leading-5 text-ink-500">
                          Opens this month's note if it exists, otherwise
                          creates it with the configured monthly title pattern.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void openThisMonthMonthlyNote()}
                        className="shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                      >
                        Open this month
                      </button>
                    </div>
                  </>
                )}
              </Section>
            </div>
          ),
        },
        {
          id: "folders",
          title: "Folders",
          description:
            "Rename the built-in folders and the Tasks view as they appear in the UI, and choose which folder on disk each system folder uses.",
          searchIds: [
            "inbox-label",
            "quick-notes-label",
            "archive-label",
            "trash-label",
            "tasks-label",
            "inbox-path",
            "quick-path",
            "archive-path",
            "trash-path",
          ],
          content: (
            <div className="space-y-6">
              <Section
                title="System Folders"
                description="Customize how the built-in folders and the Tasks view are named in the UI. This changes labels only: the internal folder ids stay `inbox`, `quick`, `archive`, and `trash`, even when primary notes live at the vault root."
              >
                <TextInputRow
                  label="Inbox label"
                  description="Shown in the sidebar, breadcrumbs, commands, and note actions."
                  value={systemFolderLabels.inbox ?? ""}
                  placeholder={DEFAULT_SYSTEM_FOLDER_LABELS.inbox}
                  settingId="inbox-label"
                  onChange={(next) => setSystemFolderLabel("inbox", next)}
                />
                <TextInputRow
                  label="Quick Notes label"
                  description="Display name for the quick-capture area."
                  value={systemFolderLabels.quick ?? ""}
                  placeholder={DEFAULT_SYSTEM_FOLDER_LABELS.quick}
                  settingId="quick-notes-label"
                  onChange={(next) => setSystemFolderLabel("quick", next)}
                />
                <TextInputRow
                  label="Archive label"
                  description="Display name for cold-storage notes."
                  value={systemFolderLabels.archive ?? ""}
                  placeholder={DEFAULT_SYSTEM_FOLDER_LABELS.archive}
                  settingId="archive-label"
                  onChange={(next) => setSystemFolderLabel("archive", next)}
                />
                <TextInputRow
                  label="Trash label"
                  description="Display name for deleted-note recovery."
                  value={systemFolderLabels.trash ?? ""}
                  placeholder={DEFAULT_SYSTEM_FOLDER_LABELS.trash}
                  settingId="trash-label"
                  onChange={(next) => setSystemFolderLabel("trash", next)}
                />
                <TextInputRow
                  label="Tasks label"
                  description="Display name for the vault-wide Tasks view in the sidebar, tab, title bar, and command palette."
                  value={systemFolderLabels.tasks ?? ""}
                  placeholder={DEFAULT_SYSTEM_FOLDER_LABELS.tasks}
                  settingId="tasks-label"
                  onChange={(next) => setSystemFolderLabel("tasks", next)}
                />
                <InlineNote>
                  Current labels:{" "}
                  {getSystemFolderLabel("quick", systemFolderLabels)},{" "}
                  {getSystemFolderLabel("inbox", systemFolderLabels)},{" "}
                  {getSystemFolderLabel("archive", systemFolderLabels)},{" "}
                  {getSystemFolderLabel("trash", systemFolderLabels)}, and{" "}
                  {getSystemFolderLabel("tasks", systemFolderLabels)}.
                </InlineNote>
              </Section>
              <Section
                title="Folder Paths"
                description="Point each system folder at a directory in your vault: one folder name at the top level, not a nested path. Leave empty for the default. Changing a path does not move existing notes."
              >
                <div className="space-y-6">
                  {(
                    [
                      {
                        key: "inbox" as const,
                        label: "Inbox path",
                        desc: "Main notes area.",
                      },
                      {
                        key: "quick" as const,
                        label: "Quick Notes path",
                        desc: "Quick-capture folder.",
                      },
                      {
                        key: "archive" as const,
                        label: "Archive path",
                        desc: "Cold-storage notes.",
                      },
                      {
                        key: "trash" as const,
                        label: "Trash path",
                        desc: "Deleted-note recovery.",
                      },
                    ] as const
                  ).map(({ key, label, desc }) => (
                    <TextInputRow
                      key={key}
                      label={label}
                      description={desc}
                      value={vaultSettings.systemFolderPaths?.[key] ?? ""}
                      placeholder={DEFAULT_FOLDER_PATHS[key]}
                      settingId={`${key}-path`}
                      commitOnBlur
                      issue={folderPathIssues[key] ?? null}
                      onChange={(next) => {
                        const trimmed = (next ?? "").trim();
                        // Say why, rather than saving nothing and letting the
                        // field snap back to its old value. The normalizer on
                        // the way in drops what it does not like, which is
                        // right for a hand-edited file and silent for a person
                        // typing (#533).
                        const problem = describeSystemFolderPathIssue(
                          key,
                          trimmed,
                          vaultSettings.systemFolderPaths,
                        );
                        setFolderPathIssues((current) => ({
                          ...current,
                          [key]: problem,
                        }));
                        if (problem) return;
                        void persistVaultSettings({
                          ...vaultSettings,
                          systemFolderPaths: {
                            ...vaultSettings.systemFolderPaths,
                            [key]: trimmed || undefined,
                          },
                        });
                      }}
                    />
                  ))}
                  <InlineNote>
                    Resolved paths:{" "}
                    {(["inbox", "quick", "archive", "trash"] as const)
                      .map((f) =>
                        resolveFolderPath(f, vaultSettings.systemFolderPaths),
                      )
                      .join(", ")}
                    .
                  </InlineNote>
                </div>
              </Section>
            </div>
          ),
        },
        {
          id: "search",
          title: "Search",
          description: "What searching notes lists, and what powers it.",
          searchIds: [
            "search-tagged-blocks",
            "vault-text-search-backend",
            "ripgrep-binary-path",
            "fzf-binary-path",
          ],
          content: (
            <div className="space-y-6">
              <Section
                title="Note search"
                description="What the Search notes palette lists."
              >
                <ToggleRow
                  label="Show tagged blocks in note search"
                  description="When your query has a #tag, list up to two tagged blocks under each note (the list item, paragraph or section carrying the tag), with a row that opens the rest in the Tags view. Off keeps one row per note."
                  value={searchTaggedBlocks}
                  settingId="search-tagged-blocks"
                  onChange={setSearchTaggedBlocks}
                />
              </Section>
              <Section
                title="Search"
                description="Choose how vault-wide text search is powered."
              >
                <SegmentedRow
                  label="Vault text search backend"
                  description="Auto prefers fzf when available, then ripgrep, and falls back to the built-in searcher."
                  value={vaultTextSearchBackend}
                  settingId="vault-text-search-backend"
                  options={[
                    { value: "auto", label: "Auto" },
                    { value: "builtin", label: "Built-in" },
                    { value: "ripgrep", label: "ripgrep" },
                    { value: "fzf", label: "fzf" },
                  ]}
                  onChange={(next) =>
                    setVaultTextSearchBackend(
                      next as VaultTextSearchBackendPreference,
                    )
                  }
                />
                <TextInputRow
                  label="ripgrep binary path"
                  description="Optional. Leave blank to use `rg` from your PATH."
                  value={ripgrepBinaryPath ?? ""}
                  placeholder="/custom/bin/rg"
                  settingId="ripgrep-binary-path"
                  onChange={(next) => setRipgrepBinaryPath(next)}
                />
                <TextInputRow
                  label="fzf binary path"
                  description="Optional. Leave blank to use `fzf` from your PATH."
                  value={fzfBinaryPath ?? ""}
                  placeholder="/custom/bin/fzf"
                  settingId="fzf-binary-path"
                  onChange={(next) => setFzfBinaryPath(next)}
                />
                <InlineNote>
                  Runtime backend:{" "}
                  {resolvedVaultTextSearchBackendLabel(
                    resolvedVaultTextSearchBackend,
                  )}
                </InlineNote>
                <InlineNote>{resolvedVaultTextSearchMessage}</InlineNote>
                <InlineNote>
                  {vaultTextSearchCapabilities == null
                    ? "Checking configured search tools…"
                    : availableVaultTextSearchTools.length > 0
                      ? `Available with the current paths: ${availableVaultTextSearchTools.join(", ")}.`
                      : "No usable ripgrep or fzf binary was detected from the configured paths or PATH. ZenNotes will use the built-in search backend."}
                </InlineNote>
              </Section>
            </div>
          ),
        },
      ],
    },
    {
      id: "templates",
      title: "Templates",
      description:
        "Built-in templates plus your own. Create a note from any of them with `Space t`, `:template`, or the command palette.",
      keywords: [
        "templates",
        "template",
        "adr",
        "rfc",
        "meeting",
        "daily",
        "weekly",
        "journal",
        "custom",
        "scaffold",
        "boilerplate",
        "folder",
        "obsidian",
      ],
      searchItems: [
        {
          id: "templates-folder",
          title: "Template folder",
          description: "Notes in a folder become templates.",
          keywords: [
            "template folder",
            "templates folder",
            "folder",
            "obsidian",
            "notes as templates",
            "placeholder",
          ],
          available: supportsTemplateFolder,
        },
        {
          id: "templates-list",
          title: "Template library",
          description: "Browse built-in templates and manage your custom ones.",
          keywords: ["templates", "library", "built-in", "custom"],
        },
        {
          id: "templates-new",
          title: "Create a custom template",
          description: "Author a new template stored in .zennotes/templates.",
          keywords: ["template", "new", "create", "custom"],
          available: supportsCustomTemplates,
        },
      ],
      content: (
        <div className="space-y-6">
          {supportsTemplateFolder && (
            <Section title="Template folder">
              <TemplateFolderRow settingId="templates-folder" />
            </Section>
          )}
          <Section
            title="Templates"
            description="Pick any of these from the template picker (`Space t`, `:template`). Built-in templates are read-only; your custom ones can be edited or deleted."
            settingId="templates-list"
          >
            {supportsCustomTemplates ? (
              <div
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4"
                {...settingsSearchTargetProps("templates-new")}
              >
                <div className="min-w-0 flex-1 basis-56">
                  <div className="text-sm font-medium text-ink-900">
                    Create a custom template
                  </div>
                  <div className="mt-1 text-xs leading-5 text-ink-500">
                    Stored as a markdown file in `.zennotes/templates`.
                  </div>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setTemplateEditor({})}
                  className="shrink-0"
                >
                  New template
                </Button>
              </div>
            ) : (
              <InlineNote>
                Custom templates need ZenNotes server 2.46 or later. Update the
                server and{" "}
                {workspaceMode === "remote"
                  ? "reconnect this workspace"
                  : "reload"}
                ; built-in templates still work here.
              </InlineNote>
            )}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-paper-300/40 px-5 py-4">
              <div className="min-w-0 flex-1 basis-56">
                <div className="text-sm font-medium text-ink-900">
                  {hideBuiltinTemplates
                    ? "Built-in templates are hidden"
                    : "Built-in templates"}
                </div>
                <div className="mt-1 text-xs leading-5 text-ink-500">
                  {hideBuiltinTemplates
                    ? "The shipped templates are hidden from the picker and palette. Your custom ones still show. Restore them anytime."
                    : "Hide every shipped template from the picker and palette. Your custom templates are unaffected."}
                </div>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void toggleBuiltinTemplates()}
                className="shrink-0"
              >
                {hideBuiltinTemplates
                  ? "Restore built-in templates"
                  : "Remove built-in templates"}
              </Button>
            </div>
            {allTemplates.map((template) => (
              <div
                key={template.id}
                data-template-source={templateSource(template)}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-3"
              >
                <div className="min-w-0 flex-1 basis-56">
                  <div className="text-sm font-medium text-ink-900">
                    {template.name}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-ink-500">
                    {templateSource(template) === "folder"
                      ? template.sourcePath
                      : template.category}
                    {template.description ? ` · ${template.description}` : ""}
                  </div>
                </div>
                <div className="flex max-w-full flex-wrap items-center gap-2">
                  {templateSource(template) === "folder" ? (
                    <>
                      <span
                        className="max-w-xs truncate rounded-md bg-paper-200 px-2 py-1 text-xs text-ink-500"
                        title="Template folder"
                      >
                        {templateSourceLabel(template)}
                      </span>
                      <button
                        type="button"
                        onClick={() => openTemplateNote(template)}
                        className="rounded-lg border border-paper-300/70 bg-paper-100/80 px-3 py-1.5 text-xs font-medium text-ink-800 hover:bg-paper-200"
                      >
                        Open
                      </button>
                    </>
                  ) : (
                    <>
                      {template.builtin && (
                        <span className="rounded-md bg-paper-200 px-2 py-1 text-xs uppercase tracking-wide text-ink-400">
                          Built-in
                        </span>
                      )}
                      {!template.builtin && template.builtinId && (
                        <span className="rounded-md bg-paper-200 px-2 py-1 text-xs uppercase tracking-wide text-ink-400">
                          Customized
                        </span>
                      )}
                      {template.builtin ? (
                        supportsCustomTemplates && (
                          <button
                            type="button"
                            onClick={() => editBuiltinTemplate(template)}
                            className="rounded-lg border border-paper-300/70 bg-paper-100/80 px-3 py-1.5 text-xs font-medium text-ink-800 hover:bg-paper-200"
                          >
                            Edit
                          </button>
                        )
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void openTemplateEditor(template)}
                            className="rounded-lg border border-paper-300/70 bg-paper-100/80 px-3 py-1.5 text-xs font-medium text-ink-800 hover:bg-paper-200"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void removeTemplate(template)}
                            className="rounded-lg border border-red-500/30 bg-paper-100/80 px-3 py-1.5 text-xs font-medium text-[rgb(var(--z-red))] hover:bg-red-500/10"
                          >
                            {template.builtinId ? "Reset" : "Delete"}
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))}
          </Section>
        </div>
      ),
    },
    {
      // The id stays `mcp`: it is what a remembered category and every search
      // jump name. The page is called Connectors because it now holds both
      // ways an agent reaches a vault, and the docs use that word.
      id: "mcp",
      title: "Connectors",
      description:
        "Let AI agents work in your vault, through agent skills and the MCP server.",
      keywords: [
        "connectors",
        "connector",
        "skills",
        "agent skills",
        "ai",
        "assistant",
        "cursor",
        "gemini",
        "copilot",
        "hermes",
        "opencode",
        "mcp",
        "claude",
        "claude code",
        "claude desktop",
        "code tab",
        "codex",
        "anthropic",
        "openai",
        "integration",
        "agent",
        "model context protocol",
      ],
      searchItems: [
        {
          id: "agent-skills",
          title: "Agent skills",
          description:
            "Teach an agent how this vault’s notes, tasks and databases are written.",
          keywords: [
            "skills",
            "agent",
            "connectors",
            "claude",
            "codex",
            "cursor",
            "gemini",
            "copilot",
            "hermes",
            "opencode",
            "install",
            "uninstall",
            "save a copy",
          ],
        },
        {
          id: "mcp-server",
          title: "MCP server",
          description:
            "ZenNotes bundles a local MCP server that connected clients use.",
          keywords: ["mcp", "server", "runtime", "command"],
        },
        {
          id: "mcp-integrations",
          title: "MCP integrations",
          description: "Pick the clients you want connected to this vault.",
          keywords: [
            "mcp",
            "claude",
            "codex",
            "client",
            "install",
            "uninstall",
          ],
        },
        {
          id: "mcp-server-token",
          title: "MCP server token",
          description:
            "Let assistants use the auth token of the ZenNotes Server this vault is on.",
          keywords: [
            "token",
            "auth",
            "server",
            "remote",
            "credentials",
            "zn connect",
            "share",
            "assistant",
          ],
        },
        {
          id: "review-agent-edits",
          title: "Review agent edits",
          description:
            "Keep what a note said before an assistant edits it through MCP, so you can accept or reject each change.",
          keywords: [
            "review",
            "agent",
            "assistant",
            "ai",
            "changes",
            "diff",
            "accept",
            "reject",
            "mcp",
          ],
        },
        {
          id: "mcp-instructions",
          title: "MCP instructions",
          description:
            "Edit the system prompt ZenNotes ships to any connected MCP client.",
          keywords: ["mcp", "prompt", "instructions", "system prompt"],
        },
      ],
      content: <McpSettings />,
    },
    {
      id: "cli",
      title: "CLI",
      description:
        "Install the `zn` command-line tool for terminal workflows, MCP, and launcher integrations like Raycast.",
      keywords: [
        "cli",
        "command line",
        "terminal",
        "shell",
        "zn",
        "raycast",
        "launcher",
        "script",
        "automation",
        "pipe",
        "capture",
        "developer",
      ],
      searchItems: [
        {
          id: "zen-command-line-tool",
          title: "zn command-line tool",
          description:
            "Install the `zn` shell command for terminal-based note workflows.",
          keywords: [
            "cli",
            "command line",
            "terminal",
            "shell",
            "zn",
            "install",
            "path",
          ],
        },
        {
          id: "cli-updates",
          title: "zn updates",
          description:
            "The installed `zn` version, the version this ZenNotes ships, and Check for updates.",
          keywords: ["cli", "zn", "update", "upgrade", "version", "release", "check"],
        },
        {
          id: "cli-auto-update",
          title: "Update zn automatically",
          description:
            "ZenNotes installs new `zn` releases itself after checking their signature.",
          keywords: ["cli", "zn", "update", "upgrade", "version", "release", "automatic"],
        },
        {
          id: "cli-quick-reference",
          title: "CLI quick reference",
          description: "A handful of the most useful `zn` commands.",
          keywords: ["cli", "help", "commands", "reference"],
        },
        {
          id: "raycast-extension",
          title: "Raycast Extension",
          description:
            "Install the ZenNotes Raycast extension locally from this app.",
          keywords: ["raycast", "launcher", "extension", "install"],
        },
      ],
      content: <CliSettings />,
    },
    {
      id: "about",
      title: "About",
      description:
        "App identity, version, updater status, and company information.",
      keywords: ["version", "company", "lumary", "about", "logo", "updates"],
      searchItems: [
        {
          id: "zen-notes-version",
          title: "ZenNotes version",
          description:
            "App identity, current version, and the details to paste into a bug report.",
          keywords: [
            "about",
            "version",
            "identity",
            "bug report",
            "electron",
            "os",
            "install",
            "copy details",
          ],
        },
        {
          id: "updates",
          title: "Updates",
          description: "Check GitHub releases for a newer ZenNotes build.",
          keywords: ["release", "download", "install", "updater"],
        },
        {
          id: "lumary-labs",
          title: "Lumary Labs",
          description: "Company and product details.",
          keywords: ["company", "lumary", "logo"],
        },
        {
          id: "usage-count",
          title: "Count this copy anonymously",
          description:
            "Once per install and per update, tell zennotes.org the version, system and install type, with no identifier.",
          keywords: [
            "privacy",
            "anonymous",
            "count",
            "usage",
            "telemetry",
            "analytics",
            "statistics",
          ],
          available: appInfo.runtime === "desktop",
        },
        {
          id: "config-file",
          title: "Configuration file",
          description:
            "Locate, copy, or open the plain-text config file you sync across machines.",
          keywords: [
            "config",
            "toml",
            "dotfiles",
            "sync",
            "stow",
            "chezmoi",
            "reveal",
            "settings file",
          ],
          available: appInfo.runtime === "desktop",
        },
      ],
      content: (
        <div className="space-y-6">
          <Section title="ZenNotes" settingId="zen-notes-version">
            <div className="px-5 py-5">
              <div className="min-w-0 text-sm leading-6 text-ink-600">
                <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center">
                  <span className="font-medium text-ink-900">ZenNotes</span>
                  <span className="text-xs text-ink-500">
                    v{appInfo.version}
                  </span>
                </div>
                <VersionDetails appInfo={appInfo} />
                <AppUpdatesCard homepage={appInfo.homepage} />
                <p className="mx-auto mt-2 max-w-[44rem] text-center">
                  {appInfo.description}. Visit{" "}
                  <a
                    href="https://lumarylabs.com"
                    target="_blank"
                    rel="noreferrer"
                    className="text-ink-900 underline decoration-paper-400 underline-offset-2 hover:text-accent"
                  >
                    lumarylabs.com
                  </a>{" "}
                  for company and product details.
                </p>
                <div
                  className="mt-4 flex flex-col items-center gap-1.5 border-t border-paper-300/55 pt-4 text-center"
                  {...settingsSearchTargetProps("lumary-labs")}
                >
                  <span className="text-xs font-medium uppercase tracking-[0.16em] text-ink-500">
                    Built by
                  </span>
                  <a
                    href="https://lumarylabs.com"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center justify-center px-2 py-1 transition-transform hover:-translate-y-px hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45"
                  >
                    <span
                      aria-label="Lumary Labs"
                      className="block h-12 w-[10.5rem] bg-ink-900"
                      style={{
                        WebkitMaskImage: `url(${companyLogo})`,
                        maskImage: `url(${companyLogo})`,
                        WebkitMaskRepeat: "no-repeat",
                        maskRepeat: "no-repeat",
                        WebkitMaskPosition: "center",
                        maskPosition: "center",
                        WebkitMaskSize: "contain",
                        maskSize: "contain",
                      }}
                    />
                  </a>
                </div>
              </div>
            </div>
          </Section>
          {appInfo.runtime === "desktop" && <UsageCountSetting />}
          {appInfo.runtime === "desktop" && <ConfigFileSection />}
        </div>
      ),
    },
  ];

  const query = navQuery.trim().toLowerCase();
  const searchResults = getSettingsSearchResults(
    inNavigationOrder(categories, SETTINGS_NAVIGATION_ORDER),
    query,
  );
  const visibleSearchResult =
    searchResults.find((result) => result.id === activeSearchResultId) ??
    searchResults.find((result) => result.category.id === activeCategory) ??
    searchResults[0] ??
    null;
  const visibleCategory = visibleSearchResult?.category ?? null;

  // What a click on a search result does, shared with the keyboard. (#108)
  const openSearchResult = (result: (typeof searchResults)[number]): void => {
    setActiveCategory(result.category.id);
    setActiveSearchResultId(result.id);
    if (result.type === "setting") {
      // If the target lives on a sub-tab, open that sub-tab first
      // so the element is mounted before we scroll to it.
      const subTabId = settingsResultSubTab(result);
      if (subTabId) {
        setActiveSubTabByCategory((prev) => ({
          ...prev,
          [result.category.id]: subTabId,
        }));
      }
      jumpToSettingsSearchTarget(result.targetId);
    }
  };
  const onSearchFieldKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
  ): void => {
    if (isImeComposing(e)) return;
    const action = settingsSearchFieldAction(e);
    if (!action) return;
    const current = searchResults.findIndex(
      (result) => result.id === visibleSearchResult?.id,
    );
    const target = searchResults[settingsSearchStep(action, current, searchResults.length)];
    if (!target) return;
    e.preventDefault();
    openSearchResult(target);
  };

  // When the visible search result is a setting that lives on a sub-tab, open
  // that sub-tab so the matched control is actually shown — not only when the
  // result is clicked, but also when search auto-selects it. Mirrors the
  // on-click search jump and keeps every setting reachable via search.
  const visibleSettingResultId =
    visibleSearchResult?.type === "setting" ? visibleSearchResult.id : null;
  useEffect(() => {
    if (visibleSearchResult?.type !== "setting" || !visibleCategory?.subTabs)
      return;
    const subTabId = settingsResultSubTab(visibleSearchResult);
    if (!subTabId) return;
    const categoryId = visibleCategory.id;
    setActiveSubTabByCategory((prev) =>
      prev[categoryId] === subTabId
        ? prev
        : { ...prev, [categoryId]: subTabId },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleSettingResultId]);

  // Walking the results from the search field can pick a row the list has
  // scrolled away from; keep the picked row on screen.
  const selectedResultRef = useRef<HTMLButtonElement>(null);
  const selectedResultId = visibleSearchResult?.id ?? null;
  useEffect(() => {
    selectedResultRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [selectedResultId]);

  // Header summary follows the active sub-tab so it describes what's actually on
  // screen, instead of always showing the category's first-sub-tab blurb.
  const activeSubTabForHeader = visibleCategory?.subTabs?.find(
    (tab) =>
      tab.id ===
      (activeSubTabByCategory[visibleCategory.id] ??
        visibleCategory.subTabs?.[0]?.id),
  );
  const headerDescription =
    activeSubTabForHeader?.description ??
    visibleCategory?.description ??
    "Search the navigation on the left to jump to a settings section.";

  return (
    <>
      <div
        className="fixed inset-0 z-modal flex items-start justify-center bg-black/45 px-4 pt-[7vh] backdrop-blur-md"
        onClick={() => closeSettings()}
      >
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-label="Settings"
          // Tells Settings apart from the dialogs that can open over it: the
          // close shortcut closes Settings only when nothing sits on top.
          data-settings-dialog=""
          tabIndex={-1}
          // The page another surface asked for (Review on the status bar).
          // The phone shells page this dialog list-first and read it to open
          // on that page instead of making the person find it again.
          data-settings-target={initialSettingsTarget ?? undefined}
          className="grid h-[min(92vh,980px)] w-[min(1120px,96vw)] grid-cols-[252px_minmax(0,1fr)] overflow-hidden rounded-3xl border border-paper-300/70 bg-paper-100 shadow-float outline-none"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            trapDialogTab(e, ref.current);
            // Handled here, not on the window: the shortcut recorders capture
            // keys at the window and must win while they are recording.
            const target = e.target as HTMLElement;
            const typing =
              target.isContentEditable ||
              /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
            if (
              !isSettingsFindKey(e, { vimMode, mac: isMacPlatform(), typing })
            )
              return;
            e.preventDefault();
            e.stopPropagation();
            navSearchRef.current?.focus();
            navSearchRef.current?.select();
          }}
        >
          <aside className="flex min-h-0 flex-col border-r border-paper-300/60 bg-[linear-gradient(180deg,rgba(255,255,255,0.04),rgba(255,255,255,0.01))]">
            <div className="border-b border-paper-300/55 px-4 py-4">
              <div className="text-xs font-medium uppercase tracking-[0.22em] text-ink-500">
                Settings
              </div>
              <div className="mt-3">
                <label className="relative block">
                  <input
                    ref={navSearchRef}
                    value={navQuery}
                    onChange={(e) => setNavQuery(e.target.value)}
                    onKeyDown={onSearchFieldKeyDown}
                    placeholder="Search settings…"
                    className="w-full rounded-xl border border-paper-300/70 bg-paper-50/75 px-3 py-2.5 pl-9 text-sm text-ink-900 outline-none placeholder:text-ink-400 focus:border-accent/45"
                  />
                  <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-ink-400">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <circle cx="11" cy="11" r="7" />
                      <path d="m20 20-3.5-3.5" />
                    </svg>
                  </span>
                </label>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
              {query === "" ? (
                <div className="space-y-5">
                  {SETTINGS_SECTIONS.map((section) => (
                    <div key={section.id}>
                      <div className="px-3 pb-1 text-2xs font-medium uppercase tracking-[0.18em] text-ink-400">
                        {section.title}
                      </div>
                      <div className="space-y-0.5">
                        {section.categoryIds.map((id) => {
                          const cat = categories.find((c) => c.id === id);
                          if (!cat) return null;
                          const selected = activeCategory === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => {
                                setActiveCategory(id);
                                setActiveSearchResultId(`${id}:category`);
                              }}
                              className={[
                                "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors",
                                selected
                                  ? "bg-paper-200/85 text-ink-900 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]"
                                  : "text-ink-600 hover:bg-paper-200/45 hover:text-ink-900",
                              ].join(" ")}
                            >
                              <span
                                className={
                                  selected ? "text-accent" : "text-ink-400"
                                }
                              >
                                {SETTINGS_CATEGORY_ICONS[id]}
                              </span>
                              <span className="truncate font-medium">
                                {cat.title}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <nav className="space-y-1">
                  {searchResults.map((result) => {
                    const selected = visibleSearchResult?.id === result.id;
                    return (
                      <button
                        key={result.id}
                        ref={selected ? selectedResultRef : undefined}
                        type="button"
                        // The phone shells hide whole sections (MCP, CLI,
                        // and Keymap on a phone) and some sub-tabs; these
                        // let them hide the search results that would open
                        // one.
                        data-settings-result-category={result.category.id}
                        data-settings-result-tab={settingsResultSubTab(result) ?? undefined}
                        onClick={() => openSearchResult(result)}
                        className={[
                          "w-full rounded-xl px-3 py-2.5 text-left transition-colors",
                          selected
                            ? "bg-paper-200/85 text-ink-900 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]"
                            : "text-ink-600 hover:bg-paper-200/45 hover:text-ink-900",
                        ].join(" ")}
                      >
                        <div className="flex min-w-0 items-center justify-between gap-2">
                          <div className="truncate text-sm font-medium">
                            {result.title}
                          </div>
                          {result.type === "setting" && (
                            <span className="shrink-0 rounded-full border border-paper-300/60 bg-paper-100/70 px-2 py-0.5 text-2xs font-medium text-ink-500">
                              {result.category.title}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 line-clamp-2 text-xs leading-5 text-ink-500">
                          {result.description}
                        </div>
                      </button>
                    );
                  })}
                  {searchResults.length === 0 && (
                    <div className="rounded-xl border border-dashed border-paper-300/70 px-3 py-4 text-sm text-ink-500">
                      No settings match your search.
                    </div>
                  )}
                </nav>
              )}
            </div>

            <div className="border-t border-paper-300/55 px-4 py-3 text-xs leading-5 text-ink-500">
              Settings save automatically on this device.
            </div>
          </aside>

          <div className="flex min-h-0 min-w-0 flex-col">
            <div className="flex items-start justify-between gap-4 border-b border-paper-300/60 px-7 py-5">
              <div>
                <div className="text-xs font-medium uppercase tracking-[0.22em] text-ink-500">
                  {visibleCategory ? visibleCategory.title : "Settings"}
                </div>
                <h2 className="mt-1 font-serif text-3xl font-semibold leading-tight text-ink-900">
                  {visibleCategory?.title ?? "Settings"}
                </h2>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-ink-500">
                  {headerDescription}
                </p>
              </div>
              <Button
                variant="secondary"
                size="md"
                onClick={() => closeSettings()}
                className="shrink-0"
              >
                Done
              </Button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-7 py-6">
              {visibleCategory ? (
                visibleCategory.subTabs ? (
                  <CategorySubTabs
                    tabs={visibleCategory.subTabs}
                    activeId={
                      activeSubTabByCategory[visibleCategory.id] ??
                      visibleCategory.subTabs[0].id
                    }
                    onSelect={(tabId) =>
                      setActiveSubTabByCategory((prev) => ({
                        ...prev,
                        [visibleCategory.id]: tabId,
                      }))
                    }
                  />
                ) : (
                  visibleCategory.content
                )
              ) : (
                <div className="flex h-full min-h-[280px] items-center justify-center rounded-3xl border border-dashed border-paper-300/70 bg-paper-50/35 px-6 text-center text-sm leading-6 text-ink-500">
                  Try a broader search term, or clear the search field to browse
                  every settings section.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      {editingRemoteProfile && (
        <RemoteWorkspaceProfileModal
          options={{
            title:
              editingRemoteProfile.mode === "edit"
                ? "Edit Remote Workspace"
                : "New Remote Workspace",
            description:
              editingRemoteProfile.mode === "edit"
                ? "Update this saved server and vault connection."
                : "Save a ZenNotes server so you can reconnect without re-entering the details.",
            initialValue: editingRemoteProfile.value,
            hasStoredCredential: editingRemoteProfile.hasStoredCredential,
            storedHeaderNames: editingRemoteProfile.storedHeaderNames,
            submitLabel:
              editingRemoteProfile.mode === "edit"
                ? "Save Changes"
                : "Save Remote",
          }}
          onSubmit={submitRemoteProfile}
          onCancel={() => setEditingRemoteProfile(null)}
        />
      )}
      {templateEditor && (
        <TemplateEditorModal
          initialRaw={templateEditor.initialRaw}
          sourcePath={templateEditor.sourcePath}
          onClose={() => setTemplateEditor(null)}
        />
      )}
    </>
  );
}

/** The key a command already has from elsewhere (a leader chord, `:w`), read
 *  off the live command list. Empty where that list cannot be built. */
function liveBuiltinShortcuts(): Map<string, string> {
  try {
    return new Map(
      buildCommands({ includeUnavailable: true }).map((command) => [
        command.id,
        command.builtinShortcut ?? "",
      ]),
    );
  } catch {
    return new Map();
  }
}

const KEYMAP_CHIP =
  "rounded-full border px-2 py-0.5 text-2xs font-medium uppercase tracking-[0.14em]";
const KEYMAP_ROW_BUTTON =
  "rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors";
const KEYMAP_ROW_BUTTON_ON =
  "border-paper-300/70 bg-paper-100/80 text-ink-700 hover:bg-paper-200";
const KEYMAP_ROW_BUTTON_OFF =
  "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400";

function KeymapSettings({
  vimMode,
  overrides,
  commandKeymaps,
  onSetBinding,
  onSetCommandBinding,
  onResetAll,
}: {
  vimMode: boolean;
  overrides: KeymapOverrides;
  commandKeymaps: CommandKeymaps;
  onSetBinding: (id: KeymapId, binding: string | null) => void;
  onSetCommandBinding: (id: string, binding: string | null) => void;
  onResetAll: () => void;
}): JSX.Element {
  const [query, setQuery] = useState("");
  const [recording, setRecording] = useState<KeymapRecorderTarget | null>(
    null,
  );
  const conflictContext = { overrides, commandKeymaps };
  const builtinShortcuts = useMemo(
    () => liveBuiltinShortcuts(),
    // The composed chords follow the leader and Vim mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [overrides, vimMode],
  );

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const capabilities = getZenBridge().getCapabilities();
    return getKeymapDefinitionsByGroup()
      .map((group) => {
        const items = group.items.filter((definition) => {
          if (!keymapAvailableOnHost(definition.id, capabilities)) return false;
          if (!q) return true;
          const display =
            getKeymapDisplay(overrides, definition.id) || UNBOUND_LABEL;
          return (
            definition.title.toLowerCase().includes(q) ||
            definition.description.toLowerCase().includes(q) ||
            display.toLowerCase().includes(q)
          );
        });
        return items.length > 0 ? { ...group, items } : null;
      })
      .filter(
        (
          group,
        ): group is ReturnType<typeof getKeymapDefinitionsByGroup>[number] =>
          !!group,
      );
  }, [overrides, query]);

  // The fifth group (#971): every palette command with a fixed id. Found by
  // its title, category, keywords or id, and by the key it has.
  const commandRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return COMMAND_CATALOG.filter((entry) => {
      if (!q) return true;
      const display =
        formatCommandBinding(commandKeymaps[entry.id], overrides) ||
        UNBOUND_LABEL;
      return [entry.title, entry.category, entry.keywords ?? "", entry.id, display]
        .some((part) => part.toLowerCase().includes(q));
    });
  }, [commandKeymaps, overrides, query]);

  const hasOverrides =
    Object.keys(overrides).length > 0 || Object.keys(commandKeymaps).length > 0;

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <ObsidianShortcuts />
      <IgnoredKeysRow settingId="ignored-keys" />
      <div className="flex min-h-0 flex-1 flex-col rounded-3xl border border-paper-300/60 bg-paper-50/45 shadow-[0_14px_36px_rgba(15,23,42,0.04)]">
        <div className="sticky top-0 z-10 rounded-t-[22px] border-b border-paper-300/55 bg-paper-50/95 px-5 py-4 backdrop-blur">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-ink-900">
                Shortcut editor
              </div>
              <div className="mt-1 text-xs leading-5 text-ink-500">
                Record a new key or sequence for the app’s keyboard-first
                actions, give any command in the palette a key of its own, or
                unbind one so no key triggers it. Standard accessibility
                fallbacks like arrows, Enter, and Escape still work.
              </div>
            </div>
            <div className="flex max-w-full flex-wrap items-center gap-2">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter keymaps…"
                className="w-72 max-w-full rounded-xl border border-paper-300/70 bg-paper-100/80 px-4 py-2.5 text-sm text-ink-900 outline-none placeholder:text-ink-400 focus:border-accent/45"
              />
              <button
                type="button"
                disabled={!hasOverrides}
                onClick={onResetAll}
                className={[
                  "rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors",
                  hasOverrides
                    ? "border-paper-300/70 bg-paper-100/80 text-ink-800 hover:bg-paper-200"
                    : "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400",
                ].join(" ")}
              >
                Reset all
              </button>
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-paper-300/45">
          {groups.map((group) => (
            <div key={group.group}>
              <div className="px-5 pt-4 text-xs font-medium uppercase tracking-[0.18em] text-ink-500">
                {group.label}
              </div>
              <div className="pb-4">
                {group.items.map((definition) => {
                  const current = getKeymapBinding(overrides, definition.id);
                  const custom = overrides[definition.id] !== undefined;
                  const unbound = isUnboundBinding(current);
                  const conflict = findKeymapConflict(
                    overrides,
                    definition.id,
                    current,
                  );
                  // A command's key on this action's key (#971), seen from
                  // the action's side.
                  const commandHits = findActionCommandConflicts(
                    definition.id,
                    current,
                    conflictContext,
                  );
                  const inactive =
                    (definition.vimOnly && !vimMode) ||
                    (definition.nonVimOnly && vimMode);
                  // A list action's chord that an app-wide key takes first
                  // can never fire where the action lives (#972).
                  const takenBy = keymapBindingTakenBy(
                    overrides,
                    definition.id,
                    current,
                    vimMode,
                  );
                  // The binding and its buttons wrap under the title on a
                  // narrow pane instead of squeezing it to a word per line.
                  return (
                    <div
                      key={definition.id}
                      data-keymap-row={definition.id}
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4"
                    >
                      <div className="min-w-0 flex-1 basis-56">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-sm font-medium text-ink-900">
                            {definition.title}
                          </span>
                          {inactive && (
                            <span
                              className={`${KEYMAP_CHIP} border-paper-300/70 bg-paper-100/85 text-ink-500`}
                            >
                              {definition.vimOnly ? "Vim only" : "Non-Vim only"}
                            </span>
                          )}
                          {custom && (
                            <span
                              className={`${KEYMAP_CHIP} border-accent/25 bg-accent/10 text-accent`}
                            >
                              Custom
                            </span>
                          )}
                          {conflict && (
                            <span
                              className={`${KEYMAP_CHIP} border-danger/35 bg-danger/10 text-danger`}
                              title={`Also bound to “${conflict.title}”. Two global shortcuts on one key means one is ignored. Reassign one to resolve.`}
                            >
                              Conflicts with {conflict.title}
                            </span>
                          )}
                          {takenBy && (
                            <span
                              data-keymap-conflict="never-fires"
                              className={`${KEYMAP_CHIP} border-warning/35 bg-warning/10 text-ink-700`}
                              title={`“${takenBy.title}” has this key everywhere in the app, so it never reaches this action. Pick another key, or move that one.`}
                            >
                              Never fires: {takenBy.title} has this key
                            </span>
                          )}
                          {commandHits.map((hit) =>
                            definition.scope === "leader" ? (
                              <span
                                key={hit.id}
                                data-keymap-conflict="blocks-command"
                                className={`${KEYMAP_CHIP} border-warning/35 bg-warning/10 text-ink-700`}
                                title={`Your key sequence for the command “${hit.title}” starts with this leader key. Built-in leader keys always win, so that command cannot be reached until one of them moves.`}
                              >
                                Blocks command {hit.title}
                              </span>
                            ) : custom ? (
                              <span
                                key={hit.id}
                                data-keymap-conflict="command"
                                className={`${KEYMAP_CHIP} border-danger/35 bg-danger/10 text-danger`}
                                title={`Your key for the command “${hit.title}” is the same. The command wins; reassign one to resolve.`}
                              >
                                Conflicts with command {hit.title}
                              </span>
                            ) : (
                              <span
                                key={hit.id}
                                data-keymap-conflict="taken-by-command"
                                className={`${KEYMAP_CHIP} border-warning/35 bg-warning/10 text-ink-700`}
                                title={`Your key for the command “${hit.title}” wins over this default, so this action does not answer it.`}
                              >
                                Taken by command {hit.title}
                              </span>
                            ),
                          )}
                        </div>
                        <div className="mt-1 text-xs leading-5 text-ink-500">
                          {definition.description}
                        </div>
                      </div>
                      <div className="flex max-w-full flex-wrap items-center gap-2">
                        <span
                          className={[
                            "rounded-xl border px-3 py-1.5 text-xs font-medium",
                            unbound
                              ? "border-dashed border-paper-300/70 bg-paper-100/45 text-ink-500"
                              : "border-paper-300/70 bg-paper-100/85 text-ink-900",
                          ].join(" ")}
                        >
                          {unbound
                            ? UNBOUND_LABEL
                            : formatKeymapBinding(current, definition.kind)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setRecording({ kind: "action", definition })
                          }
                          className={`${KEYMAP_ROW_BUTTON} border-paper-300/70 bg-paper-100/80 text-ink-800 hover:bg-paper-200`}
                        >
                          Change…
                        </button>
                        <button
                          type="button"
                          disabled={unbound}
                          onClick={() =>
                            onSetBinding(definition.id, UNBOUND_BINDING)
                          }
                          title="Remove the key entirely. Nothing triggers this action until it is rebound or reset."
                          className={`${KEYMAP_ROW_BUTTON} ${unbound ? KEYMAP_ROW_BUTTON_OFF : KEYMAP_ROW_BUTTON_ON}`}
                        >
                          Unbind
                        </button>
                        <button
                          type="button"
                          disabled={!custom}
                          onClick={() => onSetBinding(definition.id, null)}
                          className={`${KEYMAP_ROW_BUTTON} ${custom ? KEYMAP_ROW_BUTTON_ON : KEYMAP_ROW_BUTTON_OFF}`}
                        >
                          Reset
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          {commandRows.length > 0 && (
            <div data-keymap-group="commands">
              <div className="px-5 pt-4 text-xs font-medium uppercase tracking-[0.18em] text-ink-500">
                Commands
              </div>
              <div className="px-5 pt-1 text-xs leading-5 text-ink-500">
                Every command in the palette can take a key: a chord with
                Ctrl, Alt or {isMacPlatform() ? "Cmd" : "Meta"}, a function
                key, or with Vim mode on a leader sequence. All start unbound.{" "}
                {formatKeyToken("Alt+Enter")} on a palette row records one there
                too.
              </div>
              <div className="pb-4">
                {commandRows.map((entry) => {
                  const binding = commandKeymaps[entry.id];
                  const custom = binding !== undefined;
                  const kind = commandBindingKind(binding);
                  const unbound = !kind;
                  const { blocking, shadows } = findCommandBindingConflicts(
                    entry.id,
                    binding ?? "",
                    conflictContext,
                  );
                  const inert = kind === "sequence" && !vimMode;
                  const builtin = builtinShortcuts.get(entry.id) ?? "";
                  return (
                    <div
                      key={entry.id}
                      data-command-keymap-row={entry.id}
                      {...settingsSearchTargetProps(`command-keymap:${entry.id}`)}
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4"
                    >
                      <div className="min-w-0 flex-1 basis-56">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-sm font-medium text-ink-900">
                            {entry.title}
                          </span>
                          <span
                            className={`${KEYMAP_CHIP} border-paper-300/70 bg-paper-100/85 text-ink-500`}
                          >
                            {entry.category}
                          </span>
                          {inert && (
                            <span
                              data-command-keymap-inert=""
                              className={`${KEYMAP_CHIP} border-paper-300/70 bg-paper-100/85 text-ink-500`}
                              title="A leader sequence runs through Vim mode's leader key, so it does nothing while Vim mode is off."
                            >
                              Inert with Vim off
                            </span>
                          )}
                          {custom && (
                            <span
                              className={`${KEYMAP_CHIP} border-accent/25 bg-accent/10 text-accent`}
                            >
                              Custom
                            </span>
                          )}
                          {blocking.map((hit) => (
                            <span
                              key={`b-${hit.id}`}
                              data-keymap-conflict="blocking"
                              className={`${KEYMAP_CHIP} border-danger/35 bg-danger/10 text-danger`}
                              title={`Also bound to “${hit.title}”. Reassign one to resolve.`}
                            >
                              Conflicts with {hit.title}
                            </span>
                          ))}
                          {shadows.map((hit) => (
                            <span
                              key={`s-${hit.id}`}
                              data-keymap-conflict="shadows"
                              className={`${KEYMAP_CHIP} border-warning/35 bg-warning/10 text-ink-700`}
                              title={`This is the default key of “${hit.title}”. Your key wins, so that action does not answer it.`}
                            >
                              Wins over {hit.title}
                            </span>
                          ))}
                        </div>
                        <div className="mt-1 text-xs leading-5 text-ink-500">
                          <code className="font-mono">{entry.id}</code>
                          {builtin && <> · also {builtin}</>}
                        </div>
                      </div>
                      <div className="flex max-w-full flex-wrap items-center gap-2">
                        <span
                          data-command-keymap-binding=""
                          className={[
                            "rounded-xl border px-3 py-1.5 text-xs font-medium",
                            unbound
                              ? "border-dashed border-paper-300/70 bg-paper-100/45 text-ink-500"
                              : "border-paper-300/70 bg-paper-100/85 text-ink-900",
                          ].join(" ")}
                        >
                          {unbound
                            ? UNBOUND_LABEL
                            : formatCommandBinding(binding, overrides)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setRecording({
                              kind: "command",
                              id: entry.id,
                              title: entry.title,
                              category: entry.category,
                              builtinShortcut: builtin || undefined,
                            })
                          }
                          className={`${KEYMAP_ROW_BUTTON} border-paper-300/70 bg-paper-100/80 text-ink-800 hover:bg-paper-200`}
                        >
                          Change…
                        </button>
                        <button
                          type="button"
                          disabled={unbound}
                          onClick={() =>
                            onSetCommandBinding(entry.id, UNBOUND_BINDING)
                          }
                          title="Remove the key entirely."
                          className={`${KEYMAP_ROW_BUTTON} ${unbound ? KEYMAP_ROW_BUTTON_OFF : KEYMAP_ROW_BUTTON_ON}`}
                        >
                          Unbind
                        </button>
                        <button
                          type="button"
                          disabled={!custom}
                          onClick={() => onSetCommandBinding(entry.id, null)}
                          className={`${KEYMAP_ROW_BUTTON} ${custom ? KEYMAP_ROW_BUTTON_ON : KEYMAP_ROW_BUTTON_OFF}`}
                        >
                          Reset
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {groups.length === 0 && commandRows.length === 0 && (
            <div className="px-5 py-10 text-center text-sm text-ink-500">
              No keymaps match your filter.
            </div>
          )}
        </div>
      </div>

      {recording && (
        <KeymapRecorderModal
          target={recording}
          overrides={overrides}
          commandKeymaps={commandKeymaps}
          vimMode={vimMode}
          onClose={() => setRecording(null)}
          onSave={(binding) => {
            if (recording.kind === "action") {
              onSetBinding(
                recording.definition.id,
                binding === getDefaultKeymapBinding(recording.definition.id)
                  ? null
                  : binding,
              );
            } else {
              onSetCommandBinding(recording.id, binding);
            }
            setRecording(null);
          }}
          onUnbind={() => {
            if (recording.kind === "action") {
              onSetBinding(recording.definition.id, UNBOUND_BINDING);
            } else {
              onSetCommandBinding(recording.id, UNBOUND_BINDING);
            }
            setRecording(null);
          }}
        />
      )}
    </div>
  );
}

function IgnoredKeysRow({ settingId }: { settingId?: string }): JSX.Element {
  const ignoredKeys = useStore((s) => s.ignoredKeys);
  const addIgnoredKey = useStore((s) => s.addIgnoredKey);
  const removeIgnoredKey = useStore((s) => s.removeIgnoredKey);
  const [recording, setRecording] = useState(false);

  // Capture the next key. The window guard stands aside while this runs
  // (setIgnoredKeysRecorderActive), since a key already on the list would
  // otherwise never reach us; Escape cancels without recording anything.
  useEffect(() => {
    if (!recording) return;
    setIgnoredKeysRecorderActive(true);
    const onKey = (event: KeyboardEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setRecording(false);
        return;
      }
      if (["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
      const token = ignoredKeyTokenFromEvent(event);
      if (!token) return;
      addIgnoredKey(token);
      setRecording(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      setIgnoredKeysRecorderActive(false);
    };
  }, [recording, addIgnoredKey]);

  return (
    <div
      className="rounded-3xl border border-paper-300/60 bg-paper-50/45 px-5 py-4 shadow-[0_14px_36px_rgba(15,23,42,0.04)]"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink-900">Ignored keys</div>
          <div className="mt-1 text-xs leading-5 text-ink-500">
            Keys the app never sees. Remappers with tap-hold layers (Kanata,
            QMK, ZMK) send a harmless extra key with every keystroke, on Linux
            usually the Katakana/Hiragana key, which reads as KanaMode; each one
            would otherwise reset a pending <code>jk</code>, <code>dd</code>,
            leader chord or hint. Also <code>:ignorekey</code> in the editor, or{" "}
            <code>ignored_keys</code> under <code>[editor]</code> in config.toml.
          </div>
        </div>
        <Button
          variant={recording ? "primary" : "secondary"}
          size="sm"
          data-ignored-keys-record
          onClick={() => setRecording((r) => !r)}
        >
          {recording ? "Press the key… (Esc cancels)" : "Record a key"}
        </Button>
      </div>
      {ignoredKeys.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5" data-ignored-keys>
          {ignoredKeys.map((key) => (
            <span
              key={key}
              data-ignored-key={key}
              className="inline-flex items-center gap-1 rounded-full border border-paper-300/70 bg-paper-200/50 py-0.5 pl-2.5 pr-1 font-mono text-xs text-ink-800"
            >
              {key}
              <button
                type="button"
                onClick={() => removeIgnoredKey(key)}
                title={`Stop ignoring ${key}`}
                aria-label={`Stop ignoring ${key}`}
                className="rounded-full px-1 text-ink-400 transition-colors hover:bg-paper-300/70 hover:text-ink-800"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function Section({
  title,
  description,
  settingId,
  children,
}: {
  title: string;
  description?: string;
  settingId?: string;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <section className="space-y-3" {...settingsSearchTargetProps(settingId)}>
      <div>
        <div className="text-xs font-medium uppercase tracking-[0.2em] text-ink-500">
          {title}
        </div>
        {description && (
          <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-500">
            {description}
          </p>
        )}
      </div>
      <div className="overflow-hidden rounded-3xl border border-paper-300/60 bg-paper-50/45 shadow-[0_14px_36px_rgba(15,23,42,0.04)]">
        <div className="divide-y divide-paper-300/45">{children}</div>
      </div>
    </section>
  );
}

/** Renders a dense category as focused sub-tabs (Vault → Location/Folders/Remote, …). */
function CategorySubTabs({
  tabs,
  activeId,
  onSelect,
}: {
  tabs: SettingsSubTab[];
  activeId: string;
  onSelect: (id: string) => void;
}): JSX.Element {
  const active = tabs.find((tab) => tab.id === activeId) ?? tabs[0];
  const tabListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    tabListRef.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active.id]);

  return (
    <div className="space-y-6">
      <div
        ref={tabListRef}
        role="tablist"
        className="flex flex-wrap items-center gap-1 rounded-2xl border border-paper-300/60 bg-paper-50/45 p-1"
      >
        {tabs.map((tab) => {
          const selected = tab.id === active.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              // The id a search result names (data-settings-result-tab), so a
              // host that hides this sub-tab can hide its results too.
              data-settings-tab={tab.id}
              aria-selected={selected}
              onClick={() => onSelect(tab.id)}
              className={[
                "shrink-0 whitespace-nowrap rounded-xl px-2 py-1.5 text-sm font-medium transition-colors",
                selected
                  ? "bg-paper-200/90 text-ink-900 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]"
                  : "text-ink-500 hover:bg-paper-200/50 hover:text-ink-800",
              ].join(" ")}
            >
              {tab.title}
            </button>
          );
        })}
      </div>
      <div>{active.content}</div>
    </div>
  );
}

function InlineNote({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <div className="px-5 py-4 text-xs leading-5 text-ink-500">{children}</div>
  );
}

/** The lines a bug report needs (OS, engine, install format, remote server),
 *  the same ones `:version` prints in Vim mode, with a one-click copy (#814). */
function VersionDetails({ appInfo }: { appInfo: ZenAppInfo }): JSX.Element {
  const workspaceMode = useStore((s) => s.workspaceMode);
  const remoteWorkspaceInfo = useStore((s) => s.remoteWorkspaceInfo);
  const [copied, setCopied] = useState(false);
  const lines = buildVersionReport({
    app: appInfo,
    remoteServer:
      workspaceMode === "remote"
        ? {
            baseUrl: remoteWorkspaceInfo?.baseUrl ?? null,
            version: remoteWorkspaceInfo?.capabilities?.version ?? null,
          }
        : null,
  });
  const text = lines.join("\n");
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <div className="mx-auto mt-4 max-w-[44rem] text-left">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-medium uppercase tracking-[0.16em] text-ink-500">
          Version details
        </div>
        <Button
          variant="ghost"
          aria-label="Copy version details"
          onClick={() => setCopied(writeClipboardText(text))}
        >
          {copied ? "Copied" : "Copy details"}
        </Button>
      </div>
      <pre className="mt-2 whitespace-pre-wrap break-words rounded-lg border border-paper-300/70 bg-paper-100/70 px-3 py-2 font-mono text-xs leading-5 text-ink-600">
        {text}
      </pre>
      <p className="mt-2 text-xs leading-5 text-ink-500">
        Paste these into a bug report. In Vim mode, <code>:version</code>{" "}
        prints the same lines and <code>:version copy</code> copies them.
      </p>
    </div>
  );
}

/** Desktop-only: surfaces the on-disk config file so users can find, copy, or
 *  open the plain-text TOML they sync across machines (issue #203). */
function ConfigFileSection(): JSX.Element {
  const [configPath, setConfigPath] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void window.zen.getConfigPath().then((p) => {
      if (active) setConfigPath(p);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <Section
      title="Configuration file"
      description="Your preferences (theme, editor, vim, keymaps, and more) are mirrored to a plain-text TOML file. Sync it across machines with git, stow, or chezmoi; edit it by hand and changes apply live."
      settingId="config-file"
    >
      <div className="flex flex-col gap-3 px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void window.zen.revealConfigFile()}>
            Reveal in {fileManagerName()}
          </Button>
          {configPath && (
            <Button
              variant="ghost"
              onClick={() => window.zen.clipboardWriteText(configPath)}
            >
              Copy path
            </Button>
          )}
        </div>
        {configPath && (
          <code
            className="block truncate rounded-lg border border-paper-300/70 bg-paper-100/70 px-3 py-2 font-mono text-xs text-ink-600"
            title={configPath}
          >
            {configPath}
          </code>
        )}
      </div>
    </Section>
  );
}

const DATE_NOTE_PATTERN_TOKENS = [
  {
    token: "yyyy",
    output: "2026",
    meaning: "year; ISO week-year for weekly notes",
  },
  { token: "yy", output: "26", meaning: "2-digit year" },
  { token: "M", output: "6", meaning: "month" },
  { token: "MM", output: "06", meaning: "padded month" },
  { token: "MMM", output: "Jun", meaning: "short month name" },
  { token: "MMMM", output: "June", meaning: "full month name" },
  { token: "d", output: "9", meaning: "day of month" },
  { token: "dd", output: "09", meaning: "padded day of month" },
  { token: "EEE", output: "Tue", meaning: "short weekday name" },
  { token: "EEEE", output: "Tuesday", meaning: "full weekday name" },
  { token: "w", output: "24", meaning: "ISO week number" },
  { token: "ww", output: "24", meaning: "padded ISO week number" },
];

function DateNotePatternSupportRow({
  kind,
  settingId,
}: {
  kind: "daily" | "weekly" | "monthly";
  settingId?: string;
}): JSX.Element {
  const example =
    kind === "daily" ? (
      <>
        <code className="font-mono text-ink-700">yyyy/MM-MMM</code> +{" "}
        <code className="font-mono text-ink-700">yyyy-MM-dd-EEE</code> creates{" "}
        <code className="font-mono text-ink-700">
          2026/06-Jun/2026-06-09-Tue.md
        </code>
        .
      </>
    ) : kind === "weekly" ? (
      <>
        <code className="font-mono text-ink-700">yyyy/MM-MMM</code> +{" "}
        <code className="font-mono text-ink-700">yyyy-'W'ww-EEE</code> creates{" "}
        <code className="font-mono text-ink-700">
          2026/06-Jun/2026-W24-Mon.md
        </code>
        .
      </>
    ) : (
      <>
        <code className="font-mono text-ink-700">yyyy/MMMM</code> +{" "}
        <code className="font-mono text-ink-700">yyyy-MM</code> creates{" "}
        <code className="font-mono text-ink-700">2026/July/2026-07.md</code>.
      </>
    );

  return (
    <div className="px-5 py-4" {...settingsSearchTargetProps(settingId)}>
      <div className="text-sm font-medium text-ink-900">
        Supported pattern tokens
      </div>
      <div className="mt-1 text-xs leading-5 text-ink-500">
        Directory and naming patterns support these tokens. Weekly notes render
        date tokens from the ISO week’s Monday. Wrap literal words in single
        quotes, for example{" "}
        <code className="font-mono text-ink-700">
          'Daily Notes'/yyyy/MM-MMM
        </code>
        .
      </div>
      {/* Two columns only while the card itself has room for them, and the
          meaning drops under its token when a column is too narrow. A
          viewport breakpoint kept two columns in a tablet-width Settings
          pane, where the meanings shrank to a word per line and ran past
          the card. */}
      <dl className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs">
        {DATE_NOTE_PATTERN_TOKENS.map((item) => (
          <div
            key={item.token}
            className="flex min-w-0 flex-1 basis-72 flex-wrap items-baseline gap-x-3 gap-y-0.5"
          >
            <dt className="w-20 shrink-0 font-mono text-ink-900">
              {item.token}
            </dt>
            <dd className="w-[4.5rem] shrink-0 font-mono text-ink-600">
              {item.output}
            </dd>
            <dd className="min-w-0 flex-1 basis-24 text-ink-500">
              {item.meaning}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 space-y-1 text-xs leading-5 text-ink-500">
        <div>
          <span className="font-medium text-ink-700">Example:</span> {example}
        </div>
        <div>
          Localized names use the note locale:{" "}
          <code className="font-mono text-ink-700">system</code>,{" "}
          <code className="font-mono text-ink-700">en-US</code>,{" "}
          <code className="font-mono text-ink-700">pt-BR</code>, or another BCP
          47 locale.
        </div>
      </div>
    </div>
  );
}

function DateNotePatternResetRow({
  kind,
  isDefault,
  onReset,
  settingId,
}: {
  kind: "daily" | "weekly" | "monthly";
  isDefault: boolean;
  onReset: () => void;
  settingId?: string;
}): JSX.Element {
  const directory =
    kind === "daily"
      ? DEFAULT_DAILY_NOTES_DIRECTORY
      : kind === "weekly"
        ? DEFAULT_WEEKLY_NOTES_DIRECTORY
        : DEFAULT_MONTHLY_NOTES_DIRECTORY;
  const naming =
    kind === "daily"
      ? DEFAULT_DAILY_NOTE_TITLE_PATTERN
      : kind === "weekly"
        ? DEFAULT_WEEKLY_NOTE_TITLE_PATTERN
        : DEFAULT_MONTHLY_NOTE_TITLE_PATTERN;
  const locale =
    kind === "daily"
      ? DEFAULT_DAILY_NOTE_LOCALE
      : kind === "weekly"
        ? DEFAULT_WEEKLY_NOTE_LOCALE
        : DEFAULT_MONTHLY_NOTE_LOCALE;
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium text-ink-900">
          Reset to defaults
        </div>
        <div className="mt-1 text-xs leading-5 text-ink-500">
          Restore the directory, naming, and locale to{" "}
          <code className="font-mono text-ink-700">{directory}</code>,{" "}
          <code className="font-mono text-ink-700">{naming}</code>, and{" "}
          <code className="font-mono text-ink-700">{locale}</code>. Notes
          created with the current pattern stay recognized.
        </div>
      </div>
      <Button
        variant="secondary"
        size="sm"
        disabled={isDefault}
        onClick={onReset}
        className="shrink-0"
      >
        Reset to defaults
      </Button>
    </div>
  );
}

const DEFAULT_QUICK_CAPTURE_HOTKEY = "CommandOrControl+Shift+Space";

function toElectronAccelerator(binding: string): string {
  return binding
    .split("+")
    .map((part) => (part === "Mod" ? "CommandOrControl" : part))
    .join("+");
}

function formatAcceleratorForDisplay(accelerator: string): string {
  if (!accelerator) return "Disabled";
  const mac = isMacPlatform();
  return accelerator
    .split("+")
    .map((part) => {
      if (part === "CommandOrControl" || part === "CmdOrCtrl")
        return mac ? "⌘" : "Ctrl";
      if (part === "Command" || part === "Cmd" || part === "Meta")
        return mac ? "⌘" : "Meta";
      if (part === "Control" || part === "Ctrl") return mac ? "⌃" : "Ctrl";
      if (part === "Alt" || part === "Option") return mac ? "⌥" : "Alt";
      if (part === "Shift") return mac ? "⇧" : "Shift";
      if (part === "Space") return "Space";
      return part;
    })
    .join(mac ? "" : "+");
}

function QuickCaptureHotkeyRow({
  settingId,
}: { settingId?: string } = {}): JSX.Element {
  const [current, setCurrent] = useState<string>("");
  const [recording, setRecording] = useState(false);
  const [draft, setDraft] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void window.zen.getQuickCaptureHotkey().then((next) => setCurrent(next));
  }, []);

  // Capture the next chord while recording. We swallow the keystroke
  // rather than letting it bubble so e.g. Cmd+W doesn't close the modal
  // while the user is binding their hotkey.
  useEffect(() => {
    if (!recording) return;
    const onKey = (event: KeyboardEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setRecording(false);
        setDraft("");
        return;
      }
      const captured = shortcutBindingFromEvent(event);
      if (!captured) return;
      // Drop bindings without any modifier. globalShortcut will register
      // them but they hijack the literal key system-wide, which is rarely
      // what the user wants.
      if (!/[+]/.test(captured)) return;
      setDraft(toElectronAccelerator(captured));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording]);

  const apply = async (next: string): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      const result = await window.zen.setQuickCaptureHotkey(next);
      if (result.ok) {
        setCurrent(result.hotkey);
        setDraft("");
        setRecording(false);
      } else {
        setError(result.error ?? `Could not register "${next}"`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const display = draft || current;
  return (
    <div
      className="flex flex-col gap-2 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="flex items-center justify-between gap-5">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink-900">
            Quick capture hotkey
          </div>
          <div className="mt-1 text-xs leading-5 text-ink-500">
            System-wide shortcut to open the floating capture window. Works even
            when ZenNotes is hidden or another app is focused. Click Record,
            then press the chord; Esc cancels.
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setRecording(true);
              setDraft("");
              setError(null);
            }}
            className={[
              "rounded-xl border px-3 py-1.5 text-sm tabular-nums",
              recording
                ? "border-accent/60 bg-accent/10 text-accent"
                : "border-paper-300/70 bg-paper-100/80 text-ink-900 hover:border-paper-300",
            ].join(" ")}
          >
            {recording
              ? draft
                ? formatAcceleratorForDisplay(draft)
                : "Press a chord…"
              : formatAcceleratorForDisplay(display)}
          </button>
          {recording ? (
            <>
              <button
                type="button"
                disabled={!draft || saving}
                onClick={() => void apply(draft)}
                className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-1.5 text-sm text-ink-900 hover:border-paper-300 disabled:opacity-50"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => {
                  setRecording(false);
                  setDraft("");
                }}
                className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-1.5 text-sm text-ink-900 hover:border-paper-300"
              >
                Cancel
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={current === "" || saving}
                onClick={() => void apply("")}
                className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-1.5 text-sm text-ink-900 hover:border-paper-300 disabled:opacity-50"
              >
                Disable
              </button>
              <button
                type="button"
                disabled={current === DEFAULT_QUICK_CAPTURE_HOTKEY || saving}
                onClick={() => void apply(DEFAULT_QUICK_CAPTURE_HOTKEY)}
                className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-1.5 text-sm text-ink-900 hover:border-paper-300 disabled:opacity-50"
              >
                Reset
              </button>
            </>
          )}
        </div>
      </div>
      {error && <div className="text-xs text-red-500">{error}</div>}
    </div>
  );
}

const TEXT_INPUT_ROW_FIELD_CLASS =
  "w-[23rem] max-w-full shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-2 text-sm text-ink-900 outline-none placeholder:text-ink-400 focus:border-accent/45";

function TextInputRow({
  label,
  description,
  value,
  placeholder,
  settingId,
  commitOnBlur = false,
  issue,
  folderChoices,
  onChange,
}: {
  label: string;
  description?: string;
  value: string;
  placeholder?: string;
  settingId?: string;
  commitOnBlur?: boolean;
  /** Why the last value was refused. Shown under the description, in place of
   *  the field quietly reverting and leaving the user to guess. */
  issue?: string | null;
  /** The vault's folders, listed under the field for a row that names one
   *  (#1033). A pick saves at once; a typed path saves as before. */
  folderChoices?: readonly FolderChoice[];
  onChange: (next: string | null) => void;
}): JSX.Element {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);
  /** Escape blurs the field too, and that blur still sees the typed text. */
  const discarding = useRef(false);

  // The field shows what was typed while it has focus, and the stored value
  // otherwise. A live row commits the trimmed text on every keystroke; drawing
  // the stored copy back into the field dropped a space the moment it was
  // typed, so a two-word value such as "Quick Note" could not be typed key by
  // key (#1008).
  useEffect(() => {
    if (!focused) setDraft(value);
  }, [focused, value]);

  const commit = (raw: string): void => {
    const next = raw.trim();
    if (commitOnBlur && next === value) return;
    onChange(next ? next : null);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (!commitOnBlur) return;
    if (e.key === "Enter" && !isImeComposing(e)) e.currentTarget.blur();
    if (e.key === "Escape") {
      discarding.current = true;
      setDraft(value);
      e.currentTarget.blur();
    }
  };
  const onBlur = (raw: string): void => {
    setFocused(false);
    if (commitOnBlur && !discarding.current) commit(raw);
    discarding.current = false;
  };

  // The field wraps under the label when the row is too narrow, as the Vault
  // Location buttons do (#871). On one unwrapping line, a fixed-width field
  // in a tablet-width or narrow-window Settings pane squeezed the label and
  // description to one word per line.
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium text-ink-900">{label}</div>
        {description && (
          <div className="mt-1 text-xs leading-5 text-ink-500">
            {description}
          </div>
        )}
        {issue && (
          <div
            className="mt-1 text-xs leading-5 text-[color:rgb(var(--z-red))]"
            role="alert"
          >
            {issue}
          </div>
        )}
      </div>
      {folderChoices ? (
        <FolderPickerInput
          value={draft}
          choices={folderChoices}
          current={value}
          aria-label={label}
          onFocus={() => setFocused(true)}
          onChange={(next) => {
            setDraft(next);
            if (!commitOnBlur) commit(next);
          }}
          onPick={(next) => {
            setDraft(next);
            commit(next);
          }}
          onBlur={(e) => onBlur(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          className={TEXT_INPUT_ROW_FIELD_CLASS}
        />
      ) : (
        <input
          value={draft}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            setDraft(e.target.value);
            if (!commitOnBlur) commit(e.target.value);
          }}
          onBlur={(e) => onBlur(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          className={TEXT_INPUT_ROW_FIELD_CLASS}
        />
      )}
    </div>
  );
}

function TemplateSelectRow({
  label,
  description,
  value,
  templates,
  settingId,
  onChange,
}: {
  label: string;
  description?: string;
  value: string | undefined;
  templates: NoteTemplate[];
  settingId?: string;
  onChange: (templateId: string | undefined) => void;
}): JSX.Element {
  // A configured template that no longer exists (deleted) shows as missing so
  // the user can pick a replacement; daily/weekly creation falls back to blank.
  // A built-in's id still names it once edited (findTemplate).
  const selected = findTemplate(templates, value);
  const missing = !!value && !selected;
  const triggerLabel = missing
    ? "[Missing template]"
    : selected
      ? `${templateSourceLabel(selected)} · ${selected.name}`
      : "None (blank note)";

  // Custom dropdown (not a native <select>): native popups don't reliably
  // commit a click on Electron/Linux, so picking a template silently failed
  // there (#275). This mirrors the rest of Settings (e.g. the font picker).
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState<DropdownRect | null>(null);

  // Row 0 is "None (blank note)" (null), then each template in order.
  const items = useMemo<Array<NoteTemplate | null>>(
    () => [null, ...templates],
    [templates],
  );

  // Highlight the current selection when the menu opens.
  useEffect(() => {
    if (!open) return;
    const current = value ? items.findIndex((t) => !!t && t === selected) : 0;
    setActiveIdx(current >= 0 ? current : 0);
  }, [open, items, value]);

  // Close on an outside click.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node;
      if (buttonRef.current?.contains(target)) return;
      if (document.getElementById("zen-template-portal")?.contains(target))
        return;
      setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  // Position the popover below the trigger (flipping above when clipped); track
  // scroll/resize. Estimate the menu height from the row count (#407).
  useLayoutEffect(() => {
    if (!open) return;
    const update = (): void => {
      const el = buttonRef.current;
      if (!el) return;
      setRect(dropdownRectForElement(el, { estHeight: items.length * 32 + 8 }));
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, items.length]);

  // Keep the keyboard-highlighted row in view.
  useEffect(() => {
    if (!open || !listRef.current) return;
    listRef.current
      .querySelector<HTMLElement>(`[data-idx="${activeIdx}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, open]);

  const commit = (templateId: string | undefined): void => {
    onChange(templateId);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onTriggerKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
  ): void => {
    if (!open) {
      if (
        e.key === "ArrowDown" ||
        e.key === "ArrowUp" ||
        e.key === "Enter" ||
        e.key === " "
      ) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const picked = items[activeIdx];
      commit(picked ? templateSettingId(picked) : undefined);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveIdx(items.length - 1);
    }
  };

  // Wraps the picker under the label on a narrow row, like TextInputRow.
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium text-ink-900">{label}</div>
        {description && (
          <div className="mt-1 text-xs leading-5 text-ink-500">
            {description}
          </div>
        )}
      </div>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKeyDown}
        className="flex w-[23rem] max-w-full shrink-0 items-center justify-between gap-2 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-2 text-left text-sm text-ink-900 outline-none transition-colors hover:bg-paper-200 focus:border-accent/45"
      >
        <span className={`truncate ${missing ? "text-ink-500" : ""}`}>
          {triggerLabel}
        </span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="shrink-0 text-ink-500"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open &&
        rect &&
        createPortal(
          <div
            id="zen-template-portal"
            role="listbox"
            className="fixed z-popover flex flex-col overflow-hidden rounded-xl border border-paper-300 bg-paper-100 shadow-float"
            style={{
              left: rect.left,
              top: rect.top,
              bottom: rect.bottom,
              width: rect.width,
              maxHeight: rect.maxHeight,
            }}
          >
            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto py-1">
              {items.map((tpl, idx) => {
                const isSelected = tpl ? tpl === selected : !value && !missing;
                const text = tpl
                  ? `${templateSourceLabel(tpl)} · ${tpl.name}`
                  : "None (blank note)";
                return (
                  <button
                    key={tpl?.id ?? "__none__"}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-idx={idx}
                    onClick={() => commit(tpl ? templateSettingId(tpl) : undefined)}
                    onMouseMove={() => setActiveIdx(idx)}
                    className={[
                      "flex w-full items-center px-3 py-1.5 text-left text-sm",
                      activeIdx === idx
                        ? "bg-paper-200 text-ink-900"
                        : isSelected
                          ? "text-ink-900"
                          : "text-ink-700",
                    ].join(" ")}
                  >
                    <span className="truncate">{text}</span>
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

/** The journal's name, and its folder's: one thing, saved when the field is left. */
function OneLineNameRow({ settingId }: { settingId?: string }): JSX.Element {
  const name = useStore((s) => oneLineName(s.vaultSettings));
  const renameOneLine = useStore((s) => s.renameOneLine);
  const [issue, setIssue] = useState<string | null>(null);
  return (
    <TextInputRow
      label="Name"
      description="Call it whatever you like. Its folder is renamed too."
      value={name}
      placeholder={ONE_LINE_FOLDER}
      settingId={settingId}
      commitOnBlur
      issue={issue}
      onChange={(next) => void renameOneLine(next).then(setIssue)}
    />
  );
}

/**
 * Settings editor for the vault's template folder (#1024): a folder picker
 * over the vault's folders, by their path on disk, which is what vault.json
 * stores (#1033). An empty field is None. The sidebar folder menu ("Use as
 * Template Folder", `m` in Vim mode) is the other way in. Saved to vault.json,
 * so it travels with the vault and every runtime agrees on which notes are
 * templates.
 */
function TemplateFolderRow({ settingId }: { settingId?: string }): JSX.Element {
  const vaultSettings = useStore((s) => s.vaultSettings);
  const folders = useStore((s) => s.folders);
  const folderTemplates = useStore((s) => s.folderTemplates);
  const setTemplateFolder = useStore((s) => s.setTemplateFolder);
  const current = resolveTemplateFolder(vaultSettings);
  const saved = current ?? "";

  // Every folder inside an area, as its path on disk. The areas themselves
  // (a whole Inbox or Archive of templates) and the Trash are not offered.
  const choices = useMemo(
    () => vaultFolderPathChoices(folders, vaultSettings, { areaRoots: false }),
    [folders, vaultSettings],
  );
  const missing = !!current && !choices.some((c) => c.value === current);

  const [draft, setDraft] = useState(saved);
  const [focused, setFocused] = useState(false);
  // Escape puts the saved folder back; the blur it ends with must not then
  // save what was typed.
  const discarding = useRef(false);
  useEffect(() => {
    if (!focused) setDraft(saved);
  }, [focused, saved]);

  // An empty field is no template folder.
  const commit = (raw: string): void => {
    const next = raw.trim();
    if (next === saved) return;
    void setTemplateFolder(next ? next : null);
  };

  const count = folderTemplates.length;
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium text-ink-900">Template folder</div>
        <div className="mt-1 text-xs leading-5 text-ink-500">
          Notes in this folder become templates. They stay out of Tasks, Tags
          and search.
        </div>
        {current && (
          <div className="mt-1 text-xs leading-5 text-ink-500" data-template-folder-count={count}>
            {missing ? "Folder not found." : count === 1 ? "1 template" : `${count} templates`}
          </div>
        )}
      </div>
      <FolderPickerInput
        value={draft}
        choices={choices}
        current={current}
        aria-label="Template folder"
        data-template-folder-picker=""
        placeholder="None"
        onFocus={() => setFocused(true)}
        onChange={setDraft}
        onPick={(next) => {
          setDraft(next);
          commit(next);
        }}
        onBlur={(e) => {
          setFocused(false);
          if (discarding.current) discarding.current = false;
          else commit(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !isImeComposing(e)) e.currentTarget.blur();
          if (e.key === "Escape") {
            discarding.current = true;
            setDraft(saved);
            e.currentTarget.blur();
          }
        }}
        className={TEXT_INPUT_ROW_FIELD_CLASS}
      />
    </div>
  );
}

/** Relative size of each level's sample in the Headings rows, close to the
 *  editor's own heading scale without taking the whole row. */
const HEADING_SAMPLE_SCALE: Record<HeadingLevel, number> = {
  1: 1.5,
  2: 1.35,
  3: 1.2,
  4: 1.08,
  5: 1,
  6: 0.92,
};

/** One level's row in Typography → Headings: a sample drawn the way the editor
 *  will draw it, then its color and font pickers. */
function HeadingStyleRow({
  level,
  styles,
  presetOn,
  fonts,
  settingId,
  onChange,
}: {
  level: HeadingLevel;
  styles: Record<string, string>;
  presetOn: boolean;
  fonts: string[];
  settingId?: string;
  onChange: (prop: "color" | "font", value: string | null) => void;
}): JSX.Element {
  const color = styles[headingStyleKey(level, "color")] ?? null;
  const font = styles[headingStyleKey(level, "font")] ?? null;
  const defaultCss = presetOn
    ? headingColorCss(LEVEL_PRESET_SWATCH[level])
    : level === 6
      ? "rgb(var(--z-fg-2))"
      : "rgb(var(--z-fg))";
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-3"
      {...settingsSearchTargetProps(settingId)}
    >
      <div
        className="min-w-0 flex-1 basis-40 truncate font-bold leading-tight"
        style={{
          color: color ? headingColorCss(color) : defaultCss,
          fontFamily: font ? headingFontCss(font) : undefined,
          fontSize: `${HEADING_SAMPLE_SCALE[level]}em`,
        }}
      >
        Heading {level}
      </div>
      <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">
        <HeadingColorPicker
          level={level}
          value={color}
          defaultCss={defaultCss}
          presetOn={presetOn}
          onChange={(next) => onChange("color", next)}
        />
        <FontPicker
          compact
          value={font}
          options={fonts}
          ariaLabel={`Heading ${level} font`}
          onChange={(next) => onChange("font", next)}
        />
      </div>
    </div>
  );
}

/** A heading level's color: Default (the theme's, or the preset's under Color
 *  headings by level), one of the theme's own hues, or a fixed custom color.
 *  The list takes the keyboard when it opens: arrows, Home, End, Enter and
 *  Escape, with Vim mode on or off. */
function HeadingColorPicker({
  level,
  value,
  defaultCss,
  presetOn,
  onChange,
}: {
  level: HeadingLevel;
  value: string | null;
  defaultCss: string;
  presetOn: boolean;
  onChange: (next: string | null) => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const customRef = useRef<HTMLInputElement | null>(null);
  const [rect, setRect] = useState<DropdownRect | null>(null);
  const portalId = `zen-heading-color-portal-${level}`;
  const isCustom = !!value && value.startsWith("#");
  // Row 0 is Default, then each swatch, then Custom.
  const items = useMemo<Array<string | null>>(
    () => [null, ...HEADING_COLOR_SWATCHES.map((swatch) => swatch.id), "custom"],
    [],
  );
  const presetLabel = headingColorLabel(LEVEL_PRESET_SWATCH[level]);
  const defaultLabel = presetOn ? `Default (${presetLabel})` : "Default";

  useEffect(() => {
    if (!open) return;
    const current = items.findIndex((item) =>
      isCustom ? item === "custom" : item === value,
    );
    setActiveIdx(current >= 0 ? current : 0);
    setTimeout(() => listRef.current?.focus(), 0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node;
      if (buttonRef.current?.contains(target)) return;
      if (document.getElementById(portalId)?.contains(target)) return;
      setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open, portalId]);

  useLayoutEffect(() => {
    if (!open) return;
    const update = (): void => {
      const el = buttonRef.current;
      if (el) setRect(dropdownRectForElement(el, { minWidth: 200 }));
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    listRef.current
      .querySelector<HTMLElement>(`[data-idx="${activeIdx}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, open]);

  const close = (): void => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const commit = (item: string | null): void => {
    if (item === "custom") {
      // The system color panel; each pick applies live through onInput.
      customRef.current?.click();
      return;
    }
    onChange(item);
    close();
  };

  const handleKey = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveIdx(items.length - 1);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      commit(items[activeIdx] ?? null);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  const dot = (css: string): JSX.Element => (
    <span
      aria-hidden="true"
      className="h-3.5 w-3.5 shrink-0 rounded-full border border-paper-300/70"
      style={{ background: css }}
    />
  );

  const rowClass = (idx: number, selected: boolean): string =>
    [
      "flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm",
      activeIdx === idx
        ? "bg-paper-200 text-ink-900"
        : selected
          ? "text-ink-900"
          : "text-ink-700",
    ].join(" ");

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={`Heading ${level} color`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-48 max-w-full shrink-0 items-center justify-between gap-2 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-2 text-left text-sm text-ink-900 transition-colors hover:bg-paper-200"
      >
        <span className="flex min-w-0 items-center gap-2">
          {dot(value ? headingColorCss(value) : defaultCss)}
          <span className="truncate">
            {value ? headingColorLabel(value) : defaultLabel}
          </span>
        </span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="shrink-0 text-ink-500"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open &&
        rect &&
        createPortal(
          <div
            id={portalId}
            className="fixed z-popover flex flex-col overflow-hidden rounded-xl border border-paper-300 bg-paper-100 shadow-float"
            style={{
              left: rect.left,
              top: rect.top,
              bottom: rect.bottom,
              width: rect.width,
              maxHeight: rect.maxHeight,
            }}
          >
            <div
              ref={listRef}
              role="listbox"
              tabIndex={-1}
              aria-label={`Heading ${level} color`}
              onKeyDown={handleKey}
              className="min-h-0 flex-1 overflow-y-auto py-1 outline-none"
            >
              <button
                type="button"
                role="option"
                aria-selected={value === null}
                data-idx={0}
                onClick={() => commit(null)}
                onMouseMove={() => setActiveIdx(0)}
                className={rowClass(0, value === null)}
              >
                {dot(defaultCss)}
                {defaultLabel}
              </button>
              {HEADING_COLOR_SWATCHES.map((swatch, i) => {
                const idx = i + 1;
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    role="option"
                    aria-selected={value === swatch.id}
                    data-idx={idx}
                    onClick={() => commit(swatch.id)}
                    onMouseMove={() => setActiveIdx(idx)}
                    className={rowClass(idx, value === swatch.id)}
                  >
                    {dot(headingColorCss(swatch.id))}
                    {swatch.label}
                  </button>
                );
              })}
              <label
                role="option"
                aria-selected={isCustom}
                data-idx={items.length - 1}
                onMouseMove={() => setActiveIdx(items.length - 1)}
                className={[rowClass(items.length - 1, isCustom), "cursor-pointer"].join(" ")}
              >
                <input
                  ref={customRef}
                  type="color"
                  tabIndex={-1}
                  value={isCustom && value ? value : "#888888"}
                  onInput={(e) => onChange((e.target as HTMLInputElement).value)}
                  aria-label={`Heading ${level} custom color`}
                  className="h-4 w-5 shrink-0 cursor-pointer rounded border border-paper-300/70 bg-transparent p-0"
                />
                {isCustom && value ? `Custom ${value}` : "Custom…"}
              </label>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function FontRow({
  label,
  description,
  value,
  options,
  settingId,
  onChange,
}: {
  label: string;
  description?: string;
  value: string | null;
  options: string[];
  settingId?: string;
  onChange: (next: string | null) => void;
}): JSX.Element {
  // Wraps the picker under the label on a narrow row, like SegmentedRow.
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium text-ink-900">{label}</div>
        {description && (
          <div className="mt-1 text-xs leading-5 text-ink-500">
            {description}
          </div>
        )}
      </div>
      <FontPicker value={value} options={options} onChange={onChange} />
    </div>
  );
}

/** The searchable font dropdown (button plus portal list) behind FontRow, also
 *  used bare by the per-level heading rows. Arrows, Home, End, Enter and Escape
 *  work in its search field with Vim mode on or off. */
function FontPicker({
  value,
  options,
  onChange,
  ariaLabel,
  compact = false,
}: {
  value: string | null;
  options: string[];
  onChange: (next: string | null) => void;
  ariaLabel?: string;
  compact?: boolean;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState<DropdownRect | null>(null);

  // Reset the search box whenever the popover opens.
  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIdx(0);
      setTimeout(() => searchRef.current?.focus(), 0);
    }
  }, [open]);

  // Close on outside click.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node;
      if (buttonRef.current?.contains(target)) return;
      const portalRoot = document.getElementById("zen-font-portal");
      if (portalRoot?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Position the popover below the button; reposition on scroll/resize.
  useLayoutEffect(() => {
    if (!open) return;
    const update = (): void => {
      const el = buttonRef.current;
      if (!el) return;
      setRect(dropdownRectForElement(el));
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = q
      ? options.filter((o) => o.toLowerCase().includes(q))
      : options;
    return base.slice(0, 120);
  }, [query, options]);

  // Virtual item list: entry 0 is the "Default" reset, then every filtered
  // font. A single index tracks which row is keyboard-highlighted.
  // `null` represents the default / reset row.
  const items: Array<string | null> = useMemo(
    () => [null, ...filtered],
    [filtered],
  );

  // Clamp the active index whenever the filter narrows/widens.
  useEffect(() => {
    setActiveIdx((i) => Math.min(i, Math.max(0, items.length - 1)));
  }, [items.length]);

  // Scroll the keyboard-selected row into view.
  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(
      `[data-idx="${activeIdx}"]`,
    );
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, open]);

  const commit = (next: string | null): void => {
    onChange(next);
    setOpen(false);
  };

  const handleKey = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    // While composing (IME), let the input own Enter/Arrows. (#183)
    if (isImeComposing(e)) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => (i + 1 >= items.length ? items.length - 1 : i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = items[activeIdx];
      commit(item ?? null);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveIdx(items.length - 1);
    }
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={ariaLabel}
        onClick={() => setOpen((o) => !o)}
        className={[
          "flex max-w-full shrink-0 items-center justify-between gap-2 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-left text-sm text-ink-900 transition-colors hover:bg-paper-200",
          compact ? "w-48" : "w-[236px]",
        ].join(" ")}
      >
        <span
          className="truncate"
          style={{
            fontFamily: value
              ? `"${value}", ui-monospace, monospace`
              : undefined,
          }}
        >
          {value ?? "Default"}
        </span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="shrink-0 text-ink-500"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open &&
        rect &&
        createPortal(
          <div
            id="zen-font-portal"
            className="fixed z-popover flex flex-col overflow-hidden rounded-xl border border-paper-300 bg-paper-100 shadow-float"
            style={{
              left: rect.left,
              top: rect.top,
              bottom: rect.bottom,
              width: rect.width,
              maxHeight: rect.maxHeight,
            }}
          >
            <div className="border-b border-paper-300/60 p-2">
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKey}
                placeholder="Search fonts…"
                className="w-full rounded-lg bg-paper-200 px-2.5 py-2 text-sm text-ink-900 outline-none placeholder:text-ink-400"
              />
            </div>
            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto py-1">
              <button
                type="button"
                data-idx={0}
                onClick={() => commit(null)}
                onMouseMove={() => setActiveIdx(0)}
                className={[
                  "flex w-full items-center px-3 py-1.5 text-left text-sm",
                  activeIdx === 0
                    ? "bg-paper-200 text-ink-900"
                    : value === null
                      ? "text-ink-900"
                      : "text-ink-700",
                ].join(" ")}
              >
                Default
              </button>
              {filtered.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-ink-400">
                  {options.length === 0
                    ? "No fonts available"
                    : "No fonts match your search"}
                </div>
              ) : (
                filtered.map((f, i) => {
                  const idx = i + 1;
                  const isActive = activeIdx === idx;
                  return (
                    <button
                      key={f}
                      type="button"
                      data-idx={idx}
                      onClick={() => commit(f)}
                      onMouseMove={() => setActiveIdx(idx)}
                      className={[
                        "flex w-full items-center px-3 py-1.5 text-left text-sm",
                        isActive
                          ? "bg-paper-200 text-ink-900"
                          : value === f
                            ? "text-ink-900"
                            : "text-ink-800",
                      ].join(" ")}
                      style={{ fontFamily: `"${f}", ui-monospace, monospace` }}
                    >
                      {f}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function SliderRow({
  label,
  description,
  value,
  min,
  max,
  step,
  unit,
  format,
  settingId,
  onChange,
}: {
  label: string;
  description?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  format?: (v: number) => string;
  settingId?: string;
  onChange: (next: number) => void;
}): JSX.Element {
  const display =
    (format ? format(value) : String(value)) + (unit && !format ? unit : "");
  // Wraps the slider under the label on a narrow row, like SegmentedRow; the
  // track gives way before the value does when a row of its own is too narrow.
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium text-ink-900">{label}</div>
        {description && (
          <div className="mt-1 text-xs leading-5 text-ink-500">
            {description}
          </div>
        )}
      </div>
      <div className="flex max-w-full shrink-0 items-center gap-3">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="zen-slider h-1 w-[140px] min-w-0 cursor-pointer appearance-none rounded-full"
        />
        <div className="min-w-[54px] text-right text-sm tabular-nums text-ink-800">
          {display}
        </div>
      </div>
    </div>
  );
}

function NumberRow({
  label,
  description,
  value,
  min,
  max,
  step,
  unit,
  format,
  settingId,
  onChange,
}: {
  label: string;
  description?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  format?: (v: number) => string;
  settingId?: string;
  onChange: (next: number) => void;
}): JSX.Element {
  const display = (format ? format(value) : String(value)) + (unit ?? "");
  const clamp = (n: number): number => Math.min(max, Math.max(min, n));
  return (
    <div
      className="flex items-center justify-between gap-4 px-6 py-3"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-ink-900">{label}</div>
        {description && (
          <div className="text-xs text-ink-500">{description}</div>
        )}
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onChange(clamp(+(value - step).toFixed(2)))}
          className="flex h-7 w-7 items-center justify-center rounded-md border border-paper-300 bg-paper-50 text-ink-700 hover:bg-paper-200"
        >
          −
        </button>
        <div className="min-w-[56px] text-center text-sm tabular-nums text-ink-800">
          {display}
        </div>
        <button
          type="button"
          onClick={() => onChange(clamp(+(value + step).toFixed(2)))}
          className="flex h-7 w-7 items-center justify-center rounded-md border border-paper-300 bg-paper-50 text-ink-700 hover:bg-paper-200"
        >
          +
        </button>
      </div>
    </div>
  );
}

/** The tray setting's description, in the platform's own words: macOS keeps
 *  the app alive without windows anyway and calls the tray the menu bar, while
 *  Linux and Windows quit on close and have no Ctrl+Q of their own. */
function keepRunningInTrayDescription(platform: string): string {
  const mac = platform === "darwin";
  return [
    `Closing the last window hides it instead of ${mac ? "closing it" : "quitting"}, and a ZenNotes icon in the ${mac ? "menu bar" : "system tray"} brings it back.`,
    "Cloud sync and the Quick capture hotkey keep working meanwhile, and the icon shows the sync state.",
    mac
      ? "Quit from the icon's menu or with Cmd+Q."
      : "Quit from the icon's menu, or with Quit ZenNotes in the command palette.",
    "If your desktop has no tray, open ZenNotes again to bring the window back.",
  ].join(" ");
}

function ToggleRow({
  label,
  description,
  value,
  settingId,
  onChange,
}: {
  label: string;
  description?: string;
  value: boolean;
  settingId?: string;
  onChange: (next: boolean) => void;
}): JSX.Element {
  return (
    <label
      className="flex cursor-pointer items-center justify-between gap-5 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-ink-900">{label}</div>
        {description && (
          <div className="mt-1 text-xs leading-5 text-ink-500">
            {description}
          </div>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        onClick={() => onChange(!value)}
        className={[
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors",
          value ? "bg-accent" : "bg-paper-300",
        ].join(" ")}
      >
        <span
          className={[
            "inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform",
            value ? "translate-x-4" : "translate-x-0.5",
          ].join(" ")}
        />
      </button>
    </label>
  );
}

/** Slugify a human status name into the id stored in `kanban_statuses` and the
 *  `@status:<id>` token (lower-case, non-alphanumerics to underscores). */
function slugifyStatus(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\d]+/gu, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
}

/** Settings editor for the custom-status Kanban columns. Add, rename, reorder,
 *  and remove columns without touching config.toml by hand; changes are written
 *  straight back to the config file (and the per-vault view override). (#354) */
function KanbanFolderRootRow({ settingId }: { settingId?: string }): JSX.Element {
  const root = useStore((s) => s.kanbanFolderRoot);
  const setKanbanFolderRoot = useStore((s) => s.setKanbanFolderRoot);
  const folders = useStore((s) => s.folders);
  const vaultSettings = useStore((s) => s.vaultSettings);
  // The root is a folder inside the primary notes area, like `Specific folder`.
  const choices = useMemo(
    () => primaryFolderChoices(folders, vaultSettings),
    [folders, vaultSettings],
  );
  const [draft, setDraft] = useState(root);
  useEffect(() => {
    setDraft(root);
  }, [root]);
  const commit = (): void => {
    setKanbanFolderRoot(draft);
  };
  return (
    <div className="px-5 py-4" {...settingsSearchTargetProps(settingId)}>
      <div className="text-sm font-medium text-ink-900">Group by the folders inside</div>
      <div className="mt-1 text-xs leading-5 text-ink-500">
        A folder path relative to your notes, such as <code>Projects</code>: its
        subfolders become the columns, deeper notes roll up to their subfolder,
        and notes outside it share an “Other folders” column. Leave it empty for
        one column per note folder. On the board, <code>:folderroot Projects</code>{" "}
        does the same; <code>kanban_folder_root</code> in config.toml is the
        file-level key.
      </div>
      <div className="mt-3 flex items-center gap-2">
        <FolderPickerInput
          type="text"
          value={draft}
          choices={choices}
          current={root}
          aria-label="Group by the folders inside"
          placeholder="Projects"
          onChange={setDraft}
          onPick={(next) => {
            setDraft(next);
            setKanbanFolderRoot(next);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
          }}
          className="w-64 rounded-md border border-paper-300 bg-paper-50 px-2.5 py-1.5 text-sm text-ink-900 outline-none focus:border-accent"
        />
        {root && (
          <Button variant="secondary" size="sm" onClick={() => setKanbanFolderRoot("")}>
            Clear
          </Button>
        )}
      </div>
    </div>
  );
}

function KanbanStatusesRow({ settingId }: { settingId?: string }): JSX.Element {
  const statuses = useStore((s) => s.kanbanStatuses);
  const setKanbanStatuses = useStore((s) => s.setKanbanStatuses);
  const [rows, setRows] = useState<string[]>(statuses);
  const [draft, setDraft] = useState("");
  useEffect(() => {
    setRows(statuses);
  }, [statuses]);

  const commit = (next: string[]): void => {
    const cleaned: string[] = [];
    for (const raw of next) {
      const id = slugifyStatus(raw);
      if (id && !cleaned.includes(id)) cleaned.push(id);
    }
    setRows(cleaned);
    setKanbanStatuses(cleaned);
  };
  const addDraft = (): void => {
    const id = slugifyStatus(draft);
    if (!id) return;
    setDraft("");
    commit([...rows, id]);
  };
  const removeAt = (i: number): void => commit(rows.filter((_, k) => k !== i));
  const moveAt = (i: number, dir: -1 | 1): void => {
    const j = i + dir;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    commit(next);
  };

  return (
    <div className="px-5 py-4" {...settingsSearchTargetProps(settingId)}>
      <div className="text-sm font-medium text-ink-900">
        Custom Kanban statuses
      </div>
      <div className="mt-1 text-xs leading-5 text-ink-500">
        The columns for the Tasks Kanban “Custom status” board, in order. Saved
        to your config file. Move a task by dragging its card, or focus it and
        press Shift+H / Shift+L; you never have to type the tokens by hand.
      </div>
      <div className="mt-3 space-y-2">
        {rows.length === 0 && (
          <div className="rounded-md border border-dashed border-paper-300 px-3 py-2 text-xs text-ink-500">
            No statuses yet. Add your first column below (for example Backlog,
            In progress, Review, Done).
          </div>
        )}
        {rows.map((id, i) => (
          <div key={i} className="flex items-center gap-2">
            <input
              value={rows[i]}
              onChange={(e) => {
                const next = [...rows];
                next[i] = e.target.value;
                setRows(next);
              }}
              onBlur={() => commit(rows)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commit(rows);
                }
              }}
              aria-label={`Status ${i + 1}`}
              className="min-w-0 flex-1 rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1.5 text-sm text-ink-900 outline-none focus:border-accent/60"
            />
            <button
              type="button"
              onClick={() => moveAt(i, -1)}
              disabled={i === 0}
              aria-label="Move up"
              className="rounded-md px-2 py-1 text-xs text-ink-500 hover:bg-paper-200 disabled:opacity-40"
            >
              ↑
            </button>
            <button
              type="button"
              onClick={() => moveAt(i, 1)}
              disabled={i === rows.length - 1}
              aria-label="Move down"
              className="rounded-md px-2 py-1 text-xs text-ink-500 hover:bg-paper-200 disabled:opacity-40"
            >
              ↓
            </button>
            <button
              type="button"
              onClick={() => removeAt(i)}
              aria-label="Remove status"
              className="rounded-md px-2 py-1 text-xs text-ink-500 hover:bg-rose-500/15 hover:text-rose-400"
            >
              Remove
            </button>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addDraft();
            }
          }}
          placeholder="New status, e.g. In progress"
          aria-label="New status name"
          data-kanban-status-input=""
          className="min-w-0 flex-1 rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1.5 text-sm text-ink-900 outline-none focus:border-accent/60"
        />
        <button
          type="button"
          onClick={addDraft}
          className="shrink-0 rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:opacity-90"
        >
          Add status
        </button>
      </div>
    </div>
  );
}

const NO_TASKS_FOLDERS: string[] = [];

/** Settings editor for one of the vault's two Tasks folder lists: the Task
 *  folders that narrow Tasks to themselves (`tasks.includedFolders`, #962) and
 *  the folders kept out (`tasks.excludedFolders`, #458). The sidebar folder
 *  context menu is the primary way in; this list is where entries are
 *  reviewed, removed, or typed by hand. Saved to vault.json, so it travels with
 *  the vault and applies to every runtime. */
function TasksFolderListRow({
  list,
  settingId,
}: {
  list: "includedFolders" | "excludedFolders";
  settingId?: string;
}): JSX.Element {
  const folders = useStore(
    (s) => s.vaultSettings.tasks?.[list] ?? NO_TASKS_FOLDERS,
  );
  const toggle = useStore((s) =>
    list === "includedFolders"
      ? s.toggleTasksIncludedFolder
      : s.toggleTasksExcludedFolder,
  );
  const vaultFolders = useStore((s) => s.folders);
  const vaultSettings = useStore((s) => s.vaultSettings);
  const [draft, setDraft] = useState("");
  const included = list === "includedFolders";
  // Both lists store paths from the vault root, and an area itself is a fair
  // pick (the sidebar offers its menu items on an area too). Folders already
  // listed are not offered again.
  const choices = useMemo(
    () =>
      vaultFolderPathChoices(vaultFolders, vaultSettings, {
        areaRoots: true,
      }).filter((choice) => !folders.includes(choice.value)),
    [vaultFolders, vaultSettings, folders],
  );

  const add = (raw: string): void => {
    const cleaned = normalizeTasksExcludedFolder(raw);
    if (!cleaned || folders.includes(cleaned)) return;
    setDraft("");
    void toggle(cleaned);
  };
  const addDraft = (): void => add(draft);

  return (
    <div className="px-5 py-4" {...settingsSearchTargetProps(settingId)}>
      <div className="text-sm font-medium text-ink-900">
        {included ? "Task folders" : "Folders excluded from Tasks"}
      </div>
      <div className="mt-1 text-xs leading-5 text-ink-500">
        {included ? (
          <>
            When this lists folders, only the notes inside them feed the Tasks
            list, boards, and calendars, and every other checkbox stays a plain
            checkbox. Leave it empty to collect tasks from the whole vault.
            Right-click a folder in the sidebar and choose “Use as Task
            Folder”, or add its vault path here.
          </>
        ) : (
          <>
            Notes in these folders never feed the Tasks list, boards, or
            calendars (their checkboxes stay plain checkboxes), even inside a
            Task folder. Right-click a folder in the sidebar and choose
            “Exclude from Tasks”, or add its vault path here.
          </>
        )}{" "}
        Saved in the vault itself, so the CLI, MCP, and the self-hosted server
        respect it too.
      </div>
      <div className="mt-3 space-y-2">
        {folders.length === 0 && (
          <div className="rounded-md border border-dashed border-paper-300 px-3 py-2 text-xs text-ink-500">
            {included
              ? "No Task folders: tasks come from the whole vault."
              : "No folders excluded. Reading lists and media backlogs are the usual candidates."}
          </div>
        )}
        {folders.map((relDir) => (
          <div key={relDir} className="flex items-center gap-2">
            <div className="min-w-0 flex-1 truncate rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1.5 font-mono text-xs text-ink-900">
              {relDir}
            </div>
            <button
              type="button"
              onClick={() => void toggle(relDir)}
              aria-label={
                included
                  ? `Stop using ${relDir} as a Task folder`
                  : `Include ${relDir} in Tasks again`
              }
              className="rounded-md px-2 py-1 text-xs text-ink-500 hover:bg-rose-500/15 hover:text-rose-400"
            >
              Remove
            </button>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <FolderPickerInput
          value={draft}
          choices={choices}
          onChange={setDraft}
          onPick={add}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !isImeComposing(e)) {
              e.preventDefault();
              addDraft();
            }
          }}
          placeholder="Pick a folder or type its path"
          aria-label={
            included
              ? "Folder to use as a Task folder"
              : "Folder to exclude from Tasks"
          }
          data-tasks-folder-picker={list}
          className="min-w-0 flex-1 rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1.5 text-sm text-ink-900 outline-none focus:border-accent/60"
        />
        <button
          type="button"
          onClick={addDraft}
          className="shrink-0 rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:opacity-90"
        >
          {included ? "Add Task folder" : "Exclude folder"}
        </button>
      </div>
    </div>
  );
}

/** Settings editor for the vault's `typstPreambles.folder` name (#562).
 *  The folder does double duty: its notes are the Typst preambles, and they
 *  are the notes every tag scanner skips, because `#let vec(x) = …` is a Typst
 *  variable rather than a tag. Renaming it therefore moves both at once, which
 *  is the way out for a vault that keeps ordinary tagged notes in a folder it
 *  happens to have called `typst`. Saved to vault.json, so it travels with the
 *  vault and applies on every runtime. */
function TypstPreambleFolderRow({
  settingId,
}: {
  settingId?: string;
}): JSX.Element {
  const stored = useStore((s) => s.vaultSettings.typstPreambles?.folder);
  const setTypstPreambleFolder = useStore((s) => s.setTypstPreambleFolder);
  const folders = useStore((s) => s.folders);
  // The setting is one folder name matched at any depth, so the picker
  // offers the vault's folder names rather than paths.
  const choices = useMemo(() => folderNameChoices(folders), [folders]);
  const effective = resolveTypstPreambleFolder(stored);
  const [draft, setDraft] = useState(effective);
  // Someone else (another window, a hand edit of vault.json) can move the
  // folder while this row is mounted; follow it rather than showing a stale
  // name the user never typed.
  useEffect(() => {
    setDraft(effective);
  }, [effective]);

  const commit = (): void => {
    const cleaned = normalizeTypstPreambleFolder(draft);
    if (!cleaned) {
      setDraft(effective);
      return;
    }
    void setTypstPreambleFolder(cleaned);
  };

  return (
    <div className="px-5 py-4" {...settingsSearchTargetProps(settingId)}>
      <div className="text-sm font-medium text-ink-900">
        Typst preamble folder
      </div>
      <div className="mt-1 text-xs leading-5 text-ink-500">
        Notes in this folder are preambles, and their #tags are left out of the
        tag list: a preamble is Typst source, where `#let` and `#var` are
        variables rather than tags. Rename it if you keep ordinary tagged notes
        in a folder called typst. Saved in the vault itself, so the CLI, MCP,
        and the self-hosted server agree.
      </div>
      <div className="mt-3 flex items-center gap-2">
        <FolderPickerInput
          value={draft}
          choices={choices}
          current={effective}
          onChange={setDraft}
          onPick={(next) => {
            setDraft(next);
            void setTypstPreambleFolder(next);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
            if (e.key === "Escape") {
              e.preventDefault();
              setDraft(effective);
            }
          }}
          onBlur={commit}
          placeholder={TYPST_PREAMBLE_FOLDER}
          aria-label="Typst preamble folder name"
          className="min-w-0 flex-1 rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1.5 font-mono text-sm text-ink-900 outline-none focus:border-accent/60"
        />
        {effective !== TYPST_PREAMBLE_FOLDER && (
          <button
            type="button"
            onClick={() => void setTypstPreambleFolder(TYPST_PREAMBLE_FOLDER)}
            className="shrink-0 rounded-md px-2 py-1 text-xs text-ink-500 hover:bg-paper-200"
          >
            Reset
          </button>
        )}
      </div>
    </div>
  );
}

function SegmentedRow<T extends string>({
  label,
  description,
  value,
  options,
  settingId,
  onChange,
}: {
  label: string;
  description?: string;
  value: T;
  options: { value: T; label: string }[];
  settingId?: string;
  onChange: (next: T) => void;
}): JSX.Element {
  // The options wrap under the label when the row is too narrow, as the
  // Vault Location buttons do (#871), and wrap within themselves when even
  // a row of their own is too narrow. On one unwrapping line, three long
  // options in a tablet-width or minimum-width Settings pane squeezed the
  // label and description to one word per line, and ran past the card.
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium text-ink-900">{label}</div>
        {description && (
          <div className="mt-1 text-xs leading-5 text-ink-500">
            {description}
          </div>
        )}
      </div>
      <div className="inline-flex max-w-full shrink-0 flex-wrap rounded-xl border border-paper-300/70 bg-paper-100/75 p-1">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={[
              "rounded-lg px-3 py-1.5 text-xs transition-colors",
              value === option.value
                ? "bg-paper-50 text-ink-900 shadow-sm"
                : "text-ink-600 hover:text-ink-900",
            ].join(" ")}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function CliSettings(): JSX.Element {
  const [status, setStatus] = useState<CliInstallStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const next = await window.zen.cliGetStatus();
      setStatus(next);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onInstall = async (repairToken?: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await window.zen.cliInstall(repairToken ? { repairToken } : undefined);
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onUninstall = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await window.zen.cliUninstall();
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const copyToClipboard = (text: string): void => {
    window.zen.clipboardWriteText(text);
  };

  if (status == null) {
    return (
      <div className="space-y-6">
        <Section
          title="Command-Line Tool"
          description="Install the `zn` shell command for terminal-based note workflows."
          settingId="zen-command-line-tool"
        >
          <InlineNote>Checking install status…</InlineNote>
        </Section>
      </div>
    );
  }

  if (!status.supportedPlatform) {
    return (
      <div className="space-y-6">
        <Section
          title="Command-Line Tool"
          description="Install the `zn` shell command for terminal-based note workflows."
          settingId="zen-command-line-tool"
        >
          <InlineNote>
            {status.reason ?? "Not supported on this platform yet."}
          </InlineNote>
        </Section>
      </div>
    );
  }

  const installed = status.installedAt != null;
  const ours = status.installedByThisApp;
  const chip = status.repair
    ? { label: "Needs repair", tone: "warn" as const }
    : installed
      ? ours
        ? { label: "Installed", tone: "ok" as const }
        : { label: "External install", tone: "warn" as const }
      : { label: "Not installed", tone: "off" as const };

  const isUnavailable = !status.available;

  return (
    <div className="space-y-6">
      <Section
        title="Command-Line Tool"
        description={
          status.runtime === "go"
            ? "Use zn for scripts, note capture, and MCP. Run zn tui to open ZenNotes in your terminal. Your existing commands keep working."
            : "Use zn to capture, search, and edit notes from your terminal, scripts, and MCP clients. Run zn --help to get started."
        }
        settingId="zen-command-line-tool"
      >
        <div className="flex flex-col gap-3 px-5 py-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-sm font-medium text-ink-900">zn</span>
                <span
                  className={[
                    "rounded-full border px-2 py-0.5 text-2xs font-medium uppercase tracking-[0.14em]",
                    statusChipClass(chip.tone),
                  ].join(" ")}
                >
                  {chip.label}
                </span>
              </div>
              <div className="mt-1 text-xs leading-5 text-ink-500">
                {status.repair
                  ? "This shortcut points to an app location that no longer exists. Review the replacement below, then repair it in place."
                  : installed && ours
                    ? status.pathModel === "user-path"
                      ? `Active in terminals opened from now on. Run \`zn tui\` to open the terminal app, or \`zn --help\` for commands.`
                      : status.runtime === "go"
                        ? `Active. Run \`zn tui\` to open the terminal app, or \`zn --help\` for commands.`
                        : `Active. Run \`zn --help\` from any terminal.`
                    : installed && !ours
                      ? `This installation is managed outside ZenNotes. Keep using its installer or package manager for updates.`
                      : status.pathModel === "user-path"
                        ? `Installs zn at ${status.defaultTarget} and adds its folder to your PATH.`
                        : status.requiresSudo
                          ? `Installs zn at ${status.defaultTarget}. Administrator access is needed because no user-writable directory was found on your PATH.`
                          : `Installs zn at ${status.defaultTarget}.`}
              </div>
              {status.repair && (
                <div className="mt-2 space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs leading-5 text-ink-700">
                  <div className="font-medium">Repair this shortcut</div>
                  <div>
                    Previous target:{" "}
                    <code className="break-all font-mono">
                      {status.repair.oldTarget}
                    </code>
                  </div>
                  <div>
                    New target:{" "}
                    <code className="break-all font-mono">
                      {status.repair.newTarget}
                    </code>
                  </div>
                  <div className="text-ink-500">
                    The previous target will be saved in{" "}
                    <code className="break-all font-mono">
                      {status.repair.backupPath}
                    </code>
                    .
                  </div>
                </div>
              )}
              {status.runtimeVersion && ours && (
                <div className="mt-1 text-xs text-ink-500">
                  Installed version: {status.runtimeVersion}
                </div>
              )}
              {status.runtimeError && (
                <div className="mt-1.5 text-xs leading-5 text-amber-500">
                  {status.runtimeError}
                  {installed ? " Your existing CLI remains available." : ""}
                </div>
              )}
              {status.reason && (
                <div className="mt-1.5 text-xs leading-5 text-amber-500">
                  {status.reason}
                </div>
              )}
              {!installed && status.pathHint && (
                <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs leading-5 text-ink-700">
                  <div className="font-medium text-amber-600">
                    {status.defaultTarget.replace(/\/[^/]+$/, "")} is not on
                    your PATH.
                  </div>
                  <div className="mt-1 text-ink-500">
                    After install, run this once so your shell can find{" "}
                    <code className="font-mono">zn</code>:
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <code className="min-w-0 flex-1 break-all rounded-md bg-paper-100/80 px-2 py-1 font-mono text-xs text-ink-900">
                      {status.pathHint}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(status.pathHint ?? "")}
                      className="shrink-0 rounded-md border border-paper-300/70 bg-paper-100/80 px-2 py-1 text-xs font-medium text-ink-700 hover:bg-paper-200"
                    >
                      Copy
                    </button>
                  </div>
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {status.repair && (
                <Button
                  size="sm"
                  onClick={() => void onInstall(status.repair?.token)}
                  disabled={busy || isUnavailable}
                >
                  {busy ? "Repairing…" : "Repair shortcut"}
                </Button>
              )}
              {installed && ours && status.runtimeError && (
                <Button
                  size="sm"
                  onClick={() => void onInstall()}
                  disabled={busy}
                >
                  Repair
                </Button>
              )}
              {installed && !status.repair ? (
                <button
                  type="button"
                  onClick={() => void onUninstall()}
                  disabled={busy || (installed && !ours)}
                  className={[
                    "rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors",
                    busy || (installed && !ours)
                      ? "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400"
                      : "border-paper-300/70 bg-paper-100/80 text-ink-700 hover:bg-paper-200",
                  ].join(" ")}
                >
                  {busy ? "Working…" : "Uninstall"}
                </button>
              ) : !installed ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void onInstall()}
                  disabled={busy || isUnavailable}
                >
                  {busy ? "Installing…" : "Install"}
                </Button>
              ) : null}
            </div>
          </div>
          {error && (
            <div role="alert" className="text-xs text-ink-900">
              Something went wrong: {error}
            </div>
          )}
          <div className="flex items-center gap-2 border-t border-paper-300/45 pt-2 text-xs text-ink-500">
            <span className="text-2xs font-medium uppercase tracking-[0.14em] text-ink-400">
              Path
            </span>
            <code className="min-w-0 flex-1 break-all rounded-md bg-paper-100/80 px-2 py-1 font-mono text-xs text-ink-800">
              {status.installedAt ?? status.defaultTarget}
            </code>
            <button
              type="button"
              onClick={() =>
                copyToClipboard(status.installedAt ?? status.defaultTarget)
              }
              className="shrink-0 rounded-md border border-paper-300/70 bg-paper-100/80 px-2 py-1 text-xs font-medium text-ink-700 hover:bg-paper-200"
            >
              Copy
            </button>
          </div>
        </div>
      </Section>

      {status.runtime === "go" && installed && ours && <CliUpdatesSection />}

      <RaycastExtensionSettings
        cliInstalled={installed && !status.repair}
        copyToClipboard={copyToClipboard}
      />

      <Section
        title="Quick reference"
        description="A handful of the most useful commands. Quote paths with spaces, or pass them with `--path`. Run `zn --help` for the full list."
        settingId="cli-quick-reference"
      >
        <div className="space-y-2 px-5 py-4 font-mono text-xs leading-6 text-ink-800">
          {status.runtime === "go" && <div>zn tui</div>}
          <div>zn list --tag idea</div>
          <div>zn read "inbox/Project.md"</div>
          <div>zn read --path "hellointerview/system design.md"</div>
          <div>echo "hello" | zn capture</div>
          <div>zn append daily.md --body "- talked to alice"</div>
          <div>zn search "deadline" --json | jq .</div>
          <div>zn mcp # used by Claude Code/Desktop/Codex</div>
        </div>
      </Section>

    </div>
  );
}

/**
 * The desktop-managed zn updates itself from signed ZenNotes/tui releases, so
 * a CLI fix ships without a ZenNotes release. This shows which version runs,
 * which one this build carries as its floor, and the result of the last check.
 */
function CliUpdatesSection(): JSX.Element | null {
  const [update, setUpdate] = useState<CliUpdateState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void window.zen
      .cliUpdateGetState?.()
      .then((next) => {
        if (!cancelled) setUpdate(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // A scheduled check can start or finish while this page is open.
  useEffect(() => window.zen.onCliUpdateState?.((next) => setUpdate(next)), []);

  if (!update?.supported || !window.zen.cliUpdateCheck) return null;

  const check = async (install: boolean): Promise<void> => {
    setBusy(true);
    try {
      const next = await window.zen.cliUpdateCheck?.({ install });
      if (next) setUpdate(next);
    } finally {
      setBusy(false);
    }
  };

  const setAutoUpdate = async (enabled: boolean): Promise<void> => {
    const next = await window.zen.cliSetAutoUpdate?.(enabled);
    if (next) setUpdate(next);
  };

  const checking = busy || update.phase === "checking";
  const ahead =
    update.bundledVersion != null &&
    update.installedVersion != null &&
    update.bundledVersion !== update.installedVersion;

  return (
    <Section
      title="Updates"
      description="ZenNotes installs new zn releases itself, so the command-line tool no longer waits for a ZenNotes update. Every release is checked against its signature before it runs."
      settingId="cli-updates"
    >
      <ToggleRow
        label="Update zn automatically"
        description="Checks once a day and installs newer releases. When off, ZenNotes still checks and offers the update here."
        value={update.autoUpdate}
        settingId="cli-auto-update"
        onChange={(next) => void setAutoUpdate(next)}
      />
      <div className="flex items-start justify-between gap-4 px-5 py-4">
        <div className="min-w-0 text-xs leading-5 text-ink-500">
          <div
            className="text-sm font-medium text-ink-900"
            data-cli-update-installed
          >
            zn {update.installedVersion ?? "not set up yet"}
          </div>
          {ahead && (
            <div>This copy of ZenNotes ships zn {update.bundledVersion}.</div>
          )}
          {update.message && (
            <div
              data-cli-update-message
              className={update.phase === "error" ? "text-amber-500" : undefined}
            >
              {update.message}
            </div>
          )}
          {update.lastCheckedAt != null && (
            <div>
              Last checked{" "}
              {new Date(update.lastCheckedAt).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {update.phase === "available" && !update.autoUpdate && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => void check(true)}
              disabled={checking}
            >
              Install zn {update.availableVersion}
            </Button>
          )}
          <Button
            size="sm"
            onClick={() => void check(update.autoUpdate)}
            disabled={checking}
            data-cli-update-check
          >
            {checking ? "Checking…" : "Check for updates"}
          </Button>
        </div>
      </div>
    </Section>
  );
}

function RaycastExtensionSettings({
  cliInstalled,
  copyToClipboard,
}: {
  cliInstalled: boolean;
  copyToClipboard: (text: string) => void;
}): JSX.Element {
  const [status, setStatus] = useState<RaycastExtensionStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const next = await window.zen.raycastGetStatus();
      setStatus(next);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onInstall = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const next = await window.zen.raycastInstall();
      setStatus(next);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (status == null) {
    return (
      <Section
        title="Raycast Extension"
        description="Install the ZenNotes Raycast extension locally from this app instead of waiting for the Raycast Store review."
        settingId="raycast-extension"
      >
        <InlineNote>Checking Raycast status…</InlineNote>
      </Section>
    );
  }

  const chip = raycastStatusChip(status, cliInstalled);
  const installDisabled = busy || !cliInstalled || !status.available;
  const installLabel = busy
    ? "Installing…"
    : status.installed
      ? status.upToDate
        ? "Reinstall"
        : "Update"
      : "Install";
  const detail = raycastStatusDetail(status, cliInstalled);
  const toolchainDetail = [
    `Raycast ${status.raycastInstalled ? "found" : "missing"}`,
    `Node ${status.nodeVersion ?? "missing"}`,
    `npm ${status.npmVersion ?? "missing"}`,
  ].join(" · ");

  return (
    <Section
      title="Raycast Extension"
      description="Install the ZenNotes Raycast extension locally from this app instead of waiting for the Raycast Store review."
      settingId="raycast-extension"
    >
      <div className="flex flex-col gap-3 px-5 py-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-sm font-medium text-ink-900">
                ZenNotes for Raycast
              </span>
              <span
                className={[
                  "rounded-full border px-2 py-0.5 text-2xs font-medium uppercase tracking-[0.14em]",
                  statusChipClass(chip.tone),
                ].join(" ")}
              >
                {chip.label}
              </span>
            </div>
            <div className="mt-1 text-xs leading-5 text-ink-500">{detail}</div>
            <div className="mt-1 text-xs leading-5 text-ink-400">
              {toolchainDetail}
            </div>
            {!cliInstalled && (
              <div className="mt-1.5 text-xs leading-5 text-amber-500">
                Install the <code className="font-mono">zen</code> CLI above
                first. The Raycast command calls it to read your local vault.
              </div>
            )}
            {cliInstalled && status.reason && (
              <div className="mt-1.5 text-xs leading-5 text-amber-500">
                {status.reason}
              </div>
            )}
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void onInstall()}
            disabled={installDisabled}
            className="shrink-0"
          >
            {installLabel}
          </Button>
        </div>

        <div className="flex items-center gap-2 border-t border-paper-300/45 pt-2 text-xs text-ink-500">
          <span className="text-2xs font-medium uppercase tracking-[0.14em] text-ink-400">
            Local copy
          </span>
          <code className="min-w-0 flex-1 break-all rounded-md bg-paper-100/80 px-2 py-1 font-mono text-xs text-ink-800">
            {status.extensionPath}
          </code>
          <button
            type="button"
            onClick={() => copyToClipboard(status.extensionPath)}
            className="shrink-0 rounded-md border border-paper-300/70 bg-paper-100/80 px-2 py-1 text-xs font-medium text-ink-700 hover:bg-paper-200"
          >
            Copy
          </button>
        </div>
      </div>

      {error && (
        <InlineNote>
          <span className="text-ink-900">Something went wrong:</span> {error}
        </InlineNote>
      )}
    </Section>
  );
}

function raycastStatusChip(
  status: RaycastExtensionStatus,
  cliInstalled: boolean,
): { label: string; tone: "ok" | "warn" | "off" } {
  if (!status.supportedPlatform) return { label: "Not supported", tone: "off" };
  if (status.installed && status.upToDate)
    return { label: "Installed", tone: "ok" };
  if (status.installed && !status.upToDate)
    return { label: "Update available", tone: "warn" };
  if (status.available && cliInstalled) return { label: "Ready", tone: "off" };
  return { label: "Not ready", tone: "off" };
}

function raycastStatusDetail(
  status: RaycastExtensionStatus,
  cliInstalled: boolean,
): string {
  if (!status.supportedPlatform) {
    return status.reason ?? "Raycast extensions are available on macOS only.";
  }
  if (status.installed && status.upToDate) {
    return "Installed locally. Search for “Search Notes” in Raycast to use it.";
  }
  if (status.installed) {
    return `A local copy exists from ZenNotes ${status.installedVersion ?? "an older version"}. Update it to match ${status.bundledVersion}.`;
  }
  if (!cliInstalled) {
    return "The extension can be installed after the local ZenNotes CLI is available.";
  }
  if (!status.available) {
    return status.reason ?? "Local installation is not available yet.";
  }
  return "Copies the bundled extension into app data, installs dependencies, builds it, and imports it into Raycast.";
}

function McpSettings(): JSX.Element {
  const [statuses, setStatuses] = useState<McpClientStatus[] | null>(null);
  const [runtime, setRuntime] = useState<McpServerRuntime | null>(null);
  const [busyId, setBusyId] = useState<McpClientId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCommand, setShowCommand] = useState(false);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const [s, r] = await Promise.all([
        window.zen.mcpGetStatuses(),
        window.zen.mcpGetRuntime(),
      ]);
      setStatuses(s);
      setRuntime(r);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onInstall = async (id: McpClientId): Promise<void> => {
    setBusyId(id);
    try {
      await window.zen.mcpInstall(id);
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const onUninstall = async (id: McpClientId): Promise<void> => {
    setBusyId(id);
    try {
      await window.zen.mcpUninstall(id);
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const copy = (text: string): void => {
    window.zen.clipboardWriteText(text);
  };

  const commandPreview = runtime
    ? `${runtime.command} ${runtime.args.map((a) => (a.includes(" ") ? `"${a}"` : a)).join(" ")}`
    : "Checking…";
  const entryMissing = runtime !== null && runtime.entryPath == null;

  const serverStatusLabel =
    runtime == null ? "Checking\u2026" : entryMissing ? "Not built" : "Ready";
  const serverStatusTone =
    runtime == null ? "off" : entryMissing ? "warn" : "ok";
  const serverStatusClass = statusChipClass(serverStatusTone);

  // The web client has no MCP runtime to describe and nothing to install
  // into; say so instead of rendering controls that cannot work (#672).
  if (runtime?.unavailableReason) {
    return (
      <div className="space-y-6">
        <Section
          title="MCP server"
          description="Connectors are set up from the ZenNotes desktop app."
          settingId="mcp-server"
        >
          <div className="px-5 py-4">
            <div className="flex items-center gap-2">
              <span
                className={[
                  "rounded-full border px-2 py-0.5 text-2xs font-medium uppercase tracking-[0.14em]",
                  statusChipClass("off"),
                ].join(" ")}
              >
                Desktop only
              </span>
            </div>
            <p className="mt-3 text-xs leading-5 text-ink-600">
              {runtime.unavailableReason}
            </p>
          </div>
        </Section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <AgentSkillsSetting />

      <Section
        title="MCP server"
        description="ZenNotes bundles a local MCP server that every client below connects to. It uses the packaged Electron binary in plain-Node mode, so no separate Node install is required."
        settingId="mcp-server"
      >
        <div className="px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span
                className={[
                  "rounded-full border px-2 py-0.5 text-2xs font-medium uppercase tracking-[0.14em]",
                  serverStatusClass,
                ].join(" ")}
              >
                {serverStatusLabel}
              </span>
              <span className="text-xs text-ink-500">
                {runtime == null
                  ? "Querying runtime\u2026"
                  : entryMissing
                    ? "Run npm run build so installers have an entry script to register."
                    : "Entry script compiled. Install a client below to connect it."}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowCommand((open) => !open)}
              className="rounded-lg border border-paper-300/70 bg-paper-100/80 px-3 py-1.5 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
            >
              {showCommand ? "Hide command" : "Show command"}
            </button>
          </div>
          {showCommand && (
            <div className="mt-3 flex items-start gap-2">
              <code className="min-w-0 flex-1 break-all rounded-lg border border-paper-300/70 bg-paper-50/80 px-3 py-2 font-mono text-xs leading-5 text-ink-900">
                {commandPreview}
              </code>
              <button
                type="button"
                onClick={() => copy(commandPreview)}
                className="shrink-0 rounded-lg border border-paper-300/70 bg-paper-100/80 px-3 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
              >
                Copy
              </button>
            </div>
          )}
        </div>
      </Section>

      <Section
        title="MCP integrations"
        description={
          "Pick the clients you want connected to this vault. Install writes a managed ZenNotes entry into that client\u2019s config; Uninstall removes just that entry."
        }
        settingId="mcp-integrations"
      >
        {statuses == null ? (
          <InlineNote>{"Checking integration status\u2026"}</InlineNote>
        ) : (
          <div className="divide-y divide-paper-300/45">
            {MCP_CLIENTS.map((descriptor) => {
              const status = statuses.find((s) => s.id === descriptor.id);
              if (!status) return null;
              return (
                <McpClientRow
                  key={descriptor.id}
                  title={descriptor.label}
                  description={descriptor.description}
                  status={status}
                  busy={busyId === descriptor.id}
                  entryMissing={entryMissing}
                  onInstall={() => void onInstall(descriptor.id)}
                  onUninstall={() => void onUninstall(descriptor.id)}
                  onCopyConfigPath={() => copy(status.configPath)}
                />
              );
            })}
          </div>
        )}
        {error && (
          <InlineNote>
            <span className="text-ink-900">Something went wrong:</span> {error}
          </InlineNote>
        )}
      </Section>

      <McpServerTokenSetting />

      <AgentEditReviewSetting />

      <McpInstructionsEditor />
    </div>
  );
}

function UsageCountSetting(): JSX.Element {
  const usageCount = useStore((s) => s.usageCount);
  const setUsageCount = useStore((s) => s.setUsageCount);
  return (
    <Section title="Privacy" settingId="usage-count">
      <ToggleRow
        label="Count this copy anonymously"
        description="Once when ZenNotes is installed and once per update, send zennotes.org the version, operating system, architecture and install type, so we know how many copies are in use. No identifier and nothing about your notes, vaults or account; only daily totals are kept."
        value={usageCount}
        onChange={setUsageCount}
      />
    </Section>
  );
}

/** What each install state shows: a chip, the action that moves it forward,
 *  and a line only where the state needs explaining. */
const AGENT_SKILLS_STATE_VIEW: Record<
  AgentSkillsInstallState,
  {
    chip: string;
    tone: "ok" | "warn" | "off";
    install: string | null;
    uninstall: boolean;
    note?: string;
  }
> = {
  "not-installed": {
    chip: "Not installed",
    tone: "off",
    install: "Install",
    uninstall: false,
  },
  installed: { chip: "Installed", tone: "ok", install: null, uninstall: true },
  outdated: {
    chip: "Needs update",
    tone: "warn",
    install: "Update",
    uninstall: true,
  },
  modified: {
    chip: "Changed",
    tone: "warn",
    install: "Reinstall",
    uninstall: true,
    note: "A file was edited after ZenNotes installed it. Reinstall replaces it.",
  },
  foreign: {
    chip: "Already there",
    tone: "off",
    install: null,
    uninstall: false,
    note: "Not installed by ZenNotes, so left as it is.",
  },
};

/**
 * Settings → Connectors → Agent skills: copies the skills that teach an agent
 * the vault's formats into that agent's own skills folder. Main resolves every
 * folder and keeps a receipt of what it wrote, so this page only names an
 * agent and shows the state that comes back.
 */
function AgentSkillsSetting(): JSX.Element | null {
  const [statuses, setStatuses] = useState<AgentSkillsStatus[] | null>(null);
  const [busyId, setBusyId] = useState<AgentSkillsClientId | "export" | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  // Desktop only: a bridge without it has no agent folders to write into.
  const supported = typeof window.zen.agentSkillsGetStatuses === "function";

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setStatuses((await window.zen.agentSkillsGetStatuses?.()) ?? []);
      setError(null);
    } catch (err) {
      setError(humanIpcError(err, "The skills could not be changed."));
    }
  }, []);

  useEffect(() => {
    if (!supported) return;
    void refresh();
    // Skills change outside the app too (a marketplace install, an edit in
    // another window): look again when this window comes back to the front.
    const onFocus = (): void => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh, supported]);

  if (!supported) return null;

  const run = async (
    id: AgentSkillsClientId,
    action: (
      id: AgentSkillsClientId,
    ) => Promise<AgentSkillsStatus> | undefined,
  ): Promise<void> => {
    setBusyId(id);
    setSaved(null);
    try {
      const next = await action(id);
      if (next) {
        setStatuses(
          (current) =>
            current?.map((status) => (status.id === id ? next : status)) ??
            null,
        );
      }
      setError(null);
    } catch (err) {
      setError(humanIpcError(err, "The skills could not be changed."));
      // A refused install changed nothing, but say what is there now.
      void refresh();
    } finally {
      setBusyId(null);
    }
  };

  const saveCopy = async (): Promise<void> => {
    setBusyId("export");
    setSaved(null);
    try {
      const result = await window.zen.agentSkillsExport?.();
      if (result) {
        setSaved(
          `Saved ${result.skills.length} skills to ${result.directory}`,
        );
      }
      setError(null);
    } catch (err) {
      setError(humanIpcError(err, "The skills could not be changed."));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Section
      title="Agent skills"
      description={
        "Teach an agent how this vault’s notes, tasks and databases are written."
      }
      settingId="agent-skills"
    >
      {statuses == null ? (
        <InlineNote>{"Checking…"}</InlineNote>
      ) : (
        <div className="divide-y divide-paper-300/45">
          {AGENT_SKILLS_CLIENTS.map((descriptor) => {
            const status = statuses.find((s) => s.id === descriptor.id);
            if (!status) return null;
            return (
              <AgentSkillsRow
                key={descriptor.id}
                title={descriptor.label}
                description={descriptor.description}
                pluginCommands={descriptor.pluginCommands}
                status={status}
                busy={busyId === descriptor.id}
                disabled={busyId !== null}
                onInstall={() =>
                  void run(descriptor.id, (id) =>
                    window.zen.agentSkillsInstall?.(id),
                  )
                }
                onUninstall={() =>
                  void run(descriptor.id, (id) =>
                    window.zen.agentSkillsUninstall?.(id),
                  )
                }
                onCopyFolder={() =>
                  window.zen.clipboardWriteText(status.skillsDir)
                }
              />
            );
          })}
          <div className="flex items-start justify-between gap-4 px-5 py-4">
            <div className="min-w-0">
              <div className="text-sm font-medium text-ink-900">
                Another agent
              </div>
              <div className="mt-1 text-xs leading-5 text-ink-500">
                Save the skill folders into its skills folder.
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={busyId !== null}
              onClick={() => void saveCopy()}
            >
              {"Save a copy…"}
            </Button>
          </div>
        </div>
      )}
      {saved && <InlineNote>{saved}</InlineNote>}
      {error && (
        <InlineNote>
          <span className="text-ink-900">Something went wrong:</span> {error}
        </InlineNote>
      )}
    </Section>
  );
}

function AgentSkillsRow({
  title,
  description,
  pluginCommands,
  status,
  busy,
  disabled,
  onInstall,
  onUninstall,
  onCopyFolder,
}: {
  title: string;
  description?: string;
  pluginCommands?: readonly string[];
  status: AgentSkillsStatus;
  busy: boolean;
  disabled: boolean;
  onInstall: () => void;
  onUninstall: () => void;
  onCopyFolder: () => void;
}): JSX.Element {
  const view = AGENT_SKILLS_STATE_VIEW[status.state];
  return (
    <div
      className="flex flex-col gap-3 px-5 py-4"
      data-agent-skills-client={status.id}
      data-agent-skills-state={status.state}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-medium text-ink-900">{title}</span>
            <span
              className={[
                "rounded-full border px-2 py-0.5 text-2xs font-medium uppercase tracking-[0.14em]",
                statusChipClass(view.tone),
              ].join(" ")}
            >
              {view.chip}
            </span>
          </div>
          {description && (
            <div className="mt-1 text-xs leading-5 text-ink-500">
              {description}
            </div>
          )}
          {view.note && (
            <div className="mt-1.5 text-xs leading-5 text-ink-500">
              {view.note}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {view.install && (
            <Button
              variant="primary"
              size="sm"
              disabled={disabled}
              onClick={onInstall}
            >
              {busy ? "Working…" : view.install}
            </Button>
          )}
          {view.uninstall && (
            <Button
              variant="secondary"
              size="sm"
              disabled={disabled}
              onClick={onUninstall}
            >
              Uninstall
            </Button>
          )}
        </div>
      </div>
      <div className="border-t border-paper-300/45 pt-2">
        <AgentSkillsCopyLine
          label="Folder"
          lines={[status.skillsDir]}
          button="Copy"
          onCopy={onCopyFolder}
        />
        {/* The agent's own plugin is the other way in. Only offered while
            ZenNotes has no copy there: with both, every skill shows twice. */}
        {pluginCommands && status.state === "not-installed" && (
          <div className="mt-1.5" data-agent-skills-plugin-command>
            <AgentSkillsCopyLine
              label="Plugin"
              lines={pluginCommands}
              button="Copy command"
              onCopy={() =>
                window.zen.clipboardWriteText(pluginCommands.join("\n"))
              }
            />
          </div>
        )}
      </div>
    </div>
  );
}

function AgentSkillsCopyLine({
  label,
  lines,
  button,
  onCopy,
}: {
  label: string;
  lines: readonly string[];
  button: string;
  onCopy: () => void;
}): JSX.Element {
  return (
    <div className="flex items-start gap-2 text-xs text-ink-500">
      <span className="w-12 shrink-0 pt-px text-2xs font-medium uppercase tracking-[0.14em] text-ink-400">
        {label}
      </span>
      <code className="flex min-w-0 flex-1 flex-col font-mono text-xs text-ink-600">
        {lines.map((line) => (
          <span key={line} className="truncate" title={line}>
            {line}
          </span>
        ))}
      </code>
      <button
        type="button"
        onClick={onCopy}
        className="shrink-0 rounded-md border border-paper-300/70 bg-paper-100/80 px-2 py-0.5 text-2xs font-medium text-ink-700 transition-colors hover:bg-paper-200"
      >
        {button}
      </button>
    </div>
  );
}

const NO_SERVER_TOKEN: McpServerTokenState = { kind: "none", reason: "local" };

/**
 * Settings → Connectors → Server token (#830): lets assistants use the token of the
 * ZenNotes Server the app is on, without a terminal. Main reads the server and
 * the token from its own config and reports only the state of zn's token
 * file, so the token never reaches this page.
 */
function McpServerTokenSetting(): JSX.Element {
  const [state, setState] = useState<McpServerTokenState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The section is about the server the app is on: ask again when it changes.
  const serverUrl = useStore((s) => s.remoteWorkspaceInfo?.baseUrl ?? null);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      // Desktop only: a bridge without it has no assistants to hand a token to.
      setState((await window.zen.mcpGetServerTokenState?.()) ?? NO_SERVER_TOKEN);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, serverUrl]);

  const run = async (
    action: () => Promise<McpServerTokenState>,
  ): Promise<void> => {
    setBusy(true);
    try {
      setState(await action());
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const code = (text: string): JSX.Element => (
    <code className="break-all font-mono text-ink-800">{text}</code>
  );

  let body: JSX.Element;
  if (state == null) {
    body = <InlineNote>{"Checking\u2026"}</InlineNote>;
  } else if (state.kind === "none") {
    body = (
      <InlineNote>
        {state.reason === "local"
          ? "For a vault on a ZenNotes Server that requires an auth token. Assistants can\u2019t read the copy ZenNotes keeps in your system\u2019s secure storage, so this is where you let them use it."
          : "This vault\u2019s ZenNotes Server needs no auth token, so assistants reach it as they are."}
      </InlineNote>
    );
  } else {
    let summary: JSX.Element;
    let detail: React.ReactNode;
    let action: JSX.Element;
    if (state.kind === "missing") {
      summary = (
        <>
          Assistants can{"\u2019"}t reach {code(state.serverUrl)} yet. The
          server needs an auth token, and ZenNotes keeps its copy in your
          system{"\u2019"}s secure storage, where they can{"\u2019"}t read it.
        </>
      );
      detail = (
        <>
          Let assistants use it saves the token to{" "}
          {code(state.credentialsPath)}, the file {code("zn connect")} writes,
          where any program running as you can read it.
        </>
      );
      action = (
        <Button
          variant="primary"
          size="sm"
          disabled={busy}
          onClick={() =>
            void run(async () => (await window.zen.mcpShareServerToken?.()) ?? NO_SERVER_TOKEN)
          }
        >
          Let assistants use it
        </Button>
      );
    } else if (state.kind === "shared") {
      summary = (
        <>
          Assistants can reach {code(state.serverUrl)}: its auth token is
          saved in {code(state.credentialsPath)}, where zn reads it too.
        </>
      );
      detail =
        "Stop sharing removes it from that file. Forgetting the server in Settings \u2192 Vault removes it too, and a new token you save for the server in ZenNotes replaces it.";
      action = (
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() =>
            void run(async () => (await window.zen.mcpRemoveServerToken?.()) ?? NO_SERVER_TOKEN)
          }
        >
          Stop sharing
        </Button>
      );
    } else if (state.kind === "different") {
      summary = (
        <>
          {code(state.credentialsPath)} holds a different auth token for{" "}
          {code(state.serverUrl)}, saved by {code("zn connect")} or before the
          server{"\u2019"}s token changed.
        </>
      );
      detail =
        "If assistants are turned away, replace it with the token ZenNotes connects with. zn reads the same file.";
      action = (
        <Button
          variant="primary"
          size="sm"
          disabled={busy}
          onClick={() =>
            void run(async () => (await window.zen.mcpShareServerToken?.()) ?? NO_SERVER_TOKEN)
          }
        >
          Replace it
        </Button>
      );
    } else {
      summary = <>{state.message}</>;
      detail =
        "ZenNotes won\u2019t write to it, so the tokens it holds stay safe.";
      action = (
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => void refresh()}
        >
          Check again
        </Button>
      );
    }
    body = (
      <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1.5 text-xs leading-5">
          <p className="text-ink-700">{summary}</p>
          <p className="text-ink-500">{detail}</p>
        </div>
        <div className="shrink-0">{action}</div>
      </div>
    );
  }

  return (
    <Section title="Server token" settingId="mcp-server-token">
      {body}
      {error && (
        <InlineNote>
          <span className="text-ink-900">Something went wrong:</span> {error}
        </InlineNote>
      )}
    </Section>
  );
}

function AgentEditReviewSetting(): JSX.Element {
  const reviewAgentEdits = useStore((s) => s.reviewAgentEdits);
  const setReviewAgentEdits = useStore((s) => s.setReviewAgentEdits);
  return (
    <Section title="Agent edits" settingId="review-agent-edits">
      <ToggleRow
        label="Review agent edits"
        description="When an assistant edits a note through MCP, keep what the note said before, so the note offers Review changes: each change shown inline with Accept and Reject. The copy is deleted once you have decided every change. Edits to notes in a vault on a self-hosted server are not kept yet."
        value={reviewAgentEdits}
        onChange={setReviewAgentEdits}
      />
    </Section>
  );
}

function McpInstructionsEditor(): JSX.Element {
  const [payload, setPayload] = useState<McpInstructionsPayload | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      const next = await window.zen.mcpGetInstructions();
      setPayload(next);
      setDraft(next.current);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = payload != null && draft !== payload.current;
  const matchesDefault = payload != null && draft === payload.defaultValue;

  const save = async (): Promise<void> => {
    if (payload == null) return;
    setSaving(true);
    try {
      // Writing the default string clears the override (null) — users
      // who hit "Reset" and then Save get the cleanest possible state.
      const next = matchesDefault ? null : draft;
      const res = await window.zen.mcpSetInstructions(next);
      setPayload(res);
      setDraft(res.current);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const resetToDefault = (): void => {
    if (!payload) return;
    setDraft(payload.defaultValue);
  };

  const revert = (): void => {
    if (!payload) return;
    setDraft(payload.current);
  };

  return (
    <Section
      title="Instructions"
      description="The system prompt ZenNotes ships to any connected MCP client. Edit it to change how the AI writes, structures, and styles your notes. Changes take effect on the next MCP session."
      settingId="mcp-instructions"
    >
      <div className="space-y-3 px-5 py-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs uppercase tracking-[0.18em] text-ink-500">
            <span>Prompt</span>
            {payload?.isCustom ? (
              <span className="rounded-full border border-accent/25 bg-accent/10 px-2 py-0.5 text-2xs font-medium tracking-[0.14em] text-accent">
                Custom
              </span>
            ) : (
              <span className="rounded-full border border-paper-300/70 bg-paper-100/85 px-2 py-0.5 text-2xs font-medium tracking-[0.14em] text-ink-500">
                Default
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={resetToDefault}
              disabled={payload == null || draft === payload.defaultValue}
              className={[
                "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                payload != null && draft !== payload.defaultValue
                  ? "border-paper-300/70 bg-paper-100/80 text-ink-800 hover:bg-paper-200"
                  : "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400",
              ].join(" ")}
            >
              Reset to default
            </button>
            <button
              type="button"
              onClick={revert}
              disabled={!dirty}
              className={[
                "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                dirty
                  ? "border-paper-300/70 bg-paper-100/80 text-ink-800 hover:bg-paper-200"
                  : "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400",
              ].join(" ")}
            >
              Revert
            </button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void save()}
              disabled={!dirty || saving}
            >
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          spellCheck={false}
          className="h-[360px] w-full resize-y rounded-xl border border-paper-300/70 bg-paper-50/80 px-3.5 py-3 font-mono text-xs leading-5 text-ink-900 outline-none placeholder:text-ink-400 focus:border-accent/45"
          placeholder="Loading…"
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-500">
          <span>
            Saved at:{" "}
            <code className="font-mono text-xs text-ink-600">
              {payload?.filePath ?? "Loading…"}
            </code>
          </span>
          <span>
            {draft.length.toLocaleString()} chars ·{" "}
            {draft.split(/\r?\n/).length} lines
          </span>
        </div>
        {error && (
          <InlineNote>
            <span className="text-ink-900">Something went wrong:</span> {error}
          </InlineNote>
        )}
      </div>
    </Section>
  );
}

function statusChipClass(tone: "ok" | "warn" | "off"): string {
  if (tone === "ok") return "border-accent/25 bg-accent/10 text-accent";
  if (tone === "warn")
    return "border-amber-500/30 bg-amber-500/10 text-amber-500";
  return "border-paper-300/70 bg-paper-100/85 text-ink-500";
}

function McpClientRow({
  title,
  description,
  status,
  busy,
  entryMissing,
  onInstall,
  onUninstall,
  onCopyConfigPath,
}: {
  title: string;
  description: string;
  status: McpClientStatus;
  busy: boolean;
  entryMissing: boolean;
  onInstall: () => void;
  onUninstall: () => void;
  onCopyConfigPath: () => void;
}): JSX.Element {
  const chip = status.installed
    ? status.upToDate
      ? { label: "Installed", tone: "ok" as const }
      : { label: "Needs update", tone: "warn" as const }
    : { label: "Not installed", tone: "off" as const };

  return (
    <div className="flex flex-col gap-3 px-5 py-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-medium text-ink-900">{title}</span>
            <span
              className={[
                "rounded-full border px-2 py-0.5 text-2xs font-medium uppercase tracking-[0.14em]",
                statusChipClass(chip.tone),
              ].join(" ")}
            >
              {chip.label}
            </span>
          </div>
          <div className="mt-1 text-xs leading-5 text-ink-500">
            {description}
          </div>
          {status.note && (
            <div className="mt-1.5 text-xs leading-5 text-ink-500">
              {status.note}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {status.installed ? (
            <>
              {!status.upToDate && (
                <button
                  type="button"
                  onClick={onInstall}
                  disabled={busy || entryMissing}
                  className={[
                    "rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors",
                    busy || entryMissing
                      ? "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400"
                      : "border-accent/30 bg-accent/15 text-accent hover:bg-accent/25",
                  ].join(" ")}
                >
                  Update
                </button>
              )}
              <button
                type="button"
                onClick={onUninstall}
                disabled={busy}
                className={[
                  "rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors",
                  busy
                    ? "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400"
                    : "border-paper-300/70 bg-paper-100/80 text-ink-700 hover:bg-paper-200",
                ].join(" ")}
              >
                Uninstall
              </button>
            </>
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={onInstall}
              disabled={busy || entryMissing}
            >
              {busy ? "Installing…" : "Install"}
            </Button>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2 border-t border-paper-300/45 pt-2 text-xs text-ink-500">
        <span className="text-2xs font-medium uppercase tracking-[0.14em] text-ink-400">
          Config
        </span>
        <code
          className="min-w-0 flex-1 truncate font-mono text-xs text-ink-600"
          title={status.configPath}
        >
          {status.configPath}
        </code>
        <button
          type="button"
          onClick={onCopyConfigPath}
          className="shrink-0 rounded-md border border-paper-300/70 bg-paper-100/80 px-2 py-0.5 text-2xs font-medium text-ink-700 transition-colors hover:bg-paper-200"
        >
          Copy
        </button>
      </div>
    </div>
  );
}
