import type { LocalVaultRelocation } from './lib/workspace-relocation'
import type { SidePanelId } from './lib/side-panel-fit'
import { normalizeSidePanelId } from './lib/side-panel-tabs'
import { captureNavigationContext } from './lib/navigation-context'
import { normalizeHeadingStyles, withHeadingStyle, type HeadingLevel, type HeadingStyleProp } from './lib/heading-styles'
import { runWorkspaceTransition, workspaceGeneration, workspaceWritesBlocked, isWorkspaceTransitionPending } from './lib/workspace-transition'
import { isNoteEditingLocked, lockNoteEditing } from './lib/note-lifecycle-lock'
import { create } from 'zustand'
import { rewriteWikilinksForRename } from '@shared/wikilink-rename'
import { rewriteTag } from '@shared/tag-rename'
import { useToastStore } from './lib/toast'
import { parseKanbanColumnColor, type KanbanColumnColor } from './lib/kanban-column-colors'
import type { EditorView } from '@codemirror/view'
import {
  editorCursorPosition,
  type EditorCursorPosition
} from './lib/editor-cursor-position'
import { editorSelectionWords } from './lib/editor-selection-words'
import { DEFAULT_VAULT_SETTINGS } from '@shared/ipc'
import { hasScheme, httpsAddressFor, normalizeServerAddress } from '@shared/server-address'
import { normalizeVaultDisplayName, resolveVaultName, vaultFolderName } from '@shared/vault-display-name'
import {
  DEFAULT_HARPER_DIALECT,
  isHarperDialect,
  normalizeHarperLintConfig,
  type HarperDialect,
  type HarperLintConfig,
  type HarperVaultState
} from '@shared/harper-settings'
import {
  normalizeTasksExcludedFolder,
  normalizeTasksIncludedFolder,
  rewriteTasksFoldersForRename
} from '@shared/tasks-excluded-folders'
import {
  isPathInTemplateFolder,
  normalizeTemplateFolder,
  resolveTemplateFolder,
  rewriteTemplateFolderForRename
} from '@shared/template-folder'
import { toggleTasksFolder } from './lib/tasks-folder-lists'
import { cloudSyncPathKey } from '@zennotes/shared-domain/cloud-sync'
import { useCloudSyncStatusStore } from './lib/cloud-auto-sync'
import type {
  AgentEditSummary,
  AssetMeta,
  DateNotePatternSettings,
  DeletedAsset,
  FolderEntry,
  ImportedAsset,
  LocalVaultEntry,
  NoteComment,
  NoteCommentInput,
  NoteContent,
  NoteFolder,
  NoteMeta,
  WriteNoteOptions,
  RemoteWorkspaceInfo,
  RemoteWorkspaceProfile,
  RemoteWorkspaceProfileInput,
  ServerCapabilities,
  VaultSettings,
  VaultViewSettings,
  VaultTextSearchBackendPreference,
  VaultChangeEvent,
  VaultInfo,
  WorkspaceMode
} from '@shared/ipc'
import type { VaultTask } from '@shared/tasks'
import {
  isExcalidrawPath,
  isObsidianExcalidrawMarkdown,
  isObsidianExcalidrawPath
} from '@shared/excalidraw'
import { TASKS_TAB_PATH, isTasksTabPath, parseTasksFromBody, toIsoDateLocal } from '@shared/tasks'
import { completeRecurringTaskAtIndex, type RecurringCompletion } from '@shared/task-recurrence'
import { PLANNED_DAY_FIELD, plannedDay } from '@shared/task-planning'
import {
  TYPST_PREAMBLE_FOLDER,
  isTypstPreamblePath,
  preambleKeyFromTitle,
  resolveTypstPreambleFolder,
  type TypstPreambleNote
} from './lib/typst-preamble'
import { normalizeTypstPreambleFolder } from '@shared/typst-preamble-folder'
import {
  composeTaskFile,
  setTaskFileStatus,
  setTaskFileCancelled,
  setTaskFileInProgress,
  taskFilePriorityValue,
  updateFrontmatterFields
} from '@shared/frontmatter'
import type { DatabaseDoc, DatabaseSeed, DatabaseSidecar } from '@shared/databases'
import { sameFormulaInputs } from '@shared/database-formulas'
import { linkedCsvPaths, linkedDatabasesFrom, loadLinkedDatabases } from '@shared/database-relations'
import { formulaReplaced } from '@shared/database-records'
import {
  databaseTabPath,
  csvPathFromDatabaseTab,
  formTitleFromCsvPath,
  formDirFromCsvPath,
  formDirContaining,
  isDatabaseInternalPath,
  isDatabaseTabPath,
  isDatabaseCsvPath
} from '@shared/databases'
import { KANBAN_DATABASE_TITLE, kanbanDatabaseSeed } from '@shared/database-csv'
import { parseFrontmatter } from '@shared/template-files'
import { recordTitle, composePageBody, planRecordPages, recordPageToAdopt } from './lib/database-cells'
import { opensSettled, withDatabase, withLinksSaved, withMovedLinks, withUnreadLinks, workedOut } from './lib/database-relations'
import { applyManualMove, manualOrderCompare, parentDirOf } from './lib/manual-order'
import { TAGS_TAB_PATH, isTagsTabPath } from '@shared/tags'
import { WORKFLOWS_TAB_PATH, isWorkflowsTabPath } from '@shared/workflows-view'
import { ATLAS_TAB_PATH, isAtlasTabPath } from '@shared/atlas-view'
import {
  isOneLineFolderTaken,
  mergeOneLine,
  normalizeOneLine,
  ONE_LINE_FOLDER,
  normalizeOneLineName,
  oneLineFolder,
  type OneLineStamp,
  rewriteOneLineForRename,
  ONE_LINE_TAB_PATH,
  isOneLineTabPath,
  parseOneLines,
  rebaseOneLine,
  setOneLine
} from '@shared/one-line'
import {
  ONE_LINE_OPEN_EVENT,
  type OneLineDraft,
  askForOneLine,
  canRenameOneLine,
  oneLineDraftKey,
  oneLineNotePath,
  oneLineNotes
} from './lib/one-line'
import { canMoveFolders } from './lib/folder-move'
import { rekeyFolderMapForAreaMove, rewriteFavoritesForAreaMove } from '@shared/folder-area-move'
import { HELP_TAB_PATH, isHelpTabPath } from '@shared/help'
import { ARCHIVE_TAB_PATH, isArchiveTabPath } from '@shared/archive'
import { TRASH_TAB_PATH, isTrashTabPath } from '@shared/trash'
import { ASSETS_VIEW_TAB_PATH } from '@shared/assets-view'
import { UNRESOLVED_LINKS_TAB_PATH } from '@shared/unresolved-links'
import { QUICK_NOTES_TAB_PATH, isQuickNotesTabPath } from '@shared/quick-notes'
import { isAssetTabPath, assetPathFromTab, assetTabPath } from './lib/asset-tabs'
import {
  invalidateAllExcalidrawPreviews,
  invalidateExcalidrawPreview
} from './lib/excalidraw-preview'
import {
  FENCE_RE,
  TASK_LINE_RE,
  extractOpenTaskBlocks,
  forwardTaskSubtreeAtIndex,
  insertTasksUnderTasksHeading,
  moveTaskLine,
  removeTaskAtIndex,
  takeTaskLineAtIndex,
  setTaskCheckedAtIndex,
  setTaskDueAtIndex,
  setTaskCancelledAtIndex,
  setTaskInProgressAtIndex,
  setTaskPriorityAtIndex,
  setTaskFieldAtIndex,
  setTaskTagAtIndex,
  setFirstTag,
  withFirstTag,
  setTaskTextAtIndex,
  setTaskWaitingAtIndex,
  toggleTaskAtIndex,
  type TaskPriority as TaskLinePriority
} from '@shared/tasklists'
import { DEFAULT_THEME_ID, THEMES, type ThemeFamily, type ThemeMode } from './lib/themes'
import { normalizeInterfaceStyle, type InterfaceStyle } from './lib/interface-style'
import { isCustomThemeId } from './lib/custom-themes'
import { customThemeSlugFromId, type CustomTheme } from '@shared/custom-themes'
import type { Override } from '@shared/overrides'
import type { CustomCodeLanguage } from '@shared/custom-code-languages'
import { customCodeLanguageRegistry } from './lib/custom-code-languages'
import { formatMarkdown } from './lib/format-markdown'
import { confirmDeletePermanently, confirmMoveToTrash } from './lib/confirm-trash'
import { humanIpcError } from './lib/ipc-error'
import { embedsVaultFiles } from './lib/markdown-export'
import {
  SAVE_CONFLICT_IMMEDIATE_RETRIES,
  saveRetryDelay,
  serverBodyIsSafeToOverwrite,
  serverCopyPath
} from './lib/save-retry'
import { isNoteChangedOnServerError } from '@shared/remote-conditional-write'
import { confirmApp, getConfirmRequest, noticeApp } from './lib/confirm-requests'
import { pickServerDirectoryApp } from './lib/server-directory-picker-requests'
import { promptApp, getPromptRequest } from './lib/prompt-requests'
import { promptRemoteAuthApp } from './lib/remote-auth-requests'
import {
  buildNoteDestinationPrompt,
  buildTemplateDestinationPrompt,
  parseTemplateDestination
} from './lib/move-note'
import { composeNewNoteBody } from './lib/search-create'
import type { KeymapId, KeymapOverrides } from './lib/keymaps'
import { normalizeKeymapOverrides } from './lib/keymaps'
import { normalizeCommandKeymaps, type CommandKeymaps } from './lib/command-keymaps'
import {
  PORTABLE_PREF_KEYS,
  normalizePdfExportFontSize,
  normalizeHiddenNoteToolbarButtons,
  type NoteToolbarButton,
  pickPortablePrefs,
  defaultTimeFormat,
  type AppConfigPortable,
  type CompletedTaskStyle,
  type MathRenderer,
  type TimeFormat,
  type VimWrappedLineMotionMode
} from '@shared/app-config'
import {
  type LabelKey,
  type SystemFolderLabels,
  normalizeSystemFolderLabels
} from './lib/system-folder-labels'
import { recordRendererPerf } from './lib/perf'
import {
  initialWorkspaceRestoreContentPaths,
  isWorkspaceVirtualTabPath,
  workspaceRestorePrefetchContentPaths
} from './lib/workspace-tabs'
import {
  classifyDateNote,
  duplicateFolderColors,
  duplicateFolderIcons,
  dailyNoteLocationForDate,
  folderForVaultRelativePath,
  findDailyNoteForDate,
  findWeeklyNoteForDate,
  findMonthlyNoteForDate,
  noteTitleForDate,
  dailyNoteDueForPath,
  isPrimaryNotesAtRoot,
  removeFavoritesForFolder,
  removeFolderColors,
  removeFolderIcons,
  normalizeVaultSettings,
  noteFolderSubpath,
  vaultRelativeFolderPath,
  resolveCreateLocation,
  resolveNewTaskLocation,
  isDirectoryInTasksScope,
  rewriteFavoriteNotePath,
  rewriteFavoritesForFolderRename,
  toggleFavorite as toggleFavoriteKey,
  weeklyNoteLocationForDate,
  monthlyNoteLocationForDate,
  rewriteFolderColorsForRename,
  rewriteFolderIconsForRename
} from './lib/vault-layout'
import { releaseSelfKeyedSurfaceFocus } from './lib/self-keyed-surfaces'
import { renderTemplate, renderTitle } from './lib/template-render'
import type { NoteTemplate } from '@bridge-contract/templates'
import type { WorkflowRunReceipt, WorkflowUndoResult } from '@bridge-contract/workflows'
import { BUILTIN_TEMPLATES } from '@shared/builtin-templates'
import {
  composeTemplateFile,
  findTemplate,
  mergeTemplates,
  parseCustomTemplate,
  parseFolderTemplate,
  slugifyTemplateName
} from '@shared/template-files'
import { buildWorkflowIndex } from './lib/workflow-index'
import type { WorkflowIndexEntry } from './lib/workflow-index'
import { emitNoteEvent } from './lib/note-events'
import {
  INITIAL_VISIBLE_NOTE_PREFETCH_BATCH_SIZE,
  selectInitialVisibleNotePrefetchPaths
} from './lib/note-prefetch'
import { retitleLeadingHeading } from './lib/note-heading-sync'
import type { Panel } from './lib/vim-nav'
import {
  allLeaves,
  findLeaf,
  findLeavesContaining,
  leafWithAddedTab,
  leafWithPinnedTab,
  leafWithPreviewTab,
  leafWithPromotedTab,
  leafWithReorderedTab,
  leafWithUnpinnedTab,
  leafWithoutTab,
  makeLeaf,
  mapLeaves,
  rewritePathsInTree,
  preserveLayoutIfPruneEmptiesNoteTabs,
  splitLeaf,
  updateLeaf,
  updateSplitSizes,
  nextPaneId,
  type PaneEdge,
  type PaneLayout,
  type PaneLeaf
} from './lib/pane-layout'
import {
  isPaneMode,
  paneModesWithPathMode,
  type PaneMode,
  type PaneModesByPath
} from './lib/pane-mode'
import { appendPathRewrite, pathInScope, type PathRewrite } from './lib/path-rewrites'
import {
  panePanelsForPath,
  panePanelsForSnapshot,
  panePanelsFromSnapshot,
  panePanelsWithPath,
  prunePanePanels,
  type PanePanelsByPath,
  type PanePanelsSnapshot,
  type PanePanelsState
} from './lib/pane-panels'
import {
  normalizeTextReplacements,
  type TextReplacements
} from './lib/cm-text-replacements'
import {
  normalizeSavedTaskFilters,
  renameSavedTaskFilter as renameSavedTaskFilterEntry,
  savedTaskFilterQuery,
  withSavedTaskFilter,
  withoutSavedTaskFilter,
  type SavedTaskFilters
} from './lib/saved-task-filters'
import { normalizeIgnoredKeys } from './lib/ignored-keys'
import {
  DEFAULT_TIMELINE_RANGE,
  normalizeTimelineRange,
  type TimelineRange
} from './lib/timeline-rail'
import {
  galleryTabPath,
  isGalleryTabPath,
  normalizeGallerySort,
  rewriteGalleryTabPath,
  type GallerySort
} from './lib/folder-gallery'
import { normalizeApplicationSchemes } from '@shared/application-links'
import { normalizeEditorTabSize } from './lib/editor-tab-size'
import {
  DEFAULT_SECTION_INDENT_WIDTH,
  normalizeSectionIndentWidth
} from './lib/section-indent-width'
import { recentNoteToggleTarget } from './lib/recent-note-toggle'
import { whatsNewAtLaunch, whatsNewOnDemand, type WhatsNewView } from './lib/whats-new'

import type { NoteSortOrder } from './lib/note-order'
export type { NoteSortOrder } from './lib/note-order'
import { commitPendingEdits, commitPendingEditsInPlace } from './lib/pending-edits'

/** Which column the Assets view sorts by, and in which direction. Stored as one
 *  `<column>-<dir>` string so it maps onto a single portable pref, the same
 *  shape as `NoteSortOrder`. (#473) */
export type AssetSortColumn = 'name' | 'used' | 'type' | 'size' | 'modified'
export type AssetSortOrder =
  | 'name-asc'
  | 'name-desc'
  | 'used-asc'
  | 'used-desc'
  | 'type-asc'
  | 'type-desc'
  | 'size-asc'
  | 'size-desc'
  | 'modified-asc'
  | 'modified-desc'

export type LineNumberMode = 'off' | 'absolute' | 'relative'

/** Where the line-number gutter sits when content is centered: glued to the
 *  left of the text column ('text', default) or pinned to the editor's far-left
 *  edge ('edge'). No visible effect when content is left-aligned. (#228) */
export type LineNumberPosition = 'edge' | 'text'
/** Where a note's cover image sits: on top of the text and scrolling with it
 *  ('scroll', default), pinned above the editor and preview ('pinned'), or
 *  not drawn at all ('hidden'; the frontmatter is untouched). */
export type NoteCoverPlacement = 'scroll' | 'pinned' | 'hidden'
export type WhichKeyHintMode = 'timed' | 'sticky'
export type CommandPaletteInitialMode = 'main' | 'vault' | 'theme' | 'workflow'

const PREFS_KEY = 'zen:prefs:v2'
const WORKSPACE_KEY = 'zen:workspace:v1'

/** Ask the active editor pane to reclaim keyboard focus. Dispatched as a DOM
 *  event (handled in App.tsx via `focusEditorNormalMode`) so the store doesn't
 *  have to import editor-focus, which imports the store. Used when a focused
 *  panel (Tasks/Tags) closes so typing lands in the editor again. (#353) */
function requestEditorFocus(options: { read?: boolean } = {}): void {
  if (typeof window === 'undefined') return
  // `read`: the note already existed and was opened to be read, which App
  // hands over like a search pick (left unfocused on a phone).
  window.dispatchEvent(
    options.read
      ? new CustomEvent('zen:focus-editor', { detail: { read: true } })
      : new Event('zen:focus-editor')
  )
}
/** Debounce for mirroring the workspace snapshot to the synced vault file —
 *  localStorage updates immediately; the file lags to bound sync churn. (#292) */
const WORKSPACE_FILE_DEBOUNCE_MS = 1500
const VALID_FAMILIES: ThemeFamily[] = [
  'apple',
  'sage',
  'gruvbox',
  'catppuccin',
  'github',
  'solarized',
  'one',
  'nord',
  'tokyo-night',
  'kanagawa',
  'black-metal',
  'rose-pine',
  'custom'
]
const VALID_MODES: ThemeMode[] = ['light', 'dark', 'auto']
const VALID_SORTS: NoteSortOrder[] = [
  'none',
  'manual',
  'updated-desc',
  'updated-asc',
  'created-desc',
  'created-asc',
  'name-asc',
  'name-desc'
]
const VALID_ASSET_SORTS: AssetSortOrder[] = [
  'name-asc',
  'name-desc',
  'used-asc',
  'used-desc',
  'type-asc',
  'type-desc',
  'size-asc',
  'size-desc',
  'modified-asc',
  'modified-desc'
]
const VALID_LINE_NUMBER_MODES: LineNumberMode[] = ['off', 'absolute', 'relative']
const VALID_LINE_NUMBER_POSITIONS: LineNumberPosition[] = ['edge', 'text']
const VALID_WHICH_KEY_HINT_MODES: WhichKeyHintMode[] = ['timed', 'sticky']
const VALID_VAULT_TEXT_SEARCH_BACKENDS: VaultTextSearchBackendPreference[] = [
  'auto',
  'builtin',
  'ripgrep',
  'fzf'
]
const MAX_NOTE_JUMP_HISTORY = 100
const DEFAULT_SIDEBAR_WIDTH = 336
const LEGACY_DEFAULT_SIDEBAR_WIDTHS = new Set([232, 260, 288])
// Matches the desktop main process's own default/preferred stream chunk size
// (capped at 1000 there). 500 halves the number of boot-time IPC round-trips
// and inter-page yields for large vaults versus the old 250, while keeping each
// page small enough to stay responsive. Identical note set, fewer trips.
const LIST_NOTES_BRIDGE_PAGE_SIZE = 500

function nextRendererTask(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0))
}

async function listNotesFromBridge(): Promise<NoteMeta[]> {
  if (!window.zen.listNotesPage) return await window.zen.listNotes()

  const requestId = `${Date.now()}-${Math.random().toString(16).slice(2)}`
  const notes: NoteMeta[] = []
  let offset = 0

  for (;;) {
    const page = await window.zen.listNotesPage({
      requestId,
      offset,
      chunkSize: LIST_NOTES_BRIDGE_PAGE_SIZE
    })
    if (page.notes.length > 0) notes.push(...page.notes)
    if (page.done) return notes
    if (page.nextOffset <= offset) {
      throw new Error('listNotesPage returned a non-advancing offset')
    }
    offset = page.nextOffset
    await nextRendererTask()
  }
}

// Coalesce full note-list refreshes triggered by vault-change (watcher) events.
// A bulk external change — git pull, cloud sync, bulk move/import — fires one
// watcher event per file; routing each straight to refreshNotes() would re-walk
// the entire vault N times. This collapses a burst into a single in-flight
// refresh plus at most one trailing refresh, so the *final* state is identical
// (refreshNotes is idempotent) but the vault is listed once or twice, not N
// times. Isolated changes still refresh immediately with no added latency.
let coalescedNotesRefreshInFlight: Promise<void> | null = null
let coalescedNotesRefreshPending = false

/**
 * How to drop the vault watcher `init` installed, kept because `init` can run
 * more than once: `retryWorkspaceBoot` re-enters it deliberately, and every
 * re-entry that subscribed without disposing the previous one left a duplicate
 * IPC listener behind for the rest of the session.
 */
let vaultChangeUnsubscribe: (() => void) | null = null

function refreshNotesCoalesced(): Promise<void> {
  if (coalescedNotesRefreshInFlight) {
    coalescedNotesRefreshPending = true
    return coalescedNotesRefreshInFlight
  }
  coalescedNotesRefreshInFlight = (async () => {
    try {
      do {
        coalescedNotesRefreshPending = false
        await useStore.getState().refreshNotes()
      } while (coalescedNotesRefreshPending)
    } finally {
      coalescedNotesRefreshInFlight = null
    }
  })()
  return coalescedNotesRefreshInFlight
}

/** A note the user just created is for typing: with the Default view mode
 *  preference set to Preview, the fallback would open it read-only with no
 *  editor mounted, breaking the create-then-type flow (#543 follow-up).
 *  Remembering 'edit' for the new path wins over the fallback; a later
 *  explicit mode switch still overwrites it. Written straight into
 *  paneModes (not via setPaneModeForPath) so the pane's sticky mode is
 *  untouched, and skipped entirely when the default is already 'edit'. */
function rememberEditModeForCreatedNote(path: string): void {
  const s = useStore.getState()
  if (s.defaultPaneMode === 'edit') return
  useStore.setState((cur) => ({
    paneModes: {
      ...cur.paneModes,
      [cur.activePaneId]: paneModesWithPathMode(
        cur.paneModes[cur.activePaneId] ?? {},
        path,
        'edit'
      )
    }
  }))
}

async function refreshVaultIndexes(): Promise<void> {
  const state = useStore.getState()
  await Promise.all([
    state.refreshNotes(),
    state.refreshAssets(),
    state.loadCustomTemplates(),
    state.loadWorkflowIndex(),
    state.refreshRootContentHidden(),
    state.refreshAgentEdits()
  ])
  // A run the app died in the middle of left changes nobody was told about,
  // and this is the first moment anyone is back to be told. Dynamically
  // imported (the module imports this one) and never awaited: nothing about
  // opening a vault waits on a message.
  void import('./lib/workflow-trigger')
    .then((mod) => mod.announceInterruptedWorkflowRun())
    .catch(() => {
      /* a message that cannot be raised is not a vault that failed to open */
    })
  // The event triggers listen from here on: installed once (the module keeps
  // its own listener across vaults), lazily for the same reason as above.
  void import('./lib/workflow-events')
    .then((mod) => mod.installWorkflowEventTriggers())
    .catch(() => {
      /* nothing about opening a vault waits on the triggers either */
    })
}

/** Find a template (built-in or custom) by id, or undefined if it's gone. A
 *  built-in's id reaches its edited copy (see findTemplate). */
function resolveTemplate(
  customTemplates: NoteTemplate[],
  id: string | undefined
): NoteTemplate | undefined {
  return findTemplate(mergeTemplates(BUILTIN_TEMPLATES, customTemplates), id)
}

/** Template-folder notes as parsed (#1024), keyed by vault root and path, with
 *  the listing stamp each was read at. Every note listing re-checks the folder
 *  and most listings follow an edit somewhere else, so a note whose stamp has
 *  not moved is not read again. */
const folderTemplateCache = new Map<string, { stamp: string; template: NoteTemplate }>()
let folderTemplateLoad = 0

/** A template-folder template with its body as it reads right now; any other
 *  template as it is. Creating from a template reads the note once more, so a
 *  new note never starts from a copy the listing has not caught up with. */
async function withCurrentFolderTemplateBody(template: NoteTemplate): Promise<NoteTemplate> {
  if (template.source !== 'folder' || !template.sourcePath) return template
  const state = useStore.getState()
  const folder = resolveTemplateFolder(state.vaultSettings)
  if (!folder || !isPathInTemplateFolder(template.sourcePath, folder)) return template
  try {
    const raw =
      state.noteContents[template.sourcePath]?.body ??
      (await window.zen.readNote(template.sourcePath)).body
    return parseFolderTemplate(raw, template.sourcePath, folder)
  } catch {
    return template
  }
}

/** The tasks a host handed over, less those from the template folder (#1024).
 *  A template's `- [ ]` lines are placeholders, and a server or phone that
 *  does not know the setting yet still sends them. */
function withoutTemplateFolderTasks(tasks: VaultTask[], settings: VaultSettings): VaultTask[] {
  const folder = resolveTemplateFolder(settings)
  if (!folder) return tasks
  return tasks.filter((task) => !isPathInTemplateFolder(task.sourcePath, folder))
}

function isDeletedAssetRecord(value: unknown): value is DeletedAsset {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.path === 'string' &&
    typeof candidate.name === 'string' &&
    typeof candidate.undoToken === 'string'
  )
}

/** Which weekday the calendar grid starts on. `locale` derives it from the
 *  user's locale (falling back to Monday). */
export type CalendarWeekStart = 'monday' | 'sunday' | 'locale'

/** How a daily, weekly or monthly note opener lands. `readIfExisting`: a note
 *  that is already there opens to be read (the command palette's Open Today's
 *  Daily Note and friends), so a phone keeps its keyboard down; one the opener
 *  has to create still takes the focus, to be written in. */
export interface PeriodicNoteOpenOptions {
  readIfExisting?: boolean
}
const VALID_CALENDAR_WEEK_STARTS: CalendarWeekStart[] = ['monday', 'sunday', 'locale']

/** The editor-pane right-side panels whose width the user can drag-resize. */
export type RightPanelId =
  | 'outline'
  | 'connections'
  | 'comments'
  | 'calendar'
  | 'timeline'
  /** The minimal interface's side panel: the column with the tabs, and the
   *  column of the pinned panel. One width each, so a tab moves nothing. */
  | 'side'
  | 'sidePinned'
export interface PanelWidths {
  outline: number
  connections: number
  comments: number
  calendar: number
  timeline: number
  side: number
  sidePinned: number
}
export const MIN_RIGHT_PANEL_WIDTH = 200
export const MAX_RIGHT_PANEL_WIDTH = 640
export const DEFAULT_PANEL_WIDTHS: PanelWidths = {
  outline: 260,
  connections: 288,
  comments: 360,
  calendar: 280,
  timeline: 290,
  side: 300,
  sidePinned: 280
}

function clampPanelWidth(px: number): number {
  return Math.min(MAX_RIGHT_PANEL_WIDTH, Math.max(MIN_RIGHT_PANEL_WIDTH, Math.round(px)))
}

function normalizePanelWidths(value: unknown): PanelWidths {
  const v = (value ?? {}) as Partial<Record<RightPanelId, unknown>>
  const pick = (key: RightPanelId): number =>
    typeof v[key] === 'number' ? clampPanelWidth(v[key] as number) : DEFAULT_PANEL_WIDTHS[key]
  return {
    outline: pick('outline'),
    connections: pick('connections'),
    comments: pick('comments'),
    calendar: pick('calendar'),
    timeline: pick('timeline'),
    side: pick('side'),
    sidePinned: pick('sidePinned')
  }
}

interface Prefs {
  vimMode: boolean
  /** Key sequence that exits insert mode (maps to <Esc>), e.g. "jk".
   *  Empty disables it. */
  vimInsertEscape: string
  /** Keys the app ignores entirely (#732): a remapper's tap-hold no-op, by DOM key or code. */
  ignoredKeys: string[]
  externalApplicationSchemes: string[]
  /** When true, Vim yank/delete/change also copy to the system clipboard and
   *  `p` / `P` paste from it (like `set clipboard=unnamed`). */
  vimYankToClipboard: boolean
  /** Make the editor non-editable outside Vim insert mode so a CJK input
   *  method cannot compose over normal-mode keys (#84, #464). */
  vimBlockImeInNormalMode: boolean
  /** Whether unprefixed Vim line-boundary motions follow visible display rows
   *  or the complete logical line when word wrap is enabled. */
  vimWrappedLineMotions: VimWrappedLineMotionMode
  keymapOverrides: KeymapOverrides
  /** Keys the user gave command palette commands (#971): command id to a
   *  chord or a `Leader x t` sequence; "" is a deliberate unbind. Kept apart
   *  from `keymapOverrides`, whose ids name built-in actions. */
  commandKeymaps: CommandKeymaps
  /** Enabled CSS overrides, keyed by filename (e.g. `"focus.css": "on"`). Persisted. */
  enabledOverrides: Record<string, string>
  /** Visual color tweaks from the picker UI, keyed by token slug (e.g. `"accent": "#ff3b30"`). Persisted. */
  themeTweaks: Record<string, string>
  /** When true, pressing the leader key shows the next available Vim-style actions. */
  whichKeyHints: boolean
  /** Whether leader hints auto-hide after a timeout or stay open until dismissed. */
  whichKeyHintMode: WhichKeyHintMode
  /** How long the leader hint overlay and pending leader sequence stay visible/armed. */
  whichKeyHintTimeoutMs: number
  /** Which engine powers vault-wide text search. */
  vaultTextSearchBackend: VaultTextSearchBackendPreference
  /** Optional explicit binary path for ripgrep. Blank uses PATH lookup. */
  ripgrepBinaryPath: string | null
  /** Optional explicit binary path for fzf. Blank uses PATH lookup. */
  fzfBinaryPath: string | null
  /** With a #tag in Search notes, list each note's tagged blocks under it (#837). */
  searchTaggedBlocks: boolean
  livePreview: boolean      // hide markdown syntax on inactive lines
  /** Show an H1 through H6 badge before Markdown headings in the editor. */
  showHeadingLevelLabels: boolean
  /** Give each heading level its own theme color, in the editor and Preview. */
  colorHeadings: boolean
  /** Indent every heading and what is under it by its level, like the outline. */
  indentSections: boolean
  /** Spaces each Indent sections level moves in (lib/section-indent-width.ts). */
  sectionIndentWidth: number
  /** A color and font per heading level from Settings → Typography → Headings,
   *  keyed `h1.color` … `h6.font` (lib/heading-styles.ts). */
  headingStyles: Record<string, string>
  /** Vertical guide lines at each nested-list level in the editor (#491). */
  listIndentGuides: boolean
  /** Resting the pointer on a `[[wikilink]]` in the editor opens the link
   *  popover. Off leaves the popover to its keys (`K`, the editor shortcut). */
  linkPopoverOnHover: boolean
  /** Render Markdown tables as interactive WYSIWYG widgets in live preview.
   *  Off keeps tables as plain editable markdown — full keyboard/Vim editing. */
  renderTablesInLivePreview: boolean
  /** Guess the language of a code block that names none, and highlight it
   *  with the guess, in Edit mode and the reading view alike (#1014). The
   *  guess is never written to the note. */
  detectCodeLanguages: boolean
  /** How a completed task's text is styled (strike / gray / both / none) in the
   *  editor and preview. Applied via `html[data-completed-task-style]`. */
  completedTaskStyle: CompletedTaskStyle
  /** Typesetter for `$…$` / `$$…$$` math (KaTeX or Typst), in both the editor
   *  live preview and the reading view. */
  mathRenderer: MathRenderer
  /** Prepend Typst definitions to a note's formulas based on its tags (#486). */
  typstTagPreambles: boolean
  /** Grammar and spelling with Harper, checked on this device. Off by default. */
  harperEnabled: boolean
  harperDialect: HarperDialect
  /** Per-rule Harper overrides; empty means Harper's defaults. Kept on the
   *  device (not in config.toml) until the rules have a settings surface. */
  harperLintConfig: HarperLintConfig
  /** Relax `$$…$$` display math so prose before the open fence (`Note: $$…$$`)
   *  or after the close fence (`$$…$$ done`) still renders in the reading view.
   *  Off by default; the editor keeps showing source for those shapes. */
  looseMathDelimiters: boolean
  /** Keep the current view mode (Edit / Split / Preview) when switching notes
   *  instead of resolving each note's own last mode. Off = per-note (default). */
  keepViewModeAcrossNotes: boolean
  /** Keep the right-hand panels (Connections, Outline, Comments, Calendar) as
   *  they are when switching notes. On (default) = one sticky set per pane,
   *  as always; off = each note remembers its own for the session. (#794) */
  keepPanelsAcrossNotes: boolean
  /** Keep each note's undo history between launches (Vim's `undofile`). Off by
   *  default: the history holds fragments of deleted text and is written to
   *  disk, in the app's own data folder. Desktop only. (#793) */
  persistUndoHistory: boolean
  /** The mode a note opens in before the user has picked one for it: Edit
   *  (default), Split, or Preview for read-first workflows. (#543) */
  defaultPaneMode: PaneMode
  /** Renaming a note also rewrites its leading `# Heading` to the new title,
   *  so the title line stops drifting from the filename. Never adds a heading
   *  to a note that has none. (#455) */
  syncTitleHeadingOnRename: boolean
  /** Keep what a note said before an assistant edits it through MCP, so the
   *  edit can be reviewed. The MCP server reads it from config.toml. */
  reviewAgentEdits: boolean
  /** Send the anonymous install/update count (desktop). Portable. */
  usageCount: boolean
  /** Auto-close markdown delimiters while typing: `**`+Space → `**|**`,
   *  ```` ``` ````+Enter expands a fenced block. Off restores plain typing. */
  markdownSnippets: boolean
  /** Expand user-defined text triggers while typing. */
  textReplacementsEnabled: boolean
  /** Trigger to replacement mappings, such as `->` to `→`. */
  textReplacements: TextReplacements
  /** Saved Tasks filters by name, the `[saved_filters]` table in config.toml (#731). */
  savedTaskFilters: SavedTaskFilters
  /** Auto-insert matching `[]`, `()`, and `{}` delimiters while typing. */
  autoPairs: boolean
  /** Also auto-insert matching quotes outside Markdown code spans and blocks. */
  autoPairQuotesInProse: boolean
  hideBuiltinTemplates: boolean // hide shipped built-in templates from the pickers
  tabsEnabled: boolean
  wrapTabs: boolean
  themeId: string
  themeFamily: ThemeFamily
  themeMode: ThemeMode
  editorFontSize: number    // px — affects editor + preview
  mathFontScale: number     // percent — inline + block math, both renderers (#623)
  editorLineHeight: number  // unitless multiplier
  editorTabSize: number     // columns used to render and indent a tab
  editorScrollOff: number   // vim scrolloff — lines kept above/below the cursor (0 = off)
  timeFormat: TimeFormat    // clock format for the @time macro
  previewMaxWidth: number   // px — max reading width for preview surfaces
  lineNumberMode: LineNumberMode
  lineNumberPosition: LineNumberPosition
  /** Whether note-list/view prefs (sort, grouping, tasks view, …) apply the
   *  same everywhere ('global') or independently per vault ('vault'). (#292) */
  viewSettingsScope: 'global' | 'vault'
  /** Export PDFs using the current theme (colors + dark/light, incl. custom
   *  themes) instead of the default clean light-for-print theme. */
  pdfExportUseTheme: boolean
  /** PDF export text size in px, or 0 to use `editorFontSize`. (#1078) */
  pdfExportFontSize: number
  /** Font used by the whole app chrome (sidebar, menus, title bar). */
  interfaceFont: string | null
  /** Font used inside the editor + preview content. */
  textFont: string | null
  /** Font used for inline code + fenced code blocks + frontmatter. */
  monoFont: string | null
  /** Optional display-only label overrides for the built-in top-level folders. */
  systemFolderLabels: SystemFolderLabels
  sidebarWidth: number
  noteListWidth: number
  noteSortOrder: NoteSortOrder
  /** Sort column + direction for the Assets view, kept across visits. (#473) */
  assetSortOrder: AssetSortOrder
  groupByKind: boolean
  /** Auto-expand the sidebar tree to reveal the currently open note. */
  autoReveal: boolean
  /** Collapse the dedicated note list column and render notes inside
   *  the sidebar tree (Obsidian "File Explorer" layout). */
  unifiedSidebar: boolean
  /** The whole layout, or the minimal one (lib/interface-style.ts). */
  interfaceStyle: InterfaceStyle
  /** Tint the sidebar surface a step darker than the main canvas. */
  darkSidebar: boolean
  showWindowTitleBar: boolean
  /** Show the bar along the bottom of the workspace (Cloud sync status and the
   *  note's stats). Off, it still shows while Cloud needs the user. */
  showStatusBar: boolean
  /** The minimal interface keeps a note's tools behind one button; this is that
   *  button pressed. Window state like the open side panels' widths, so it is not
   *  a portable preference. */
  noteToolsPinned: boolean
  /** The minimal interface's side panel (lib/side-panel-tabs): the panel its
   *  tabs showed last, null when only the pinned one was open, and the panel
   *  that has a column of its own. Window state too. */
  sidePanelTab: SidePanelId | null
  pinnedSidePanel: SidePanelId | null
  hiddenNoteToolbarButtons: NoteToolbarButton[]
  /** Show disclosure arrows for collapsible sidebar folders and sections. */
  showSidebarChevrons: boolean
  /** The sidebar's Quick access section: Tasks, Atlas, Quick Notes and the rest
   *  under that heading. */
  showQuickAccess: boolean
  /** The greeting and the date at the top of the home view. */
  showHomeGreeting: boolean
  /** Keys of collapsed folders in the sidebar tree. */
  collapsedFolders: string[]
  /** Pinned reference pane — an always-visible companion note panel
   *  for research / drafting. Stored at the prefs layer so pins
   *  survive app restarts. */
  pinnedRefPath: string | null
  pinnedRefVisible: boolean
  pinnedRefWidth: number
  panelWidths: PanelWidths
  pinnedRefMode: 'edit' | 'preview'
  /** When true, "New Quick Note" auto-titles to today's date
   *  (YYYY-MM-DD), appending " (2)", " (3)" etc. for collisions. */
  quickNoteDateTitle: boolean
  /** Optional prefix used for new Quick Note titles. Blank falls back
   *  to a bare timestamp/date. */
  quickNoteTitlePrefix: string | null
  /** When true, long lines wrap inside the editor. When false they
   *  scroll horizontally — same as a coding editor's "Word Wrap". */
  wordWrap: boolean
  /** When false the editor caret (and the Vim block cursor) stay solid
   *  instead of blinking. */
  cursorBlink: boolean
  /** Ctrl+D / Ctrl+U half-page scroll in preview mode. When true the
   *  jumps animate; when false they snap instantly. Vim users often
   *  prefer the instant flavor because it keeps the position
   *  predictable. */
  previewSmoothScroll: boolean
  /** Max width (px) for the editor's content column. */
  editorMaxWidth: number
  /** Inline PDF embeds in the live-preview editor render compact by
   *  default (the same card the reference pane uses); set to 'full'
   *  to get an inline iframe of the PDF inside the editor. */
  pdfEmbedInEditMode: 'compact' | 'full'
  /** What the pinned reference points at — a markdown note (loaded
   *  into the editor) or a non-text asset like a PDF (loaded into an
   *  iframe). Defaults to 'note'. */
  pinnedRefKind: 'note' | 'asset'

  /** Per-note reference pins. Keyed by the note's vault-relative path.
   *  When the active note has an entry here it overrides the global
   *  pinned reference — switching notes hides it; coming back shows
   *  it again. */
  noteRefs: Record<string, { path: string; kind: 'note' | 'asset' }>
  /** Whether the editor and preview content sit centered (with the
   *  width capped) or are left-aligned to the pane edge. */
  contentAlign: 'center' | 'left'
  /** Where a note's cover image sits: at the top of the text, scrolling
   *  away with it; pinned above the editor and preview; or not shown. */
  noteCoverPlacement: NoteCoverPlacement
  /** Sidebar Tags section collapsed — keeps the tag pills hidden
   *  without removing the section entirely. */
  tagsCollapsed: boolean
  /** Show `/`-separated tags as a collapsible tree (sidebar + Tags view)
   *  instead of a flat list. Degrades to a flat list when no tag nests. (#439) */
  nestedTags: boolean
  /** Master switch for the Workflows feature. Off hides the `zen://workflows`
   *  view together with every way in (sidebar row, command, leader binding) and
   *  closes any tab already showing it. OFF by default, deliberately: it can
   *  rewrite notes in bulk, so it is a one-time opt-in under Settings. */
  workflowsEnabled: boolean
  /** Whether active workflows whose `trigger:` names an event run on their
   *  own for the edits made in this app. Kept apart from the master switch so
   *  the canvas and manual runs can stay while nothing fires by itself. */
  workflowEventTriggers: boolean
  atlasEnabled: boolean
  oneLineEnabled: boolean
  /** Built-in workflow recipes hidden from the gallery, by preset id. Unknown
   *  ids are kept rather than pruned, so hiding a preset survives the preset
   *  itself being renamed away and back across versions. */
  hiddenWorkflowPresets: string[]
  /** Full paths of collapsed nodes in the nested-tag tree. */
  collapsedTagNodes: string[]
  /** Auto-show the calendar panel when the active note is a daily or
   *  weekly note. Persisted. */
  autoCalendarPanel: boolean
  /** Which weekday the calendar grid starts on. Persisted. */
  calendarWeekStart: CalendarWeekStart
  /** Show the ISO week-number column in the calendar. Persisted. */
  calendarShowWeekNumbers: boolean
  /** Last selected view inside the Tasks tab. List is the v1 default. */
  tasksViewMode: TasksViewMode
  /** Keep tasks from archived notes on the Tasks surfaces. Off by default:
   *  archiving a note retires its tasks from the list, boards, and calendars
   *  (the markdown is untouched; un-archiving brings them back). (#540) */
  showArchivedTasks: boolean
  /** Column source used when the Tasks Kanban view is active. */
  kanbanGroupBy: KanbanGroupBy
  /** How cards line up inside each Kanban column: `manual` replays the order
   *  they were dragged into (due date until then), `due` always sorts them by
   *  due date and leaves that arrangement untouched for later. (#889) */
  kanbanCardSort: KanbanCardSort
  /** Leave tasks with no text (a template's bare `- [ ]`) off the Tasks
   *  list, calendar and Kanban board, the Calendar and Timeline panels and
   *  Home. On by default; portable as `hide_empty_tasks` under [view]. (#1026) */
  hideEmptyTasks: boolean
  /** Notify for tasks with `@remind:` (#1036). On by default: only a task
   *  someone gave a reminder ever notifies. Portable as `task_reminders`. */
  taskReminders: boolean
  /** `HH:MM`: when a reminder that names a day but no time fires
   *  (`@remind:1d`). Portable as `task_reminder_time`. */
  taskReminderTime: string
  /** Kanban WIP limits: the most cards a column should hold, keyed by
   *  `${groupBy}:${columnId}` like the column titles. Portable as the
   *  `[kanban_wip_limits]` table. (#1025) */
  kanbanWipLimits: Record<string, number>
  /** Kanban column colours, palette names keyed by `${groupBy}:${columnId}`
   *  like the column titles. Portable as the `[kanban_column_colors]` table.
   *  (#1037) */
  kanbanColumnColors: Record<string, KanbanColumnColor>
  /** A second field that splits the Kanban board into horizontal lanes, or
   *  'none'. Portable as `kanban_lanes` under [view], like the card order: a
   *  global display choice, not a per-vault override, which the Go server's
   *  vault.json mirror would have to learn. (#1027) */
  kanbanLanes: KanbanLaneBy
  /** Collapsed Kanban lanes, keyed `${groupBy}|${laneBy}` to lane ids.
   *  Machine-local like the column and card arrangements: folding a lane is
   *  where you are looking today, not a setting worth a config.toml write on
   *  every `za`. (#1027) */
  kanbanCollapsedLanes: Record<string, string[]>
  /** Tasks list groups in their notes' line order or by priority. (#989) */
  tasksListOrder: TasksListOrder
  /** How far ahead the Timeline panel reaches. (#1007) */
  timelineRange: TimelineRange
  /** The Gallery's card order: last edited, newest, or by title. Portable
   *  (`gallery_sort` under [view]). */
  gallerySort: GallerySort
  /** Whether a Gallery shows the notes in its folder's subfolders too.
   *  Portable (`gallery_include_subfolders` under [view]). */
  galleryIncludeSubfolders: boolean
  /** Display-only Kanban column title overrides. Keyed by `${groupBy}:${columnId}`. */
  kanbanColumnTitles: Record<string, string>
  /** Manual Kanban column arrangement per board. Keyed by groupBy → ordered
   *  column ids; unlisted columns fall to the end in their built order. */
  kanbanColumnOrder: Record<string, string[]>
  /** Manual card arrangement inside Kanban columns. Keyed by
   *  `${groupBy}:${columnId}` → ordered task identity keys
   *  (`${sourcePath}\0${taskIndex}`). Listed cards sort first, unlisted ones
   *  keep their built order after them, so entries whose task moved or vanished
   *  decay toward the default sort instead of misplacing cards. */
  kanbanCardOrder: Record<string, string[]>
  /** Ordered status ids for the custom-status Kanban board (group-by "custom").
   *  Each id matches an inline `@status:<id>` task token. Config-driven. (#354) */
  kanbanStatuses: string[]
  kanbanFolderRoot: string
  /** True once the user has dismissed the first-run onboarding wizard. */
  hasCompletedOnboarding: boolean
  /** The version whose What’s New this device last showed, or on a fresh
   *  install the version it started on (lib/whats-new.ts). Machine-local, not
   *  portable: every copy of the app updates on its own. */
  lastSeenWhatsNewVersion: string | null
}

export type TasksViewMode = 'list' | 'calendar' | 'kanban'
export type KanbanGroupBy = 'status' | 'priority' | 'folder' | `field:${string}`
export type KanbanCardSort = 'manual' | 'due'
/** What splits the Kanban board into horizontal lanes (#1027): a second field
 *  beside the columns' own, or 'none'. Status is not a lane field: its
 *  buckets come from dates and states, which is what columns are for. */
export type KanbanLaneBy = 'none' | 'priority' | 'folder' | 'tag' | `field:${string}`
/** `note` keeps each Tasks list group in its notes' line order (what J/K
 *  rearrange); `priority` puts high before medium before low. (#989) */
export type TasksListOrder = 'note' | 'priority'
/** How the Tags view combines multiple selected tags: `all` = intersection
 *  (AND, narrows), `any` = union (OR, widens). */
export type TagMatchMode = 'all' | 'any'

export type TaskMutation =
  | { kind: 'set-checked'; checked: boolean }
  | { kind: 'set-waiting'; waiting: boolean }
  | { kind: 'set-in-progress'; inProgress: boolean }
  | { kind: 'set-priority'; priority: TaskLinePriority | null }
  | { kind: 'set-due'; due: string | null }
  | { kind: 'set-field'; key: string; value: string | null }
  /** Make `tag` the line's first `#tag`, or strip them all with null: the
   *  Kanban tag lane a card sits in (#1027). */
  | { kind: 'set-tag'; tag: string | null }
  | { kind: 'set-text'; text: string }

type AssetUndoEntry = { kind: 'delete-asset'; deleted: DeletedAsset; createdAt: number }
type ClosedTabEntry = {
  paneId: string
  path: string
  index: number
  pinned: boolean
}

const VALID_TASKS_VIEW_MODES: TasksViewMode[] = ['list', 'calendar', 'kanban']
// The static, always-present group-bys. Field group-bys (`field:<key>`) are
// dynamic and validated by shape. Column-title overrides only apply to these
// static boards.
const STATIC_KANBAN_GROUP_BYS = ['status', 'priority', 'folder'] as const
const FIELD_GROUP_BY_RE = /^field:[a-z][a-z0-9_-]*$/

export function isKanbanGroupBy(value: unknown): value is KanbanGroupBy {
  return (
    value === 'status' ||
    value === 'priority' ||
    value === 'folder' ||
    (typeof value === 'string' && FIELD_GROUP_BY_RE.test(value))
  )
}

/** Coerce a persisted group-by, migrating the pre-release `custom` id to
 *  `field:status`. Falls back to `status`. */
export function normalizeKanbanGroupBy(raw: unknown): KanbanGroupBy {
  if (raw === 'custom') return 'field:status'
  return isKanbanGroupBy(raw) ? raw : 'status'
}

export function isKanbanLaneBy(value: unknown): value is KanbanLaneBy {
  return (
    value === 'none' ||
    value === 'priority' ||
    value === 'folder' ||
    value === 'tag' ||
    (typeof value === 'string' && FIELD_GROUP_BY_RE.test(value))
  )
}

/** A persisted lane field, or 'none' for anything a board cannot split by. */
export function normalizeKanbanLanes(raw: unknown): KanbanLaneBy {
  return isKanbanLaneBy(raw) ? raw : 'none'
}

const MAX_KANBAN_COLLAPSED_LANE_BOARDS = 64
const MAX_KANBAN_COLLAPSED_LANES = 128
const MAX_KANBAN_LANE_ID_LENGTH = 256

/** The collapsed-lanes key of one board split by one lane field. */
export function kanbanCollapsedLanesKey(group: KanbanGroupBy, laneBy: KanbanLaneBy): string {
  return `${group}|${laneBy}`
}

// Collapsed lanes (#1027): `{ "<groupBy>|<laneBy>": ["<laneId>", ...] }`. Lane
// ids are tag names, field values and folder paths, so only their length is
// checked; a key whose two halves no board can build is dropped, as is a lane
// field equal to its board's own column field.
export function normalizeKanbanCollapsedLanes(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string[]> = {}
  let boards = 0
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue
    const bar = key.indexOf('|')
    if (bar < 0) continue
    const group = key.slice(0, bar)
    const laneBy = key.slice(bar + 1)
    if (!isKanbanGroupBy(group) || !isKanbanLaneBy(laneBy)) continue
    if (laneBy === 'none' || laneBy === group) continue
    const ids: string[] = []
    for (const entry of value) {
      if (typeof entry !== 'string' || !entry || entry.length > MAX_KANBAN_LANE_ID_LENGTH) continue
      if (!ids.includes(entry)) ids.push(entry)
      if (ids.length >= MAX_KANBAN_COLLAPSED_LANES) break
    }
    if (ids.length === 0) continue
    out[key] = ids
    boards += 1
    if (boards >= MAX_KANBAN_COLLAPSED_LANE_BOARDS) break
  }
  return out
}
const MAX_KANBAN_STATUSES = 24
const MAX_KANBAN_STATUS_ID_LENGTH = 32
const MAX_KANBAN_COLUMN_TITLE_LENGTH = 48
const MAX_ASSET_UNDO_STACK = 20
const MAX_CLOSED_TAB_STACK = 50

function normalizeKanbanColumnTitle(title: string): string | null {
  const normalized = title.trim().replace(/\s+/g, ' ').slice(0, MAX_KANBAN_COLUMN_TITLE_LENGTH)
  return normalized.length > 0 ? normalized : null
}

// A static-board column-title key is `<status|priority|folder>:<columnId>`; a
// field-board one is `field:<key>:<value>` (two colons). Accept both so inline
// column renames survive a config round-trip on every board. The field-value
// part also accepts the `__none__` sentinel (NO_VALUE_COLUMN_ID in
// TasksKanban) so renaming the "No <field>" bucket persists too — its underscore
// prefix would otherwise fail the value grammar and get silently dropped. (#389)
const STATIC_COLUMN_TITLE_KEY_RE = /^[a-z-]+:[A-Za-z0-9_-]+$/
const FIELD_COLUMN_TITLE_KEY_RE = /^field:[a-z][a-z0-9_-]*:(?:__none__|[\p{L}\d][\p{L}\d/_-]*)$/u
// Folder columns are keyed by the note directory (#730): any printable path.
const FOLDER_COLUMN_TITLE_KEY_RE = /^folder:(?:__none__|[^\u0000-\u001f]{1,256})$/u

/** A `<groupBy>:<columnId>` key some board can build: what titles, card
 *  orders and WIP limits are stored under. */
function isKanbanColumnKey(key: string): boolean {
  const isStatic =
    STATIC_COLUMN_TITLE_KEY_RE.test(key) &&
    STATIC_KANBAN_GROUP_BYS.some((group) => key.startsWith(`${group}:`))
  return isStatic || FIELD_COLUMN_TITLE_KEY_RE.test(key) || FOLDER_COLUMN_TITLE_KEY_RE.test(key)
}

function normalizeKanbanColumnTitles(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {}

  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'string') continue
    if (!isKanbanColumnKey(key)) continue
    const normalized = normalizeKanbanColumnTitle(value)
    if (normalized) out[key] = normalized
  }
  return out
}

/** The largest WIP limit a column takes; TasksKanban's parseWipLimitInput
 *  holds typed limits to the same bound. */
export const MAX_KANBAN_WIP_LIMIT = 999
// The most columns that keep a WIP limit, or a colour, before the rest drop.
const MAX_KANBAN_SETTING_COLUMNS = 256

function normalizeKanbanWipLimit(raw: unknown): number | null {
  // A hand-edited config.toml can quote the number; anything that is not a
  // whole number from 1 to the cap means no limit, never a guessed one.
  const value =
    typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN
  return Number.isInteger(value) && value >= 1 && value <= MAX_KANBAN_WIP_LIMIT ? value : null
}

/** A reminder time as Settings and config.toml keep it: `HH:MM`, 24-hour,
 *  zero-padded. Anything else falls back to 09:00. */
export function normalizeReminderTime(raw: unknown): string {
  const m = typeof raw === 'string' ? /^(\d{1,2}):(\d{2})$/.exec(raw.trim()) : null
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return '09:00'
  return `${m[1].padStart(2, '0')}:${m[2]}`
}

// WIP limits per column (#1025): `{ "<groupBy>:<columnId>": <limit> }`, the
// column-title key grammar with a whole-number value.
export function normalizeKanbanWipLimits(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, number> = {}
  let columns = 0
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isKanbanColumnKey(key)) continue
    const limit = normalizeKanbanWipLimit(value)
    if (limit === null) continue
    out[key] = limit
    columns += 1
    if (columns >= MAX_KANBAN_SETTING_COLUMNS) break
  }
  return out
}

// Column colours (#1037): `{ "<groupBy>:<columnId>": "<palette name>" }`. A
// hand-edited name the palette does not have is dropped, never guessed at.
export function normalizeKanbanColumnColors(raw: unknown): Record<string, KanbanColumnColor> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, KanbanColumnColor> = {}
  let columns = 0
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isKanbanColumnKey(key)) continue
    const color = parseKanbanColumnColor(value)
    if (color === null) continue
    out[key] = color
    columns += 1
    if (columns >= MAX_KANBAN_SETTING_COLUMNS) break
  }
  return out
}

const MAX_KANBAN_ORDERED_COLUMNS = 64
const MAX_KANBAN_COLUMN_ID_LENGTH = 256

// Manual column arrangement per board: `{ "<groupBy>": ["<columnId>", ...] }`.
// Column ids are validated loosely (the same tag-like slugs the boards use);
// unknown ids are dropped so a stale order can't resurrect vanished columns.
function normalizeKanbanColumnOrder(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, string[]> = {}
  for (const [group, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isKanbanGroupBy(group) || !Array.isArray(value)) continue
    const ids: string[] = []
    const seen = new Set<string>()
    for (const entry of value) {
      if (typeof entry !== 'string') continue
      // Folder columns are directory paths (#730), longer than a status slug.
      const id = entry.trim().slice(0, MAX_KANBAN_COLUMN_ID_LENGTH)
      if (!id || seen.has(id)) continue
      seen.add(id)
      ids.push(id)
      if (ids.length >= MAX_KANBAN_ORDERED_COLUMNS) break
    }
    if (ids.length) out[group] = ids
  }
  return out
}

const MAX_KANBAN_CARD_ORDER_COLUMNS = 64
const MAX_KANBAN_CARD_ORDER_CARDS = 512
const MAX_TASK_IDENTITY_KEY_LENGTH = 1024

// Manual card arrangement inside Kanban columns:
// `{ "<groupBy>:<columnId>": ["<sourcePath>\0<taskIndex>", ...] }`. Column keys
// share the column-title key grammar; card entries are opaque task identity
// keys (note paths are free-form, so only length is validated). Entries that no
// longer match a task are harmless: replay ranks listed cards first and leaves
// the rest in built order, so stale entries decay instead of misplacing cards.
export function normalizeKanbanCardOrder(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, string[]> = {}
  let columns = 0
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue
    if (!isKanbanColumnKey(key)) continue
    const cards: string[] = []
    const seen = new Set<string>()
    for (const entry of value) {
      if (typeof entry !== 'string') continue
      if (!entry || entry.length > MAX_TASK_IDENTITY_KEY_LENGTH || seen.has(entry)) continue
      seen.add(entry)
      cards.push(entry)
      if (cards.length >= MAX_KANBAN_CARD_ORDER_CARDS) break
    }
    if (!cards.length) continue
    out[key] = cards
    columns += 1
    if (columns >= MAX_KANBAN_CARD_ORDER_COLUMNS) break
  }
  return out
}

// A status id is a tag-like slug, matching the `@status:<id>` grammar the task
// parser accepts (see INLINE_STATUS_RE). Lower-cased, de-duplicated, capped. (#354)
const KANBAN_STATUS_ID_RE = /^[\p{L}\d][\p{L}\d/_-]*$/u

/** A workflow run as the Workflows view reports and remembers it. */
export interface WorkflowRunRecord {
  /** The workflow it belongs to, so it is never shown over a different graph. */
  workflowId: string
  receipt: WorkflowRunReceipt
  /** Set once undone. The record stays; the offer to undo it does not. */
  undone: WorkflowUndoResult | null
  /** An undo that failed must not read as one that worked. */
  undoError: string | null
  /** Where the run promised to move each note it moved, so an undo can carry
   *  an open editor back the way the run carried it forward. Absent on a
   *  record written before this existed and on an interrupted run. */
  moves?: readonly { from: string; to: string }[]
}

/** Hidden gallery preset ids: strings, trimmed, deduped, order kept. Unknown
 *  ids survive on purpose (see the Prefs doc); the cap is a config-file
 *  hygiene bound, far above the built-in count. */
export function normalizeHiddenWorkflowPresets(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    const id = entry.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
    if (out.length >= 64) break
  }
  return out
}

const MAX_KANBAN_FOLDER_ROOT_LENGTH = 200

/** The folder board's root (#730): a folder path relative to the notes area,
 *  posix, no slashes at the ends, '' for none. Backslashes are accepted from
 *  Windows-minded hands. */
export function normalizeKanbanFolderRoot(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part && part !== '.' && part !== '..')
    .join('/')
    .slice(0, MAX_KANBAN_FOLDER_ROOT_LENGTH)
}

export function normalizeKanbanStatuses(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    const id = entry.trim().toLowerCase().slice(0, MAX_KANBAN_STATUS_ID_LENGTH)
    if (!KANBAN_STATUS_ID_RE.test(id) || seen.has(id)) continue
    seen.add(id)
    out.push(id)
    if (out.length >= MAX_KANBAN_STATUSES) break
  }
  return out
}

/**
 * Build the store patch that overlays a vault's per-vault view overrides (#292)
 * onto the view prefs. Unset/invalid keys are omitted, so the live (global)
 * value is kept for them. Applied on every vault open.
 */
export function viewPrefsFromVault(settings: VaultSettings | null | undefined): Partial<Store> {
  const v = settings?.view
  if (!v || typeof v !== 'object') return {}
  const patch: Partial<Store> = {}
  if (typeof v.noteSortOrder === 'string' && VALID_SORTS.includes(v.noteSortOrder as NoteSortOrder)) {
    patch.noteSortOrder = v.noteSortOrder as NoteSortOrder
  }
  if (
    typeof v.assetSortOrder === 'string' &&
    VALID_ASSET_SORTS.includes(v.assetSortOrder as AssetSortOrder)
  ) {
    patch.assetSortOrder = v.assetSortOrder as AssetSortOrder
  }
  if (typeof v.groupByKind === 'boolean') patch.groupByKind = v.groupByKind
  if (
    typeof v.tasksViewMode === 'string' &&
    VALID_TASKS_VIEW_MODES.includes(v.tasksViewMode as TasksViewMode)
  ) {
    patch.tasksViewMode = v.tasksViewMode as TasksViewMode
  }
  if (
    typeof v.kanbanGroupBy === 'string' &&
    (isKanbanGroupBy(v.kanbanGroupBy) || v.kanbanGroupBy === 'custom')
  ) {
    patch.kanbanGroupBy = normalizeKanbanGroupBy(v.kanbanGroupBy)
  }
  if (v.kanbanColumnTitles && typeof v.kanbanColumnTitles === 'object') {
    patch.kanbanColumnTitles = normalizeKanbanColumnTitles(v.kanbanColumnTitles)
  }
  if (v.kanbanColumnOrder && typeof v.kanbanColumnOrder === 'object') {
    patch.kanbanColumnOrder = normalizeKanbanColumnOrder(v.kanbanColumnOrder)
  }
  if (v.kanbanCardOrder && typeof v.kanbanCardOrder === 'object') {
    patch.kanbanCardOrder = normalizeKanbanCardOrder(v.kanbanCardOrder)
  }
  if (Array.isArray(v.kanbanStatuses)) {
    patch.kanbanStatuses = normalizeKanbanStatuses(v.kanbanStatuses)
  }
  if (typeof v.kanbanFolderRoot === 'string') {
    patch.kanbanFolderRoot = normalizeKanbanFolderRoot(v.kanbanFolderRoot)
  }
  if (typeof v.autoReveal === 'boolean') patch.autoReveal = v.autoReveal
  if (v.systemFolderLabels && typeof v.systemFolderLabels === 'object') {
    patch.systemFolderLabels = normalizeSystemFolderLabels(v.systemFolderLabels)
  }
  if (typeof v.unifiedSidebar === 'boolean') patch.unifiedSidebar = v.unifiedSidebar
  return patch
}

let viewPersistTimer: ReturnType<typeof setTimeout> | null = null
let pendingViewPatch: VaultViewSettings = {}

/** Persist a view-pref change to the CURRENT vault's `vault.json` `view` block
 *  (debounced + coalesced) so the choice is per-vault. The global pref keeps
 *  being written too (it's the floating default for vaults with no override). (#292) */
function persistVaultViewOverride(patch: VaultViewSettings): void {
  // Only persist per-vault when the user opted into per-vault scope; in 'global'
  // scope those setters keep writing the global config only. (#292)
  if (useStore.getState().viewSettingsScope !== 'vault') return
  pendingViewPatch = { ...pendingViewPatch, ...patch }
  if (viewPersistTimer) clearTimeout(viewPersistTimer)
  viewPersistTimer = setTimeout(() => {
    viewPersistTimer = null
    const toApply = pendingViewPatch
    pendingViewPatch = {}
    const current = useStore.getState().vaultSettings
    void useStore.getState().setVaultSettings({
      ...current,
      view: { ...(current.view ?? {}), ...toApply }
    })
  }, 400)
}

export const DEFAULT_PREFS: Prefs = {
  vimMode: true,
  vimInsertEscape: '',
  ignoredKeys: [],
  externalApplicationSchemes: [],
  vimYankToClipboard: false,
  vimBlockImeInNormalMode: true,
  vimWrappedLineMotions: 'display',
  keymapOverrides: {},
  commandKeymaps: {},
  whichKeyHints: true,
  whichKeyHintMode: 'timed',
  whichKeyHintTimeoutMs: 900,
  vaultTextSearchBackend: 'auto',
  ripgrepBinaryPath: null,
  fzfBinaryPath: null,
  searchTaggedBlocks: true,
  livePreview: true,
  showHeadingLevelLabels: false,
  colorHeadings: false,
  indentSections: false,
  sectionIndentWidth: DEFAULT_SECTION_INDENT_WIDTH,
  headingStyles: {},
  listIndentGuides: true,
  linkPopoverOnHover: true,
  renderTablesInLivePreview: true,
  detectCodeLanguages: true,
  completedTaskStyle: 'none',
  mathRenderer: 'katex',
  typstTagPreambles: false,
  harperEnabled: false,
  harperDialect: DEFAULT_HARPER_DIALECT,
  harperLintConfig: {},
  looseMathDelimiters: false,
  keepViewModeAcrossNotes: false,
  keepPanelsAcrossNotes: true,
  persistUndoHistory: false,
  defaultPaneMode: 'edit',
  syncTitleHeadingOnRename: true,
  reviewAgentEdits: true,
  usageCount: true,
  markdownSnippets: true,
  textReplacementsEnabled: true,
  textReplacements: { '->': '→' },
  savedTaskFilters: {},
  autoPairs: true,
  autoPairQuotesInProse: false,
  hideBuiltinTemplates: false,
  tabsEnabled: true,
  wrapTabs: false,
  themeId: DEFAULT_THEME_ID,
  themeFamily: 'gruvbox',
  themeMode: 'dark',
  enabledOverrides: {},
  themeTweaks: {},
  editorFontSize: 16,
  mathFontScale: 100,
  editorLineHeight: 1.7,
  editorTabSize: 4,
  editorScrollOff: 0,
  timeFormat: defaultTimeFormat(),
  previewMaxWidth: 920,
  lineNumberMode: 'off',
  lineNumberPosition: 'text',
  viewSettingsScope: 'global',
  pdfExportUseTheme: false,
  pdfExportFontSize: 0,
  // Leave all font slots on the built-in "Default" path. That lets the
  // shipped CSS fallbacks choose sensible system fonts on each machine
  // instead of forcing a specific family that may not exist.
  interfaceFont: null,
  textFont: null,
  monoFont: null,
  systemFolderLabels: {},
  sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
  noteListWidth: 300,
  noteSortOrder: 'none',
  assetSortOrder: 'name-asc',
  groupByKind: true,
  autoReveal: false,
  unifiedSidebar: true,
  interfaceStyle: 'default',
  darkSidebar: true,
  showWindowTitleBar: true,
  showStatusBar: true,
  noteToolsPinned: false,
  sidePanelTab: null,
  pinnedSidePanel: null,
  hiddenNoteToolbarButtons: [],
  showSidebarChevrons: true,
  showQuickAccess: true,
  showHomeGreeting: true,
  collapsedFolders: [],
  pinnedRefPath: null,
  pinnedRefVisible: true,
  pinnedRefWidth: 420,
  panelWidths: DEFAULT_PANEL_WIDTHS,
  pinnedRefMode: 'edit',
  quickNoteDateTitle: false,
  quickNoteTitlePrefix: 'Quick Note',
  wordWrap: true,
  cursorBlink: true,
  previewSmoothScroll: true,
  editorMaxWidth: 920,
  pdfEmbedInEditMode: 'compact',
  pinnedRefKind: 'note',
  noteRefs: {},
  contentAlign: 'center',
  noteCoverPlacement: 'scroll',
  tagsCollapsed: false,
  nestedTags: true,
  // Off by default, deliberately: workflows can rewrite notes in bulk, and the
  // graph editor asks more of a new user than any other view. The feature is
  // opted into once in Settings -> Workflows, not stumbled into.
  workflowsEnabled: false,
  workflowEventTriggers: true,
  atlasEnabled: true,
  oneLineEnabled: false,
  hiddenWorkflowPresets: [],
  collapsedTagNodes: [],
  autoCalendarPanel: true,
  calendarWeekStart: 'monday',
  calendarShowWeekNumbers: true,
  tasksViewMode: 'list',
  showArchivedTasks: false,
  kanbanGroupBy: 'status',
  kanbanCardSort: 'manual',
  hideEmptyTasks: true,
  taskReminders: true,
  taskReminderTime: '09:00',
  kanbanWipLimits: {},
  kanbanColumnColors: {},
  kanbanLanes: 'none',
  kanbanCollapsedLanes: {},
  tasksListOrder: 'note',
  timelineRange: DEFAULT_TIMELINE_RANGE,
  gallerySort: 'updated',
  galleryIncludeSubfolders: false,
  kanbanColumnTitles: {},
  kanbanColumnOrder: {},
  kanbanCardOrder: {},
  kanbanStatuses: [],
  kanbanFolderRoot: '',
  hasCompletedOnboarding: false,
  lastSeenWhatsNewVersion: null
}
/** Coerce any loaded prefs blob into a valid Prefs object, dropping
 *  anything unknown (e.g. tokyo-night left over from earlier versions). */
function normalizePrefs(p: Partial<Prefs>): Prefs {
  const themeFamily: ThemeFamily =
    p.themeFamily && VALID_FAMILIES.includes(p.themeFamily)
      ? p.themeFamily
      : DEFAULT_PREFS.themeFamily
  const themeMode: ThemeMode =
    p.themeMode && VALID_MODES.includes(p.themeMode)
      ? p.themeMode
      : DEFAULT_PREFS.themeMode
  const themeId =
    p.themeId && (THEMES.some((t) => t.id === p.themeId) || isCustomThemeId(p.themeId))
      ? p.themeId
      : DEFAULT_PREFS.themeId
  return {
    vimMode: typeof p.vimMode === 'boolean' ? p.vimMode : DEFAULT_PREFS.vimMode,
    vimInsertEscape:
      typeof p.vimInsertEscape === 'string'
        ? p.vimInsertEscape.trim().slice(0, 5)
        : DEFAULT_PREFS.vimInsertEscape,
    ignoredKeys: normalizeIgnoredKeys(p.ignoredKeys),
    externalApplicationSchemes: normalizeApplicationSchemes(p.externalApplicationSchemes),
    vimYankToClipboard:
      typeof p.vimYankToClipboard === 'boolean'
        ? p.vimYankToClipboard
        : DEFAULT_PREFS.vimYankToClipboard,
    vimBlockImeInNormalMode:
      typeof p.vimBlockImeInNormalMode === 'boolean'
        ? p.vimBlockImeInNormalMode
        : DEFAULT_PREFS.vimBlockImeInNormalMode,
    vimWrappedLineMotions:
      p.vimWrappedLineMotions === 'logical' || p.vimWrappedLineMotions === 'display'
        ? p.vimWrappedLineMotions
        : DEFAULT_PREFS.vimWrappedLineMotions,
    keymapOverrides: normalizeKeymapOverrides(p.keymapOverrides),
    // Read against the overrides above: a sequence that would start on a
    // built-in leader key is refused, and the leader in use is the one
    // these overrides set.
    commandKeymaps: normalizeCommandKeymaps(
      p.commandKeymaps,
      normalizeKeymapOverrides(p.keymapOverrides)
    ),
    enabledOverrides: normalizeEnabledOverrides(p.enabledOverrides),
    themeTweaks: normalizeThemeTweaks(p.themeTweaks),
    whichKeyHints:
      typeof p.whichKeyHints === 'boolean'
        ? p.whichKeyHints
        : DEFAULT_PREFS.whichKeyHints,
    whichKeyHintMode:
      p.whichKeyHintMode && VALID_WHICH_KEY_HINT_MODES.includes(p.whichKeyHintMode)
        ? p.whichKeyHintMode
        : DEFAULT_PREFS.whichKeyHintMode,
    whichKeyHintTimeoutMs:
      typeof p.whichKeyHintTimeoutMs === 'number'
        ? Math.min(3000, Math.max(400, Math.round(p.whichKeyHintTimeoutMs)))
        : DEFAULT_PREFS.whichKeyHintTimeoutMs,
    vaultTextSearchBackend:
      p.vaultTextSearchBackend &&
      VALID_VAULT_TEXT_SEARCH_BACKENDS.includes(p.vaultTextSearchBackend)
        ? p.vaultTextSearchBackend
        : DEFAULT_PREFS.vaultTextSearchBackend,
    ripgrepBinaryPath:
      typeof p.ripgrepBinaryPath === 'string' || p.ripgrepBinaryPath === null
        ? (p.ripgrepBinaryPath as string | null)
        : DEFAULT_PREFS.ripgrepBinaryPath,
    fzfBinaryPath:
      typeof p.fzfBinaryPath === 'string' || p.fzfBinaryPath === null
        ? (p.fzfBinaryPath as string | null)
        : DEFAULT_PREFS.fzfBinaryPath,
    searchTaggedBlocks:
      typeof p.searchTaggedBlocks === 'boolean'
        ? p.searchTaggedBlocks
        : DEFAULT_PREFS.searchTaggedBlocks,
    livePreview:
      typeof p.livePreview === 'boolean' ? p.livePreview : DEFAULT_PREFS.livePreview,
    showHeadingLevelLabels:
      typeof p.showHeadingLevelLabels === 'boolean'
        ? p.showHeadingLevelLabels
        : DEFAULT_PREFS.showHeadingLevelLabels,
    colorHeadings:
      typeof p.colorHeadings === 'boolean' ? p.colorHeadings : DEFAULT_PREFS.colorHeadings,
    headingStyles: normalizeHeadingStyles(p.headingStyles),
    indentSections:
      typeof p.indentSections === 'boolean' ? p.indentSections : DEFAULT_PREFS.indentSections,
    sectionIndentWidth: normalizeSectionIndentWidth(p.sectionIndentWidth),
    listIndentGuides:
      typeof p.listIndentGuides === 'boolean'
        ? p.listIndentGuides
        : DEFAULT_PREFS.listIndentGuides,
    linkPopoverOnHover:
      typeof p.linkPopoverOnHover === 'boolean'
        ? p.linkPopoverOnHover
        : DEFAULT_PREFS.linkPopoverOnHover,
    renderTablesInLivePreview:
      typeof p.renderTablesInLivePreview === 'boolean'
        ? p.renderTablesInLivePreview
        : DEFAULT_PREFS.renderTablesInLivePreview,
    detectCodeLanguages:
      typeof p.detectCodeLanguages === 'boolean'
        ? p.detectCodeLanguages
        : DEFAULT_PREFS.detectCodeLanguages,
    completedTaskStyle:
      p.completedTaskStyle === 'strikethrough' ||
      p.completedTaskStyle === 'gray' ||
      p.completedTaskStyle === 'gray-strikethrough' ||
      p.completedTaskStyle === 'none'
        ? p.completedTaskStyle
        : DEFAULT_PREFS.completedTaskStyle,
    mathRenderer:
      p.mathRenderer === 'typst' || p.mathRenderer === 'katex'
        ? p.mathRenderer
        : DEFAULT_PREFS.mathRenderer,
    typstTagPreambles:
      typeof p.typstTagPreambles === 'boolean'
        ? p.typstTagPreambles
        : DEFAULT_PREFS.typstTagPreambles,
    harperEnabled:
      typeof p.harperEnabled === 'boolean' ? p.harperEnabled : DEFAULT_PREFS.harperEnabled,
    harperDialect: isHarperDialect(p.harperDialect) ? p.harperDialect : DEFAULT_PREFS.harperDialect,
    harperLintConfig: normalizeHarperLintConfig(p.harperLintConfig),
    looseMathDelimiters:
      typeof p.looseMathDelimiters === 'boolean'
        ? p.looseMathDelimiters
        : DEFAULT_PREFS.looseMathDelimiters,
    keepViewModeAcrossNotes:
      typeof p.keepViewModeAcrossNotes === 'boolean'
        ? p.keepViewModeAcrossNotes
        : DEFAULT_PREFS.keepViewModeAcrossNotes,
    keepPanelsAcrossNotes:
      typeof p.keepPanelsAcrossNotes === 'boolean'
        ? p.keepPanelsAcrossNotes
        : DEFAULT_PREFS.keepPanelsAcrossNotes,
    persistUndoHistory:
      typeof p.persistUndoHistory === 'boolean'
        ? p.persistUndoHistory
        : DEFAULT_PREFS.persistUndoHistory,
    defaultPaneMode: isPaneMode(p.defaultPaneMode) ? p.defaultPaneMode : DEFAULT_PREFS.defaultPaneMode,
    syncTitleHeadingOnRename:
      typeof p.syncTitleHeadingOnRename === 'boolean'
        ? p.syncTitleHeadingOnRename
        : DEFAULT_PREFS.syncTitleHeadingOnRename,
    reviewAgentEdits:
      typeof p.reviewAgentEdits === 'boolean' ? p.reviewAgentEdits : DEFAULT_PREFS.reviewAgentEdits,
    usageCount: typeof p.usageCount === 'boolean' ? p.usageCount : DEFAULT_PREFS.usageCount,
    markdownSnippets:
      typeof p.markdownSnippets === 'boolean'
        ? p.markdownSnippets
        : DEFAULT_PREFS.markdownSnippets,
    textReplacementsEnabled:
      typeof p.textReplacementsEnabled === 'boolean'
        ? p.textReplacementsEnabled
        : DEFAULT_PREFS.textReplacementsEnabled,
    textReplacements: normalizeTextReplacements(
      p.textReplacements ?? DEFAULT_PREFS.textReplacements
    ),
    savedTaskFilters: normalizeSavedTaskFilters(
      p.savedTaskFilters ?? DEFAULT_PREFS.savedTaskFilters
    ),
    autoPairs: typeof p.autoPairs === 'boolean' ? p.autoPairs : DEFAULT_PREFS.autoPairs,
    autoPairQuotesInProse:
      typeof p.autoPairQuotesInProse === 'boolean'
        ? p.autoPairQuotesInProse
        : DEFAULT_PREFS.autoPairQuotesInProse,
    hideBuiltinTemplates:
      typeof p.hideBuiltinTemplates === 'boolean'
        ? p.hideBuiltinTemplates
        : DEFAULT_PREFS.hideBuiltinTemplates,
    tabsEnabled:
      typeof p.tabsEnabled === 'boolean' ? p.tabsEnabled : DEFAULT_PREFS.tabsEnabled,
    wrapTabs:
      typeof p.wrapTabs === 'boolean' ? p.wrapTabs : DEFAULT_PREFS.wrapTabs,
    themeId,
    themeFamily,
    themeMode,
    editorFontSize:
      typeof p.editorFontSize === 'number'
        ? p.editorFontSize
        : DEFAULT_PREFS.editorFontSize,
    mathFontScale:
      typeof p.mathFontScale === 'number' && Number.isFinite(p.mathFontScale)
        ? Math.min(200, Math.max(50, Math.round(p.mathFontScale)))
        : DEFAULT_PREFS.mathFontScale,
    editorLineHeight:
      typeof p.editorLineHeight === 'number'
        ? p.editorLineHeight
        : DEFAULT_PREFS.editorLineHeight,
    editorTabSize: normalizeEditorTabSize(p.editorTabSize),
    editorScrollOff:
      typeof p.editorScrollOff === 'number' && p.editorScrollOff >= 0
        ? Math.floor(p.editorScrollOff)
        : DEFAULT_PREFS.editorScrollOff,
    timeFormat:
      p.timeFormat === '12h' || p.timeFormat === '24h'
        ? p.timeFormat
        : DEFAULT_PREFS.timeFormat,
    previewMaxWidth:
      typeof p.previewMaxWidth === 'number'
        ? Math.min(1600, Math.max(640, p.previewMaxWidth))
        : DEFAULT_PREFS.previewMaxWidth,
    lineNumberMode:
      p.lineNumberMode && VALID_LINE_NUMBER_MODES.includes(p.lineNumberMode)
        ? p.lineNumberMode
        : DEFAULT_PREFS.lineNumberMode,
    viewSettingsScope: p.viewSettingsScope === 'vault' ? 'vault' : 'global',
    pdfExportUseTheme:
      typeof p.pdfExportUseTheme === 'boolean'
        ? p.pdfExportUseTheme
        : DEFAULT_PREFS.pdfExportUseTheme,
    pdfExportFontSize: normalizePdfExportFontSize(p.pdfExportFontSize),
    lineNumberPosition:
      p.lineNumberPosition && VALID_LINE_NUMBER_POSITIONS.includes(p.lineNumberPosition)
        ? p.lineNumberPosition
        : DEFAULT_PREFS.lineNumberPosition,
    interfaceFont:
      typeof p.interfaceFont === 'string' || p.interfaceFont === null
        ? (p.interfaceFont as string | null)
        : DEFAULT_PREFS.interfaceFont,
    textFont:
      typeof p.textFont === 'string' || p.textFont === null
        ? (p.textFont as string | null)
        : DEFAULT_PREFS.textFont,
    monoFont:
      typeof p.monoFont === 'string' || p.monoFont === null
        ? (p.monoFont as string | null)
        : DEFAULT_PREFS.monoFont,
    systemFolderLabels: normalizeSystemFolderLabels(p.systemFolderLabels),
    sidebarWidth:
      typeof p.sidebarWidth === 'number'
        ? LEGACY_DEFAULT_SIDEBAR_WIDTHS.has(Math.round(p.sidebarWidth))
          ? DEFAULT_PREFS.sidebarWidth
          : Math.min(520, Math.max(160, p.sidebarWidth))
        : DEFAULT_PREFS.sidebarWidth,
    noteListWidth:
      typeof p.noteListWidth === 'number'
        ? Math.min(560, Math.max(200, p.noteListWidth))
        : DEFAULT_PREFS.noteListWidth,
  noteSortOrder:
      p.noteSortOrder && VALID_SORTS.includes(p.noteSortOrder)
        ? p.noteSortOrder
        : DEFAULT_PREFS.noteSortOrder,
    assetSortOrder:
      p.assetSortOrder && VALID_ASSET_SORTS.includes(p.assetSortOrder)
        ? p.assetSortOrder
        : DEFAULT_PREFS.assetSortOrder,
    groupByKind:
      typeof p.groupByKind === 'boolean' ? p.groupByKind : DEFAULT_PREFS.groupByKind,
    autoReveal:
      typeof p.autoReveal === 'boolean'
        ? p.autoReveal
        : DEFAULT_PREFS.autoReveal,
    unifiedSidebar: true,
    showWindowTitleBar:
      typeof p.showWindowTitleBar === 'boolean'
        ? p.showWindowTitleBar
        : DEFAULT_PREFS.showWindowTitleBar,
    hiddenNoteToolbarButtons: normalizeHiddenNoteToolbarButtons(p.hiddenNoteToolbarButtons),
    showStatusBar:
      typeof p.showStatusBar === 'boolean' ? p.showStatusBar : DEFAULT_PREFS.showStatusBar,
    interfaceStyle: normalizeInterfaceStyle(p.interfaceStyle),
    noteToolsPinned: p.noteToolsPinned === true,
    sidePanelTab: normalizeSidePanelId(p.sidePanelTab),
    pinnedSidePanel: normalizeSidePanelId(p.pinnedSidePanel),
    darkSidebar:
      typeof p.darkSidebar === 'boolean'
        ? p.darkSidebar
        : DEFAULT_PREFS.darkSidebar,
    showSidebarChevrons:
      typeof p.showSidebarChevrons === 'boolean'
        ? p.showSidebarChevrons
        : DEFAULT_PREFS.showSidebarChevrons,
    showQuickAccess:
      typeof p.showQuickAccess === 'boolean' ? p.showQuickAccess : DEFAULT_PREFS.showQuickAccess,
    showHomeGreeting:
      typeof p.showHomeGreeting === 'boolean'
        ? p.showHomeGreeting
        : DEFAULT_PREFS.showHomeGreeting,
    collapsedFolders:
      Array.isArray(p.collapsedFolders)
        ? p.collapsedFolders.filter((k): k is string => typeof k === 'string')
        : DEFAULT_PREFS.collapsedFolders,
    pinnedRefPath:
      typeof p.pinnedRefPath === 'string' || p.pinnedRefPath === null
        ? (p.pinnedRefPath as string | null)
        : DEFAULT_PREFS.pinnedRefPath,
    pinnedRefVisible:
      typeof p.pinnedRefVisible === 'boolean'
        ? p.pinnedRefVisible
        : DEFAULT_PREFS.pinnedRefVisible,
    pinnedRefWidth:
      typeof p.pinnedRefWidth === 'number'
        ? Math.min(800, Math.max(280, p.pinnedRefWidth))
        : DEFAULT_PREFS.pinnedRefWidth,
    panelWidths: normalizePanelWidths(p.panelWidths),
    pinnedRefMode:
      p.pinnedRefMode === 'edit' || p.pinnedRefMode === 'preview'
        ? p.pinnedRefMode
        : DEFAULT_PREFS.pinnedRefMode,
    quickNoteDateTitle:
      typeof p.quickNoteDateTitle === 'boolean'
        ? p.quickNoteDateTitle
        : DEFAULT_PREFS.quickNoteDateTitle,
    quickNoteTitlePrefix:
      typeof p.quickNoteTitlePrefix === 'string' || p.quickNoteTitlePrefix === null
        ? (p.quickNoteTitlePrefix as string | null)
        : DEFAULT_PREFS.quickNoteTitlePrefix,
    wordWrap:
      typeof p.wordWrap === 'boolean' ? p.wordWrap : DEFAULT_PREFS.wordWrap,
    cursorBlink:
      typeof p.cursorBlink === 'boolean'
        ? p.cursorBlink
        : DEFAULT_PREFS.cursorBlink,
    previewSmoothScroll:
      typeof p.previewSmoothScroll === 'boolean'
        ? p.previewSmoothScroll
        : DEFAULT_PREFS.previewSmoothScroll,
    editorMaxWidth:
      typeof p.editorMaxWidth === 'number'
        ? Math.min(2000, Math.max(560, p.editorMaxWidth))
        : DEFAULT_PREFS.editorMaxWidth,
    pdfEmbedInEditMode:
      p.pdfEmbedInEditMode === 'full' || p.pdfEmbedInEditMode === 'compact'
        ? p.pdfEmbedInEditMode
        : DEFAULT_PREFS.pdfEmbedInEditMode,
    pinnedRefKind:
      p.pinnedRefKind === 'asset' || p.pinnedRefKind === 'note'
        ? p.pinnedRefKind
        : DEFAULT_PREFS.pinnedRefKind,
    noteRefs:
      p.noteRefs && typeof p.noteRefs === 'object'
        ? Object.fromEntries(
            Object.entries(p.noteRefs as Record<string, unknown>).flatMap(
              ([k, v]) => {
                if (!v || typeof v !== 'object') return []
                const r = v as { path?: unknown; kind?: unknown }
                if (typeof r.path !== 'string') return []
                const kind = r.kind === 'asset' ? 'asset' : 'note'
                return [[k, { path: r.path, kind }]] as const
              }
            )
          )
        : {},
    contentAlign:
      p.contentAlign === 'left' || p.contentAlign === 'center'
        ? p.contentAlign
        : DEFAULT_PREFS.contentAlign,
    noteCoverPlacement:
      p.noteCoverPlacement === 'scroll' ||
      p.noteCoverPlacement === 'pinned' ||
      p.noteCoverPlacement === 'hidden'
        ? p.noteCoverPlacement
        : DEFAULT_PREFS.noteCoverPlacement,
    tagsCollapsed:
      typeof p.tagsCollapsed === 'boolean' ? p.tagsCollapsed : DEFAULT_PREFS.tagsCollapsed,
    nestedTags: typeof p.nestedTags === 'boolean' ? p.nestedTags : DEFAULT_PREFS.nestedTags,
    workflowsEnabled:
      typeof p.workflowsEnabled === 'boolean'
        ? p.workflowsEnabled
        : DEFAULT_PREFS.workflowsEnabled,
    workflowEventTriggers:
      typeof p.workflowEventTriggers === 'boolean'
        ? p.workflowEventTriggers
        : DEFAULT_PREFS.workflowEventTriggers,
    atlasEnabled:
      typeof p.atlasEnabled === 'boolean' ? p.atlasEnabled : DEFAULT_PREFS.atlasEnabled,
    oneLineEnabled:
      typeof p.oneLineEnabled === 'boolean' ? p.oneLineEnabled : DEFAULT_PREFS.oneLineEnabled,
    hiddenWorkflowPresets: normalizeHiddenWorkflowPresets(p.hiddenWorkflowPresets),
    collapsedTagNodes: Array.isArray(p.collapsedTagNodes)
      ? p.collapsedTagNodes.filter((k): k is string => typeof k === 'string')
      : DEFAULT_PREFS.collapsedTagNodes,
    autoCalendarPanel:
      typeof p.autoCalendarPanel === 'boolean'
        ? p.autoCalendarPanel
        : DEFAULT_PREFS.autoCalendarPanel,
    calendarWeekStart:
      p.calendarWeekStart && VALID_CALENDAR_WEEK_STARTS.includes(p.calendarWeekStart)
        ? p.calendarWeekStart
        : DEFAULT_PREFS.calendarWeekStart,
    calendarShowWeekNumbers:
      typeof p.calendarShowWeekNumbers === 'boolean'
        ? p.calendarShowWeekNumbers
        : DEFAULT_PREFS.calendarShowWeekNumbers,
    tasksViewMode:
      p.tasksViewMode && VALID_TASKS_VIEW_MODES.includes(p.tasksViewMode)
        ? p.tasksViewMode
        : DEFAULT_PREFS.tasksViewMode,
    showArchivedTasks:
      typeof p.showArchivedTasks === 'boolean'
        ? p.showArchivedTasks
        : DEFAULT_PREFS.showArchivedTasks,
    kanbanGroupBy: normalizeKanbanGroupBy(p.kanbanGroupBy),
    kanbanCardSort: p.kanbanCardSort === 'due' ? 'due' : 'manual',
    hideEmptyTasks:
      typeof p.hideEmptyTasks === 'boolean' ? p.hideEmptyTasks : DEFAULT_PREFS.hideEmptyTasks,
    taskReminders:
      typeof p.taskReminders === 'boolean' ? p.taskReminders : DEFAULT_PREFS.taskReminders,
    taskReminderTime: normalizeReminderTime(p.taskReminderTime),
    kanbanWipLimits: normalizeKanbanWipLimits(p.kanbanWipLimits),
    kanbanColumnColors: normalizeKanbanColumnColors(p.kanbanColumnColors),
    kanbanLanes: normalizeKanbanLanes(p.kanbanLanes),
    kanbanCollapsedLanes: normalizeKanbanCollapsedLanes(p.kanbanCollapsedLanes),
    tasksListOrder: p.tasksListOrder === 'priority' ? 'priority' : 'note',
    timelineRange: normalizeTimelineRange(p.timelineRange),
    gallerySort: normalizeGallerySort(p.gallerySort),
    galleryIncludeSubfolders:
      typeof p.galleryIncludeSubfolders === 'boolean'
        ? p.galleryIncludeSubfolders
        : DEFAULT_PREFS.galleryIncludeSubfolders,
    kanbanColumnTitles: normalizeKanbanColumnTitles(p.kanbanColumnTitles),
    kanbanColumnOrder: normalizeKanbanColumnOrder(p.kanbanColumnOrder),
    kanbanCardOrder: normalizeKanbanCardOrder(p.kanbanCardOrder),
    kanbanStatuses: normalizeKanbanStatuses(p.kanbanStatuses),
    kanbanFolderRoot: normalizeKanbanFolderRoot(p.kanbanFolderRoot),
    hasCompletedOnboarding:
      typeof p.hasCompletedOnboarding === 'boolean'
        ? p.hasCompletedOnboarding
        : DEFAULT_PREFS.hasCompletedOnboarding,
    lastSeenWhatsNewVersion:
      typeof p.lastSeenWhatsNewVersion === 'string' && p.lastSeenWhatsNewVersion
        ? p.lastSeenWhatsNewVersion
        : DEFAULT_PREFS.lastSeenWhatsNewVersion
  }
}
// --- Portable config file integration (desktop) -----------------------------
// On desktop, the portable subset of prefs is mirrored to a plain-text
// config.toml (issue #203) so it can be synced across machines. The file is
// the source of truth for portable keys; localStorage stays as a fast cache
// and the web fallback. `getConfigSync()` returns null on web (and when the
// bridge is absent, e.g. tests) — we then behave exactly as before.
let cachedInitialPrefs: Prefs | null = null
/** Whether this launch began as a returning user's, read with the first
 *  prefs load: What's New must not greet a fresh install whose user skips
 *  the onboarding before the window's check runs. */
let onboardedAtLaunch: boolean | null = null
// True when a config file is available on this platform (desktop). Gates
// whether savePrefs mirrors changes out to the file.
let configFileEnabled = false
// True when the config file already had content at load — i.e. this isn't a
// first run, so we must NOT clobber it by seeding from localStorage.
let configFileHadContent = false

function readConfigFromBridge(): AppConfigPortable | null {
  try {
    const bridge = typeof window !== 'undefined' ? window.zen : undefined
    if (!bridge || typeof bridge.getConfigSync !== 'function') return null
    return bridge.getConfigSync()
  } catch {
    return null
  }
}

function loadPrefs(): Prefs {
  if (cachedInitialPrefs) return cachedInitialPrefs

  let base: Partial<Prefs> = {}
  let hadLocalStorage = false
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (raw) {
      base = JSON.parse(raw) as Partial<Prefs>
      hadLocalStorage = true
    }
  } catch {
    /* ignore */
  }

  const fileConfig = readConfigFromBridge()
  configFileEnabled = fileConfig !== null
  configFileHadContent = !!fileConfig && Object.keys(fileConfig).length > 0

  // The file wins for portable keys; localStorage supplies machine-local keys.
  const merged: Partial<Prefs> = configFileHadContent
    ? { ...base, ...(fileConfig as Partial<Prefs>) }
    : base

  const normalized = normalizePrefs(merged)

  // Don't greet returning users with the onboarding wizard: an existing prefs
  // blob or a populated config file both mean they've been here before.
  if (
    (hadLocalStorage && typeof base.hasCompletedOnboarding !== 'boolean') ||
    configFileHadContent
  ) {
    normalized.hasCompletedOnboarding = true
  }

  // When the config file is authoritative, refresh the localStorage cache so
  // other same-origin renderers (e.g. the quick-capture window) and the next
  // launch see the synced values immediately.
  if (configFileHadContent) {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(normalized))
    } catch {
      /* ignore */
    }
  }

  cachedInitialPrefs = hadLocalStorage || configFileHadContent ? normalized : DEFAULT_PREFS
  onboardedAtLaunch ??= cachedInitialPrefs.hasCompletedOnboarding
  return cachedInitialPrefs
}

let configPushTimer: ReturnType<typeof setTimeout> | null = null
const CONFIG_PUSH_DEBOUNCE_MS = 400

function pushPortableConfig(p: Prefs): void {
  if (!configFileEnabled) return
  const bridge = typeof window !== 'undefined' ? window.zen : undefined
  if (!bridge || typeof bridge.setConfig !== 'function') return
  if (configPushTimer) clearTimeout(configPushTimer)
  configPushTimer = setTimeout(() => {
    configPushTimer = null
    try {
      void bridge.setConfig(pickPortablePrefs(p as unknown as Record<string, unknown>))
    } catch {
      /* ignore */
    }
  }, CONFIG_PUSH_DEBOUNCE_MS)
}

/** What's New belongs to the desktop app: the phones announce through their
 *  stores, and a self-hosted web app updates with its server. */
function isDesktopHost(): boolean {
  if (typeof window === 'undefined' || !window.zen) return false
  const info = window.zen.getAppInfo()
  return (info.hostKind ?? info.runtime) === 'desktop'
}

/** Whether ZenNotes Cloud is connected, for leaving the Cloud card out of
 *  What's New. Asked before the window opens, so the card never flashes and
 *  vanishes; an answer that never comes counts as not connected. */
async function cloudConnected(): Promise<boolean> {
  try {
    return (await window.zen.getCloudAccountStatus?.())?.state === 'connected'
  } catch {
    return false
  }
}

function savePrefs(p: Prefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p))
  } catch {
    /* ignore */
  }
  cachedInitialPrefs = p
  pushPortableConfig(p)
}

function replaceNoteMeta(notes: NoteMeta[], oldPath: string, next: NoteMeta): NoteMeta[] {
  const idx = notes.findIndex((n) => n.path === oldPath)
  if (idx === -1) return notes
  const copy = notes.slice()
  copy[idx] = next
  return copy
}

function mergeNotesPreservingOrder(prev: NoteMeta[], next: NoteMeta[]): NoteMeta[] {
  const nextByPath = new Map(next.map((n) => [n.path, n] as const))
  const merged: NoteMeta[] = []
  const seen = new Set<string>()

  for (const note of prev) {
    const fresh = nextByPath.get(note.path)
    if (!fresh) continue
    merged.push(fresh)
    seen.add(note.path)
  }
  for (const note of next) {
    if (seen.has(note.path)) continue
    merged.push(note)
    seen.add(note.path)
  }
  return merged
}

function mergeFoldersPreservingOrder(prev: FolderEntry[], next: FolderEntry[]): FolderEntry[] {
  const keyOf = (folder: FolderEntry): string => `${folder.folder}:${folder.subpath}`
  const nextByKey = new Map(next.map((f) => [keyOf(f), f] as const))
  const merged: FolderEntry[] = []
  const seen = new Set<string>()

  for (const folder of prev) {
    const key = keyOf(folder)
    const fresh = nextByKey.get(key)
    if (!fresh) continue
    merged.push(fresh)
    seen.add(key)
  }
  for (const folder of next) {
    const key = keyOf(folder)
    if (seen.has(key)) continue
    merged.push(folder)
    seen.add(key)
  }
  return merged
}

function computeStartupCollapsedFolders(
  folders: FolderEntry[],
  settings: VaultSettings | null | undefined,
  activePath: string | null
): string[] {
  const normalizedSettings = normalizeVaultSettings(settings)
  const primaryNotesAtRoot = isPrimaryNotesAtRoot(normalizedSettings)
  const orderedKeys: string[] = []
  const seen = new Set<string>()
  const pushKey = (key: string): void => {
    if (seen.has(key)) return
    seen.add(key)
    orderedKeys.push(key)
  }

  pushKey('quick:')
  if (!primaryNotesAtRoot) pushKey('inbox:')
  for (const folder of folders) {
    if (!folder.subpath) continue
    pushKey(`${folder.folder}:${folder.subpath}`)
  }

  if (!activePath || activePath.startsWith('zen://')) return orderedKeys

  const folder = folderForVaultRelativePath(activePath, normalizedSettings)
  if (!folder) return orderedKeys

  const expandedKeys = new Set<string>()
  if (folder === 'quick') {
    expandedKeys.add('quick:')
  } else if (folder === 'inbox' && !primaryNotesAtRoot) {
    expandedKeys.add('inbox:')
  }

  const parentSubpath = noteFolderSubpath({ folder, path: activePath }, normalizedSettings)
  if (parentSubpath) {
    let acc = ''
    for (const segment of parentSubpath.split('/').filter(Boolean)) {
      acc = acc ? `${acc}/${segment}` : segment
      expandedKeys.add(`${folder}:${acc}`)
    }
  }

  return orderedKeys.filter((key) => !expandedKeys.has(key))
}

export interface NoteJumpLocation {
  path: string
  editorSelectionAnchor: number
  editorSelectionHead: number
  editorScrollTop: number
  previewScrollTop: number
  editorScrollMode?: 'preserve' | 'center' | 'start'
  highlightLine?: boolean
}

export interface PreviewAnchorRect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface ConnectionPreviewState {
  path: string
  title: string
  anchorRect: PreviewAnchorRect
}

/**
 * The link popover: the note a `[[wikilink]]` names, editable in place over
 * the note that links to it (Logseq-style), or an offer to create it when no
 * note answers the link yet.
 */
export interface LinkPopoverState {
  /** The target as written, `Doc#Heading` included. */
  target: string
  /** The note the link opens, or null while no note answers it. */
  path: string | null
  /** Screen rect of the link the popover hangs off. */
  anchorRect: PreviewAnchorRect
  /** 'hover' closes when the pointer leaves; 'pinned' waits for Escape, a
   *  click outside or the close button. Working in a hover popover pins it. */
  mode: 'hover' | 'pinned'
  /** Take keyboard focus as it shows: it was opened from a key. */
  focus: boolean
  /** The note was just created from the popover: start at its end, typing. */
  created: boolean
  /** Bumped by every open, so reopening one link reruns the popover's setup. */
  serial: number
}

export interface CreateDatabaseOptions {
  /** Initial columns and rows (a converted Markdown table, #832). */
  seed?: DatabaseSeed
  /** Open the new grid in the active pane. Default true. */
  open?: boolean
}

function getVisiblePreviewScrollElement(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  return [...document.querySelectorAll<HTMLElement>('[data-preview-scroll]')].find(
    (el) => el.getClientRects().length > 0
  ) ?? null
}

/**
 * A database surface that can be the active tab: either a `zen://database/…`
 * tab (opened via "New Database") or a `.csv` opened directly as an asset tab
 * (`zen://asset/Foo.csv`), which EditorPane renders as a database grid. Both
 * must round-trip through the note jump history so Ctrl+O returns to the grid.
 */
function isDatabaseSurfaceTabPath(path: string | null | undefined): path is string {
  if (!path) return false
  if (isDatabaseTabPath(path)) return true
  return isAssetTabPath(path) && isDatabaseCsvPath(assetPathFromTab(path) ?? '')
}

/**
 * Tabs worth recording in the note jump history (Ctrl+O / Ctrl+I): real notes,
 * database surfaces — so opening a row's record page and pressing Ctrl+O jumps
 * back to the grid — and the Tasks and Tags views, which are destinations the
 * user navigates to on purpose and expects the jumplist to return to (#633).
 * A folder's Gallery is one too: open a note from it, and Ctrl+O comes back.
 * Other virtual tabs (plain assets, help, trash…) stay excluded.
 */
function isJumpHistoryTabPath(path: string | null | undefined): path is string {
  if (!path) return false
  if (!isWorkspaceVirtualTabPath(path)) return true
  return (
    isDatabaseSurfaceTabPath(path) ||
    isTasksTabPath(path) ||
    isTagsTabPath(path) ||
    isGalleryTabPath(path)
  )
}

function captureNoteJumpLocation(state: {
  selectedPath: string | null
  editorViewRef: EditorView | null
}): NoteJumpLocation | null {
  if (!isJumpHistoryTabPath(state.selectedPath)) return null
  // Panel surfaces (Tasks, Tags, a database grid) render no editor, so a
  // lingering editorViewRef belongs to some other note; capturing its scroll
  // would smuggle meaningless numbers into the entry and defeat the
  // consecutive-duplicate dedup. Only the place itself is worth recording.
  if (isWorkspaceVirtualTabPath(state.selectedPath)) {
    return {
      path: state.selectedPath,
      editorSelectionAnchor: 0,
      editorSelectionHead: 0,
      editorScrollTop: 0,
      previewScrollTop: 0,
      editorScrollMode: 'preserve'
    }
  }
  const selection = state.editorViewRef?.state.selection.main
  return {
    path: state.selectedPath,
    editorSelectionAnchor: selection?.anchor ?? 0,
    editorSelectionHead: selection?.head ?? 0,
    editorScrollTop: state.editorViewRef?.scrollDOM.scrollTop ?? 0,
    previewScrollTop: getVisiblePreviewScrollElement()?.scrollTop ?? 0,
    editorScrollMode: 'preserve'
  }
}

function resolveTaskLineNumber(body: string, task: VaultTask): number {
  const lines = body.split('\n')
  let currentTaskIndex = 0
  let inFence = false
  let fenceMarker: string | null = null

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceMatch = line.match(FENCE_RE)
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

    if (!line.match(TASK_LINE_RE)) continue
    if (currentTaskIndex === task.taskIndex) return i
    currentTaskIndex += 1
  }

  return task.lineNumber
}

/** Parse a `YYYY-MM-DD` string to a local-midnight Date, or null if malformed. */
function parseIsoDateLocal(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return Number.isNaN(d.getTime()) ? null : d
}

// Per-vault record of the past daily notes the rollover already read and found
// free of open tasks, persisted in localStorage so opening today's note does
// not re-read years of daily notes every time. Each entry is keyed by note
// path and holds the `updatedAt:size` signature of the listing that was
// scanned, so a note edited since (a task typed into yesterday's note later
// today, a file changed by sync) stops matching and is read again. Its
// predecessor was a once-per-day marker written even when nothing had moved,
// which meant a task added to a past daily note after today's note had been
// opened once never rolled over until the next day (#817). Keyed by vault
// root so multiple vaults don't collide.
type RolloverCleanRecord = Record<string, string>

function rolloverCleanKey(root: string): string {
  return `zen.tasks.rolloverClean.${root || 'default'}`
}
function rolloverNoteSignature(note: NoteMeta): string {
  return `${note.updatedAt}:${note.size}`
}
function readRolloverClean(root: string): RolloverCleanRecord {
  try {
    const raw =
      typeof localStorage !== 'undefined' ? localStorage.getItem(rolloverCleanKey(root)) : null
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const record: RolloverCleanRecord = {}
    for (const [path, signature] of Object.entries(parsed)) {
      if (typeof signature === 'string') record[path] = signature
    }
    return record
  } catch {
    return {}
  }
}
function writeRolloverClean(root: string, record: RolloverCleanRecord): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(rolloverCleanKey(root), JSON.stringify(record))
      // The once-per-day marker this record replaces; nothing reads it any more.
      localStorage.removeItem(`zen.tasks.rollover.${root || 'default'}`)
    }
  } catch {
    // localStorage may be unavailable (private mode); the in-session flow still works.
  }
}

// Per-vault "the user dismissed the inbox-mode/vault-root notice" marker (#216).
// Some vaults intentionally keep extra material at the root (e.g. AI tooling),
// so once dismissed the banner stays hidden for that vault. Keyed by root.
function rootBannerDismissKey(root: string): string {
  return `zen.sidebar.rootBannerDismissed.${root || 'default'}`
}
function readRootBannerDismissed(root: string): boolean {
  try {
    return (
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(rootBannerDismissKey(root)) === '1'
    )
  } catch {
    return false
  }
}
function writeRootBannerDismissed(root: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(rootBannerDismissKey(root), '1')
    }
  } catch {
    // localStorage may be unavailable; the banner just reappears next session.
  }
}

// Per-vault manual note order (#224): `parentDir -> ordered note paths`. Stored
// in localStorage keyed by vault root, like the rollover marker. Not a vault
// sidecar yet, so it's per-machine — a portable `.zennotes` file is a follow-up.
type ManualNoteOrder = Record<string, string[]>
function manualOrderKey(root: string): string {
  return `zen.notes.manualOrder.${root || 'default'}`
}
function readManualOrder(root: string): ManualNoteOrder {
  try {
    const raw =
      typeof localStorage !== 'undefined' ? localStorage.getItem(manualOrderKey(root)) : null
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    const out: ManualNoteOrder = {}
    for (const [dir, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(list)) out[dir] = list.filter((p): p is string => typeof p === 'string')
    }
    return out
  } catch {
    return {}
  }
}
function writeManualOrder(root: string, order: ManualNoteOrder): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(manualOrderKey(root), JSON.stringify(order))
    }
  } catch {
    // localStorage may be unavailable; the manual order is best-effort.
  }
}
// Which vault root the in-memory manual order was loaded for; reloaded on switch.
let manualOrderLoadedForRoot: string | null = null

/** Roughly 8 MB of image per picture; larger ones fall back to alt text so a
 *  paste never stalls a mail client. */
const EMAIL_IMAGE_MAX_BASE64 = 11_000_000
const EMAIL_IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  apng: 'image/apng',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  avif: 'image/avif'
}
function emailImageMime(relPath: string): string {
  const ext = relPath.slice(relPath.lastIndexOf('.') + 1).toLowerCase()
  return EMAIL_IMAGE_MIME[ext] ?? 'application/octet-stream'
}

type InlineTaskMarker = 'open' | 'done' | 'forwarded' | 'cancelled' | 'in-progress'

/** A checkbox line has exactly one state character. Mirror that exclusivity in
 * the optimistic task object so grouping and styling cannot observe both the
 * old and new state while the watcher catches up. `waiting` is an independent
 * inline metadata token and intentionally survives marker changes. */
function withInlineTaskMarker(task: VaultTask, marker: InlineTaskMarker): VaultTask {
  return {
    ...task,
    checked: marker === 'done',
    forwarded: marker === 'forwarded',
    cancelled: marker === 'cancelled',
    inProgress: marker === 'in-progress'
  }
}

type FileTaskStatus = 'open' | 'done' | 'cancelled' | 'in-progress' | 'waiting'

/** Whole-note tasks encode their one workflow state in frontmatter `status`.
 * Keep all derived booleans and the Kanban field in sync in one operation. */
function withFileTaskStatus(task: VaultTask, status: FileTaskStatus): VaultTask {
  return {
    ...task,
    checked: status === 'done',
    forwarded: false,
    cancelled: status === 'cancelled',
    inProgress: status === 'in-progress',
    waiting: status === 'waiting',
    status,
    fields: { ...task.fields, status }
  }
}

/** The check-off edit for `task` when it is an open recurring task (#1036),
 *  computed on `body`; null for any other task, which toggles as usual. */
function recurringCompletionFor(
  task: VaultTask,
  body: string,
  skip = false
): RecurringCompletion | null {
  if (task.kind === 'file' || !/@repeat:/i.test(task.rawText)) return null
  const state = useStore.getState()
  return completeRecurringTaskAtIndex(body, task.taskIndex, {
    today: toIsoDateLocal(new Date()),
    fallbackDue: task.dueInferred
      ? task.due
      : dailyNoteDueForPath(state.notes, state.vaultSettings, task.sourcePath),
    skip
  })
}

/** Write a task's note: through the open buffer when there is one (it merges
 *  with unsaved edits and autosaves), else straight to disk. */
async function writeTaskNoteBody(path: string, nextBody: string): Promise<boolean> {
  const state = useStore.getState()
  if (state.noteContents[path]) {
    state.updateNoteBody(path, nextBody)
    return true
  }
  try {
    await window.zen.writeNote(path, nextBody)
    return true
  } catch (err) {
    console.error('writeNote (recurring task) failed', err)
    return false
  }
}

/** Re-read one note's inline tasks from `body`. A recurring check-off inserts
 *  lines, so every index after it moves; patching one row would be wrong. */
function replaceInlineTasksForNote(task: VaultTask, body: string): void {
  const fresh = parseTasksFromBody(body, {
    path: task.sourcePath,
    title: task.noteTitle,
    folder: task.noteFolder
  })
  useStore.setState((s) => ({
    vaultTasks: [
      ...s.vaultTasks.filter((t) => t.sourcePath !== task.sourcePath || t.kind === 'file'),
      ...fresh
    ]
  }))
}

function shortDayLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric'
  })
}

/** "Next: Sun, Nov 8", with an Undo that restores the note as it was, as long
 *  as nothing else has changed it since. */
function announceRecurrence(
  task: VaultTask,
  done: RecurringCompletion,
  before: string,
  skip: boolean
): void {
  const label = `Next: ${shortDayLabel(done.nextDue)}`
  useToastStore.getState().addToast(
    skip ? `Skipped. ${label}` : label,
    'info',
    { label: 'Undo', onClick: () => void undoRecurrence(task, done.body, before) },
    6000
  )
}

const undoRecurrence = trackTaskWrite(async (task: VaultTask, written: string, before: string) => {
  const path = task.sourcePath
  let current: string
  try {
    current = useStore.getState().noteContents[path]?.body ?? (await window.zen.readNote(path)).body
  } catch (err) {
    console.error('readNote (undo recurring task) failed', err)
    return
  }
  if (current !== written) {
    useToastStore.getState().addToast('The note changed since, so nothing was undone.', 'info')
    return
  }
  if (await writeTaskNoteBody(path, before)) replaceInlineTasksForNote(task, before)
})

/** Check off (or with `skip`, skip) a recurring task in its note: the next
 *  occurrence above it, the task itself a record. False when `task` is not an
 *  open recurring task, so the caller can toggle it as usual. */
/** The text a task write starts from: the open buffer, else the note on
 *  disk. Null (logged) when the read fails, so the write is skipped rather
 *  than thrown at a caller running several of them. */
async function taskNoteBody(path: string, buffered: string | undefined, what: string): Promise<string | null> {
  if (buffered !== undefined) return buffered
  try {
    return (await window.zen.readNote(path)).body
  } catch (err) {
    console.error(`readNote (${what}) failed`, err)
    return null
  }
}

/** Undefined when the task is not a recurring one to complete here (the
 *  caller toggles it as usual); otherwise whether the note was written. */
async function completeRecurringTaskInNote(
  task: VaultTask,
  skip: boolean
): Promise<boolean | undefined> {
  if (task.kind === 'file' || task.checked || !/@repeat:/i.test(task.rawText)) return undefined
  const path = task.sourcePath
  let body: string
  try {
    body = useStore.getState().noteContents[path]?.body ?? (await window.zen.readNote(path)).body
  } catch (err) {
    console.error('readNote (recurring task) failed', err)
    return undefined
  }
  const done = recurringCompletionFor(task, body, skip)
  if (!done) return undefined
  if (!(await writeTaskNoteBody(path, done.body))) return false
  replaceInlineTasksForNote(task, done.body)
  announceRecurrence(task, done, body, skip)
  return true
}

function applyTaskMutationsToTask(task: VaultTask, mutations: TaskMutation[]): VaultTask {
  let next = task
  for (const m of mutations) {
    switch (m.kind) {
      case 'set-checked':
        if (next.checked !== m.checked) {
          next =
            next.kind === 'file'
              ? withFileTaskStatus(next, m.checked ? 'done' : 'open')
              : withInlineTaskMarker(next, m.checked ? 'done' : 'open')
        }
        break
      case 'set-waiting':
        if (next.waiting !== m.waiting) {
          next =
            next.kind === 'file'
              ? withFileTaskStatus(next, m.waiting ? 'waiting' : 'open')
              : { ...next, waiting: m.waiting }
        }
        break
      case 'set-in-progress':
        if (next.inProgress !== m.inProgress) {
          next =
            next.kind === 'file'
              ? withFileTaskStatus(next, m.inProgress ? 'in-progress' : 'open')
              : withInlineTaskMarker(next, m.inProgress ? 'in-progress' : 'open')
        }
        break
      case 'set-priority': {
        const priority = m.priority ?? undefined
        if (next.priority !== priority) next = { ...next, priority }
        break
      }
      case 'set-due': {
        const due = m.due ?? undefined
        // A date written on the line is no longer the daily note's.
        if (next.due !== due) next = { ...next, due, ...(due ? { dueInferred: false } : {}) }
        break
      }
      case 'set-field': {
        const value = m.value ?? undefined
        // A task note keeps its planned day in frontmatter `scheduled:`, read
        // into `scheduled`, not into the fields a checkbox line carries.
        if (m.key === PLANNED_DAY_FIELD && next.kind === 'file') {
          next = { ...next, scheduled: value }
          break
        }
        const fields = { ...next.fields }
        if (value == null) delete fields[m.key]
        else fields[m.key] = value
        next = { ...next, fields }
        if (m.key === 'status') next = { ...next, status: value }
        break
      }
      case 'set-tag': {
        const tags = withFirstTag(next.tags ?? [], m.tag)
        next = { ...next, tags, content: setFirstTag(next.content, m.tag).trim() }
        break
      }
      case 'set-text': {
        const content = m.text.trim()
        if (next.content !== content) next = { ...next, content }
        break
      }
    }
  }
  return next
}

/** Map task mutations onto frontmatter scalar updates for a whole-note file
 *  task (which has no inline checkbox to edit). Mirrors the inline mutators in
 *  `applyTaskMutation`. `todayIso` stamps the completion date. */
function fileTaskMutationUpdates(
  mutations: TaskMutation[],
  todayIso: string
): Record<string, string | null> {
  const updates: Record<string, string | null> = {}
  for (const m of mutations) {
    switch (m.kind) {
      case 'set-checked':
        updates.status = m.checked ? 'done' : 'open'
        updates.completedDate = m.checked ? todayIso : null
        break
      case 'set-waiting':
        updates.status = m.waiting ? 'waiting' : 'open'
        break
      case 'set-in-progress':
        updates.status = m.inProgress ? 'in-progress' : 'open'
        break
      case 'set-priority':
        updates.priority = taskFilePriorityValue(m.priority)
        break
      case 'set-due':
        updates.due = m.due
        break
      case 'set-field':
        updates[m.key] = m.value
        break
      // A task note's tags are a frontmatter list this writer does not edit;
      // the board refuses a tag-lane drop for one (laneDropMutationsFor).
      case 'set-tag':
        break
      case 'set-text':
        updates.title = m.text.trim()
        break
    }
  }
  return updates
}

function yieldForOptimisticPaint(): Promise<void> {
  return new Promise((resolve) => {
    const scheduleAfterPaint = (): void => {
      window.setTimeout(resolve, 0)
    }

    if (
      typeof window.requestAnimationFrame === 'function' &&
      document.visibilityState === 'visible'
    ) {
      window.requestAnimationFrame(scheduleAfterPaint)
    } else {
      window.setTimeout(resolve, 0)
    }
  })
}

/**
 * One write chain per note path for task mutations (#503, the disk half). A
 * mutation reads the body, computes its edit, and AWAITS the disk write; two
 * rapid moves on the same note (Shift+H at key-repeat speed is ~30ms apart)
 * both read the pre-first body inside that window, and the second write then
 * puts the first move's line back the way it was. Chained per path, a
 * mutation reads only after the previous write settled. Links are stored
 * settled so one failed write cannot wedge a note's chain, and the tail
 * cleans itself up so closed notes do not accumulate entries.
 */
const taskMutationQueues = new Map<string, Promise<void>>()

function queueTaskMutation(path: string, run: () => Promise<void>): Promise<void> {
  const prev = taskMutationQueues.get(path) ?? Promise.resolve()
  const next = prev.then(run)
  const tracked: Promise<void> = next
    .then(
      () => undefined,
      () => undefined
    )
    .finally(() => {
      if (taskMutationQueues.get(path) === tracked) taskMutationQueues.delete(path)
    })
  taskMutationQueues.set(path, tracked)
  return next
}

/**
 * Task mutations that have been asked for but have not finished, from the call
 * itself rather than from the queue above. The optimistic paint yields a frame
 * before anything is queued, so the queue alone has a blind spot exactly where
 * a close is most likely to land.
 */
const inFlightTaskMutations = new Set<Promise<unknown>>()

/**
 * Wait for every task write in flight to settle.
 *
 * These writes go to notes that are NOT dirty (see `applyTaskMutation`), so
 * `flushDirtyNotes` cannot see them on its own: a Kanban move still in flight
 * when the window closes or the vault switches would simply be dropped. The
 * queue tails are stored settled, so awaiting them cannot throw, and each entry
 * removes itself once it resolves; the loop is for a mutation that queued
 * another behind itself while we waited, and it is bounded so a pathological
 * chain can never hold a quit open forever.
 */
async function drainTaskMutationQueues(): Promise<void> {
  for (let pass = 0; pass < 5; pass += 1) {
    if (inFlightTaskMutations.size === 0 && taskMutationQueues.size === 0) return
    await Promise.all(
      [...inFlightTaskMutations, ...taskMutationQueues.values()].map(async (pending) => {
        try {
          await pending
        } catch {
          /* a write that failed already reported itself */
        }
      })
    )
  }
}

function sameNoteJumpLocation(a: NoteJumpLocation | null, b: NoteJumpLocation | null): boolean {
  if (!a || !b) return false
  return (
    a.path === b.path &&
    a.editorSelectionAnchor === b.editorSelectionAnchor &&
    a.editorSelectionHead === b.editorSelectionHead &&
    a.editorScrollTop === b.editorScrollTop &&
    a.previewScrollTop === b.previewScrollTop
  )
}

function appendNoteJumpHistory(
  history: NoteJumpLocation[],
  location: NoteJumpLocation | null
): NoteJumpLocation[] {
  if (!location) return history
  if (sameNoteJumpLocation(history[history.length - 1] ?? null, location)) return history
  const next = [...history, location]
  return next.length > MAX_NOTE_JUMP_HISTORY
    ? next.slice(next.length - MAX_NOTE_JUMP_HISTORY)
    : next
}

/**
 * The jump stacks after a user-initiated navigation from wherever they are to
 * `nextPath`: the current spot goes on the backstack and the forward stack is
 * dropped, exactly as `Ctrl+O` / `Ctrl+I` expect.
 *
 * Every path that opens a note *because the user asked to go somewhere* runs
 * through this. Opening at an offset (a template's `{{cursor}}`, a vault-search
 * hit, a `[[note#heading]]` link) used to bypass it by going straight to
 * `openNoteInPane`, the low-level "add a tab" primitive, so those jumps left no
 * trail — creating a note from a template stranded you with a dead Ctrl+O. (#484)
 */
function noteHistoryAfterJump(
  state: {
    selectedPath: string | null
    editorViewRef: EditorView | null
    noteBackstack: NoteJumpLocation[]
    noteForwardstack: NoteJumpLocation[]
  },
  nextPath: string
): { noteBackstack: NoteJumpLocation[]; noteForwardstack: NoteJumpLocation[] } {
  if (!isJumpHistoryTabPath(state.selectedPath) || state.selectedPath === nextPath) {
    return { noteBackstack: state.noteBackstack, noteForwardstack: state.noteForwardstack }
  }
  return {
    noteBackstack: appendNoteJumpHistory(state.noteBackstack, captureNoteJumpLocation(state)),
    noteForwardstack: []
  }
}

/**
 * Rewrite every occurrence of `#oldTag` across all non-trash notes.
 * When `newTag` is null the hashtag is stripped (delete semantics);
 * otherwise it's replaced with `#newTag`.
 *
 * We only rewrite notes whose cached tag list contains `oldTag` (so
 * the iteration is bounded by the sidebar index). `rewriteTag` does the
 * matching.
 */
async function rewriteTagAcrossVault(
  get: () => { notes: NoteMeta[]; activeNote: NoteContent | null },
  oldTag: string,
  newTag: string | null
): Promise<void> {
  const { notes, activeNote } = get()
  for (const note of notes) {
    if (note.folder === 'trash') continue
    if (!note.tags.includes(oldTag)) continue
    try {
      const content = await window.zen.readNote(note.path)
      const next = rewriteTag(content.body, oldTag, newTag)
      if (next !== content.body) {
        await window.zen.writeNote(note.path, next)
      }
    } catch (err) {
      console.error('rewriteTagAcrossVault: failed on', note.path, err)
    }
  }

  // Keep the currently-edited note's in-memory body in sync so the
  // editor reflects the change without a reload.
  if (activeNote) {
    try {
      const fresh = await window.zen.readNote(activeNote.path)
      useStore.setState({ activeNote: fresh })
    } catch {
      /* ignore — note may have been moved/deleted */
    }
  }

  // Refresh the sidebar tag index.
  await useStore.getState().refreshNotes()
}

/** Snapshot prefs-shaped fields out of the live store. */
function collectPrefs(s: {
  vimMode: boolean
  vimInsertEscape: string
  /** Keys the app ignores entirely (#732): a remapper's tap-hold no-op, by DOM key or code. */
  ignoredKeys: string[]
  externalApplicationSchemes: string[]
  vimYankToClipboard: boolean
  vimBlockImeInNormalMode: boolean
  vimWrappedLineMotions: VimWrappedLineMotionMode
  keymapOverrides: KeymapOverrides
  commandKeymaps: CommandKeymaps
  enabledOverrides: Record<string, string>
  themeTweaks: Record<string, string>
  whichKeyHints: boolean
  whichKeyHintMode: WhichKeyHintMode
  whichKeyHintTimeoutMs: number
  vaultTextSearchBackend: VaultTextSearchBackendPreference
  ripgrepBinaryPath: string | null
  fzfBinaryPath: string | null
  searchTaggedBlocks: boolean
  livePreview: boolean
  showHeadingLevelLabels: boolean
  colorHeadings: boolean
  indentSections: boolean
  sectionIndentWidth: number
  headingStyles: Record<string, string>
  listIndentGuides: boolean
  linkPopoverOnHover: boolean
  renderTablesInLivePreview: boolean
  detectCodeLanguages: boolean
  completedTaskStyle: CompletedTaskStyle
  mathRenderer: MathRenderer
  typstTagPreambles: boolean
  harperEnabled: boolean
  harperDialect: HarperDialect
  harperLintConfig: HarperLintConfig
  looseMathDelimiters: boolean
  keepViewModeAcrossNotes: boolean
  keepPanelsAcrossNotes: boolean
  persistUndoHistory: boolean
  defaultPaneMode: PaneMode
  syncTitleHeadingOnRename: boolean
  reviewAgentEdits: boolean
  usageCount: boolean
  markdownSnippets: boolean
  textReplacementsEnabled: boolean
  textReplacements: TextReplacements
  savedTaskFilters: SavedTaskFilters
  autoPairs: boolean
  autoPairQuotesInProse: boolean
  hideBuiltinTemplates: boolean
  tabsEnabled: boolean
  wrapTabs: boolean
  themeId: string
  themeFamily: ThemeFamily
  themeMode: ThemeMode
  editorFontSize: number
  mathFontScale: number
  editorLineHeight: number
  editorTabSize: number
  editorScrollOff: number
  timeFormat: TimeFormat
  previewMaxWidth: number
  lineNumberMode: LineNumberMode
  lineNumberPosition: LineNumberPosition
  viewSettingsScope: 'global' | 'vault'
  pdfExportUseTheme: boolean
  pdfExportFontSize: number
  interfaceFont: string | null
  textFont: string | null
  monoFont: string | null
  systemFolderLabels: SystemFolderLabels
  sidebarWidth: number
  noteListWidth: number
  noteSortOrder: NoteSortOrder
  assetSortOrder: AssetSortOrder
  groupByKind: boolean
  autoReveal: boolean
  unifiedSidebar: boolean
  interfaceStyle: InterfaceStyle
  darkSidebar: boolean
  showWindowTitleBar: boolean
  showStatusBar: boolean
  noteToolsPinned: boolean
  sidePanelTab: SidePanelId | null
  pinnedSidePanel: SidePanelId | null
  hiddenNoteToolbarButtons: NoteToolbarButton[]
  showSidebarChevrons: boolean
  showQuickAccess: boolean
  showHomeGreeting: boolean
  collapsedFolders: string[]
  pinnedRefPath: string | null
  pinnedRefVisible: boolean
  pinnedRefWidth: number
  panelWidths: PanelWidths
  pinnedRefMode: 'edit' | 'preview'
  quickNoteDateTitle: boolean
  quickNoteTitlePrefix: string | null
  wordWrap: boolean
  cursorBlink: boolean
  previewSmoothScroll: boolean
  editorMaxWidth: number
  pdfEmbedInEditMode: 'compact' | 'full'
  pinnedRefKind: 'note' | 'asset'
  noteRefs: Record<string, { path: string; kind: 'note' | 'asset' }>
  contentAlign: 'center' | 'left'
  noteCoverPlacement: NoteCoverPlacement
  tagsCollapsed: boolean
  nestedTags: boolean
  workflowsEnabled: boolean
  /** Whether active workflows whose `trigger:` names an event run on their
   *  own for the edits made in this app. Kept apart from the master switch so
   *  the canvas and manual runs can stay while nothing fires by itself. */
  workflowEventTriggers: boolean
  atlasEnabled: boolean
  oneLineEnabled: boolean
  hiddenWorkflowPresets: string[]
  collapsedTagNodes: string[]
  autoCalendarPanel: boolean
  calendarWeekStart: CalendarWeekStart
  calendarShowWeekNumbers: boolean
  tasksViewMode: TasksViewMode
  showArchivedTasks: boolean
  kanbanGroupBy: KanbanGroupBy
  kanbanCardSort: KanbanCardSort
  hideEmptyTasks: boolean
  taskReminders: boolean
  taskReminderTime: string
  kanbanWipLimits: Record<string, number>
  kanbanColumnColors: Record<string, KanbanColumnColor>
  kanbanLanes: KanbanLaneBy
  kanbanCollapsedLanes: Record<string, string[]>
  tasksListOrder: TasksListOrder
  timelineRange: TimelineRange
  gallerySort: GallerySort
  galleryIncludeSubfolders: boolean
  kanbanColumnTitles: Record<string, string>
  kanbanColumnOrder: Record<string, string[]>
  kanbanCardOrder: Record<string, string[]>
  kanbanStatuses: string[]
  /** Folder board root (#730): group by the children of this folder; '' = each note's own folder. */
  kanbanFolderRoot: string
  hasCompletedOnboarding: boolean
  lastSeenWhatsNewVersion: string | null
}): Prefs {
  return {
    vimMode: s.vimMode,
    vimInsertEscape: s.vimInsertEscape,
    ignoredKeys: s.ignoredKeys,
    externalApplicationSchemes: s.externalApplicationSchemes,
    vimYankToClipboard: s.vimYankToClipboard,
    vimBlockImeInNormalMode: s.vimBlockImeInNormalMode,
    vimWrappedLineMotions: s.vimWrappedLineMotions,
    keymapOverrides: s.keymapOverrides,
    commandKeymaps: s.commandKeymaps,
    enabledOverrides: s.enabledOverrides,
    themeTweaks: s.themeTweaks,
    whichKeyHints: s.whichKeyHints,
    whichKeyHintMode: s.whichKeyHintMode,
    whichKeyHintTimeoutMs: s.whichKeyHintTimeoutMs,
    vaultTextSearchBackend: s.vaultTextSearchBackend,
    ripgrepBinaryPath: s.ripgrepBinaryPath,
    fzfBinaryPath: s.fzfBinaryPath,
    searchTaggedBlocks: s.searchTaggedBlocks,
    livePreview: s.livePreview,
    showHeadingLevelLabels: s.showHeadingLevelLabels,
    colorHeadings: s.colorHeadings,
    indentSections: s.indentSections,
    sectionIndentWidth: s.sectionIndentWidth,
    headingStyles: s.headingStyles,
    listIndentGuides: s.listIndentGuides,
    linkPopoverOnHover: s.linkPopoverOnHover,
    renderTablesInLivePreview: s.renderTablesInLivePreview,
    detectCodeLanguages: s.detectCodeLanguages,
    completedTaskStyle: s.completedTaskStyle,
    mathRenderer: s.mathRenderer,
    typstTagPreambles: s.typstTagPreambles,
    harperEnabled: s.harperEnabled,
    harperDialect: s.harperDialect,
    harperLintConfig: s.harperLintConfig,
    looseMathDelimiters: s.looseMathDelimiters,
    keepViewModeAcrossNotes: s.keepViewModeAcrossNotes,
    keepPanelsAcrossNotes: s.keepPanelsAcrossNotes,
    persistUndoHistory: s.persistUndoHistory,
    defaultPaneMode: s.defaultPaneMode,
    syncTitleHeadingOnRename: s.syncTitleHeadingOnRename,
    reviewAgentEdits: s.reviewAgentEdits,
    usageCount: s.usageCount,
    markdownSnippets: s.markdownSnippets,
    textReplacementsEnabled: s.textReplacementsEnabled,
    textReplacements: s.textReplacements,
    savedTaskFilters: s.savedTaskFilters,
    autoPairs: s.autoPairs,
    autoPairQuotesInProse: s.autoPairQuotesInProse,
    hideBuiltinTemplates: s.hideBuiltinTemplates,
    tabsEnabled: s.tabsEnabled,
    wrapTabs: s.wrapTabs,
    themeId: s.themeId,
    themeFamily: s.themeFamily,
    themeMode: s.themeMode,
    editorFontSize: s.editorFontSize,
    mathFontScale: s.mathFontScale,
    editorLineHeight: s.editorLineHeight,
    editorTabSize: s.editorTabSize,
    editorScrollOff: s.editorScrollOff,
    timeFormat: s.timeFormat,
    previewMaxWidth: s.previewMaxWidth,
    lineNumberMode: s.lineNumberMode,
    viewSettingsScope: s.viewSettingsScope,
    pdfExportUseTheme: s.pdfExportUseTheme,
    pdfExportFontSize: s.pdfExportFontSize,
    lineNumberPosition: s.lineNumberPosition,
    interfaceFont: s.interfaceFont,
    textFont: s.textFont,
    monoFont: s.monoFont,
    systemFolderLabels: s.systemFolderLabels,
    sidebarWidth: s.sidebarWidth,
    noteListWidth: s.noteListWidth,
    noteSortOrder: s.noteSortOrder,
    assetSortOrder: s.assetSortOrder,
    groupByKind: s.groupByKind,
    autoReveal: s.autoReveal,
    unifiedSidebar: s.unifiedSidebar,
    interfaceStyle: s.interfaceStyle,
    noteToolsPinned: s.noteToolsPinned,
    sidePanelTab: s.sidePanelTab,
    pinnedSidePanel: s.pinnedSidePanel,
    darkSidebar: s.darkSidebar,
    showWindowTitleBar: s.showWindowTitleBar,
    showStatusBar: s.showStatusBar,
    hiddenNoteToolbarButtons: s.hiddenNoteToolbarButtons,
    showSidebarChevrons: s.showSidebarChevrons,
    showQuickAccess: s.showQuickAccess,
    showHomeGreeting: s.showHomeGreeting,
    collapsedFolders: s.collapsedFolders,
    pinnedRefPath: s.pinnedRefPath,
    pinnedRefVisible: s.pinnedRefVisible,
    pinnedRefWidth: s.pinnedRefWidth,
    panelWidths: s.panelWidths,
    pinnedRefMode: s.pinnedRefMode,
    quickNoteDateTitle: s.quickNoteDateTitle,
    quickNoteTitlePrefix: s.quickNoteTitlePrefix,
    wordWrap: s.wordWrap,
    cursorBlink: s.cursorBlink,
    previewSmoothScroll: s.previewSmoothScroll,
    editorMaxWidth: s.editorMaxWidth,
    pdfEmbedInEditMode: s.pdfEmbedInEditMode,
    pinnedRefKind: s.pinnedRefKind,
    noteRefs: s.noteRefs,
    contentAlign: s.contentAlign,
    noteCoverPlacement: s.noteCoverPlacement,
    tagsCollapsed: s.tagsCollapsed,
    nestedTags: s.nestedTags,
    workflowsEnabled: s.workflowsEnabled,
    workflowEventTriggers: s.workflowEventTriggers,
    atlasEnabled: s.atlasEnabled,
    oneLineEnabled: s.oneLineEnabled,
    hiddenWorkflowPresets: s.hiddenWorkflowPresets,
    collapsedTagNodes: s.collapsedTagNodes,
    autoCalendarPanel: s.autoCalendarPanel,
    calendarWeekStart: s.calendarWeekStart,
    calendarShowWeekNumbers: s.calendarShowWeekNumbers,
    tasksViewMode: s.tasksViewMode,
    showArchivedTasks: s.showArchivedTasks,
    kanbanGroupBy: s.kanbanGroupBy,
    kanbanCardSort: s.kanbanCardSort,
    hideEmptyTasks: s.hideEmptyTasks,
    taskReminders: s.taskReminders,
    taskReminderTime: s.taskReminderTime,
    kanbanWipLimits: s.kanbanWipLimits,
    kanbanColumnColors: s.kanbanColumnColors,
    kanbanLanes: s.kanbanLanes,
    kanbanCollapsedLanes: s.kanbanCollapsedLanes,
    tasksListOrder: s.tasksListOrder,
    timelineRange: s.timelineRange,
    gallerySort: s.gallerySort,
    galleryIncludeSubfolders: s.galleryIncludeSubfolders,
    kanbanColumnTitles: s.kanbanColumnTitles,
    kanbanColumnOrder: s.kanbanColumnOrder,
    kanbanCardOrder: s.kanbanCardOrder,
    kanbanStatuses: s.kanbanStatuses,
    kanbanFolderRoot: s.kanbanFolderRoot,
    hasCompletedOnboarding: s.hasCompletedOnboarding,
    lastSeenWhatsNewVersion: s.lastSeenWhatsNewVersion
  }
}

export type View =
  | {
      kind: 'folder'
      folder: NoteFolder
      /**
       * Subfolder path relative to the top-level folder, POSIX-style.
       * Empty = the top-level itself. Examples: "", "Work",
       * "Work/Research".
       */
      subpath: string
    }
  | { kind: 'assets' }

export interface WorkspaceSnapshot {
  sidebarWidth?: number
  noteListWidth?: number
  panelWidths?: PanelWidths
  paneLayout: PaneLayout
  activePaneId: string
  view: View
  sidebarOpen: boolean
  noteListOpen: boolean
  selectedTags: string[]
  /** Per-note panels, by pane id then note path, so a note comes back after a
   *  restart with the panels it was left with. Optional: snapshots written
   *  before 2.52 do not have it. (#794) */
  panePanels?: PanePanelsSnapshot
  /** Epoch ms of the last write — drives newest-wins when the synced file and
   *  the local cache disagree (e.g. after working in this vault on another
   *  machine). (#292) */
  savedAt?: number
}

interface ZenRestoreState {
  sidebarOpen: boolean
  noteListOpen: boolean
  pinnedRefVisible: boolean
}

function loadWorkspaceSnapshots(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(WORKSPACE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function writeWorkspaceSnapshotToCache(root: string, snapshot: unknown): void {
  try {
    const allSnapshots = loadWorkspaceSnapshots()
    allSnapshots[root] = snapshot
    localStorage.setItem(WORKSPACE_KEY, JSON.stringify(allSnapshots))
  } catch {
    /* ignore */
  }
}

let workspaceFileWriteTimer: ReturnType<typeof setTimeout> | null = null

function saveWorkspaceSnapshot(root: string, snapshot: WorkspaceSnapshot): void {
  const stamped: WorkspaceSnapshot = { ...snapshot, savedAt: Date.now() }
  // localStorage stays the fast, synchronous local cache.
  writeWorkspaceSnapshotToCache(root, stamped)
  // Mirror to <vault>/.zennotes/workspace.json (debounced) so the workspace
  // syncs with the vault across machines. The IPC targets the CURRENT window's
  // vault, so drop the write if the vault changed during the debounce. (#292)
  if (workspaceFileWriteTimer) clearTimeout(workspaceFileWriteTimer)
  workspaceFileWriteTimer = setTimeout(() => {
    workspaceFileWriteTimer = null
    if (useStore.getState().vault?.root !== root) return
    try {
      void window.zen?.writeWorkspaceState?.(JSON.stringify(stamped))
    } catch {
      /* ignore */
    }
  }, WORKSPACE_FILE_DEBOUNCE_MS)
}

function loadWorkspaceSnapshot(root: string): unknown {
  return loadWorkspaceSnapshots()[root] ?? null
}

/** Pick the freshest workspace snapshot between the local cache and the synced
 *  file (newest-wins by `savedAt`), refreshing the cache when the file wins. The
 *  file IPC targets the current window's vault, which matches `root` at restore
 *  time. (#292) */
async function loadBestWorkspaceSnapshot(root: string): Promise<unknown> {
  const local = loadWorkspaceSnapshot(root) as { savedAt?: unknown } | null
  let fileSnap: { savedAt?: unknown } | null = null
  try {
    const raw = await window.zen?.readWorkspaceState?.()
    if (raw) {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object') fileSnap = parsed as { savedAt?: unknown }
    }
  } catch {
    /* ignore — fall back to the local cache */
  }
  if (!fileSnap) return local
  const fileAt = typeof fileSnap.savedAt === 'number' ? fileSnap.savedAt : 0
  const localAt = local && typeof local.savedAt === 'number' ? local.savedAt : -1
  if (fileAt >= localAt) {
    writeWorkspaceSnapshotToCache(root, fileSnap)
    return fileSnap
  }
  return local
}

function normalizeWorkspaceView(raw: unknown): View {
  if (!raw || typeof raw !== 'object') {
    return { kind: 'folder', folder: 'inbox', subpath: '' }
  }
  const view = raw as Record<string, unknown>
  if (view.kind === 'assets') return { kind: 'assets' }
  if (
    view.kind === 'folder' &&
    (view.folder === 'inbox' ||
      view.folder === 'quick' ||
      view.folder === 'archive' ||
      view.folder === 'trash') &&
    typeof view.subpath === 'string'
  ) {
    return { kind: 'folder', folder: view.folder, subpath: view.subpath }
  }
  return { kind: 'folder', folder: 'inbox', subpath: '' }
}

function normalizeWorkspaceTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const tags: string[] = []
  for (const value of raw) {
    if (typeof value !== 'string' || seen.has(value)) continue
    seen.add(value)
    tags.push(value)
  }
  return tags
}

function normalizeWorkspaceSizes(raw: unknown, length: number): number[] {
  if (!Array.isArray(raw) || raw.length !== length) {
    return Array.from({ length }, () => 1 / length)
  }
  const sizes = raw
    .map((value) =>
      typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
    )
    .filter((value) => value > 0)
  if (sizes.length !== length) {
    return Array.from({ length }, () => 1 / length)
  }
  const total = sizes.reduce((sum, value) => sum + value, 0)
  if (total <= 0) return Array.from({ length }, () => 1 / length)
  return sizes.map((value) => value / total)
}

/** Shape-checks a saved pane layout without consulting the notes index: the
 *  snapshot is restored before the vault listing exists (#564). Tabs whose
 *  notes are gone survive this pass and are pruned later, by the eager
 *  restore read for active tabs and by `refreshNotes` once the index lands. */
function sanitizeWorkspaceLayout(raw: unknown): PaneLayout {
  const usedIds = new Set<string>()

  const nextId = (rawId: unknown): string => {
    if (typeof rawId === 'string' && rawId && !usedIds.has(rawId)) {
      usedIds.add(rawId)
      return rawId
    }
    let fresh = nextPaneId()
    while (usedIds.has(fresh)) fresh = nextPaneId()
    usedIds.add(fresh)
    return fresh
  }

  const sanitizePath = (value: unknown): string | null => {
    if (typeof value !== 'string' || !value) return null
    return value
  }

  const visit = (value: unknown): PaneLayout | null => {
    if (!value || typeof value !== 'object') return null
    const node = value as Record<string, unknown>

    if (node.kind === 'leaf') {
      const seenTabs = new Set<string>()
      const tabs: string[] = []
      const rawTabs = Array.isArray(node.tabs) ? node.tabs : []
      for (const rawTab of rawTabs) {
        const tab = sanitizePath(rawTab)
        if (!tab || seenTabs.has(tab)) continue
        seenTabs.add(tab)
        tabs.push(tab)
      }

      const pinnedSeen = new Set<string>()
      const pinnedTabs: string[] = []
      const rawPinnedTabs = Array.isArray(node.pinnedTabs) ? node.pinnedTabs : []
      for (const rawPinnedTab of rawPinnedTabs) {
        const tab = sanitizePath(rawPinnedTab)
        if (!tab || !seenTabs.has(tab) || pinnedSeen.has(tab)) continue
        pinnedSeen.add(tab)
        pinnedTabs.push(tab)
      }

      const orderedTabs = [...pinnedTabs, ...tabs.filter((tab) => !pinnedSeen.has(tab))]
      if (orderedTabs.length === 0) return null

      const activeCandidate = sanitizePath(node.activeTab)
      const activeTab =
        activeCandidate && orderedTabs.includes(activeCandidate)
          ? activeCandidate
          : orderedTabs[0]

      return {
        kind: 'leaf',
        id: nextId(node.id),
        tabs: orderedTabs,
        pinnedTabs,
        activeTab
      }
    }

    if (node.kind === 'split') {
      const rawChildren = Array.isArray(node.children) ? node.children : []
      const children = rawChildren.flatMap((child) => {
        const next = visit(child)
        return next ? [next] : []
      })
      if (children.length === 0) return null
      if (children.length === 1) return children[0]

      return {
        kind: 'split',
        id: nextId(node.id),
        direction: node.direction === 'column' ? 'column' : 'row',
        children,
        sizes: normalizeWorkspaceSizes(node.sizes, children.length)
      }
    }

    return null
  }

  return visit(raw) ?? makeLeaf()
}

/** True if any pane currently has the virtual Tasks tab open. The Tasks
 *  panel lives as a tab in the pane layout, so this is how callers detect
 *  "user is on the Tasks view" (there's no `view.kind === 'tasks'`). */
export function isTasksViewActive(state: {
  paneLayout: PaneLayout
  activePaneId: string
}): boolean {
  const leaf = findLeaf(state.paneLayout, state.activePaneId)
  return leaf?.activeTab === TASKS_TAB_PATH
}

/** True when the active pane is showing the Workflows canvas. Mirrors
 *  `isTasksViewActive`; the sidebar row uses it for its selected state. */
export function isWorkflowsViewActive(state: {
  paneLayout: PaneLayout
  activePaneId: string
}): boolean {
  const leaf = findLeaf(state.paneLayout, state.activePaneId)
  return leaf?.activeTab === WORKFLOWS_TAB_PATH
}

/** True when the active pane is showing the Atlas map. Mirrors
 *  `isTasksViewActive`; the sidebar row uses it for its selected state. */
export function isAtlasViewActive(state: {
  paneLayout: PaneLayout
  activePaneId: string
}): boolean {
  const leaf = findLeaf(state.paneLayout, state.activePaneId)
  return leaf?.activeTab === ATLAS_TAB_PATH
}

/** True when the active pane is showing One line a day. */
export function isOneLineViewActive(state: {
  paneLayout: PaneLayout
  activePaneId: string
}): boolean {
  const leaf = findLeaf(state.paneLayout, state.activePaneId)
  return leaf?.activeTab === ONE_LINE_TAB_PATH
}

function hasTasksViewOpen(state: { paneLayout: PaneLayout }): boolean {
  return allLeaves(state.paneLayout).some((leaf) => leaf.tabs.includes(TASKS_TAB_PATH))
}

/** True when a surface backed by `vaultTasks` is on screen and therefore needs
 *  the shared task cache kept fresh on note edits. Tasks tabs are in the pane
 *  tree; Home, the calendar and the Timeline expose DOM markers. */
function tasksSurfaceVisible(state: { paneLayout: PaneLayout }): boolean {
  if (hasTasksViewOpen(state)) return true
  return (
    typeof document !== 'undefined' &&
    document.querySelector('[data-calendar-panel], [data-timeline-panel], [data-home-nav]') !== null
  )
}

/** True when task reminders are on and the host shows them. The reminder
 *  schedule is computed from `vaultTasks`, so a task another program writes
 *  has to reach the index whatever is on screen, or its reminder waits for
 *  someone to open Tasks (#1065). The web client has no reminder host and
 *  keeps the surface-only rule. */
export function remindersNeedTaskIndex(state: {
  vault: VaultInfo | null
  taskReminders: boolean
}): boolean {
  return (
    state.vault != null &&
    state.taskReminders &&
    typeof window !== 'undefined' &&
    typeof window.zen?.setTaskReminders === 'function'
  )
}

/** True when something reads the shared task cache and a full reload of it is
 *  worth doing: a task surface on screen, or reminders over an index that has
 *  been loaded (the reminder reporter loads it the first time). */
function taskIndexWanted(state: {
  paneLayout: PaneLayout
  vault: VaultInfo | null
  taskReminders: boolean
  vaultTasks: VaultTask[]
}): boolean {
  return (
    tasksSurfaceVisible(state) || (remindersNeedTaskIndex(state) && state.vaultTasks.length > 0)
  )
}

/** True when the active pane's active tab is the vault-wide Tags view. */
export function isTagsViewActive(state: {
  paneLayout: PaneLayout
  activePaneId: string
}): boolean {
  const leaf = findLeaf(state.paneLayout, state.activePaneId)
  return leaf?.activeTab === TAGS_TAB_PATH
}

/** True when the active pane's active tab is the built-in Help view. */
export function isHelpViewActive(state: {
  paneLayout: PaneLayout
  activePaneId: string
}): boolean {
  const leaf = findLeaf(state.paneLayout, state.activePaneId)
  return leaf?.activeTab === HELP_TAB_PATH
}

/** True when the active pane's active tab is the built-in Trash view. */
export function isTrashViewActive(state: {
  paneLayout: PaneLayout
  activePaneId: string
}): boolean {
  const leaf = findLeaf(state.paneLayout, state.activePaneId)
  return leaf?.activeTab === TRASH_TAB_PATH
}

/** True when the active pane's active tab is the built-in Archive view. */
export function isArchiveViewActive(state: {
  paneLayout: PaneLayout
  activePaneId: string
}): boolean {
  const leaf = findLeaf(state.paneLayout, state.activePaneId)
  return leaf?.activeTab === ARCHIVE_TAB_PATH
}

/** True when the active pane's active tab is the Unresolved Links view. */
export function isUnresolvedLinksViewActive(state: {
  paneLayout: PaneLayout
  activePaneId: string
}): boolean {
  const leaf = findLeaf(state.paneLayout, state.activePaneId)
  return leaf?.activeTab === UNRESOLVED_LINKS_TAB_PATH
}

/** True when the active pane's active tab is a folder's Gallery. */
export function isGalleryViewActive(state: {
  paneLayout: PaneLayout
  activePaneId: string
}): boolean {
  const leaf = findLeaf(state.paneLayout, state.activePaneId)
  return isGalleryTabPath(leaf?.activeTab)
}

/** True when the active pane's active tab is the built-in Assets view. */
export function isAssetsViewActive(state: {
  paneLayout: PaneLayout
  activePaneId: string
}): boolean {
  const leaf = findLeaf(state.paneLayout, state.activePaneId)
  return leaf?.activeTab === ASSETS_VIEW_TAB_PATH
}

/** True when the active pane's active tab is the built-in Quick Notes view. */
export function isQuickNotesViewActive(state: {
  paneLayout: PaneLayout
  activePaneId: string
}): boolean {
  const leaf = findLeaf(state.paneLayout, state.activePaneId)
  return leaf?.activeTab === QUICK_NOTES_TAB_PATH
}

interface Store {
  vault: VaultInfo | null
  workspaceMode: WorkspaceMode
  remoteWorkspaceInfo: RemoteWorkspaceInfo | null
  remoteWorkspaceProfiles: RemoteWorkspaceProfile[]
  localVaults: LocalVaultEntry[]
  workspaceSetupError: string | null
  vaultSettings: VaultSettings
  /** Vault is in `inbox` mode but its root holds notes only `root` mode shows. */
  rootContentHiddenByInboxMode: boolean
  /** The user dismissed the vault-root notice for the current vault (#216). */
  rootContentBannerDismissed: boolean
  notes: NoteMeta[]
  /** Bodies of the vault's Typst preamble notes, loaded when the tag-preamble
   *  setting is on. Empty otherwise, so the feature costs nothing when off. */
  typstPreambleNotes: TypstPreambleNote[]
  folders: FolderEntry[]
  assetFiles: AssetMeta[]
  /** True once `refreshAssets` has read the open vault's files into
   *  `assetFiles`, so an empty list means a vault with no files rather than
   *  one not listed yet. Only that listing may call an embedded file missing:
   *  the share viewer and PDF export seed `assetFiles` themselves and leave
   *  this false. */
  assetFilesListed: boolean
  assetUndoStack: AssetUndoEntry[]
  hasAssetsDir: boolean
  view: View
  selectedPath: string | null
  activeNote: NoteContent | null
  activeDirty: boolean
  noteBackstack: NoteJumpLocation[]
  noteForwardstack: NoteJumpLocation[]
  pendingJumpLocation: NoteJumpLocation | null
  /** Notes still loading the full content. */
  loadingNote: boolean
  searchOpen: boolean
  vaultTextSearchOpen: boolean
  vaultTextSearchDocked: boolean
  vaultTextSearchSeed: string
  savedPlacesOpen: boolean
  /** The floating list of every tag (components/TagsPanel.tsx). */
  tagsPanelOpen: boolean
  /** What it hangs from; null finds the sidebar's Tags icon. */
  tagsPanelAnchor: { left: number; top: number; bottom: number } | null
  commandPaletteOpen: boolean
  commandPaletteInitialMode: CommandPaletteInitialMode
  bufferPaletteOpen: boolean
  outlinePaletteOpen: boolean
  templatePaletteOpen: boolean
  /** "Embed existing drawing" picker visibility. */
  embedDrawingPaletteOpen: boolean
  /** The Import window and what it's showing. A run lives in main and outlasts it. */
  importDialog: 'choose' | 'notion' | 'obsidian' | 'logseq' | null
  /** Where the last import this session landed, for onboarding to say so. */
  lastImportFolder: string | null
  /** The note the cover picker is open for, or null while it is closed. */
  noteCoverPickerPath: string | null
  /** The tab and search the picker opens on (`:cover unsplash fog`, Space l u);
   *  null for the Covers tab with an empty field. */
  noteCoverPickerStart: { tab: 'covers' | 'unsplash'; query: string } | null
  /** A cover in reposition mode. `owner` is the on-screen copy that took the
   *  request; null until one does (the palette asks for "the" cover). */
  noteCoverReposition: { path: string; owner: string | null } | null
  /** Bumped whenever an Excalidraw drawing changes on disk so embed widgets
   *  and preview components invalidate their cached PNG and re-render. */
  excalidrawPreviewVersion: number
  /** 'create' makes a new note from the picked template; 'insert' renders it
   *  into the active note instead. */
  templatePaletteMode: 'create' | 'insert'
  /** When set, the template picker creates in this folder (set by right-click);
   *  null means prompt the user for a destination. */
  templatePaletteTarget: { folder: NoteFolder; subpath: string } | null
  /** Every template the user has (built-ins are constants): the files in
   *  `.zennotes/templates/` first, then the notes in the vault's template
   *  folder (#1024). What every picker merges with the built-ins. */
  customTemplates: NoteTemplate[]
  /** The `.zennotes/templates/` half of `customTemplates`. */
  storedTemplates: NoteTemplate[]
  /** The template-folder half of `customTemplates` (#1024). */
  folderTemplates: NoteTemplate[]
  /**
   * The vault's workflows, summarized for surfaces outside the workflows view.
   * The command palette builds its Run entries from this synchronously, which
   * is why it is store state rather than a fetch when the palette opens.
   */
  workflowIndex: WorkflowIndexEntry[]
  query: string
  initialized: boolean
  workspaceRestored: boolean
  workspaceTransitioning: boolean
  sidebarOpen: boolean
  noteListOpen: boolean
  zenMode: boolean
  zenRestoreState: ZenRestoreState | null
  vimMode: boolean
  /** Key sequence that exits insert mode (maps to <Esc>), e.g. "jk". Persisted. */
  vimInsertEscape: string
  /** Keys the app ignores entirely (#732): a remapper's tap-hold no-op, by DOM key or code. */
  ignoredKeys: string[]
  externalApplicationSchemes: string[]
  /** When true, Vim yank/delete/change also copy to the system clipboard. Persisted. */
  vimYankToClipboard: boolean
  vimBlockImeInNormalMode: boolean
  /** Display-row or logical-line semantics for $, I, A and dependent operators. */
  vimWrappedLineMotions: VimWrappedLineMotionMode
  keymapOverrides: KeymapOverrides
  commandKeymaps: CommandKeymaps
  /** Enabled CSS overrides, keyed by filename. Persisted to config [overrides]. */
  enabledOverrides: Record<string, string>
  /** Visual color tweaks (token slug → color). Persisted to config [tweaks]. */
  themeTweaks: Record<string, string>
  whichKeyHints: boolean
  whichKeyHintMode: WhichKeyHintMode
  whichKeyHintTimeoutMs: number
  vaultTextSearchBackend: VaultTextSearchBackendPreference
  ripgrepBinaryPath: string | null
  fzfBinaryPath: string | null
  searchTaggedBlocks: boolean
  livePreview: boolean
  showHeadingLevelLabels: boolean
  colorHeadings: boolean
  indentSections: boolean
  sectionIndentWidth: number
  headingStyles: Record<string, string>
  listIndentGuides: boolean
  linkPopoverOnHover: boolean
  renderTablesInLivePreview: boolean
  detectCodeLanguages: boolean
  completedTaskStyle: CompletedTaskStyle
  mathRenderer: MathRenderer
  typstTagPreambles: boolean
  harperEnabled: boolean
  harperDialect: HarperDialect
  harperLintConfig: HarperLintConfig
  looseMathDelimiters: boolean
  keepViewModeAcrossNotes: boolean
  /** One sticky set of right-hand panels per pane (on, the default) or one per
   *  note (off). Persisted. (#794) */
  keepPanelsAcrossNotes: boolean
  /** Undo history is also kept between launches (Vim's `undofile`). Off by
   *  default, desktop only. Persisted. (#793) */
  persistUndoHistory: boolean
  /** The mode a note opens in before it has a remembered one. Persisted. (#543) */
  defaultPaneMode: PaneMode
  /** Renaming a note rewrites its leading `# Heading` to match. Persisted. (#455) */
  syncTitleHeadingOnRename: boolean
  /** Record assistant edits made through MCP for review. Persisted (portable). */
  reviewAgentEdits: boolean
  /** Send the anonymous install/update count (desktop). Persisted (portable). */
  usageCount: boolean
  /** Auto-close markdown delimiters while typing. Persisted. */
  markdownSnippets: boolean
  textReplacementsEnabled: boolean
  textReplacements: TextReplacements
  savedTaskFilters: SavedTaskFilters
  /** Auto-insert matching `[]`, `()`, and `{}` delimiters while typing. Persisted. */
  autoPairs: boolean
  /** Also auto-insert matching quotes outside Markdown code spans and blocks. Persisted. */
  autoPairQuotesInProse: boolean
  hideBuiltinTemplates: boolean
  tabsEnabled: boolean
  wrapTabs: boolean
  settingsOpen: boolean
  /** Chapter index of the guided Workflows tutorial, or null when it is not
   *  running. Session-only on purpose: the tutorial re-seeds (and first
   *  cleans) its practice material on every start, so resuming a half-done
   *  one after a restart would point at files that were never re-created.
   *  Cleared on every vault switch with the rest of the per-vault slices: the
   *  practice notes it is talking about live in the vault it started in. */
  workflowTutorialStep: number | null
  /** The most recent workflow run applied in this vault, receipt and undo
   *  state included. Lives HERE rather than in the view for two reasons:
   *  leaving the view and coming back must not cost the Undo (the receipt
   *  toast expires in seconds, and a run someone can no longer take back
   *  because they glanced at a note is a broken promise), and a run started
   *  from the palette has to replace the one the view is showing rather than
   *  leave two receipts for one workflow. Session-only, and per-vault: a run
   *  id means nothing to another vault's journal, so every vault switch
   *  clears it rather than offering an Undo that fails. The run-history UI is
   *  the durable version of this, later. */
  workflowRunRecord: WorkflowRunRecord | null
  themeId: string
  themeFamily: ThemeFamily
  themeMode: ThemeMode
  editorFontSize: number
  mathFontScale: number
  editorLineHeight: number
  editorTabSize: number
  editorScrollOff: number
  timeFormat: TimeFormat
  previewMaxWidth: number
  lineNumberMode: LineNumberMode
  lineNumberPosition: LineNumberPosition
  viewSettingsScope: 'global' | 'vault'
  pdfExportUseTheme: boolean
  pdfExportFontSize: number
  interfaceFont: string | null
  textFont: string | null
  monoFont: string | null
  systemFolderLabels: SystemFolderLabels
  sidebarWidth: number
  noteListWidth: number
  noteSortOrder: NoteSortOrder
  assetSortOrder: AssetSortOrder
  groupByKind: boolean
  autoReveal: boolean
  unifiedSidebar: boolean
  interfaceStyle: InterfaceStyle
  darkSidebar: boolean
  showWindowTitleBar: boolean
  showStatusBar: boolean
  noteToolsPinned: boolean
  sidePanelTab: SidePanelId | null
  pinnedSidePanel: SidePanelId | null
  hiddenNoteToolbarButtons: NoteToolbarButton[]
  showSidebarChevrons: boolean
  showQuickAccess: boolean
  showHomeGreeting: boolean
  /** Manual (drag-to-reorder) note order for `noteSortOrder: 'manual'`, keyed
   *  by parent directory → ordered note paths. Persisted per vault (#224). */
  manualNoteOrder: ManualNoteOrder
  /** Sidebar tree collapsed-folder keys. Kept in the store so the
   *  state survives Sidebar unmount/mount (e.g. toggling the sidebar). */
  collapsedFolders: string[]

  /** Pinned reference pane — an always-visible side panel that shows a
   *  single companion note while the user works in the main editor. */
  pinnedRefPath: string | null
  /** URL hash fragment for the pinned asset (e.g. "#page=12") — passed
   *  through to the iframe so the PDF viewer opens at the right page. */
  pinnedRefFragment: string | null
  pinnedRefVisible: boolean
  pinnedRefWidth: number
  panelWidths: PanelWidths
  pinnedRefMode: 'edit' | 'preview'

  /** Auto-title new Quick Notes to today's date instead of the
   *  default "Quick Note <ts>" pattern. */
  quickNoteDateTitle: boolean
  /** Prefix used when generating new Quick Note titles. `null` is a
   *  cleared field: no prefix, a bare timestamp or date (#1008). */
  quickNoteTitlePrefix: string | null

  /** Whether long lines wrap or scroll horizontally in the editor. */
  wordWrap: boolean

  /** When false the editor caret and the Vim block cursor stay solid
   *  instead of blinking. */
  cursorBlink: boolean

  /** Animate Ctrl+D / Ctrl+U half-page jumps in preview mode. Off
   *  gives an instant snap, which Vim muscle memory prefers. */
  previewSmoothScroll: boolean

  /** Max content width inside the editor, in px. Caps and centers the
   *  text so wide windows don't make every line stretch edge-to-edge. */
  editorMaxWidth: number

  /** How embedded PDFs render in the editor's live preview (edit mode):
   *  'compact' shows the same card the reference pane uses, 'full'
   *  inlines the actual PDF iframe. Preview mode always shows the full
   *  iframe unless the PDF is the pinned reference. */
  pdfEmbedInEditMode: 'compact' | 'full'

  /** Whether the pinned reference is a markdown note (default) or
   *  some other asset (PDF, audio, etc.) shown via iframe. */
  pinnedRefKind: 'note' | 'asset'

  /** Per-note reference pins. Active note's entry overrides the
   *  global pinnedRefPath while that note is open. */
  noteRefs: Record<string, { path: string; kind: 'note' | 'asset'; fragment?: string | null }>

  /** Center the editor + preview content (with the width cap) or
   *  left-align it to the pane edge. */
  contentAlign: 'center' | 'left'
  /** Where a note's cover image sits (Settings, Editor). */
  noteCoverPlacement: NoteCoverPlacement

  /** Sidebar Tags section collapsed — hides the pill rail but keeps
   *  the section header visible as a toggle. Persisted. */
  tagsCollapsed: boolean
  /** Render `/`-separated tags as a collapsible tree (sidebar + Tags view).
   *  Persisted. (#439) */
  nestedTags: boolean
  /** Master switch for the Workflows feature. Persisted. Off hides the sidebar
   *  row, the `view.workflows` command, and the leader binding, so the canvas
   *  has no way in at all. */
  workflowsEnabled: boolean
  /** Whether active workflows whose `trigger:` names an event run on their
   *  own for the edits made in this app. Kept apart from the master switch so
   *  the canvas and manual runs can stay while nothing fires by itself. */
  workflowEventTriggers: boolean
  atlasEnabled: boolean
  oneLineEnabled: boolean
  /** Built-in recipes hidden from the New-workflow gallery, by preset id.
   *  Persisted (portable). Hiding is per taste, not per vault. */
  hiddenWorkflowPresets: string[]
  /** Full paths of collapsed nodes in the nested-tag tree. Persisted. */
  collapsedTagNodes: string[]
  /** Auto-show the calendar panel when the active note is a daily or
   *  weekly note. Persisted. */
  autoCalendarPanel: boolean
  /** Which weekday the calendar grid starts on. Persisted. */
  calendarWeekStart: CalendarWeekStart
  /** Show the ISO week-number column in the calendar. Persisted. */
  calendarShowWeekNumbers: boolean

  /** Vault-wide Tasks view state. Populated lazily when a task view opens, or
   *  by the reminder reporter when reminders are on, and kept incrementally
   *  fresh via the watcher while either needs it. */
  vaultTasks: VaultTask[]

  /** User themes parsed from ~/.config/zennotes/themes. Loaded + watched by
   *  `initCustomThemes`; the CSS is injected as it changes. */
  customThemes: CustomTheme[]
  /** User-installed TextMate grammars and a revision used to refresh previews. */
  customCodeLanguages: CustomCodeLanguage[]
  customCodeLanguagesRevision: number
  /** User CSS overrides parsed from ~/.config/zennotes/overrides. Loaded + watched
   *  by `initOverrides`; enabled ones are injected on top of the active theme. */
  overrides: Override[]
  /** Toggle a override on/off (persists to the config [overrides] table). */
  setOverrideEnabled(name: string, on: boolean): void
  /** Set or clear a visual color tweak (slug → color; null clears it). Persisted. */
  setThemeTweak(slug: string, value: string | null): void
  /** Clear all visual color tweaks. */
  resetThemeTweaks(): void
  tasksLoading: boolean
  tasksFilter: string
  taskCursorIndex: number
  /** Which sub-view is active inside the Tasks tab. */
  tasksViewMode: TasksViewMode
  /** Keep tasks from archived notes on the Tasks surfaces (off by default). */
  showArchivedTasks: boolean
  /** Column source for the Tasks Kanban view. */
  kanbanGroupBy: KanbanGroupBy
  /** Cards in each Kanban column by hand-placed order or by due date. (#889) */
  kanbanCardSort: KanbanCardSort
  /** Tasks with no text stay off the Tasks views, the Calendar and Timeline
   *  panels and Home. (#1026) */
  hideEmptyTasks: boolean
  /** Task reminders on (#1036). */
  taskReminders: boolean
  /** `HH:MM` for reminders that name a day but no time (#1036). */
  taskReminderTime: string
  /** Per-column Kanban WIP limits, keyed `${groupBy}:${columnId}`. (#1025) */
  kanbanWipLimits: Record<string, number>
  /** Per-column Kanban colours, keyed `${groupBy}:${columnId}`. (#1037) */
  kanbanColumnColors: Record<string, KanbanColumnColor>
  /** The field that splits the board into lanes, or 'none'. (#1027) */
  kanbanLanes: KanbanLaneBy
  /** Collapsed lanes per board and lane field. (#1027) */
  kanbanCollapsedLanes: Record<string, string[]>
  /** Tasks list groups in note order or by priority. (#989) */
  tasksListOrder: TasksListOrder
  /** How far ahead the Timeline panel reaches: two weeks, a month, or every
   *  dated task. Portable (`timeline_range` under [view]). (#1007) */
  timelineRange: TimelineRange
  /** The Gallery's card order, shared by every Gallery tab. Portable. */
  gallerySort: GallerySort
  /** Whether a Gallery reaches into its folder's subfolders. Portable. */
  galleryIncludeSubfolders: boolean
  /** The Timeline panel's filter, in the Tasks filter syntax. Session state:
   *  shared by every pane's Timeline, cleared on restart. (#1007) */
  timelineFilter: string
  /** Display-only column title overrides for the Tasks Kanban view. */
  kanbanColumnTitles: Record<string, string>
  /** Manual column arrangement per board (groupBy → ordered column ids). */
  kanbanColumnOrder: Record<string, string[]>
  /** Manual card arrangement inside columns (`groupBy:columnId` → ordered
   *  task identity keys). Persisted so a hand-prioritized column survives
   *  leaving the Kanban view. */
  kanbanCardOrder: Record<string, string[]>
  /** Ordered status ids for the custom-status Kanban board (config-driven). */
  kanbanStatuses: string[]
  kanbanFolderRoot: string
  /** True once the user has finished or skipped the first-run onboarding. */
  hasCompletedOnboarding: boolean
  lastSeenWhatsNewVersion: string | null
  whatsNewOpen: boolean
  /** What the What’s New window shows while it is open. */
  whatsNew: WhatsNewView | null
  /** ISO YYYY-MM-DD currently selected in the Calendar view. null = today. */
  tasksCalendarSelectedDate: string | null
  /** First-of-month anchor (ISO YYYY-MM-01) for the Calendar view's grid. */
  tasksCalendarMonthAnchor: string | null

  /** Hydrated CSV databases keyed by their vault-relative `.csv` path. */
  databases: Record<string, DatabaseDoc>
  /** In-flight load flags keyed by `.csv` path. */
  databasesDeletingRows: Record<string, boolean>
  databasesLoading: Record<string, boolean>
  /** Why the last load of a database failed, keyed by `.csv` path, until a
   *  load starts again: the open view shows it with Try again rather than
   *  retrying (and toasting) on every render. */
  databasesLoadError: Record<string, string>

  /** Tags currently selected in the Tags view. The view shows every non-
   *  trash note carrying *all* (or, in `any` mode, any) of these, depending on
   *  `tagMatchMode`. Cleared when the Tags tab closes. */
  selectedTags: string[]
  /** Whether multiple selected tags combine with AND (`all`, the default —
   *  narrows) or OR (`any` — widens). */
  tagMatchMode: TagMatchMode
  /** Text for the Tags view to put in its filter the next time it renders,
   *  then clear: how the Search notes palette hands over a "+N more" row with
   *  its free text still applied (#837). */
  tagViewFilterSeed: string | null

  /** Vim navigation: which panel is keyboard-focused. */
  focusedPanel: Panel | null
  sidebarCursorIndex: number
  /** Expanded group keys in the Daily/Weekly date-nav tree (ephemeral UI, not
   *  persisted). Kept in the store — not Sidebar-local — so the keyboard nav in
   *  VimNav can expand/collapse date groups like real folders. (#301) */
  dateNavExpanded: string[]
  /** Editor view mode (edit/split/preview) per pane, per note path. Ephemeral
   *  (not persisted): kept in the store so it survives EditorPane remounts and a
   *  split can inherit the source pane's mode instead of resetting to edit. (#321) */
  paneModes: Record<string, PaneModesByPath>
  /** Last view mode explicitly set in each pane, by pane id. Used only when
   *  `keepViewModeAcrossNotes` is on, so every note in the pane follows the
   *  pane's current mode instead of its own. Ephemeral, like `paneModes`. */
  paneStickyModes: Record<string, PaneMode>
  /** Right-hand panels per pane, per note path, read only while
   *  `keepPanelsAcrossNotes` is off. In the store for the same reasons as
   *  `paneModes`: it survives EditorPane remounts, follows a rename, and a
   *  split inherits it. Unlike `paneModes` it is also written to the workspace
   *  snapshot, so it outlives a restart. (#794) */
  panePanels: Record<string, PanePanelsByPath>
  /** The latest renames, moves and deletes, appended in the same update that
   *  rewrites the paths. An editor reads it to tell "my note has a new path"
   *  from "I am being shown a different note". See lib/path-rewrites. */
  recentPathRewrites: PathRewrite[]
  noteListCursorIndex: number
  connectionsCursorIndex: number
  /** Row cursor for the Outline panel, mirroring the connections cursor so
   *  pane navigation can restore where you were. (#477) */
  outlineCursorIndex: number
  connectionPreview: ConnectionPreviewState | null
  linkPopover: LinkPopoverState | null
  editorViewRef: EditorView | null
  editorCursorPosition: EditorCursorPosition | null
  /** Words in the active editor's selection; null while nothing is selected. */
  editorSelectionWords: number | null
  pendingTitleFocusPath: string | null

  /**
   * Recursive layout tree for the editor area. Always contains at
   * least one leaf pane. Each leaf holds its own tab list + active
   * tab; splits hold ordered children and flex-ratio sizes.
   */
  paneLayout: PaneLayout
  /** ID of the currently focused leaf pane. */
  activePaneId: string
  /** Loaded note contents, keyed by path. Shared across panes so the
   *  same note open in two panes stays in sync on edit. */
  noteContents: Record<string, NoteContent>
  /** Dirty flags keyed by path — a buffer with unsaved edits. */
  noteDirty: Record<string, boolean>
  /** Why the last save of a dirty note failed, keyed by path (#1108). Set
   *  while the buffer is the only copy of its edits: a remote server that
   *  went away, a disk that refused the write. Cleared by the save that
   *  finally lands, or when the buffer stops being dirty. */
  noteSaveErrors: Record<string, string>
  /** Comment sidecars keyed by note path. Loaded lazily per open note. */
  noteComments: Record<string, NoteComment[]>
  /** Notes an assistant edited through MCP that the user has not reviewed
   *  yet, keyed by note path (docs/ideas/agent-edit-review.md). Empty on
   *  hosts without `supportsAgentEditReview`. */
  agentEdits: Record<string, AgentEditSummary>
  activeCommentId: string | null
  closedTabStack: ClosedTabEntry[]

  setVault: (v: VaultInfo | null) => void
  /** Resolves true once the settings are on disk. A failed write is logged,
   *  not thrown, because most callers fire and forget; the Cloud settings
   *  prompt reads the flag so it does not discard the cloud's copy after a
   *  save that never happened. */
  setVaultSettings: (next: VaultSettings) => Promise<boolean>
  /**
   * Give the open vault a display name (#692), kept in its vault.json so it
   * travels with the folder; empty or whitespace goes back to the folder's
   * own name. Local vaults only: a temporary folder session writes nothing.
   * Resolves true once saved; the header, switcher and remembered-vaults
   * list follow without a reopen.
   */
  renameVault: (name: string | null) => Promise<boolean>
  /**
   * Toggle a favorite (a note path or a `folder:subpath` key) and persist it.
   * Favorites pin to the top of the sidebar.
   */
  toggleFavorite: (key: string) => Promise<void>
  /** Toggle favorite for the active editor note (Vim leader command). */
  toggleFavoriteActiveNote: () => Promise<void>
  /** @internal Replace the favorites list and persist (no note refresh). */
  applyFavorites: (nextFavorites: string[]) => Promise<void>
  /**
   * Toggle a folder on the vault's `tasks.excludedFolders` list (#458) and
   * rescan, so its checkboxes leave (or rejoin) every Tasks surface at once.
   * `relDir` is the folder's vault-relative on-disk path
   * (`vaultRelativeFolderPath` output, e.g. `inbox/Books`).
   */
  toggleTasksExcludedFolder: (relDir: string) => Promise<void>
  /**
   * Toggle a folder on the vault's Task folders list (`tasks.includedFolders`,
   * #962) and rescan. Once the list names folders, only the notes inside them
   * feed Tasks; the excluded list still applies within them.
   */
  toggleTasksIncludedFolder: (relDir: string) => Promise<void>
  /**
   * Point the vault at a different Typst preamble folder (#562). Empty or
   * invalid input restores the default (`typst`). Notes in the folder are
   * preambles AND are left out of the tag index, so this moves both at once;
   * the note list is refreshed because every note's tags may have changed.
   */
  setTypstPreambleFolder: (folder: string) => Promise<void>
  setNotes: (notes: NoteMeta[]) => void
  setView: (view: View) => void
  /** Open the Tasks panel as a tab in the active pane. If the tab is
   *  already open elsewhere it's focused; otherwise a fresh tab is added. */
  openTasksView: () => Promise<void>
  /** Close the Tasks tab in every pane that has it open. */
  closeTasksView: () => void
  /** Toggle a tag in the Tags view selection and ensure the Tags tab is
   *  open + focused. If `tag` is omitted, just opens the tab with the
   *  current selection. First open with a tag starts a fresh selection. */
  openTagView: (tag?: string) => Promise<void>
  openTagsPanel: (anchor?: { left: number; top: number; bottom: number }) => void
  closeTagsPanel: () => void
  /** Open the Tags view on exactly these tags, matching all of them, with
   *  `filter` in its filter box: the rest of a Search notes result, one
   *  keystroke away. */
  openTagViewFor: (tags: string[], filter?: string) => Promise<void>
  /** Open the Workflows canvas as a tab in the active pane. */
  openWorkflowsView: () => Promise<void>
  /** Open the Atlas map as a tab in the active pane. */
  openAtlasView: () => Promise<void>
  /** Open One line a day, on today, as a tab in the active pane. */
  openOneLineView: () => Promise<void>
  /** Lines typed and not written yet. Here, not in the page, so leaving the page
   *  or losing the server does not lose them. */
  oneLineDrafts: Record<string, OneLineDraft>
  /** The last line written, for a page that is showing that day. */
  oneLineWritten: { iso: string; text: string; time: string | null; place?: string } | null
  /** Keep what is being typed for a day of the open vault. `was` is the line it
   *  is typed over. */
  draftOneLine: (
    iso: string,
    typed: Pick<OneLineDraft, 'text' | 'time' | 'place'>,
    was: string
  ) => void
  /** Write the drafts, one save at a time. The ones that fail are tried again. */
  saveOneLines: () => Promise<void>
  /** Store a day's line in its year note, creating the note on the first one.
   *  `previous` is the line the writer was looking at; `stamp` says when and where
   *  it was written (see `setOneLine`). Resolves to what the
   *  note now holds for that day, or null when it could not be written. */
  writeOneLine: (
    iso: string,
    text: string,
    previous: string,
    stamp?: Partial<OneLineStamp>
  ) => Promise<string | null>
  /** Call the journal something else, its folder of year notes with it. Null
   *  goes back to `One line a day`. Resolves to why it could not, or null. */
  renameOneLine: (name: string | null) => Promise<string | null>
  /** Open a folder's Gallery (its notes as cards, led by their covers) as a
   *  tab in the active pane. */
  openFolderGallery: (folder: NoteFolder, subpath: string) => Promise<void>
  /** Close the Tags tab in every pane and clear the selection. */
  closeTagView: () => void
  /** Open the built-in Help tab in the active pane. */
  openHelpView: () => Promise<void>
  /** Open the built-in Quick Notes tab in the active pane. */
  openQuickNotesView: () => Promise<void>
  /** Open the built-in Archive tab in the active pane. */
  openArchiveView: () => Promise<void>
  openAssetsView: () => Promise<void>
  /** Open the built-in Unresolved Links view in the active pane. */
  openUnresolvedLinksView: () => Promise<void>
  /** Open the built-in Trash tab in the active pane. */
  openTrashView: () => Promise<void>
  /** Read a CSV database (CSV + sidecar) into `databases` if not already loaded. */
  /** Resolves 'missing' when there is no file at that path to load. */
  loadDatabase: (csvPath: string) => Promise<'missing' | undefined>
  /** Load a database and open it as a tab in the active pane. */
  openDatabase: (csvPath: string) => Promise<void>
  /** Create a new database under `folder`/`subpath` and open it: empty by
   *  default, or holding `options.seed` (a converted Markdown table, #832).
   *  `options.open: false` leaves the caller in place. Resolves to the created
   *  doc (its title may carry a collision suffix), or undefined when nothing
   *  was created or the workspace moved on meanwhile. */
  createDatabase: (
    folder: NoteFolder,
    subpath?: string,
    title?: string,
    isCurrent?: () => boolean,
    options?: CreateDatabaseOptions
  ) => Promise<DatabaseDoc | undefined>
  /** Create a database in the configured default databases location and open it. (#362) */
  newDatabase: () => Promise<void>
  /** Create a Kanban (a database that opens on its Board, with To do / Doing
   *  / Done columns) under `folder`/`subpath` and open it. (#1038) */
  createKanban: (folder: NoteFolder, subpath?: string, isCurrent?: () => boolean) => Promise<void>
  /** Create a Kanban where new databases go and open it. (#1038) */
  newKanban: () => Promise<void>
  /** Rename a database (its `.base` folder); rehomes the open grid tab. */
  renameDatabase: (csvPath: string, newTitle: string, isCurrent?: () => boolean) => Promise<void>
  /** Optimistically replace a database's rows and debounce-persist the CSV. */
  updateDatabaseRows: (csvPath: string, next: DatabaseDoc) => void
  /** Delete rows AND purge their record-page mappings from the sidecar (a plain
   *  row write only touches the CSV, so a stale UUID would otherwise linger in
   *  schema.json). When a deleted row has a linked page note, prompt whether to
   *  trash the note too or keep it as a standalone note. (#391) */
  /** `confirm` asks before any row goes, plain ones included; a row has no
   *  undo, so a key press passes it. Rows with a linked page are asked about
   *  their notes either way. */
  deleteDatabaseRows: (csvPath: string, rowIds: string[], options?: { confirm?: boolean }) => Promise<void>
  /** Optimistically replace a database's schema/views and debounce-persist sidecar + CSV. */
  updateDatabaseSchema: (csvPath: string, next: DatabaseDoc) => void
  /** Re-read a database from disk after an external change (skips our own write echoes). */
  syncDatabaseFromDisk: (csvPath: string) => Promise<void>
  /** Read a database another one is about to link to, without opening it. */
  loadLinkedDatabase: (csvPath: string) => Promise<DatabaseDoc | null>
  /** Drop a deleted database's cached doc and close its tab (no disk read). */
  forgetDatabase: (csvPath: string) => Promise<void>
  /** Open a record as a markdown "page" note (creating + linking it on first open). */
  openRecordPage: (csvPath: string, rowId: string) => Promise<void>
  /** Give every record of a database that has no page its page note, so each
   *  one is a note links can reach. Asks first; null when nothing ran. */
  createAllRecordPages: (
    csvPath: string
  ) => Promise<{ created: number; linked: number; existing: number; untitled: number } | null>
  /** Rename a record's linked page note to match its title (no-op if unlinked). */
  renameRecordPage: (csvPath: string, rowId: string) => Promise<void>
  /** Add or remove a tag from the Tags view selection without touching
   *  pane layout. No-op if the selection is already in that state. */
  toggleTagSelection: (tag: string) => void
  /** Replace the Tags view selection wholesale (used by `:tag a b c`). */
  setSelectedTags: (tags: string[]) => void
  /** Switch how multiple selected tags combine (AND vs OR). */
  setTagMatchMode: (mode: TagMatchMode) => void
  /** Force a full vault rescan for tasks. */
  refreshTasks: () => Promise<void>
  /** Rescan a single note's tasks and splice the result into `vaultTasks`. */
  rescanTasksForPath: (relPath: string) => Promise<void>
  /** Open the note containing `task` and place the cursor on that line. */
  openTaskAt: (task: VaultTask) => Promise<void>
  /** Flip a task's checkbox. Reuses `toggleTaskAtIndex` so the file round-
   *  trips exactly, whether or not the note is currently open.
   *  Resolves true when the note's text changed, see `TaskWritten`. */
  toggleTaskFromList: (task: VaultTask) => Promise<TaskWritten>
  /** Toggle a task's cancelled state (`[-]` inline, `status: cancelled` for a
   *  file-task). Cancelled = intentionally abandoned, distinct from done. (#450) */
  /** Skip one occurrence of a recurring task (#1036): the record is written
   *  cancelled and the next occurrence goes above it. */
  skipTaskOccurrence: (task: VaultTask) => Promise<void>
  cancelTaskFromList: (task: VaultTask) => Promise<TaskWritten>
  /** Toggle a task's in-progress state (`[/]` inline, `status: in-progress` for
   *  a file-task). Still open work: it keeps its place in Today rather than
   *  moving to a group of its own. (#512) */
  startTaskFromList: (task: VaultTask) => Promise<TaskWritten>
  /** Apply one or more structured mutations to the task line on disk
   *  and reflect them locally. Used by the Kanban DnD pipeline to
   *  flip checked / waiting / priority without forcing the user to
   *  drop into the editor. Multiple mutations are coalesced into a
   *  single buffer update so a status change ("uncheck + clear
   *  waiting") never sees a half-applied intermediate state. */
  applyTaskMutation: (
    task: VaultTask,
    mutation: TaskMutation | TaskMutation[]
  ) => Promise<TaskWritten>
  /** Delete a task's line from its note (the right-click "Delete" action). */
  deleteTaskFromList: (task: VaultTask) => Promise<void>
  /** Physically move a task's line into the daily note for `dateIso`,
   *  removing it from its current note. Falls back to setting the due date
   *  when daily notes are disabled or it already lives in that day's note. */
  moveTaskToDate: (task: VaultTask, dateIso: string) => Promise<void>
  /** Forward a task to another note (#316): leaves `[>]` + a link to the target
   *  on the original, and appends a fresh `- [ ]` copy (backlinked) to the
   *  target note. */
  forwardTask: (task: VaultTask, targetPath: string) => Promise<TaskWritten>
  setTasksFilter: (q: string) => void
  setTasksViewMode: (mode: TasksViewMode) => void
  /** Toggle whether archived notes' tasks stay on the Tasks surfaces (#540). */
  setShowArchivedTasks: (show: boolean) => void
  /** Confirm archiving `paths` when they still carry open tasks. Resolves true
   *  when nothing is open or the user confirmed; every archive entry point
   *  (single or bulk) calls this first so the warning cannot be bypassed by
   *  surface, and a bulk archive asks once, not once per note. */
  confirmArchiveNotes: (paths: string[], folderName?: string) => Promise<boolean>
  setKanbanGroupBy: (group: KanbanGroupBy) => void
  setKanbanCardSort: (sort: KanbanCardSort) => void
  setHideEmptyTasks: (hide: boolean) => void
  setTaskReminders: (on: boolean) => void
  setTaskReminderTime: (time: string) => void
  /** Set one column's WIP limit, or clear it with null. (#1025) */
  setKanbanWipLimit: (group: KanbanGroupBy, columnId: string, limit: number | null) => void
  /** Set one column's colour, or clear it with null. (#1037) */
  setKanbanColumnColor: (
    group: KanbanGroupBy,
    columnId: string,
    color: KanbanColumnColor | null
  ) => void
  /** Split the board into lanes by a second field, or 'none'. (#1027) */
  setKanbanLanes: (laneBy: KanbanLaneBy) => void
  /** The collapsed lanes of one board split by one field; empty clears. (#1027) */
  setKanbanCollapsedLanes: (group: KanbanGroupBy, laneBy: KanbanLaneBy, laneIds: string[]) => void
  setTasksListOrder: (order: TasksListOrder) => void
  setTimelineRange: (range: TimelineRange) => void
  setTimelineFilter: (query: string) => void
  setGallerySort: (sort: GallerySort) => void
  setGalleryIncludeSubfolders: (include: boolean) => void
  setKanbanColumnTitle: (
    group: KanbanGroupBy,
    columnId: string,
    title: string | null
  ) => void
  /** Persist the manual column arrangement for a board. Pass the full ordered
   *  list of column ids; empties clear the override for that board. */
  setKanbanColumnOrder: (group: KanbanGroupBy, orderedIds: string[]) => void
  /** Persist the manual card arrangement after a drop. `entries` maps
   *  `${groupBy}:${columnId}` keys to the full ordered list of task identity
   *  keys for that column; an empty list clears the column's entry, so writing
   *  a whole board prunes columns that emptied out. */
  setKanbanCardOrder: (entries: Record<string, string[]>) => void
  /** Replace the ordered custom-status list (from Settings). Normalized and
   *  written back to config.toml + the per-vault view override. (#354) */
  setKanbanStatuses: (statuses: string[]) => void
  /** Folder board root (#730); '' groups by each note's own folder. Persisted per vault and portably. */
  setKanbanFolderRoot: (root: string) => void
  setTasksCalendarSelectedDate: (iso: string | null) => void
  setTasksCalendarMonthAnchor: (iso: string | null) => void
  setTaskCursorIndex: (idx: number) => void
  selectNote: (relPath: string | null) => Promise<void>
  /** Open a note as the active pane's VS Code-style preview tab: it reuses
   *  the existing preview slot and promotes on double-click, edit, or pin. */
  previewNote: (relPath: string) => Promise<void>
  prefetchNotes: (paths: string[]) => void
  openNoteAtOffset: (
    relPath: string,
    offset: number,
    options?: { scrollMode?: 'center' | 'start'; highlightLine?: boolean }
  ) => Promise<void>
  /** Reload the vault's Typst preamble notes (tag-driven math definitions). */
  refreshTypstPreambles: () => Promise<void>
  jumpToPreviousNote: () => Promise<void>
  jumpToNextNote: () => Promise<void>
  toggleRecentNote: () => Promise<void>
  /**
   * Bring a vault change into the store. A body re-read for an open note
   * counts as a change from disk unless `options.source` is `'app'`: the app
   * itself rewrote the file (a link re-targeted after an asset rename) and
   * the editor should keep the note's undo history through it, as it does
   * for a rename's heading rewrite, rather than start it clean (#852).
   */
  applyChange: (ev: VaultChangeEvent, options?: { source?: 'disk' | 'app' }) => Promise<void>
  refreshNotes: () => Promise<void>
  refreshRootContentHidden: () => Promise<void>
  /** Dismiss the vault-root notice for the current vault, persisted (#216). */
  dismissRootContentBanner: () => void
  refreshAssets: () => Promise<void>
  /** Put files the app has just saved into `assetFiles` at once, ahead of the
   *  listing that will carry them, and start that listing. Called before the
   *  note gains their embeds, which would otherwise read as files this device
   *  does not have until the listing lands. */
  indexImportedAssets: (assets: readonly ImportedAsset[]) => void
  /** Rename an asset file in place. Every note referencing it is rewritten on
   *  disk (#785), so open buffers are flushed first and notes re-listed after. */
  renameAsset: (relPath: string, nextName: string) => Promise<AssetMeta>
  /** Move an asset into another vault folder. Like `renameAsset`, every note
   *  referencing it is re-targeted on disk (#785), so buffers flush first and
   *  notes re-list after. */
  moveAsset: (relPath: string, targetDir: string) => Promise<AssetMeta>
  deleteAsset: (relPath: string) => Promise<void>
  undoLastAssetAction: () => Promise<boolean>
  updateActiveBody: (body: string) => void
  persistActive: () => Promise<void>
  formatActiveNote: () => Promise<void>
  renameNote: (oldPath: string, nextTitle: string, hostIsCurrent?: () => boolean) => Promise<void>
  renameActive: (nextTitle: string) => Promise<void>
  /** Create a note and open it. `tags` seeds the body with one line of
   *  `#tags` under the heading, the way `zn capture --tag` does. */
  createAndOpen: (
    folder: NoteFolder,
    subpath?: string,
    options?: { focusTitle?: boolean; title?: string; tags?: readonly string[] }
  ) => Promise<void>
  createDrawingAndOpen: (folder: NoteFolder, subpath?: string) => Promise<void>
  /** Quick-add a whole-note task file (`#task`-tagged, TaskNotes-style). Prompts
   *  for a title and creates it at `opts` (an explicit folder/subpath) or, when
   *  omitted, the configured tasks location. Resolves to the created path, or
   *  null if cancelled. */
  newTaskFile: (opts?: { folder: NoteFolder; subpath?: string }) => Promise<string | null>
  /** Quick-add a task file after first asking which folder to put it in (a
   *  destination prompt with folder autocomplete), then the title — for keeping
   *  per-project tasks organized. Resolves to the created path, or null. */
  newTaskFileInChosenFolder: () => Promise<string | null>
  /**
   * Create a note after asking where to put it: a destination prompt that
   * defaults to `initialPath` (empty = vault root), so the user can press Enter
   * to accept or type / pick a folder. Used by the sidebar's "+" buttons, which
   * — unlike the right-click menus — carry no implied location.
   */
  createNoteInChosenFolder: (opts?: { initialPath?: string }) => Promise<void>
  createNoteInCurrentFolder: () => Promise<void>
  /**
   * Web counterpart of the desktop drag-to-open feature: for each
   * drag-and-dropped markdown File, read its contents, create a note from
   * it (titled after the filename), and open it. The browser only exposes
   * dropped file *contents*, not paths, so unlike desktop — which opens the
   * file in place — the web build brings it into the vault as a note.
   */
  importDroppedMarkdownFiles: (files: File[]) => Promise<void>
  closeActiveNote: () => Promise<void>
  reopenLastClosedTab: () => Promise<void>
  trashActive: () => Promise<void>
  /** Move any note to the Trash the way trashing the active note does (confirm,
   *  move, drop its tabs and buffers). Resolves true when the note moved. */
  trashNote: (path: string) => Promise<boolean>
  /** Delete the active note for good. Offered where the note is already in
   *  the Trash, where Move to Trash would be a no-op with a misleading
   *  prompt (#712). */
  deleteActivePermanently: () => Promise<void>
  /** Delete any note for good (confirm, delete, drop its tabs and buffers).
   *  Resolves true when the file is gone. */
  deleteNotePermanently: (path: string) => Promise<boolean>
  emptyTrash: (hostIsCurrent?: () => boolean) => Promise<void>
  changeNoteLifecycle: (path: string, action: 'archive' | 'trash' | 'restore' | 'delete', hostIsCurrent?: () => boolean) => Promise<NoteMeta | null>
  /**
   * Keep the open editors on notes a workflow run is about to move.
   *
   * The host moves the file and the watcher reports an unlink of the old path,
   * which closes its tab (`applyChange`); a move the app makes itself shields
   * the path in `renamesInFlight` and carries the tab, the buffer and the undo
   * history to the new path when the host answers (`mutateNoteImpl`). A run is
   * applied by the host in one transaction, so the shield goes up for every
   * promised move before the run and the carry happens after it, for the notes
   * that landed where the plan promised, byte for byte. Returns the function
   * that ends it, to call once the run is over, landed or not.
   */
  followWorkflowMoves: (
    moves: readonly { from: string; to: string }[],
    options?: { reverting?: boolean }
  ) => () => Promise<void>
  restoreActive: () => Promise<void>
  archiveActive: () => Promise<void>
  unarchiveActive: () => Promise<void>
  exportActiveNotePdf: () => Promise<void>
  exportActiveNoteDocx: () => Promise<void>
  exportActiveNoteMarkdown: () => Promise<void>
  copyActiveNoteAsMarkdown: () => Promise<void>
  copyActiveNoteAsHtml: () => Promise<void>
  setSearchOpen: (open: boolean) => void
  setVaultTextSearchOpen: (open: boolean, seed?: string) => void
  setVaultTextSearchDocked: (docked: boolean) => void
  setCommandPaletteOpen: (open: boolean, mode?: CommandPaletteInitialMode) => void
  setBufferPaletteOpen: (open: boolean) => void
  setOutlinePaletteOpen: (open: boolean) => void
  setQuery: (q: string) => void
  toggleSidebar: () => void
  toggleNoteList: () => void
  setFocusMode: (focus: boolean) => void
  setVimMode: (on: boolean) => void
  setVimInsertEscape: (sequence: string) => void
  setExternalApplicationSchemes: (schemes: string[]) => void
  /** Replace the ignored-keys list (#732); persisted with the prefs and mirrored to config.toml. */
  setIgnoredKeys: (keys: string[]) => void
  /** Add one key to the ignored list, by the name Settings shows. */
  addIgnoredKey: (key: string) => void
  removeIgnoredKey: (key: string) => void
  setVimYankToClipboard: (on: boolean) => void
  setVimBlockImeInNormalMode: (on: boolean) => void
  setVimWrappedLineMotions: (mode: VimWrappedLineMotionMode) => void
  setKeymapBinding: (id: KeymapId, binding: string | null) => void
  /** Give a command palette command a key (#971): a canonical binding from
   *  `parseCommandBinding`, "" to unbind it, null to clear the entry. */
  setCommandKeymapBinding: (id: string, binding: string | null) => void
  /** Reset every action to its default and take every command's key away. */
  applyKeymaps: (overrides: KeymapOverrides, commands: CommandKeymaps) => void
  resetAllKeymaps: () => void
  setWhichKeyHints: (on: boolean) => void
  setWhichKeyHintMode: (mode: WhichKeyHintMode) => void
  setWhichKeyHintTimeoutMs: (ms: number) => void
  setVaultTextSearchBackend: (backend: VaultTextSearchBackendPreference) => void
  setRipgrepBinaryPath: (path: string | null) => void
  setFzfBinaryPath: (path: string | null) => void
  setSearchTaggedBlocks: (enabled: boolean) => void
  setLivePreview: (on: boolean) => void
  setShowHeadingLevelLabels: (on: boolean) => void
  setColorHeadings: (on: boolean) => void
  setIndentSections: (on: boolean) => void
  setSectionIndentWidth: (width: number) => void
  setHeadingStyle: (level: HeadingLevel, prop: HeadingStyleProp, value: string | null) => void
  resetHeadingStyles: () => void
  setListIndentGuides: (on: boolean) => void
  setLinkPopoverOnHover: (on: boolean) => void
  setRenderTablesInLivePreview: (on: boolean) => void
  setDetectCodeLanguages: (on: boolean) => void
  setCompletedTaskStyle: (style: CompletedTaskStyle) => void
  setMathRenderer: (renderer: MathRenderer) => void
  setTypstTagPreambles: (on: boolean) => void
  setHarperEnabled: (on: boolean) => void
  setHarperDialect: (dialect: HarperDialect) => void
  setHarperLintConfig: (config: HarperLintConfig) => void
  /** Write the vault's Harper dictionary and ignored suggestions to vault.json
   *  without the note rescan a full settings save does. */
  saveHarperVaultState: (next: HarperVaultState) => Promise<void>
  setLooseMathDelimiters: (on: boolean) => void
  setKeepViewModeAcrossNotes: (on: boolean) => void
  setKeepPanelsAcrossNotes: (on: boolean) => void
  setPersistUndoHistory: (on: boolean) => void
  setDefaultPaneMode: (mode: PaneMode) => void
  setSyncTitleHeadingOnRename: (on: boolean) => void
  setReviewAgentEdits: (on: boolean) => void
  setUsageCount: (on: boolean) => void
  setMarkdownSnippets: (on: boolean) => void
  setTextReplacementsEnabled: (on: boolean) => void
  setTextReplacements: (replacements: TextReplacements) => void
  /** Saved Tasks filters (#731). Names match case-insensitively; edits keep the
   *  chip order, and every change is mirrored to config.toml with the prefs. */
  saveTaskFilter: (name: string, query: string) => void
  renameSavedTaskFilter: (from: string, to: string) => void
  deleteSavedTaskFilter: (name: string) => void
  /** Set the Tasks filter to the query saved under `name`; false when unknown. */
  applySavedTaskFilter: (name: string) => boolean
  setAutoPairs: (on: boolean) => void
  setAutoPairQuotesInProse: (on: boolean) => void
  setHideBuiltinTemplates: (hidden: boolean) => void
  /** Turn the whole Workflows feature on or off. Switching it off also closes
   *  any pane still showing the canvas. */
  setWorkflowsEnabled: (on: boolean) => void
  setWorkflowEventTriggers: (on: boolean) => void
  setAtlasEnabled: (on: boolean) => void
  /** Turn One line a day on or off. Its notes are never touched by this. */
  setOneLineEnabled: (on: boolean) => void
  hideWorkflowPreset: (id: string) => void
  restoreWorkflowPreset: (id: string) => void
  /** Wholesale replacement, for Settings' Hide all / Restore all. The preset
   *  ids come from the caller so the store never imports the preset bodies
   *  (they belong to lazy chunks, not the boot path). */
  setHiddenWorkflowPresets: (ids: readonly string[]) => void
  setTabsEnabled: (on: boolean) => void
  setWrapTabs: (on: boolean) => void
  setSettingsOpen: (open: boolean) => void
  setWorkflowTutorialStep: (step: number | null) => void
  setWorkflowRunRecord: (
    next: WorkflowRunRecord | null | ((prev: WorkflowRunRecord | null) => WorkflowRunRecord | null)
  ) => void
  setTheme: (next: { id: string; family: ThemeFamily; mode: ThemeMode }) => void
  setEditorFontSize: (px: number) => void
  setMathFontScale: (percent: number) => void
  setEditorLineHeight: (mult: number) => void
  setEditorTabSize: (size: number) => void
  setEditorScrollOff: (lines: number) => void
  setTimeFormat: (format: TimeFormat) => void
  setPreviewMaxWidth: (px: number) => void
  setLineNumberMode: (mode: LineNumberMode) => void
  setViewSettingsScope: (scope: 'global' | 'vault') => void
  setPdfExportUseTheme: (on: boolean) => void
  setPdfExportFontSize: (px: number) => void
  setLineNumberPosition: (position: LineNumberPosition) => void
  setInterfaceFont: (family: string | null) => void
  setTextFont: (family: string | null) => void
  setMonoFont: (family: string | null) => void
  setSystemFolderLabel: (key: LabelKey, label: string | null) => void
  setSidebarWidth: (px: number) => void
  setNoteListWidth: (px: number) => void
  setNoteSortOrder: (order: NoteSortOrder) => void
  /** Set the Assets view sort column + direction. (#473) */
  setAssetSortOrder: (order: AssetSortOrder) => void
  /** Move a note before/after a sibling in its folder's manual order (#224). */
  reorderNoteManually: (
    draggedPath: string,
    targetPath: string,
    position: 'before' | 'after'
  ) => void
  /** Reorder a task by moving its markdown line before/after another task's
   *  line in the same note (the note's line order is the source of truth).
   *  No-op across notes. */
  reorderTaskInNote: (
    task: VaultTask,
    targetTask: VaultTask,
    position: 'before' | 'after'
  ) => Promise<void>
  setGroupByKind: (on: boolean) => void
  setAutoReveal: (on: boolean) => void
  setUnifiedSidebar: (on: boolean) => void
  setInterfaceStyle: (style: InterfaceStyle) => void
  setNoteToolsPinned: (open: boolean) => void
  setSidePanelTab: (id: SidePanelId | null) => void
  setPinnedSidePanel: (id: SidePanelId | null) => void
  setDarkSidebar: (on: boolean) => void
  setShowWindowTitleBar: (on: boolean) => void
  setShowStatusBar: (on: boolean) => void
  setHiddenNoteToolbarButtons: (buttons: NoteToolbarButton[]) => void
  setShowSidebarChevrons: (on: boolean) => void
  setShowQuickAccess: (on: boolean) => void
  setShowHomeGreeting: (on: boolean) => void
  toggleCollapseFolder: (key: string) => void
  setCollapsedFolders: (keys: string[]) => void
  /* Daily/Weekly date-nav tree expand state — reachable from VimNav (#301) */
  expandDateNav: (key: string) => void
  collapseDateNav: (key: string) => void
  toggleDateNav: (key: string) => void

  /* Pinned reference pane */
  pinReference: (path: string) => Promise<void>
  /** Pin a non-text asset (PDF, etc.) — rendered in the side pane via
   *  iframe, with no text-content cache. */
  pinAssetReference: (path: string, fragment?: string | null) => void
  unpinReference: () => void
  /** Per-note variant: the pin only shows while `notePath` is the
   *  active note. Switching notes hides it; coming back shows it. */
  pinAssetReferenceForNote: (notePath: string, assetPath: string, fragment?: string | null) => void
  unpinReferenceForNote: (notePath: string) => void
  togglePinnedRefVisible: () => void
  setPinnedRefWidth: (px: number) => void
  setPanelWidth: (panel: RightPanelId, px: number) => void
  setPinnedRefMode: (mode: 'edit' | 'preview') => void

  setQuickNoteDateTitle: (on: boolean) => void
  setQuickNoteTitlePrefix: (prefix: string | null) => void
  openTodayDailyNote: (options?: PeriodicNoteOpenOptions) => Promise<void>
  openThisWeekWeeklyNote: (options?: PeriodicNoteOpenOptions) => Promise<void>
  openThisMonthMonthlyNote: (options?: PeriodicNoteOpenOptions) => Promise<void>
  setTemplatePaletteOpen: (open: boolean) => void
  setEmbedDrawingPaletteOpen: (open: boolean) => void
  setImportDialog: (dialog: 'choose' | 'notion' | 'obsidian' | 'logseq' | null) => void
  setLastImportFolder: (folder: string | null) => void
  setNoteCoverPickerPath: (
    path: string | null,
    start?: { tab: 'covers' | 'unsplash'; query: string } | null
  ) => void
  setNoteCoverReposition: (reposition: { path: string; owner: string | null } | null) => void
  /** Create a new Excalidraw drawing and open it in a dedicated tab. */
  newDrawing: () => Promise<void>
  /** Create a new Excalidraw drawing, embed it at the cursor in the active
   *  note, then switch focus to the new drawing's editor tab. */
  embedNewDrawing: () => Promise<void>
  /** Insert a `![[path]]` embed at the cursor in the active note. */
  insertEmbedAtCursor: (embed: string) => void
  /** Open the template picker scoped to a folder; the chosen template is
   *  created there directly (no destination prompt). */
  openTemplatePaletteForFolder: (folder: NoteFolder, subpath: string) => void
  /** Open the template picker in 'insert' mode: the chosen template is rendered
   *  into the active note instead of creating a new note. */
  openTemplatePaletteForInsert: () => void
  /** Render a template into the active note — replacing a blank/scaffold note,
   *  otherwise inserting at the cursor — and place the caret at {{cursor}}. */
  insertTemplateIntoActiveNote: (template: NoteTemplate) => void
  /** Reload custom templates from disk (called on vault open and after CRUD). */
  loadCustomTemplates: () => Promise<void>
  /** Re-read the notes in the vault's template folder (#1024) as templates.
   *  Runs after every note listing; a note whose listing stamp has not moved
   *  is not read again. */
  loadFolderTemplates: () => Promise<void>
  /**
   * Point the vault at a template folder (#1024), a vault-relative path such
   * as `Templates`, or clear it with null. Saved to vault.json; the picker,
   * Tasks and search follow at once.
   */
  setTemplateFolder: (folder: string | null) => Promise<void>
  /** Reload the workflow index (called with the vault indexes and after workflow CRUD). */
  loadWorkflowIndex: () => Promise<void>
  saveCustomTemplate: (input: {
    slug: string
    raw: string
    previousSourcePath?: string
  }) => Promise<void>
  deleteCustomTemplate: (sourcePath: string) => Promise<void>
  /** Create + open a note from a template, substituting variables and placing
   *  the caret at `{{cursor}}`. Falls back to a title prompt when the template
   *  has no titleTemplate and no explicit title is supplied. */
  /** Resolves to the note it made, or null when cancelled or it failed. */
  createFromTemplate: (
    template: NoteTemplate,
    opts?: { folder?: NoteFolder; subpath?: string; title?: string; date?: Date }
  ) => Promise<NoteMeta | null>
  saveActiveNoteAsTemplate: () => Promise<void>
  saveActiveNoteAs: (newName: string) => Promise<void>
  setWordWrap: (on: boolean) => void
  setCursorBlink: (on: boolean) => void
  setPreviewSmoothScroll: (on: boolean) => void
  setEditorMaxWidth: (px: number) => void
  setPdfEmbedInEditMode: (mode: 'compact' | 'full') => void
  setContentAlign: (align: 'center' | 'left') => void
  setNoteCoverPlacement: (placement: NoteCoverPlacement) => void
  setTagsCollapsed: (collapsed: boolean) => void
  setNestedTags: (enabled: boolean) => void
  /** Toggle a nested-tag tree node between expanded and collapsed by its full path. */
  toggleCollapseTagNode: (path: string) => void
  setAutoCalendarPanel: (enabled: boolean) => void
  setCalendarWeekStart: (start: CalendarWeekStart) => void
  setCalendarShowWeekNumbers: (show: boolean) => void
  openDailyNoteForDate: (date: Date, options?: PeriodicNoteOpenOptions) => Promise<void>
  openWeeklyNoteForDate: (date: Date, options?: PeriodicNoteOpenOptions) => Promise<void>
  openMonthlyNoteForDate: (date: Date, options?: PeriodicNoteOpenOptions) => Promise<void>
  /** Find the daily note for `date`, creating it on disk (template-aware)
   *  WITHOUT navigating to it. Returns its meta, or null if daily notes are
   *  disabled or creation failed. */
  ensureDailyNoteForDate: (date: Date) => Promise<NoteMeta | null>
  /** Append a `- [ ] …` task to the daily note for `dateIso` (YYYY-MM-DD),
   *  prompting to create that daily note first if it doesn't exist. */
  addTaskForDate: (dateIso: string, text: string) => Promise<void>
  /** Move unfinished tasks from past daily notes into today's note. Returns the
   *  number of task lines moved. Without `force`, it is gated by the
   *  `rolloverUnfinishedTasks` setting and skips past notes it already found
   *  clean and that have not changed on disk since; `force` re-reads them all. */
  rolloverUnfinishedTasksIntoToday: (opts?: {
    force?: boolean
    open?: boolean
    /** Today's daily note when the caller has just opened or made it. */
    today?: NoteMeta
  }) => Promise<number>
  /** Mark the first-run onboarding as complete (or skipped). Persists. */
  completeOnboarding: () => void
  /** First launch of a version: record it, send the anonymous count (when
   *  Settings allows it), and after an update open What’s New. Desktop only. */
  showWhatsNewAfterUpdate: () => Promise<void>
  /** The palette's What’s New in ZenNotes. */
  openWhatsNew: () => Promise<void>
  closeWhatsNew: () => void
  /** Re-open the first-run onboarding wizard. Persists. */
  restartOnboarding: () => void
  setFocusedPanel: (panel: Panel | null) => void
  setSidebarCursorIndex: (idx: number) => void
  setNoteListCursorIndex: (idx: number) => void
  setConnectionsCursorIndex: (idx: number) => void
  setOutlineCursorIndex: (idx: number) => void
  setConnectionPreview: (preview: ConnectionPreviewState | null) => void
  /** Show the link popover. An existing note is read into the shared content
   *  cache first, so the popover edits the same buffer as every pane. */
  openLinkPopover: (popover: Omit<LinkPopoverState, 'serial'>) => Promise<void>
  /** Keep a hover popover open once the user works in it. */
  pinLinkPopover: () => void
  /** Point the open popover at a note it just created, and focus it. */
  showNoteInLinkPopover: (path: string) => Promise<void>
  /** Close the popover; its note is saved first when it has unsaved edits. */
  closeLinkPopover: () => void
  /** Create a note without opening it, for the link popover to edit in place.
   *  Resolves to the new note, or null when it could not be made. */
  createNoteInPlace: (folder: NoteFolder, subpath: string, title: string) => Promise<NoteMeta | null>
  setEditorViewRef: (view: EditorView | null) => void
  /** Both figures in one write: dragging a selection changes them on every move. */
  setEditorCursorPosition: (
    position: EditorCursorPosition | null,
    selectionWords: number | null
  ) => void
  setEditorSelectionWords: (words: number | null) => void

  /* ---- Pane tree actions ---- */
  /** Focus the given pane and sync active-note plumbing to its activeTab. */
  setActivePane: (paneId: string) => void
  /** Focus a tab (path) inside a pane. Loads content if not yet cached. */
  focusTabInPane: (paneId: string, path: string) => Promise<void>
  /** Add a tab to a pane at `insertIndex` (or end) and focus it. */
  openNoteInPane: (paneId: string, path: string, insertIndex?: number) => Promise<void>
  /** Close a tab from a specific pane. Removes the pane when empty. */
  closeTabInPane: (paneId: string, path: string) => Promise<void>
  /** Reorder a tab within one pane. */
  reorderTabInPane: (
    paneId: string,
    dragPath: string,
    targetPath: string,
    position: 'before' | 'after'
  ) => void
  /** Move a tab between panes (optionally dropping on another tab for ordering). */
  movePaneTab: (args: {
    sourcePaneId: string
    targetPaneId: string
    path: string
    insertIndex?: number
    beforePath?: string
  }) => Promise<void>
  /** Split a target pane along `edge`. If `sourcePaneId` is given, the
   *  path is moved out of that pane; otherwise a fresh tab is added. */
  splitPaneWithTab: (args: {
    targetPaneId: string
    edge: Exclude<PaneEdge, 'center'>
    path: string
    sourcePaneId?: string
  }) => Promise<void>
  /** Update sizes on a split node (for divider drag). */
  resizeSplit: (splitId: string, sizes: number[]) => void
  setPaneModeForPath: (paneId: string, path: string | null, mode: PaneMode) => void
  updatePanePanelsForPath: (
    paneId: string,
    path: string | null,
    update: (panels: PanePanelsState) => PanePanelsState
  ) => void
  /** Pin a tab within a specific pane — sticks it to the left of the
   *  strip and protects it from "Close Others" / "Close Tabs to Right". */
  pinTabInPane: (paneId: string, path: string) => void
  unpinTabInPane: (paneId: string, path: string) => void
  /** Promote a preview tab to a permanent tab (double-click on the tab). */
  promoteTabInPane: (paneId: string, path: string) => void
  toggleTabPin: (paneId: string, path: string) => void
  /** Update an open note's body (typed into any pane). Flags dirty. */
  updateNoteBody: (path: string, body: string) => void
  /** Persist a specific note to disk. `options.baseSha256` makes this one
   *  write conditional on a remote server (#1108): refused, and recorded as
   *  a failed save, if the note is no longer the version with that hash. */
  persistNote: (
    path: string,
    duringFolderMutation?: boolean,
    options?: WriteNoteOptions
  ) => Promise<void>
  /** Try the failed saves again (#1108), every one or just `paths`. Runs on
   *  a backoff after each failure, when a remote change feed reconnects, and
   *  when the OS says the network is back. */
  retryFailedSaves: (paths?: string[]) => Promise<void>
  loadNoteComments: (path: string) => Promise<NoteComment[]>
  /** Re-list every note with assistant edits to review. */
  refreshAgentEdits: () => Promise<void>
  /** Re-read one note's record after it changed on disk. */
  refreshAgentEdit: (path: string) => Promise<void>
  addNoteComment: (input: NoteCommentInput) => Promise<NoteComment | null>
  updateNoteComment: (
    path: string,
    id: string,
    patch: Partial<Pick<NoteComment, 'body' | 'resolvedAt' | 'anchorStart' | 'anchorEnd' | 'anchorText'>>
  ) => Promise<void>
  deleteNoteComment: (path: string, id: string) => Promise<void>
  setActiveCommentId: (id: string | null) => void

  /* ---- Legacy compatibility aliases used by NoteList / Sidebar ---- */
  openNoteInTab: (relPath: string) => Promise<void>
  closeTab: (relPath: string) => Promise<void>

  clearPendingTitleFocus: () => void
  clearPendingJumpLocation: () => void
  /** Rewrite `#oldTag` → `#newTag` across every non-trash note. */
  renameTag: (oldTag: string, newTag: string) => Promise<void>
  /** Remove `#tag` from every non-trash note. */
  deleteTag: (tag: string) => Promise<void>
  createFolder: (folder: NoteFolder, subpath: string, isCurrent?: () => boolean) => Promise<void>
  renameFolder: (
    folder: NoteFolder,
    oldSubpath: string,
    newSubpath: string,
    isCurrent?: () => boolean
  ) => Promise<void>
  /** Move a folder between the notes area and the Archive (#1188). Asks first
   *  when it still holds open tasks; false when the answer was no. */
  moveFolderToArea: (
    folder: NoteFolder,
    subpath: string,
    target: 'inbox' | 'archive'
  ) => Promise<boolean>
  deleteFolder: (folder: NoteFolder, subpath: string, isCurrent?: () => boolean) => Promise<void>
  duplicateFolder: (folder: NoteFolder, subpath: string) => Promise<void>
  revealFolder: (folder: NoteFolder, subpath: string) => Promise<void>
  revealAssetsDir: () => Promise<void>
  /** Move a note to a different folder + subpath. */
  moveNote: (
    relPath: string,
    targetFolder: NoteFolder,
    targetSubpath: string,
    isCurrent?: () => boolean
  ) => Promise<void>
  init: () => Promise<void>
  openVaultPicker: () => Promise<void>
  openLocalVault: (root: string) => Promise<void>
  relocateLocalVault: (operation: LocalVaultRelocation) => Promise<void>
  closeVault: () => Promise<void>
  connectRemoteWorkspace: () => Promise<void>
  connectRemoteWorkspaceProfile: (id: string) => Promise<void>
  changeRemoteWorkspaceVaultPath: () => Promise<void>
  disconnectRemoteWorkspace: () => Promise<void>
  /** Re-attempt the workspace configured on disk after the server was
   *  unreachable at boot; full init on success, refreshed error on failure. */
  retryWorkspaceBoot: () => Promise<void>
  saveRemoteWorkspaceProfile: (input: RemoteWorkspaceProfileInput) => Promise<RemoteWorkspaceProfile>
  deleteRemoteWorkspaceProfile: (id: string) => Promise<void>
  refreshRemoteWorkspaceProfiles: () => Promise<RemoteWorkspaceProfile[]>
  refreshLocalVaults: () => Promise<LocalVaultEntry[]>
  captureLayout: () => WorkspaceSnapshot
  restoreNamedLayout: (snapshot: WorkspaceSnapshot) => Promise<void>
  persistWorkspace: () => void
  flushDirtyNotes: () => Promise<void>
  refreshWorkspaceContext: () => Promise<RemoteWorkspaceInfo | null>
}

/** The save of one line a day under way, and the next try at one that failed. */
let oneLineSaves: Promise<void> = Promise.resolve()
let oneLineRetry: ReturnType<typeof setTimeout> | undefined
let oneLineAttempts = 0

/** Debounced per-path save timers. Module-scoped so they survive re-renders. */
const pathSaveTimers = new Map<string, ReturnType<typeof setTimeout>>()
/** Per-path write tails. Filesystems and remote workspaces do not promise that
 *  two concurrent writes finish in call order, so a newer body must not race an
 *  older one to the final rename. */
const pathSaveQueues = new Map<string, Promise<void>>()
const PATH_SAVE_DEBOUNCE_MS = 350
/** The next retry of each failed save, and how many failed in a row, which
 *  picks the wait (lib/save-retry.ts). Both go when the save lands (#1108). */
const saveRetryTimers = new Map<string, ReturnType<typeof setTimeout>>()
const saveRetryAttempts = new Map<string, number>()
/** The error toast each failing note put up, so the save that finally lands
 *  can take it down instead of leaving a stale alarm on screen. */
const saveFailureToasts = new Map<string, string>()

function noteTitleForToast(get: () => { notes: NoteMeta[] }, path: string): string {
  return (
    get().notes.find((note) => note.path === path)?.title ??
    path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '')
  )
}

function clearSaveRetry(path: string): void {
  const timer = saveRetryTimers.get(path)
  if (timer) clearTimeout(timer)
  saveRetryTimers.delete(path)
  saveRetryAttempts.delete(path)
}

function dismissSaveFailureToast(path: string): void {
  const message = saveFailureToasts.get(path)
  saveFailureToasts.delete(path)
  if (!message) return
  const toasts = useToastStore.getState()
  for (const toast of toasts.toasts) {
    if (toast.message === message) toasts.removeToast(toast.id)
  }
}
/** The on-disk body of every dirty note, taken from the buffer the moment it
 *  first drifted from disk (a clean buffer equals disk) and moved forward by
 *  each completed write. An edit that brings the buffer back to these bytes
 *  is not a change: a custom Vim insert-mode escape such as `jk` types and
 *  removes its `j`, and saving the identical text only moved the file's mtime
 *  and the {{modified_*}} tokens with it (#828). Entries are consulted only
 *  while `noteDirty[path]` is true and are replaced by the note's next edit
 *  once it is clean again, so a leftover for a clean note is never read. */
const savedBodies = new Map<string, string>()
// Only the latest watcher read may apply, and a newer local save invalidates
// older reads even if it finishes or returns to the same starting body.
const noteContentVersions = new Map<string, number>()
/**
 * How many times each open note's body was taken from disk this session (a
 * watcher event, a resync after a remote feed came back), bumped in the same
 * update that replaces the body and left alone by every in-app writer. The
 * editor reads it to tell a change from disk apart from a peer pane or a
 * rename rewrite, which look the same in the body, and starts the note's undo
 * history clean for the former (#852). Keyed by path like noteContentVersions;
 * an entry outliving a vault switch is harmless, since an editor re-baselines
 * on every note it starts showing.
 */
const noteDiskRevisions = new Map<string, number>()

export function noteDiskRevision(path: string): number {
  return noteDiskRevisions.get(path) ?? 0
}

/**
 * Old paths of renames the host has not answered yet. A rename is a move on
 * disk, and the watcher reports a move as an unlink of the old path followed
 * by an add of the new one; on Linux (inotify) the unlink lands in the
 * renderer within milliseconds, while the reply to the rename waits for the
 * host to rewrite every inbound wikilink first. So the unlink arrived first,
 * closed the note's tab as a deletion, and the reply then renamed a tab that
 * was no longer there: the renamed note vanished from the editor (#713).
 * macOS delivers file events late enough that the reply usually won, which
 * is why the race only showed on Linux. While a path is in this set, its
 * unlink is the rename's own echo and its tab is kept through refreshes.
 */
const renamesInFlight = new Set<string>()

/**
 * How long an open note's file may be gone before its tab closes. A writer
 * that replaces a file by deleting it and writing it back (git, some sync
 * clients, editors that save that way) reaches the watcher as an unlink and a
 * later add, and chokidar merges the pair only inside 100 ms. Closing on the
 * unlink dropped the reader on Home and threw away the text they had not
 * saved yet along with the tab (#863).
 */
const UNLINK_SETTLE_MS = 1500

// --- CSV database debounced persistence + echo suppression ---
const DATABASE_SAVE_DEBOUNCE_MS = 400
const databaseSaveTimers = new Map<string, ReturnType<typeof setTimeout>>()
/** A pending write that touched the schema must persist the sidecar too. */
const databaseWriteKind = new Map<string, 'rows' | 'schema'>()
/** When we last wrote a database; used to ignore the watcher echo of our own write. */
const lastDatabaseWriteAt = new Map<string, number>()

/** One read of a database at a time, and one more for whatever came in meanwhile. A
 *  change to a field rewrites every record page, and each page is an event. */
function oneDatabaseSync(
  read: (csvPath: string) => Promise<void>
): (csvPath: string) => Promise<void> {
  const syncs = new Map<string, { again: boolean; run: Promise<void> }>()
  return (csvPath) => {
    const running = syncs.get(csvPath)
    if (running) {
      running.again = true
      return running.run
    }
    const sync = { again: true, run: Promise.resolve() }
    syncs.set(csvPath, sync)
    sync.run = (async () => {
      try {
        while (sync.again) {
          sync.again = false
          await read(csvPath)
        }
      } finally {
        syncs.delete(csvPath)
      }
    })()
    return sync.run
  }
}

/** Whether a read holds the database as it is open. Its linked totals may be newer
 *  than its file, so the read is compared as it is and then worked out. */
function readsAsOpen(
  databases: Record<string, DatabaseDoc>,
  csvPath: string,
  read: DatabaseDoc,
  pageFlags = true
): boolean {
  const plain = (doc?: DatabaseDoc): string =>
    JSON.stringify(pageFlags ? doc : { ...doc, pageHasContent: undefined })
  const open = plain(databases[csvPath])
  return plain(read) === open || plain(workedOut(databases, read)) === open
}

function databaseToSidecar(doc: DatabaseDoc): DatabaseSidecar {
  return {
    version: 1,
    idFieldId: doc.idFieldId,
    fields: doc.fields,
    views: doc.views,
    activeViewId: doc.activeViewId,
    ...(doc.pages ? { pages: doc.pages } : {})
  }
}

/** The databases `doc` links to, read quietly: one that cannot be read is no
 *  reason to keep this one from opening. */
async function readLinkedDatabases(
  doc: DatabaseDoc,
  loaded: Record<string, DatabaseDoc>
): Promise<Record<string, DatabaseDoc>> {
  if (linkedCsvPaths(doc).length === 0) return {}
  const found = await loadLinkedDatabases(
    doc,
    async (path) => {
      const linked = await window.zen.openDatabase(path)
      return linked && { ...linked, linkedOnly: true }
    },
    loaded
  )
  return Object.fromEntries(Object.entries(found).filter(([path]) => path !== doc.path && !loaded[path]))
}

/** Look again for linked databases that were not there when last read: one was
 *  moved, restored from Trash, or has just arrived. */
function refreshUnreadLinks(get: () => Store): void {
  const later = (): void => {
    unreadLinksTimer ??= setTimeout(() => {
      unreadLinksTimer = undefined
      refreshUnreadLinks(get)
    }, DATABASE_ECHO_MS)
  }
  // Reading again waits for an edit to be saved, and must not be lost to it.
  for (const csvPath of withUnreadLinks(get().databases)) {
    if (databaseSettling(csvPath)) later()
    else void get().syncDatabaseFromDisk(csvPath).then(() => databaseSettling(csvPath) && later())
  }
}
let unreadLinksTimer: ReturnType<typeof setTimeout> | undefined
/** How long after a write a change on disk is probably its own echo. */
const DATABASE_ECHO_MS = 1500

/** An edit of this database is on its way to disk. */
function databaseSettling(csvPath: string): boolean {
  return databaseWriteKind.has(csvPath) || databaseWriteQueues.has(csvPath)
}

/** Call before reading a database; the answer says whether it was edited since,
 *  saved or not. What was read is then the older of the two. */
function watchDatabaseEdits(csvPath: string): () => boolean {
  const written = lastDatabaseWriteAt.get(csvPath)
  return () => databaseSettling(csvPath) || lastDatabaseWriteAt.get(csvPath) !== written
}

const databaseLoadVersions = new Map<string, number>()

/** Why a database someone opened has nothing to show. Names the folder, since
 *  that is what is left in the vault to fill again or delete. */
function missingDatabaseMessage(csvPath: string): string {
  const folder = formDirFromCsvPath(csvPath)?.split('/').pop()
  return folder
    ? `“${formTitleFromCsvPath(csvPath)}” can’t be opened because ${folder} has no data.csv.`
    : `“${csvPath.split('/').pop()}” can’t be opened because the file is missing.`
}
const databaseWriteQueues = new Map<string, Promise<void>>()
const databaseCreations = new Map<string, Promise<void>>()
const databaseRowActions = new Map<string, Promise<void>>()
let pendingRowConfirmation = false
const folderMutations = new Map<string, Promise<void>>()
const uncertainFolderMutations = new Map<string, VaultInfo | null>()
let noteIndexRequest = 0
let assetIndexRequest = 0
let taskIndexRevision = 0
const inFlightNoteWrites = new Set<Promise<unknown>>()
let pendingNoteRename: {
  oldPath: string
  nextPath: string
  title: string
  notesBefore: NoteMeta[]
  isCurrent: () => boolean
} | null = null

function rewriteRenamingBody(path: string, body: string, folder: NoteFolder): string {
  const rename = pendingNoteRename
  if (
    !rename ||
    !rename.isCurrent() ||
    path === rename.nextPath ||
    folder === 'trash' ||
    !path.toLowerCase().endsWith('.md') ||
    isObsidianExcalidrawPath(path) ||
    isObsidianExcalidrawMarkdown(body)
  )
    return body
  return rewriteWikilinksForRename(body, rename.notesBefore, rename.oldPath, rename.title).body
}

/** Body writers outside the editor must settle before a file mutation starts. */
function trackNoteWrite<Args extends unknown[], Result>(
  blocked: Result,
  work: (...args: Args) => Promise<Result>
): (...args: Args) => Promise<Result> {
  return async (...args) => {
    if (
      workspaceWritesBlocked() || folderMutations.size > 0 || databaseRowActions.size > 0 ||
      [...uncertainFolderMutations.values()].includes(useStore.getState().vault)
    ) {
      useToastStore
        .getState()
        .addToast(
          'Wait for the file operation to finish, or reload the vault if it failed.',
          'info'
        )
      return blocked
    }
    const running = work(...args)
    inFlightNoteWrites.add(running)
    try {
      return await running
    } finally {
      inFlightNoteWrites.delete(running)
    }
  }
}

const folderReadVersions = new Map<string, number>()
const mutationContains = pathInScope
const folderReadVersion = (path: string): number =>
  [...folderReadVersions].reduce(
    (version, [prefix, value]) => (mutationContains(prefix, path) ? version + value : version),
    0
  )
const folderMutationBlocks = (path: string): boolean =>
  [...folderMutations.keys()].some((prefix) => mutationContains(prefix, path)) ||
  [...uncertainFolderMutations].some(
    ([prefix, vault]) => vault === useStore.getState().vault && mutationContains(prefix, path)
  )

/**
 * What a task action resolves to: true when it changed the note's text (on
 * disk, or in the open buffer). Anything else, a refused write included,
 * means nothing changed. The Tasks list's bulk actions count by it (#1123).
 */
export type TaskWritten = boolean | void

/**
 * Why a task write would be refused right now, or null when it may go ahead.
 * Exported for the Tasks list's bulk actions, which ask once before a batch
 * instead of leaving every task in it to raise the same toast.
 */
export function taskWriteBlock(): { message: string; kind: 'error' | 'info' } | null {
  if ([...uncertainFolderMutations.values()].includes(useStore.getState().vault)) {
    return { message: 'Reload the vault before changing tasks after a failed file operation.', kind: 'error' }
  }
  if (workspaceWritesBlocked() || folderMutations.size > 0 || databaseRowActions.size > 0) {
    return { message: 'Wait for the file operation to finish before changing tasks.', kind: 'info' }
  }
  return null
}

/** Register every task writer, including actions that write a closed note
 *  directly. A refused write resolves undefined. */
function trackTaskWrite<Args extends unknown[], R = void>(
  work: (...args: Args) => Promise<R>
): (...args: Args) => Promise<R | undefined> {
  return async (...args) => {
    const block = taskWriteBlock()
    if (block) {
      useToastStore.getState().addToast(block.message, block.kind)
      return undefined
    }
    const running = work(...args)
    inFlightTaskMutations.add(running)
    try { return await running } finally { inFlightTaskMutations.delete(running) }
  }
}

async function flushDatabaseWrite(
  csvPath: string,
  getDoc: () => DatabaseDoc | undefined
): Promise<void> {
  const isCurrent = captureFolderActionContext(useStore.getState)
  const timer = databaseSaveTimers.get(csvPath)
  if (timer) clearTimeout(timer)
  databaseSaveTimers.delete(csvPath)
  const previous = databaseWriteQueues.get(csvPath)
  const write = async (): Promise<void> => {
    if (!isCurrent()) return
    const kind = databaseWriteKind.get(csvPath)
    const doc = getDoc()
    if (!kind || !doc) return
    databaseWriteKind.delete(csvPath)
    try {
      if (kind === 'schema')
        await window.zen.writeDatabaseSchema(csvPath, databaseToSidecar(doc), doc.rows)
      else await window.zen.writeDatabaseRows(csvPath, doc.rows)
      lastDatabaseWriteAt.set(csvPath, Date.now())
    } catch (error) {
      databaseWriteKind.set(
        csvPath,
        kind === 'schema' ? kind : (databaseWriteKind.get(csvPath) ?? kind)
      )
      throw error
    }
  }
  const run = previous ? previous.catch(() => {}).then(write) : write()
  databaseWriteQueues.set(csvPath, run)
  try {
    await run
  } finally {
    if (databaseWriteQueues.get(csvPath) === run) databaseWriteQueues.delete(csvPath)
  }
}

function scheduleDatabaseWrite(
  csvPath: string,
  kind: 'rows' | 'schema',
  getDoc: () => DatabaseDoc | undefined
): void {
  const prev = databaseWriteKind.get(csvPath)
  databaseWriteKind.set(csvPath, kind === 'schema' || prev === 'schema' ? 'schema' : 'rows')
  const existing = databaseSaveTimers.get(csvPath)
  if (existing) clearTimeout(existing)
  databaseSaveTimers.delete(csvPath)
  if (folderMutationBlocks(csvPath) || databaseRowActions.has(csvPath)) return
  databaseSaveTimers.set(csvPath, setTimeout(() => {
    void flushDatabaseWrite(csvPath, getDoc).catch((err) => console.error('database write failed', err))
  }, DATABASE_SAVE_DEBOUNCE_MS))
}

/**
 * The database table is the source of truth for a record's properties; the
 * record-page note's frontmatter is a derived "metadata" mirror. Whenever the
 * table changes (a cell value, an added/renamed/removed field), re-mirror the
 * frontmatter of any record page that's currently open so it updates live —
 * preserving the page's body. Pages that aren't open are re-mirrored lazily the
 * next time they're opened (see `openRecordPage`).
 */
function remirrorOpenRecordPages(
  csvPath: string,
  get: () => {
    databases: Record<string, DatabaseDoc>
    noteContents: Record<string, NoteContent>
    updateNoteBody: (path: string, body: string) => void
  }
): void {
  const doc = get().databases[csvPath]
  if (!doc?.pages) return
  const { noteContents } = get()
  for (const [rowId, pagePath] of Object.entries(doc.pages)) {
    const current = noteContents[pagePath]
    if (!current) continue // not open — re-mirrored on next open
    const row = doc.rows.find((r) => r.id === rowId)
    if (!row) continue
    const { body } = parseFrontmatter(current.body)
    const next = composePageBody(doc, row, body, linkedDatabasesFrom(get().databases), current.body)
    if (next !== current.body) get().updateNoteBody(pagePath, next)
  }
}

function deriveRemoteProfileName(
  baseUrl: string,
  vault: VaultInfo | null,
  existing: RemoteWorkspaceProfile[]
): string {
  let host = 'ZenNotes Server'
  try {
    host = new URL(normalizeServerAddress(baseUrl)).host || host
  } catch {
    host = normalizeServerAddress(baseUrl)
  }
  const base = vault?.name ? `${vault.name} (${host})` : host
  if (!existing.some((entry) => entry.name === base)) return base
  let suffix = 2
  while (existing.some((entry) => entry.name === `${base} ${suffix}`)) suffix += 1
  return `${base} ${suffix}`
}

/** The address the last Connect to Remote Vault tried, until one connects.
 *  A failed try saves no profile and leaves no current remote, so without
 *  this the next try opened on localhost again (#1106). This session only:
 *  it is a typing aid, not a setting. */
let lastTriedRemoteBaseUrl: string | null = null

function findMatchingRemoteProfile(
  profiles: RemoteWorkspaceProfile[],
  baseUrl: string,
  vaultPath: string | null
): RemoteWorkspaceProfile | null {
  const normalizedBaseUrl = normalizeServerAddress(baseUrl)
  const sameVault = profiles.filter((entry) => (entry.vaultPath ?? null) === (vaultPath ?? null))
  return (
    sameVault.find((entry) => normalizeServerAddress(entry.baseUrl) === normalizedBaseUrl) ??
    // Saved over http before the server moved up to https: the same remote.
    sameVault.find((entry) => httpsAddressFor(normalizeServerAddress(entry.baseUrl)) === normalizedBaseUrl) ??
    null
  )
}

function workspaceModeFrom(info: RemoteWorkspaceInfo | null): WorkspaceMode {
  return info?.mode === 'remote' ? 'remote' : 'local'
}

async function ensureWebServerSession(
  capabilities?: ServerCapabilities | null
): Promise<boolean> {
  if (window.zen.getAppInfo().runtime !== 'web') return true

  const serverCapabilities = capabilities ?? (await window.zen.getServerCapabilities())
  if (!serverCapabilities?.authRequired || !serverCapabilities.supportsSessionLogin) {
    return true
  }

  const session = await window.zen.getServerSession()
  if (session.authenticated) return true

  const token = await promptApp({
    title: 'Server Auth Token',
    description:
      'This ZenNotes server requires its auth token before notes can be accessed in the browser.',
    placeholder: 'Enter the server auth token',
    okLabel: 'Sign In',
    plainInput: true
  })
  if (!token?.trim()) return false

  await window.zen.loginServerSession(token.trim())
  return true
}

function describeWebServerSetupError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  const normalized = message.toLowerCase()
  if (
    normalized.includes('/capabilities') ||
    normalized.includes('fetch failed') ||
    normalized.includes('failed to fetch') ||
    normalized.includes('proxy error') ||
    normalized.includes('econnrefused') ||
    normalized.includes('internal server error')
  ) {
    return [
      'ZenNotes could not reach its server API.',
      'For normal self-hosted use, run `make up` and open http://localhost:7878.',
      'If you are using the web dev server, make sure `npm run dev:server` is running too.'
    ].join(' ')
  }
  return message
}

function activeFieldsFrom(
  layout: PaneLayout,
  activePaneId: string,
  noteContents: Record<string, NoteContent>,
  noteDirty: Record<string, boolean>
): { selectedPath: string | null; activeNote: NoteContent | null; activeDirty: boolean } {
  const leaf = findLeaf(layout, activePaneId)
  const path = leaf?.activeTab ?? null
  return {
    selectedPath: path,
    activeNote: path ? noteContents[path] ?? null : null,
    activeDirty: path ? noteDirty[path] ?? false : false
  }
}

const commentOperations = new Map<string, Set<Promise<unknown>>>()

async function trackCommentOperation<T>(
  path: string,
  fallback: T,
  work: () => Promise<T>
): Promise<T> {
  if (folderMutationBlocks(path) || workspaceWritesBlocked()) return fallback
  const operations = commentOperations.get(path) ?? new Set<Promise<unknown>>()
  commentOperations.set(path, operations)
  const pending = work()
  operations.add(pending)
  try {
    return await pending
  } finally {
    operations.delete(pending)
    if (operations.size === 0) commentOperations.delete(path)
  }
}

function captureFolderActionContext(
  get: () => Store,
  hostIsCurrent?: () => boolean
): () => boolean {
  const vault = get().vault
  const bridge = window.zen
  const layout = JSON.stringify([
    get().vaultSettings.primaryNotesLocation,
    get().vaultSettings.systemFolderPaths
  ])
  return () => {
    try {
      return (
        get().vault === vault &&
        window.zen === bridge &&
        JSON.stringify([
          get().vaultSettings.primaryNotesLocation,
          get().vaultSettings.systemFolderPaths
        ]) === layout &&
        (hostIsCurrent?.() ?? true)
      )
    } catch {
      return false
    }
  }
}

/** Keep saves and watcher echoes at the old paths until the host finishes moving them. */
async function mutateFolderContents(
  get: () => Store,
  prefix: string,
  isCurrent: () => boolean,
  canReconcile: () => boolean,
  mutate: () => Promise<string | null | undefined>,
  rowActionOwner?: string
): Promise<void> {
  if (workspaceWritesBlocked()) throw new Error('Wait for the vault change to finish')
  if ([...databaseRowActions.keys()].some((owner) => owner !== rowActionOwner))
    throw new Error('Wait for database row deletion to finish before changing files')
  if (inFlightNoteWrites.size > 0)
    throw new Error('Wait for pending note changes to finish before changing files')
  if (
    [...databaseCreations.keys()].some((other) => prefix.startsWith(other) || other.startsWith(prefix)) ||
    folderMutationBlocks(prefix) ||
    [...uncertainFolderMutations].some(([other, vault]) => vault === get().vault && other.startsWith(prefix)) ||
    [...folderMutations.keys()].some(
      (other) => prefix.startsWith(other) || other.startsWith(prefix)
    )
  )
    throw new Error('This folder already has an operation in progress')
  let release!: () => void
  const done = new Promise<void>((resolve) => {
    release = resolve
  })
  folderMutations.set(prefix, done)
  folderReadVersions.set(prefix, (folderReadVersions.get(prefix) ?? 0) + 1)
  taskIndexRevision += 1
  useStore.setState({ tasksLoading: false })
  noteIndexRequest += 1
  assetIndexRequest += 1
  const notePaths = Object.keys(get().noteContents).filter((path) => mutationContains(prefix, path))
  const databasePaths = [
    ...new Set([
      ...Object.keys(get().databases),
      ...Object.keys(get().databasesLoading),
      ...databaseWriteQueues.keys(),
      ...databaseWriteKind.keys()
    ])
  ].filter((path) => mutationContains(prefix, path))
  for (const path of databasePaths)
    databaseLoadVersions.set(path, (databaseLoadVersions.get(path) ?? 0) + 1)
  useStore.setState((s) => ({
    databasesLoading: {
      ...s.databasesLoading,
      ...Object.fromEntries(databasePaths.map((path) => [path, false]))
    }
  }))
  let nextPrefix: string | null = prefix
  for (const path of notePaths) {
    renamesInFlight.add(path)
    noteContentVersions.set(path, (noteContentVersions.get(path) ?? 0) + 1)
  }
  try {
    await Promise.all(
      [...commentOperations]
        .filter(([path]) => mutationContains(prefix, path))
        .flatMap(([, operations]) => [...operations])
    )
    if (!isCurrent()) return
    await Promise.all(notePaths.map((path) => get().persistNote(path, true)))
    if (!isCurrent()) return
    if (notePaths.some((path) => get().noteDirty[path]))
      throw new Error('Could not change this folder while notes still have unsaved changes')
    await Promise.all(
      databasePaths.map((path) =>
        flushDatabaseWrite(path, () => (isCurrent() ? get().databases[path] : undefined))
      )
    )
    if (!isCurrent()) return
    nextPrefix = (await mutate()) ?? null
  } catch (error) {
    if (String(error).includes('FOLDER_STATE_UNCERTAIN:') && canReconcile()) {
      uncertainFolderMutations.set(prefix, get().vault)
      nextPrefix = null
    }
    throw error
  } finally {
    for (const path of notePaths) renamesInFlight.delete(path)
    for (const path of databasePaths) {
      const kind = databaseWriteKind.get(path)
      databaseWriteKind.delete(path)
      const timer = databaseSaveTimers.get(path)
      if (timer) clearTimeout(timer)
      databaseSaveTimers.delete(path)
      if (canReconcile() && nextPrefix !== null && kind) {
        const nextPath = nextPrefix + path.slice(prefix.length)
        databaseWriteKind.set(
          nextPath,
          kind === 'schema' ? kind : (databaseWriteKind.get(nextPath) ?? kind)
        )
      }
    }
    try {
      if (canReconcile() && nextPrefix !== null) {
        const targetPrefix = nextPrefix
        await Promise.all(
          Object.keys(get().noteDirty)
            .filter((path) => mutationContains(targetPrefix, path) && get().noteDirty[path])
            .map((path) => get().persistNote(path, true))
        )
      }
    } finally {
      folderMutations.delete(prefix)
      if (canReconcile() && nextPrefix !== null) {
        const targetPrefix = nextPrefix
        for (const path of Object.keys(get().databases)) {
          const kind = databaseWriteKind.get(path)
          if (mutationContains(targetPrefix, path) && kind)
            scheduleDatabaseWrite(path, kind, () => get().databases[path])
        }
      }
      release()
      // A folder that came back, or went, may be one a database links to. Once
      // the caller has put the new paths in place.
      setTimeout(() => refreshUnreadLinks(get), 0)
    }
  }
}

function rewriteFolderWorkspace(
  s: Store,
  prefix: string,
  nextPrefix: string | null
): Partial<Store> {
  const rewriteFile = (path: string): string | null =>
    mutationContains(prefix, path)
      ? nextPrefix === null
        ? null
        : nextPrefix + path.slice(prefix.length)
      : path
  // A link does not follow its database into Trash, so restoring it is enough.
  const trash = `${vaultRelativeFolderPath('trash', '', s.vaultSettings)}/`
  const linkedDirectory = (directory: string): string | null => {
    const next = rewriteFile(`${directory}/`)?.slice(0, -1) ?? null
    return next?.startsWith(trash) ? null : next
  }
  const rewrite = (path: string): string | null => {
    // A Gallery tab follows its folder, and closes with it.
    if (isGalleryTabPath(path)) return rewriteGalleryTabPath(path, rewriteFile, s.vaultSettings)
    const csv = csvPathFromDatabaseTab(path)
    const asset = isAssetTabPath(path) ? assetPathFromTab(path) : null
    const mapped = rewriteFile(csv ?? asset ?? path)
    return mapped === null
      ? null
      : csv
        ? databaseTabPath(mapped)
        : asset
          ? assetTabPath(mapped)
          : mapped
  }
  const remap = <T,>(
    entries: Record<string, T>,
    update: (value: T, path: string) => T
  ): Record<string, T> => {
    const next: Record<string, T> = {}
    for (const [path, value] of Object.entries(entries)) {
      const mapped = rewriteFile(path)
      if (mapped !== null) next[mapped] = mapped === path ? value : update(value, mapped)
    }
    return next
  }
  const contents = remap(s.noteContents, (content, path) => ({ ...content, path }))
  const dirty = remap(s.noteDirty, (value) => value)
  const ensured = ensureActivePane(rewritePathsInTree(s.paneLayout, rewrite), s.activePaneId)
  const history = (entries: NoteJumpLocation[]) =>
    entries.flatMap((entry) => {
      const path = rewrite(entry.path)
      return path === null ? [] : [{ ...entry, path }]
    })
  const pendingPath = s.pendingJumpLocation && rewrite(s.pendingJumpLocation.path)
  return {
    paneLayout: ensured.layout,
    activePaneId: ensured.activePaneId,
    noteContents: contents,
    noteDirty: dirty,
    manualNoteOrder: Object.fromEntries(
      Object.entries(s.manualNoteOrder).flatMap(([directory, paths]) => {
        const mapped = rewriteFile(`${directory}/`)
        return mapped
          ? [
              [
                mapped.slice(0, -1),
                paths.flatMap((path) => {
                  const next = rewriteFile(path)
                  return next ? [next] : []
                })
              ]
            ]
          : []
      })
    ),
    paneModes: Object.fromEntries(
      Object.entries(s.paneModes).map(([pane, modes]) => [pane, remap(modes, (mode) => mode)])
    ),
    panePanels: Object.fromEntries(
      Object.entries(s.panePanels).map(([pane, panels]) => [pane, remap(panels, (open) => open)])
    ),
    recentPathRewrites: appendPathRewrite(
      s.recentPathRewrites,
      s.vault?.root ?? '',
      prefix,
      nextPrefix
    ),
    noteRefs: Object.fromEntries(
      Object.entries(s.noteRefs).flatMap(([owner, ref]) => {
        const nextOwner = rewriteFile(owner)
        const path = rewriteFile(ref.path)
        return nextOwner && path ? [[nextOwner, { ...ref, path }]] : []
      })
    ),
    assetFiles: s.assetFiles.flatMap((asset) => {
      const path = rewriteFile(asset.path)
      return path ? [{ ...asset, path }] : []
    }),
    vaultTasks: s.vaultTasks.flatMap((task) => {
      const sourcePath = rewriteFile(task.sourcePath)
      return sourcePath
        ? [{ ...task, sourcePath, id: sourcePath + task.id.slice(task.sourcePath.length) }]
        : []
    }),
    tasksLoading: false,
    agentEdits: remap(s.agentEdits, (summary, notePath) => ({ ...summary, notePath })),
    noteComments: remap(s.noteComments, (comments, notePath) =>
      comments.map((comment) => ({ ...comment, notePath }))
    ),
    databases: remap(s.databases, (doc, path) => ({
      ...withMovedLinks(doc, linkedDirectory),
      path,
      title: formTitleFromCsvPath(path),
      ...(doc.pages
        ? {
            pages: Object.fromEntries(
              Object.entries(doc.pages).map(([id, page]) => [id, rewriteFile(page) ?? page])
            )
          }
        : {})
    })),
    databasesLoading: remap(s.databasesLoading, () => false),
    databasesLoadError: {},
    noteBackstack: history(s.noteBackstack),
    noteForwardstack: history(s.noteForwardstack),
    closedTabStack: s.closedTabStack.flatMap((entry) => {
      const path = rewrite(entry.path)
      return path === null ? [] : [{ ...entry, path }]
    }),
    pendingJumpLocation: pendingPath ? { ...s.pendingJumpLocation!, path: pendingPath } : null,
    pendingTitleFocusPath: s.pendingTitleFocusPath ? rewrite(s.pendingTitleFocusPath) : null,
    pinnedRefPath: s.pinnedRefPath ? rewrite(s.pinnedRefPath) : null,
    linkPopover: rewriteLinkPopover(s.linkPopover, rewrite),
    ...activeFieldsFrom(ensured.layout, ensured.activePaneId, contents, dirty)
  }
}

/**
 * After a rename, bring the note's leading `# Heading` along with the new
 * filename (#455). Opt-in via the `syncTitleHeadingOnRename` setting; a note
 * with no leading H1 is never given one.
 *
 * Runs for both open and closed notes: an open note goes through the normal
 * buffer + save path so every pane showing it repaints, while a closed one is
 * patched straight on disk rather than being pulled into the buffer map.
 * Callers should refresh notes afterwards so the excerpt catches up.
 */
async function syncHeadingAfterRename(
  meta: NoteMeta,
  get: () => {
    syncTitleHeadingOnRename: boolean
    noteContents: Record<string, NoteContent>
    updateNoteBody: (path: string, body: string) => void
    persistNote: (path: string, duringFolderMutation?: boolean) => Promise<void>
  },
  isCurrent: () => boolean = () => true,
  duringMutation = false
): Promise<void> {
  if (!isCurrent() || !get().syncTitleHeadingOnRename) return
  // Markdown only, and never an Obsidian drawing: those are `.md` files whose
  // headings (`# Excalidraw Data`) are structure, not a title.
  if (!meta.path.toLowerCase().endsWith('.md')) return
  if (isObsidianExcalidrawPath(meta.path)) return
  try {
    const open = get().noteContents[meta.path]
    if (open) {
      if (isObsidianExcalidrawMarkdown(open.body)) return
      const next = retitleLeadingHeading(open.body, meta.title)
      if (next === open.body) return
      get().updateNoteBody(meta.path, next)
      await get().persistNote(meta.path, duringMutation)
      return
    }
    const bridge = window.zen
    const content = await bridge.readNote(meta.path)
    if (!isCurrent() || isObsidianExcalidrawMarkdown(content.body)) return
    const next = retitleLeadingHeading(content.body, meta.title)
    if (next === content.body) return
    await bridge.writeNote(meta.path, next)
  } catch (err) {
    // The rename itself succeeded; a failed heading rewrite must not undo it.
    console.error('syncHeadingAfterRename failed', err)
  }
}

const MAX_DATE_NOTE_PATTERN_HISTORY = 20

function dateNotePatternKey(pattern: DateNotePatternSettings): string {
  return `${pattern.directory}\0${pattern.titlePattern ?? ''}\0${pattern.locale ?? ''}`
}

function currentDailyPatternFromSettings(settings: VaultSettings): DateNotePatternSettings {
  return {
    directory: settings.dailyNotes.directory,
    titlePattern: settings.dailyNotes.titlePattern,
    locale: settings.dailyNotes.locale
  }
}

function currentWeeklyPatternFromSettings(settings: VaultSettings): DateNotePatternSettings {
  return {
    directory: settings.weeklyNotes.directory,
    titlePattern: settings.weeklyNotes.titlePattern,
    locale: settings.weeklyNotes.locale
  }
}

function currentMonthlyPatternFromSettings(settings: VaultSettings): DateNotePatternSettings {
  return {
    directory: settings.monthlyNotes.directory,
    titlePattern: settings.monthlyNotes.titlePattern,
    locale: settings.monthlyNotes.locale
  }
}

function appendDateNotePatternHistory(
  history: readonly DateNotePatternSettings[] | undefined,
  previous: DateNotePatternSettings,
  current: DateNotePatternSettings
): DateNotePatternSettings[] {
  const out: DateNotePatternSettings[] = []
  const seen = new Set([dateNotePatternKey(current)])
  for (const pattern of [previous, ...(history ?? [])]) {
    const key = dateNotePatternKey(pattern)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(pattern)
    if (out.length >= MAX_DATE_NOTE_PATTERN_HISTORY) break
  }
  return out
}

function withDateNotePatternHistory(
  previousSettings: VaultSettings,
  requestedSettings: VaultSettings
): VaultSettings {
  const previous = normalizeVaultSettings(previousSettings)
  const next = normalizeVaultSettings(requestedSettings)
  const previousDaily = currentDailyPatternFromSettings(previous)
  const nextDaily = currentDailyPatternFromSettings(next)
  const previousWeekly = currentWeeklyPatternFromSettings(previous)
  const nextWeekly = currentWeeklyPatternFromSettings(next)
  const previousMonthly = currentMonthlyPatternFromSettings(previous)
  const nextMonthly = currentMonthlyPatternFromSettings(next)

  return {
    ...next,
    dailyNotes: {
      ...next.dailyNotes,
      legacyPatterns:
        previous.dailyNotes.enabled &&
        next.dailyNotes.enabled &&
        dateNotePatternKey(previousDaily) !== dateNotePatternKey(nextDaily)
          ? appendDateNotePatternHistory(
              next.dailyNotes.legacyPatterns,
              previousDaily,
              nextDaily
            )
          : next.dailyNotes.legacyPatterns
    },
    weeklyNotes: {
      ...next.weeklyNotes,
      legacyPatterns:
        previous.weeklyNotes.enabled &&
        next.weeklyNotes.enabled &&
        dateNotePatternKey(previousWeekly) !== dateNotePatternKey(nextWeekly)
          ? appendDateNotePatternHistory(
              next.weeklyNotes.legacyPatterns,
              previousWeekly,
              nextWeekly
            )
          : next.weeklyNotes.legacyPatterns
    },
    monthlyNotes: {
      ...next.monthlyNotes,
      legacyPatterns:
        previous.monthlyNotes.enabled &&
        next.monthlyNotes.enabled &&
        dateNotePatternKey(previousMonthly) !== dateNotePatternKey(nextMonthly)
          ? appendDateNotePatternHistory(
              next.monthlyNotes.legacyPatterns,
              previousMonthly,
              nextMonthly
            )
          : next.monthlyNotes.legacyPatterns
    }
  }
}

/** Ensure `activePaneId` points at a real leaf. Falls back to first leaf. */
function ensureActivePane(
  layout: PaneLayout,
  activePaneId: string
): { layout: PaneLayout; activePaneId: string } {
  if (findLeaf(layout, activePaneId)) return { layout, activePaneId }
  const first = allLeaves(layout)[0]
  return { layout, activePaneId: first?.id ?? activePaneId }
}

// Fresh empty leaf that owns the initial activePaneId. Held in module
// scope so the state initializer below can reference it.
const initialPane = makeLeaf()
const MAX_PREFETCHED_NOTE_CONTENTS = 48
const NOTE_PREFETCH_BATCH_SIZE = 12
const INITIAL_VISIBLE_NOTE_PREFETCH_CRITICAL_BATCH_SIZE = 8
const INITIAL_VISIBLE_NOTE_PREFETCH_BACKGROUND_DELAY_MS = 1_600
const noteReadPromises = new Map<string, Promise<NoteContent>>()
const prefetchedNotePaths: string[] = []

function noteReadCacheKey(
  state: Pick<Store, 'vault' | 'workspaceMode' | 'remoteWorkspaceInfo'>,
  relPath: string
): string {
  return [
    workspaceGeneration(),
    state.workspaceMode,
    state.vault?.root ?? '',
    state.remoteWorkspaceInfo?.baseUrl ?? '',
    state.remoteWorkspaceInfo?.profileId ?? '',
    relPath,
    folderReadVersion(relPath)
  ].join('\0')
}

function clearNoteContentReadCaches(): void {
  noteReadPromises.clear()
  prefetchedNotePaths.length = 0
}

function readNoteContent(relPath: string, state: Store): Promise<NoteContent> {
  if (folderMutationBlocks(relPath)) return Promise.reject(new Error('Folder operation in progress'))
  const version = folderReadVersion(relPath)
  const cacheKey = noteReadCacheKey(state, relPath)
  const pending = noteReadPromises.get(cacheKey)
  if (pending) return pending

  const next = window.zen.readNote(relPath).then((content) => {
    if (folderMutationBlocks(relPath) || folderReadVersion(relPath) !== version)
      throw new Error('Folder changed while loading this note')
    return content
  }).finally(() => {
    noteReadPromises.delete(cacheKey)
  })
  noteReadPromises.set(cacheKey, next)
  return next
}

function rememberPrefetchedPath(path: string): void {
  const existing = prefetchedNotePaths.indexOf(path)
  if (existing >= 0) prefetchedNotePaths.splice(existing, 1)
  prefetchedNotePaths.push(path)
}

/**
 * Notes whose cached content the link popover still needs. The popover edits
 * a note through `noteContents`, like any pane, but no pane may have that
 * note open, and every cache prune drops unreferenced paths. A closed
 * popover keeps its note held until the last edit is saved: dropping the
 * cache first would leave the debounced save nothing to write.
 */
const closingLinkPopoverPaths = new Set<string>()

function linkPopoverHeldPaths(s: Pick<Store, 'linkPopover'>): string[] {
  const held = [...closingLinkPopoverPaths]
  if (s.linkPopover?.path) held.push(s.linkPopover.path)
  return held
}

function linkPopoverHolds(s: Pick<Store, 'linkPopover'>, path: string): boolean {
  return s.linkPopover?.path === path || closingLinkPopoverPaths.has(path)
}

function rewriteLinkPopover(
  popover: LinkPopoverState | null,
  rewrite: (path: string) => string | null
): LinkPopoverState | null {
  if (!popover?.path) return popover
  const path = rewrite(popover.path)
  if (path === null) return null
  return path === popover.path ? popover : { ...popover, path }
}

/**
 * Let go of a note the link popover stopped showing (closed, or replaced by
 * another link's note): save its last edit, then drop the cached copy unless
 * something else shows it, so a later open reads it fresh from disk, as
 * closing a tab does. The caller adds `path` to `closingLinkPopoverPaths`
 * before clearing the popover, which keeps the cache alive until the save.
 */
async function releaseLinkPopoverNote(path: string): Promise<void> {
  const store = useStore
  try {
    if (store.getState().noteDirty[path]) await store.getState().persistNote(path)
  } finally {
    closingLinkPopoverPaths.delete(path)
    store.setState((s) => {
      const referenced =
        s.selectedPath === path ||
        s.pinnedRefPath === path ||
        linkPopoverHolds(s, path) ||
        allLeaves(s.paneLayout).some((leaf) => leaf.tabs.includes(path))
      if (referenced || s.noteDirty[path] || !s.noteContents[path]) return {}
      const { [path]: _drop, ...contents } = s.noteContents
      const { [path]: _d, ...dirty } = s.noteDirty
      void _drop
      void _d
      return { noteContents: contents, noteDirty: dirty }
    })
  }
}

/** Bumped by every popover open and close, so a slow note read that loses
 *  the race to a close (the pointer left first) does not reopen it. */
let linkPopoverRequest = 0
let linkPopoverSerial = 0

function prunePrefetchedContents(s: Store): Partial<Store> {
  if (prefetchedNotePaths.length <= MAX_PREFETCHED_NOTE_CONTENTS) return {}

  const contents = { ...s.noteContents }
  const dirty = { ...s.noteDirty }
  while (prefetchedNotePaths.length > MAX_PREFETCHED_NOTE_CONTENTS) {
    const path = prefetchedNotePaths.shift()
    if (!path) continue
    const referenced =
      s.selectedPath === path ||
      s.pinnedRefPath === path ||
      linkPopoverHolds(s, path) ||
      allLeaves(s.paneLayout).some((leaf) => leaf.tabs.includes(path))
    if (referenced || dirty[path]) continue
    delete contents[path]
    delete dirty[path]
  }

  return { noteContents: contents, noteDirty: dirty }
}

function initialVisibleNotePrefetchPaths(state: Pick<Store, 'notes' | 'noteSortOrder'>): string[] {
  return selectInitialVisibleNotePrefetchPaths(state.notes, state.noteSortOrder)
}

async function prefetchInitialVisibleNotes(state: Store): Promise<void> {
  const paths = initialVisibleNotePrefetchPaths(state)
  if (paths.length === 0) return

  const existing = new Set(Object.keys(state.noteContents))
  const livePaths = new Set(state.notes.map((note) => note.path))
  const candidates = paths
    .filter((path) => livePaths.has(path))
    .filter((path) => !isWorkspaceVirtualTabPath(path))
    .filter((path) => !existing.has(path))
    .slice(0, INITIAL_VISIBLE_NOTE_PREFETCH_BATCH_SIZE)

  if (candidates.length === 0) return

  const criticalCandidates = candidates.slice(0, INITIAL_VISIBLE_NOTE_PREFETCH_CRITICAL_BATCH_SIZE)
  const backgroundCandidates = candidates.slice(criticalCandidates.length)
  const scheduleBackgroundPrefetch = (): void => {
    if (backgroundCandidates.length === 0) return
    window.setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(
          () => useStore.getState().prefetchNotes(backgroundCandidates),
          { timeout: 2_000 }
        )
        return
      }
      useStore.getState().prefetchNotes(backgroundCandidates)
    }, INITIAL_VISIBLE_NOTE_PREFETCH_BACKGROUND_DELAY_MS)
  }

  const startedAt = performance.now()
  if (criticalCandidates.length > 0) {
    useStore.getState().prefetchNotes(criticalCandidates)
  }
  recordRendererPerf('store.initial-prefetch', performance.now() - startedAt, {
    requested: criticalCandidates.length,
    backgroundQueued: backgroundCandidates.length,
    mode: 'scheduled'
  })
  scheduleBackgroundPrefetch()
}

/**
 * The workspace with `path` gone: its tabs closed, its buffer and dirty flag
 * dropped, the reference pane unpinned if it was showing it. The one shape
 * trashing, archiving and deleting a note all leave behind.
 */
function withoutNoteInWorkspace(s: Store, path: string): Partial<Store> {
  const nextLayout = rewritePathsInTree(s.paneLayout, (p) => (p === path ? null : p))
  const ensured = ensureActivePane(nextLayout, s.activePaneId)
  const { [path]: _drop, ...contents } = s.noteContents
  const { [path]: _d, ...dirty } = s.noteDirty
  void _drop
  void _d
  return {
    paneLayout: ensured.layout,
    activePaneId: ensured.activePaneId,
    noteContents: contents,
    noteDirty: dirty,
    pendingJumpLocation: null,
    pinnedRefPath: s.pinnedRefPath === path ? null : s.pinnedRefPath,
    linkPopover: s.linkPopover?.path === path ? null : s.linkPopover,
    ...activeFieldsFrom(ensured.layout, ensured.activePaneId, contents, dirty)
  }
}

/**
 * Give the open vault the name its settings say (#692): the display name when
 * there is one, else the folder's own, read off the root the way main does.
 * Runs after every settings save and every external vault.json change, so
 * the header, title bar and note-list heading move with the file. A plain
 * `set`, not `setVault`: a renamed vault is the same vault.
 */
function applyVaultNameFromSettings(settings: VaultSettings): void {
  const vault = useStore.getState().vault
  if (!vault) return
  const name = resolveVaultName(settings.displayName, vaultFolderName(vault))
  if (name === vault.name) return
  useStore.setState({ vault: { ...vault, name } })
}

export const useStore = create<Store>((set, get) => {
  // A save retry belongs to the vault and host the save failed in, and its
  // timer can outlive both: a vault switch clears `noteSaveErrors` but not
  // the timer, and a context taken only when it fires would accept whatever
  // host is live by then, writing the old buffer through it.
  const scheduleSaveRetry = (failedPath: string, delayMs: number): void => {
    const pendingRetry = saveRetryTimers.get(failedPath)
    if (pendingRetry) clearTimeout(pendingRetry)
    const scheduledIn = captureFolderActionContext(get)
    saveRetryTimers.set(
      failedPath,
      setTimeout(() => {
        saveRetryTimers.delete(failedPath)
        if (!scheduledIn()) {
          clearSaveRetry(failedPath)
          dismissSaveFailureToast(failedPath)
          return
        }
        void get().retryFailedSaves([failedPath])
      }, delayMs)
    )
  }

  // The buffer is now the only copy of these edits (#1108): say so where
  // the note is, and keep trying, quickly at first, then once a minute.
  // Before this the failure went to the console only, nothing retried, and
  // the edits died with the window even after the server came back.
  const recordSaveFailure = (failedPath: string, err: unknown): void => {
    if (!get().noteDirty[failedPath]) return
    const message = humanIpcError(err, 'The note could not be saved.')
    const first = !(failedPath in get().noteSaveErrors)
    set((cur) => ({ noteSaveErrors: { ...cur.noteSaveErrors, [failedPath]: message } }))
    const attempt = saveRetryAttempts.get(failedPath) ?? 0
    saveRetryAttempts.set(failedPath, attempt + 1)
    // A conditional write the server refused because someone saved the note
    // a moment ago is not an outage: the server is right there, and the
    // retry reads their version and keeps it beside ours. Go again at once,
    // a few times; past that, back off like any other failure.
    const conflict = isNoteChangedOnServerError(err) && attempt < SAVE_CONFLICT_IMMEDIATE_RETRIES
    scheduleSaveRetry(failedPath, conflict ? 0 : saveRetryDelay(attempt))
    if (first) {
      const toast = `Couldn’t save “${noteTitleForToast(get, failedPath)}”. Your changes are kept here and ZenNotes keeps trying.`
      saveFailureToasts.set(failedPath, toast)
      useToastStore.getState().addToast(toast, 'error')
    }
  }

  const mutateNoteImpl = async (
    path: string,
    mutate: () => Promise<NoteMeta | null>,
    hostIsCurrent?: () => boolean,
    rename = false,
    rowActionOwner?: string
  ): Promise<NoteMeta | null> => {
    const isCurrent = captureFolderActionContext(get, hostIsCurrent)
    const canReconcile = captureFolderActionContext(get)
    if (!isCurrent()) return null
    if (inFlightTaskMutations.size > 0 || taskMutationQueues.size > 0)
      throw new Error('Wait for pending task changes to finish before changing this note')
    let result: NoteMeta | null = null
    // Rename can rewrite links anywhere in the vault, including buffers edited
    // while the host is working. Hold those saves until their links are updated.
    try {
      await mutateFolderContents(get, rename ? '' : path, isCurrent, canReconcile, async () => {
        const notesBefore = get().notes
        result = await mutate()
        if (!canReconcile()) return
        if (rename && result && result.path !== path)
          pendingNoteRename = {
            oldPath: path,
            nextPath: result.path,
            title: result.title,
            notesBefore,
            isCurrent: canReconcile
          }
        const nextPath = result?.path ?? null
        noteIndexRequest += 1
        taskIndexRevision += 1
        if (nextPath) folderReadVersions.set(nextPath, (folderReadVersions.get(nextPath) ?? 0) + 1)
        set((s) => {
          const rewritten = rewriteFolderWorkspace(s, path, nextPath)
          const manualNoteOrder = { ...rewritten.manualNoteOrder }
          const parent = parentDirOf(path)
          const nextParent = nextPath ? parentDirOf(nextPath) : null
          if (nextParent !== parent && s.manualNoteOrder[parent]?.includes(path)) {
            manualNoteOrder[parent] = s.manualNoteOrder[parent].filter((value) => value !== path)
            if (nextParent !== null)
              manualNoteOrder[nextParent] = [
                ...(manualNoteOrder[nextParent] ?? []).filter((value) => value !== nextPath),
                nextPath!
              ]
          }
          const contents = rewritten.noteContents!
          if (rename) {
            for (const [owner, content] of Object.entries(contents)) {
              const body = rewriteRenamingBody(owner, content.body, content.folder)
              if (body !== content.body) {
                contents[owner] = { ...content, body }
                rewritten.noteDirty![owner] = true
              }
            }
          }
          if (result && contents[result.path])
            contents[result.path] = { ...contents[result.path], ...result }
          return {
            ...rewritten,
            manualNoteOrder,
            notes: result
              ? replaceNoteMeta(s.notes, path, result)
              : s.notes.filter((note) => note.path !== path),
            vaultTasks: rewritten.vaultTasks!.map((task) =>
              result && task.sourcePath === result.path
                ? { ...task, noteFolder: result.folder, noteTitle: result.title }
                : task
            ),
            ...activeFieldsFrom(
              rewritten.paneLayout!,
              rewritten.activePaneId!,
              contents,
              rewritten.noteDirty!
            )
          }
        })
        savePrefs(collectPrefs(get()))
        writeManualOrder(get().vault?.root ?? '', get().manualNoteOrder)
        await get().applyFavorites(
          nextPath && result?.folder !== 'trash'
            ? rewriteFavoriteNotePath(get().vaultSettings.favorites, path, nextPath)
            : get().vaultSettings.favorites.filter((favorite) => favorite !== path)
        )
        if (rename && result) await syncHeadingAfterRename(result, get, canReconcile, true)
        if (isCurrent()) await get().refreshNotes()
        return rename ? '' : nextPath
      }, rowActionOwner)
    } finally {
      if (rename && pendingNoteRename?.isCurrent === canReconcile) pendingNoteRename = null
    }
    if (isCurrent() && tasksSurfaceVisible(get())) await get().refreshTasks()
    if (rename && isCurrent() && Object.values(get().noteDirty).some(Boolean))
      throw new Error(
        'The rename finished, but notes still have unsaved changes. Retry saving before leaving the vault.'
      )
    const finalMeta = result as NoteMeta | null
    if (!rename && canReconcile() && finalMeta && get().noteDirty[finalMeta.path])
      throw new Error('The note moved, but it still has unsaved changes. Save it before closing it.')
    return result
  }

  const renameFolderImpl = async (
    folder: NoteFolder,
    oldSubpath: string,
    oldPrefix: string,
    rename: () => Promise<{ subpath: string; prefix: string }>,
    hostIsCurrent?: () => boolean
  ): Promise<void> => {
    const isCurrent = captureFolderActionContext(get, hostIsCurrent)
    const canReconcile = captureFolderActionContext(get)
    if (!isCurrent()) return
    await mutateFolderContents(get, oldPrefix, isCurrent, canReconcile, async () => {
      const { subpath: newSubpath, prefix: newPrefix } = await rename()
      if (!canReconcile()) return
      noteIndexRequest += 1
      taskIndexRevision += 1
      assetIndexRequest += 1
      set((s) => ({
        ...rewriteFolderWorkspace(s, oldPrefix, newPrefix),
        view:
          s.view.kind === 'folder' &&
          s.view.folder === folder &&
          (s.view.subpath === oldSubpath || s.view.subpath.startsWith(`${oldSubpath}/`))
            ? { ...s.view, subpath: newSubpath + s.view.subpath.slice(oldSubpath.length) }
            : s.view,
        notes: s.notes.map((note) =>
          note.path.startsWith(oldPrefix)
            ? { ...note, path: newPrefix + note.path.slice(oldPrefix.length) }
            : note
        ),
        folders: s.folders.map((entry) =>
          entry.folder === folder &&
          (entry.subpath === oldSubpath || entry.subpath.startsWith(`${oldSubpath}/`))
            ? { ...entry, subpath: newSubpath + entry.subpath.slice(oldSubpath.length) }
            : entry
        ),
        vaultSettings: {
          ...s.vaultSettings,
          folderIcons: rewriteFolderIconsForRename(
            s.vaultSettings.folderIcons,
            folder,
            oldSubpath,
            newSubpath
          ),
          folderColors: rewriteFolderColorsForRename(
            s.vaultSettings.folderColors,
            folder,
            oldSubpath,
            newSubpath
          ),
          // Main rewrote the Tasks folder lists on disk; mirror that here, or
          // the next toggle would write the old paths back.
          tasks: rewriteTasksFoldersForRename(
            s.vaultSettings.tasks,
            oldPrefix.replace(/\/$/, ''),
            newPrefix.replace(/\/$/, '')
          ),
          // So did the template folder (#1024), an on-disk path as well.
          templates: rewriteTemplateFolderForRename(
            s.vaultSettings.templates,
            oldPrefix.replace(/\/$/, ''),
            newPrefix.replace(/\/$/, '')
          ),
          // And the one line a day journal, whose name is its folder's.
          oneLine: rewriteOneLineForRename(
            s.vaultSettings.oneLine,
            folder,
            oldSubpath,
            newSubpath
          )
        }
      }))
      savePrefs(collectPrefs(get()))
      writeManualOrder(get().vault?.root ?? '', get().manualNoteOrder)
      await get().applyFavorites(
        rewriteFavoritesForFolderRename(
          get().vaultSettings.favorites,
          folder,
          oldSubpath,
          newSubpath,
          oldPrefix,
          newPrefix
        )
      )
      if (!isCurrent()) return newPrefix
      await get().refreshNotes()
      if (!isCurrent()) return newPrefix
      return newPrefix
    })
  }

  const selectNoteImpl = async (
    relPath: string | null,
    historyMode: 'push' | 'preserve' = 'push',
    opts?: { preview?: boolean }
  ): Promise<boolean> => {
    const isCurrent = captureNavigationContext()
    if (!isCurrent()) return false
    const startedAt = performance.now()
    const state = get()
    const activeLeaf = findLeaf(state.paneLayout, state.activePaneId)
    if (!activeLeaf) return false

    // Preview opens reuse the pane's preview slot; permanent opens promote
    // the path if it was previously sitting in that slot.
    const addTabToLeaf = (l: PaneLeaf, path: string): PaneLeaf =>
      opts?.preview
        ? leafWithPreviewTab(l, path)
        : leafWithPromotedTab(leafWithAddedTab(l, path), path)

    if (!relPath) {
      const nextLayout =
        updateLeaf(state.paneLayout, activeLeaf.id, (l) => ({
          ...l,
          tabs: [],
          activeTab: null
        })) ?? makeLeaf()
      // If the tree lost the active leaf (shouldn't here, but defensively),
      // pin active to a surviving leaf.
      const ensured = ensureActivePane(nextLayout, state.activePaneId)
      const active = activeFieldsFrom(
        ensured.layout,
        ensured.activePaneId,
        state.noteContents,
        state.noteDirty
      )
      set({
        paneLayout: ensured.layout,
        activePaneId: ensured.activePaneId,
        ...active,
        loadingNote: false,
        pendingJumpLocation: null
      })
      return true
    }

    if (isWorkspaceVirtualTabPath(relPath)) {
      if (
        state.selectedPath &&
        state.selectedPath !== relPath &&
        !isWorkspaceVirtualTabPath(state.selectedPath) &&
        state.noteDirty[state.selectedPath]
      ) {
        await get().persistNote(state.selectedPath)
      if (!isCurrent()) return false
      }
      const latest = get()
      const leafNow = findLeaf(latest.paneLayout, latest.activePaneId)
      if (!leafNow) return false
      const nextLayout =
        updateLeaf(latest.paneLayout, leafNow.id, (l) => leafWithAddedTab(l, relPath)) ??
        latest.paneLayout
      set({
        paneLayout: nextLayout,
        loadingNote: false,
        pendingJumpLocation: null,
        ...activeFieldsFrom(nextLayout, latest.activePaneId, latest.noteContents, latest.noteDirty)
      })
      recordRendererPerf('note.open.virtual', performance.now() - startedAt, {
        path: relPath
      })
      return true
    }

    if (
      activeLeaf.activeTab === relPath &&
      state.noteContents[relPath] &&
      !state.loadingNote
    ) {
      if (!activeLeaf.tabs.includes(relPath)) {
        const layout =
          updateLeaf(state.paneLayout, activeLeaf.id, (l) => addTabToLeaf(l, relPath)) ??
          state.paneLayout
        set({
          paneLayout: layout,
          ...activeFieldsFrom(layout, state.activePaneId, state.noteContents, state.noteDirty)
        })
      } else if (!opts?.preview && activeLeaf.previewTab === relPath) {
        // Permanent re-open of the tab that is currently previewing (e.g.
        // double-click or Enter right after a single click) promotes it.
        const layout =
          updateLeaf(state.paneLayout, activeLeaf.id, (l) =>
            leafWithPromotedTab(l, relPath)
          ) ?? state.paneLayout
        set({ paneLayout: layout })
      }
      recordRendererPerf('note.open.cached', performance.now() - startedAt, {
        path: relPath
      })
      return true
    }

    if (state.noteContents[relPath]) {
      const nextLayout =
        updateLeaf(state.paneLayout, activeLeaf.id, (l) => addTabToLeaf(l, relPath)) ??
        state.paneLayout
      set({
        paneLayout: nextLayout,
        ...(historyMode === 'push'
          ? noteHistoryAfterJump(state, relPath)
          : { noteBackstack: state.noteBackstack, noteForwardstack: state.noteForwardstack }),
        pendingJumpLocation: null,
        loadingNote: false,
        ...activeFieldsFrom(nextLayout, state.activePaneId, state.noteContents, state.noteDirty)
      })
      recordRendererPerf('note.open.cached', performance.now() - startedAt, {
        path: relPath
      })
      return true
    }

    // Flush pending save for whatever was focused before switching away.
    if (
      state.selectedPath &&
      state.selectedPath !== relPath &&
      !isWorkspaceVirtualTabPath(state.selectedPath) &&
      state.noteDirty[state.selectedPath]
    ) {
      await get().persistNote(state.selectedPath)
      if (!isCurrent()) return false
    }

    const latest = get()
    const { noteBackstack: nextBackstack, noteForwardstack: nextForwardstack } =
      historyMode === 'push'
        ? noteHistoryAfterJump(latest, relPath)
        : { noteBackstack: latest.noteBackstack, noteForwardstack: latest.noteForwardstack }

    set({ loadingNote: true })
    try {
      const readScopeKey = noteReadCacheKey(latest, relPath)
      const content = await readNoteContent(relPath, latest)
      const s = get()
      if (!isCurrent()) return false
      if (noteReadCacheKey(s, relPath) !== readScopeKey) {
        set({ loadingNote: false })
        return false
      }
      const leafNow = findLeaf(s.paneLayout, s.activePaneId)
      if (!leafNow) {
        set({ loadingNote: false })
        return false
      }
      const nextLayout =
        updateLeaf(s.paneLayout, leafNow.id, (l) => addTabToLeaf(l, relPath)) ??
        s.paneLayout
      const contents = { ...s.noteContents, [relPath]: content }
      const dirty = { ...s.noteDirty, [relPath]: false }
      set({
        paneLayout: nextLayout,
        noteContents: contents,
        noteDirty: dirty,
        loadingNote: false,
        ...activeFieldsFrom(nextLayout, s.activePaneId, contents, dirty),
        noteBackstack: nextBackstack,
        noteForwardstack: nextForwardstack,
        pendingJumpLocation: null
      })
      recordRendererPerf('note.open.uncached', performance.now() - startedAt, {
        path: relPath
      })
      return true
    } catch (err) {
      recordRendererPerf('note.open.error', performance.now() - startedAt, {
        path: relPath
      })
      console.error('readNote failed', err)
      if (!isCurrent()) return false
      set({ loadingNote: false, pendingJumpLocation: null })
      return false
    }
  }

  const jumpThroughNoteHistory = async (direction: 'back' | 'forward'): Promise<void> => {
    const isCurrent = captureNavigationContext()
    if (!isCurrent()) return
    const state = get()
    const source =
      direction === 'back' ? [...state.noteBackstack] : [...state.noteForwardstack]
    if (source.length === 0) return

    if (state.selectedPath && state.noteDirty[state.selectedPath]) {
      await get().persistNote(state.selectedPath)
      if (!isCurrent()) return
    }

    set({ loadingNote: true })
    while (source.length > 0) {
      const target = source.pop() ?? null
      if (!target || target.path === get().selectedPath || !isJumpHistoryTabPath(target.path)) {
        continue
      }
      // A virtual surface in the history — a database grid a record page was
      // opened from, or the Tasks/Tags view (#633). Reopen the tab instead of
      // loading note content, and record the current location on the opposite
      // stack so the jump stays reversible.
      if (isWorkspaceVirtualTabPath(target.path)) {
        const latest = get()
        const opposite =
          direction === 'back' ? latest.noteForwardstack : latest.noteBackstack
        const nextOpposite = appendNoteJumpHistory(opposite, captureNoteJumpLocation(latest))
        set({
          loadingNote: false,
          pendingJumpLocation: null,
          noteBackstack: direction === 'back' ? source : nextOpposite,
          noteForwardstack: direction === 'back' ? nextOpposite : source
        })
        // Tasks/Tags go through focusTabInPane, which carries each panel's
        // reopen semantics (focus claim, task refresh) and records no history
        // of its own; database surfaces keep their selectNote path.
        if (isDatabaseSurfaceTabPath(target.path)) {
          await selectNoteImpl(target.path, 'preserve')
        } else {
          await get().focusTabInPane(latest.activePaneId, target.path)
        }
        return
      }
      try {
        const scope = noteReadCacheKey(get(), target.path)
        const content = await readNoteContent(target.path, get())
        if (!isCurrent() || noteReadCacheKey(get(), target.path) !== scope) return
        const latest = get()
        const leaf = findLeaf(latest.paneLayout, latest.activePaneId)
        if (!leaf) continue
        const currentSnapshot = captureNoteJumpLocation(latest)
        const opposite =
          direction === 'back' ? latest.noteForwardstack : latest.noteBackstack
        const nextOpposite = appendNoteJumpHistory(opposite, currentSnapshot)
        const nextLayout =
          updateLeaf(latest.paneLayout, leaf.id, (l) => leafWithAddedTab(l, target.path)) ??
          latest.paneLayout
        const contents = { ...latest.noteContents, [target.path]: content }
        const dirty = { ...latest.noteDirty, [target.path]: false }
        set({
          paneLayout: nextLayout,
          noteContents: contents,
          noteDirty: dirty,
          loadingNote: false,
          pendingJumpLocation: target,
          noteBackstack: direction === 'back' ? source : nextOpposite,
          noteForwardstack: direction === 'back' ? nextOpposite : source,
          ...activeFieldsFrom(nextLayout, latest.activePaneId, contents, dirty)
        })
        return
      } catch (err) {
        console.error(`jump ${direction} readNote failed`, err)
        if (!isCurrent()) return
      }
    }

    set({
      loadingNote: false,
      pendingJumpLocation: null,
      noteBackstack: direction === 'back' ? [] : state.noteBackstack,
      noteForwardstack: direction === 'forward' ? [] : state.noteForwardstack
    })
  }

  const scheduleAssetsRefreshForVault = (vault: VaultInfo): void => {
    window.setTimeout(() => {
      if (get().vault?.root !== vault.root) return
      void get().refreshAssets()
    }, 2000)
  }

  const restoreWorkspaceForVault = async (vault: VaultInfo, named?: WorkspaceSnapshot): Promise<void> => {
    const startedAt = performance.now()
    // Overlay this vault's per-vault view overrides onto the live prefs — only
    // in per-vault scope; in 'global' scope the global prefs win. (#292)
    if (!named && get().viewSettingsScope === 'vault') {
      const viewOverlay = viewPrefsFromVault(get().vaultSettings)
      if (Object.keys(viewOverlay).length > 0) set(viewOverlay)
    }
    // Prefer the synced .zennotes/workspace.json when it's newer than the local
    // cache, so opening a vault on another machine restores its workspace. (#292)
    const rawSnapshot = named ?? await loadBestWorkspaceSnapshot(vault.root)
    if (!rawSnapshot || typeof rawSnapshot !== 'object') {
      set({
        collapsedFolders: computeStartupCollapsedFolders(
          get().folders,
          get().vaultSettings,
          null
        ),
        workspaceRestored: true
      })
      scheduleAssetsRefreshForVault(vault)
      recordRendererPerf('workspace.restore.empty', performance.now() - startedAt)
      return
    }

    const snapshot = rawSnapshot as Partial<WorkspaceSnapshot>
    let layout = sanitizeWorkspaceLayout(snapshot.paneLayout)
    if (named) {
      const paths = new Set(get().notes.map((note) => note.path))
      layout = rewritePathsInTree(layout, (path) =>
        paths.has(path) || isWorkspaceVirtualTabPath(path) ? path : null
      )
    }
    // A workspace saved while Workflows was on (or synced from a machine where
    // it still is) must not resurrect the canvas for someone who turned the
    // feature off.
    if (!get().workflowsEnabled) {
      layout = rewritePathsInTree(layout, (path) => (isWorkflowsTabPath(path) ? null : path))
    }
    if (!get().atlasEnabled) {
      layout = rewritePathsInTree(layout, (path) => (isAtlasTabPath(path) ? null : path))
    }
    if (!get().oneLineEnabled) {
      layout = rewritePathsInTree(layout, (path) => (isOneLineTabPath(path) ? null : path))
    }
    const unreadable = new Set<string>()
    const contents: Record<string, NoteContent> = {}
    const dirty: Record<string, boolean> = {}
    const pathsToLoad = initialWorkspaceRestoreContentPaths(layout)

    await Promise.all(
      pathsToLoad.map(async (path) => {
        try {
          contents[path] = await readNoteContent(path, get())
          dirty[path] = false
        } catch (err) {
          unreadable.add(path)
          console.error('restoreWorkspace readNote failed', err)
        }
      })
    )

    if (unreadable.size > 0) {
      layout = rewritePathsInTree(layout, (path) => (unreadable.has(path) ? null : path))
    }

    const ensured = ensureActivePane(
      layout,
      typeof snapshot.activePaneId === 'string' ? snapshot.activePaneId : ''
    )
    const active = activeFieldsFrom(ensured.layout, ensured.activePaneId, contents, dirty)
    const restoredView = normalizeWorkspaceView(snapshot.view)
    const nextView: View = active.selectedPath
      ? restoredView
      : { kind: 'folder', folder: 'inbox', subpath: '' }
    const collapsedFolders = computeStartupCollapsedFolders(
      get().folders,
      get().vaultSettings,
      active.selectedPath
    )

    set({
      paneLayout: ensured.layout,
      activePaneId: ensured.activePaneId,
      noteContents: contents,
      noteDirty: dirty,
      view: nextView,
      sidebarOpen:
        typeof snapshot.sidebarOpen === 'boolean'
          ? snapshot.sidebarOpen
          : get().sidebarOpen,
      noteListOpen:
        typeof snapshot.noteListOpen === 'boolean'
          ? snapshot.noteListOpen
          : get().noteListOpen,
      selectedTags: normalizeWorkspaceTags(snapshot.selectedTags),
      // Replaced, not merged: whatever the store held belonged to the panes of
      // the vault that was open before this one.
      panePanels: panePanelsFromSnapshot(
        snapshot.panePanels,
        new Set(allLeaves(ensured.layout).map((leaf) => leaf.id))
      ),
      collapsedFolders: named ? get().collapsedFolders : collapsedFolders,
      ...(named && {
        zenMode: false,
        zenRestoreState: null,
        sidebarWidth: typeof named.sidebarWidth === 'number'
          ? Math.min(520, Math.max(160, named.sidebarWidth)) : get().sidebarWidth,
        noteListWidth: typeof named.noteListWidth === 'number'
          ? Math.min(560, Math.max(200, named.noteListWidth)) : get().noteListWidth,
        panelWidths: normalizePanelWidths(named.panelWidths)
      }),
      workspaceRestored: true,
      ...active
    })
    scheduleAssetsRefreshForVault(vault)
    recordRendererPerf('workspace.restore', performance.now() - startedAt, {
      panes: allLeaves(ensured.layout).length,
      eagerNotes: pathsToLoad.length
    })
  }

  /** #564: the saved workspace snapshot is tiny next to the note index, so the
   *  tabs paint first and the vault scan lands afterwards. The snapshot is
   *  trusted up front; once the listing arrives, `refreshNotes` prunes tabs
   *  whose notes are gone (with the #384 guard against transient wipes), the
   *  freshly discovered folders join the startup-collapsed set, and background
   *  tabs get the deferred content warm-up the restore itself skipped. */
  const openVaultWorkspace = async (vault: VaultInfo): Promise<void> => {
    await restoreWorkspaceForVault(vault)
    await refreshVaultIndexes()
    if (get().vault?.root !== vault.root) return
    // The snapshot was trusted before the index existed; now that the real
    // listing is here, run the strict check the pre-2.27 restore order gave
    // for free: every restored tab whose note never materialized is closed,
    // active or not. refreshNotes cannot do this on its own (its mid-save
    // exemption and the #384 transient-wipe guard both assume the tabs they
    // keep were verified once), so a snapshot synced from another machine
    // would otherwise leave ghost tabs alive for the whole session. Dirty
    // tabs stay (unsaved edits beat a stale listing), and an empty listing
    // skips the pass: it is indistinguishable from a failed one (#384).
    set((s) => {
      if (s.notes.length === 0) return {}
      const existing = new Set(s.notes.map((note) => note.path))
      const keepTab = (path: string): boolean =>
        existing.has(path) || isWorkspaceVirtualTabPath(path) || s.noteDirty[path] === true
      const stale = allLeaves(s.paneLayout)
        .flatMap((leaf) => leaf.tabs)
        .filter((tab) => !keepTab(tab))
      if (stale.length === 0) return {}
      const validated = rewritePathsInTree(s.paneLayout, (path) =>
        keepTab(path) ? path : null
      )
      const ensured = ensureActivePane(validated, s.activePaneId)
      return {
        paneLayout: ensured.layout,
        activePaneId: ensured.activePaneId,
        ...activeFieldsFrom(ensured.layout, ensured.activePaneId, s.noteContents, s.noteDirty)
      }
    })
    // The same listing retires panel memory for notes that are gone (deleted on
    // another machine, or outside the app), so the synced snapshot cannot
    // collect dead paths forever. Same empty-listing guard as above. (#794)
    set((s) => {
      if (s.notes.length === 0) return {}
      const existing = new Set(s.notes.map((note) => note.path))
      const pruned = prunePanePanels(s.panePanels, (path) => existing.has(path))
      return pruned === s.panePanels ? {} : { panePanels: pruned }
    })
    const s = get()
    // Folder rows did not exist while the workspace painted, so collapse the
    // ones the index just discovered. Quick Notes and Inbox were decided at
    // restore time (and may have been toggled since), so they stay untouched.
    const startupCollapsed = computeStartupCollapsedFolders(
      s.folders,
      s.vaultSettings,
      s.selectedPath
    )
    const discovered = startupCollapsed.filter(
      (key) => key !== 'quick:' && key !== 'inbox:' && !s.collapsedFolders.includes(key)
    )
    if (discovered.length > 0) {
      set({ collapsedFolders: [...s.collapsedFolders, ...discovered] })
    }
    const prefetchPaths = workspaceRestorePrefetchContentPaths(
      get().paneLayout,
      new Set(get().notes.map((note) => note.path)),
      new Set(Object.keys(get().noteContents))
    )
    if (prefetchPaths.length > 0) {
      window.setTimeout(() => get().prefetchNotes(prefetchPaths), 120)
    }
  }

  const initImpl = async (): Promise<void> => {
    if (get().initialized) return
    const startedAt = performance.now()
    set({ initialized: true })
    let initializedVault = false
    try {
      const remoteWorkspaceProfilesPromise = get().refreshRemoteWorkspaceProfiles()
      const localVaultsPromise = get().refreshLocalVaults()
      const [bootWorkspaceInfo, serverCapabilities] = await Promise.all([
        get().refreshWorkspaceContext(),
        window.zen.getServerCapabilities().catch(() => null)
      ])
      if (!(await ensureWebServerSession(serverCapabilities))) {
        void remoteWorkspaceProfilesPromise
        void localVaultsPromise
        set({
          workspaceMode: workspaceModeFrom(bootWorkspaceInfo),
          remoteWorkspaceInfo: bootWorkspaceInfo,
          workspaceSetupError: null,
          workspaceRestored: true,
          vaultSettings: DEFAULT_VAULT_SETTINGS
        })
        recordRendererPerf('store.init', performance.now() - startedAt, {
          hasVault: false
        })
        return
      }
      const vault = await window.zen.getCurrentVault()
      // getCurrentVault is what connects a configured remote workspace, so
      // the info fetched above predates the connection: its capabilities and
      // bootError are still null, and keeping it would leave Settings
      // believing the server advertises nothing (#723). Ask again now that
      // the answer exists.
      const remoteWorkspaceInfo = bootWorkspaceInfo
        ? await get().refreshWorkspaceContext()
        : bootWorkspaceInfo
      void remoteWorkspaceProfilesPromise
      void localVaultsPromise
      if (vault) {
        const vaultSettings = normalizeVaultSettings(await window.zen.getVaultSettings())
        set({
          vault,
          workspaceMode: workspaceModeFrom(remoteWorkspaceInfo),
          remoteWorkspaceInfo,
          workspaceSetupError: null,
          vaultSettings,
          workspaceRestored: false
        })
        await openVaultWorkspace(vault)
        await prefetchInitialVisibleNotes(get())
        initializedVault = true
      } else {
        set({
          workspaceMode: workspaceModeFrom(remoteWorkspaceInfo),
          remoteWorkspaceInfo,
          workspaceSetupError: null,
          workspaceRestored: true,
          vaultSettings: DEFAULT_VAULT_SETTINGS
        })
      }
    } catch (err) {
      console.error('init failed', err)
      set({
        workspaceMode: 'local',
        remoteWorkspaceInfo: null,
        workspaceSetupError:
          window.zen.getAppInfo().runtime === 'web' ? describeWebServerSetupError(err) : null,
        workspaceRestored: true,
        vaultSettings: DEFAULT_VAULT_SETTINGS
      })
    }
    recordRendererPerf('store.init', performance.now() - startedAt, {
      hasVault: initializedVault
    })
    // Default focus to the sidebar so j/k navigation works immediately
    if (get().sidebarOpen && !get().focusedPanel) {
      set({ focusedPanel: 'sidebar' })
    }
    // Restore the pinned reference note by loading its content — the
    // path survived in prefs; `refreshNotes` has already confirmed it
    // still exists and otherwise cleared `pinnedRefPath`.
    const pinnedPath = get().pinnedRefPath
    if (pinnedPath && !get().noteContents[pinnedPath]) {
      try {
        const content = await readNoteContent(pinnedPath, get())
        set((s) => ({
          noteContents: { ...s.noteContents, [pinnedPath]: content },
          noteDirty: { ...s.noteDirty, [pinnedPath]: false }
        }))
      } catch (err) {
        console.error('pinned reference readNote failed', err)
        set({ pinnedRefPath: null })
        savePrefs(collectPrefs(get()))
      }
    }
    // `retryWorkspaceBoot` re-enters `init` on every successful reconnect, so
    // the previous subscription has to go before a new one is made. Without
    // this each reconnect left a live listener behind and one file change
    // arrived as N changes, each running the full `applyChange`.
    vaultChangeUnsubscribe?.()
    vaultChangeUnsubscribe = window.zen.onVaultChange((ev) => {
      void get().applyChange(ev)
    })
  }

  const openLocalVaultImpl = async (root: string, requireVault = false): Promise<void> => {
      set({ workspaceSetupError: null })
      const vault = await window.zen.openLocalVault(root)
      await get().refreshLocalVaults()
      if (!vault) {
        if (requireVault) throw new Error('The relocated vault could not be opened.')
        return
      }

      const remoteWorkspaceInfo = await get().refreshWorkspaceContext()
      const vaultSettings = normalizeVaultSettings(await window.zen.getVaultSettings())
      const fresh = makeLeaf()
      set({
        vault,
        workspaceMode: workspaceModeFrom(remoteWorkspaceInfo),
        remoteWorkspaceInfo,
        workspaceSetupError: null,
        vaultSettings,
        notes: [],
        folders: [],
        hasAssetsDir: false,
        assetFiles: [],
        assetFilesListed: false,
        assetUndoStack: [],
        closedTabStack: [],
        workflowRunRecord: null,
        workflowTutorialStep: null,
        vaultTasks: [],
        selectedTags: [],
        view: { kind: 'folder', folder: 'inbox', subpath: '' },
        selectedPath: null,
        activeNote: null,
        activeDirty: false,
        paneLayout: fresh,
        activePaneId: fresh.id,
        noteContents: {},
        noteDirty: {},
        databases: {},
        noteSaveErrors: {},
        loadingNote: false,
        noteBackstack: [],
        noteForwardstack: [],
        pendingJumpLocation: null,
        pinnedRefPath: null,
        workspaceRestored: false
      })
      savePrefs(collectPrefs(get()))
      await openVaultWorkspace(vault)
  }

  const disconnectRemoteWorkspaceImpl = async (): Promise<void> => {
    try {
      await get().flushDirtyNotes()
      const vault = await window.zen.disconnectRemoteWorkspace()
      const remoteWorkspaceInfo = await get().refreshWorkspaceContext()
      await get().refreshLocalVaults()

      if (!vault) {
        const fresh = makeLeaf()
        set({
          vault: null,
          workspaceMode: workspaceModeFrom(remoteWorkspaceInfo),
          remoteWorkspaceInfo,
          vaultSettings: DEFAULT_VAULT_SETTINGS,
          notes: [],
          folders: [],
          hasAssetsDir: false,
          assetFiles: [],
          assetFilesListed: false,
          assetUndoStack: [],
          closedTabStack: [],
          workflowRunRecord: null,
          workflowTutorialStep: null,
          vaultTasks: [],
          selectedTags: [],
          view: { kind: 'folder', folder: 'inbox', subpath: '' },
          selectedPath: null,
          activeNote: null,
          activeDirty: false,
          paneLayout: fresh,
          activePaneId: fresh.id,
          noteContents: {},
          noteDirty: {},
          databases: {},
          noteSaveErrors: {},
          loadingNote: false,
          noteBackstack: [],
          noteForwardstack: [],
          pendingJumpLocation: null,
          pinnedRefPath: null,
          workspaceRestored: true
        })
        savePrefs(collectPrefs(get()))
        return
      }

      const vaultSettings = normalizeVaultSettings(await window.zen.getVaultSettings())
      const fresh = makeLeaf()
      set({
        vault,
        workspaceMode: workspaceModeFrom(remoteWorkspaceInfo),
        remoteWorkspaceInfo,
        vaultSettings,
        notes: [],
        folders: [],
        hasAssetsDir: false,
        assetFiles: [],
        assetFilesListed: false,
        assetUndoStack: [],
        closedTabStack: [],
        workflowRunRecord: null,
        workflowTutorialStep: null,
        vaultTasks: [],
        selectedTags: [],
        view: { kind: 'folder', folder: 'inbox', subpath: '' },
        selectedPath: null,
        activeNote: null,
        activeDirty: false,
        paneLayout: fresh,
        activePaneId: fresh.id,
        noteContents: {},
        noteDirty: {},
        databases: {},
        noteSaveErrors: {},
        loadingNote: false,
        noteBackstack: [],
        noteForwardstack: [],
        pendingJumpLocation: null,
        pinnedRefPath: null,
        workspaceRestored: false
      })
      savePrefs(collectPrefs(get()))
      await openVaultWorkspace(vault)
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error))
    }
  }

  return {
  vault: null,
  workspaceMode: 'local',
  remoteWorkspaceInfo: null,
  remoteWorkspaceProfiles: [],
  localVaults: [],
  workspaceSetupError: null,
  vaultSettings: DEFAULT_VAULT_SETTINGS,
  rootContentHiddenByInboxMode: false,
  rootContentBannerDismissed: false,
  manualNoteOrder: {},
  notes: [],
  typstPreambleNotes: [],
  folders: [],
  assetFiles: [],
  assetFilesListed: false,
  assetUndoStack: [],
  hasAssetsDir: false,
  view: { kind: 'folder', folder: 'inbox', subpath: '' },
  selectedPath: null,
  activeNote: null,
  activeDirty: false,
  noteBackstack: [],
  noteForwardstack: [],
  pendingJumpLocation: null,
  loadingNote: false,
  searchOpen: false,
  vaultTextSearchOpen: false,
  vaultTextSearchDocked: false,
  vaultTextSearchSeed: '',
  savedPlacesOpen: false,
  tagsPanelOpen: false,
  tagsPanelAnchor: null,
  commandPaletteOpen: false,
  commandPaletteInitialMode: 'main',
  bufferPaletteOpen: false,
  outlinePaletteOpen: false,
  templatePaletteOpen: false,
  embedDrawingPaletteOpen: false,
  importDialog: null,
  lastImportFolder: null,
  noteCoverPickerPath: null,
  noteCoverPickerStart: null,
  noteCoverReposition: null,
  excalidrawPreviewVersion: 0,
  templatePaletteMode: 'create',
  templatePaletteTarget: null,
  customTemplates: [],
  storedTemplates: [],
  folderTemplates: [],
  workflowIndex: [],
  query: '',
  initialized: false,
  workspaceRestored: false,
  workspaceTransitioning: false,
  sidebarOpen: true,
  noteListOpen: true,
  zenMode: false,
  zenRestoreState: null,
  vimMode: loadPrefs().vimMode,
  vimInsertEscape: loadPrefs().vimInsertEscape,
  ignoredKeys: loadPrefs().ignoredKeys,
  externalApplicationSchemes: loadPrefs().externalApplicationSchemes,
  vimYankToClipboard: loadPrefs().vimYankToClipboard,
  vimBlockImeInNormalMode: loadPrefs().vimBlockImeInNormalMode,
  vimWrappedLineMotions: loadPrefs().vimWrappedLineMotions,
  keymapOverrides: loadPrefs().keymapOverrides,
  commandKeymaps: loadPrefs().commandKeymaps,
  enabledOverrides: loadPrefs().enabledOverrides,
  themeTweaks: loadPrefs().themeTweaks,
  whichKeyHints: loadPrefs().whichKeyHints,
  whichKeyHintMode: loadPrefs().whichKeyHintMode,
  whichKeyHintTimeoutMs: loadPrefs().whichKeyHintTimeoutMs,
  vaultTextSearchBackend: loadPrefs().vaultTextSearchBackend,
  ripgrepBinaryPath: loadPrefs().ripgrepBinaryPath,
  fzfBinaryPath: loadPrefs().fzfBinaryPath,
  searchTaggedBlocks: loadPrefs().searchTaggedBlocks,
  livePreview: loadPrefs().livePreview,
  showHeadingLevelLabels: loadPrefs().showHeadingLevelLabels,
  colorHeadings: loadPrefs().colorHeadings,
  indentSections: loadPrefs().indentSections,
  sectionIndentWidth: loadPrefs().sectionIndentWidth,
  headingStyles: loadPrefs().headingStyles,
  listIndentGuides: loadPrefs().listIndentGuides,
  linkPopoverOnHover: loadPrefs().linkPopoverOnHover,
  renderTablesInLivePreview: loadPrefs().renderTablesInLivePreview,
  detectCodeLanguages: loadPrefs().detectCodeLanguages,
  completedTaskStyle: loadPrefs().completedTaskStyle,
  mathRenderer: loadPrefs().mathRenderer,
  typstTagPreambles: loadPrefs().typstTagPreambles,
  harperEnabled: loadPrefs().harperEnabled,
  harperDialect: loadPrefs().harperDialect,
  harperLintConfig: loadPrefs().harperLintConfig,
  looseMathDelimiters: loadPrefs().looseMathDelimiters,
  keepViewModeAcrossNotes: loadPrefs().keepViewModeAcrossNotes,
  keepPanelsAcrossNotes: loadPrefs().keepPanelsAcrossNotes,
  persistUndoHistory: loadPrefs().persistUndoHistory,
  defaultPaneMode: loadPrefs().defaultPaneMode,
  syncTitleHeadingOnRename: loadPrefs().syncTitleHeadingOnRename,
  reviewAgentEdits: loadPrefs().reviewAgentEdits,
  usageCount: loadPrefs().usageCount,
  markdownSnippets: loadPrefs().markdownSnippets,
  textReplacementsEnabled: loadPrefs().textReplacementsEnabled,
  textReplacements: loadPrefs().textReplacements,
  savedTaskFilters: loadPrefs().savedTaskFilters,
  autoPairs: loadPrefs().autoPairs,
  autoPairQuotesInProse: loadPrefs().autoPairQuotesInProse,
  hideBuiltinTemplates: loadPrefs().hideBuiltinTemplates,
  tabsEnabled: loadPrefs().tabsEnabled,
  wrapTabs: loadPrefs().wrapTabs,
  settingsOpen: false,
  workflowTutorialStep: null,
  workflowRunRecord: null,
  themeId: loadPrefs().themeId,
  themeFamily: loadPrefs().themeFamily,
  themeMode: loadPrefs().themeMode,
  editorFontSize: loadPrefs().editorFontSize,
  mathFontScale: loadPrefs().mathFontScale,
  editorLineHeight: loadPrefs().editorLineHeight,
  editorTabSize: loadPrefs().editorTabSize,
  editorScrollOff: loadPrefs().editorScrollOff,
  timeFormat: loadPrefs().timeFormat,
  previewMaxWidth: loadPrefs().previewMaxWidth,
  lineNumberMode: loadPrefs().lineNumberMode,
  viewSettingsScope: loadPrefs().viewSettingsScope,
  pdfExportUseTheme: loadPrefs().pdfExportUseTheme,
  pdfExportFontSize: loadPrefs().pdfExportFontSize,
  lineNumberPosition: loadPrefs().lineNumberPosition,
  interfaceFont: loadPrefs().interfaceFont,
  textFont: loadPrefs().textFont,
  monoFont: loadPrefs().monoFont,
  systemFolderLabels: loadPrefs().systemFolderLabels,
  sidebarWidth: loadPrefs().sidebarWidth,
  noteListWidth: loadPrefs().noteListWidth,
  noteSortOrder: loadPrefs().noteSortOrder,
  assetSortOrder: loadPrefs().assetSortOrder,
  groupByKind: loadPrefs().groupByKind,
  autoReveal: loadPrefs().autoReveal,
  unifiedSidebar: loadPrefs().unifiedSidebar,
  interfaceStyle: loadPrefs().interfaceStyle,
  noteToolsPinned: loadPrefs().noteToolsPinned,
  sidePanelTab: loadPrefs().sidePanelTab,
  pinnedSidePanel: loadPrefs().pinnedSidePanel,
  darkSidebar: loadPrefs().darkSidebar,
  showWindowTitleBar: loadPrefs().showWindowTitleBar,
  showStatusBar: loadPrefs().showStatusBar,
  hiddenNoteToolbarButtons: loadPrefs().hiddenNoteToolbarButtons,
  showSidebarChevrons: loadPrefs().showSidebarChevrons,
  showQuickAccess: loadPrefs().showQuickAccess,
  showHomeGreeting: loadPrefs().showHomeGreeting,
  collapsedFolders: DEFAULT_PREFS.collapsedFolders,
  pinnedRefPath: loadPrefs().pinnedRefPath,
  pinnedRefFragment: null,
  pinnedRefVisible: loadPrefs().pinnedRefVisible,
  pinnedRefWidth: loadPrefs().pinnedRefWidth,
  panelWidths: loadPrefs().panelWidths,
  pinnedRefMode: loadPrefs().pinnedRefMode,
  quickNoteDateTitle: loadPrefs().quickNoteDateTitle,
  quickNoteTitlePrefix: loadPrefs().quickNoteTitlePrefix,
  wordWrap: loadPrefs().wordWrap,
  cursorBlink: loadPrefs().cursorBlink,
  previewSmoothScroll: loadPrefs().previewSmoothScroll,
  editorMaxWidth: loadPrefs().editorMaxWidth,
  pdfEmbedInEditMode: loadPrefs().pdfEmbedInEditMode,
  pinnedRefKind: loadPrefs().pinnedRefKind,
  noteRefs: loadPrefs().noteRefs,
  contentAlign: loadPrefs().contentAlign,
  noteCoverPlacement: loadPrefs().noteCoverPlacement,
  tagsCollapsed: loadPrefs().tagsCollapsed,
  nestedTags: loadPrefs().nestedTags,
  workflowsEnabled: loadPrefs().workflowsEnabled,
  workflowEventTriggers: loadPrefs().workflowEventTriggers,
  atlasEnabled: loadPrefs().atlasEnabled,
  oneLineEnabled: loadPrefs().oneLineEnabled,
  hiddenWorkflowPresets: loadPrefs().hiddenWorkflowPresets,
  collapsedTagNodes: loadPrefs().collapsedTagNodes,
  autoCalendarPanel: loadPrefs().autoCalendarPanel,
  calendarWeekStart: loadPrefs().calendarWeekStart,
  calendarShowWeekNumbers: loadPrefs().calendarShowWeekNumbers,
  tasksViewMode: loadPrefs().tasksViewMode,
  showArchivedTasks: loadPrefs().showArchivedTasks,
  kanbanGroupBy: loadPrefs().kanbanGroupBy,
  kanbanCardSort: loadPrefs().kanbanCardSort,
  hideEmptyTasks: loadPrefs().hideEmptyTasks,
  taskReminders: loadPrefs().taskReminders,
  taskReminderTime: loadPrefs().taskReminderTime,
  kanbanWipLimits: loadPrefs().kanbanWipLimits,
  kanbanColumnColors: loadPrefs().kanbanColumnColors,
  kanbanLanes: loadPrefs().kanbanLanes,
  kanbanCollapsedLanes: loadPrefs().kanbanCollapsedLanes,
  tasksListOrder: loadPrefs().tasksListOrder,
  timelineRange: loadPrefs().timelineRange,
  timelineFilter: '',
  gallerySort: loadPrefs().gallerySort,
  galleryIncludeSubfolders: loadPrefs().galleryIncludeSubfolders,
  kanbanColumnTitles: loadPrefs().kanbanColumnTitles,
  kanbanColumnOrder: loadPrefs().kanbanColumnOrder,
  kanbanCardOrder: loadPrefs().kanbanCardOrder,
  kanbanStatuses: loadPrefs().kanbanStatuses,
  kanbanFolderRoot: loadPrefs().kanbanFolderRoot,
  hasCompletedOnboarding: loadPrefs().hasCompletedOnboarding,
  lastSeenWhatsNewVersion: loadPrefs().lastSeenWhatsNewVersion,
  whatsNewOpen: false,
  whatsNew: null,
  vaultTasks: [],
  customThemes: [],
  customCodeLanguages: [],
  customCodeLanguagesRevision: 0,
  overrides: [],
  tasksLoading: false,
  tasksFilter: '',
  taskCursorIndex: 0,
  tasksCalendarSelectedDate: null,
  tasksCalendarMonthAnchor: null,
  databases: {},
  databasesDeletingRows: {},
  databasesLoading: {},
  databasesLoadError: {},
  selectedTags: [],
  tagMatchMode: 'all',
  tagViewFilterSeed: null,
  focusedPanel: null,
  sidebarCursorIndex: 0,
  dateNavExpanded: [],
  paneModes: {},
  panePanels: {},
  recentPathRewrites: [],
  paneStickyModes: {},
  noteListCursorIndex: 0,
  connectionsCursorIndex: 0,
  outlineCursorIndex: 0,
  connectionPreview: null,
  linkPopover: null,
  editorViewRef: null,
  editorCursorPosition: null,
  editorSelectionWords: null,
  pendingTitleFocusPath: null,
  paneLayout: initialPane,
  activePaneId: initialPane.id,
  noteContents: {},
  noteDirty: {},
  noteSaveErrors: {},
  noteComments: {},
  agentEdits: {},
  activeCommentId: null,
  closedTabStack: [],

  setVault: (v) =>
    set((s) => {
      // The root is the vault's identity. Its name is a label the user can
      // change (#692), so a renamed vault keeps its caches, undo stacks and
      // closed-tab history; only a different folder starts those over.
      const vaultChanged = s.vault?.root !== v?.root
      if (vaultChanged) {
        clearNoteContentReadCaches()
      }
      return vaultChanged ? { vault: v, assetUndoStack: [], closedTabStack: [] } : { vault: v }
    }),
  setVaultSettings: async (next) => {
    try {
      const settingsToSave = withDateNotePatternHistory(get().vaultSettings, next)
      const settings = normalizeVaultSettings(await window.zen.setVaultSettings(settingsToSave))
      set({
        vaultSettings: settings
      })
      applyVaultNameFromSettings(settings)
    } catch (err) {
      console.error('setVaultSettings failed', err)
      return false
    }
    // The settings are saved at this point; a failed listing refresh is not a
    // failed save.
    try {
      await get().refreshNotes()
      await get().refreshRootContentHidden()
    } catch (err) {
      console.error('setVaultSettings failed', err)
    }
    return true
  },
  renameVault: async (name) => {
    const vault = get().vault
    if (!vault || vault.temporary) return false
    const displayName = normalizeVaultDisplayName(name ?? '')
    const current = get().vaultSettings
    if (current.displayName === displayName) return true
    const { displayName: _previous, ...rest } = current
    const saved = await get().setVaultSettings(
      displayName ? { ...rest, displayName } : rest
    )
    // Main rewrote the remembered-vaults entry with the save; the switcher
    // and the sidebar header read that list, so fetch it again.
    if (saved) await get().refreshLocalVaults()
    return saved
  },
  applyFavorites: async (nextFavorites) => {
    const isCurrent = captureFolderActionContext(get)
    const current = get().vaultSettings
    if (
      current.favorites.length === nextFavorites.length &&
      current.favorites.every((f, i) => f === nextFavorites[i])
    ) {
      return // unchanged — skip the disk write
    }
    // Favorites don't affect note listing, so update optimistically and persist
    // without a full refreshNotes.
    set({ vaultSettings: { ...current, favorites: nextFavorites } })
    try {
      const saved = normalizeVaultSettings(
        await window.zen.setVaultSettings({ ...get().vaultSettings, favorites: nextFavorites })
      )
      if (isCurrent()) set({ vaultSettings: saved })
    } catch (err) {
      console.error('applyFavorites failed', err)
      if (isCurrent()) set({ vaultSettings: current }) // revert on failure
    }
  },
  toggleFavorite: async (key) => {
    if (!key) return
    await get().applyFavorites(toggleFavoriteKey(get().vaultSettings.favorites, key))
  },
  toggleTasksExcludedFolder: async (relDir) => {
    const cleaned = normalizeTasksExcludedFolder(relDir)
    if (!cleaned) return
    const settings = get().vaultSettings
    await get().setVaultSettings({
      ...settings,
      tasks: toggleTasksFolder(settings.tasks, 'excludedFolders', cleaned)
    })
    // Rescan immediately: the Tasks view, boards, and calendars should reflect
    // the exclusion without waiting for the next natural refresh.
    await get().refreshTasks()
  },
  toggleTasksIncludedFolder: async (relDir) => {
    const cleaned = normalizeTasksIncludedFolder(relDir)
    if (!cleaned) return
    const settings = get().vaultSettings
    await get().setVaultSettings({
      ...settings,
      tasks: toggleTasksFolder(settings.tasks, 'includedFolders', cleaned)
    })
    await get().refreshTasks()
  },
  setTypstPreambleFolder: async (folder) => {
    const settings = get().vaultSettings
    const cleaned = normalizeTypstPreambleFolder(folder)
    const next =
      cleaned && cleaned !== TYPST_PREAMBLE_FOLDER ? { folder: cleaned } : undefined
    if ((next?.folder ?? null) === (settings.typstPreambles?.folder ?? null)) return
    await get().setVaultSettings({ ...settings, typstPreambles: next })
    // Every note's tags may have changed: the old folder's notes get theirs
    // back, the new folder's lose them. The index was invalidated by the write,
    // so a plain refresh is enough to repaint the tag list.
    await get().refreshNotes()
    if (get().typstTagPreambles) await get().refreshTypstPreambles()
  },
  toggleFavoriteActiveNote: async () => {
    const path = get().activeNote?.path ?? get().selectedPath
    if (!path) return
    await get().toggleFavorite(path)
  },
  refreshRootContentHidden: async () => {
    try {
      const hidden = await window.zen.rootContentHiddenByInboxMode()
      const dismissed = readRootBannerDismissed(get().vault?.root ?? '')
      const cur = get()
      if (
        cur.rootContentHiddenByInboxMode !== hidden ||
        cur.rootContentBannerDismissed !== dismissed
      ) {
        set({ rootContentHiddenByInboxMode: hidden, rootContentBannerDismissed: dismissed })
      }
    } catch {
      // Non-fatal: the banner is advisory; keep the previous value on error.
    }
  },
  dismissRootContentBanner: () => {
    writeRootBannerDismissed(get().vault?.root ?? '')
    set({ rootContentBannerDismissed: true })
  },
  setNotes: (notes) => set({ notes }),
  setView: (view) => {
    set({
      view,
      selectedPath: null,
      activeNote: null,
      activeDirty: false,
      pendingJumpLocation: null
    })
    if (view.kind === 'assets') void get().refreshAssets()
  },

  openTasksView: async () => {
    const state = get()
    // Reset the panel's session state every time we open it — stale cursor/
    // filter from a prior visit would feel weird. Opening the panel is also a
    // jump worth undoing: record where the user came from so Ctrl+O returns
    // there, and the panel itself joins the trail (#633). `openNoteInPane`
    // below is the raw tab primitive and keeps no history of its own.
    set({ tasksFilter: '', taskCursorIndex: 0, ...noteHistoryAfterJump(state, TASKS_TAB_PATH) })
    // Add (or focus) the virtual Tasks tab in the currently active pane.
    await get().openNoteInPane(state.activePaneId, TASKS_TAB_PATH)
    // Hand keyboard focus to the Tasks panel so vim-style navigation works
    // immediately. Blur whatever held DOM focus (sidebar button etc.) so
    // native tab/focus rings don't fight with our panel's keydown handler.
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    set({ focusedPanel: 'tasks' })
    // Kick off the scan lazily. First open does a cold fetch; subsequent
    // opens reuse whatever the watcher has kept fresh.
    if (state.vaultTasks.length === 0 || !state.tasksLoading) {
      void get().refreshTasks()
    }
  },

  closeTasksView: () => {
    // Remove the Tasks tab from every pane that has it. Multiple panes
    // showing tasks is allowed; closing should clean them all up.
    const state = get()
    for (const leaf of allLeaves(state.paneLayout)) {
      if (leaf.tabs.includes(TASKS_TAB_PATH)) {
        void get().closeTabInPane(leaf.id, TASKS_TAB_PATH)
      }
    }
    set({ tasksFilter: '', taskCursorIndex: 0 })
    // The Tasks panel held keyboard focus; hand it back to the editor so the
    // reopened note takes typing immediately, without a pane jump or click. (#353)
    requestEditorFocus()
  },

  openWorkflowsView: async () => {
    const state = get()
    // Single funnel for every entry point (sidebar row, command, leader key),
    // so the feature switch holds even if a caller forgets to check it.
    if (!state.workflowsEnabled) return
    await get().openNoteInPane(state.activePaneId, WORKFLOWS_TAB_PATH)
    // Deliberately NO blur here. This used to mirror the Tasks view and drop
    // focus from whatever opened it, but the ordering defeats the view: the tab
    // opens, React mounts WorkflowsView, its mount effect focuses the workflow
    // list, and only THEN does this line run and strip it again. Focus landed on
    // <body>, so j/k reached the document instead of the list and the whole view
    // read as broken in a keyboard-first app. The view claims the keyboard
    // itself, which also moves focus off the sidebar row this was blurring.
    //
    // It claims it on mount only, so a tab already in front is handed it here,
    // unless the keyboard is at work somewhere in that pane already.
    const pane = Array.from(document.querySelectorAll<HTMLElement>('[data-pane-id]')).find(
      (el) => el.dataset.paneId === state.activePaneId
    )
    if (!pane || pane.contains(document.activeElement)) return
    pane.querySelector<HTMLElement>('[data-workflow-list-pane]')?.focus()
  },

  openTagViewFor: async (tags, filter) => {
    get().setSelectedTags(tags)
    set({ tagMatchMode: 'all', tagViewFilterSeed: filter ?? '' })
    await get().openTagView()
  },

  openTagView: async (tag) => {
    const state = get()
    const trimmed = tag?.trim() ?? ''
    const isOpen = allLeaves(state.paneLayout).some((l) =>
      l.tabs.includes(TAGS_TAB_PATH)
    )

    // Clicking a tag when the tab is already open toggles its membership
    // in the selection — narrows or widens the existing results without
    // spawning more tabs. First open starts with just this tag selected.
    if (trimmed) {
      if (isOpen) {
        get().toggleTagSelection(trimmed)
      } else {
        set({ selectedTags: [trimmed] })
      }
    }

    // Same as openTasksView: opening the panel is a jump, record the origin
    // so Ctrl+O returns to it and the panel joins the trail (#633).
    set(noteHistoryAfterJump(get(), TAGS_TAB_PATH))
    await get().openNoteInPane(state.activePaneId, TAGS_TAB_PATH)
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    set({ focusedPanel: 'tags' })
  },

  openTagsPanel: (anchor) => set({ tagsPanelOpen: true, tagsPanelAnchor: anchor ?? null }),
  closeTagsPanel: () => set({ tagsPanelOpen: false, tagsPanelAnchor: null }),

  closeTagView: () => {
    const state = get()
    for (const leaf of allLeaves(state.paneLayout)) {
      if (leaf.tabs.includes(TAGS_TAB_PATH)) {
        void get().closeTabInPane(leaf.id, TAGS_TAB_PATH)
      }
    }
    set({ selectedTags: [] })
    // Same as closeTasksView: return keyboard focus to the editor pane. (#353)
    requestEditorFocus()
  },

  openHelpView: async () => {
    const state = get()
    await get().openNoteInPane(state.activePaneId, HELP_TAB_PATH)
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    set({ focusedPanel: 'editor' })
  },

  openQuickNotesView: async () => {
    const state = get()
    await get().openNoteInPane(state.activePaneId, QUICK_NOTES_TAB_PATH)
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    set({ focusedPanel: 'editor' })
  },

  openArchiveView: async () => {
    const state = get()
    await get().openNoteInPane(state.activePaneId, ARCHIVE_TAB_PATH)
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    set({ focusedPanel: 'editor' })
  },

  openTrashView: async () => {
    const state = get()
    await get().openNoteInPane(state.activePaneId, TRASH_TAB_PATH)
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    set({ focusedPanel: 'editor' })
  },

  openUnresolvedLinksView: async () => {
    // A link at a file in the vault is not missing, so the scan needs the
    // asset list; it is read lazily and may not be there yet.
    if (!get().assetFilesListed) await get().refreshAssets()
    await get().openNoteInPane(get().activePaneId, UNRESOLVED_LINKS_TAB_PATH)
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    set({ focusedPanel: 'editor' })
  },

  openFolderGallery: async (folder, subpath) => {
    // A card draws a vault cover from the vault's file list, which is read
    // lazily and may not be there yet.
    if (!get().assetFilesListed) await get().refreshAssets()
    await get().openNoteInPane(get().activePaneId, galleryTabPath(folder, subpath))
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    set({ focusedPanel: 'editor' })
  },

  openOneLineView: async () => {
    if (!get().oneLineEnabled) return
    await get().openNoteInPane(get().activePaneId, ONE_LINE_TAB_PATH)
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    set({ focusedPanel: 'editor' })
    askForOneLine()
    window.dispatchEvent(new Event(ONE_LINE_OPEN_EVENT))
  },

  oneLineDrafts: {},
  oneLineWritten: null,

  draftOneLine: (iso, typed, was) => {
    const root = get().vault?.root ?? null
    const key = oneLineDraftKey(root, iso)
    set((s) => ({
      oneLineDrafts: {
        ...s.oneLineDrafts,
        [key]: {
          iso,
          root,
          ...typed,
          // The time it was begun, which past midnight nothing else knows.
          time: s.oneLineDrafts[key]?.time ?? typed.time,
          base: s.oneLineDrafts[key]?.base ?? was,
          failed: s.oneLineDrafts[key]?.failed ?? false
        }
      }
    }))
  },

  saveOneLines: () => {
    const save = async (): Promise<void> => {
      const root = get().vault?.root ?? null
      for (const [key, draft] of Object.entries(get().oneLineDrafts)) {
        // Typed in a vault that is not the open one: kept for when it is.
        if (draft.root !== root || (get().vault?.root ?? null) !== root) continue
        const { iso, base, time, place } = draft
        const text = normalizeOneLine(draft.text)
        const changed = text !== base || (text !== '' && place !== undefined)
        const written = changed
          ? await get().writeOneLine(iso, draft.text, base, { time, place })
          : base
        set((s) => {
          const { [key]: now, ...rest } = s.oneLineDrafts
          if (written === null) {
            return now ? { oneLineDrafts: { ...rest, [key]: { ...now, failed: true } } } : {}
          }
          // More was typed while this was written; that is the next save's.
          const typedOn = now && now !== draft
          return {
            oneLineWritten: changed ? { iso, text: written, time, place } : s.oneLineWritten,
            oneLineDrafts: typedOn
              ? {
                  ...rest,
                  [key]: {
                    ...now,
                    text: rebaseOneLine(draft.text, written, now.text),
                    base: written,
                    failed: false
                  }
                }
              : rest
          }
        })
      }
      clearTimeout(oneLineRetry)
      if (!Object.values(get().oneLineDrafts).some((d) => d.failed && d.root === root)) {
        oneLineAttempts = 0
        return
      }
      oneLineRetry = setTimeout(() => void get().saveOneLines(), saveRetryDelay(oneLineAttempts))
      oneLineAttempts += 1
    }
    oneLineSaves = oneLineSaves.then(save, save)
    return oneLineSaves
  },

  writeOneLine: trackNoteWrite(null, async (iso, text, previous, stamp = {}) => {
    const year = Number(iso.slice(0, 4))
    const settings = normalizeVaultSettings(get().vaultSettings)
    const wantedPath = oneLineNotePath(year, settings)
    const listed = get().notes.find((n) => n.path.toLowerCase() === wantedPath.toLowerCase())
    let path = listed?.path ?? wantedPath
    try {
      const openBuffer = get().noteContents[path]
      let body = openBuffer?.body ?? null
      // A server that can check it refuses the write if the note changed since
      // this read; the view then offers to try again, which reads it afresh.
      let baseSha256: string | undefined
      if (body === null) {
        try {
          const read = await window.zen.readNote(path)
          body = read.body
          baseSha256 = read.sha256
        } catch (err) {
          // A note the vault lists and cannot read is not a missing note.
          if (listed) throw err
        }
      }
      const stored = mergeOneLine(
        body === null ? '' : (parseOneLines(body, year).get(iso) ?? ''),
        previous,
        text
      )
      if (body === null) {
        if (!stored) return ''
        // Not listed is not the same as not there, and a second note for the
        // year would never be read.
        await get().refreshNotes()
        if (get().notes.some((n) => n.path.toLowerCase() === wantedPath.toLowerCase())) {
          throw new Error(`Could not read ${wantedPath}`)
        }
        const meta = await window.zen.createNote('inbox', String(year), oneLineFolder(settings))
        path = meta.path
        rememberEditModeForCreatedNote(path)
        set((s) => ({ notes: s.notes.some((n) => n.path === path) ? s.notes : [...s.notes, meta] }))
        body = (await window.zen.readNote(path)).body
        await window.zen.writeNote(path, setOneLine(body, iso, stored, stamp))
        emitNoteEvent('note-created', path)
        await get().refreshNotes()
        return stored
      }
      const next = setOneLine(body, iso, stored, stamp)
      if (next === body) return stored
      // Through the open buffer when there is one, so unsaved edits in the
      // year note are not stomped.
      if (openBuffer) {
        if (isNoteEditingLocked(get().vault, path)) throw new Error(`${path} is locked`)
        get().updateNoteBody(path, next)
      }
      else if (baseSha256) await window.zen.writeNote(path, next, { baseSha256 })
      else await window.zen.writeNote(path, next)
      return stored
    } catch (err) {
      console.error('writeOneLine failed', err)
      return null
    }
  }),

  renameOneLine: async (name) => {
    const wanted = name === null ? ONE_LINE_FOLDER : normalizeOneLineName(name)
    if (!wanted) return 'A folder cannot have that name.'
    const settings = get().vaultSettings
    const named = oneLineFolder(settings)
    // The folder as it is on disk, which may differ in case from the setting.
    const here = (subpath: string): boolean => subpath.toLowerCase() === named.toLowerCase()
    const area = `${vaultRelativeFolderPath('inbox', '', settings)}/`.replace(/^\//, '')
    const found =
      get().folders.find((f) => f.folder === 'inbox' && here(f.subpath))?.subpath ??
      oneLineNotes(get().notes, settings)[0]?.note.path.slice(area.length).replace(/\/[^/]*$/, '')
    const from = found ?? named
    const parent = from.split('/').slice(0, -1).join('/')
    const to = parent ? `${parent}/${wanted}` : wanted
    if (to === from) return null
    if (isOneLineFolderTaken(to, settings)) {
      return `${wanted} is one of ZenNotes’ own folders. Pick another name.`
    }
    try {
      // Moving the folder moves the setting with it, whoever moves it. With no
      // line written yet there is no folder, and only the setting to save.
      if (found) {
        await get().renameFolder('inbox', from, to)
        return oneLineFolder(get().vaultSettings) === to ? null : 'The name could not be saved.'
      }
      const saved = await get().setVaultSettings({
        ...settings,
        oneLine: rewriteOneLineForRename(settings.oneLine, 'inbox', from, to)
      })
      return saved ? null : 'The name could not be saved.'
    } catch (err) {
      console.error('renameOneLine failed', err)
      return /exist/i.test(String(err))
        ? `There is already a folder called ${wanted}.`
        : 'The name could not be saved.'
    }
  },

  openAssetsView: async () => {
    // Refresh both: assets for the list, notes for fresh assetEmbeds (usage).
    await Promise.all([get().refreshAssets(), get().refreshNotes()])
    // The pane id must be read AFTER the refreshes. With no tabs open,
    // refreshNotes prunes the empty leaf and mints a replacement with a new
    // id (rewritePathsInTree returns makeLeaf() for a tree that pruned to
    // nothing), so an id snapshotted before the await names a pane that no
    // longer exists and openNoteInPane silently no-ops: clicking Assets on
    // the home screen did nothing. The sibling view openers have no await
    // between reading the id and using it.
    await get().openNoteInPane(get().activePaneId, ASSETS_VIEW_TAB_PATH)
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    set({ focusedPanel: 'editor' })
  },
  loadDatabase: async (csvPath) => {
    if (isWorkspaceTransitionPending()) return
    if (get().databasesLoading[csvPath] || databaseRowActions.has(csvPath) || folderMutationBlocks(csvPath)) return
    const contextIsCurrent = captureFolderActionContext(get)
    const version = databaseLoadVersions.get(csvPath) ?? 0
    const generation = workspaceGeneration()
    const isCurrent = () => generation === workspaceGeneration() && contextIsCurrent() && (databaseLoadVersions.get(csvPath) ?? 0) === version
    set((s) => {
      const { [csvPath]: _cleared, ...databasesLoadError } = s.databasesLoadError
      return { databasesLoading: { ...s.databasesLoading, [csvPath]: true }, databasesLoadError }
    })
    try {
      // An edit not on disk yet, or ids just given to rows so they could be
      // linked to: reading now would undo it.
      if (databaseWriteKind.has(csvPath) || databaseWriteQueues.has(csvPath))
        await flushDatabaseWrite(csvPath, () => get().databases[csvPath])
      const edited = watchDatabaseEdits(csvPath)
      const read = await window.zen.openDatabase(csvPath)
      if (!isCurrent()) return
      if (!read) {
        // The .csv is gone — drop it and close any stale tab rather than leave
        // a grid pointed at a deleted file (and re-requesting it on every render).
        await get().forgetDatabase(csvPath)
        return 'missing'
      }
      // Before the table is shown, so no cell changes its text under the reader.
      const linked = await readLinkedDatabases(read, get().databases)
      if (!isCurrent()) return
      set((s) => {
        const held = s.databases[csvPath]
        const doc = held && edited() ? { ...held, linkedOnly: undefined } : read
        return { databases: withDatabase(s.databases, csvPath, doc, opensSettled(s.databases, csvPath, doc), linked) }
      })
    } catch (err) {
      if (!isCurrent()) return
      // Failing silently here is how "clicking a database does nothing" bug
      // reports happen (#499): the sidebar row looks live, the click dies in
      // the console. Whatever the cause (server unreachable, bad schema),
      // say so where the user is looking.
      console.error('loadDatabase failed', err)
      const message = humanIpcError(err, 'Could not open database')
      set((s) => ({ databasesLoadError: { ...s.databasesLoadError, [csvPath]: message } }))
      const { useToastStore } = await import('./lib/toast')
      useToastStore.getState().addToast(message, 'error')
    } finally {
      set((s) =>
        csvPath in s.databasesLoading
          && isCurrent() ? { databasesLoading: { ...s.databasesLoading, [csvPath]: false } }
          : {}
      )
    }
  },
  openDatabase: async (csvPath) => {
    const isCurrent = captureNavigationContext()
    if (!isCurrent()) return
    const outcome = await get().loadDatabase(csvPath)
    if (!isCurrent()) return
    // Someone asked for this one, so a missing file needs an answer. The
    // sidebar lists every `.base` folder, and one without its data.csv looked
    // like any other database and did nothing when clicked (#1187). A restored
    // tab goes through loadDatabase alone and still closes without a word.
    if (outcome === 'missing') {
      const { useToastStore } = await import('./lib/toast')
      useToastStore.getState().addToast(missingDatabaseMessage(csvPath), 'error')
      return
    }
    // The load may have failed/forgotten a now-missing database — don't open an
    // empty tab for it.
    if (!get().databases[csvPath]) return
    await get().openNoteInPane(get().activePaneId, databaseTabPath(csvPath))
    if (!isCurrent()) return
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    set({ focusedPanel: 'editor' })
  },
  createDatabase: async (folder, subpath = '', title, hostIsCurrent, options) => {
    if (workspaceWritesBlocked()) return undefined
    const isCurrent = captureFolderActionContext(get, hostIsCurrent)
    if (!isCurrent()) return undefined
    const directory = vaultRelativeFolderPath(folder, subpath, get().vaultSettings)
    const prefix = directory ? `${directory}/` : ''
    let release: (() => void) | undefined
    try {
      const busy = [
        ...folderMutations.keys(),
        ...databaseCreations.keys(),
        ...[...uncertainFolderMutations]
          .filter(([, vault]) => vault === get().vault)
          .map(([path]) => path)
      ]
      if (busy.some((path) => prefix.startsWith(path) || path.startsWith(prefix)))
        throw new Error('This folder already has an operation in progress')
      databaseCreations.set(
        prefix,
        new Promise<void>((resolve) => {
          release = resolve
        })
      )
      const doc = await window.zen.createDatabase(folder, subpath, title, options?.seed)
      if (!isCurrent()) return undefined
      set((s) => ({ databases: { ...s.databases, [doc.path]: doc } }))
      await get().refreshNotes()
      if (!isCurrent()) return undefined
      if (options?.open === false) return doc
      await get().openNoteInPane(get().activePaneId, databaseTabPath(doc.path))
      if (!isCurrent()) return undefined
      ;(document.activeElement as HTMLElement | null)?.blur?.()
      set({ focusedPanel: 'editor' })
      return doc
    } catch (err) {
      if (hostIsCurrent) throw err
      console.error('createDatabase failed', err)
      if (isCurrent()) {
        const { useToastStore } = await import('./lib/toast')
        useToastStore.getState().addToast(humanIpcError(err, 'Could not create database'), 'error')
      }
      return undefined
    } finally {
      if (release) {
        databaseCreations.delete(prefix)
        release()
      }
    }
  },

  newDatabase: async () => {
    const s = get()
    const settings = normalizeVaultSettings(s.vaultSettings)
    const { folder, subpath } = resolveCreateLocation(
      settings.databasesLocation,
      s.activeNote,
      settings
    )
    await get().createDatabase(folder, subpath)
  },
  createKanban: async (folder, subpath = '', hostIsCurrent) => {
    await get().createDatabase(folder, subpath, KANBAN_DATABASE_TITLE, hostIsCurrent, {
      seed: kanbanDatabaseSeed()
    })
  },
  newKanban: async () => {
    const s = get()
    const settings = normalizeVaultSettings(s.vaultSettings)
    const { folder, subpath } = resolveCreateLocation(
      settings.databasesLocation,
      s.activeNote,
      settings
    )
    await get().createKanban(folder, subpath)
  },
  newTaskFile: trackNoteWrite(null, async (opts) => {
    const title = (
      await promptApp({
        title: 'New task',
        placeholder: 'Task title, e.g. Buy groceries',
        okLabel: 'Create task'
      })
    )?.trim()
    if (!title) return null
    const s = get()
    const settings = normalizeVaultSettings(s.vaultSettings)
    // An explicit destination wins; otherwise the configured tasks location,
    // moved into a Task folder when Tasks would not show it there (#1157).
    const { folder, subpath, inScope } = opts
      ? {
          folder: opts.folder,
          subpath: opts.subpath ?? '',
          inScope: isDirectoryInTasksScope(
            vaultRelativeFolderPath(opts.folder, opts.subpath ?? '', settings),
            settings
          )
        }
      : resolveNewTaskLocation(s.activeNote, settings)
    try {
      const meta = await window.zen.createNote(folder, title, subpath)
      rememberEditModeForCreatedNote(meta.path)
      emitNoteEvent('note-created', meta.path)
      // Overwrite the default `# title` body with the TaskNotes-style frontmatter
      // so the note is recognized as a task and shows up in the Tasks view.
      await window.zen.writeNote(
        meta.path,
        composeTaskFile({ title, dateCreated: new Date().toISOString() })
      )
      // One file changed, so a loaded task list takes that file's tasks. A
      // full scan reads every note, which on a phone vault kept "Task added"
      // waiting for seconds (zennotesandroid#128). An empty list may never
      // have been loaded, and Home and the calendar load it only while it is
      // empty, so it is loaded whole, without holding up the toast.
      if (get().vaultTasks.length > 0) await get().rescanTasksForPath(meta.path)
      else void get().refreshTasks()
      // On the Tasks view the new task shows up in the list. Anywhere else (the
      // palette, `:newtask`, a phone's Action Button) nothing on screen
      // changes, so say it landed and offer the note. A task filed outside the
      // Task folders never shows in Tasks, so that is said everywhere.
      if (!inScope || !isTasksViewActive(get())) {
        useToastStore
          .getState()
          .addToast(
            inScope ? 'Task added' : 'Task added outside your Task folders',
            inScope ? 'success' : 'info',
            { label: 'Open', onClick: () => void get().selectNote(meta.path) },
            6000
          )
      }
      return meta.path
    } catch (err) {
      console.error('newTaskFile failed', err)
      return null
    }
  }),
  newTaskFileInChosenFolder: async () => {
    const state = get()
    const entered = await promptApp(buildNoteDestinationPrompt('', state.folders))
    if (entered == null) return null // cancelled
    const dest = parseTemplateDestination(entered)
    return get().newTaskFile({ folder: dest.folder, subpath: dest.subpath })
  },
  renameDatabase: async (csvPath, newTitle, hostIsCurrent) => {
    try {
      if (newTitle.trim().startsWith('.')) throw new Error('Database names cannot start with a dot.')
      if (typeof window.zen.renameDatabase !== 'function')
        throw new Error('Database renaming is unavailable')
      const directory = formDirFromCsvPath(csvPath)
      if (!directory) throw new Error('Only database folders can be renamed')
      const settings = get().vaultSettings
      const folder = folderForVaultRelativePath(csvPath, settings) ?? 'inbox'
      const oldSubpath = noteFolderSubpath({ path: csvPath, folder }, settings)
      await renameFolderImpl(
        folder,
        oldSubpath,
        `${directory}/`,
        async () => {
          const nextPath = await window.zen.renameDatabase(csvPath, newTitle)
          const nextDirectory = formDirFromCsvPath(nextPath)
          if (!nextDirectory)
            throw new Error('FOLDER_STATE_UNCERTAIN: Database rename returned an invalid path')
          return {
            subpath: noteFolderSubpath({ path: nextPath, folder }, settings),
            prefix: `${nextDirectory}/`
          }
        },
        hostIsCurrent
      )
    } catch (err) {
      if (hostIsCurrent) throw err
      console.error('renameDatabase failed', err)
      window.alert(err instanceof Error ? err.message : String(err))
    }
  },

  updateDatabaseRows: (csvPath, next) => {
    if (databaseRowActions.has(csvPath) || isNoteEditingLocked(get().vault, csvPath)) return
    // A value typed over a formula changes the field too, and the rows' writer
    // reads the schema from disk, where the formula would still be in charge.
    // So does a linked database found at a new path.
    const kind = next.linksMoved || formulaReplaced(get().databases[csvPath] ?? next, next) ? 'schema' : 'rows'
    set((s) => ({ databases: withDatabase(s.databases, csvPath, withLinksSaved(next)) }))
    scheduleDatabaseWrite(csvPath, kind, () => get().databases[csvPath])
    remirrorOpenRecordPages(csvPath, get)
  },
  deleteDatabaseRows: async (csvPath, rowIds, options) => {
    if (workspaceWritesBlocked()) return
    const doc = get().databases[csvPath]
    const vault = get().vault
    if (!doc || !vault || databaseRowActions.size > 0 || pendingRowConfirmation || getConfirmRequest() || getPromptRequest()) return
    const isCurrent = captureFolderActionContext(get)
    const bridge = window.zen
    const ids = [...new Set(rowIds)].filter((id) => doc.rows.some((r) => r.id === id))
    if (ids.length === 0) return
    const mappings = new Map(ids.map((id) => [id, doc.pages?.[id]]))
    const attached = [...mappings.values()].filter((path): path is string => !!path)
    let trashNotes = false
    if (options?.confirm) {
      const one = ids.length === 1
      pendingRowConfirmation = true
      try {
        const confirmed = await confirmApp({
          title: one ? 'Delete this row?' : `Delete ${ids.length} rows?`,
          description: attached.length > 0
            ? 'This cannot be undone. You choose what happens to the linked page notes next.'
            : 'This cannot be undone.',
          confirmLabel: one ? 'Delete row' : `Delete ${ids.length} rows`,
          danger: true
        })
        if (!confirmed) return
      } finally { pendingRowConfirmation = false }
    }
    if (attached.length > 0) {
      const many = attached.length > 1
      pendingRowConfirmation = true
      try { trashNotes = await confirmApp({
        title: many ? `Delete ${ids.length} rows and their notes?` : 'Delete row and its linked note?',
        description: many
          ? `${attached.length} of these rows have a linked page note. Move those notes to Trash too, or keep them as standalone notes? The rows are deleted either way.`
          : 'This row has a linked page note. Move it to Trash too, or keep it as a standalone note? The row is deleted either way.',
        confirmLabel: many ? 'Delete rows + notes' : 'Delete row + note',
        cancelLabel: many ? 'Keep notes' : 'Keep note',
        danger: true
      }) } finally { pendingRowConfirmation = false }
    }
    if (!isCurrent()) return
    const latest = get().databases[csvPath]
    if (!latest) return
    // The questions were about these rows and their notes. A linked page
    // that changed meanwhile, or a row with one that went, makes the answer
    // about the notes stale. A row without one that went meanwhile (another
    // window, a sync) is simply already deleted, and the rest still go.
    const present = ids.filter((id) => latest.rows.some((row) => row.id === id))
    if (ids.some((id) => latest.pages?.[id] !== mappings.get(id) || (!present.includes(id) && mappings.get(id)))) {
      useToastStore.getState().addToast('The linked pages changed. Review the rows before deleting them.', 'info')
      return
    }
    if (present.length === 0) {
      useToastStore.getState().addToast(ids.length === 1 ? 'That row was already deleted.' : 'Those rows were already deleted.', 'info')
      return
    }
    if (databaseRowActions.size || folderMutations.size || databaseCreations.size || inFlightNoteWrites.size || inFlightTaskMutations.size || taskMutationQueues.size || [...uncertainFolderMutations.values()].includes(vault)) {
      useToastStore.getState().addToast('Wait for pending file and task changes before deleting rows.', 'info')
      return
    }
    const removeSet = new Set(present)
    const nextPages = { ...(latest.pages ?? {}) }
    const nextFlags = { ...(latest.pageHasContent ?? {}) }
    for (const id of ids) {
      delete nextPages[id]
      delete nextFlags[id]
    }
    const remainingPages = new Set(Object.values(nextPages))
    const directory = formDirFromCsvPath(csvPath)
    // Only this database's exclusive pages can be changed automatically. A
    // hand-edited foreign/shared mapping must not overwrite another record.
    const pages = [...new Set(attached)].filter((path) =>
      directory && formDirContaining(path) === directory && !remainingPages.has(path)
    )
    const next: DatabaseDoc = {
      ...withLinksSaved(latest),
      rows: latest.rows.filter((row) => !removeSet.has(row.id)),
      pages: nextPages,
      pageHasContent: nextFlags
    }
    let release!: () => void
    const done = new Promise<void>((resolve) => { release = resolve })
    databaseRowActions.set(csvPath, done)
    set((s) => ({ databasesDeletingRows: { ...s.databasesDeletingRows, [csvPath]: true } }))
    databaseLoadVersions.set(csvPath, (databaseLoadVersions.get(csvPath) ?? 0) + 1)
    const unlock: Array<() => void> = []
    let committed = false
    let moved = 0
    try {
      for (const path of pages) unlock.push(lockNoteEditing(vault, path))
      await flushDatabaseWrite(csvPath, () => isCurrent() ? get().databases[csvPath] : undefined)
      if (!isCurrent()) return
      // Materialize properties while rows still exist. Preserve the freshest
      // editor body, including an unsaved page that is open in another pane.
      for (const path of pages) {
        const pending = pathSaveQueues.get(path)
        if (pending) await pending
        if (!isCurrent()) return
        const content = get().noteContents[path] ?? await bridge.readNote(path)
        if (!isCurrent()) return
        const row = latest.rows.find((row) => removeSet.has(row.id) && latest.pages?.[row.id] === path)
        if (!row) continue
        const body = composePageBody(latest, row, parseFrontmatter(content.body).body, linkedDatabasesFrom(get().databases), content.body)
        if (get().noteContents[path]) {
          set((s) => {
            const noteContents = { ...s.noteContents, [path]: { ...s.noteContents[path], body } }
            const noteDirty = { ...s.noteDirty, [path]: true }
            return { noteContents, noteDirty, ...activeFieldsFrom(s.paneLayout, s.activePaneId, noteContents, noteDirty) }
          })
          await get().persistNote(path, true)
          if (get().noteDirty[path]) throw new Error('A linked page could not be saved')
        } else {
          await bridge.writeNote(path, body)
        }
        if (!isCurrent()) return
      }
      set((s) => ({ databases: withDatabase(s.databases, csvPath, next) }))
      databaseWriteKind.set(csvPath, 'schema')
      try {
        await flushDatabaseWrite(csvPath, () => isCurrent() ? get().databases[csvPath] : undefined)
      } catch (error) {
        // Keep the recoverable rows and schedule their full schema for retry.
        if (isCurrent()) {
          set((s) => ({ databases: withDatabase(s.databases, csvPath, latest) }))
          databaseWriteKind.set(csvPath, 'schema')
        }
        throw error
      }
      if (!isCurrent()) return
      committed = true
      if (trashNotes) {
        for (const path of pages) {
          if (!isCurrent()) return
          const result = await mutateNoteImpl(path, async () => {
            const meta = await bridge.moveToTrash(path)
            return vault.temporary ? null : meta
          }, isCurrent, false, csvPath)
          moved += 1
          if (isCurrent() && result && !get().noteDirty[result.path])
            set((s) => withoutNoteInWorkspace(s, result.path))
        }
      }
    } catch (error) {
      const message = committed
        ? `Rows deleted; ${moved} linked pages moved. Remaining pages are saved as standalone notes.`
        : 'Rows were kept because deletion could not finish.'
      useToastStore.getState().addToast(`${message} ${humanIpcError(error, 'Could not finish deleting rows')}`, 'error')
    } finally {
      for (const restore of unlock) restore()
      databaseRowActions.delete(csvPath)
      if (isCurrent()) {
        set((s) => ({ databasesDeletingRows: { ...s.databasesDeletingRows, [csvPath]: false } }))
        const kind = databaseWriteKind.get(csvPath)
        if (kind) scheduleDatabaseWrite(csvPath, kind, () => get().databases[csvPath])
      }
      release()
    }
  },
  updateDatabaseSchema: (csvPath, next) => {
    if (databaseRowActions.has(csvPath) || isNoteEditingLocked(get().vault, csvPath)) return
    const same = sameFormulaInputs(get().databases[csvPath], next)
    set((s) => ({ databases: withDatabase(s.databases, csvPath, withLinksSaved(next), same) }))
    scheduleDatabaseWrite(csvPath, 'schema', () => get().databases[csvPath])
    remirrorOpenRecordPages(csvPath, get)
  },
  syncDatabaseFromDisk: oneDatabaseSync(async (csvPath) => {
    if (!get().databases[csvPath] || databaseRowActions.has(csvPath) || folderMutationBlocks(csvPath)) return
    const contextIsCurrent = captureFolderActionContext(get)
    const version = databaseLoadVersions.get(csvPath) ?? 0
    const lastWrite = lastDatabaseWriteAt.get(csvPath)
    // Don't clobber edits that are still mid-debounce.
    if (databaseWriteKind.has(csvPath) || databaseWriteQueues.has(csvPath)) return
    const edited = watchDatabaseEdits(csvPath)
    try {
      // Right behind an edit this is mostly its echo. Finding that out does not take
      // reading every record page, which over a network is a request each.
      if (Date.now() - (lastWrite ?? 0) < DATABASE_ECHO_MS) {
        const echo = await window.zen.openDatabase(csvPath, { pageFlags: false })
        // A linked database it waited for may have come back, which its file does not show.
        if (
          echo &&
          readsAsOpen(get().databases, csvPath, echo, false) &&
          Object.keys(await readLinkedDatabases(echo, get().databases)).length === 0
        )
          return
      }
      const doc = await window.zen.openDatabase(csvPath)
      const linked = doc ? await readLinkedDatabases(doc, get().databases) : {}
      // A write of ours overtook this read. Its own echo reads again.
      if (!contextIsCurrent() || databaseRowActions.has(csvPath) || (databaseLoadVersions.get(csvPath) ?? 0) !== version || edited()) return
      if (!doc) {
        await get().forgetDatabase(csvPath)
        return
      }
      const databases = get().databases
      if (!databases[csvPath]) return
      // The echo of our own write changes nothing. Comparing finds it, where going by
      // the clock also missed an assistant's change right behind an edit, and the next
      // edit then wrote over it (ZenNotes/znserver#134).
      if (Object.keys(linked).length === 0 && readsAsOpen(databases, csvPath, doc)) return
      set((s) => ({ databases: withDatabase(s.databases, csvPath, workedOut(s.databases, doc), false, linked) }))
    } catch (err) {
      console.error('syncDatabaseFromDisk failed', err)
    }
  }),
  loadLinkedDatabase: async (csvPath) => {
    const known = get().databases[csvPath]
    if (known) return known
    const isCurrent = captureFolderActionContext(get)
    try {
      const doc = await window.zen.openDatabase(csvPath)
      if (!isCurrent()) return null
      if (!doc) throw new Error(missingDatabaseMessage(csvPath))
      const linked = await readLinkedDatabases(doc, get().databases)
      if (!isCurrent()) return null
      set((s) => (s.databases[csvPath] ? {} : { databases: withDatabase(s.databases, csvPath, { ...doc, linkedOnly: true }, false, linked) }))
      return get().databases[csvPath]
    } catch (err) {
      console.error('loadLinkedDatabase failed', err)
      useToastStore.getState().addToast(humanIpcError(err, 'Could not open database'), 'error')
      return null
    }
  },
  forgetDatabase: async (csvPath) => {
    // Close the database's tab in every pane that holds it. A .csv can be open
    // either as a `zen://database/…` tab or as a `.csv` asset tab that renders
    // the same grid, so close both forms.
    const tabPaths = [databaseTabPath(csvPath), assetTabPath(csvPath)]
    for (const leaf of allLeaves(get().paneLayout)) {
      for (const tabPath of tabPaths) {
        if (leaf.tabs.includes(tabPath)) {
          await get().closeTabInPane(leaf.id, tabPath)
        }
      }
    }
    // Drop the cached doc + loading flag so nothing re-reads a file that's gone.
    set((s) => {
      if (!(csvPath in s.databases) && !(csvPath in s.databasesLoading) && !(csvPath in s.databasesLoadError)) return {}
      const databases = { ...s.databases }
      const databasesLoading = { ...s.databasesLoading }
      const databasesLoadError = { ...s.databasesLoadError }
      delete databases[csvPath]
      delete databasesLoading[csvPath]
      delete databasesLoadError[csvPath]
      return { databases, databasesLoading, databasesLoadError }
    })
  },
  openRecordPage: trackNoteWrite(undefined, async (csvPath, rowId) => {
    const doc = get().databases[csvPath]
    if (!doc) return
    const links = linkedDatabasesFrom(get().databases)
    const row = doc.rows.find((r) => r.id === rowId)
    if (!row) return
    let pagePath = doc.pages?.[rowId]
    if (pagePath) {
      // Confirm the linked note still exists; otherwise recreate-and-relink.
      try {
        await window.zen.readNote(pagePath)
      } catch {
        pagePath = undefined
      }
    }
    if (!pagePath) {
      // A page file already there under the record's name but not mapped (a
      // script wrote it, say) is linked, not shadowed by a `Title 2.md`.
      const notePaths = new Set(get().notes.map((note) => note.path))
      const found = recordPageToAdopt(doc, row, (path) => notePaths.has(path))
      if (found) {
        pagePath = found
        get().updateDatabaseSchema(csvPath, { ...doc, pages: { ...(doc.pages ?? {}), [rowId]: found } })
      }
    }
    if (!pagePath) {
      try {
        const title = recordTitle(doc, row, links)
        const body = composePageBody(doc, row, `# ${title}\n\n`, links)
        pagePath = await window.zen.createRecordPage(csvPath, title, body)
        get().updateDatabaseSchema(csvPath, {
          ...doc,
          pages: { ...(doc.pages ?? {}), [rowId]: pagePath },
          pageHasContent: { ...(doc.pageHasContent ?? {}), [rowId]: false }
        })
      } catch (err) {
        console.error('createRecordPage failed', err)
        return
      }
    } else {
      // Re-mirror current properties into the note's frontmatter, keep the body.
      try {
        const note = await window.zen.readNote(pagePath)
        const { body } = parseFrontmatter(note.body)
        await window.zen.writeNote(pagePath, composePageBody(doc, row, body, links, note.body))
      } catch (err) {
        console.error('refresh record page failed', err)
      }
    }
    await get().selectNote(pagePath)
  }),
  createAllRecordPages: trackNoteWrite(null, async (csvPath) => {
    const doc = get().databases[csvPath]
    if (!doc) return null
    if (!formDirFromCsvPath(csvPath)) {
      useToastStore
        .getState()
        .addToast('This database is a loose CSV file, which cannot hold record pages.', 'info')
      return null
    }
    // Record pages are notes (listNotes surfaces them), so the note list says
    // which mapped pages are still there without reading every file.
    const notePaths = new Set(get().notes.map((note) => note.path))
    const plan = planRecordPages(doc, (path) => notePaths.has(path))
    const counts = { created: 0, linked: plan.adopt.length, existing: plan.existing, untitled: plan.untitled }
    if (plan.missing.length === 0 && plan.adopt.length === 0) {
      useToastStore
        .getState()
        .addToast(
          plan.untitled > 0
            ? `Every titled record already has a page. ${plan.untitled} ${plan.untitled === 1 ? 'record without a title has' : 'records without a title have'} none.`
            : 'Every record already has a page.',
          'info'
        )
      return counts
    }
    const n = plan.missing.length
    const linking = plan.adopt.length
    const ok = await confirmApp({
      title:
        n > 0
          ? `Create pages for ${n} ${n === 1 ? 'record' : 'records'}?`
          : `Link ${linking} ${linking === 1 ? 'record' : 'records'} to ${linking === 1 ? 'its page' : 'their pages'}?`,
      description:
        (n > 0
          ? `Each gets a note in the ${doc.title} folder, named after the record, so it can be linked.`
          : '') +
        (linking > 0
          ? ` ${linking === 1 ? '1 record already has a page file' : `${linking} records already have page files`} in the folder; ${linking === 1 ? 'it is' : 'those are'} linked, not copied.`
          : '') +
        (plan.existing > 0
          ? ` ${plan.existing} ${plan.existing === 1 ? 'record that already has a page keeps' : 'records that already have a page keep'} it.`
          : '') +
        (plan.untitled > 0
          ? ` ${plan.untitled} ${plan.untitled === 1 ? 'record without a title is' : 'records without a title are'} left out.`
          : ''),
      confirmLabel: n > 0 ? 'Create pages' : 'Link pages',
      cancelLabel: 'Cancel'
    })
    if (!ok) return null
    const pages: Record<string, string> = Object.fromEntries(plan.adopt.map(({ row, page }) => [row.id, page]))
    const created: Record<string, string> = {}
    let failure: unknown = null
    const links = linkedDatabasesFrom(get().databases)
    for (const row of plan.missing) {
      const title = recordTitle(doc, row, links)
      try {
        created[row.id] = await window.zen.createRecordPage(
          csvPath,
          title,
          composePageBody(doc, row, `# ${title}\n\n`, links)
        )
      } catch (err) {
        failure = err
        break
      }
    }
    counts.created = Object.keys(created).length
    Object.assign(pages, created)
    // One schema write for the whole run, onto the latest doc: rows edited or
    // deleted while the pages were written keep those edits.
    const latest = get().databases[csvPath]
    if (latest && Object.keys(pages).length > 0) {
      const live = new Set(latest.rows.map((row) => row.id))
      const kept = Object.fromEntries(Object.entries(pages).filter(([id]) => live.has(id)))
      get().updateDatabaseSchema(csvPath, {
        ...latest,
        pages: { ...(latest.pages ?? {}), ...kept },
        // A page just written holds only its heading; a linked one keeps
        // whatever it had, which the next read of the database measures.
        pageHasContent: {
          ...(latest.pageHasContent ?? {}),
          ...Object.fromEntries(Object.keys(created).filter((id) => live.has(id)).map((id) => [id, false]))
        }
      })
    }
    if (failure) {
      console.error('createAllRecordPages failed', failure)
      useToastStore
        .getState()
        .addToast(
          `Created ${counts.created} of ${n} record pages, then: ${failure instanceof Error ? failure.message : String(failure)}`,
          'error'
        )
      return counts
    }
    useToastStore
      .getState()
      .addToast(
        [
          counts.created > 0 ? `Created ${counts.created} record ${counts.created === 1 ? 'page' : 'pages'}` : '',
          counts.linked > 0
            ? `${counts.created > 0 ? 'linked' : 'Linked'} ${counts.linked} existing ${counts.linked === 1 ? 'page' : 'pages'}`
            : ''
        ]
          .filter(Boolean)
          .join(' and ') + '.',
        'success'
      )
    return counts
  }),
  renameRecordPage: async (csvPath, rowId) => {
    const isCurrent = captureFolderActionContext(get)
    const doc = get().databases[csvPath]
    const pagePath = doc?.pages?.[rowId]
    if (!doc || !pagePath) return
    const row = doc.rows.find((r) => r.id === rowId)
    if (!row) return
    try {
      const meta = await mutateNoteImpl(pagePath, () => window.zen.renameNote(pagePath, recordTitle(doc, row, linkedDatabasesFrom(get().databases))), isCurrent, true)
      if (!meta || !isCurrent()) return
      if (meta.path !== pagePath) {
        get().updateDatabaseSchema(csvPath, {
          ...get().databases[csvPath]!,
          pages: { ...(get().databases[csvPath]!.pages ?? {}), [rowId]: meta.path }
        })
      }
    } catch (err) {
      console.error('renameRecordPage failed', err)
    }
  },

  toggleTagSelection: (tag) => {
    const trimmed = tag.trim()
    if (!trimmed) return
    set((s) => {
      const has = s.selectedTags.includes(trimmed)
      const next = has
        ? s.selectedTags.filter((t) => t !== trimmed)
        : [...s.selectedTags, trimmed]
      return { selectedTags: next }
    })
  },

  setSelectedTags: (tags) => {
    // De-dupe + drop empties so `:tag foo foo bar ""` ends up as ["foo","bar"].
    const seen = new Set<string>()
    const clean: string[] = []
    for (const t of tags) {
      const v = t.trim()
      if (!v || seen.has(v)) continue
      seen.add(v)
      clean.push(v)
    }
    set({ selectedTags: clean })
  },

  setTagMatchMode: (mode) => set({ tagMatchMode: mode }),

  refreshTasks: async () => {
    if (folderMutations.size > 0) {
      // A scan dropped just below can land here, with its loading state still up.
      if (get().tasksLoading) set({ tasksLoading: false })
      return
    }
    const isCurrent = captureFolderActionContext(get)
    const scannedVault = get().vault
    const scannedBridge = window.zen
    const revision = taskIndexRevision
    // A scan that went stale is dropped, which is right, but the same vault still
    // needs an answer: a layout that moved under it left Tasks on "scanning..."
    // until the next resume (#1023). A folder move or a local edit keeps the tasks
    // it already rewrote, so that only ends the loading state. Another vault has
    // its own state and scan.
    const dropIfStale = async (): Promise<boolean> => {
      if (isCurrent() && revision === taskIndexRevision) return false
      if (get().vault === scannedVault && window.zen === scannedBridge) {
        if (isCurrent()) set({ tasksLoading: false })
        else await get().refreshTasks()
      }
      return true
    }
    set({ tasksLoading: true })
    try {
      const tasks = await window.zen.scanTasks()
      if (await dropIfStale()) return
      set({
        vaultTasks: withoutTemplateFolderTasks(tasks, get().vaultSettings),
        tasksLoading: false
      })
    } catch (err) {
      console.error('scanTasks failed', err)
      if (await dropIfStale()) return
      set({ tasksLoading: false })
    }
  },

  rescanTasksForPath: async (relPath) => {
    if (folderMutationBlocks(relPath)) return
    const isCurrent = captureFolderActionContext(get)
    const version = folderReadVersion(relPath)
    try {
      const fresh = await window.zen.scanTasksForPath(relPath)
      if (!isCurrent() || folderMutationBlocks(relPath) || version !== folderReadVersion(relPath)) return
      set((s) => {
        const next = withoutTemplateFolderTasks(fresh, s.vaultSettings)
        // Most saves leave a note's tasks as they were (typing prose). With
        // reminders on this runs on every save, so an unchanged file keeps the
        // list as it is rather than waking every reader of it.
        const held = s.vaultTasks.filter((t) => t.sourcePath === relPath)
        if (held.length === next.length && JSON.stringify(held) === JSON.stringify(next)) return s
        return {
          vaultTasks: s.vaultTasks.filter((t) => t.sourcePath !== relPath).concat(next)
        }
      })
    } catch (err) {
      console.error('scanTasksForPath failed', err)
    }
  },

  openTaskAt: async (task) => {
    const isCurrent = captureNavigationContext()
    if (!isCurrent()) return
    const state = get()

    // Pull body — in-memory first, disk fallback. Used to resolve lineNumber
    // to a char offset because the editor view may not be mounted yet.
    let body = state.noteContents[task.sourcePath]?.body
    if (!body) {
      try {
        const content = await window.zen.readNote(task.sourcePath)
        if (!isCurrent()) return
        body = content.body
      } catch (err) {
        console.error('openTaskAt readNote failed', err)
        return
      }
    }
    const lines = body.split('\n')
    const taskLineNumber = resolveTaskLineNumber(body, task)
    let offset = 0
    for (let i = 0; i < taskLineNumber && i < lines.length; i++) {
      offset += lines[i].length + 1
    }
    // Nudge cursor past indentation + list marker so it lands on the content.
    // All five states, or opening a `[/]` task from the list would drop the
    // cursor at column 0 instead of on the text. (#512)
    const lineText = lines[taskLineNumber] ?? ''
    const taskBracketMatch = lineText.match(/^\s*(?:>\s*)*(?:[-+*]|\d+[.)])\s+\[[ xX>/-]\]\s*/)
    const insideOffset = taskBracketMatch ? taskBracketMatch[0].length : 0
    const anchor = offset + insideOffset

    // Focus / open the note in the active pane. This replaces the Tasks
    // tab's content area with the note (the Tasks tab itself stays in the
    // strip, so the user can hop back with a click). `openNoteInPane` keeps
    // no history, so the jump is recorded here, as openNoteAtOffset does
    // (#484): Ctrl+O and the phones' Back return to Tasks, not past it.
    set(noteHistoryAfterJump(get(), task.sourcePath))
    await get().openNoteInPane(state.activePaneId, task.sourcePath)
    if (!isCurrent() || get().selectedPath !== task.sourcePath) return
    // Make sure the folder view is sensible in case the sidebar is visible.
    if (state.view.kind !== 'folder' || state.view.folder !== task.noteFolder) {
      set({ view: { kind: 'folder', folder: task.noteFolder, subpath: '' } })
    }
    set({
      pendingJumpLocation: {
        path: task.sourcePath,
        editorSelectionAnchor: anchor,
        editorSelectionHead: anchor,
        editorScrollTop: 0,
        previewScrollTop: 0,
        editorScrollMode: 'center',
        highlightLine: true
      },
      focusedPanel: 'editor'
    })
    // Setting focusedPanel above only updates store state; the Tasks view still
    // holds real DOM focus (opening the source note swaps the pane's content
    // async), so move keyboard focus to the editor for vim motions / typing.
    // The event handler retries across the note remount. (#415)
    requestEditorFocus()
  },

  toggleTaskFromList: trackTaskWrite(async (task) => {
    // Checking off a recurring task writes its next occurrence (#1036).
    if (!task.checked) {
      const recurring = await completeRecurringTaskInNote(task, false)
      if (recurring !== undefined) return recurring
    }
    const state = get()
    const path = task.sourcePath
    const openBuffer = state.noteContents[path]
    // Prefer the live buffer for open notes so we don't stomp unsaved edits.
    const body = await taskNoteBody(path, openBuffer?.body, 'toggle')
    if (body === null) return false
    // A file-task's completion lives in frontmatter (`status`/`completedDate`),
    // not a checkbox char.
    const nextChecked = !task.checked
    const nextBody =
      task.kind === 'file'
        ? setTaskFileStatus(body, nextChecked, toIsoDateLocal(new Date()))
        : toggleTaskAtIndex(body, task.taskIndex, nextChecked)
    if (nextBody === body) return false

    if (openBuffer) {
      // Push through the normal open-note pipeline — marks dirty and lets
      // autosave flush on its schedule.
      get().updateNoteBody(path, nextBody)
    } else {
      try {
        await window.zen.writeNote(path, nextBody)
      } catch (err) {
        console.error('writeNote (toggle) failed', err)
        return false
      }
    }

    // Optimistically reflect the change locally; the watcher echo will
    // confirm via rescanTasksForPath.
    const nextStatus = nextChecked ? 'done' : 'open'
    set((s) => ({
      vaultTasks: s.vaultTasks.map((t) =>
        t.sourcePath === path && t.taskIndex === task.taskIndex
          ? task.kind === 'file'
            ? withFileTaskStatus(t, nextStatus)
            : withInlineTaskMarker(t, nextChecked ? 'done' : 'open')
          : t
      )
    }))
    return true
  }),

  skipTaskOccurrence: trackTaskWrite(async (task) => {
    await completeRecurringTaskInNote(task, true)
  }),

  cancelTaskFromList: trackTaskWrite(async (task) => {
    const path = task.sourcePath
    const openBuffer = get().noteContents[path]
    const body = await taskNoteBody(path, openBuffer?.body, 'cancel')
    if (body === null) return false
    const nextCancelled = !task.cancelled
    const nextBody =
      task.kind === 'file'
        ? setTaskFileCancelled(body, nextCancelled)
        : setTaskCancelledAtIndex(body, task.taskIndex, nextCancelled)
    if (nextBody === body) return false

    if (openBuffer) {
      get().updateNoteBody(path, nextBody)
    } else {
      try {
        await window.zen.writeNote(path, nextBody)
      } catch (err) {
        console.error('writeNote (cancel) failed', err)
        return false
      }
    }

    const nextStatus = nextCancelled ? 'cancelled' : 'open'
    set((s) => ({
      vaultTasks: s.vaultTasks.map((t) =>
        t.sourcePath === path && t.taskIndex === task.taskIndex
          ? task.kind === 'file'
            ? withFileTaskStatus(t, nextStatus)
            : withInlineTaskMarker(t, nextCancelled ? 'cancelled' : 'open')
          : t
      )
    }))
    return true
  }),

  startTaskFromList: trackTaskWrite(async (task) => {
    const path = task.sourcePath
    const openBuffer = get().noteContents[path]
    const body = await taskNoteBody(path, openBuffer?.body, 'start')
    if (body === null) return false
    const nextInProgress = !task.inProgress
    const nextBody =
      task.kind === 'file'
        ? setTaskFileInProgress(body, nextInProgress)
        : setTaskInProgressAtIndex(body, task.taskIndex, nextInProgress)
    if (nextBody === body) return false

    if (openBuffer) {
      get().updateNoteBody(path, nextBody)
    } else {
      try {
        await window.zen.writeNote(path, nextBody)
      } catch (err) {
        console.error('writeNote (start) failed', err)
        return false
      }
    }

    const nextStatus = nextInProgress ? 'in-progress' : 'open'
    set((s) => ({
      vaultTasks: s.vaultTasks.map((t) =>
        t.sourcePath === path && t.taskIndex === task.taskIndex
          ? task.kind === 'file'
            ? withFileTaskStatus(t, nextStatus)
            : withInlineTaskMarker(t, nextInProgress ? 'in-progress' : 'open')
          : t
      )
    }))
    return true
  }),

  applyTaskMutation: trackTaskWrite(async (task, mutation) => {
    const mutations: TaskMutation[] = Array.isArray(mutation) ? mutation : [mutation]
    if (mutations.length === 0) return false
    let written = false

    const path = task.sourcePath
    const optimisticTask = applyTaskMutationsToTask(task, mutations)
    const hasOptimisticChange = optimisticTask !== task

    // Tracked from HERE rather than from the write queue below: the optimistic
    // paint yields a frame before anything is queued, and a quit inside that
    // frame would find an empty queue and drop the move. See
    // `drainTaskMutationQueues`.
    const running = (async () => {
      if (hasOptimisticChange) {
        set((s) => ({
          vaultTasks: s.vaultTasks.map((t) =>
            t.sourcePath === path && t.taskIndex === task.taskIndex ? optimisticTask : t
          )
        }))
        await yieldForOptimisticPaint()
      }

      // The optimistic paint above is immediate; everything from the body read
      // down is queued per path, so a second mutation cannot read a base an
      // in-flight write is about to invalidate.
      await queueTaskMutation(path, async () => {
        const latestState = get()
        const latestOpenBuffer = latestState.noteContents[path]
        let body: string
        try {
          body = latestOpenBuffer?.body ?? (await window.zen.readNote(path)).body
        } catch (err) {
          console.error('readNote (mutate) failed', err)
          if (hasOptimisticChange) void get().rescanTasksForPath(path)
          return
        }

        let nextBody = body
        let recurring: RecurringCompletion | null = null
        if (task.kind === 'file') {
          // Whole-note task: every field lives in frontmatter, so apply the whole
          // batch as one frontmatter rewrite rather than per-line edits.
          nextBody = updateFrontmatterFields(
            body,
            fileTaskMutationUpdates(mutations, toIsoDateLocal(new Date()))
          )
        } else {
          // Checking off goes last: a recurring task's check-off copies the
          // line as the other mutations left it into its next occurrence.
          let checkOff = false
          for (const m of mutations) {
            switch (m.kind) {
              case 'set-checked':
                if (m.checked) checkOff = true
                else nextBody = setTaskCheckedAtIndex(nextBody, task.taskIndex, false)
                break
              case 'set-waiting':
                nextBody = setTaskWaitingAtIndex(nextBody, task.taskIndex, m.waiting)
                break
              case 'set-in-progress':
                nextBody = setTaskInProgressAtIndex(nextBody, task.taskIndex, m.inProgress)
                break
              case 'set-priority':
                nextBody = setTaskPriorityAtIndex(nextBody, task.taskIndex, m.priority)
                break
              case 'set-due':
                nextBody = setTaskDueAtIndex(nextBody, task.taskIndex, m.due)
                break
              case 'set-field':
                nextBody = setTaskFieldAtIndex(nextBody, task.taskIndex, m.key, m.value)
                break
              case 'set-tag':
                nextBody = setTaskTagAtIndex(nextBody, task.taskIndex, m.tag)
                break
              case 'set-text':
                nextBody = setTaskTextAtIndex(nextBody, task.taskIndex, m.text)
                break
            }
          }
          if (checkOff) {
            recurring = recurringCompletionFor(task, nextBody)
            nextBody = recurring?.body ?? setTaskCheckedAtIndex(nextBody, task.taskIndex, true)
          }
        }
        if (nextBody === body) {
          if (hasOptimisticChange) void get().rescanTasksForPath(path)
          return
        }

        // The buffer route exists to MERGE with unsaved edits, so it is taken only
        // when the note is genuinely dirty. `noteContents` also caches notes nobody
        // has open (previews, workspace prefetch), and routing those through
        // `updateNoteBody` hands the change to an editor autosave that has no
        // editor: mark-dirty, wait, and hope. In a rapid Kanban chain the watcher
        // reload from the PREVIOUS write then reloads the cache over the pending
        // edit, and the move silently reverts on disk (#503). A clean note takes
        // the disk write like any external edit; the cache is updated in the same
        // breath so a third move in the chain never reads a stale base.
        if (latestOpenBuffer && latestState.noteDirty[path]) {
          get().updateNoteBody(path, nextBody)
          written = true
        } else {
          try {
            await window.zen.writeNote(path, nextBody)
          } catch (err) {
            console.error('writeNote (mutate) failed', err)
            if (hasOptimisticChange) void get().rescanTasksForPath(path)
            return
          }
          written = true
          if (latestOpenBuffer) {
            set((s) => {
              const cached = s.noteContents[path]
              // Only a still-clean cache entry is ours to move forward; a buffer
              // the user dirtied since the read above keeps their text.
              if (!cached || s.noteDirty[path]) return s
              return { noteContents: { ...s.noteContents, [path]: { ...cached, body: nextBody } } }
            })
          }
        }
        if (recurring) {
          replaceInlineTasksForNote(task, nextBody)
          announceRecurrence(task, recurring, body, false)
        }
      })
    })()
    inFlightTaskMutations.add(running)
    try {
      await running
    } finally {
      inFlightTaskMutations.delete(running)
    }
    return written
  }),

  deleteTaskFromList: async (task) => {
    // File tasks use the note action before entering the inline-task write queue.
    if (task.kind === 'file') {
      await get().trashNote(task.sourcePath)
      return
    }
    await trackTaskWrite(async () => {
      const path = task.sourcePath
      const openBuffer = get().noteContents[path]
      let body: string
      try {
        body = openBuffer?.body ?? (await window.zen.readNote(path)).body
      } catch (err) {
        console.error('deleteTaskFromList readNote failed', err)
        return
      }
      const nextBody = removeTaskAtIndex(body, task.taskIndex)
      if (nextBody === body) return
      // Optimistically drop it from the index so the row vanishes immediately.
      set((s) => ({
        vaultTasks: s.vaultTasks.filter(
          (t) => !(t.sourcePath === path && t.taskIndex === task.taskIndex)
        )
      }))
      if (openBuffer) {
        get().updateNoteBody(path, nextBody)
      } else {
        try {
          await window.zen.writeNote(path, nextBody)
          await get().rescanTasksForPath(path)
        } catch (err) {
          console.error('deleteTaskFromList writeNote failed', err)
          void get().rescanTasksForPath(path)
        }
      }
    })()
  },

  moveTaskToDate: trackTaskWrite(async (task, dateIso) => {
    const parsed = parseIsoDateLocal(dateIso)
    if (!parsed) return
    // A planned task with a due date of its own keeps that date: it is the
    // deadline, and moving the task says which day the work happens, so the
    // move re-plans it for that day (#1119). Rewriting `due:` here lost the
    // deadline: "Move to its day's note" on `due:2026-12-04
    // @scheduled:2026-12-02` landed in the Dec 2 note with no date at all.
    const keepsDeadline = !!plannedDay(task) && !!task.due && !task.dueInferred
    const replan: TaskMutation = { kind: 'set-field', key: PLANNED_DAY_FIELD, value: dateIso }
    // Otherwise moving a task to a day puts it on that day by its date, so a
    // planned day it had for another one goes: left on the line it would keep
    // the task where it was planned, not where it was just moved.
    const unplan: TaskMutation[] = plannedDay(task)
      ? [{ kind: 'set-field', key: PLANNED_DAY_FIELD, value: null }]
      : []
    const toDay = (due: string | null): TaskMutation[] =>
      keepsDeadline ? [replan] : [{ kind: 'set-due', due }, ...unplan]
    // A file-task isn't a line that can move into a daily note; rescheduling it
    // just rewrites its frontmatter `due`.
    if (task.kind === 'file') {
      await get().applyTaskMutation(task, toDay(dateIso))
      return
    }
    const settings = normalizeVaultSettings(get().vaultSettings)
    // No daily notes to move into — just set the due date instead.
    if (!settings.dailyNotes.enabled) {
      await get().applyTaskMutation(task, toDay(dateIso))
      return
    }
    const target = await get().ensureDailyNoteForDate(parsed)
    if (!target) return
    const inferDue = settings.dailyNotes.tasksDueOnNoteDate
    // Already in that day's note — nothing to relocate; just align its due.
    if (target.path === task.sourcePath) {
      await get().applyTaskMutation(task, toDay(inferDue ? null : dateIso))
      return
    }

    const srcBuffer = get().noteContents[task.sourcePath]
    const tgtBuffer = get().noteContents[target.path]
    let srcBody: string
    let tgtBody: string
    try {
      srcBody = srcBuffer?.body ?? (await window.zen.readNote(task.sourcePath)).body
      tgtBody = tgtBuffer?.body ?? (await window.zen.readNote(target.path)).body
    } catch (err) {
      console.error('moveTaskToDate read failed', err)
      return
    }
    const { line, body: strippedSrc } = takeTaskLineAtIndex(srcBody, task.taskIndex)
    if (!line) return
    // Moving INTO the target day's note: with implicit due on, a bare line
    // already reads as that day, so strip any `due:` token; otherwise write the
    // explicit date.
    const movedLine = keepsDeadline
      ? setTaskFieldAtIndex(line, 0, PLANNED_DAY_FIELD, dateIso)
      : setTaskFieldAtIndex(setTaskDueAtIndex(line, 0, inferDue ? null : dateIso), 0, PLANNED_DAY_FIELD, null)

    // Insert into the destination note's Tasks section when one exists;
    // otherwise append to the end of the note.
    const nextTgt = insertTasksUnderTasksHeading(tgtBody, [movedLine])

    // Persist both notes (open buffers go through the edit pipeline).
    if (srcBuffer) get().updateNoteBody(task.sourcePath, strippedSrc)
    else {
      try {
        await window.zen.writeNote(task.sourcePath, strippedSrc)
      } catch (err) {
        console.error('moveTaskToDate write source failed', err)
        return
      }
    }
    if (tgtBuffer) get().updateNoteBody(target.path, nextTgt)
    else {
      try {
        await window.zen.writeNote(target.path, nextTgt)
      } catch (err) {
        console.error('moveTaskToDate write target failed', err)
        return
      }
    }

    // Rebuild the index for the two affected notes with a client-side parse —
    // authoritative (same parser the scanner uses) and independent of the
    // single-file IPC rescanner, so the move shows immediately.
    const srcTasks = parseTasksFromBody(strippedSrc, {
      path: task.sourcePath,
      title: task.noteTitle,
      folder: task.noteFolder
    })
    const tgtTasks = parseTasksFromBody(nextTgt, {
      path: target.path,
      title: target.title,
      folder: target.folder
    })
    set((s) => ({
      vaultTasks: [
        ...s.vaultTasks.filter(
          (t) => t.sourcePath !== task.sourcePath && t.sourcePath !== target.path
        ),
        ...srcTasks,
        ...tgtTasks
      ]
    }))
  }),

  forwardTask: trackTaskWrite(async (task, targetPath) => {
    if (!targetPath || targetPath === task.sourcePath) return false
    const targetMeta = get().notes.find((n) => n.path === targetPath)
    if (!targetMeta) return false

    const srcBuffer = get().noteContents[task.sourcePath]
    const tgtBuffer = get().noteContents[targetPath]
    let srcBody: string
    let tgtBody: string
    try {
      srcBody = srcBuffer?.body ?? (await window.zen.readNote(task.sourcePath)).body
      tgtBody = tgtBuffer?.body ?? (await window.zen.readNote(targetPath)).body
    } catch (err) {
      console.error('forwardTask read failed', err)
      return false
    }

    // Cross-links are title-based wikilinks (navigable + resolver-friendly).
    const backLink = `[[${task.noteTitle}]]`
    const forwardLink = `[[${targetMeta.title}]]`

    // Original: flip to `[>]` and record where it went. The task's indented
    // subtree is part of the record: open subtasks flip to `[>]` with the
    // parent, done and cancelled subtasks keep their state (#611).
    const { body: nextSrc, childLines } = forwardTaskSubtreeAtIndex(
      srcBody,
      task.taskIndex,
      forwardLink
    )
    if (nextSrc === srcBody) return false

    // Copy: a fresh open task in the target, backlinked to the origin, with the
    // subtree beneath it verbatim so the destination holds a faithful copy of
    // the task's current state (#611). Slot it under the target's `## Tasks`
    // heading when it has one, else append (#452).
    const copyLine = `- [ ] ${task.content} ${backLink}`.replace(/\s+$/u, '')
    const nextTgt = insertTasksUnderTasksHeading(tgtBody, [copyLine, ...childLines])

    // The copy goes first: if it cannot be written, nothing has changed and
    // the task is still open where it was. Writing the `[>]` first left a
    // task marked forwarded with no copy anywhere when the target failed.
    if (tgtBuffer) get().updateNoteBody(targetPath, nextTgt)
    else {
      try {
        await window.zen.writeNote(targetPath, nextTgt)
      } catch (err) {
        console.error('forwardTask write target failed', err)
        return false
      }
    }
    if (srcBuffer) get().updateNoteBody(task.sourcePath, nextSrc)
    else {
      try {
        await window.zen.writeNote(task.sourcePath, nextSrc)
      } catch (err) {
        // The copy landed and the original is still open: show the copy, and
        // count the task as not forwarded.
        console.error('forwardTask write source failed', err)
        void get().rescanTasksForPath(targetPath)
        return false
      }
    }

    const srcTasks = parseTasksFromBody(nextSrc, {
      path: task.sourcePath,
      title: task.noteTitle,
      folder: task.noteFolder
    })
    const tgtTasks = parseTasksFromBody(nextTgt, {
      path: targetPath,
      title: targetMeta.title,
      folder: targetMeta.folder
    })
    set((s) => ({
      vaultTasks: [
        ...s.vaultTasks.filter(
          (t) => t.sourcePath !== task.sourcePath && t.sourcePath !== targetPath
        ),
        ...srcTasks,
        ...tgtTasks
      ]
    }))
    return true
  }),

  setTasksFilter: (q) => set({ tasksFilter: q, taskCursorIndex: 0 }),
  setTasksViewMode: (mode) => {
    set({ tasksViewMode: mode, taskCursorIndex: 0 })
    savePrefs(collectPrefs(get()))
    persistVaultViewOverride({ tasksViewMode: mode })
  },
  setShowArchivedTasks: (show) => {
    set({ showArchivedTasks: show })
    savePrefs(collectPrefs(get()))
  },
  confirmArchiveNotes: async (paths, folderName) => {
    const state = get()
    const targets = new Set(paths)
    // Open = not done, not cancelled, not forwarded; waiting and in-progress
    // still count as live work someone could lose sight of.
    const open = state.vaultTasks.filter(
      (t) => targets.has(t.sourcePath) && !t.checked && !t.cancelled && !t.forwarded
    ).length
    if (open === 0) return true
    const subject = folderName
      ? `“${folderName}” still has`
      : paths.length === 1
        ? 'This note still has'
        : `These ${paths.length} notes still have`
    const hidden = !state.showArchivedTasks
    return await confirmApp({
      title: folderName ? 'Archive folder?' : paths.length === 1 ? 'Archive note?' : 'Archive notes?',
      description: `${subject} ${open} open task${open === 1 ? '' : 's'}.${
        hidden ? ' Tasks from archived notes leave the Tasks views.' : ''
      } Archive anyway?`,
      confirmLabel: 'Archive'
    })
  },
  setKanbanGroupBy: (group) => {
    set({ kanbanGroupBy: group })
    savePrefs(collectPrefs(get()))
    persistVaultViewOverride({ kanbanGroupBy: group })
  },
  setKanbanCardSort: (sort) => {
    set({ kanbanCardSort: sort })
    savePrefs(collectPrefs(get()))
  },
  setHideEmptyTasks: (hide) => {
    set({ hideEmptyTasks: hide })
    savePrefs(collectPrefs(get()))
  },
  setTaskReminders: (on) => {
    set({ taskReminders: on })
    savePrefs(collectPrefs(get()))
  },
  setTaskReminderTime: (time) => {
    set({ taskReminderTime: normalizeReminderTime(time) })
    savePrefs(collectPrefs(get()))
  },
  // Global and portable like the column titles, deliberately not a per-vault
  // view override: that would need the Go server's vault.json mirror to learn
  // it (the reasoning #889 gave for the card order).
  setKanbanWipLimit: (group, columnId, limit) => {
    const key = `${group}:${columnId}`
    const next = { ...get().kanbanWipLimits }
    if (limit === null) delete next[key]
    else next[key] = limit
    set({ kanbanWipLimits: normalizeKanbanWipLimits(next) })
    savePrefs(collectPrefs(get()))
  },
  // Kept like the WIP limits: global and portable, not a per-vault override.
  setKanbanColumnColor: (group, columnId, color) => {
    const key = `${group}:${columnId}`
    const next: Record<string, KanbanColumnColor> = { ...get().kanbanColumnColors }
    if (color === null) delete next[key]
    else next[key] = color
    set({ kanbanColumnColors: normalizeKanbanColumnColors(next) })
    savePrefs(collectPrefs(get()))
  },
  setKanbanLanes: (laneBy) => {
    set({ kanbanLanes: normalizeKanbanLanes(laneBy) })
    savePrefs(collectPrefs(get()))
  },
  setKanbanCollapsedLanes: (group, laneBy, laneIds) => {
    const next = { ...get().kanbanCollapsedLanes }
    next[kanbanCollapsedLanesKey(group, laneBy)] = laneIds
    set({ kanbanCollapsedLanes: normalizeKanbanCollapsedLanes(next) })
    savePrefs(collectPrefs(get()))
  },
  setTasksListOrder: (order) => {
    set({ tasksListOrder: order })
    savePrefs(collectPrefs(get()))
  },
  setTimelineRange: (range) => {
    set({ timelineRange: normalizeTimelineRange(range) })
    savePrefs(collectPrefs(get()))
  },
  setTimelineFilter: (query) => set({ timelineFilter: query }),
  setGallerySort: (sort) => {
    set({ gallerySort: normalizeGallerySort(sort) })
    savePrefs(collectPrefs(get()))
  },
  setGalleryIncludeSubfolders: (include) => {
    set({ galleryIncludeSubfolders: include })
    savePrefs(collectPrefs(get()))
  },
  setKanbanColumnTitle: (group, columnId, title) => {
    const key = `${group}:${columnId}`
    const normalized = typeof title === 'string' ? normalizeKanbanColumnTitle(title) : null
    const nextTitles = { ...get().kanbanColumnTitles }
    if (normalized) nextTitles[key] = normalized
    else delete nextTitles[key]
    set({ kanbanColumnTitles: nextTitles })
    savePrefs(collectPrefs(get()))
    persistVaultViewOverride({ kanbanColumnTitles: nextTitles })
  },
  setKanbanColumnOrder: (group, orderedIds) => {
    const ids: string[] = []
    const seen = new Set<string>()
    for (const raw of orderedIds) {
      const id = typeof raw === 'string' ? raw.trim() : ''
      if (!id || seen.has(id)) continue
      seen.add(id)
      ids.push(id)
    }
    const nextOrder = { ...get().kanbanColumnOrder }
    if (ids.length) nextOrder[group] = ids
    else delete nextOrder[group]
    set({ kanbanColumnOrder: nextOrder })
    savePrefs(collectPrefs(get()))
    persistVaultViewOverride({ kanbanColumnOrder: nextOrder })
  },
  setKanbanCardOrder: (entries) => {
    const merged = { ...get().kanbanCardOrder }
    for (const [key, order] of Object.entries(entries)) {
      if (order.length) merged[key] = order
      else delete merged[key]
    }
    // Re-normalizing enforces the key grammar and the column/card caps on
    // every write, so the map can't grow without bound.
    const next = normalizeKanbanCardOrder(merged)
    set({ kanbanCardOrder: next })
    savePrefs(collectPrefs(get()))
    persistVaultViewOverride({ kanbanCardOrder: next })
  },
  setKanbanStatuses: (statuses) => {
    const next = normalizeKanbanStatuses(statuses)
    set({ kanbanStatuses: next })
    savePrefs(collectPrefs(get()))
    persistVaultViewOverride({ kanbanStatuses: next })
  },
  setKanbanFolderRoot: (root) => {
    const next = normalizeKanbanFolderRoot(root)
    set({ kanbanFolderRoot: next })
    savePrefs(collectPrefs(get()))
    persistVaultViewOverride({ kanbanFolderRoot: next })
  },
  setTasksCalendarSelectedDate: (iso) => set({ tasksCalendarSelectedDate: iso }),
  setTasksCalendarMonthAnchor: (iso) => set({ tasksCalendarMonthAnchor: iso }),
  setTaskCursorIndex: (idx) => set({ taskCursorIndex: Math.max(0, idx) }),

  selectNote: async (relPath) => {
    await selectNoteImpl(relPath, 'push')
  },

  previewNote: async (relPath) => {
    await selectNoteImpl(relPath, 'push', { preview: true })
  },

  prefetchNotes: (paths) => {
    const state = get()
    const existing = new Set(Object.keys(state.noteContents))
    const livePaths = new Set(state.notes.map((note) => note.path))
    const candidates = paths
      .filter((path) => livePaths.has(path))
      .filter((path) => !isWorkspaceVirtualTabPath(path))
      .filter((path) => !existing.has(path))
      .slice(0, NOTE_PREFETCH_BATCH_SIZE)

    if (candidates.length === 0) return

    const reads = candidates.map((path) => {
      const readScopeKey = noteReadCacheKey(state, path)
      return readNoteContent(path, state).then(
        (content) => ({ path, readScopeKey, content }),
        () => null
      )
    })

    void Promise.all(reads).then((results) => {
      const loaded = results.filter(
        (result): result is { path: string; readScopeKey: string; content: NoteContent } =>
          result !== null
      )
      if (loaded.length === 0) return

      set((s) => {
        let contents = s.noteContents
        let dirty = s.noteDirty
        let changed = false
        const live = new Set(s.notes.map((note) => note.path))

        for (const { path, readScopeKey, content } of loaded) {
          if (noteReadCacheKey(s, path) !== readScopeKey) continue
          if (contents[path]) continue
          if (!live.has(path)) continue
          if (!changed) {
            contents = { ...contents }
            dirty = { ...dirty }
            changed = true
          }
          contents[path] = content
          dirty[path] = false
          rememberPrefetchedPath(path)
        }

        if (!changed) return s
        const next = {
          noteContents: contents,
          noteDirty: dirty,
          ...activeFieldsFrom(s.paneLayout, s.activePaneId, contents, dirty)
        }
        const pruned = prunePrefetchedContents({ ...s, ...next })
        return { ...next, ...pruned }
      })
    })
  },

  openNoteAtOffset: async (relPath, offset, options) => {
    const isCurrent = captureNavigationContext()
    if (!isCurrent()) return
    const state = get()
    const anchor = Math.max(0, offset)
    const pendingJumpLocation = {
      path: relPath,
      editorSelectionAnchor: anchor,
      editorSelectionHead: anchor,
      editorScrollTop: 0,
      previewScrollTop: 0,
      editorScrollMode: options?.scrollMode ?? 'center',
      ...(options?.highlightLine ? { highlightLine: true } : {})
    }
    set({
      pendingJumpLocation,
      focusedPanel: 'editor',
      // Opening at an offset is still a jump the user should be able to undo
      // with Ctrl+O, so it records where they came from. `openNoteInPane`
      // below is the raw tab primitive and keeps no history of its own. (#484)
      ...noteHistoryAfterJump(state, relPath)
    })
    await get().openNoteInPane(state.activePaneId, relPath)
    if (!isCurrent()) return
    set((s) => {
      if (s.selectedPath === relPath) return { focusedPanel: 'editor' }
      if (s.pendingJumpLocation?.path === relPath) {
        return { pendingJumpLocation: null, focusedPanel: 'editor' }
      }
      return { focusedPanel: 'editor' }
    })
  },

  refreshTypstPreambles: async () => {
    const state = get()
    if (!state.typstTagPreambles) {
      if (state.typstPreambleNotes.length) set({ typstPreambleNotes: [] })
      return
    }
    const preambleFolder = resolveTypstPreambleFolder(
      state.vaultSettings?.typstPreambles?.folder
    )
    const candidates = state.notes.filter(
      (note) => note.folder !== 'trash' && isTypstPreamblePath(note.path, preambleFolder)
    )
    const loaded: TypstPreambleNote[] = []
    for (const note of candidates) {
      try {
        const body = get().noteContents[note.path]?.body ?? (await window.zen.readNote(note.path)).body
        loaded.push({ key: preambleKeyFromTitle(note.title), body })
      } catch (err) {
        console.error('typst preamble read failed', note.path, err)
      }
    }
    set({ typstPreambleNotes: loaded })
  },

  jumpToPreviousNote: async () => {
    await jumpThroughNoteHistory('back')
  },

  jumpToNextNote: async () => {
    await jumpThroughNoteHistory('forward')
  },

  toggleRecentNote: async () => {
    const state = get()
    const available = new Set(
      state.notes.filter((note) => note.folder !== 'trash').map((note) => note.path)
    )
    const target = recentNoteToggleTarget(
      state.selectedPath,
      state.noteBackstack,
      available
    )
    if (target) await get().selectNote(target)
  },

  refreshNotes: async () => {
    const request = ++noteIndexRequest
    const isCurrent = captureFolderActionContext(get)
    const listedVault = get().vault
    const listedBridge = window.zen
    try {
      // Load this vault's manual note order once per vault (drives #224).
      const orderRoot = get().vault?.root ?? ''
      if (manualOrderLoadedForRoot !== orderRoot) {
        manualOrderLoadedForRoot = orderRoot
        set({ manualNoteOrder: readManualOrder(orderRoot) })
      }
      const startedAt = performance.now()
      const [notes, folders, hasAssetsDirOnDisk] = await Promise.all([
        listNotesFromBridge(),
        window.zen.listFolders(),
        window.zen.hasAssetsDir()
      ])
      if (request !== noteIndexRequest) return
      if (!isCurrent()) {
        // The same vault's layout moved while it was listed, which is what a
        // resync that fetches settings and notes side by side does when files
        // settle it (#1023). This listing may predate the move and is dropped,
        // but with nothing to follow it the sidebar stayed empty: list again.
        if (get().vault === listedVault && window.zen === listedBridge) await get().refreshNotes()
        return
      }
      recordRendererPerf('store.refreshNotes.fetch', performance.now() - startedAt, {
        notes: notes.length,
        folders: folders.length,
        hasAssetsDir: hasAssetsDirOnDisk
      })
      set((s) => {
        const applyStartedAt = performance.now()
        const noteMetaByPath = new Map(notes.map((note) => [note.path, note] as const))
        const existingPaths = new Set(notes.map((n) => n.path))
        // Drop tabs whose notes no longer exist. The currently focused
        // selectedPath is exempt so the editor doesn't blank out mid-save,
        // but only when its note actually loaded (or holds unsaved edits):
        // a tab restored from a stale snapshot and promoted to active after
        // its read failed has nothing to blank, and the exemption would keep
        // that ghost alive through every refresh (#564).
        const keep = (path: string): boolean =>
          existingPaths.has(path) ||
          isWorkspaceVirtualTabPath(path) ||
          renamesInFlight.has(path) ||
          // Unsaved edits outrank a listing taken while their file was
          // briefly gone, in a background tab as in the active one (#863).
          s.noteDirty[path] === true ||
          (path === s.selectedPath && s.noteContents[path] !== undefined)
        const prunedLayout = rewritePathsInTree(s.paneLayout, (path) =>
          keep(path) ? path : null
        )
        // #384: never let a background note-list refresh close *every* open
        // note tab at once (a transient/incomplete list — reported on Linux
        // when moving a note to Trash — would otherwise wipe all tabs and drop
        // the user on the home screen). Real deletions are handled precisely by
        // the trash/delete actions and applyChange('unlink').
        const nextLayout = preserveLayoutIfPruneEmptiesNoteTabs(
          s.paneLayout,
          prunedLayout,
          isWorkspaceVirtualTabPath
        )
        const ensured = ensureActivePane(nextLayout, s.activePaneId)
        // Auto-unpin the reference pane if its note has been deleted on
        // disk. Asset pins (PDFs etc.) aren't in the notes index, so
        // we leave them alone — the iframe will just render empty if
        // the file is gone, and the user can unpin manually.
        const pinnedStillExists =
          s.pinnedRefPath !== null &&
          (s.pinnedRefKind === 'asset' ||
            existingPaths.has(s.pinnedRefPath) ||
            s.pinnedRefPath === s.selectedPath)
        const pinnedRefPath = pinnedStillExists ? s.pinnedRefPath : null
        // Prune content caches for paths no longer referenced anywhere.
        const referenced = new Set<string>()
        for (const leaf of allLeaves(nextLayout)) {
          for (const tab of leaf.tabs) referenced.add(tab)
        }
        if (pinnedRefPath) referenced.add(pinnedRefPath)
        // The link popover edits a cached note no pane may have open.
        for (const held of linkPopoverHeldPaths(s)) referenced.add(held)
        // A buffer with an edit not yet on disk stays until its save lands,
        // open or not: the rollover and the task lists edit notes no pane
        // shows, and a listing that landed between such an edit and its
        // debounced save used to drop the edit unwritten.
        const unsaved = (path: string): boolean =>
          s.noteDirty[path] === true || pathSaveTimers.has(path) || pathSaveQueues.has(path)
        const contents: Record<string, NoteContent> = {}
        const dirty: Record<string, boolean> = {}
        for (const [path, content] of Object.entries(s.noteContents)) {
          if (!referenced.has(path) && !unsaved(path)) continue
          const latestMeta = noteMetaByPath.get(path)
          contents[path] = latestMeta ? { ...content, ...latestMeta } : content
        }
        for (const [path, isDirty] of Object.entries(s.noteDirty)) {
          if (referenced.has(path) || unsaved(path)) dirty[path] = isDirty
        }
        const next = {
          notes:
            s.noteSortOrder === 'none'
              ? mergeNotesPreservingOrder(s.notes, notes)
              : notes,
          folders: mergeFoldersPreservingOrder(s.folders, folders),
          hasAssetsDir: hasAssetsDirOnDisk || s.assetFiles.length > 0,
          paneLayout: ensured.layout,
          activePaneId: ensured.activePaneId,
          noteContents: contents,
          noteDirty: dirty,
          pinnedRefPath,
          ...activeFieldsFrom(ensured.layout, ensured.activePaneId, contents, dirty)
        }
        recordRendererPerf('store.refreshNotes.apply', performance.now() - applyStartedAt, {
          notes: notes.length,
          folders: folders.length
        })
        return next
      })
      // The note list is where preamble notes are discovered, so keep them in
      // step with it (no-op unless the setting is on). (#486)
      if (get().typstTagPreambles) void get().refreshTypstPreambles()
      // Template-folder notes too (#1024): a note added, removed or edited in
      // the folder, here or on another device, reaches the picker this way.
      // Unchanged notes are not read again.
      void get().loadFolderTemplates()
    } catch (err) {
      console.error('refresh failed', err)
    }
  },

  renameAsset: async (relPath, nextName) => {
    let result!: AssetMeta
    // Link rewrites touch every referencing note. Reserve the vault while
    // draining saves and refreshing buffers so neither typing nor a workspace
    // switch can overwrite the rewritten links (#785).
    await runWorkspaceTransition(async () => {
      result = await window.zen.renameAsset(relPath, nextName)
      await Promise.all([get().refreshAssets(), get().refreshNotes()])
      await Promise.all(Object.values(get().noteContents).map(({ path, folder }) =>
        get().applyChange({ kind: 'change', path, folder }, { source: 'app' })
      ))
    }, false, true)
    return result
  },
  moveAsset: async (relPath, targetDir) => {
    let result!: AssetMeta
    await runWorkspaceTransition(async () => {
      result = await window.zen.moveAsset(relPath, targetDir)
      await Promise.all([get().refreshAssets(), get().refreshNotes()])
      await Promise.all(Object.values(get().noteContents).map(({ path, folder }) =>
        get().applyChange({ kind: 'change', path, folder }, { source: 'app' })
      ))
    }, false, true)
    return result
  },
  refreshAssets: async () => {
    const request = ++assetIndexRequest
    const isCurrent = captureFolderActionContext(get)
    try {
      const startedAt = performance.now()
      const [rawAssets, hasAssetsDirOnDisk] = await Promise.all([
        window.zen.listAssets(),
        window.zen.hasAssetsDir()
      ])
      if (!isCurrent() || request !== assetIndexRequest) return
      // Hide database internals (sidecar + .bak backups) — they're not
      // standalone files the user manages.
      const assetFiles = rawAssets.filter((a) => !isDatabaseInternalPath(a.path))
      set({
        assetFiles,
        assetFilesListed: true,
        hasAssetsDir: hasAssetsDirOnDisk || assetFiles.length > 0
      })
      recordRendererPerf('store.refreshAssets.fetch', performance.now() - startedAt, {
        assets: assetFiles.length,
        hasAssetsDir: hasAssetsDirOnDisk || assetFiles.length > 0
      })
    } catch (err) {
      console.error('refresh assets failed', err)
    }
  },

  indexImportedAssets: (assets) => {
    const s = get()
    // Before the first listing there is nothing to add to, and that listing
    // is already on its way with these files in it.
    if (!s.assetFilesListed || assets.length === 0) return
    const listed = new Set(s.assetFiles.map((asset) => asset.path))
    const updatedAt = Date.now()
    const added: AssetMeta[] = []
    for (const asset of assets) {
      if (listed.has(asset.path)) continue
      listed.add(asset.path)
      added.push({ path: asset.path, name: asset.name, kind: asset.kind, siblingOrder: 0, size: 0, updatedAt })
    }
    if (added.length === 0) return
    set({ assetFiles: [...added, ...s.assetFiles], hasAssetsDir: true })
    // A listing already in flight may have been read before these files were
    // written, and landing after this would drop them again. A fresh one
    // supersedes it and brings their real size and time.
    void get().refreshAssets()
  },

  deleteAsset: async (relPath) => {
    if (typeof window.zen.deleteAsset !== 'function') {
      window.alert('Asset deletion is not available until the app is restarted.')
      return
    }
    try {
      const deleted = await window.zen.deleteAsset(relPath)
      if (isDeletedAssetRecord(deleted) && typeof window.zen.restoreDeletedAsset === 'function') {
        const entry: AssetUndoEntry = { kind: 'delete-asset', deleted, createdAt: Date.now() }
        set((s) => ({
          assetUndoStack: [...s.assetUndoStack, entry].slice(-MAX_ASSET_UNDO_STACK)
        }))
      }
      await get().refreshAssets()
    } catch (err) {
      console.error('delete asset failed', err)
      window.alert(err instanceof Error ? err.message : String(err))
    }
  },

  undoLastAssetAction: async () => {
    const entry = get().assetUndoStack.at(-1)
    if (!entry) return false
    if (typeof window.zen.restoreDeletedAsset !== 'function') {
      window.alert('Asset undo is not available until the app is restarted.')
      return false
    }

    set((s) => ({ assetUndoStack: s.assetUndoStack.slice(0, -1) }))
    try {
      await window.zen.restoreDeletedAsset(entry.deleted)
      await get().refreshAssets()
      return true
    } catch (err) {
      set((s) => ({
        assetUndoStack: [...s.assetUndoStack, entry].slice(-MAX_ASSET_UNDO_STACK)
      }))
      console.error('undo asset action failed', err)
      window.alert(err instanceof Error ? err.message : String(err))
      return false
    }
  },

  applyChange: async (ev, options) => {
    if (folderMutationBlocks(ev.path)) return
    // The live feed's unlink handling, shared with the resync path below:
    // a deleted note's tab closes wherever it is open.
    const closeUnlinkedNote = (notePath: string): void => {
      // The unlink half of a rename we asked for: the reply will move the
      // tab to the new path (see renamesInFlight).
      if (renamesInFlight.has(notePath)) return
      set((s) => {
        const nextLayout = rewritePathsInTree(s.paneLayout, (p) =>
          p === notePath ? null : p
        )
        const ensured = ensureActivePane(nextLayout, s.activePaneId)
        const { [notePath]: _drop, ...contents } = s.noteContents
        const { [notePath]: _d, ...dirty } = s.noteDirty
        void _drop
        void _d
        return {
          paneLayout: ensured.layout,
          activePaneId: ensured.activePaneId,
          noteContents: contents,
          noteDirty: dirty,
          pinnedRefPath: s.pinnedRefPath === notePath ? null : s.pinnedRefPath,
          linkPopover: s.linkPopover?.path === notePath ? null : s.linkPopover,
          ...activeFieldsFrom(ensured.layout, ensured.activePaneId, contents, dirty)
        }
      })
    }
    // An unlink from outside the app (this app's own deletes and moves close
    // their tabs themselves) may be the first half of a replace, so the tab
    // waits for the file to come back before closing. It never closes over
    // unsaved edits: the note's pending save writes the file back instead,
    // the same way a stale listing never outranks a dirty buffer (#863).
    const settleUnlinkedNote = async (notePath: string): Promise<void> => {
      const root = get().vault?.root
      await new Promise((resolve) => setTimeout(resolve, UNLINK_SETTLE_MS))
      const stillOpen = (): boolean => {
        const s = get()
        return (
          s.vault?.root === root &&
          findLeavesContaining(s.paneLayout, notePath).length > 0 &&
          !s.noteDirty[notePath]
        )
      }
      if (!stillOpen()) return
      const back = await window.zen.readNote(notePath).then(
        () => true,
        () => false
      )
      if (back || !stillOpen()) return
      closeUnlinkedNote(notePath)
    }
    if (ev.scope === 'resync') {
      // The change feed was interrupted and events were lost; re-pull every
      // surface the feed keeps fresh instead of trusting the resumed stream.
      await Promise.all([
        refreshNotesCoalesced(),
        get().refreshAssets(),
        window.zen
          .getVaultSettings()
          .then((settings) => {
            const normalized = normalizeVaultSettings(settings)
            set({
              vaultSettings: normalized,
              ...(get().viewSettingsScope === 'vault' ? viewPrefsFromVault(normalized) : {})
            })
          })
          .catch((err) => {
            console.error('resync vault settings failed', err)
          }),
        get().refreshRootContentHidden(),
        taskIndexWanted(get()) ? get().refreshTasks() : Promise.resolve(),
        // Templates ride the feed too (scope 'templates'), so a gap may have
        // swallowed a template saved on another device.
        get().loadCustomTemplates(),
        // So do agent edit records (scope 'agent-edits').
        get().refreshAgentEdits()
      ])
      // The listing and the settings landed in either order; read the
      // template folder (#1024) against both.
      await get().loadFolderTemplates()
      const stateAfter = get()
      const openTabs = [...new Set(allLeaves(stateAfter.paneLayout).flatMap((leaf) => leaf.tabs))]
      // Databases and comment threads have their own feed scopes ('database',
      // 'comments') whose per-path events the gap swallowed too: re-pull
      // every loaded database (syncDatabaseFromDisk forgets ones deleted on
      // the server and refuses to clobber mid-debounce edits) and the
      // comments of every open note. Any drawing may also have changed;
      // drop all cached previews so embeds re-render instead of showing the
      // pre-gap image.
      invalidateAllExcalidrawPreviews()
      set({ excalidrawPreviewVersion: get().excalidrawPreviewVersion + 1 })
      await Promise.all([
        ...Object.keys(stateAfter.databases).map((csvPath) =>
          get().syncDatabaseFromDisk(csvPath)
        ),
        ...openTabs
          .filter((p) => stateAfter.noteContents[p])
          .map(async (p) => {
            await get().loadNoteComments(p)
          })
      ])
      // Open notes may have changed on the server while the feed was down.
      // Re-read the clean ones; a dirty buffer holds local edits the user
      // has not saved, and clobbering those trades a stale view for lost work.
      const openPaths = openTabs.filter(
        (p) => stateAfter.noteContents[p] && !stateAfter.noteDirty[p]
      )
      await Promise.all(
        openPaths.map(async (openPath) => {
          try {
            const content = await window.zen.readNote(openPath)
            set((s) => {
              const existing = s.noteContents[openPath]
              if (!existing || existing.body === content.body || s.noteDirty[openPath]) return s
              const contents = { ...s.noteContents, [openPath]: content }
              const dirty = { ...s.noteDirty, [openPath]: false }
              // The body comes from the server's disk: the editor starts the
              // note's undo history clean rather than mapping steps onto
              // text written elsewhere (#852).
              noteDiskRevisions.set(openPath, noteDiskRevision(openPath) + 1)
              return {
                noteContents: contents,
                noteDirty: dirty,
                ...activeFieldsFrom(s.paneLayout, s.activePaneId, contents, dirty)
              }
            })
          } catch {
            // refreshNotes above deliberately never prunes selectedPath and
            // refuses a prune that would close every note tab (#384),
            // deferring real deletions to unlink events that a resync can
            // never deliver. The fresh note list is the second witness: a
            // path missing from it that also fails to read was deleted on
            // the server while the feed was down, so close its tab like the
            // lost unlink event would have. Dirty buffers never reach this
            // loop, so unsaved local edits survive.
            if (!get().notes.some((n) => n.path === openPath)) {
              closeUnlinkedNote(openPath)
            }
          }
        })
      )
      // The feed came back, so the server did: the saves that failed while
      // it was away go now instead of waiting out their backoff (#1108).
      // The dirty buffers above were left alone for exactly this.
      void get().retryFailedSaves()
      return
    }
    if (ev.scope === 'comments') {
      await get().loadNoteComments(ev.path)
      return
    }
    if (ev.scope === 'agent-edits') {
      // An assistant edited the note through MCP, or a review moved on.
      await get().refreshAgentEdit(ev.path)
      return
    }
    if (ev.scope === 'templates') {
      // A custom template changed on disk: another client on this vault, a
      // synced dotfile, or this app's own save. Re-list the templates, not
      // the note tree; a template is not a note.
      await get().loadCustomTemplates()
      return
    }
    if (ev.scope === 'database') {
      // On delete, forget the database instead of re-reading a file that's gone
      // (which throws "Database not found"); otherwise sync from disk.
      if (ev.kind === 'unlink') {
        await get().forgetDatabase(ev.path)
      } else {
        await get().syncDatabaseFromDisk(ev.path)
      }
      // A change says nothing new about a database that is not loaded, unless
      // one that is links to it.
      const { databases } = get()
      if (ev.kind !== 'change' || (!databases[ev.path] && Object.values(databases).some((doc) => linkedCsvPaths(doc).includes(ev.path))))
        refreshUnreadLinks(get)
      // Surface a newly-created (or removed) .csv in the note list.
      if (ev.kind !== 'change') await get().refreshAssets()
      return
    }
    // A vault whose vault.json does not state its layout has it inferred from
    // the root's own entries, so the first folder or note to land there can
    // move it to root mode, and only main notices (#1023). Filling an empty
    // vault left every note under a collapsed Inbox until a reload.
    if (!ev.path.includes('/') && (ev.scope === undefined || ev.scope === 'folder')) {
      const root = get().vault?.root
      void window.zen
        .getVaultSettings()
        .then((settings) => {
          const next = normalizeVaultSettings(settings)
          if (
            get().vault?.root === root &&
            next.primaryNotesLocation !== get().vaultSettings.primaryNotesLocation
          ) {
            set({ vaultSettings: next })
          }
          void get().refreshRootContentHidden()
        })
        .catch((err) => {
          console.error('refresh vault settings failed', err)
        })
    }
    if (ev.scope === 'folder') {
      // A folder was created/removed/renamed externally (e.g. in another
      // client sharing this vault). An empty folder produces no note event,
      // so refresh the tree explicitly — refreshNotes() re-lists folders.
      await refreshNotesCoalesced()
      return
    }
    // Excalidraw drawings are notes (they live in the notes tree), so treat
    // their change events as note events, not asset events.
    const pathIsNote =
      ev.path.toLowerCase().endsWith('.md') || isExcalidrawPath(ev.path)
    if (ev.scope !== 'vault-settings' && !pathIsNote) {
      await get().refreshAssets()
      return
    }
    // An Excalidraw drawing changed on disk — drop its cached PNG preview
    // and bump the version so editor widgets and preview embeds re-render.
    if (isExcalidrawPath(ev.path) || isObsidianExcalidrawPath(ev.path)) {
      invalidateExcalidrawPreview(ev.path)
      set({ excalidrawPreviewVersion: get().excalidrawPreviewVersion + 1 })
    }
    await Promise.all([
      refreshNotesCoalesced(),
      ev.scope === 'vault-settings'
        ? window.zen
            .getVaultSettings()
            .then((settings) => {
              const normalized = normalizeVaultSettings(settings)
              const templateFolderBefore = resolveTemplateFolder(get().vaultSettings)
              // Re-overlay view overrides if vault.json changed externally — only
              // in per-vault scope. (#292)
              set({
                vaultSettings: normalized,
                ...(get().viewSettingsScope === 'vault' ? viewPrefsFromVault(normalized) : {})
              })
              // A display name edited outside (#692) renames the open vault
              // too; the remembered list is what main rewrites, so refetch it.
              const nameBefore = get().vault?.name
              applyVaultNameFromSettings(normalized)
              if (get().vault?.name !== nameBefore) void get().refreshLocalVaults()
              // A template folder set on another device or by hand (#1024)
              // changes the picker and which checkboxes count as tasks.
              if (resolveTemplateFolder(normalized) !== templateFolderBefore) {
                void get().loadFolderTemplates()
                if (taskIndexWanted(get())) void get().refreshTasks()
              }
            })
            .catch((err) => {
              console.error('refresh vault settings failed', err)
            })
        : Promise.resolve()
    ])
    const state = get()

    if (ev.scope === 'vault-settings') return

    // A record "page" note changed on disk — re-sync any open database that
    // links to it so the Table's page icon (empty vs has-content) updates. The
    // page note needn't be open in a pane; the database tab is what shows it.
    for (const [csvPath, dbDoc] of Object.entries(state.databases)) {
      if (dbDoc.pages && Object.values(dbDoc.pages).includes(ev.path)) {
        void get().syncDatabaseFromDisk(csvPath)
      }
    }

    // Keep the shared task cache in sync as files change externally or via our
    // own writes — cheap per-path rescans instead of walking the whole vault.
    // This covers the Tasks view (incl. inactive tabs, so returning to Kanban
    // doesn't show stale cards) and the calendar panel, whose weekly task list
    // otherwise kept showing a daily note's tasks as they were at the last full
    // scan (stale checked-state, missing newly added tasks).
    //
    // Reminders read the same cache with nothing on screen, so with them on a
    // file another program writes reaches it too (#1065). An index that holds
    // nothing yet may never have been loaded: splicing one file into it would
    // pass for the whole vault (Home and the calendar load only an empty list,
    // and the reminder schedule would drop every other task), so a file with
    // tasks loads it whole instead. That happens once; later changes splice.
    const surfaceVisible = tasksSurfaceVisible(state)
    if (surfaceVisible || remindersNeedTaskIndex(state)) {
      if (ev.kind === 'unlink') {
        if (state.vaultTasks.some((t) => t.sourcePath === ev.path)) {
          set((s) => ({
            vaultTasks: s.vaultTasks.filter((t) => t.sourcePath !== ev.path)
          }))
        }
      } else if (surfaceVisible || state.vaultTasks.length > 0 || state.tasksLoading) {
        await get().rescanTasksForPath(ev.path)
      } else {
        const fresh = await window.zen.scanTasksForPath(ev.path).catch(() => [])
        const after = get()
        if (
          after.vault === state.vault &&
          after.vaultTasks.length === 0 &&
          !after.tasksLoading &&
          withoutTemplateFolderTasks(fresh, after.vaultSettings).length > 0
        ) {
          void after.refreshTasks()
        }
      }
    }

    // Only react when the path is actually open somewhere.
    const open = findLeavesContaining(state.paneLayout, ev.path).length > 0
    if (!open) return

    if (ev.kind === 'unlink') {
      await settleUnlinkedNote(ev.path)
      return
    }

    // 'add' counts as new content for a note we already hold open. A writer
    // that renames a file into place (ZenNotes saving atomically, but equally
    // git, rsync, Syncthing or vim) shows up on Linux as IN_MOVED_TO, which the
    // server's watcher reports as 'add' rather than 'change'; treating it as
    // noise left the buffer showing content that no longer existed on disk.
    if (ev.kind === 'change' || ev.kind === 'add') {
      try {
        const beforeRead = get()
        if (beforeRead.noteDirty[ev.path]) return
        const bodyBeforeRead = beforeRead.noteContents[ev.path]?.body
        const readVersion = (noteContentVersions.get(ev.path) ?? 0) + 1
        noteContentVersions.set(ev.path, readVersion)
        const content = await window.zen.readNote(ev.path)
        set((s) => {
          const existing = s.noteContents[ev.path]
          if (
            s.vault?.root !== beforeRead.vault?.root ||
            existing?.body !== bodyBeforeRead ||
            noteContentVersions.get(ev.path) !== readVersion
          ) return s
          // Compare against the current buffer, not a historical local save:
          // a Cloud restore can legitimately bring those old bytes back.
          if (existing && existing.body === content.body) return s
          // Never replace a dirty buffer: it holds edits the user has not
          // saved, and the editor applies this push as a non-undoable doc
          // swap (#247), so a stale or truncated read here destroyed work
          // with no way back (#585). Same policy as the resync path above;
          // the pending save will reconcile disk with the buffer instead.
          if (s.noteDirty[ev.path]) return s
          const contents = { ...s.noteContents, [ev.path]: content }
          const dirty = { ...s.noteDirty, [ev.path]: false }
          // Text from disk, not from this app: the editor starts the note's
          // undo history clean, since the user's steps would map onto text
          // nobody here wrote (#852). A rewrite the app made itself keeps it.
          if (options?.source !== 'app') {
            noteDiskRevisions.set(ev.path, noteDiskRevision(ev.path) + 1)
          }
          return {
            noteContents: contents,
            noteDirty: dirty,
            ...activeFieldsFrom(s.paneLayout, s.activePaneId, contents, dirty)
          }
        })
      } catch {
        /* ignore — note may have been moved in the same tick */
      }
    }
  },

  updateActiveBody: (body) => {
    const path = get().selectedPath
    if (!path) return
    get().updateNoteBody(path, body)
  },

  updateNoteBody: (path, body) => {
    if (isNoteEditingLocked(get().vault, path)) return
    let backOnDisk = false
    set((s) => {
      const existing = s.noteContents[path]
      if (existing) body = rewriteRenamingBody(path, body, existing.folder)
      if (!existing || existing.body === body) return s
      if (!s.noteDirty[path]) savedBodies.set(path, existing.body)
      // While a write is in flight the bytes on disk are changing under us,
      // so only a settled note can be declared back on them; the completion
      // below records what actually landed for the next comparison.
      backOnDisk = !pathSaveQueues.has(path) && savedBodies.get(path) === body
      const contents = { ...s.noteContents, [path]: { ...existing, body } }
      const dirty = { ...s.noteDirty, [path]: !backOnDisk }
      // Editing a preview tab promotes it to a permanent tab (VS Code
      // behavior) so the edit can't be displaced by the next preview.
      // Cheap guard first: this runs on every keystroke.
      const needsPromote = allLeaves(s.paneLayout).some((l) => l.previewTab === path)
      const layout = needsPromote
        ? (mapLeaves(s.paneLayout, (l) => leafWithPromotedTab(l, path)) ?? s.paneLayout)
        : s.paneLayout
      return {
        noteContents: contents,
        noteDirty: dirty,
        ...(layout !== s.paneLayout ? { paneLayout: layout } : {}),
        ...activeFieldsFrom(layout, s.activePaneId, contents, dirty)
      }
    })
    if (backOnDisk) {
      savedBodies.delete(path)
      const pending = pathSaveTimers.get(path)
      if (pending) {
        clearTimeout(pending)
        pathSaveTimers.delete(path)
      }
      // Undone back to what is on disk: nothing is left to lose.
      if (path in get().noteSaveErrors) void get().retryFailedSaves([path])
      return
    }
    if (folderMutationBlocks(path)) return
    // Debounced disk write.
    const existing = pathSaveTimers.get(path)
    if (existing) clearTimeout(existing)
    pathSaveTimers.set(
      path,
      setTimeout(() => {
        pathSaveTimers.delete(path)
        void get().persistNote(path)
      }, PATH_SAVE_DEBOUNCE_MS)
    )
  },

  persistActive: async () => {
    const path = get().selectedPath
    if (!path) return
    await get().persistNote(path)
  },

  persistNote: async (path, duringFolderMutation = false, options) => {
    const isCurrent = captureFolderActionContext(get)
    const pending = pathSaveTimers.get(path)
    if (pending) {
      clearTimeout(pending)
      pathSaveTimers.delete(path)
    }
    const performWrite = async (): Promise<void> => {
      if (!isCurrent()) return
      const s = get()
      if (!duringFolderMutation && folderMutationBlocks(path)) return
      const content = s.noteContents[path]
      if (!content || !s.noteDirty[path]) return
      try {
        // Snapshot only after earlier writes finish. A second caller sees the
        // newest buffer here, then becomes the last writer by construction.
        const writtenBody = content.body
        const tagsBefore = s.notes.find((note) => note.path === path)?.tags
        noteContentVersions.set(path, (noteContentVersions.get(path) ?? 0) + 1)
        const meta = options?.baseSha256
          ? await window.zen.writeNote(path, writtenBody, options)
          : await window.zen.writeNote(path, writtenBody)
        if (!isCurrent()) return
        // Saving a Typst preamble note changes the definitions every note tagged
        // for it compiles against, so reload and repaint open panes. (#486)
        if (
          get().typstTagPreambles &&
          isTypstPreamblePath(
            path,
            resolveTypstPreambleFolder(get().vaultSettings?.typstPreambles?.folder)
          )
        ) {
          void get().refreshTypstPreambles()
        }
        const recovered = path in get().noteSaveErrors
        clearSaveRetry(path)
        set((cur) => {
          // Keystrokes that landed while the write was in flight leave the
          // buffer ahead of disk. The queued caller will persist them next,
          // unless they take the buffer back to the bytes just written.
          const stillCurrent = cur.noteContents[path]?.body === writtenBody
          if (stillCurrent || !cur.noteContents[path]) savedBodies.delete(path)
          else savedBodies.set(path, writtenBody)
          const dirty = stillCurrent ? { ...cur.noteDirty, [path]: false } : cur.noteDirty
          const { [path]: _settled, ...noteSaveErrors } = cur.noteSaveErrors
          return {
            noteDirty: dirty,
            ...(path in cur.noteSaveErrors ? { noteSaveErrors } : {}),
            notes: cur.notes.map((n) => (n.path === meta.path ? { ...n, ...meta } : n)),
            ...activeFieldsFrom(cur.paneLayout, cur.activePaneId, cur.noteContents, dirty)
          }
        })
        // A template edited in the editor (#1024) reaches the picker with the
        // save, without waiting for the watcher's echo: the listing stamp just
        // moved, so the folder load reads this note again.
        if (isPathInTemplateFolder(path, resolveTemplateFolder(get().vaultSettings))) {
          void get().loadFolderTemplates()
        }
        if (recovered) {
          dismissSaveFailureToast(path)
          useToastStore.getState().addToast(`Saved “${noteTitleForToast(get, path)}”.`, 'success')
        }
        // This app saved the note, which is what the workflow event triggers
        // listen for. A tag the note did not carry before is its own event.
        emitNoteEvent('note-saved', path)
        if (tagsBefore !== undefined && meta.tags.some((tag) => !tagsBefore.includes(tag))) {
          emitNoteEvent('tag-added', path)
        }
      } catch (err) {
        console.error('writeNote failed', err)
        if (isCurrent()) recordSaveFailure(path, err)
      }
    }
    const previous = pathSaveQueues.get(path)
    // Start the first write synchronously through its first await, preserving
    // the body visible to this call. Later callers wait for that promise and
    // snapshot the newest buffer only when their turn begins.
    const run = previous ? previous.catch(() => {}).then(performWrite) : performWrite()
    pathSaveQueues.set(path, run)
    try {
      await run
    } finally {
      if (pathSaveQueues.get(path) === run) pathSaveQueues.delete(path)
    }
  },

  retryFailedSaves: async (paths) => {
    if (!paths && Object.values(get().oneLineDrafts).some((d) => d.failed)) void get().saveOneLines()
    const targets = paths ?? Object.keys(get().noteSaveErrors)
    await Promise.all(
      targets.map(async (path) => {
        if (!(path in get().noteSaveErrors)) return
        const pending = saveRetryTimers.get(path)
        if (pending) clearTimeout(pending)
        saveRetryTimers.delete(path)
        const settle = (): void => {
          clearSaveRetry(path)
          dismissSaveFailureToast(path)
          set((cur) => {
            if (!(path in cur.noteSaveErrors)) return cur
            const { [path]: _gone, ...rest } = cur.noteSaveErrors
            return { noteSaveErrors: rest }
          })
        }
        const before = get()
        if (!before.noteContents[path] || !before.noteDirty[path]) {
          settle()
          return
        }
        // A save already running reports its own outcome.
        if (pathSaveQueues.has(path)) return
        const isCurrent = captureFolderActionContext(get)
        // Someone else may have edited this note on the server while it was
        // out of reach, and a plain retry would write over them. Read first;
        // if the server moved away from what this edit started from, keep
        // its version beside the note before saving ours. A server that
        // supports conditional writes then refuses ours if the note moves
        // again before it lands (the base sha256 below); an older one leaves
        // only that one round trip open, down from the minutes an outage
        // opens.
        let serverBody: string | null = null
        let serverSha256: string | undefined
        try {
          const server = await window.zen.readNote(path)
          serverBody = server.body
          serverSha256 = server.sha256
        } catch {
          // Still unreachable (the save below fails and reschedules), or the
          // note is gone from the server, where saving puts the edits back.
        }
        if (!isCurrent()) return
        const buffer = get().noteContents[path]?.body
        if (buffer === undefined || !get().noteDirty[path]) {
          settle()
          return
        }
        if (
          serverBody !== null &&
          !serverBodyIsSafeToOverwrite(serverBody, savedBodies.get(path), buffer)
        ) {
          const copy = serverCopyPath(path, (candidate) =>
            get().notes.some((note) => note.path === candidate)
          )
          try {
            await window.zen.writeNote(copy, serverBody)
          } catch (err) {
            console.error('writeNote failed', err)
            recordSaveFailure(path, err)
            return
          }
          if (!isCurrent()) return
          // The original path now holds what the copy holds; our save
          // replaces those bytes, and nothing of theirs is lost.
          savedBodies.set(path, serverBody)
          const title = noteTitleForToast(get, path)
          const copyTitle = copy.slice(copy.lastIndexOf('/') + 1).replace(/\.md$/i, '')
          useToastStore
            .getState()
            .addToast(
              `“${title}” changed on the server while it could not be saved here. The server’s version is kept as “${copyTitle}”.`,
              'info',
              undefined,
              10_000
            )
          void get().refreshNotes()
        }
        // On the version just read, where the server can say so: someone
        // saving the note between that read and this write turns the write
        // into a refusal instead of a silent overwrite, and the retry that
        // follows at once (recordSaveFailure) keeps their version beside ours.
        await get().persistNote(path, false, serverSha256 ? { baseSha256: serverSha256 } : undefined)
      })
    )
  },

  refreshAgentEdits: async () => {
    const list = window.zen.listAgentEdits
    if (!list || !window.zen.getCapabilities().supportsAgentEditReview) {
      set({ agentEdits: {} })
      return
    }
    const isCurrent = captureFolderActionContext(get)
    try {
      const summaries = await list()
      if (!isCurrent()) return
      set({ agentEdits: Object.fromEntries(summaries.map((summary) => [summary.notePath, summary])) })
    } catch (err) {
      console.error('listAgentEdits failed', err)
    }
  },

  refreshAgentEdit: async (path) => {
    const read = window.zen.readAgentEdit
    if (!read || !window.zen.getCapabilities().supportsAgentEditReview) return
    const isCurrent = captureFolderActionContext(get)
    try {
      const record = await read(path)
      if (!isCurrent()) return
      set((s) => {
        const next = { ...s.agentEdits }
        if (record) {
          const latest = record.edits.at(-1)
          next[path] = {
            notePath: path,
            agent: latest?.agent ?? 'Assistant',
            at: latest?.at ?? 0,
            edits: record.edits.length
          }
        } else {
          delete next[path]
        }
        return { agentEdits: next }
      })
    } catch (err) {
      console.error('readAgentEdit failed', err)
    }
  },

  loadNoteComments: async (path) => {
    return trackCommentOperation(path, [], async () => {
      const isCurrent = captureFolderActionContext(get)
      if (!path || isWorkspaceVirtualTabPath(path)) return []
      try {
        const comments = await window.zen.readNoteComments(path)
        if (!isCurrent()) return []
        set((s) => ({
          noteComments: { ...s.noteComments, [path]: comments }
        }))
        return comments
      } catch (err) {
        console.error('readNoteComments failed', err)
        return get().noteComments[path] ?? []
      }
    })
  },

  addNoteComment: async (input) => {
    return trackCommentOperation(input.notePath, null, async () => {
      const isCurrent = captureFolderActionContext(get)
      const path = input.notePath
      if (!path || isWorkspaceVirtualTabPath(path)) return null
      const body = input.body.trim()
      if (!body) return null
      const now = Date.now()
      const current = get().noteComments[path] ?? (await get().loadNoteComments(path))
      const draft: NoteCommentInput = {
        ...input,
        notePath: path,
        body,
        createdAt: input.createdAt ?? now,
        updatedAt: now,
        resolvedAt: input.resolvedAt ?? null
      }
      try {
        if (!isCurrent()) return null
        const comments = await window.zen.writeNoteComments(path, [...current, draft])
        const created = comments[comments.length - 1] ?? null
        if (!isCurrent()) return null
        set((s) => ({
          noteComments: { ...s.noteComments, [path]: comments },
          activeCommentId: created?.id ?? s.activeCommentId
        }))
        return created
      } catch (err) {
        console.error('writeNoteComments failed', err)
        return null
      }
    })
  },

  updateNoteComment: async (path, id, patch) => {
    return trackCommentOperation(path, undefined, async () => {
      const isCurrent = captureFolderActionContext(get)
      if (!path || !id) return
      const current = get().noteComments[path] ?? (await get().loadNoteComments(path))
      const now = Date.now()
      const next = current.map((comment) =>
        comment.id === id
          ? {
              ...comment,
              ...patch,
              body: patch.body !== undefined ? patch.body.trim() : comment.body,
              updatedAt: now
            }
          : comment
      )
      try {
        if (!isCurrent()) return undefined
        const comments = await window.zen.writeNoteComments(path, next)
        if (!isCurrent()) return undefined
        set((s) => ({
          noteComments: { ...s.noteComments, [path]: comments },
          activeCommentId:
            s.activeCommentId && comments.some((comment) => comment.id === s.activeCommentId)
              ? s.activeCommentId
              : null
        }))
      } catch (err) {
        console.error('updateNoteComment failed', err)
      }
    })
  },

  deleteNoteComment: async (path, id) => {
    return trackCommentOperation(path, undefined, async () => {
      const isCurrent = captureFolderActionContext(get)
      if (!path || !id) return
      const current = get().noteComments[path] ?? (await get().loadNoteComments(path))
      const next = current.filter((comment) => comment.id !== id)
      try {
        if (!isCurrent()) return undefined
        const comments = await window.zen.writeNoteComments(path, next)
        if (!isCurrent()) return undefined
        set((s) => ({
          noteComments: { ...s.noteComments, [path]: comments },
          activeCommentId: s.activeCommentId === id ? null : s.activeCommentId
        }))
      } catch (err) {
        console.error('deleteNoteComment failed', err)
      }
    })
  },


  setActiveCommentId: (id) => set({ activeCommentId: id }),

  formatActiveNote: async () => {
    const s = get()
    const path = s.selectedPath
    if (!path) return
    const content = s.noteContents[path]
    if (!content) return
    try {
      const formatted = await formatMarkdown(content.body)
      if (formatted === content.body) return
      get().updateNoteBody(path, formatted)
      await get().persistNote(path)
    } catch (err) {
      console.error('formatActiveNote failed', err)
    }
  },

  renameNote: async (oldPath, nextTitle, hostIsCurrent) => {
    if (!oldPath) return
    try {
      const moved = await mutateNoteImpl(oldPath, () => window.zen.renameNote(oldPath, nextTitle), hostIsCurrent, true)
      if (moved && moved.path !== oldPath) emitNoteEvent('note-moved', moved.path)
    } catch (err) {
      if (hostIsCurrent) throw err
      console.error('renameNote failed', err)
      // Every rename in the UI (title field, sidebar, note list, :rename)
      // lands here, and a refusal used to leave the old name in place with
      // nothing said about why (#839).
      const title =
        get().notes.find((note) => note.path === oldPath)?.title ??
        oldPath.split('/').pop()?.replace(/\.(md|excalidraw)$/i, '') ??
        oldPath
      useToastStore
        .getState()
        .addToast(`Could not rename “${title}”: ${humanIpcError(err, 'the rename failed.')}`, 'error')
    }
  },

  renameActive: async (nextTitle) => {
    const oldPath = get().selectedPath
    if (!oldPath) return
    await get().renameNote(oldPath, nextTitle)
  },

  createAndOpen: trackNoteWrite(undefined, async (folder, subpath = '', options) => {
    try {
      const meta = await window.zen.createNote(folder, options?.title, subpath)
      rememberEditModeForCreatedNote(meta.path)
      emitNoteEvent('note-created', meta.path)
      // The heading uses the title the vault settled on, which may carry a
      // " 2" suffix the requested one did not.
      if (options?.tags && options.tags.length > 0) {
        await window.zen.writeNote(meta.path, composeNewNoteBody(meta.title, options.tags))
      }
      // Open the note first and re-list the vault after. Opening needs only
      // the note, and on a phone vault the full listing is one storage query
      // per folder: waiting for it kept a new note 12 to 15 seconds away
      // (zennotesandroid#128). The note joins the list at once so a second
      // quick note right away still picks the next free title.
      set((s) => ({
        notes: s.notes.some((n) => n.path === meta.path) ? s.notes : [...s.notes, meta],
        view: { kind: 'folder', folder, subpath },
        pendingTitleFocusPath: options?.focusTitle ? meta.path : null
      }))
      await get().selectNote(meta.path)
      await get().refreshNotes()
    } catch (err) {
      console.error('createNote failed', err)
    }
  }),

  createDrawingAndOpen: trackNoteWrite(undefined, async (folder, subpath = '') => {
    try {
      const meta = await window.zen.createExcalidraw(folder, subpath)
      await get().refreshNotes()
      set({ view: { kind: 'folder', folder, subpath } })
      await get().selectNote(meta.path)
    } catch (err) {
      console.error('createExcalidraw failed', err)
    }
  }),

  insertEmbedAtCursor: (embed) => {
    const state = get()
    const view = state.editorViewRef
    if (!view) return
    const { from, to } = view.state.selection.main
    view.dispatch({
      changes: { from, to, insert: embed },
      selection: { anchor: from + embed.length },
      scrollIntoView: true
    })
    view.focus()
  },

  newDrawing: trackNoteWrite(undefined, async () => {
    try {
      const s = get()
      const settings = normalizeVaultSettings(s.vaultSettings)
      const { folder, subpath } = resolveCreateLocation(
        settings.drawingsLocation,
        s.activeNote,
        settings
      )
      const meta = await window.zen.createExcalidraw(folder, subpath)
      await get().refreshNotes()
      await get().openNoteInTab(meta.path)
    } catch (err) {
      console.error('newDrawing failed', err)
    }
  }),

  embedNewDrawing: trackNoteWrite(undefined, async () => {
    try {
      const s = get()
      const settings = normalizeVaultSettings(s.vaultSettings)
      const { folder, subpath } = resolveCreateLocation(
        settings.drawingsLocation,
        s.activeNote,
        settings
      )
      const meta = await window.zen.createExcalidraw(folder, subpath)
      if (get().activeNote) {
        get().insertEmbedAtCursor(`![[${meta.path}]]\n`)
      }
      await get().refreshNotes()
      await get().openNoteInTab(meta.path)
    } catch (err) {
      console.error('embedNewDrawing failed', err)
    }
  }),

  createNoteInCurrentFolder: async () => {
    const s = get()
    if (isTrashViewActive(s)) return
    // "Current folder" is the folder of the active note (the one you're
    // editing), not the sidebar's browse view; those drift apart when notes
    // from different folders are open. (#403) Fall back to the browsed folder
    // only when no note is open. (#614)
    const active = s.activeNote
    if (active && active.folder !== 'trash') {
      await get().createAndOpen(active.folder, noteFolderSubpath(active, s.vaultSettings), {
        focusTitle: true
      })
      return
    }
    const v = s.view
    if (v.kind !== 'folder' || v.folder === 'trash') return
    await get().createAndOpen(v.folder, v.subpath, { focusTitle: true })
  },
  createNoteInChosenFolder: async (opts) => {
    const state = get()
    const entered = await promptApp(
      buildNoteDestinationPrompt(opts?.initialPath ?? '', state.folders)
    )
    if (entered == null) return // cancelled
    const dest = parseTemplateDestination(entered)
    await get().createAndOpen(dest.folder, dest.subpath, { focusTitle: true })
  },

  importDroppedMarkdownFiles: trackNoteWrite(undefined, async (files) => {
    const createdPaths: string[] = []
    for (const file of files) {
      try {
        const content = await file.text()
        const title = file.name.replace(/\.(md|markdown)$/i, '').trim()
        const meta = await window.zen.createNote('inbox', title || undefined)
        if (content) await window.zen.writeNote(meta.path, content)
        emitNoteEvent('note-created', meta.path)
        createdPaths.push(meta.path)
      } catch (err) {
        console.error('importDroppedMarkdownFiles failed', file.name, err)
      }
    }
    if (createdPaths.length === 0) return
    await get().refreshNotes()
    for (const path of createdPaths) await get().openNoteInTab(path)
  }),

  closeActiveNote: async () => {
    const state = get()
    const path = state.selectedPath
    if (!path) return
    await get().closeTabInPane(state.activePaneId, path)
  },

  reopenLastClosedTab: async () => {
    while (get().closedTabStack.length > 0) {
      const entry = get().closedTabStack.at(-1)
      if (!entry) return
      set((s) => ({ closedTabStack: s.closedTabStack.slice(0, -1) }))

      const state = get()
      const targetPaneId = findLeaf(state.paneLayout, entry.paneId)
        ? entry.paneId
        : state.activePaneId

      if (!isWorkspaceVirtualTabPath(entry.path)) {
        const noteExists = state.notes.some((note) => note.path === entry.path)
        if (!noteExists) continue
      }

      await get().openNoteInPane(targetPaneId, entry.path, entry.index)
      if (entry.pinned) get().pinTabInPane(targetPaneId, entry.path)
      return
    }
  },

  trashActive: async () => {
    const path = get().selectedPath
    if (!path) return
    await get().trashNote(path)
  },

  trashNote: async (path) => {
    const isCurrent = captureFolderActionContext(get)
    const title = get().notes.find((note) => note.path === path)?.title
    if (!(await confirmMoveToTrash(title, get().vault?.temporary === true)) || !isCurrent() || !get().notes.some(note => note.path === path)) return false
    try {
      await get().changeNoteLifecycle(path, 'trash', isCurrent)
      return isCurrent()
    } catch (error) {
      useToastStore.getState().addToast(humanIpcError(error, 'Could not move the note to Trash.'), 'error')
      return false
    }
  },

  deleteActivePermanently: async () => {
    const path = get().selectedPath
    if (path) await get().deleteNotePermanently(path)
  },

  deleteNotePermanently: async (path) => {
    const isCurrent = captureFolderActionContext(get)
    const title = get().notes.find((note) => note.path === path)?.title
    if (!(await confirmDeletePermanently(title)) || !isCurrent() || !get().notes.some(note => note.path === path)) return false
    try {
      await get().changeNoteLifecycle(path, 'delete', isCurrent)
      return isCurrent()
    } catch (error) {
      useToastStore.getState().addToast(`Could not delete: ${humanIpcError(error, 'the note could not be deleted.')}`, 'error')
      return false
    }
  },

  emptyTrash: async (hostIsCurrent) => {
    const vault = get().vault
    const isCurrent = captureFolderActionContext(get, hostIsCurrent)
    const canReconcile = captureFolderActionContext(get)
    if (!vault || !isCurrent()) return
    if (inFlightTaskMutations.size || taskMutationQueues.size)
      throw new Error('Wait for pending task changes before emptying Trash.')
    const prefix = `${vaultRelativeFolderPath('trash', '', get().vaultSettings)}/`
    const bridge = window.zen
    const unlock = lockNoteEditing(vault, prefix)
    try {
      await mutateFolderContents(get, prefix, isCurrent, canReconcile, async () => {
        await bridge.emptyTrash()
        if (!canReconcile()) return null
        set(s => ({
          ...rewriteFolderWorkspace(s, prefix, null),
          notes: s.notes.filter(note => !note.path.startsWith(prefix)),
          folders: s.folders.filter(folder => folder.folder !== 'trash'),
          view: s.view.kind === 'folder' && s.view.folder === 'trash'
            ? {kind:'folder',folder:'trash',subpath:''} : s.view
        }))
        savePrefs(collectPrefs(get()))
        writeManualOrder(vault.root, get().manualNoteOrder)
        await get().applyFavorites(get().vaultSettings.favorites.filter(path => !path.startsWith(prefix)))
        if (isCurrent()) await get().refreshNotes()
        return null
      })
    } finally {unlock()}
  },

  changeNoteLifecycle: async (path, action, hostIsCurrent) => {
    const isCurrent = captureFolderActionContext(get, hostIsCurrent)
    const canReconcile = captureFolderActionContext(get)
    const source = get().notes.find(note => note.path === path)
    if (!source || !isCurrent()) return null
    const bridge = window.zen
    const systemTrash = action === 'trash' && get().vault?.temporary === true
    if (action === 'delete' || systemTrash) {
      const unlock = lockNoteEditing(get().vault!, path)
      let committed = false
      try {
        await mutateNoteImpl(path, async () => {
          if (systemTrash) await bridge.moveToTrash(path)
          else await bridge.deleteNote(path)
          committed = true
          return null
        }, isCurrent)
        if (systemTrash && committed && canReconcile()) {
          useToastStore.getState().addToast('Moved to system Trash', 'info')
        }
        return null
      } finally {
        unlock()
      }
    }
    const meta = await mutateNoteImpl(path, () => {
      if (action === 'archive') return bridge.archiveNote(path)
      if (action === 'trash') return bridge.moveToTrash(path)
      return source.folder === 'archive' ? bridge.unarchiveNote(path) : bridge.restoreFromTrash(path)
    }, isCurrent)
    if (meta && meta.path !== path) emitNoteEvent('note-moved', meta.path)
    if (meta && canReconcile() && (action === 'archive' || action === 'trash')) {
      if (get().noteDirty[meta.path]) throw new Error('The moved note still has unsaved changes.')
      set(s => withoutNoteInWorkspace(s, meta.path))
      savePrefs(collectPrefs(get()))
    }
    return meta
  },

  followWorkflowMoves: (moves, options) => {
    const openTabs = new Set(allLeaves(get().paneLayout).flatMap((leaf) => leaf.tabs))
    const open = moves.filter(({ from, to }) => from !== to && (openTabs.has(from) || from in get().noteContents))
    for (const { from } of open) renamesInFlight.add(from)
    return async () => {
      try {
        if (open.length === 0) return
        await get().refreshNotes()
        const notes = get().notes
        for (const { from, to } of open) {
          // Asked of the disk, not of the list: a refresh that was already in
          // flight when the run landed answers with the vault as it was.
          const landed = await window.zen.readNote(to).then((content) => content.body, () => null)
          if (landed === null) continue
          if (await window.zen.readNote(from).then(() => true, () => false)) continue
          // The promised path can be taken by another note, in which case the
          // applier suffixed ours and this file is someone else's: only a file
          // that reads exactly as the buffer did is the note that moved. An undo
          // carries the note back to a path the ledger restored for it, so there
          // the bytes may differ (the run edited the note after moving it) and
          // a clean buffer takes the restored text instead.
          const buffer = get().noteContents[from]
          let restored: string | null = null
          if (buffer && landed !== buffer.body) {
            if (!options?.reverting || get().noteDirty[from]) continue
            restored = landed
          }
          const meta = notes.find((note) => note.path === to)
          set((s) => {
            const rewritten = rewriteFolderWorkspace(s, from, to)
            const contents = rewritten.noteContents!
            if (meta && contents[to]) contents[to] = { ...contents[to], ...meta }
            if (restored !== null && contents[to]) contents[to] = { ...contents[to], body: restored }
            return {
              ...rewritten,
              ...activeFieldsFrom(rewritten.paneLayout!, rewritten.activePaneId!, contents, rewritten.noteDirty!)
            }
          })
        }
        savePrefs(collectPrefs(get()))
      } finally {
        for (const { from } of open) renamesInFlight.delete(from)
      }
    }
  },

  restoreActive: async () => {
    const path = get().selectedPath
    if (!path) return
    try { await get().changeNoteLifecycle(path, 'restore') }
    catch (error) { useToastStore.getState().addToast(humanIpcError(error, 'Could not restore the note.'), 'error') }
  },

  archiveActive: async () => {
    const path = get().selectedPath
    if (!path) return
    const isCurrent = captureFolderActionContext(get)
    if (!(await get().confirmArchiveNotes([path])) || !isCurrent()) return
    try { await get().changeNoteLifecycle(path, 'archive', isCurrent) }
    catch (error) { useToastStore.getState().addToast(humanIpcError(error, 'Could not archive the note.'), 'error') }
  },

  unarchiveActive: async () => {
    const path = get().selectedPath
    if (!path) return
    try { await get().changeNoteLifecycle(path, 'restore') }
    catch (error) { useToastStore.getState().addToast(humanIpcError(error, 'Could not restore the note.'), 'error') }
  },

  exportActiveNoteDocx: async () => {
    const path = get().selectedPath
    if (!path) return
    try {
      // The export reads the file, so unsaved edits must land first: same
      // rule as the PDF path.
      await get().persistNote(path)
      if (get().noteDirty[path]) {
        throw new Error('Could not save the note before exporting it.')
      }
      const docxPath = await window.zen.exportNoteDocx(path)
      // Null means the save dialog was cancelled, which is not a result.
      if (docxPath) {
        const { useToastStore } = await import('./lib/toast')
        useToastStore.getState().addToast('Word document exported', 'success', {
          label: 'Show in folder',
          onClick: () => void window.zen.revealFilePath(docxPath)
        })
      }
    } catch (err) {
      console.error('exportNoteDocx failed', err)
      const { useToastStore } = await import('./lib/toast')
      useToastStore
        .getState()
        .addToast(
          err instanceof Error ? err.message : 'Could not export the note as a Word document.',
          'error'
        )
    }
  },

  exportActiveNoteMarkdown: async () => {
    const path = get().selectedPath
    if (!path) return
    try {
      // The export reads the saved note, so unsaved edits must land first, a
      // table cell still being typed in included.
      commitPendingEditsInPlace()
      const onDisk = savedBodies.get(path)
      await get().persistNote(path)
      // Typing that went on during the save leaves the note unsaved again. Only
      // a save that wrote nothing stops the export.
      if (get().noteDirty[path] && savedBodies.get(path) === onDisk) {
        throw new Error('Could not save the note before exporting it.')
      }
      const body = get().noteContents[path]?.body ?? ''
      const markdownPath = await window.zen.exportNoteMarkdown(path)
      // Null: cancelled, or a browser download, which shows itself.
      if (markdownPath) {
        useToastStore.getState().addToast(
          embedsVaultFiles(body)
            ? 'Markdown exported. Embedded files stay in your vault.'
            : 'Markdown exported',
          'success',
          {
            label: 'Show in folder',
            onClick: () => void window.zen.revealFilePath(markdownPath)
          }
        )
      }
    } catch (err) {
      console.error('exportNoteMarkdown failed', err)
      useToastStore
        .getState()
        .addToast(humanIpcError(err, 'Could not export the note as Markdown.'), 'error')
    }
  },

  exportActiveNotePdf: async () => {
    const path = get().selectedPath
    if (!path) return
    const appInfo = window.zen.getAppInfo()
    let preparedExportWindow: Window | null = null
    try {
      if (appInfo.runtime === 'web') {
        preparedExportWindow = window.open('', 'zennotes-pdf-export')
        if (preparedExportWindow && preparedExportWindow.document) {
          preparedExportWindow.document.title = 'Preparing PDF export…'
          preparedExportWindow.document.body.innerHTML =
            '<div style="margin:40px;font:16px/1.6 -apple-system,BlinkMacSystemFont,Inter,system-ui,sans-serif;color:#1f2937">Preparing PDF export…</div>'
        }
      }
      await get().persistNote(path)
      if (get().noteDirty[path]) {
        throw new Error('Could not save the note before exporting the PDF.')
      }
      const pdfPath = await window.zen.exportNotePdf(path)
      // A returned path means a real file was written on disk — desktop only.
      // Web returns null (it navigates the prepared window to a print view, which
      // is the feedback there, so we must NOT close that window), and desktop
      // returns null when the save dialog is cancelled. Only then confirm + offer
      // to reveal the file. (#257)
      if (pdfPath) {
        const { useToastStore } = await import('./lib/toast')
        useToastStore.getState().addToast('PDF exported', 'success', {
          label: 'Show in folder',
          onClick: () => void window.zen.revealFilePath(pdfPath)
        })
      }
    } catch (err) {
      preparedExportWindow?.close()
      console.error('exportNotePdf failed', err)
      const { useToastStore } = await import('./lib/toast')
      useToastStore.getState().addToast(
        err instanceof Error ? err.message : 'Could not export the note as a PDF.',
        'error'
      )
    }
  },

  copyActiveNoteAsMarkdown: async () => {
    const s = get()
    const active = s.activeNote
    if (!active) return
    let body = s.noteContents[active.path]?.body
    if (body == null) {
      try {
        body = (await window.zen.readNote(active.path)).body
      } catch {
        return
      }
    }
    window.zen.clipboardWriteText(body)
  },

  copyActiveNoteAsHtml: async () => {
    const s = get()
    const active = s.activeNote
    if (!active) return
    let body = s.noteContents[active.path]?.body
    if (body == null) {
      try {
        body = (await window.zen.readNote(active.path)).body
      } catch {
        return
      }
    }
    const { useToastStore } = await import('./lib/toast')
    try {
      // Lazy: the renderer chain rides the markdown vendor chunk, which has
      // no business on the boot path for a clipboard command.
      const { renderNoteEmailHtml, collectEmailImageRefs } = await import('./lib/note-email-html')
      const { resolveAssetVaultRelativePath } = await import('./lib/local-assets')
      // Every local image rides along as a data: URI (#628). Anything the
      // vault cannot serve, or that is too big for a mail body, keeps the
      // alt-text fallback.
      const images = new Map<string, string>()
      for (const ref of collectEmailImageRefs(body)) {
        const rel = resolveAssetVaultRelativePath(s.vault?.root, active.path, ref)
        if (!rel) continue
        try {
          const base64 = await window.zen.readVaultAssetBase64(rel)
          if (base64.length > EMAIL_IMAGE_MAX_BASE64) continue
          images.set(ref, `data:${emailImageMime(rel)};base64,${base64}`)
        } catch {
          /* unreadable: the alt text stands in */
        }
      }
      const { html } = renderNoteEmailHtml(body, active.title, { images })
      // Both flavors: rich for mail clients, the markdown itself for editors.
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([body], { type: 'text/plain' })
        })
      ])
      useToastStore
        .getState()
        .addToast('Copied as HTML, ready to paste into an email', 'success')
    } catch (err) {
      console.error('copyActiveNoteAsHtml failed', err)
      useToastStore
        .getState()
        .addToast(
          err instanceof Error ? err.message : 'Could not copy the note as HTML.',
          'error'
        )
    }
  },

  setSearchOpen: (open) =>
    set({
      searchOpen: open,
      vaultTextSearchOpen: open ? false : get().vaultTextSearchOpen,
      query: open ? get().query : ''
    }),
  setVaultTextSearchOpen: (open, seed = '') =>
    set({
      vaultTextSearchOpen: open,
      ...(open ? { vaultTextSearchDocked: false, vaultTextSearchSeed: seed, searchOpen: false } : {})
    }),
  setVaultTextSearchDocked: (docked) => set({
    vaultTextSearchOpen: false,
    vaultTextSearchDocked: docked
  }),
  setCommandPaletteOpen: (open, mode = 'main') =>
    set({
      commandPaletteOpen: open,
      commandPaletteInitialMode: open ? mode : 'main'
    }),
  setBufferPaletteOpen: (open) => set({ bufferPaletteOpen: open }),
  setEmbedDrawingPaletteOpen: (open) => set({ embedDrawingPaletteOpen: open }),
  setImportDialog: (dialog) => set({ importDialog: dialog }),
  setLastImportFolder: (folder) => set({ lastImportFolder: folder }),
  setNoteCoverPickerPath: (path, start = null) =>
    set({ noteCoverPickerPath: path, noteCoverPickerStart: path ? start : null }),
  setNoteCoverReposition: (reposition) => set({ noteCoverReposition: reposition }),
  setOutlinePaletteOpen: (open) => set({ outlinePaletteOpen: open }),
  setQuery: (q) => set({ query: q }),
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  toggleNoteList: () => set((s) => ({ noteListOpen: !s.noteListOpen })),
  setFocusMode: (focus) =>
    set((s) => {
      if (focus) {
        if (s.zenMode) return {}
        return {
          zenMode: true,
          zenRestoreState: {
            sidebarOpen: s.sidebarOpen,
            noteListOpen: s.noteListOpen,
            pinnedRefVisible: s.pinnedRefVisible
          },
          sidebarOpen: false,
          noteListOpen: false,
          pinnedRefVisible: false,
          focusedPanel: 'editor'
        }
      }

      if (!s.zenMode) return {}
      return {
        zenMode: false,
        zenRestoreState: null,
        sidebarOpen: s.zenRestoreState?.sidebarOpen ?? s.sidebarOpen,
        noteListOpen: s.zenRestoreState?.noteListOpen ?? s.noteListOpen,
        pinnedRefVisible: s.zenRestoreState?.pinnedRefVisible ?? s.pinnedRefVisible,
        focusedPanel: 'editor'
      }
    }),
  setVimMode: (on) => {
    set({ vimMode: on })
    savePrefs(collectPrefs(get()))
  },
  setVimInsertEscape: (sequence) => {
    set({ vimInsertEscape: sequence.trim().slice(0, 5) })
    savePrefs(collectPrefs(get()))
  },
  setExternalApplicationSchemes: (schemes) => {
    set({ externalApplicationSchemes: normalizeApplicationSchemes(schemes) })
    savePrefs(collectPrefs(get()))
  },
  setIgnoredKeys: (keys) => {
    set({ ignoredKeys: normalizeIgnoredKeys(keys) })
    savePrefs(collectPrefs(get()))
  },
  addIgnoredKey: (key) => {
    get().setIgnoredKeys([...get().ignoredKeys, key])
  },
  removeIgnoredKey: (key) => {
    const wanted = key.trim().toLowerCase()
    get().setIgnoredKeys(get().ignoredKeys.filter((entry) => entry.toLowerCase() !== wanted))
  },
  setVimYankToClipboard: (on) => {
    set({ vimYankToClipboard: on })
    savePrefs(collectPrefs(get()))
  },
  setVimBlockImeInNormalMode: (on) => {
    set({ vimBlockImeInNormalMode: on })
    savePrefs(collectPrefs(get()))
  },
  setVimWrappedLineMotions: (mode) => {
    set({ vimWrappedLineMotions: mode })
    savePrefs(collectPrefs(get()))
  },
  setKeymapBinding: (id, binding) => {
    set((s) => {
      const nextOverrides = { ...s.keymapOverrides }
      // null clears the override so the default returns; the empty string is
      // a stored unbind and has to stay.
      if (binding === null) delete nextOverrides[id]
      else nextOverrides[id] = binding
      return { keymapOverrides: nextOverrides }
    })
    savePrefs(collectPrefs(get()))
  },
  setCommandKeymapBinding: (id, binding) => {
    set((s) => {
      const next = { ...s.commandKeymaps }
      // As with the actions: null clears the entry, "" is a stored unbind.
      if (binding === null) delete next[id]
      else next[id] = binding
      return { commandKeymaps: next }
    })
    savePrefs(collectPrefs(get()))
  },
  applyKeymaps: (keymapOverrides, commandKeymaps) => {
    set({ keymapOverrides, commandKeymaps })
    savePrefs(collectPrefs(get()))
  },
  resetAllKeymaps: () => {
    set({ keymapOverrides: {}, commandKeymaps: {} })
    savePrefs(collectPrefs(get()))
  },
  setOverrideEnabled: (name, on) => {
    set((s) => {
      const next = { ...s.enabledOverrides }
      if (on) next[name] = 'on'
      else delete next[name]
      return { enabledOverrides: next }
    })
    savePrefs(collectPrefs(get()))
  },
  setThemeTweak: (slug, value) => {
    set((s) => {
      const next = { ...s.themeTweaks }
      if (value) next[slug] = value
      else delete next[slug]
      return { themeTweaks: next }
    })
    // State updates immediately (live preview); the config write is debounced.
    scheduleThemeTweaksSave()
  },
  resetThemeTweaks: () => {
    set({ themeTweaks: {} })
    savePrefs(collectPrefs(get()))
  },
  setWhichKeyHints: (on) => {
    set({ whichKeyHints: on })
    savePrefs(collectPrefs(get()))
  },
  setWhichKeyHintMode: (mode) => {
    set({ whichKeyHintMode: mode })
    savePrefs(collectPrefs(get()))
  },
  setWhichKeyHintTimeoutMs: (ms) => {
    set({ whichKeyHintTimeoutMs: Math.min(3000, Math.max(400, Math.round(ms))) })
    savePrefs(collectPrefs(get()))
  },
  setVaultTextSearchBackend: (backend) => {
    set({ vaultTextSearchBackend: backend })
    savePrefs(collectPrefs(get()))
  },
  setRipgrepBinaryPath: (path) => {
    set({ ripgrepBinaryPath: path })
    savePrefs(collectPrefs(get()))
  },
  setFzfBinaryPath: (path) => {
    set({ fzfBinaryPath: path })
    savePrefs(collectPrefs(get()))
  },
  setSearchTaggedBlocks: (enabled) => {
    set({ searchTaggedBlocks: enabled })
    savePrefs(collectPrefs(get()))
  },
  setLivePreview: (on) => {
    set({ livePreview: on })
    savePrefs(collectPrefs(get()))
  },
  setShowHeadingLevelLabels: (on) => {
    set({ showHeadingLevelLabels: on })
    savePrefs(collectPrefs(get()))
  },
  setColorHeadings: (on) => {
    set({ colorHeadings: on })
    savePrefs(collectPrefs(get()))
  },
  setIndentSections: (on) => {
    set({ indentSections: on })
    savePrefs(collectPrefs(get()))
  },
  setSectionIndentWidth: (width) => {
    set({ sectionIndentWidth: normalizeSectionIndentWidth(width) })
    savePrefs(collectPrefs(get()))
  },
  setHeadingStyle: (level, prop, value) => {
    set((s) => ({ headingStyles: withHeadingStyle(s.headingStyles, level, prop, value) }))
    // A color input fires on every drag step; the write waits for it to settle.
    scheduleThemeTweaksSave()
  },
  resetHeadingStyles: () => {
    set({ headingStyles: {} })
    savePrefs(collectPrefs(get()))
  },
  setListIndentGuides: (on) => {
    set({ listIndentGuides: on })
    savePrefs(collectPrefs(get()))
  },
  setLinkPopoverOnHover: (on) => {
    set({ linkPopoverOnHover: on })
    savePrefs(collectPrefs(get()))
  },
  setRenderTablesInLivePreview: (on) => {
    set({ renderTablesInLivePreview: on })
    savePrefs(collectPrefs(get()))
  },
  setDetectCodeLanguages: (on) => {
    set({ detectCodeLanguages: on })
    savePrefs(collectPrefs(get()))
  },
  setCompletedTaskStyle: (style) => {
    set({ completedTaskStyle: style })
    savePrefs(collectPrefs(get()))
  },
  setMathRenderer: (renderer) => {
    set({ mathRenderer: renderer })
    savePrefs(collectPrefs(get()))
  },
  setHarperEnabled: (on) => {
    set({ harperEnabled: on })
    savePrefs(collectPrefs(get()))
  },
  setHarperDialect: (dialect) => {
    set({ harperDialect: dialect })
    savePrefs(collectPrefs(get()))
  },
  setHarperLintConfig: (config) => {
    set({ harperLintConfig: normalizeHarperLintConfig(config) })
    savePrefs(collectPrefs(get()))
  },
  saveHarperVaultState: async (next) => {
    const settings = get().vaultSettings
    const harper = next.words.length === 0 && next.ignoredLints.length === 0 ? undefined : next
    try {
      const saved = normalizeVaultSettings(
        await window.zen.setVaultSettings({ ...settings, harper })
      )
      set({ vaultSettings: saved })
    } catch (error) {
      console.error('saveHarperVaultState failed', error)
    }
  },
  setTypstTagPreambles: (on) => {
    set({ typstTagPreambles: on })
    savePrefs(collectPrefs(get()))
    if (on) void get().refreshTypstPreambles()
    else set({ typstPreambleNotes: [] })
  },
  setLooseMathDelimiters: (on) => {
    set({ looseMathDelimiters: on })
    savePrefs(collectPrefs(get()))
  },
  setKeepViewModeAcrossNotes: (on) => {
    set({ keepViewModeAcrossNotes: on })
    savePrefs(collectPrefs(get()))
  },
  setKeepPanelsAcrossNotes: (on) => {
    set({ keepPanelsAcrossNotes: on })
    savePrefs(collectPrefs(get()))
  },
  setPersistUndoHistory: (on) => {
    set({ persistUndoHistory: on })
    savePrefs(collectPrefs(get()))
  },
  setDefaultPaneMode: (mode) => {
    set({ defaultPaneMode: mode })
    savePrefs(collectPrefs(get()))
  },
  setSyncTitleHeadingOnRename: (on) => {
    set({ syncTitleHeadingOnRename: on })
    savePrefs(collectPrefs(get()))
  },
  setReviewAgentEdits: (on) => {
    set({ reviewAgentEdits: on })
    savePrefs(collectPrefs(get()))
  },
  setUsageCount: (on) => {
    set({ usageCount: on })
    savePrefs(collectPrefs(get()))
  },
  setMarkdownSnippets: (on) => {
    set({ markdownSnippets: on })
    savePrefs(collectPrefs(get()))
  },
  setTextReplacementsEnabled: (on) => {
    set({ textReplacementsEnabled: on })
    savePrefs(collectPrefs(get()))
  },
  setTextReplacements: (replacements) => {
    set({ textReplacements: normalizeTextReplacements(replacements) })
    savePrefs(collectPrefs(get()))
  },
  saveTaskFilter: (name, query) => {
    const next = withSavedTaskFilter(get().savedTaskFilters, name, query)
    if (next === get().savedTaskFilters) return
    set({ savedTaskFilters: next })
    savePrefs(collectPrefs(get()))
  },
  renameSavedTaskFilter: (from, to) => {
    const next = renameSavedTaskFilterEntry(get().savedTaskFilters, from, to)
    if (next === get().savedTaskFilters) return
    set({ savedTaskFilters: next })
    savePrefs(collectPrefs(get()))
  },
  deleteSavedTaskFilter: (name) => {
    const next = withoutSavedTaskFilter(get().savedTaskFilters, name)
    if (next === get().savedTaskFilters) return
    set({ savedTaskFilters: next })
    savePrefs(collectPrefs(get()))
  },
  applySavedTaskFilter: (name) => {
    const query = savedTaskFilterQuery(get().savedTaskFilters, name)
    if (query === null) return false
    set({ tasksFilter: query, taskCursorIndex: 0 })
    return true
  },
  setAutoPairs: (on) => {
    set({ autoPairs: on })
    savePrefs(collectPrefs(get()))
  },
  setAutoPairQuotesInProse: (on) => {
    set({ autoPairQuotesInProse: on })
    savePrefs(collectPrefs(get()))
  },
  setHideBuiltinTemplates: (hidden) => {
    set({ hideBuiltinTemplates: hidden })
    savePrefs(collectPrefs(get()))
  },

  openAtlasView: async () => {
    const state = get()
    // Single funnel for every entry point (sidebar row, command, leader key),
    // so the feature switch holds even if a caller forgets to check it.
    if (!state.atlasEnabled) return
    await get().openNoteInPane(state.activePaneId, ATLAS_TAB_PATH)
    // Hand the keyboard over on EVERY open, not just the first: clicking the
    // sidebar row leaves focus (and focusedPanel) on the sidebar, and the
    // row click is also how people re-enter an already-open Atlas tab. The
    // map takes DOM focus itself once it owns the panel, so only strip focus
    // from something else; blurring the map root here put focus back on
    // <body> and the global Vim layer ate `[`/`]` as buffer prefixes (#670).
    const active = document.activeElement as HTMLElement | null
    if (active && !active.closest('[data-atlas-view]')) active.blur?.()
    set({ focusedPanel: 'atlas' })
  },
  setWorkflowsEnabled: (on) => {
    set({ workflowsEnabled: on })
    savePrefs(collectPrefs(get()))
    if (!on) closeWorkflowsTabsEverywhere()
  },
  setWorkflowEventTriggers: (on) => {
    set({ workflowEventTriggers: on })
    savePrefs(collectPrefs(get()))
  },
  setAtlasEnabled: (on) => {
    set({ atlasEnabled: on })
    savePrefs(collectPrefs(get()))
    if (!on) closeAtlasTabsEverywhere()
  },
  setOneLineEnabled: (on) => {
    set({ oneLineEnabled: on })
    savePrefs(collectPrefs(get()))
    if (!on) closeOneLineTabsEverywhere()
  },
  hideWorkflowPreset: (id) => {
    set((s) => ({
      hiddenWorkflowPresets: normalizeHiddenWorkflowPresets([...s.hiddenWorkflowPresets, id])
    }))
    savePrefs(collectPrefs(get()))
  },
  restoreWorkflowPreset: (id) => {
    set((s) => ({
      hiddenWorkflowPresets: s.hiddenWorkflowPresets.filter((hidden) => hidden !== id)
    }))
    savePrefs(collectPrefs(get()))
  },
  setHiddenWorkflowPresets: (ids) => {
    set({ hiddenWorkflowPresets: normalizeHiddenWorkflowPresets([...ids]) })
    savePrefs(collectPrefs(get()))
  },
  setTabsEnabled: (on) => {
    set((s) => {
      if (on) return { tabsEnabled: true }
      // Collapse to a single leaf holding just the current selectedPath
      // (if any). All other tabs + splits vanish. The pinned reference
      // pane is independent of the tab tree and keeps its own content.
      const activePath = s.selectedPath
      const onlyLeaf: PaneLeaf = {
        kind: 'leaf',
        id: s.activePaneId,
        tabs: activePath ? [activePath] : [],
        pinnedTabs: [],
        activeTab: activePath
      }
      const contents: Record<string, NoteContent> = {}
      const dirty: Record<string, boolean> = {}
      if (activePath && s.noteContents[activePath]) {
        contents[activePath] = s.noteContents[activePath]
        dirty[activePath] = s.noteDirty[activePath] ?? false
      }
      if (s.pinnedRefPath && s.noteContents[s.pinnedRefPath]) {
        contents[s.pinnedRefPath] = s.noteContents[s.pinnedRefPath]
        dirty[s.pinnedRefPath] = s.noteDirty[s.pinnedRefPath] ?? false
      }
      for (const held of linkPopoverHeldPaths(s)) {
        if (!s.noteContents[held]) continue
        contents[held] = s.noteContents[held]
        dirty[held] = s.noteDirty[held] ?? false
      }
      return {
        tabsEnabled: false,
        paneLayout: onlyLeaf,
        activePaneId: onlyLeaf.id,
        noteContents: contents,
        noteDirty: dirty,
        ...activeFieldsFrom(onlyLeaf, onlyLeaf.id, contents, dirty)
      }
    })
    savePrefs(collectPrefs(get()))
  },
  setWrapTabs: (on) => {
    set({ wrapTabs: on })
    savePrefs(collectPrefs(get()))
  },
  setPdfExportUseTheme: (on) => {
    set({ pdfExportUseTheme: on })
    savePrefs(collectPrefs(get()))
  },
  setPdfExportFontSize: (px) => {
    set({ pdfExportFontSize: normalizePdfExportFontSize(px) })
    savePrefs(collectPrefs(get()))
  },
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  setWorkflowTutorialStep: (step) => set({ workflowTutorialStep: step }),
  setWorkflowRunRecord: (next) =>
    set((s) => ({
      workflowRunRecord: typeof next === 'function' ? next(s.workflowRunRecord) : next
    })),
  setTheme: ({ id, family, mode }) => {
    set({ themeId: id, themeFamily: family, themeMode: mode })
    savePrefs(collectPrefs(get()))
  },
  setEditorFontSize: (px) => {
    set({ editorFontSize: px })
    savePrefs(collectPrefs(get()))
  },
  setMathFontScale: (percent) => {
    set({ mathFontScale: Math.min(200, Math.max(50, Math.round(percent))) })
    savePrefs(collectPrefs(get()))
  },
  setEditorLineHeight: (mult) => {
    set({ editorLineHeight: mult })
    savePrefs(collectPrefs(get()))
  },
  setEditorTabSize: (size) => {
    set({ editorTabSize: normalizeEditorTabSize(size) })
    savePrefs(collectPrefs(get()))
  },
  setEditorScrollOff: (lines) => {
    set({ editorScrollOff: Math.max(0, Math.floor(lines)) })
    savePrefs(collectPrefs(get()))
  },
  setTimeFormat: (format) => {
    set({ timeFormat: format })
    savePrefs(collectPrefs(get()))
  },
  setPreviewMaxWidth: (px) => {
    const clamped = Math.min(1600, Math.max(640, Math.round(px)))
    set({ previewMaxWidth: clamped })
    savePrefs(collectPrefs(get()))
  },
  setLineNumberMode: (mode) => {
    set({ lineNumberMode: mode })
    savePrefs(collectPrefs(get()))
  },
  setViewSettingsScope: (scope) => {
    set({ viewSettingsScope: scope })
    savePrefs(collectPrefs(get()))
    // Switching to per-vault: overlay this vault's saved view immediately so the
    // change takes effect without a reopen. Switching to global keeps the live
    // (global) values as-is. (#292)
    if (scope === 'vault') set(viewPrefsFromVault(get().vaultSettings))
  },
  setLineNumberPosition: (position) => {
    set({ lineNumberPosition: position })
    savePrefs(collectPrefs(get()))
  },
  setInterfaceFont: (family) => {
    set({ interfaceFont: family })
    savePrefs(collectPrefs(get()))
  },
  setTextFont: (family) => {
    set({ textFont: family })
    savePrefs(collectPrefs(get()))
  },
  setMonoFont: (family) => {
    set({ monoFont: family })
    savePrefs(collectPrefs(get()))
  },
  setSystemFolderLabel: (folder, label) => {
    const normalized = normalizeSystemFolderLabels({ [folder]: label })
    set((s) => ({
      systemFolderLabels: normalized[folder]
        ? { ...s.systemFolderLabels, [folder]: normalized[folder] }
        : Object.fromEntries(
            Object.entries(s.systemFolderLabels).filter(([key]) => key !== folder)
          ) as SystemFolderLabels
    }))
    savePrefs(collectPrefs(get()))
    persistVaultViewOverride({ systemFolderLabels: get().systemFolderLabels })
  },
  setSidebarWidth: (px) => {
    const clamped = Math.min(520, Math.max(160, Math.round(px)))
    set({ sidebarWidth: clamped })
    savePrefs(collectPrefs(get()))
  },
  setNoteListWidth: (px) => {
    const clamped = Math.min(560, Math.max(200, Math.round(px)))
    set({ noteListWidth: clamped })
    savePrefs(collectPrefs(get()))
  },
  setNoteSortOrder: (order) => {
    set({ noteSortOrder: order })
    savePrefs(collectPrefs(get()))
    persistVaultViewOverride({ noteSortOrder: order })
  },
  setAssetSortOrder: (order) => {
    set({ assetSortOrder: order })
    savePrefs(collectPrefs(get()))
    persistVaultViewOverride({ assetSortOrder: order })
  },
  reorderNoteManually: (draggedPath, targetPath, position) => {
    const dir = parentDirOf(draggedPath)
    if (draggedPath === targetPath || parentDirOf(targetPath) !== dir) return
    const s = get()
    const existing = s.manualNoteOrder[dir]
    // Current sibling order (manual if set, else file order), then move.
    const ordered = s.notes
      .filter((n) => parentDirOf(n.path) === dir)
      .slice()
      .sort((a, b) =>
        manualOrderCompare(existing, a.path, a.siblingOrder, b.path, b.siblingOrder)
      )
      .map((n) => n.path)
    const next = applyManualMove(ordered, draggedPath, targetPath, position)
    const nextMap = { ...s.manualNoteOrder, [dir]: next }
    set({ manualNoteOrder: nextMap })
    writeManualOrder(s.vault?.root ?? '', nextMap)
  },
  reorderTaskInNote: trackTaskWrite(async (task, targetTask, position) => {
    // Reorder is a within-note line move — tasks in different notes live in
    // different files, so cross-note moves aren't possible here.
    if (task.sourcePath !== targetTask.sourcePath || task.taskIndex === targetTask.taskIndex) {
      return
    }
    const path = task.sourcePath
    const openBuffer = get().noteContents[path]
    let body: string
    try {
      body = openBuffer?.body ?? (await window.zen.readNote(path)).body
    } catch (err) {
      console.error('readNote (reorder) failed', err)
      return
    }
    const nextBody = moveTaskLine(body, task.taskIndex, targetTask.taskIndex, position)
    if (nextBody === body) return

    // Optimistically refresh this note's tasks so the list reorders immediately,
    // whether the note is open (unsaved buffer) or only on disk.
    const fresh = parseTasksFromBody(nextBody, {
      path,
      title: task.noteTitle,
      folder: task.noteFolder
    })
    set((s) => ({
      vaultTasks: s.vaultTasks.filter((t) => t.sourcePath !== path).concat(fresh)
    }))

    if (get().noteContents[path]) {
      get().updateNoteBody(path, nextBody)
    } else {
      try {
        await window.zen.writeNote(path, nextBody)
      } catch (err) {
        console.error('writeNote (reorder) failed', err)
        void get().rescanTasksForPath(path)
      }
    }
  }),
  setGroupByKind: (on) => {
    set({ groupByKind: on })
    savePrefs(collectPrefs(get()))
    persistVaultViewOverride({ groupByKind: on })
  },
  setAutoReveal: (on) => {
    set({ autoReveal: on })
    savePrefs(collectPrefs(get()))
    persistVaultViewOverride({ autoReveal: on })
  },
  setUnifiedSidebar: () => {
    set({ unifiedSidebar: true })
    savePrefs(collectPrefs(get()))
    persistVaultViewOverride({ unifiedSidebar: true })
  },
  setShowWindowTitleBar: (on) => {
    set({ showWindowTitleBar: on })
    savePrefs(collectPrefs(get()))
  },
  setHiddenNoteToolbarButtons: (buttons) => {
    set({ hiddenNoteToolbarButtons: normalizeHiddenNoteToolbarButtons(buttons) })
    savePrefs(collectPrefs(get()))
  },
  setShowStatusBar: (on) => {
    set({ showStatusBar: on })
    savePrefs(collectPrefs(get()))
  },
  setNoteToolsPinned: (open) => {
    set({ noteToolsPinned: open })
    savePrefs(collectPrefs(get()))
  },
  setSidePanelTab: (id) => {
    if (get().sidePanelTab === id) return
    set({ sidePanelTab: id })
    savePrefs(collectPrefs(get()))
  },
  setPinnedSidePanel: (id) => {
    set({ pinnedSidePanel: id })
    savePrefs(collectPrefs(get()))
  },
  setInterfaceStyle: (style) => {
    set({ interfaceStyle: style })
    savePrefs(collectPrefs(get()))
  },
  setDarkSidebar: (on) => {
    set({ darkSidebar: on })
    savePrefs(collectPrefs(get()))
  },
  setShowSidebarChevrons: (on) => {
    set({ showSidebarChevrons: on })
    savePrefs(collectPrefs(get()))
  },
  setShowQuickAccess: (on) => {
    set({ showQuickAccess: on })
    savePrefs(collectPrefs(get()))
  },
  setShowHomeGreeting: (on) => {
    set({ showHomeGreeting: on })
    savePrefs(collectPrefs(get()))
  },
  toggleCollapseFolder: (key) => {
    set((s) =>
      s.collapsedFolders.includes(key)
        ? { collapsedFolders: s.collapsedFolders.filter((k) => k !== key) }
        : { collapsedFolders: [...s.collapsedFolders, key] }
    )
    savePrefs(collectPrefs(get()))
  },
  setCollapsedFolders: (keys) => {
    set({ collapsedFolders: keys })
    savePrefs(collectPrefs(get()))
  },

  pinReference: async (path) => {
    if (!path) return
    const s = get()
    // Already pinned to this path — just make sure it's visible.
    if (s.pinnedRefPath === path && s.pinnedRefKind === 'note') {
      if (!s.pinnedRefVisible) {
        set({ pinnedRefVisible: true })
        savePrefs(collectPrefs(get()))
      }
      return
    }
    // Preload content if we don't already have it cached.
    let contents = s.noteContents
    let dirty = s.noteDirty
    if (!contents[path]) {
      try {
        const content = await readNoteContent(path, s)
        contents = { ...contents, [path]: content }
        dirty = { ...dirty, [path]: false }
      } catch (err) {
        console.error('pinReference readNote failed', err)
        return
      }
    }
    set({
      pinnedRefPath: path,
      pinnedRefKind: 'note',
      pinnedRefVisible: true,
      noteContents: contents,
      noteDirty: dirty
    })
    savePrefs(collectPrefs(get()))
  },

  pinAssetReference: (path, fragment) => {
    if (!path) return
    const s = get()
    // If we were previously pinning a note, evict its content unless
    // some other pane has it open.
    let contents = s.noteContents
    let dirty = s.noteDirty
    if (s.pinnedRefKind === 'note' && s.pinnedRefPath && s.pinnedRefPath !== path) {
      const stillOpen = allLeaves(s.paneLayout).some((l) =>
        l.tabs.includes(s.pinnedRefPath as string)
      )
      if (!stillOpen) {
        contents = { ...contents }
        dirty = { ...dirty }
        delete contents[s.pinnedRefPath]
        delete dirty[s.pinnedRefPath]
      }
    }
    set({
      pinnedRefPath: path,
      pinnedRefFragment: fragment ?? null,
      pinnedRefKind: 'asset',
      pinnedRefVisible: true,
      noteContents: contents,
      noteDirty: dirty
    })
    savePrefs(collectPrefs(get()))
  },

  pinAssetReferenceForNote: (notePath, assetPath, fragment) => {
    if (!notePath || !assetPath) return
    set((s) => ({
      noteRefs: { ...s.noteRefs, [notePath]: { path: assetPath, kind: 'asset', fragment: fragment ?? null } },
      pinnedRefVisible: true
    }))
    savePrefs(collectPrefs(get()))
  },

  unpinReferenceForNote: (notePath) => {
    set((s) => {
      if (!(notePath in s.noteRefs)) return s
      const { [notePath]: _drop, ...rest } = s.noteRefs
      void _drop
      return { noteRefs: rest }
    })
    savePrefs(collectPrefs(get()))
  },

  unpinReference: () => {
    const s = get()
    const path = s.pinnedRefPath
    if (!path) return
    // Evict the cached note content only when this was a note-kind
    // pin (assets aren't cached in noteContents anyway) and no pane
    // still has the note open.
    let contents = s.noteContents
    let dirty = s.noteDirty
    if (s.pinnedRefKind === 'note') {
      const stillOpen = allLeaves(s.paneLayout).some((l) => l.tabs.includes(path))
      if (!stillOpen) {
        contents = { ...contents }
        dirty = { ...dirty }
        delete contents[path]
        delete dirty[path]
      }
    }
    set({
      pinnedRefPath: null,
      pinnedRefFragment: null,
      pinnedRefKind: 'note',
      noteContents: contents,
      noteDirty: dirty
    })
    savePrefs(collectPrefs(get()))
  },

  togglePinnedRefVisible: () => {
    set((st) => ({ pinnedRefVisible: !st.pinnedRefVisible }))
    savePrefs(collectPrefs(get()))
  },

  setPinnedRefWidth: (px) => {
    // Cap at `viewport - 320px` so the main editor always has room to
    // breathe, with an absolute ceiling of 2400px for giant monitors.
    // 800px was too stingy for PDF work at a readable zoom.
    const viewport =
      typeof window !== 'undefined' ? window.innerWidth : 1600
    const upper = Math.max(400, Math.min(2400, viewport - 320))
    const clamped = Math.min(upper, Math.max(280, Math.round(px)))
    set({ pinnedRefWidth: clamped })
    savePrefs(collectPrefs(get()))
  },

  setPanelWidth: (panel, px) => {
    set({ panelWidths: { ...get().panelWidths, [panel]: clampPanelWidth(px) } })
    savePrefs(collectPrefs(get()))
  },

  setPinnedRefMode: (mode) => {
    set({ pinnedRefMode: mode })
    savePrefs(collectPrefs(get()))
  },

  setQuickNoteDateTitle: (on) => {
    set({ quickNoteDateTitle: on })
    savePrefs(collectPrefs(get()))
  },

  setQuickNoteTitlePrefix: (prefix) => {
    set({ quickNoteTitlePrefix: prefix?.trim() ? prefix.trim() : null })
    savePrefs(collectPrefs(get()))
  },

  openDailyNoteForDate: async (date, options) => {
    const state = get()
    const settings = normalizeVaultSettings(state.vaultSettings)
    if (!settings.dailyNotes.enabled) return
    const { title, subpath } = dailyNoteLocationForDate(date, settings)
    const existing = findDailyNoteForDate(state.notes, settings, date)
    let opened: NoteMeta | null = existing ?? null
    if (existing) {
      set({ view: { kind: 'folder', folder: 'inbox', subpath } })
      await get().selectNote(existing.path)
    } else {
      const template = resolveTemplate(state.customTemplates, settings.dailyNotes.templateId)
      if (template) {
        opened = await get().createFromTemplate(template, { folder: 'inbox', subpath, title, date })
      } else {
        await get().createAndOpen('inbox', subpath, { title })
      }
    }
    // Land keyboard focus in the editor so `i` starts insert straight away,
    // instead of leaving focus on the sidebar item that just got selected. The
    // command is a jump-and-type flow and is often fired from outside the
    // editor (leader key, palette), where focus would otherwise stay put. (#353)
    // A caller that opens it to read asks for that when the note was there.
    requestEditorFocus({ read: !!existing && options?.readIfExisting === true })
    // Opening *today's* note rolls unfinished tasks forward from past daily
    // notes (Obsidian-style) when enabled. Fire-and-forget so the note shows
    // right away; the rollover appends into the now-open buffer. It is handed
    // the note just opened or made rather than looking it up: the note list
    // can trail a note made a moment ago, and a rollover that found no note
    // for today made a second one ("<today> 2.md") and filled that instead.
    if (noteTitleForDate(date) === noteTitleForDate(new Date())) {
      void get().rolloverUnfinishedTasksIntoToday(opened ? { today: opened } : undefined)
    }
  },

  openTodayDailyNote: async (options) => {
    await get().openDailyNoteForDate(new Date(), options)
  },

  ensureDailyNoteForDate: trackNoteWrite(null, async (date) => {
    const state = get()
    const settings = normalizeVaultSettings(state.vaultSettings)
    if (!settings.dailyNotes.enabled) return null
    const existing = findDailyNoteForDate(state.notes, settings, date)
    if (existing) return existing
    const { title, subpath } = dailyNoteLocationForDate(date, settings)
    const template = resolveTemplate(state.customTemplates, settings.dailyNotes.templateId)
    const body = template ? renderTemplate(template.body, { title, now: date }).body : ''
    try {
      const meta = await window.zen.createNote('inbox', title, subpath)
      rememberEditModeForCreatedNote(meta.path)
      // In the list at once, as createAndOpen does: the listing below is
      // dropped when a newer one starts first (the watcher's echo of this very
      // write does), and a second call meanwhile must find today's note.
      set((s) => ({ notes: s.notes.some((n) => n.path === meta.path) ? s.notes : [...s.notes, meta] }))
      if (body) await window.zen.writeNote(meta.path, body)
      emitNoteEvent('note-created', meta.path)
      await get().refreshNotes()
      return get().notes.find((n) => n.path === meta.path) ?? meta
    } catch (err) {
      console.error('ensureDailyNoteForDate failed', err)
      return null
    }
  }),

  addTaskForDate: trackNoteWrite(undefined, async (dateIso, text) => {
    const content = text.trim()
    if (!content) return
    const parsed = parseIsoDateLocal(dateIso)
    if (!parsed) return
    const settings = normalizeVaultSettings(get().vaultSettings)
    if (!settings.dailyNotes.enabled) return
    let note = findDailyNoteForDate(get().notes, settings, parsed)
    if (!note) {
      const ok = await confirmApp({
        title: 'Create daily note?',
        description: `No daily note exists for ${dateIso} yet. Create it and add this task?`,
        confirmLabel: 'Create & add'
      })
      if (!ok) return
      note = await get().ensureDailyNoteForDate(parsed)
      if (!note) return
    }
    const path = note.path
    // Implicit due already covers daily-note tasks; only write an explicit
    // `due:` token when inference is off, so the task still lands on this day.
    const line = settings.dailyNotes.tasksDueOnNoteDate
      ? `- [ ] ${content}`
      : `- [ ] ${content} due:${dateIso}`
    const openBuffer = get().noteContents[path]
    const body = openBuffer?.body ?? (await window.zen.readNote(path)).body
    // Insert into the note's Tasks section when one exists; otherwise
    // append to the end of the note
    const nextBody = insertTasksUnderTasksHeading(body, [line])
    if (openBuffer) {
      // Open note: edit through the buffer so unsaved changes aren't stomped;
      // its autosave + the watcher rescan the tasks (a disk rescan now would be
      // stale). The common add-from-calendar case hits the writeNote branch.
      get().updateNoteBody(path, nextBody)
    } else {
      try {
        await window.zen.writeNote(path, nextBody)
        await get().rescanTasksForPath(path)
      } catch (err) {
        console.error('addTaskForDate writeNote failed', err)
      }
    }
  }),

  rolloverUnfinishedTasksIntoToday: trackNoteWrite(0, async (opts) => {
    const force = opts?.force === true
    const settings = normalizeVaultSettings(get().vaultSettings)
    if (!settings.dailyNotes.enabled) return 0
    const today = new Date()
    const todayIso = noteTitleForDate(today)
    const vaultRoot = get().vault?.root ?? ''
    if (!force && !settings.dailyNotes.rolloverUnfinishedTasks) return 0
    const todayNote = opts?.today ?? (await get().ensureDailyNoteForDate(today))
    if (!todayNote) return 0
    if (opts?.open) {
      const { subpath } = dailyNoteLocationForDate(today, settings)
      set({ view: { kind: 'folder', folder: 'inbox', subpath } })
      await get().selectNote(todayNote.path)
    }

    // Gather unfinished task blocks from every *past* daily note, oldest first.
    const pastNotes: Array<{ note: NoteMeta; iso: string }> = []
    for (const note of get().notes) {
      if (note.path === todayNote.path) continue
      const info = classifyDateNote(note, settings)
      if (info?.kind !== 'daily') continue
      const iso = noteTitleForDate(info.date)
      if (iso < todayIso) pastNotes.push({ note, iso })
    }
    pastNotes.sort((a, b) => (a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0))

    // The explicit command is the escape hatch: it re-reads every past note
    // instead of trusting the record. Notes that vanished from the listing
    // drop out of the record because only notes seen this run are carried.
    const clean = force ? {} : readRolloverClean(vaultRoot)
    const nextClean: RolloverCleanRecord = {}
    const movedLines: string[] = []
    const trimmed: Array<{ path: string; rest: string; buffered: boolean }> = []
    for (const { note } of pastNotes) {
      const signature = rolloverNoteSignature(note)
      const buffer = get().noteContents[note.path]
      if (!buffer && clean[note.path] === signature) {
        nextClean[note.path] = signature
        continue
      }
      let body: string
      try {
        body = buffer?.body ?? (await window.zen.readNote(note.path)).body
      } catch (err) {
        console.error('rollover readNote failed', note.path, err)
        continue
      }
      const { moved, rest } = extractOpenTaskBlocks(body)
      if (moved.length === 0) {
        // The signature describes the file on disk, so only a disk read may
        // vouch for it: an open buffer can be ahead of the listing, and it
        // costs nothing to read again.
        if (!buffer) nextClean[note.path] = signature
        continue
      }
      movedLines.push(...moved)
      trimmed.push({ path: note.path, rest, buffered: Boolean(buffer) })
    }

    if (movedLines.length === 0) {
      writeRolloverClean(vaultRoot, nextClean)
      return 0
    }

    // Today's note takes the tasks first and the sources give them up after,
    // so a failure midway leaves a task in two notes rather than in none.
    const todayBuffer = get().noteContents[todayNote.path]
    let todayBody: string
    try {
      todayBody = todayBuffer?.body ?? (await window.zen.readNote(todayNote.path)).body
    } catch (err) {
      console.error('rollover readNote (today) failed', err)
      return 0
    }
    // Group the rolled-over tasks under today's `## Tasks` heading if it has
    // one, else append them to the end (#452).
    const nextBody = insertTasksUnderTasksHeading(todayBody, movedLines, {
      replaceEmptyPlaceholders: true
    })
    if (todayBuffer) {
      get().updateNoteBody(todayNote.path, nextBody)
    } else {
      try {
        await window.zen.writeNote(todayNote.path, nextBody)
        await get().rescanTasksForPath(todayNote.path)
      } catch (err) {
        console.error('rollover writeNote (today) failed', err)
        return 0
      }
    }

    for (const { path, rest, buffered } of trimmed) {
      if (buffered) {
        // Open buffer: route through the normal edit pipeline (marks dirty,
        // autosaves, watcher rescans tasks), same as toggleTaskFromList. A disk
        // rescan here would read the not-yet-flushed file and go stale.
        get().updateNoteBody(path, rest)
      } else {
        try {
          await window.zen.writeNote(path, rest)
          await get().rescanTasksForPath(path)
        } catch (err) {
          console.error('rollover writeNote (source) failed', path, err)
          // The task already landed in today; the copy left here rolls again
          // next time and the user sees a duplicate, not a lost task.
        }
      }
    }
    // Trimmed notes are left out on purpose: their signature changes with the
    // write, and the next run reads them once more before vouching for them.
    writeRolloverClean(vaultRoot, nextClean)
    return movedLines.length
  }),

  openWeeklyNoteForDate: async (date, options) => {
    const state = get()
    const settings = normalizeVaultSettings(state.vaultSettings)
    if (!settings.weeklyNotes.enabled) return
    const { title, subpath } = weeklyNoteLocationForDate(date, settings)
    const existing = findWeeklyNoteForDate(state.notes, settings, date)
    if (existing) {
      set({ view: { kind: 'folder', folder: 'inbox', subpath } })
      await get().selectNote(existing.path)
    } else {
      const template = resolveTemplate(state.customTemplates, settings.weeklyNotes.templateId)
      if (template) {
        await get().createFromTemplate(template, { folder: 'inbox', subpath, title, date })
      } else {
        await get().createAndOpen('inbox', subpath, { title })
      }
    }
    // Focus the editor so `i` starts insert immediately (see openDailyNoteForDate).
    requestEditorFocus({ read: !!existing && options?.readIfExisting === true })
  },

  openThisWeekWeeklyNote: async (options) => {
    await get().openWeeklyNoteForDate(new Date(), options)
  },

  openMonthlyNoteForDate: async (date, options) => {
    const state = get()
    const settings = normalizeVaultSettings(state.vaultSettings)
    if (!settings.monthlyNotes.enabled) return
    const { title, subpath } = monthlyNoteLocationForDate(date, settings)
    const existing = findMonthlyNoteForDate(state.notes, settings, date)
    if (existing) {
      set({ view: { kind: 'folder', folder: 'inbox', subpath } })
      await get().selectNote(existing.path)
    } else {
      const template = resolveTemplate(state.customTemplates, settings.monthlyNotes.templateId)
      if (template) {
        await get().createFromTemplate(template, { folder: 'inbox', subpath, title, date })
      } else {
        await get().createAndOpen('inbox', subpath, { title })
      }
    }
    // Focus the editor so `i` starts insert immediately (see openDailyNoteForDate).
    requestEditorFocus({ read: !!existing && options?.readIfExisting === true })
  },

  openThisMonthMonthlyNote: async (options) => {
    await get().openMonthlyNoteForDate(new Date(), options)
  },

  setTemplatePaletteOpen: (open) =>
    set({ templatePaletteOpen: open, templatePaletteTarget: null, templatePaletteMode: 'create' }),

  openTemplatePaletteForFolder: (folder, subpath) =>
    set({
      templatePaletteTarget: { folder, subpath },
      templatePaletteOpen: true,
      templatePaletteMode: 'create'
    }),

  openTemplatePaletteForInsert: () =>
    set({ templatePaletteOpen: true, templatePaletteMode: 'insert', templatePaletteTarget: null }),

  insertTemplateIntoActiveNote: (template) => {
    const state = get()
    const view = state.editorViewRef
    const active = state.activeNote
    if (!view || !active) return
    const { body, cursorOffset } = renderTemplate(template.body, { title: active.title })
    const doc = view.state.doc
    const fullText = doc.toString().trim()
    // A blank note or one that is still just the default `# Title` scaffold gets
    // its whole body replaced; an in-progress note inserts at the cursor.
    const isScaffold = fullText === '' || fullText === `# ${active.title}`.trim()
    const range = isScaffold
      ? { from: 0, to: doc.length }
      : { from: view.state.selection.main.from, to: view.state.selection.main.to }
    const anchor = range.from + (cursorOffset ?? body.length)
    view.dispatch({
      changes: { from: range.from, to: range.to, insert: body },
      selection: { anchor: Math.min(anchor, range.from + body.length) },
      scrollIntoView: true
    })
    view.focus()
  },

  loadCustomTemplates: async () => {
    let stored: NoteTemplate[] = []
    try {
      const files = await window.zen.listTemplates()
      stored = files.map((f) => parseCustomTemplate(f.raw, f.sourcePath))
    } catch (err) {
      console.error('loadCustomTemplates failed', err)
    }
    set((s) => ({ storedTemplates: stored, customTemplates: [...stored, ...s.folderTemplates] }))
  },

  loadFolderTemplates: async () => {
    // The template folder's notes are ordinary notes (#1024): they arrive with
    // the note listing and are read through readNote, which every host has, so
    // a self-hosted server, the web client and the phones need nothing of
    // their own to show them.
    const load = ++folderTemplateLoad
    const state = get()
    const root = state.vault?.root ?? ''
    const folder = resolveTemplateFolder(state.vaultSettings)
    const candidates = folder
      ? state.notes.filter(
          (note) =>
            note.folder !== 'trash' &&
            /\.md$/i.test(note.path) &&
            // An Obsidian drawing is a `.excalidraw.md` file, not a template.
            !isObsidianExcalidrawPath(note.path) &&
            isPathInTemplateFolder(note.path, folder)
        )
      : []
    const present = new Set<string>()
    const read = await Promise.all(
      candidates.map(async (note): Promise<NoteTemplate | null> => {
        const key = `${root}\0${note.path}`
        const stamp = `${folder}\0${note.updatedAt}\0${note.size}`
        present.add(key)
        const cached = folderTemplateCache.get(key)
        if (cached && cached.stamp === stamp) return cached.template
        try {
          const { body } = await window.zen.readNote(note.path)
          const template = parseFolderTemplate(body, note.path, folder!)
          folderTemplateCache.set(key, { stamp, template })
          return template
        } catch (err) {
          console.error('template folder read failed', note.path, err)
          return null
        }
      })
    )
    if (load !== folderTemplateLoad) return // a newer listing is loading them
    for (const key of folderTemplateCache.keys()) {
      if (!present.has(key)) folderTemplateCache.delete(key)
    }
    const loaded = read
      .filter((t): t is NoteTemplate => t !== null)
      .sort((a, b) => (a.sourcePath ?? '').localeCompare(b.sourcePath ?? ''))
    const previous = get().folderTemplates
    if (loaded.length === previous.length && loaded.every((t, i) => t === previous[i])) return
    set((s) => ({ folderTemplates: loaded, customTemplates: [...s.storedTemplates, ...loaded] }))
  },

  setTemplateFolder: async (folder) => {
    const settings = get().vaultSettings
    const cleaned = folder === null ? null : normalizeTemplateFolder(folder)
    if (folder !== null && !cleaned) return
    if (cleaned === resolveTemplateFolder(settings)) return
    const { templates: _previous, ...rest } = settings
    void _previous
    // setVaultSettings re-lists the notes, which re-reads the folder.
    const saved = await get().setVaultSettings(
      cleaned ? { ...rest, templates: { folder: cleaned } } : rest
    )
    if (!saved) return
    await get().loadFolderTemplates()
    // The old folder's checkboxes come back to Tasks, the new one's leave.
    await get().refreshTasks()
  },

  loadWorkflowIndex: async () => {
    // A workspace with no workflow support (the web bridge, an old server)
    // simply has none; the palette then offers no Run entries, same as a vault
    // with an empty workflows directory.
    if (typeof window.zen.listWorkflows !== 'function') return
    try {
      const files = await window.zen.listWorkflows()
      set({ workflowIndex: buildWorkflowIndex(files) })
    } catch (err) {
      console.error('loadWorkflowIndex failed', err)
      set({ workflowIndex: [] })
    }
  },

  saveCustomTemplate: async (input) => {
    await window.zen.writeTemplate(input)
    await get().loadCustomTemplates()
  },

  deleteCustomTemplate: async (sourcePath) => {
    await window.zen.deleteTemplate(sourcePath)
    await get().loadCustomTemplates()
  },

  createFromTemplate: trackNoteWrite(null, async (template, opts) => {
    try {
      // 1. Destination. An explicit folder (e.g. right-click on a folder) is
      // used directly; otherwise prompt, defaulting to the vault root so the
      // user can just press Enter to skip — or type / pick a folder.
      let folder: NoteFolder
      let subpath: string
      if (opts?.folder !== undefined) {
        folder = opts.folder
        subpath = opts.subpath ?? ''
      } else {
        const state = get()
        // Default the prompt to the template's preferred subpath (relative to
        // the notes root), if any; otherwise empty = vault root.
        const initialPath =
          !template.targetFolder || template.targetFolder === 'inbox'
            ? template.targetSubpath ?? ''
            : ''
        const entered = await promptApp(
          buildTemplateDestinationPrompt(template.name, initialPath, state.folders)
        )
        if (entered == null) return null // cancelled
        const dest = parseTemplateDestination(entered)
        folder = dest.folder
        subpath = dest.subpath
      }
      // 2. Title.
      let title = opts?.title?.trim() ?? ''
      if (!title && template.titleTemplate) {
        title = renderTitle(template.titleTemplate, { title: '', now: opts?.date })
      }
      if (!title) {
        const entered = await promptApp({
          title: 'New note from template',
          description: template.name,
          initialValue: template.name,
          okLabel: 'Create'
        })
        if (entered == null) return null // cancelled
        title = entered.trim()
      }
      if (!title) title = template.name
      const current = await withCurrentFolderTemplateBody(template)
      const { body, cursorOffset } = renderTemplate(current.body, { title, now: opts?.date })
      const meta = await window.zen.createNote(folder, title, subpath)
      rememberEditModeForCreatedNote(meta.path)
      // In the list at once, as createAndOpen does: the listing below is
      // dropped when a newer one starts first, which the watcher's echo of
      // this very write does while main is busy (a Cloud run hashing the vault).
      set((s) => ({ notes: s.notes.some((n) => n.path === meta.path) ? s.notes : [...s.notes, meta] }))
      emitNoteEvent('note-created', meta.path)
      // Write the rendered body before opening so the editor never flashes the
      // default `# Title` scaffold (mirrors importDroppedMarkdownFiles).
      await window.zen.writeNote(meta.path, body)
      await get().refreshNotes()
      set({ view: { kind: 'folder', folder, subpath } })
      if (cursorOffset != null) {
        await get().openNoteAtOffset(meta.path, cursorOffset)
      } else {
        await get().selectNote(meta.path)
      }
      // Land keyboard focus in the editor so typing starts immediately. This
      // flow is usually fired from outside the editor — the Leader menu, the
      // command palette, a folder menu — where focus would otherwise stay on
      // the picker/prompt that just closed. (#436, mirrors the daily-note flow)
      requestEditorFocus()
      return get().notes.find((n) => n.path === meta.path) ?? meta
    } catch (err) {
      console.error('createFromTemplate failed', err)
      return null
    }
  }),

  saveActiveNoteAsTemplate: async () => {
    const active = get().activeNote
    if (!active) return
    const name = await promptApp({
      title: 'Save note as template',
      description: 'Saved to .zennotes/templates and shown in the template picker.',
      initialValue: active.title,
      okLabel: 'Save'
    })
    if (name == null) return
    const trimmed = name.trim()
    if (!trimmed) return
    const raw = composeTemplateFile({ name: trimmed, category: 'Custom', body: active.body })
    await get().saveCustomTemplate({ slug: slugifyTemplateName(trimmed), raw })
  },

  saveActiveNoteAs: trackNoteWrite(undefined, async (newName: string) => {
    const active = get().activeNote
    const notePath = active?.path
    if (!active || !notePath) return
    // Strip a user-supplied extension so the name stays title-based; the backend
    // appends the note's real file extension.
    const trimmedName = newName.trim().replace(/\.md$/i, '')
    if (!trimmedName || trimmedName === active.title) return
    if (
      typeof window.zen.duplicateNote !== 'function' ||
      typeof window.zen.renameNote !== 'function'
    ) {
      return
    }
    try {
      // Vim's :saveas writes the note under a new name and keeps the original.
      // Save the current note, duplicate it (a copy in the same folder), rename
      // the copy to the requested name, and open it — the original is untouched.
      await get().persistNote(notePath)
      const copy = await window.zen.duplicateNote(notePath)
      const renamed = await window.zen.renameNote(copy.path, trimmedName)
      await syncHeadingAfterRename(renamed, get)
      await get().refreshNotes()
      await get().selectNote(renamed.path)
      get().setFocusedPanel('editor')
      requestAnimationFrame(() => get().editorViewRef?.focus())
    } catch (err) {
      window.alert(err instanceof Error ? err.message : String(err))
    }
  }),

  setWordWrap: (on) => {
    set({ wordWrap: on })
    savePrefs(collectPrefs(get()))
  },

  setCursorBlink: (on) => {
    set({ cursorBlink: on })
    savePrefs(collectPrefs(get()))
  },

  setPreviewSmoothScroll: (on) => {
    set({ previewSmoothScroll: on })
    savePrefs(collectPrefs(get()))
  },

  setEditorMaxWidth: (px) => {
    const clamped = Math.min(2000, Math.max(560, Math.round(px)))
    set({ editorMaxWidth: clamped })
    savePrefs(collectPrefs(get()))
  },

  setPdfEmbedInEditMode: (mode) => {
    set({ pdfEmbedInEditMode: mode })
    savePrefs(collectPrefs(get()))
  },

  setContentAlign: (align) => {
    set({ contentAlign: align })
    savePrefs(collectPrefs(get()))
  },
  setNoteCoverPlacement: (placement) => {
    set({ noteCoverPlacement: placement })
    savePrefs(collectPrefs(get()))
  },
  setTagsCollapsed: (collapsed) => {
    set({ tagsCollapsed: collapsed })
    savePrefs(collectPrefs(get()))
  },
  setNestedTags: (enabled) => {
    set({ nestedTags: enabled })
    savePrefs(collectPrefs(get()))
  },
  toggleCollapseTagNode: (path) => {
    set((s) =>
      s.collapsedTagNodes.includes(path)
        ? { collapsedTagNodes: s.collapsedTagNodes.filter((p) => p !== path) }
        : { collapsedTagNodes: [...s.collapsedTagNodes, path] }
    )
    savePrefs(collectPrefs(get()))
  },
  setAutoCalendarPanel: (enabled) => {
    set({ autoCalendarPanel: enabled })
    savePrefs(collectPrefs(get()))
  },
  setCalendarWeekStart: (start) => {
    set({ calendarWeekStart: start })
    savePrefs(collectPrefs(get()))
  },
  setCalendarShowWeekNumbers: (show) => {
    set({ calendarShowWeekNumbers: show })
    savePrefs(collectPrefs(get()))
  },
  completeOnboarding: () => {
    if (get().hasCompletedOnboarding) return
    set({ hasCompletedOnboarding: true })
    savePrefs(collectPrefs(get()))
  },
  showWhatsNewAfterUpdate: async () => {
    if (!isDesktopHost()) return
    const current = window.zen.getAppInfo().version
    const { updated, entries, record, count } = whatsNewAtLaunch({
      lastSeen: get().lastSeenWhatsNewVersion,
      current,
      returningUser: onboardedAtLaunch ?? get().hasCompletedOnboarding
    })
    // Recorded before the window opens, so a second window starting with
    // this one, or a crash with it open, does not show it twice.
    if (record) {
      set({ lastSeenWhatsNewVersion: current })
      savePrefs(collectPrefs(get()))
    }
    // One anonymous count per fresh install and per update, never per launch
    // (the recorded version above is what makes it once).
    if (count && get().usageCount) void window.zen.sendUsageCount?.(count)
    if (!updated) return
    const showCloud = !(await cloudConnected())
    if (!entries.length && !showCloud) return
    set({ whatsNewOpen: true, whatsNew: { version: current, entries, showCloud } })
  },
  openWhatsNew: async () => {
    if (!isDesktopHost()) return
    const current = window.zen.getAppInfo().version
    const entries = whatsNewOnDemand(current)
    const showCloud = !(await cloudConnected())
    set({
      whatsNewOpen: true,
      whatsNew: { version: entries[0]?.version ?? current, entries, showCloud }
    })
  },
  closeWhatsNew: () => set({ whatsNewOpen: false, whatsNew: null }),
  restartOnboarding: () => {
    set({ hasCompletedOnboarding: false, settingsOpen: false })
    savePrefs(collectPrefs(get()))
  },
  setFocusedPanel: (panel) => {
    // Handing the keyboard to the sidebar must also take it away from any
    // self-keyed surface (the database grid keeps every key while it holds
    // DOM focus). Without this, "Focus Sidebar" painted the vim cursor and
    // `m` hint on a sidebar row while the grid silently kept the keys, and
    // pressing `m` on a "selected" folder opened nothing.
    if (panel === 'sidebar') releaseSelfKeyedSurfaceFocus()
    set({ focusedPanel: panel })
  },
  setSidebarCursorIndex: (idx) => set({ sidebarCursorIndex: idx }),
  // #301: date-nav tree expand/collapse. Ephemeral (no savePrefs) — mirrors
  // toggleCollapseFolder but for the Daily/Weekly date groups so VimNav's
  // keyboard nav can drive them like real folders.
  expandDateNav: (key) =>
    set((s) =>
      s.dateNavExpanded.includes(key) ? {} : { dateNavExpanded: [...s.dateNavExpanded, key] }
    ),
  collapseDateNav: (key) =>
    set((s) => ({ dateNavExpanded: s.dateNavExpanded.filter((k) => k !== key) })),
  toggleDateNav: (key) =>
    set((s) =>
      s.dateNavExpanded.includes(key)
        ? { dateNavExpanded: s.dateNavExpanded.filter((k) => k !== key) }
        : { dateNavExpanded: [...s.dateNavExpanded, key] }
    ),
  setNoteListCursorIndex: (idx) => set({ noteListCursorIndex: idx }),
  setConnectionsCursorIndex: (idx) => set({ connectionsCursorIndex: idx }),
  setOutlineCursorIndex: (idx) => set({ outlineCursorIndex: idx }),
  setConnectionPreview: (preview) => set({ connectionPreview: preview }),
  openLinkPopover: async (popover) => {
    const request = ++linkPopoverRequest
    const path = popover.path
    if (path && !get().noteContents[path]) {
      let content: NoteContent
      try {
        content = await readNoteContent(path, get())
      } catch (err) {
        console.error('openLinkPopover readNote failed', err)
        return
      }
      if (request !== linkPopoverRequest) return
      set((s) =>
        s.noteContents[path]
          ? {}
          : {
              noteContents: { ...s.noteContents, [path]: content },
              noteDirty: { ...s.noteDirty, [path]: false }
            }
      )
    }
    if (request !== linkPopoverRequest) return
    const replaced = get().linkPopover?.path
    if (replaced && replaced !== path) closingLinkPopoverPaths.add(replaced)
    set({ linkPopover: { ...popover, serial: ++linkPopoverSerial } })
    if (replaced && replaced !== path) void releaseLinkPopoverNote(replaced)
  },
  pinLinkPopover: () => {
    const popover = get().linkPopover
    if (!popover || popover.mode === 'pinned') return
    set({ linkPopover: { ...popover, mode: 'pinned' } })
  },
  showNoteInLinkPopover: async (path) => {
    const popover = get().linkPopover
    if (!popover) return
    await get().openLinkPopover({ ...popover, path, mode: 'pinned', focus: true, created: true })
  },
  closeLinkPopover: () => {
    linkPopoverRequest++
    const popover = get().linkPopover
    if (!popover) return
    const path = popover.path
    if (path) closingLinkPopoverPaths.add(path)
    set({ linkPopover: null })
    if (path) void releaseLinkPopoverNote(path)
  },
  createNoteInPlace: trackNoteWrite(null, async (folder, subpath, title) => {
    try {
      const meta = await window.zen.createNote(folder, title, subpath)
      rememberEditModeForCreatedNote(meta.path)
      emitNoteEvent('note-created', meta.path)
      set((s) => ({
        notes: s.notes.some((n) => n.path === meta.path) ? s.notes : [...s.notes, meta]
      }))
      await get().refreshNotes()
      return get().notes.find((n) => n.path === meta.path) ?? meta
    } catch (err) {
      console.error('createNoteInPlace failed', err)
      return null
    }
  }),
  setEditorViewRef: (view) =>
    set({
      editorViewRef: view,
      editorCursorPosition: view ? editorCursorPosition(view.state) : null,
      editorSelectionWords: view ? editorSelectionWords(view.state) : null
    }),
  setEditorCursorPosition: (position, selectionWords) =>
    set({ editorCursorPosition: position, editorSelectionWords: selectionWords }),
  setEditorSelectionWords: (words) => {
    if (get().editorSelectionWords !== words) set({ editorSelectionWords: words })
  },
  setActivePane: (paneId) => {
    const s = get()
    if (s.activePaneId === paneId) return
    if (!findLeaf(s.paneLayout, paneId)) return
    set({
      activePaneId: paneId,
      ...activeFieldsFrom(s.paneLayout, paneId, s.noteContents, s.noteDirty)
    })
  },

  focusTabInPane: async (paneId, path) => {
    const isCurrent = captureNavigationContext()
    if (!isCurrent()) return
    const s = get()
    const leaf = findLeaf(s.paneLayout, paneId)
    if (!leaf) return

    // Flush pending save on outgoing activeTab — but only if we're the
    // active pane; inactive panes continue to autosave via their own cycle.
    if (s.activePaneId === paneId && s.selectedPath && s.selectedPath !== path) {
      if (s.noteDirty[s.selectedPath]) await get().persistNote(s.selectedPath)
    }

    if (!isCurrent()) return

    // Virtual Workflows tab. Same deal as Tasks below: `zen://workflows` is not
    // a file, so it must short-circuit before the disk read or readNote tries to
    // open `<vault>/zen:/workflows` and the tab never opens.
    if (isWorkflowsTabPath(path)) {
      // Same gate as `openNoteInPane`: a disabled feature has no focusable tab.
      if (!s.workflowsEnabled) return
      set((cur) => {
        const nextLayout =
          updateLeaf(cur.paneLayout, paneId, (l) => leafWithAddedTab(l, path)) ??
          cur.paneLayout
        return {
          paneLayout: nextLayout,
          activePaneId: paneId,
          ...activeFieldsFrom(nextLayout, paneId, cur.noteContents, cur.noteDirty)
        }
      })
      return
    }

    // Virtual Tasks tab — no disk read, no content cache entry. Just update
    // the pane layout so the tab becomes active and EditorPane can render
    // the panel instead of a CodeMirror view.
    if (isTasksTabPath(path)) {
      set((cur) => {
        const nextLayout =
          updateLeaf(cur.paneLayout, paneId, (l) => leafWithAddedTab(l, path)) ??
          cur.paneLayout
        return {
          paneLayout: nextLayout,
          activePaneId: paneId,
          focusedPanel: 'tasks',
          ...activeFieldsFrom(nextLayout, paneId, cur.noteContents, cur.noteDirty)
        }
      })
      if (!get().tasksLoading) void get().refreshTasks()
      return
    }

    if (isQuickNotesTabPath(path)) {
      set((cur) => {
        const nextLayout =
          updateLeaf(cur.paneLayout, paneId, (l) => leafWithAddedTab(l, path)) ??
          cur.paneLayout
        return {
          paneLayout: nextLayout,
          activePaneId: paneId,
          focusedPanel: 'editor',
          ...activeFieldsFrom(nextLayout, paneId, cur.noteContents, cur.noteDirty)
        }
      })
      return
    }

    // Virtual Tags tab — no disk I/O, EditorPane renders the tag list
    // instead of CodeMirror. A single tab accumulates selected tags in
    // `selectedTags`; this just focuses it.
    if (isTagsTabPath(path)) {
      set((cur) => {
        const nextLayout =
          updateLeaf(cur.paneLayout, paneId, (l) => leafWithAddedTab(l, path)) ??
          cur.paneLayout
        return {
          paneLayout: nextLayout,
          activePaneId: paneId,
          ...activeFieldsFrom(nextLayout, paneId, cur.noteContents, cur.noteDirty)
        }
      })
      return
    }

    // Built-in Help tab — virtual content that still follows the editor
    // focus path so preview-like scroll navigation works naturally.
    if (isHelpTabPath(path)) {
      set((cur) => {
        const nextLayout =
          updateLeaf(cur.paneLayout, paneId, (l) => leafWithAddedTab(l, path)) ??
          cur.paneLayout
        return {
          paneLayout: nextLayout,
          activePaneId: paneId,
          focusedPanel: 'editor',
          ...activeFieldsFrom(nextLayout, paneId, cur.noteContents, cur.noteDirty)
        }
      })
      return
    }

    if (isArchiveTabPath(path)) {
      set((cur) => {
        const nextLayout =
          updateLeaf(cur.paneLayout, paneId, (l) => leafWithAddedTab(l, path)) ??
          cur.paneLayout
        return {
          paneLayout: nextLayout,
          activePaneId: paneId,
          focusedPanel: 'editor',
          ...activeFieldsFrom(nextLayout, paneId, cur.noteContents, cur.noteDirty)
        }
      })
      return
    }

    if (isTrashTabPath(path)) {
      set((cur) => {
        const nextLayout =
          updateLeaf(cur.paneLayout, paneId, (l) => leafWithAddedTab(l, path)) ??
          cur.paneLayout
        return {
          paneLayout: nextLayout,
          activePaneId: paneId,
          focusedPanel: 'editor',
          ...activeFieldsFrom(nextLayout, paneId, cur.noteContents, cur.noteDirty)
        }
      })
      return
    }

    if (isWorkspaceVirtualTabPath(path)) {
      set((cur) => {
        const nextLayout =
          updateLeaf(cur.paneLayout, paneId, (l) => leafWithAddedTab(l, path)) ??
          cur.paneLayout
        return {
          paneLayout: nextLayout,
          activePaneId: paneId,
          focusedPanel: 'editor',
          ...activeFieldsFrom(nextLayout, paneId, cur.noteContents, cur.noteDirty)
        }
      })
      return
    }

    const needContent = !s.noteContents[path]
    if (needContent) {
      set({ loadingNote: paneId === s.activePaneId })
      try {
        const scope = noteReadCacheKey(s, path)
        const content = await readNoteContent(path, s)
        if (!isCurrent() || noteReadCacheKey(get(), path) !== scope) return
        set((cur) => {
          const contents = { ...cur.noteContents, [path]: content }
          const dirty = { ...cur.noteDirty, [path]: false }
          const nextLayout =
            updateLeaf(cur.paneLayout, paneId, (l) => leafWithAddedTab(l, path)) ??
            cur.paneLayout
          return {
            paneLayout: nextLayout,
            noteContents: contents,
            noteDirty: dirty,
            activePaneId: paneId,
            loadingNote: false,
            ...activeFieldsFrom(nextLayout, paneId, contents, dirty)
          }
        })
      } catch (err) {
        console.error('focusTabInPane readNote failed', err)
        if (!isCurrent()) return
        set({ loadingNote: false })
      }
      return
    }

    set((cur) => {
      const nextLayout =
        updateLeaf(cur.paneLayout, paneId, (l) => leafWithAddedTab(l, path)) ??
        cur.paneLayout
      return {
        paneLayout: nextLayout,
        activePaneId: paneId,
        ...activeFieldsFrom(nextLayout, paneId, cur.noteContents, cur.noteDirty)
      }
    })
  },

  openNoteInPane: async (paneId, path, insertIndex) => {
    const isCurrent = captureNavigationContext()
    if (!isCurrent()) return
    const s = get()
    const leaf = findLeaf(s.paneLayout, paneId)
    if (!leaf) return
    // The feature switch, at the layer every caller funnels through rather than
    // only in `openWorkflowsView`. Reopen Closed Tab lands here directly, and a
    // canvas that can write to the vault may never come back past a switch that
    // turned it off.
    if (isWorkflowsTabPath(path) && !s.workflowsEnabled) return
    if (isAtlasTabPath(path) && !s.atlasEnabled) return
    if (isOneLineTabPath(path) && !s.oneLineEnabled) return
    // Tasks / Tags / Help / Trash tabs are virtual — add them without touching disk.
    if (isWorkspaceVirtualTabPath(path)) {
      set((cur) => {
        const nextLayout =
          updateLeaf(cur.paneLayout, paneId, (l) => leafWithAddedTab(l, path, insertIndex)) ??
          cur.paneLayout
        return {
          paneLayout: nextLayout,
          activePaneId: paneId,
          ...activeFieldsFrom(nextLayout, paneId, cur.noteContents, cur.noteDirty)
        }
      })
      return
    }
    if (!s.noteContents[path]) {
      try {
        const scope = noteReadCacheKey(s, path)
        const content = await readNoteContent(path, s)
        if (!isCurrent() || noteReadCacheKey(get(), path) !== scope) return
        set((cur) => {
          const contents = { ...cur.noteContents, [path]: content }
          const dirty = { ...cur.noteDirty, [path]: false }
          const nextLayout =
            updateLeaf(cur.paneLayout, paneId, (l) => leafWithAddedTab(l, path, insertIndex)) ??
            cur.paneLayout
          return {
            paneLayout: nextLayout,
            noteContents: contents,
            noteDirty: dirty,
            activePaneId: paneId,
            ...activeFieldsFrom(nextLayout, paneId, contents, dirty)
          }
        })
      } catch (err) {
        console.error('openNoteInPane readNote failed', err)
      }
      return
    }
    set((cur) => {
      const nextLayout =
        updateLeaf(cur.paneLayout, paneId, (l) => leafWithAddedTab(l, path, insertIndex)) ??
        cur.paneLayout
      return {
        paneLayout: nextLayout,
        activePaneId: paneId,
        ...activeFieldsFrom(nextLayout, paneId, cur.noteContents, cur.noteDirty)
      }
    })
  },

  closeTabInPane: async (paneId, path) => {
    // Capture the tab's pane-local position before removal so Cmd/Ctrl+Shift+T
    // can reopen multiple closed tabs in the same order and restore pinned state.
    const closingLeaf = findLeaf(get().paneLayout, paneId)
    const closingIndex = closingLeaf?.tabs.indexOf(path) ?? -1
    const closedTabEntry: ClosedTabEntry | null =
      closingLeaf && closingIndex !== -1
        ? {
            paneId,
            path,
            index: closingIndex,
            pinned: closingLeaf.pinnedTabs.includes(path)
          }
        : null

    // Flush pending save for the tab we're about to drop. Other panes
    // (and the pinned-reference pane) may still reference the note via
    // its content cache — we only evict content when nothing else has
    // it open anymore.
    commitPendingEdits()
    if (get().noteDirty[path]) {
      await get().persistNote(path)
    }
    set((s) => {
      const nextLayout =
        updateLeaf(s.paneLayout, paneId, (l) => leafWithoutTab(l, path)) ?? makeLeaf()
      const ensured = ensureActivePane(nextLayout, s.activePaneId)
      const stillOpen =
        s.pinnedRefPath === path ||
        linkPopoverHolds(s, path) ||
        allLeaves(nextLayout).some((l) => l.tabs.includes(path))
      const contents = { ...s.noteContents }
      const dirty = { ...s.noteDirty }
      if (!stillOpen) {
        delete contents[path]
        delete dirty[path]
      }
      const closedTabStack = closedTabEntry
        ? [...s.closedTabStack, closedTabEntry].slice(-MAX_CLOSED_TAB_STACK)
        : s.closedTabStack
      return {
        paneLayout: ensured.layout,
        activePaneId: ensured.activePaneId,
        noteContents: contents,
        noteDirty: dirty,
        closedTabStack,
        ...activeFieldsFrom(ensured.layout, ensured.activePaneId, contents, dirty)
      }
    })
  },

  reorderTabInPane: (paneId, dragPath, targetPath, position) => {
    if (!dragPath || !targetPath || dragPath === targetPath) return
    set((s) => {
      const nextLayout = updateLeaf(s.paneLayout, paneId, (l) =>
        leafWithReorderedTab(l, dragPath, targetPath, position)
      )
      if (!nextLayout || nextLayout === s.paneLayout) return s
      return {
        paneLayout: nextLayout,
        ...activeFieldsFrom(nextLayout, s.activePaneId, s.noteContents, s.noteDirty)
      }
    })
  },

  movePaneTab: async ({ sourcePaneId, targetPaneId, path, insertIndex, beforePath }) => {
    const s = get()
    if (sourcePaneId === targetPaneId && !beforePath && insertIndex == null) {
      // Same-pane drop on the pane body is a no-op; use reorder for tab strip.
      return
    }
    // Make sure content is available (it should be — source pane has it).
    let contents = s.noteContents
    let dirty = s.noteDirty
    if (!isWorkspaceVirtualTabPath(path) && !contents[path]) {
      try {
        const content = await readNoteContent(path, s)
        contents = { ...contents, [path]: content }
        dirty = { ...dirty, [path]: false }
      } catch (err) {
        console.error('movePaneTab readNote failed', err)
        return
      }
    }
    set((cur) => {
      let layout = cur.paneLayout
      if (sourcePaneId !== targetPaneId) {
        layout = updateLeaf(layout, sourcePaneId, (l) => leafWithoutTab(l, path)) ?? makeLeaf()
      }
      const targetLeaf = findLeaf(layout, targetPaneId)
      if (!targetLeaf) return cur
      const idx =
        beforePath != null
          ? Math.max(0, targetLeaf.tabs.indexOf(beforePath))
          : insertIndex
      layout =
        updateLeaf(layout, targetPaneId, (l) => leafWithAddedTab(l, path, idx)) ?? layout
      const ensured = ensureActivePane(layout, targetPaneId)
      // Evict content only when nothing references the path anymore,
      // including the pinned-reference pane.
      const stillOpen =
        cur.pinnedRefPath === path ||
        linkPopoverHolds(cur, path) ||
        allLeaves(layout).some((l) => l.tabs.includes(path))
      const nextContents = { ...contents }
      const nextDirty = { ...dirty }
      if (!stillOpen) {
        delete nextContents[path]
        delete nextDirty[path]
      }
      return {
        paneLayout: ensured.layout,
        activePaneId: targetPaneId,
        noteContents: nextContents,
        noteDirty: nextDirty,
        ...activeFieldsFrom(ensured.layout, targetPaneId, nextContents, nextDirty)
      }
    })
  },

  splitPaneWithTab: async ({ targetPaneId, edge, path, sourcePaneId }) => {
    // Make sure content is loaded. Virtual tabs (Tasks, Tags, Help, Trash) skip disk I/O.
    const s0 = get()
    let contents = s0.noteContents
    let dirty = s0.noteDirty
    if (
      !isWorkspaceVirtualTabPath(path) &&
      !contents[path]
    ) {
      try {
        const content = await readNoteContent(path, s0)
        contents = { ...contents, [path]: content }
        dirty = { ...dirty, [path]: false }
      } catch (err) {
        console.error('splitPaneWithTab readNote failed', err)
        return
      }
    }
    set((cur) => {
      let layout = cur.paneLayout
      if (sourcePaneId && sourcePaneId !== targetPaneId) {
        layout = updateLeaf(layout, sourcePaneId, (l) => leafWithoutTab(l, path)) ?? makeLeaf()
      }
      // After removing the source tab, the target pane id must still
      // exist. If the source WAS the target, that's only valid when the
      // source had more than one tab.
      if (sourcePaneId === targetPaneId) {
        const sameLeaf = findLeaf(layout, targetPaneId)
        if (!sameLeaf || sameLeaf.tabs.length <= 1) {
          // Only one tab and we're trying to split it off itself — nothing to do.
          return cur
        }
        layout = updateLeaf(layout, targetPaneId, (l) => leafWithoutTab(l, path)) ?? layout
      }
      const targetLeaf = findLeaf(layout, targetPaneId)
      if (!targetLeaf) return cur
      const newLeaf = makeLeaf([path], path)
      layout = splitLeaf(layout, targetPaneId, edge, newLeaf)
      const stillOpen =
        cur.pinnedRefPath === path ||
        linkPopoverHolds(cur, path) ||
        allLeaves(layout).some((l) => l.tabs.includes(path))
      const nextContents = { ...contents }
      const nextDirty = { ...dirty }
      if (!stillOpen) {
        delete nextContents[path]
        delete nextDirty[path]
      }
      return {
        paneLayout: layout,
        activePaneId: newLeaf.id,
        noteContents: nextContents,
        noteDirty: nextDirty,
        // Inherit the source pane's view mode so splitting a preview pane opens
        // the new pane in preview too, not a reset-to-edit. (#321)
        paneModes: {
          ...cur.paneModes,
          [newLeaf.id]: cur.paneModes[sourcePaneId ?? targetPaneId] ?? {}
        },
        // Same for per-note panels: the note keeps its panels in the new pane.
        panePanels: {
          ...cur.panePanels,
          [newLeaf.id]: cur.panePanels[sourcePaneId ?? targetPaneId] ?? {}
        },
        ...activeFieldsFrom(layout, newLeaf.id, nextContents, nextDirty)
      }
    })
  },

  setPaneModeForPath: (paneId, path, mode) =>
    set((s) => ({
      paneModes: {
        ...s.paneModes,
        [paneId]: paneModesWithPathMode(s.paneModes[paneId] ?? {}, path, mode)
      },
      // Remember the pane's latest mode so `keepViewModeAcrossNotes` can make
      // every note in this pane follow it.
      paneStickyModes: { ...s.paneStickyModes, [paneId]: mode }
    })),

  updatePanePanelsForPath: (paneId, path, update) => {
    // `update` runs out here, not inside `set`: the panel toggles do store
    // writes of their own in it (closing a preview, moving focus), and a
    // write nested in a `set` callback is clobbered when that callback returns.
    const current = get().panePanels[paneId] ?? {}
    const next = panePanelsWithPath(current, path, update(panePanelsForPath(current, path)))
    if (next === current) return
    set((s) => ({ panePanels: { ...s.panePanels, [paneId]: next } }))
    // Panels are part of the workspace snapshot, and nothing else about the
    // workspace changes when one is toggled, so the save is asked for here.
    get().persistWorkspace()
  },

  resizeSplit: (splitId, sizes) => {
    set((s) => {
      const nextLayout = updateSplitSizes(s.paneLayout, splitId, sizes)
      if (nextLayout === s.paneLayout) return s
      return { paneLayout: nextLayout }
    })
  },

  pinTabInPane: (paneId, path) => {
    set((s) => {
      const nextLayout = updateLeaf(s.paneLayout, paneId, (l) =>
        leafWithPinnedTab(l, path)
      )
      if (!nextLayout || nextLayout === s.paneLayout) return s
      return {
        paneLayout: nextLayout,
        ...activeFieldsFrom(nextLayout, s.activePaneId, s.noteContents, s.noteDirty)
      }
    })
  },
  unpinTabInPane: (paneId, path) => {
    set((s) => {
      const nextLayout = updateLeaf(s.paneLayout, paneId, (l) =>
        leafWithUnpinnedTab(l, path)
      )
      if (!nextLayout || nextLayout === s.paneLayout) return s
      return {
        paneLayout: nextLayout,
        ...activeFieldsFrom(nextLayout, s.activePaneId, s.noteContents, s.noteDirty)
      }
    })
  },
  promoteTabInPane: (paneId, path) => {
    set((s) => {
      const nextLayout = updateLeaf(s.paneLayout, paneId, (l) =>
        leafWithPromotedTab(l, path)
      )
      if (!nextLayout || nextLayout === s.paneLayout) return s
      return { paneLayout: nextLayout }
    })
  },
  toggleTabPin: (paneId, path) => {
    const leaf = findLeaf(get().paneLayout, paneId)
    if (!leaf || !leaf.tabs.includes(path)) return
    if (leaf.pinnedTabs.includes(path)) get().unpinTabInPane(paneId, path)
    else get().pinTabInPane(paneId, path)
  },

  openNoteInTab: async (relPath) => {
    if (!relPath) return
    await get().selectNote(relPath)
  },
  closeTab: async (relPath) => {
    const s = get()
    // Find the first leaf holding this tab (active pane wins if multiple).
    const activeLeaf = findLeaf(s.paneLayout, s.activePaneId)
    const ownerId =
      activeLeaf?.tabs.includes(relPath)
        ? activeLeaf.id
        : allLeaves(s.paneLayout).find((l) => l.tabs.includes(relPath))?.id ?? null
    if (!ownerId) return
    await get().closeTabInPane(ownerId, relPath)
  },
  clearPendingTitleFocus: () => set({ pendingTitleFocusPath: null }),
  clearPendingJumpLocation: () => set({ pendingJumpLocation: null }),

  renameTag: trackNoteWrite(undefined, async (oldTag, newTag) => {
    await rewriteTagAcrossVault(get, oldTag, newTag)
  }),
  deleteTag: trackNoteWrite(undefined, async (tag) => {
    await rewriteTagAcrossVault(get, tag, null)
  }),

  createFolder: async (folder, subpath, hostIsCurrent) => {
    if (workspaceWritesBlocked()) return
    const isCurrent = captureFolderActionContext(get, hostIsCurrent)
    if (!isCurrent()) return
    noteIndexRequest += 1
    await window.zen.createFolder(folder, subpath)
    if (!isCurrent()) return
    await get().refreshNotes()
    if (isCurrent()) set({ view: { kind: 'folder', folder, subpath } })
  },

  renameFolder: async (folder, oldSubpath, requestedSubpath, hostIsCurrent) => {
    const settings = get().vaultSettings
    const { oneLine } = settings
    if (
      get().oneLineEnabled &&
      rewriteOneLineForRename(oneLine, folder, oldSubpath, requestedSubpath) !== oneLine &&
      !canRenameOneLine(get())
    ) {
      throw new Error('This server is too old to keep another name for the journal. Update it first.')
    }
    await renameFolderImpl(
      folder,
      oldSubpath,
      `${vaultRelativeFolderPath(folder, oldSubpath, settings)}/`,
      async () => {
        const subpath = await window.zen.renameFolder(folder, oldSubpath, requestedSubpath)
        return { subpath, prefix: `${vaultRelativeFolderPath(folder, subpath, settings)}/` }
      },
      hostIsCurrent
    )
  },

  moveFolderToArea: async (folder, subpath, target) => {
    const bridge = window.zen
    if (!bridge.moveFolder || !canMoveFolders(get()))
      throw new Error('This server is too old to archive a folder. Update it first.')
    const isCurrent = captureFolderActionContext(get)
    const canReconcile = isCurrent
    const prefix = `${vaultRelativeFolderPath(folder, subpath, get().vaultSettings)}/`
    if (target === 'archive') {
      const paths = get().notes.filter((note) => note.path.startsWith(prefix)).map((note) => note.path)
      const name = subpath.split('/').pop()!.replace(/\.base$/i, '')
      if (!(await get().confirmArchiveNotes(paths, name)) || !isCurrent()) return false
    }
    if (inFlightTaskMutations.size > 0 || taskMutationQueues.size > 0)
      throw new Error('Wait for pending task changes to finish before moving this folder')
    await mutateFolderContents(get, prefix, isCurrent, canReconcile, async () => {
      const steps = await bridge.moveFolder!(folder, subpath, target)
      if (!canReconcile()) return null
      noteIndexRequest += 1
      taskIndexRevision += 1
      assetIndexRequest += 1
      set((s) => {
        const follow = (state: Store, close: boolean): Store =>
          steps.reduce<Store>((current, step) => {
            const end = step.directory ? '/' : ''
            return {
              ...current,
              ...rewriteFolderWorkspace(
                current,
                (close ? step.to : step.from) + end,
                close ? null : step.to + end
              )
            }
          }, state)
        const moved = follow(s, false)
        // An archived note's tab closes, so an archived folder's do; what is
        // remembered about its notes stays with them.
        const tabs = target === 'archive' ? follow(moved, true) : moved
        const old = vaultRelativeFolderPath(folder, subpath, s.vaultSettings)
        const next = vaultRelativeFolderPath(target, subpath, s.vaultSettings)
        return {
          ...moved,
          paneLayout: tabs.paneLayout,
          activePaneId: tabs.activePaneId,
          noteContents: tabs.noteContents,
          noteDirty: tabs.noteDirty,
          databases: tabs.databases,
          pinnedRefPath: tabs.pinnedRefPath,
          linkPopover: tabs.linkPopover,
          pendingJumpLocation: tabs.pendingJumpLocation,
          selectedPath: tabs.selectedPath,
          activeNote: tabs.activeNote,
          activeDirty: tabs.activeDirty,
          view:
            s.view.kind === 'folder' &&
            s.view.folder === folder &&
            (s.view.subpath === subpath || s.view.subpath.startsWith(`${subpath}/`))
              ? { kind: 'folder', folder, subpath: '' }
              : s.view,
          // The host saved these with the move; the next settings save here
          // would otherwise write the old folder back.
          vaultSettings: {
            ...s.vaultSettings,
            folderIcons: rekeyFolderMapForAreaMove(s.vaultSettings.folderIcons, folder, target, subpath),
            folderColors: rekeyFolderMapForAreaMove(s.vaultSettings.folderColors, folder, target, subpath),
            tasks: rewriteTasksFoldersForRename(s.vaultSettings.tasks, old, next),
            templates: rewriteTemplateFolderForRename(s.vaultSettings.templates, old, next)
          }
        }
      })
      savePrefs(collectPrefs(get()))
      writeManualOrder(get().vault?.root ?? '', get().manualNoteOrder)
      await get().applyFavorites(
        rewriteFavoritesForAreaMove(get().vaultSettings.favorites, folder, target, subpath, steps)
      )
      if (isCurrent()) await Promise.all([get().refreshNotes(), get().refreshAssets()])
      return null
    })
    if (isCurrent() && tasksSurfaceVisible(get())) await get().refreshTasks()
    return true
  },

  deleteFolder: async (folder, subpath, hostIsCurrent) => {
    const isCurrent = captureFolderActionContext(get, hostIsCurrent)
    const canReconcile = captureFolderActionContext(get)
    if (!isCurrent()) return
    const prefix = `${vaultRelativeFolderPath(folder, subpath, get().vaultSettings)}/`
    await mutateFolderContents(get, prefix, isCurrent, canReconcile, async () => {
      await window.zen.deleteFolder(folder, subpath)
      if (!canReconcile()) return
      noteIndexRequest += 1
      taskIndexRevision += 1
      assetIndexRequest += 1
      set((s) => ({
        ...rewriteFolderWorkspace(s, prefix, null),
        notes: s.notes.filter((note) => !note.path.startsWith(prefix)),
        folders: s.folders.filter(
          (entry) =>
            entry.folder !== folder ||
            (entry.subpath !== subpath && !entry.subpath.startsWith(`${subpath}/`))
        ),
        view:
          s.view.kind === 'folder' &&
          s.view.folder === folder &&
          (s.view.subpath === subpath || s.view.subpath.startsWith(`${subpath}/`))
            ? { kind: 'folder', folder, subpath: '' }
            : s.view,
        vaultSettings: {
          ...s.vaultSettings,
          folderIcons: removeFolderIcons(s.vaultSettings.folderIcons, folder, subpath),
          folderColors: removeFolderColors(s.vaultSettings.folderColors, folder, subpath)
        }
      }))
      savePrefs(collectPrefs(get()))
      writeManualOrder(get().vault?.root ?? '', get().manualNoteOrder)
      await get().applyFavorites(
        removeFavoritesForFolder(get().vaultSettings.favorites, folder, subpath, prefix)
      )
      if (!isCurrent()) return null
      await get().refreshNotes()
      if (!isCurrent()) return null
      return null
    })
  },


  duplicateFolder: trackNoteWrite(undefined, async (folder, subpath) => {
    const newSubpath = await window.zen.duplicateFolder(folder, subpath)
    await Promise.all([get().refreshNotes(), get().refreshAssets()])
    set((s) => ({
      view: { kind: 'folder', folder, subpath: newSubpath },
      vaultSettings: {
        ...s.vaultSettings,
        folderIcons: duplicateFolderIcons(
          s.vaultSettings.folderIcons,
          folder,
          subpath,
          newSubpath
        ),
        folderColors: duplicateFolderColors(
          s.vaultSettings.folderColors,
          folder,
          subpath,
          newSubpath
        )
      }
    }))
  }),

  revealFolder: async (folder, subpath) => {
    await window.zen.revealFolder(folder, subpath)
  },

  revealAssetsDir: async () => {
    await window.zen.revealAssetsDir()
  },

  moveNote: async (relPath, targetFolder, targetSubpath, hostIsCurrent) => {
    try {
      const moved = await mutateNoteImpl(relPath, () => window.zen.moveNote(relPath, targetFolder, targetSubpath), hostIsCurrent)
      if (moved && moved.path !== relPath) emitNoteEvent('note-moved', moved.path)
    } catch (err) {
      if (hostIsCurrent) throw err
      console.error('moveNote failed', err)
    }
  },

  refreshWorkspaceContext: async () => {
    try {
      const info = await window.zen.getRemoteWorkspaceInfo()
      set({
        workspaceMode: workspaceModeFrom(info),
        remoteWorkspaceInfo: info
      })
      return info
    } catch (err) {
      console.error('refreshWorkspaceContext failed', err)
      set({
        workspaceMode: 'local',
        remoteWorkspaceInfo: null
      })
      return null
    }
  },

  refreshRemoteWorkspaceProfiles: async () => {
    if (!window.zen.getCapabilities().supportsRemoteWorkspace) {
      set({ remoteWorkspaceProfiles: [] })
      return []
    }
    try {
      const profiles = await window.zen.listRemoteWorkspaceProfiles()
      set({ remoteWorkspaceProfiles: profiles })
      return profiles
    } catch (err) {
      console.error('refreshRemoteWorkspaceProfiles failed', err)
      set({ remoteWorkspaceProfiles: [] })
      return []
    }
  },

  refreshLocalVaults: async () => {
    if (!window.zen.getCapabilities().supportsLocalFilesystemPickers) {
      set({ localVaults: [] })
      return []
    }
    try {
      const localVaults = await window.zen.listLocalVaults()
      set({ localVaults })
      return localVaults
    } catch (err) {
      console.error('refreshLocalVaults failed', err)
      set({ localVaults: [] })
      return []
    }
  },

  init: () => get().initialized ? Promise.resolve() : runWorkspaceTransition(initImpl, true),

  retryWorkspaceBoot: () => runWorkspaceTransition(async () => {
    set({ workspaceSetupError: null })
    try {
      const vault = await window.zen.retryWorkspaceBoot()
      if (vault) {
        // The workspace is reachable again: run the exact boot path so the
        // vault, settings, indexes and session restore land the normal way.
        // init() is once-guarded for real boots; this re-entry is the point.
        set({ initialized: false })
        await initImpl()
        return
      }
      // Still down. Refresh the info so the screen shows the latest reason.
      await get().refreshWorkspaceContext()
    } catch (err) {
      console.error('retryWorkspaceBoot failed', err)
      set({ workspaceSetupError: humanIpcError(err, 'Could not reach the server.') })
    }
  }),

  openVaultPicker: () => runWorkspaceTransition(async () => {
    await get().flushDirtyNotes()
    set({ workspaceSetupError: null })
    const capabilities = window.zen.getCapabilities()
    const appInfo = window.zen.getAppInfo()
    let vault: VaultInfo | null = null

    try {
      if (appInfo.runtime === 'web' && !capabilities.supportsLocalFilesystemPickers) {
        const serverCapabilities = await window.zen.getServerCapabilities()
        if (!(await ensureWebServerSession(serverCapabilities))) return
        const current = await window.zen.getCurrentVault()
        const enteredPath = await pickServerDirectoryApp(
          {
            title: 'Choose Vault Folder',
            description:
              'Choose the folder on the server that ZenNotes should use as your vault.',
            initialPath: current?.root ?? '',
            confirmLabel: 'Choose Folder'
          },
          async (path) => {
            vault = await window.zen.selectVaultPath(path.trim())
          }
        )
        if (!enteredPath) return
      } else {
        vault = await window.zen.pickVault()
      }
    } catch (err) {
      console.error('openVaultPicker failed', err)
      if (appInfo.runtime === 'web') {
        set({ workspaceSetupError: describeWebServerSetupError(err) })
        return
      }
      throw err
    }

    if (!vault) return

    await get().refreshLocalVaults()
    const remoteWorkspaceInfo = await get().refreshWorkspaceContext()

    const vaultSettings = normalizeVaultSettings(await window.zen.getVaultSettings())
    const fresh = makeLeaf()
    set({
      vault,
      workspaceMode: workspaceModeFrom(remoteWorkspaceInfo),
      remoteWorkspaceInfo,
      workspaceSetupError: null,
      vaultSettings,
      notes: [],
      folders: [],
      hasAssetsDir: false,
      assetFiles: [],
      assetFilesListed: false,
      assetUndoStack: [],
      closedTabStack: [],
      workflowRunRecord: null,
      workflowTutorialStep: null,
      vaultTasks: [],
      selectedTags: [],
      view: { kind: 'folder', folder: 'inbox', subpath: '' },
      selectedPath: null,
      activeNote: null,
      activeDirty: false,
      paneLayout: fresh,
      activePaneId: fresh.id,
      noteContents: {},
      noteDirty: {},
      databases: {},
      noteSaveErrors: {},
      loadingNote: false,
      noteBackstack: [],
      noteForwardstack: [],
      pendingJumpLocation: null,
      pinnedRefPath: null,
      workspaceRestored: false
    })
    savePrefs(collectPrefs(get()))
    await openVaultWorkspace(vault)
  }),

  openLocalVault: (root: string) => {
    const trimmed = root.trim()
    if (!trimmed || (get().workspaceMode === 'local' && trimmed === get().vault?.root))
      return Promise.resolve()
    return runWorkspaceTransition(() => openLocalVaultImpl(trimmed))
  },

  relocateLocalVault: (operation) => runWorkspaceTransition(async () => {
    const previous = get()
    if (operation.reopen && (!previous.vault || previous.workspaceMode !== 'local'))
      throw new Error('Open the local vault before relocating it.')
    await operation.move()
    if (!operation.reopen) return
    try {
      await openLocalVaultImpl(operation.reopen.destination, true)
    } catch (error) {
      try {
        await operation.rollback()
        const restored = await window.zen.openLocalVault(operation.reopen.source)
        if (!restored) throw new Error('The original vault could not be reopened.')
        set(previous)
        savePrefs(collectPrefs(previous))
      } catch (rollbackError) {
        // Keep writers stopped when the native storage location is uncertain.
        set({ vault: null, workspaceRestored: false, workspaceSetupError: 'Vault relocation failed. Reopen the vault after checking its storage location.' })
        throw new AggregateError([error, rollbackError], 'Vault relocation and recovery failed. Your files have not been deleted.')
      }
      throw error
    }
  }, false, true),

  closeVault: () => {
    if (!get().vault || get().workspaceMode === 'remote') return Promise.resolve()
    return runWorkspaceTransition(async () => {
    const closingVault = get().vault
    if (!closingVault || get().workspaceMode === 'remote') return
    try {
      await get().flushDirtyNotes()
      set({ workspaceSetupError: null })
      const fallbackLocalVault =
        get().localVaults.find((entry) => entry.root !== closingVault.root) ?? null
      const nextVault = await window.zen.closeVault()
      const refreshedLocalVaults = await get().refreshLocalVaults()
      const remoteWorkspaceInfo = await get().refreshWorkspaceContext()
      const fallbackAfterClose =
        fallbackLocalVault ??
        refreshedLocalVaults.find((entry) => entry.root !== closingVault.root) ??
        null
      const vaultToOpen =
        nextVault ??
        (fallbackAfterClose ? await window.zen.openLocalVault(fallbackAfterClose.root) : null)
      if (vaultToOpen && !nextVault) await get().refreshLocalVaults()

      if (vaultToOpen) {
        const vaultSettings = normalizeVaultSettings(await window.zen.getVaultSettings())
        const fresh = makeLeaf()
        set({
          vault: vaultToOpen,
          workspaceMode: workspaceModeFrom(remoteWorkspaceInfo),
          remoteWorkspaceInfo,
          workspaceSetupError: null,
          vaultSettings,
          notes: [],
          folders: [],
          hasAssetsDir: false,
          assetFiles: [],
          assetFilesListed: false,
          assetUndoStack: [],
          closedTabStack: [],
          workflowRunRecord: null,
          workflowTutorialStep: null,
          vaultTasks: [],
          selectedTags: [],
          view: { kind: 'folder', folder: 'inbox', subpath: '' },
          selectedPath: null,
          activeNote: null,
          activeDirty: false,
          paneLayout: fresh,
          activePaneId: fresh.id,
          noteContents: {},
          noteDirty: {},
          databases: {},
          noteSaveErrors: {},
          loadingNote: false,
          noteBackstack: [],
          noteForwardstack: [],
          pendingJumpLocation: null,
          pinnedRefPath: null,
          workspaceRestored: false
        })
        savePrefs(collectPrefs(get()))
        await openVaultWorkspace(vaultToOpen)
        return
      }

      const fresh = makeLeaf()
      set({
        vault: null,
        workspaceMode: workspaceModeFrom(remoteWorkspaceInfo),
        remoteWorkspaceInfo,
        workspaceSetupError: null,
        vaultSettings: DEFAULT_VAULT_SETTINGS,
        notes: [],
        folders: [],
        hasAssetsDir: false,
        assetFiles: [],
        assetFilesListed: false,
        assetUndoStack: [],
        closedTabStack: [],
        workflowRunRecord: null,
        workflowTutorialStep: null,
        vaultTasks: [],
        selectedTags: [],
        view: { kind: 'folder', folder: 'inbox', subpath: '' },
        selectedPath: null,
        activeNote: null,
        activeDirty: false,
        paneLayout: fresh,
        activePaneId: fresh.id,
        noteContents: {},
        noteDirty: {},
        databases: {},
        noteSaveErrors: {},
        loadingNote: false,
        noteBackstack: [],
        noteForwardstack: [],
        pendingJumpLocation: null,
        pinnedRefPath: null,
        workspaceRestored: true
      })
      savePrefs(collectPrefs(get()))
    } catch (err) {
      console.error('closeVault failed', err)
      window.alert(err instanceof Error ? err.message : String(err))
    }
    })
  },

  connectRemoteWorkspace: () => runWorkspaceTransition(async () => {
    let assumedHttps = false
    try {
      await get().flushDirtyNotes()
      const capabilities = window.zen.getCapabilities()
      if (!capabilities.supportsRemoteWorkspace) {
        throw new Error('Remote workspace connection is not available in this build.')
      }

      const currentRemote = await window.zen.getRemoteWorkspaceInfo()
      const profileSuggestions = get().remoteWorkspaceProfiles.map((profile) => ({
        value: profile.baseUrl,
        label: profile.name,
        detail: profile.vaultPath ?? undefined
      }))
      const baseUrl = await promptApp({
        title: 'Connect to Remote Vault',
        description:
          "Your ZenNotes server's address, like http://localhost:7878 or https://notes.example.com.",
        initialValue: lastTriedRemoteBaseUrl ?? currentRemote?.baseUrl ?? 'http://localhost:7878',
        placeholder: 'http://localhost:7878',
        okLabel: 'Next',
        plainInput: true,
        suggestions: profileSuggestions,
        validate: (value) => {
          try {
            // eslint-disable-next-line no-new
            new URL(normalizeServerAddress(value))
            return null
          } catch {
            return 'Enter a valid server URL.'
          }
        }
      })
      if (!baseUrl) return

      const normalizedBaseUrl = normalizeServerAddress(baseUrl)
      lastTriedRemoteBaseUrl = normalizedBaseUrl
      assumedHttps = !hasScheme(baseUrl) && normalizedBaseUrl.startsWith('https://')

      // A host that sends extra headers (#1091) asks for them on this same
      // step, for a server behind an access gateway; one that does not keeps
      // the one-field prompt.
      const auth = capabilities.supportsRemoteHeaders
        ? await promptRemoteAuthApp()
        : await promptApp({
            title: 'Auth Token',
            description: "The server's auth token. Leave blank if it doesn't need one.",
            placeholder: 'Optional',
            okLabel: 'Connect',
            allowEmptySubmit: true,
            plainInput: true
          }).then((token) => (token == null ? null : { authToken: token, headers: [] }))
      if (auth == null) return
      const authToken = auth.authToken

      let vault: VaultInfo | null = null
      const result = await window.zen.connectRemoteWorkspace(
        normalizedBaseUrl,
        authToken.trim() || null,
        auth.headers.length > 0 ? auth.headers : null
      )
      vault = result.vault
      // The server took these details; from here on it is the current
      // remote that the next Connect opens on.
      lastTriedRemoteBaseUrl = null
      // Where it answered: a server that sends http on to https is at its
      // https address from now on, and is saved there.
      const connectedBaseUrl = (await window.zen.getRemoteWorkspaceInfo())?.baseUrl ?? normalizedBaseUrl

      if (!vault && result.capabilities.supportsVaultSelection) {
        const enteredPath = await pickServerDirectoryApp(
          {
            title: 'Choose Vault Folder',
            description:
              'Choose the folder on the connected ZenNotes server that should be used as your vault.',
            confirmLabel: 'Choose Folder'
          },
          async (selectedPath) => {
            vault = await window.zen.selectVaultPath(selectedPath.trim())
          }
        )
        if (!enteredPath || !vault) {
          await window.zen.disconnectRemoteWorkspace()
          await get().refreshWorkspaceContext()
          return
        }
      }

      if (!vault) {
        throw new Error('Connected to the server, but no vault folder is selected there yet.')
      }

      const existingProfile = findMatchingRemoteProfile(
        get().remoteWorkspaceProfiles,
        connectedBaseUrl,
        vault.root
      )
      const savedProfile = await window.zen.saveRemoteWorkspaceProfile({
        id: existingProfile?.id,
        name:
          existingProfile?.name ??
          deriveRemoteProfileName(connectedBaseUrl, vault, get().remoteWorkspaceProfiles),
        baseUrl: connectedBaseUrl,
        authToken: authToken.trim() || null,
        // Like a blank token, no headers keeps what the profile has saved.
        ...(auth.headers.length > 0 ? { headers: auth.headers } : {}),
        vaultPath: vault.root
      })
      const [remoteWorkspaceInfo] = await Promise.all([
        get().refreshWorkspaceContext(),
        get().refreshRemoteWorkspaceProfiles()
      ])

      const vaultSettings = normalizeVaultSettings(await window.zen.getVaultSettings())
      const fresh = makeLeaf()
      set({
        vault,
        workspaceMode: workspaceModeFrom(remoteWorkspaceInfo),
        vaultSettings,
        notes: [],
        folders: [],
        hasAssetsDir: false,
        assetFiles: [],
        assetFilesListed: false,
        assetUndoStack: [],
        closedTabStack: [],
        workflowRunRecord: null,
        workflowTutorialStep: null,
        vaultTasks: [],
        selectedTags: [],
        view: { kind: 'folder', folder: 'inbox', subpath: '' },
        selectedPath: null,
        activeNote: null,
        activeDirty: false,
        paneLayout: fresh,
        activePaneId: fresh.id,
        noteContents: {},
        noteDirty: {},
        databases: {},
        noteSaveErrors: {},
        loadingNote: false,
        noteBackstack: [],
        noteForwardstack: [],
        pendingJumpLocation: null,
        pinnedRefPath: null,
        workspaceRestored: false,
        remoteWorkspaceInfo:
          remoteWorkspaceInfo && remoteWorkspaceInfo.baseUrl === connectedBaseUrl
            ? { ...remoteWorkspaceInfo, profileId: savedProfile.id }
            : remoteWorkspaceInfo
      })
      savePrefs(collectPrefs(get()))
      await openVaultWorkspace(vault)
    } catch (error) {
      // In the app's own dialog, not window.alert: on Windows a native alert
      // left every text field deaf to typing, this step's included (#1106).
      const reason = humanIpcError(error, 'The connection failed.')
      await noticeApp({
        title: "Couldn't connect to the server",
        // Plain http is never tried on its own: the token would go out with it.
        description:
          assumedHttps && /could not connect/i.test(reason)
            ? `${reason} The address had no http:// or https:// in front, so https was used. If this server only has http, type http:// before the address.`
            : reason
      })
    }
  }),

  connectRemoteWorkspaceProfile: (id: string) => runWorkspaceTransition(async () => {
    try {
      await get().flushDirtyNotes()
      const profile = get().remoteWorkspaceProfiles.find((entry) => entry.id === id)
      if (!profile) {
        throw new Error('That saved remote workspace could not be found.')
      }
      let vault: VaultInfo | null = null
      const result = await window.zen.connectRemoteWorkspaceProfile(id)
      vault = result.vault
      if (!vault && result.capabilities.supportsVaultSelection) {
        const enteredPath = await pickServerDirectoryApp(
          {
            title: 'Choose Vault Folder',
            description:
              'Choose the folder on the connected ZenNotes server that should be used as your vault.',
            initialPath: profile.vaultPath ?? '',
            confirmLabel: 'Choose Folder'
          },
          async (selectedPath) => {
            vault = await window.zen.selectVaultPath(selectedPath.trim())
          }
        )
        if (!enteredPath || !vault) {
          await window.zen.disconnectRemoteWorkspace()
          await get().refreshWorkspaceContext()
          return
        }
        const selectedVault: VaultInfo = vault
        await window.zen.saveRemoteWorkspaceProfile({
          ...profile,
          // Connecting can have moved it to the server's https address.
          baseUrl: (await window.zen.getRemoteWorkspaceInfo())?.baseUrl ?? profile.baseUrl,
          vaultPath: selectedVault.root
        })
      }
      if (!vault) {
        throw new Error('Connected to the server, but no vault folder is selected there yet.')
      }
      const [remoteWorkspaceInfo] = await Promise.all([
        get().refreshWorkspaceContext(),
        get().refreshRemoteWorkspaceProfiles()
      ])
      const vaultSettings = normalizeVaultSettings(await window.zen.getVaultSettings())
      const fresh = makeLeaf()
      set({
        vault,
        workspaceMode: workspaceModeFrom(remoteWorkspaceInfo),
        remoteWorkspaceInfo,
        vaultSettings,
        notes: [],
        folders: [],
        hasAssetsDir: false,
        assetFiles: [],
        assetFilesListed: false,
        assetUndoStack: [],
        closedTabStack: [],
        workflowRunRecord: null,
        workflowTutorialStep: null,
        vaultTasks: [],
        selectedTags: [],
        view: { kind: 'folder', folder: 'inbox', subpath: '' },
        selectedPath: null,
        activeNote: null,
        activeDirty: false,
        paneLayout: fresh,
        activePaneId: fresh.id,
        noteContents: {},
        noteDirty: {},
        databases: {},
        noteSaveErrors: {},
        loadingNote: false,
        noteBackstack: [],
        noteForwardstack: [],
        pendingJumpLocation: null,
        pinnedRefPath: null,
        workspaceRestored: false
      })
      savePrefs(collectPrefs(get()))
      await openVaultWorkspace(vault)
    } catch (error) {
      await noticeApp({
        title: "Couldn't connect to the server",
        description: humanIpcError(error, 'The connection failed.')
      })
    }
  }),

  changeRemoteWorkspaceVaultPath: () => {
    if (get().workspaceMode !== 'remote') return Promise.resolve()
    return runWorkspaceTransition(async () => {
    try {
      if (get().workspaceMode !== 'remote') return
      const remoteInfo = get().remoteWorkspaceInfo
      if (!remoteInfo?.capabilities?.supportsVaultSelection) {
        throw new Error('This ZenNotes server does not allow switching vault folders from the app.')
      }

      await get().flushDirtyNotes()

      const currentVault = get().vault
      const currentProfile = get().remoteWorkspaceProfiles.find(
        (entry) => entry.id === (remoteInfo.profileId ?? null)
      )

      let nextVault: VaultInfo | null = null
      const enteredPath = await pickServerDirectoryApp(
        {
          title: 'Choose Vault Folder',
          description:
            'Choose the folder on the connected ZenNotes server that ZenNotes should use as your vault.',
          initialPath: currentVault?.root ?? currentProfile?.vaultPath ?? '',
          confirmLabel: 'Choose Folder'
        },
        async (selectedPath) => {
          nextVault = await window.zen.selectVaultPath(selectedPath.trim())
        }
      )

      if (!enteredPath || !nextVault) return
      const selectedVault: VaultInfo = nextVault

      if (currentProfile) {
        await window.zen.saveRemoteWorkspaceProfile({
          ...currentProfile,
          baseUrl: remoteInfo.baseUrl ?? currentProfile.baseUrl,
          vaultPath: selectedVault.root
        })
      }

      const [remoteWorkspaceInfo] = await Promise.all([
        get().refreshWorkspaceContext(),
        get().refreshRemoteWorkspaceProfiles()
      ])
      const vaultSettings = normalizeVaultSettings(await window.zen.getVaultSettings())
      const fresh = makeLeaf()
      set({
        vault: selectedVault,
        workspaceMode: workspaceModeFrom(remoteWorkspaceInfo),
        remoteWorkspaceInfo,
        vaultSettings,
        notes: [],
        folders: [],
        hasAssetsDir: false,
        assetFiles: [],
        assetFilesListed: false,
        assetUndoStack: [],
        closedTabStack: [],
        workflowRunRecord: null,
        workflowTutorialStep: null,
        vaultTasks: [],
        selectedTags: [],
        view: { kind: 'folder', folder: 'inbox', subpath: '' },
        selectedPath: null,
        activeNote: null,
        activeDirty: false,
        paneLayout: fresh,
        activePaneId: fresh.id,
        noteContents: {},
        noteDirty: {},
        databases: {},
        noteSaveErrors: {},
        loadingNote: false,
        noteBackstack: [],
        noteForwardstack: [],
        pendingJumpLocation: null,
        pinnedRefPath: null,
        workspaceRestored: false
      })
      savePrefs(collectPrefs(get()))
      await openVaultWorkspace(selectedVault)
    } catch (error) {
      await noticeApp({
        title: "Couldn't change the vault folder",
        description: humanIpcError(error, 'The vault folder did not change.')
      })
    }
    })
  },

  disconnectRemoteWorkspace: () => runWorkspaceTransition(disconnectRemoteWorkspaceImpl),

  saveRemoteWorkspaceProfile: async (input) => {
    const profile = await window.zen.saveRemoteWorkspaceProfile(input)
    await Promise.all([get().refreshRemoteWorkspaceProfiles(), get().refreshWorkspaceContext()])
    return profile
  },

  deleteRemoteWorkspaceProfile: (id) => runWorkspaceTransition(async () => {
    const wasRemote = get().workspaceMode === 'remote'
    await window.zen.deleteRemoteWorkspaceProfile(id)
    const [profiles] = await Promise.all([
      get().refreshRemoteWorkspaceProfiles(),
      get().refreshWorkspaceContext()
    ])
    if (wasRemote && profiles.length === 0) {
      await disconnectRemoteWorkspaceImpl()
    }
  }),

  captureLayout: () => {
    const state = get()
    const sidebarOpen = state.zenMode
      ? state.zenRestoreState?.sidebarOpen ?? state.sidebarOpen
      : state.sidebarOpen
    const noteListOpen = state.zenMode
      ? state.zenRestoreState?.noteListOpen ?? state.noteListOpen
      : state.noteListOpen
    return {
      paneLayout: state.paneLayout,
      activePaneId: state.activePaneId,
      view: state.view,
      sidebarOpen,
      noteListOpen,
      selectedTags: state.selectedTags,
      panePanels: panePanelsForSnapshot(
        state.panePanels,
        new Set(allLeaves(state.paneLayout).map((leaf) => leaf.id))
      )
    }
  },

  // Use the same edit lock and save drain as a vault switch before replacing
  // open tabs and their buffers. Only the active tabs need reading up front.
  restoreNamedLayout: (snapshot) => runWorkspaceTransition(async () => {
    const state = get()
    if (!state.vault || !state.workspaceRestored) return
    await restoreWorkspaceForVault(state.vault, snapshot)
    get().persistWorkspace()
  }),

  persistWorkspace: () => {
    const state = get()
    if (!state.vault || !state.workspaceRestored) return
    saveWorkspaceSnapshot(state.vault.root, state.captureLayout())
  },

  flushDirtyNotes: async () => {
    // Before anything is awaited: a table cell still being typed in is not in
    // its note yet, so no sweep below would see it.
    commitPendingEdits()
    // Started first and waited for last: a closing window does not wait, and the
    // notes below are written without a read.
    const lines = Object.keys(get().oneLineDrafts).length > 0 ? get().saveOneLines() : null
    while (commentOperations.size > 0)
      await Promise.all([...commentOperations.values()].flatMap(operations => [...operations]))
    while (inFlightNoteWrites.size > 0) await Promise.all([...inFlightNoteWrites])
    await Promise.all([...databaseRowActions.values()])
    await Promise.all([...folderMutations.values(), ...databaseCreations.values()])
    if ([...uncertainFolderMutations.values()].includes(get().vault))
      throw new Error('FOLDER_STATE_UNCERTAIN: Reload the vault before saving or switching')
    await Promise.all([...new Set([...databaseWriteKind.keys(), ...databaseWriteQueues.keys()])]
      .map((path) => flushDatabaseWrite(path, () => get().databases[path])))
    get().persistWorkspace()
    // Before the dirty sweep, not after: a queued task write on a note someone
    // has open lands in the buffer rather than on disk, so draining first is
    // what puts it in the set the sweep below persists.
    await drainTaskMutationQueues()
    const persistDirty = (): Promise<unknown> =>
      Promise.all(
        Object.entries(get().noteDirty).flatMap(([path, isDirty]) =>
          isDirty ? [get().persistNote(path)] : []
        )
      )
    await persistDirty()
    if (lines) {
      await lines
      // A line for a year note that is open landed in its buffer.
      await persistDirty()
    }
    const root = get().vault?.root ?? null
    if (
      Object.values(get().noteDirty).some(Boolean) ||
      Object.values(get().oneLineDrafts).some((draft) => draft.root === root)
    )
      throw new Error('Notes still have unsaved changes. Save them before leaving the vault.')
  }
  }
})

/** Drop the virtual Workflows tab from every pane that has it, mirroring
 *  `closeTasksView`. Called whenever the feature is switched off, from either
 *  Settings or an external config edit, so a disabled feature can never leave a
 *  live canvas (which can write to the vault) on screen. */
function closeWorkflowsTabsEverywhere(): void {
  const state = useStore.getState()
  for (const leaf of allLeaves(state.paneLayout)) {
    if (leaf.tabs.includes(WORKFLOWS_TAB_PATH)) {
      void state.closeTabInPane(leaf.id, WORKFLOWS_TAB_PATH)
    }
  }
  // Closing a tab records it for Reopen Closed Tab, so without this the canvas
  // is one Cmd+Shift+T away from being back. Safe to run straight after the
  // loop: a virtual tab holds no unsaved body, so every close above reached its
  // `set` synchronously.
  useStore.setState((s) => ({
    closedTabStack: s.closedTabStack.filter((entry) => !isWorkflowsTabPath(entry.path))
  }))
}

/** Drop the virtual Atlas tab from every pane, mirroring
 *  `closeWorkflowsTabsEverywhere`, whenever the feature is switched off. */
function closeAtlasTabsEverywhere(): void {
  const state = useStore.getState()
  for (const leaf of allLeaves(state.paneLayout)) {
    if (leaf.tabs.includes(ATLAS_TAB_PATH)) {
      void state.closeTabInPane(leaf.id, ATLAS_TAB_PATH)
    }
  }
  useStore.setState((s) => ({
    closedTabStack: s.closedTabStack.filter((entry) => !isAtlasTabPath(entry.path))
  }))
}

/** Drop the One line a day tab from every pane when it is switched off. */
function closeOneLineTabsEverywhere(): void {
  const state = useStore.getState()
  for (const leaf of allLeaves(state.paneLayout)) {
    if (leaf.tabs.includes(ONE_LINE_TAB_PATH)) {
      void state.closeTabInPane(leaf.id, ONE_LINE_TAB_PATH)
    }
  }
  useStore.setState((s) => ({
    closedTabStack: s.closedTabStack.filter((entry) => !isOneLineTabPath(entry.path))
  }))
}

// --- Portable config file sync (desktop) ------------------------------------

/** Apply an externally-changed portable config (synced dotfile / hand-edit)
 *  to the live store and the localStorage cache. Uses setState directly so it
 *  doesn't re-trigger a write back out to the file. */
function applyPortableConfig(next: AppConfigPortable): void {
  if (!next || typeof next !== 'object') return
  const current = collectPrefs(useStore.getState())
  const merged = normalizePrefs({ ...current, ...(next as Partial<Prefs>) })
  cachedInitialPrefs = merged
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(merged))
  } catch {
    /* ignore */
  }
  const patch: Record<string, unknown> = {}
  const mergedRecord = merged as unknown as Record<string, unknown>
  for (const key of PORTABLE_PREF_KEYS) {
    patch[key] = mergedRecord[key]
  }
  useStore.setState(patch as Partial<Store>)
  // setState bypasses the setters on purpose (no write-back to the file), so
  // the tab cleanup that setWorkflowsEnabled does has to be repeated here.
  if (!merged.workflowsEnabled) closeWorkflowsTabsEverywhere()
  if (!merged.atlasEnabled) closeAtlasTabsEverywhere()
  if (!merged.oneLineEnabled) closeOneLineTabsEverywhere()
}

let configSyncInitialized = false

/**
 * Wire up portable-config syncing. Call once on app startup (desktop only —
 * a no-op on web). Seeds the config file from current prefs on first run so
 * existing users keep their setup without reconfiguring, then subscribes to
 * external edits for live reload.
 */
export function initConfigSync(): void {
  if (configSyncInitialized) return
  const bridge = typeof window !== 'undefined' ? window.zen : undefined
  if (!bridge || typeof bridge.getConfigSync !== 'function') return
  if (!configFileEnabled) return
  configSyncInitialized = true

  // Migration for existing users: no config file yet → create one from their
  // current preferences so the dotfile starts as an exact mirror of today's
  // setup, no reconfiguration needed.
  if (!configFileHadContent && typeof bridge.setConfig === 'function') {
    try {
      const prefs = collectPrefs(useStore.getState())
      void bridge.setConfig(pickPortablePrefs(prefs as unknown as Record<string, unknown>))
    } catch {
      /* ignore */
    }
  }

  if (typeof bridge.onConfigChange === 'function') {
    try {
      bridge.onConfigChange((nextCfg) => applyPortableConfig(nextCfg))
    } catch {
      /* ignore */
    }
  }
}

function applyCustomThemes(themes: CustomTheme[]): void {
  useStore.setState({ customThemes: themes })
  // App.tsx injects the active theme's CSS in response to the state change.
  // One-time canonicalization of any legacy two-id custom selection
  // (`custom-<slug>-<mode>`) persisted by the pre-release WIP: only rewrites
  // when the stored id doesn't match a loaded theme but its stripped form does,
  // so a real theme whose slug ends in `-light`/`-dark` is left untouched.
  const { themeId, themeMode } = useStore.getState()
  if (isCustomThemeId(themeId)) {
    const slug = customThemeSlugFromId(themeId)
    if (slug && !themes.some((t) => t.slug === slug)) {
      const legacy = /^custom-(.+)-(?:light|dark)$/.exec(themeId)
      if (legacy && themes.some((t) => t.slug === legacy[1])) {
        useStore
          .getState()
          .setTheme({ id: `custom-${legacy[1]}`, family: 'custom', mode: themeMode })
      }
    }
  }
}

/** Re-scan the themes dir and apply the result. Used after an in-app change
 *  (e.g. deleting a theme) so the UI updates without waiting on the watcher. */
export function refreshCustomThemes(): void {
  const bridge = typeof window !== 'undefined' ? window.zen : undefined
  if (!bridge || typeof bridge.listCustomThemes !== 'function') return
  void bridge.listCustomThemes().then(applyCustomThemes).catch(() => {})
}

/**
 * Load user themes from the config dir, inject their CSS, and keep both in sync
 * as files change. Safe to call on web (no bridge → no-op).
 */
export function initCustomThemes(): void {
  const bridge = typeof window !== 'undefined' ? window.zen : undefined
  if (!bridge || typeof bridge.listCustomThemes !== 'function') return
  refreshCustomThemes()
  if (typeof bridge.onCustomThemesChange === 'function') {
    try {
      bridge.onCustomThemesChange(applyCustomThemes)
    } catch {
      /* ignore */
    }
  }
}

async function applyCustomCodeLanguages(languages: CustomCodeLanguage[]): Promise<void> {
  useStore.setState({ customCodeLanguages: languages })
  try {
    await customCodeLanguageRegistry.replace(languages)
  } finally {
    useStore.setState((state) => ({
      customCodeLanguagesRevision: state.customCodeLanguagesRevision + 1
    }))
  }
}

export function refreshCustomCodeLanguages(): void {
  const bridge = typeof window !== 'undefined' ? window.zen : undefined
  if (!bridge || typeof bridge.listCustomCodeLanguages !== 'function') return
  void bridge.listCustomCodeLanguages().then(applyCustomCodeLanguages).catch(() => {})
}

export function initCustomCodeLanguages(): void {
  const bridge = typeof window !== 'undefined' ? window.zen : undefined
  if (!bridge || typeof bridge.listCustomCodeLanguages !== 'function') return
  refreshCustomCodeLanguages()
  if (typeof bridge.onCustomCodeLanguagesChange === 'function') {
    try {
      bridge.onCustomCodeLanguagesChange((next) => {
        void applyCustomCodeLanguages(next)
      })
    } catch {
      /* ignore */
    }
  }
}

let themeTweaksSaveTimer: ReturnType<typeof setTimeout> | null = null
/** Debounce persistence of theme tweaks so dragging a color picker (which fires
 *  continuously) doesn't spam the config file; in-memory state still updates
 *  immediately for live preview. */
function scheduleThemeTweaksSave(): void {
  if (themeTweaksSaveTimer) clearTimeout(themeTweaksSaveTimer)
  themeTweaksSaveTimer = setTimeout(() => {
    themeTweaksSaveTimer = null
    savePrefs(collectPrefs(useStore.getState()))
  }, 250)
}

/** Keep only string→string entries (token slug → color). */
function normalizeThemeTweaks(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === 'string' && value) out[key] = value
    }
  }
  return out
}

/** Keep only string→string entries with a `.css` key (tolerant of hand edits). */
function normalizeEnabledOverrides(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (key.toLowerCase().endsWith('.css') && typeof value === 'string' && value) {
        out[key] = value
      }
    }
  }
  return out
}

function applyOverrides(overrides: Override[]): void {
  useStore.setState({ overrides })
  // App.tsx injects the enabled overrides in response to the state change.
}

/** Re-scan the overrides dir and apply the result. */
export function refreshOverrides(): void {
  const bridge = typeof window !== 'undefined' ? window.zen : undefined
  if (!bridge || typeof bridge.listOverrides !== 'function') return
  void bridge
    .listOverrides()
    .then(applyOverrides)
    .catch(() => {})
}

/**
 * Load user overrides from the config dir and keep them in sync as files change.
 * Safe to call on web (no bridge → no-op).
 */
export function initOverrides(): void {
  const bridge = typeof window !== 'undefined' ? window.zen : undefined
  if (!bridge || typeof bridge.listOverrides !== 'function') return
  refreshOverrides()
  if (typeof bridge.onOverridesChange === 'function') {
    try {
      bridge.onOverridesChange(applyOverrides)
    } catch {
      /* ignore */
    }
  }
}

useCloudSyncStatusStore.subscribe((state, previous) => {
  const nextPaths = new Set(
    (state.lastSummary?.pending_conflicts ?? []).flatMap((conflict) =>
      [conflict.path, conflict.cloud_path]
        .filter((path): path is string => Boolean(path))
        .map(cloudSyncPathKey)
    )
  )
  const restoredPath = (previous.lastSummary?.pending_conflicts ?? []).some((conflict) =>
    [conflict.path, conflict.cloud_path].some((path) =>
      path && !nextPaths.has(cloudSyncPathKey(path))
    )
  )
  // Task views always use the local note. A completed decision can replace
  // that note, so refresh even when the filesystem watcher coalesces its write.
  if (restoredPath && taskIndexWanted(useStore.getState())) {
    void useStore.getState().refreshTasks()
  }
})
