import { noteEditingSync, noteEditingLockExtension, refreshNoteEditingLock } from '../lib/note-lifecycle-lock'
/**
 * Single pane of the editor split view. Each leaf in the pane-layout
 * tree renders an `EditorPane` — owning its own CodeMirror view, tab
 * strip, breadcrumb + toolbar, preview surface, and drag-drop zones.
 *
 * The store keeps per-path note content (`noteContents`) shared across
 * all panes, so the same note open in two panes stays in sync on edit.
 */
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  type SetStateAction,
  type CSSProperties
} from 'react'
import {
  Annotation,
  Compartment,
  EditorState,
  StateEffect,
  StateField,
  Transaction,
  type Extension
} from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  tooltips
} from '@codemirror/view'
import { Vim, getCM, vim } from '@replit/codemirror-vim'
import type { AssetMeta, ImportedAsset, NoteComment, NoteFolder } from '@shared/ipc'
import { registerNoteEditor } from '../lib/note-editor-context'
import { hostOpensNotesToRead, noteEditorHostExtension } from '../lib/editor-host'
import {
  indentWithTab,
  moveLineDown,
  moveLineUp,
  redo,
  redoDepth,
  undo,
  undoDepth
} from '@codemirror/commands'
import { isImeComposing } from '../lib/ime'
import { displayRowBoundaryKeymap } from '../lib/cm-display-row'
import { scrollerClickFocus } from '../lib/cm-scroller-click-focus'
import { selectNoteText } from '../lib/cm-select-note'
import { appHistoryKeymap } from '../lib/history-keymap'
import { noteMarkdown } from '../lib/cm-markdown-language'
import { customCodeFenceHighlightExtension } from '../lib/cm-custom-code-languages'
import { markdownLinkExtension } from '../lib/cm-markdown-links'
import {
  listIndentGuides as listIndentGuidesExt,
  listIndentWidth,
  markdownListIndentPlugin
} from '../lib/cm-markdown-list-indent'
import { forwardOnCheckboxArrow } from '../lib/cm-forward-task'
import { markerHopCommands } from '../lib/cm-marker-hop'
import { isInMarkdownCode } from '../lib/cm-auto-pairs'
import { toggleCheckbox } from '../lib/cm-toggle-checkbox'
import { editorRecurrenceContext } from '../lib/cm-task-recurrence'
import { taskFieldSource } from '../lib/cm-task-field-complete'
import { dailyDueForNote } from '../lib/task-check-off'
import { completionKeymapExtension, completionNavKeymap } from '../lib/cm-completion-nav'
import { vimAwareDefaultKeymap, vimAwareMarkdownKeymap, vimAwareSearchKeymap } from '../lib/cm-vim-default-keymap'
import { isVimAwaitingArgument } from '../lib/vim-nav'
import { keyBindingsFor, vimHalfPageKeymap } from '../lib/vim-half-page-keymap'
import { scrollOff } from '../lib/cm-scrolloff'
import { followLinkTarget } from '../lib/follow-link'
import { pointerOverRange } from '../lib/cm-pointer-range'
import {
  openLinkPopoverAtCursor,
  pointerLeftWikilink,
  pointerOverWikilink,
  rangeRect
} from '../lib/link-popover-open'
import { isInsideCode } from '../lib/cm-wikilink-render'
import { isUnresolvedLinksTabPath } from '@shared/unresolved-links'
import { UnresolvedLinksView } from './UnresolvedLinksView'
import { GalleryView } from './GalleryView'
import {
  galleryFolderFromTabPath,
  galleryFolderName,
  isGalleryTabPath
} from '../lib/folder-gallery'
import { setHoveredLink } from '../lib/hovered-link'
import {
  setYankToClipboardEnabled,
  setPasteFromClipboardEnabled,
  vimClipboardPasteExtension,
} from '../lib/cm-vim-clipboard'
import { wireYankHighlight, yankHighlightExtension } from '../lib/cm-yank-highlight'
import { vimVisualHighlightExtension } from '../lib/cm-vim-visual-highlight'
import { frontmatterStyle, frontmatterTagExtension } from '../lib/cm-frontmatter'
import { codeBlockFontPlugin } from '../lib/cm-code-block-font'
import {
  orderedListRenumber,
  skipOrderedListRenumber
} from '../lib/cm-ordered-list-renumber'
import {
  syntaxHighlighting,
  HighlightStyle,
  defaultHighlightStyle
} from '@codemirror/language'
import {
  foldAtCursor,
  headingFolding,
  unfoldAtCursor
} from '../lib/cm-heading-fold'
import { tags as t } from '@lezer/highlight'
import { autocompletion } from '@codemirror/autocomplete'
import { MIN_RIGHT_PANEL_WIDTH, noteDiskRevision, useStore } from '../store'
import type { LineNumberMode, NoteCoverPlacement } from '../store'
import type { PaneEdge, PaneLeaf } from '../lib/pane-layout'
import { findLeaf, inferPaneDropEdge } from '../lib/pane-layout'
import { livePreviewPlugin } from '../lib/cm-live-preview'
import { sourceRevealExtension, sourceRevealForNewNote } from '../lib/cm-source-reveal'
import { codeBlockFlairPlugin } from '../lib/cm-code-block-flair'
import { codeLanguageDetection, detectedCodeLanguage } from '../lib/cm-code-language-detect'
import {
  codeFenceAt,
  codeFenceStartingAt,
  codeLanguagePickerItems,
  setCodeFenceLanguage
} from '../lib/code-language-menu'
import {
  ZEN_OPEN_CODE_LANGUAGE_PICKER_EVENT,
  type CodeLanguagePickerRequest
} from '../lib/code-language-request'
import { tablePlugin, tableVimEntry } from '../lib/cm-table'
import { wysiwygBlocksPlugin } from '../lib/cm-wysiwyg-blocks'
import { calloutFolding } from '../lib/cm-callout-fold'
import { hashtagExtension } from '../lib/cm-hashtags'
import { taskMetadataExtension } from '../lib/cm-task-metadata'
import { liveTemplateTokenExtension } from '../lib/cm-live-template-tokens'
import { taskRollupExtension } from '../lib/cm-task-rollup'
import { hashtagSource } from '../lib/cm-hashtag-complete'
import { frontmatterTagSource } from '../lib/cm-frontmatter-tag-complete'
import { applyHighlight, HIGHLIGHT_COLORS, highlightExtension } from '../lib/cm-highlight'
import { wikilinkRenderExtension } from '../lib/cm-wikilink-render'
import { mathRenderExtension } from '../lib/cm-math-render'
import { mermaidRenderExtension } from '../lib/cm-mermaid-render'
import {
  documentDiagramTheme,
  useDiagramTheme,
  type DiagramTheme
} from '../lib/use-diagram-theme-mode'
import { embedRenderExtension } from '../lib/cm-embed-render'
import { urlPasteMenuExtension } from '../lib/cm-url-paste-menu'
import { harperExtensions, harperRefresh } from '../lib/cm-harper'
import { harperEditorConfig, harperSeenVaultState, harperSupported } from '../lib/harper-runtime'
import { mathBlockArrowKeymap } from '../lib/cm-math-nav'
import { slashCommandSource, slashCommandRender } from '../lib/cm-slash-commands'
import { calloutTypeSource } from '../lib/cm-callouts'
import { dateShortcutSource } from '../lib/cm-date-shortcuts'
import { latexCommandSource } from '../lib/cm-latex-completions'
import { typstCommandSource } from '../lib/cm-typst-completions'
import {
  wikilinkSource,
  wikilinkHeadingSource,
  wikilinkBlockSource,
  atNoteSource
} from '../lib/cm-wikilinks'
import { linkRangeAtCursor, markdownLinkAt } from '../lib/internal-links'
import { copyableLink, copyableLinkAt, linkMenuItems, type CopyableLink } from '../lib/link-copy'
import { setBlockType, toggleWrap, wrapLink } from '../lib/cm-format'
import { shouldShowSelectionToolbar } from '../lib/cm-selection-toolbar'
import { editorCursorPosition } from '../lib/editor-cursor-position'
import { editorSelectionWords } from '../lib/editor-selection-words'
import { EditorSelectionToolbar } from './EditorSelectionToolbar'
import { CloudConflictNoteBanner } from './CloudConflictNoteBanner'
import { createPortal } from 'react-dom'
import { readNoteCover } from '@shared/note-cover'
import {
  editorShowsNoteCover,
  noteCoverExtension,
  pinnedNoteCoverExtension,
  type NoteCoverSlotSink
} from '../lib/cm-note-cover'
import { coverFoldExtension } from '../lib/cm-cover-fold'
import { NoteCover } from './NoteCover'
import {
  AgentEditNoteBanner,
  AgentReviewBar,
  REVIEW_AGENT_EDITS_EVENT,
  useAgentEditReview
} from './AgentEditReview'
import { appMarkdownSnippetExtension } from '../lib/markdown-snippets-config'
import { LazyDiagramTabView, LazyPreview as Preview } from './LazyPreview'
import { ConnectionsPanel } from './ConnectionsPanel'
import { OutlinePanel } from './OutlinePanel'
import { CalendarPanel } from './CalendarPanel'
import { TimelinePanel } from './TimelinePanel'
import { selectTypstPreambleFor } from '../lib/typst-preamble-select'
import { CommentsPanel, type CommentDraft } from './CommentsPanel'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { promptApp } from '../lib/prompt-requests'
import { PublishedNoteButton } from './PublishedNoteButton'
import { TasksView } from './TasksView'
import { DatabaseView } from './DatabaseView'
import { LazyExcalidrawView } from './LazyExcalidrawView'
import { ObsidianExcalidrawPrompt } from './ObsidianExcalidrawPrompt'
import { HomeView } from './HomeView'
import {
  isExcalidrawPath,
  isObsidianExcalidrawMarkdown,
  isObsidianExcalidrawPath
} from '@shared/excalidraw'
import { TagView } from './TagView'
import { HelpView } from './HelpView'
import { ArchiveView } from './ArchiveView'
import { TrashView } from './TrashView'
import { AssetsView } from './AssetsView'
import { QuickNotesView } from './QuickNotesView'
import type { MathRenderer, NoteToolbarButton } from '@shared/app-config'
import { isTasksTabPath } from '@shared/tasks'
import { isWorkflowsTabPath } from '@shared/workflows-view'
import { isAtlasTabPath } from '@shared/atlas-view'
import { isOneLineTabPath, oneLineName } from '@shared/one-line'
import { LazyWorkflowsView } from './LazyWorkflowsView'
import { LazyAtlasView } from './LazyAtlasView'
import { LazyOneLineView } from './LazyOneLineView'
import { isDatabaseTabPath, databaseTitleFromTab, databaseTabPath, isDatabaseCsvPath } from '@shared/databases'
import { isTagsTabPath } from '@shared/tags'
import { isHelpTabPath } from '@shared/help'
import { isArchiveTabPath } from '@shared/archive'
import { isTrashTabPath } from '@shared/trash'
import { isAssetsViewTabPath } from '@shared/assets-view'
import { isQuickNotesTabPath } from '@shared/quick-notes'
import {
  hasZenAssetItem,
  hasZenItem,
  readDragPayload,
  setDragPayload,
  type DragPayload
} from '../lib/dnd'
import {
  getImageBlockDropPlacement,
  hasImageBlockDragPayload,
  moveImageBlockInEditor,
  readImageBlockDragPayload
} from '../lib/image-block-dnd'
import { useSettledMarkdown } from '../lib/use-rendered-markdown'
import {
  isEditorReadyForContent,
  shouldDeferEditorHydration,
  type EditorHydrationState
} from '../lib/editor-hydration'
import { recordRendererPerf } from '../lib/perf'
import {
  forgetTabScroll,
  rememberTabScroll,
  recallTabScroll,
  type TabScrollPosition
} from '../lib/tab-scroll-memory'
import { activeOutlineLineForCursor, parseOutline } from '../lib/outline'
import {
  editorLandingTopMargin,
  findRenderedHeadingForOutlineLine,
  nextOutlinePreviewSyncLockUntil,
  outlineHeadingTextOffset,
  planPreviewJump,
  previewScrollTopForHeading,
  previewShowsNote,
  previewShowsSourceLine,
  previewVisibleSourceLines,
  scrollTopForElementRelativeTop,
  shouldSyncPreviewFromEditorViewport,
  type PreviewEditRequest
} from '../lib/preview-outline-jump'
import {
  mapSplitScrollTop,
  SPLIT_SCROLL_LEAD_MS,
  splitScrollAnchors,
  splitScrollEchoes,
  type SplitScrollAnchor,
  type SplitScrollLead,
  type SplitScrollPane
} from '../lib/split-scroll-sync'
import {
  ArchiveIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  CalendarIcon,
  TableIcon,
  TimelineIcon,
  CheckSquareIcon,
  CloseIcon,
  PaperclipIcon,
  LinkIcon,
  GalleryIcon,
  DocumentIcon,
  FileDownIcon,
  FeedbackIcon,
  HighlighterIcon,
  ListTreeIcon,
  PanelLeftIcon,
  PanelRightIcon,
  MoreIcon,
  PinIcon,
  PlusIcon,
  TagIcon,
  TrashIcon,
  OneLineIcon,
  WorkflowIcon,
  ZapIcon
} from './icons'
import { focusEditorNormalMode } from '../lib/editor-focus'
import { reflowParagraph } from '../lib/cm-reflow'
import { isTouchPrimaryDevice, vimImeGuard } from '../lib/cm-vim-ime-guard'
import {
  getSystemFolderLabel,
  resolveSystemFolderLabels
} from '../lib/system-folder-labels'
import {
  classifyDateNote,
  isPrimaryNotesAtRoot,
  noteFolderLabel,
  noteFolderSubpath,
  normalizeVaultSettings
} from '../lib/vault-layout'
import { openQuickFolderWithoutRow } from '../lib/sidebar-focus'
import {
  dragHasAttachmentFile,
  droppedPathsFromTransfer,
  formatImportedAssetsForInsertion,
  hasDroppedFiles,
  importedAssetForExistingVaultAsset
} from '../lib/editor-drops'
import {
  editorImagePaste,
  pasteImageFilesIntoEditor,
  pastedNoteImagesFromClipboard,
  pastedImageInputFromFile,
  readSystemClipboardForNote
} from '../lib/editor-paste-images'
import {
  paneModeForPath,
  ZEN_SET_PANE_MODE_EVENT,
  type PaneMode,
  type PaneModesByPath
} from '../lib/pane-mode'
import { resolveCommentAnchor, selectionToCommentAnchor } from '../lib/comments'
import {
  ZEN_OPEN_EDITOR_CONTEXT_MENU_EVENT,
  editorOpensKeyboardContextMenu
} from '../lib/keyboard-context-menu'
import {
  calloutRefusalMessage,
  editorCalloutTarget,
  removeCalloutIn,
  setCalloutType,
  ZEN_OPEN_CALLOUT_MENU_EVENT,
  type CalloutRange
} from '../lib/callout-menu'
import {
  calloutMenuEntries,
  calloutTypeChoices,
  type CalloutTarget
} from '../lib/callout-transform'
import { useToastStore } from '../lib/toast'
import { armMiddleClickPasteGuard } from '../lib/middle-click-paste-guard'
import { isWorkspaceVirtualTabPath } from '../lib/workspace-tabs'
import { sidebarRestoreSlot } from '../lib/sidebar-restore'
import {
  followPathRewritesInNoteUndoHistories,
  noteUndoHistoryFor,
  noteUndoHistoryKey,
  setAsideNoteUndoHistory
} from '../lib/note-undo-history'
import {
  changesFolds,
  followPathRewritesInNoteFolds,
  noteFoldsKey,
  recallNoteFolds,
  rememberFoldsOf,
  restoreNoteFolds
} from '../lib/note-folds'
import { noteUndoHistoryFromFile, serializeNoteUndoHistory } from '../lib/note-undo-file'
import { latestPathRewriteSeq, pathAfterRewrites } from '../lib/path-rewrites'
import { commitPendingEdits } from '../lib/pending-edits'
import { minimalTextChange } from '../lib/minimal-text-change'
import { isDiskChange, resetUndoHistory } from '../lib/editor-disk-sync'
import {
  MIN_NOTE_WIDTH,
  MIN_SPLIT_NOTE_WIDTH,
  bumpSidePanel,
  fitSidePanels,
  type SidePanelFit,
  syncSidePanelRecency,
  type SidePanelId
} from '../lib/side-panel-fit'
import { TuckedPanelsRail } from './TuckedPanelsRail'
import { CompactSyncStatus } from './StatusBar'
import { resumeNoteTools } from '../lib/note-tools-keys'
import { focusPanel } from '../lib/pane-nav'
import { IconBtn } from './IconBtn'
import { SIDE_PANEL_META, SidePanelColumn } from './SidePanelColumn'
import { SIDE_PANEL_IDS, panelsToClose, sideColumns, sideTabs } from '../lib/side-panel-tabs'
import {
  CALENDAR_PANEL_CLOSED,
  calendarPanelOnNote,
  calendarPanelOnToggle,
  type CalendarPanelState
} from '../lib/calendar-panel-auto'
import { usePanePanels } from '../lib/use-pane-panels'
import {
  assetPathFromTab,
  assetTitleFromPath,
  isAssetTabPath
} from '../lib/asset-tabs'
import { useAssetTabLocations } from '../lib/asset-tab-location'
import { copyPdfLocationLink, flashPdfFrameOnce, nextPdfFrameName, PDF_FRAME_ATTR } from '../lib/pdf-location-link'
import {
  diagramFromTabPath,
  diagramTitleFromTabPath,
  isDiagramTabPath
} from '../lib/diagram-tabs'
import { classifyLocalAssetHref } from '../lib/local-assets'
import { canShowPdfInline } from '../lib/pdf-inline'
import { PdfOpenElsewhere } from './PdfOpenElsewhere'
import {
  formatKeyToken,
  getKeymapBinding,
  getKeymapDisplay,
  isMacPlatform,
  getLeaderChordDisplay,
  labelWithShortcut,
  type KeymapId,
  type KeymapOverrides
} from '../lib/keymaps'
import { isTabStripOverflowing } from '../lib/tab-strip-overflow'
import { editorTabSize } from '../lib/editor-tab-size'
import { cursorDrawSelection } from '../lib/cm-cursor-blink'
import { isPaneOnTopEdge } from '../lib/window-chrome'
import { isPaneInTopCorner, paneControlsSlot } from '../lib/interface-style'
import {
  useChromeCarriesWindowDrag,
  useMinimalInterface,
  usePaneWindowInsets
} from '../lib/use-interface-style'
import { NoteStatsLabel } from './NoteStatsLabel'

const MODE_OPTIONS: Array<{
  mode: PaneMode
  label: string
  tooltipLabel: string
  keymapId: KeymapId
}> = [
  { mode: 'edit', label: 'Edit', tooltipLabel: 'Editor mode', keymapId: 'global.modeEdit' },
  { mode: 'split', label: 'Split', tooltipLabel: 'Split mode', keymapId: 'global.modeSplit' },
  {
    mode: 'preview',
    label: 'Preview',
    tooltipLabel: 'Preview mode',
    keymapId: 'global.modePreview'
  }
]

const LARGE_DOC_LIVE_PREVIEW_DEFER_CHARS = 120_000
const LARGE_DOC_LIVE_PREVIEW_DEFER_MS = 3_000
const LARGE_DOC_EDITOR_HYDRATE_DELAY_MS = 180

// The editor keymap depends on Vim mode: in Vim mode the macOS emacs-style
// chords are stripped from `defaultKeymap` so Vim's `<C-d>` & co. work (see
// cm-vim-default-keymap). Built behind a compartment and reconfigured on Vim
// toggle or keymap-override changes.
// Straight quotes join the hop's markers exactly where they auto-pair: with the
// prose setting on, or inside code, where auto-pair always closes them (#685).
const markerHop = markerHopCommands({
  quotesAreMarkers: (state, pos) =>
    useStore.getState().autoPairQuotesInProse || isInMarkdownCode(state, pos)
})

/** Something in a tab with a click of its own: close, unpin, the title being edited. */
function isTabControl(target: EventTarget): boolean {
  return target instanceof Element && target.closest('button:not([data-tab-name]), input') !== null
}

function buildEditorKeymap(vimMode: boolean, overrides: KeymapOverrides): Extension {
  return keymap.of([
    // Home/End on the display row the user can see. Listed before
    // defaultKeymap, whose versions hit-test an x coordinate at the editor's
    // edge and misland on wrapped lines under fractional display scaling
    // (#591, the same resolution #575 removed from `$`).
    ...displayRowBoundaryKeymap,
    // Note search's non-Vim shortcut has to win over the find bar's Mod-f in
    // here, but it is the user's binding: unbound or moved under Settings →
    // Keymap, Mod+F falls through to the find bar instead of still opening
    // note search. (#860)
    ...keyBindingsFor(getKeymapBinding(overrides, 'global.searchNotesNonVim'), () => {
      const state = useStore.getState()
      if (state.vimMode) return false
      state.setSearchOpen(true)
      return true
    }),
    // Move the current line (or selection) up/down — reorders the markdown so
    // it persists in the file. Listed before defaultKeymap so the configured
    // binding wins; works in Vim normal/insert and non-Vim alike.
    ...keyBindingsFor(getKeymapBinding(overrides, 'editor.moveLineUp'), moveLineUp),
    ...keyBindingsFor(getKeymapBinding(overrides, 'editor.moveLineDown'), moveLineDown),
    // Obsidian-style checkbox toggle: line -> `- [ ]` -> `[x]` and back.
    // Mode-agnostic like the line moves.
    ...keyBindingsFor(getKeymapBinding(overrides, 'editor.toggleCheckbox'), toggleCheckbox),
    // Join a hard-wrapped paragraph back into one line so the pane wraps it
    // (#676). Mode-agnostic like the line moves; Vim mode also has `gq`.
    ...keyBindingsFor(getKeymapBinding(overrides, 'editor.reflowParagraph'), reflowParagraph),
    // The note a [[wikilink]] names, in the link popover, keyboard inside.
    // Mode-agnostic; Vim mode also has it as `K`.
    ...keyBindingsFor(getKeymapBinding(overrides, 'editor.linkPopover'), openLinkPopoverAtCursor),
    // Step across inline markers, so a formatted word can be finished without
    // reaching for the arrow keys. Mode-agnostic like the line moves. (#490)
    ...keyBindingsFor(getKeymapBinding(overrides, 'editor.hopMarkerForward'), markerHop.forward),
    ...keyBindingsFor(getKeymapBinding(overrides, 'editor.hopMarkerBackward'), markerHop.backward),
    ...keyBindingsFor(getKeymapBinding(overrides, 'editor.foldHeading'), foldAtCursor),
    ...keyBindingsFor(getKeymapBinding(overrides, 'editor.unfoldHeading'), unfoldAtCursor),
    // Inline-format shortcuts (bold/italic/code/strike/highlight/math/link). In
    // Vim mode VimNav owns these (its window handler also resolves the Ctrl+I
    // jumplist collision on Linux); in non-Vim mode that handler is disabled, so
    // bind them here — the mode-agnostic keymap — so they work in both modes as
    // the docs promise. Matches the Quick Capture window's bindings. (#416)
    ...(vimMode
      ? []
      : [
          { key: 'Mod-b', run: (v: EditorView): boolean => toggleWrap(v, '**') },
          { key: 'Mod-i', run: (v: EditorView): boolean => toggleWrap(v, '*') },
          { key: 'Mod-e', run: (v: EditorView): boolean => toggleWrap(v, '`') },
          { key: 'Shift-Mod-s', run: (v: EditorView): boolean => toggleWrap(v, '~~') },
          { key: 'Shift-Mod-h', run: (v: EditorView): boolean => toggleWrap(v, '==') },
          { key: 'Shift-Mod-m', run: (v: EditorView): boolean => toggleWrap(v, '$') },
          { key: 'Mod-k', run: (v: EditorView): boolean => wrapLink(v) }
        ]),
    ...vimHalfPageKeymap(vimMode, overrides),
    // Step arrows into rendered $$…$$ blocks (insert mode + non-Vim); Vim's
    // j/k get the same treatment inside the display-line motion.
    ...mathBlockArrowKeymap,
    indentWithTab,
    ...vimAwareDefaultKeymap(vimMode),
    ...appHistoryKeymap,
    ...vimAwareSearchKeymap(vimMode)
  ])
}

function markdownEditingExtensions(showHeadingLevelLabels = false): Extension[] {
  return [
    noteMarkdown(),
    customCodeFenceHighlightExtension,
    markdownLinkExtension,
    vimAwareMarkdownKeymap,
    markdownListIndentPlugin,
    frontmatterTagExtension,
    orderedListRenumber,
    forwardOnCheckboxArrow,
    headingFolding({ showLevelLabels: showHeadingLevelLabels }),
    codeBlockFontPlugin
  ]
}

/** The editor's part of the note cover: the slot it is drawn in when it
 *  scrolls with the text, and in any placement that draws it, the notice
 *  that lets the cover's frontmatter fold (cm-cover-fold.ts). */
function noteCoverEditorExtension(placement: NoteCoverPlacement, sink: NoteCoverSlotSink): Extension {
  if (placement === 'scroll') return noteCoverExtension(sink)
  return placement === 'pinned' ? pinnedNoteCoverExtension : []
}

function markdownSyntaxHighlightExtensions(): Extension[] {
  return [
    syntaxHighlighting(paperHighlight),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true })
  ]
}

/**
 * Live-preview ("WYSIWYG") rendering bundle: the base marker-hiding/inline
 * plugin plus block-level renderers — tables, blockquote bars, list
 * bullets, horizontal rules, fenced-code cards, hashtag chips, and
 * wikilink rendering. Loaded by the livePreview compartment (gated by the
 * `livePreview` setting); cleared to `[]` when off.
 *
 * Ported from the WYSIWYG work in PR #185 (author: songgnqing). That PR's
 * frontmatter-properties panel is intentionally excluded — it depends on
 * the PR's breaking database restructure.
 */
function wysiwygExtensions(
  renderTables: boolean,
  mathRenderer: MathRenderer,
  typstPreamble: string,
  diagramTheme: DiagramTheme,
  detectCodeLanguages: boolean
): Extension[] {
  return [
    livePreviewPlugin,
    // Frontmatter renders as compact properties only while Live Preview is
    // on; with it off the block reads as plain --- markdown. (#616)
    frontmatterStyle,
    // A cover's frontmatter lines fold to one line in that card.
    coverFoldExtension,
    codeBlockFlairPlugin,
    // An unlabeled code block is highlighted with a guess its label owns up
    // to ("python · detected"), so the two load together (#1014).
    ...(detectCodeLanguages ? [codeLanguageDetection()] : []),
    // Table widgets are gated on a setting — off keeps tables as plain editable
    // markdown for full keyboard/Vim editing (#232).
    ...(renderTables ? [tablePlugin, tableVimEntry] : []),
    wysiwygBlocksPlugin,
    // Collapsed callouts (`> [!type]-`) start folded when a note opens (#853).
    calloutFolding(),
    ...hashtagExtension,
    ...taskMetadataExtension,
    ...taskRollupExtension,
    // `{{modified_date}}` and friends read as the note's last-saved time (#784).
    ...liveTemplateTokenExtension,
    ...highlightExtension,
    ...wikilinkRenderExtension,
    mathRenderExtension(mathRenderer, typstPreamble),
    // Diagrams bake their colours in, so the palette rides along and a theme
    // switch redraws them (#530).
    mermaidRenderExtension(diagramTheme.mode, diagramTheme.key),
    embedRenderExtension,
    urlPasteMenuExtension
  ]
}

const paperHighlight = HighlightStyle.define([
  // Markdown-level tokens
  { tag: t.heading1, class: 'tok-heading1' },
  { tag: t.heading2, class: 'tok-heading2' },
  { tag: t.heading3, class: 'tok-heading3' },
  { tag: t.heading4, class: 'tok-heading4' },
  { tag: t.heading5, class: 'tok-heading5' },
  { tag: t.heading6, class: 'tok-heading6' },
  { tag: t.emphasis, class: 'tok-emphasis' },
  { tag: t.strong, class: 'tok-strong' },
  { tag: t.strikethrough, class: 'tok-strikethrough' },
  { tag: t.url, class: 'tok-url' },
  { tag: t.monospace, class: 'tok-monospace' },
  { tag: t.quote, class: 'tok-quote' },
  { tag: t.list, class: 'tok-list' },
  { tag: t.meta, class: 'tok-meta' },
  // Code-syntax tokens (JS/TS/Python/Go/…) inside fenced blocks.
  // Keep this roster broad so minority grammars (Python module/builtin
  // keywords, Go package names, Rust lifetimes) don't fall back to an
  // unstyled default.
  { tag: t.keyword, class: 'tok-keyword' },
  { tag: t.controlKeyword, class: 'tok-keyword' },
  { tag: t.definitionKeyword, class: 'tok-keyword' },
  { tag: t.moduleKeyword, class: 'tok-keyword' },
  { tag: t.modifier, class: 'tok-keyword' },
  { tag: t.operatorKeyword, class: 'tok-keyword' },
  { tag: t.string, class: 'tok-string' },
  { tag: t.special(t.string), class: 'tok-string' },
  { tag: t.regexp, class: 'tok-string' },
  { tag: t.character, class: 'tok-string' },
  { tag: t.escape, class: 'tok-string' },
  { tag: t.comment, class: 'tok-comment' },
  { tag: t.lineComment, class: 'tok-comment' },
  { tag: t.blockComment, class: 'tok-comment' },
  { tag: t.docComment, class: 'tok-comment' },
  { tag: t.number, class: 'tok-number' },
  { tag: t.integer, class: 'tok-number' },
  { tag: t.float, class: 'tok-number' },
  { tag: t.bool, class: 'tok-atom' },
  { tag: t.atom, class: 'tok-atom' },
  { tag: t.null, class: 'tok-atom' },
  { tag: t.self, class: 'tok-atom' },
  { tag: t.special(t.variableName), class: 'tok-atom' },
  { tag: t.operator, class: 'tok-operator' },
  { tag: t.logicOperator, class: 'tok-operator' },
  { tag: t.arithmeticOperator, class: 'tok-operator' },
  { tag: t.bitwiseOperator, class: 'tok-operator' },
  { tag: t.compareOperator, class: 'tok-operator' },
  { tag: t.updateOperator, class: 'tok-operator' },
  { tag: t.definitionOperator, class: 'tok-operator' },
  { tag: t.typeOperator, class: 'tok-operator' },
  { tag: t.controlOperator, class: 'tok-keyword' },
  { tag: t.typeName, class: 'tok-type' },
  { tag: t.className, class: 'tok-type' },
  { tag: t.namespace, class: 'tok-type' },
  { tag: t.standard(t.variableName), class: 'tok-type' },
  { tag: t.function(t.variableName), class: 'tok-function' },
  { tag: t.function(t.definition(t.variableName)), class: 'tok-function' },
  { tag: t.function(t.propertyName), class: 'tok-function' },
  { tag: t.definition(t.variableName), class: 'tok-variable-def' },
  { tag: t.definition(t.propertyName), class: 'tok-variable-def' },
  { tag: t.variableName, class: 'tok-variable' },
  { tag: t.propertyName, class: 'tok-property' },
  { tag: t.labelName, class: 'tok-label' },
  { tag: t.punctuation, class: 'tok-punct' },
  { tag: t.separator, class: 'tok-punct' },
  { tag: t.bracket, class: 'tok-bracket' },
  { tag: t.paren, class: 'tok-bracket' },
  { tag: t.brace, class: 'tok-bracket' },
  { tag: t.squareBracket, class: 'tok-bracket' },
  { tag: t.angleBracket, class: 'tok-bracket' },
  { tag: t.tagName, class: 'tok-tag' },
  { tag: t.attributeName, class: 'tok-attr' },
  { tag: t.attributeValue, class: 'tok-string' },
  { tag: t.annotation, class: 'tok-meta-code' },
  { tag: t.processingInstruction, class: 'tok-meta-code' },
  { tag: t.invalid, class: 'tok-invalid' }
])

/** Annotation marking programmatic doc replacements (external sync / note
 *  switch) so the update listener skips the save schedule. */
const programmatic = Annotation.define<boolean>()
const OUTLINE_JUMP_TOP_MARGIN = 24
/** The code block language picker's width (ContextMenu's `w-72`), to line its
 *  right edge up with the label's. */
const CODE_LANGUAGE_PICKER_WIDTH = 288
const OUTLINE_JUMP_SCROLL_SYNC_LOCK_MS = 450
const OUTLINE_JUMP_SCROLL_SYNC_SETTLE_MS = 120
const TASK_JUMP_HIGHLIGHT_MS = 1400

/**
 * Where the editor lands when a pane leaves Preview. (#822)
 *
 * - `reading-position`: the default. The caret stays put while its line is
 *   still on screen in the reading view; once the reader has scrolled away
 *   from it, the editor opens on the block at the top of what they were
 *   reading instead of snapping back to a caret they left screens ago.
 * - `caller`: the caller places the caret itself (a comment jump, a task
 *   jump), so the reading position must not override it.
 * - a line: a block the reader pointed at, with the viewport offset that keeps
 *   it at the same height on screen.
 */
type EditorLanding =
  | 'reading-position'
  | 'caller'
  | { line: number; topMargin: number }

interface PendingEditorLanding {
  path: string
  line: number
  topMargin: number
}

function landEditorOnLine(view: EditorView, line: number, topMargin: number): void {
  const safeLine = Math.min(Math.max(1, line), view.state.doc.lines)
  const targetLine = view.state.doc.line(safeLine)
  // Focus before moving the selection. CodeMirror mirrors a new selection
  // into the DOM only while it owns focus; dispatched into an unfocused
  // editor, the DOM selection stays parked where the last click left it
  // (inside the editor that Preview had hidden), and the observer's next
  // flush reads that stale caret back as a user selection, snapping the
  // cursor to the old line a frame before the deferred focus arrives.
  if (!view.hasFocus) view.focus()
  view.dispatch({
    selection: { anchor: targetLine.from + outlineHeadingTextOffset(targetLine.text) },
    effects: EditorView.scrollIntoView(targetLine.from, { y: 'start', yMargin: topMargin })
  })
}

// Where each top-level block of the note starts, as a scroll position in the
// editor and in the split preview. Only the article's own children count: a
// nested element stamped with some other note's lines (an embed) would put an
// anchor in the wrong place.
function splitScrollAnchorsFor(view: EditorView, previewEl: HTMLElement): SplitScrollAnchor[] {
  const editorEl = view.scrollDOM
  const doc = view.state.doc
  // The document starts below the scroller's top padding.
  const editorOffset = view.documentTop - editorEl.getBoundingClientRect().top + editorEl.scrollTop
  const previewOffset = previewEl.scrollTop - previewEl.getBoundingClientRect().top
  const blocks: SplitScrollAnchor[] = []
  for (const el of previewEl.querySelectorAll<HTMLElement>('[data-preview-content] > [data-source-line]')) {
    const line = Number(el.dataset.sourceLine)
    if (!Number.isInteger(line) || line < 1 || line > doc.lines) continue
    blocks.push({
      editor: view.lineBlockAt(doc.line(line).from).top + editorOffset,
      preview: el.getBoundingClientRect().top + previewOffset
    })
  }
  return splitScrollAnchors(
    blocks,
    editorEl.scrollHeight - editorEl.clientHeight,
    previewEl.scrollHeight - previewEl.clientHeight
  )
}

const EMPTY_COMMENTS: NoteComment[] = []
const taskJumpHighlightEffect = StateEffect.define<number | null>()
const taskJumpHighlightDecoration = Decoration.line({ class: 'cm-task-jump-highlight' })
const commentDecorationEffect = StateEffect.define<{
  comments: NoteComment[]
  activeId: string | null
}>()

function buildCommentDecorations(
  comments: NoteComment[],
  activeId: string | null,
  doc: string
): DecorationSet {
  const lineMarkerCounts = new Map<number, number>()
  const decoratedLines = new Set<number>()
  // Top-level comments only: a reply shares its thread's anchor (#738), so
  // drawing it too would double every marker and highlight.
  const ranges = comments
    .filter((comment) => comment.resolvedAt == null && !comment.parentId)
    .flatMap((comment) => {
      const anchor = resolveCommentAnchor(comment, doc)
      if (anchor.to <= anchor.from) return []
      const active = activeId === comment.id
      const lineFrom = doc.lastIndexOf('\n', Math.max(0, anchor.from - 1)) + 1
      const nextNewline = doc.indexOf('\n', lineFrom)
      const lineEnd = nextNewline === -1 ? doc.length : nextNewline
      const markerIndex = lineMarkerCounts.get(lineFrom) ?? 0
      lineMarkerCounts.set(lineFrom, markerIndex + 1)
      const ranges = [
        Decoration.widget({
          widget: new CommentMarkerWidget(comment.id, active, markerIndex),
          side: 1
        }).range(lineEnd)
      ]
      if (!decoratedLines.has(lineFrom)) {
        decoratedLines.add(lineFrom)
        ranges.unshift(Decoration.line({ class: 'cm-comment-line' }).range(lineFrom))
      }
      if (active) {
        ranges.unshift(
          Decoration.mark({ class: 'cm-comment-anchor-active', inclusiveStart: true }).range(anchor.from, anchor.to)
        )
      }
      return ranges
    })
  return Decoration.set(ranges, true)
}

class CommentMarkerWidget extends WidgetType {
  constructor(
    private readonly commentId: string,
    private readonly active: boolean,
    private readonly markerIndex: number
  ) {
    super()
  }

  eq(other: CommentMarkerWidget): boolean {
    return (
      other.commentId === this.commentId &&
      other.active === this.active &&
      other.markerIndex === this.markerIndex
    )
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('span')
    wrap.className = 'cm-comment-marker-wrap'
    wrap.style.setProperty('--z-comment-marker-offset', `${this.markerIndex * 26}px`)
    const button = document.createElement('button')
    button.type = 'button'
    button.className = this.active
      ? 'cm-comment-marker cm-comment-marker-active'
      : 'cm-comment-marker'
    button.dataset.commentId = this.commentId
    button.title = 'Open comment'
    button.tabIndex = -1
    button.setAttribute('aria-label', 'Open comment')

    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    icon.setAttribute('viewBox', '0 0 24 24')
    icon.setAttribute('width', '14')
    icon.setAttribute('height', '14')
    icon.setAttribute('fill', 'none')
    icon.setAttribute('stroke', 'currentColor')
    icon.setAttribute('stroke-width', '1.8')
    icon.setAttribute('stroke-linecap', 'round')
    icon.setAttribute('stroke-linejoin', 'round')
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', 'M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z')
    icon.appendChild(path)
    button.appendChild(icon)
    wrap.appendChild(button)
    return wrap
  }

  ignoreEvent(): boolean {
    return false
  }
}

const commentDecorationField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes)
    for (const effect of tr.effects) {
      if (!effect.is(commentDecorationEffect)) continue
      next = buildCommentDecorations(
        effect.value.comments,
        effect.value.activeId,
        tr.state.doc.toString()
      )
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field)
})
const taskJumpHighlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes)
    for (const effect of tr.effects) {
      if (!effect.is(taskJumpHighlightEffect)) continue
      if (effect.value == null) {
        next = Decoration.none
        continue
      }
      const pos = Math.max(0, Math.min(tr.state.doc.length, effect.value))
      next = Decoration.set([taskJumpHighlightDecoration.range(tr.state.doc.lineAt(pos).from)])
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field)
})

function lineNumberExtension(mode: LineNumberMode): Extension {
  if (mode === 'off') return []
  return [
    lineNumbers({
      formatNumber: (lineNo, state) => {
        if (mode === 'absolute') return String(lineNo)
        const activeLine = state.doc.lineAt(state.selection.main.head).number
        return lineNo === activeLine ? String(lineNo) : String(Math.abs(lineNo - activeLine))
      }
    }),
    highlightActiveLineGutter()
  ]
}

type TabDropIndicator = { path: string; position: 'before' | 'after' } | null
type SelectionCommentAction = { x: number; y: number } | null
// The selection bubble toolbar is centered over the selection (translateX -50%),
// so we only need a rough half-width to keep it on screen.
const SELECTION_TOOLBAR_HALF_WIDTH = 140
const SELECTION_TOOLBAR_HEIGHT = 112

function clampViewport(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function selectionEdgeCoords(view: EditorView): {
  left: number
  right: number
  top: number
  bottom: number
} | null {
  const sel = view.state.selection.main
  const head = sel.head
  const forward = head >= sel.anchor
  return (
    view.coordsAtPos(head, forward ? -1 : 1) ??
    view.coordsAtPos(sel.to, -1) ??
    view.coordsAtPos(sel.from, 1)
  )
}

function getSelectionCommentAction(view: EditorView): SelectionCommentAction {
  if (!shouldShowSelectionToolbar(view, useStore.getState().vimMode)) return null
  const sel = view.state.selection.main
  const active = document.activeElement
  // Keep the toolbar up while the editor holds the selection OR while the user
  // has tabbed into the toolbar itself (keyboard navigation).
  const inToolbar = active instanceof Element && active.closest('[data-selection-toolbar]') != null
  const hasFocus =
    view.hasFocus || (active instanceof Node && view.dom.contains(active)) || inToolbar
  if (sel.empty || !hasFocus) return null
  const start = view.coordsAtPos(sel.from, 1)
  const end = view.coordsAtPos(sel.to, -1)
  if (!start || !end) return null
  // Center the bubble horizontally over the selection; sit it just above the
  // top of the selection, flipping below when there isn't room.
  const centerX = (Math.min(start.left, end.left) + Math.max(start.right, end.right)) / 2
  const gap = 8
  const above = Math.min(start.top, end.top) - SELECTION_TOOLBAR_HEIGHT - gap
  const below = Math.max(start.bottom, end.bottom) + gap
  const y = above < 8 ? below : above
  return {
    x: clampViewport(
      centerX,
      SELECTION_TOOLBAR_HALF_WIDTH + 8,
      window.innerWidth - SELECTION_TOOLBAR_HALF_WIDTH - 8
    ),
    y: clampViewport(y, 8, window.innerHeight - SELECTION_TOOLBAR_HEIGHT - 8)
  }
}

function getEditorContextMenuPosition(view: EditorView): { x: number; y: number } {
  const sel = view.state.selection.main
  const coords = sel.empty
    ? view.coordsAtPos(sel.head, 1)
    : selectionEdgeCoords(view)
  const editorRect = view.dom.getBoundingClientRect()
  return {
    x: clampViewport((coords?.right ?? coords?.left ?? editorRect.left + 28) + 8, 8, window.innerWidth - 12),
    y: clampViewport((coords?.bottom ?? editorRect.top + 32) + 6, 8, window.innerHeight - 12)
  }
}

/**
 * What a right-click's callout items act on (#1016): the selection, when the
 * click landed inside it, or else the block under the pointer, so a click on
 * a rendered callout in Live Preview means that callout wherever the caret
 * is. A menu opened from the keyboard has no pointer and takes the selection.
 */
function calloutRangeForMenu(
  view: EditorView,
  selection: CalloutRange,
  pointer: { x: number; y: number } | null
): CalloutRange {
  if (!pointer) return selection
  const pos = view.posAtCoords(pointer, false)
  if (selection.from < selection.to && pos >= selection.from && pos <= selection.to) {
    return { from: selection.from, to: selection.to }
  }
  return { from: pos, to: pos }
}

/**
 * Follow a link target extracted from the editor (Cmd/Ctrl-click): an external
 * URL opens in the browser; a Markdown link to another note or a `[[wikilink]]`
 * navigates, scrolling to its `#heading` when present. Returns false when the
 * target resolves to nothing (so the click falls through to normal behavior). (#201)
 */

const EMPTY_PANE_MODES: PaneModesByPath = {}

export function EditorPane({ pane }: { pane: PaneLeaf }): JSX.Element {
  const paneId = pane.id
  const isActive = useStore((s) => s.activePaneId === paneId)
  const tabs = pane.tabs
  const pinnedTabs = pane.pinnedTabs
  const previewTab = pane.previewTab ?? null
  const activeTab = pane.activeTab

  const content = useStore((s) => (activeTab ? s.noteContents[activeTab] ?? null : null))
  const noteCoverPlacement = useStore((s) => s.noteCoverPlacement)
  const noteCover = useMemo(
    () => (content && /\.md$/i.test(content.path) ? readNoteCover(content.body) : null),
    [content]
  )
  // CodeMirror builds the slot element and may rebuild it; the cover follows
  // whichever one is current.
  const [noteCoverSlot, setNoteCoverSlot] = useState<HTMLElement | null>(null)
  const noteCoverSlotSink = useCallback((slot: HTMLElement, alive: boolean) => {
    setNoteCoverSlot((current) => (alive ? slot : current === slot ? null : current))
  }, [])
  const isDirty = useStore((s) => (activeTab ? s.noteDirty[activeTab] ?? false : false))
  const saveError = useStore((s) => (activeTab ? s.noteSaveErrors[activeTab] ?? null : null))
  const comments = useStore((s) =>
    activeTab ? s.noteComments[activeTab] ?? EMPTY_COMMENTS : EMPTY_COMMENTS
  )
  const activeCommentId = useStore((s) => s.activeCommentId)
  const notes = useStore((s) => s.notes)
  const assetFiles = useStore((s) => s.assetFiles)
  const vault = useStore((s) => s.vault)
  const refreshNotes = useStore((s) => s.refreshNotes)
  const refreshAssets = useStore((s) => s.refreshAssets)
  const indexImportedAssets = useStore((s) => s.indexImportedAssets)
  const loading = useStore((s) => s.loadingNote && isActive)

  const setActivePane = useStore((s) => s.setActivePane)
  const focusTabInPane = useStore((s) => s.focusTabInPane)
  const closeTabInPane = useStore((s) => s.closeTabInPane)
  const reorderTabInPane = useStore((s) => s.reorderTabInPane)
  const movePaneTab = useStore((s) => s.movePaneTab)
  const splitPaneWithTab = useStore((s) => s.splitPaneWithTab)
  const openNoteInPane = useStore((s) => s.openNoteInPane)
  const toggleTabPin = useStore((s) => s.toggleTabPin)
  const unpinTabInPane = useStore((s) => s.unpinTabInPane)
  const promoteTabInPane = useStore((s) => s.promoteTabInPane)
  const updateNoteBody = useStore((s) => s.updateNoteBody)
  const persistNote = useStore((s) => s.persistNote)
  const trashActive = useStore((s) => s.trashActive)
  const deleteActivePermanently = useStore((s) => s.deleteActivePermanently)
  const archiveActive = useStore((s) => s.archiveActive)
  const restoreActive = useStore((s) => s.restoreActive)
  const unarchiveActive = useStore((s) => s.unarchiveActive)
  const exportActiveNotePdf = useStore((s) => s.exportActiveNotePdf)
  const renameActive = useStore((s) => s.renameActive)
  const loadNoteComments = useStore((s) => s.loadNoteComments)
  const setActiveCommentId = useStore((s) => s.setActiveCommentId)

  const setEditorViewRef = useStore((s) => s.setEditorViewRef)
  const activeEditorCursorPosition = useStore((s) =>
    isActive ? s.editorCursorPosition : null
  )
  const sidebarOpen = useStore((s) => s.sidebarOpen)
  const zenMode = useStore((s) => s.zenMode)
  // With the title bar off, the top pane's chrome is what moves the window.
  const chromeDrags = useChromeCarriesWindowDrag()
  const dragsWindow = useStore((s) => chromeDrags && isPaneOnTopEdge(s.paneLayout, paneId))
  const minimal = useMinimalInterface()
  const windowInsets = usePaneWindowInsets(paneId)
  // One way back to the sidebar is enough in the minimal interface, and it
  // belongs where the sidebar will be.
  const isTopLeftPane = useStore((s) => isPaneInTopCorner(s.paneLayout, paneId, 'left'))
  const offersSidebar = !sidebarOpen && (!minimal || isTopLeftPane)
  const [paneRowWidth, setPaneRowWidth] = useState(0)
  const toggleSidebar = useStore((s) => s.toggleSidebar)
  const setFocusedPanel = useStore((s) => s.setFocusedPanel)
  const focusedPanel = useStore((s) => s.focusedPanel)
  const setConnectionPreview = useStore((s) => s.setConnectionPreview)
  const pendingTitleFocusPath = useStore((s) => s.pendingTitleFocusPath)
  const clearPendingTitleFocus = useStore((s) => s.clearPendingTitleFocus)
  const pendingJumpLocation = useStore((s) => s.pendingJumpLocation)
  const clearPendingJumpLocation = useStore((s) => s.clearPendingJumpLocation)
  const vimMode = useStore((s) => s.vimMode)
  const vimYankToClipboard = useStore((s) => s.vimYankToClipboard)
  const livePreview = useStore((s) => s.livePreview)
  const harperEnabled = useStore((s) => s.harperEnabled)
  const harperDialect = useStore((s) => s.harperDialect)
  const harperLintConfig = useStore((s) => s.harperLintConfig)
  const harperVaultState = useStore((s) => s.vaultSettings.harper)
  const showHeadingLevelLabels = useStore((s) => s.showHeadingLevelLabels)
  const defaultTableRendering = useStore((s) => s.renderTablesInLivePreview)
  // Only open tabs in this pane may differ from Settings. Never persist these
  // overrides to the note, workspace snapshot or portable preferences. (#1170)
  const [tableOverrides, setTableOverrides] = useState<ReadonlyMap<string, boolean>>(() => new Map())
  const renderTablesInLivePreview =
    (content && tableOverrides.get(content.path)) ?? defaultTableRendering
  useLayoutEffect(() => {
    setTableOverrides((prev) => prev.size ? new Map() : prev)
  }, [vault?.root, defaultTableRendering])
  useLayoutEffect(() => {
    setTableOverrides((prev) => {
      if (!prev.size) return prev
      const open = [...prev].filter(([path]) => tabs.includes(path))
      return open.length === prev.size ? prev : new Map(open)
    })
  }, [tabs])

  // The editor mount callback stays stable across toggles. Deferred setup,
  // theme changes and leaving a review must all restore the same table mode.
  const tableOverridesRef = useRef(tableOverrides)
  tableOverridesRef.current = tableOverrides
  const currentWysiwygExtensions = useCallback((path: string | null): Extension[] => {
    const state = useStore.getState()
    const override = path ? tableOverridesRef.current.get(path) : undefined
    return wysiwygExtensions(
      override ?? state.renderTablesInLivePreview,
      state.mathRenderer,
      selectTypstPreambleFor(state, path),
      documentDiagramTheme(),
      state.detectCodeLanguages
    )
  }, [])
  const detectCodeLanguages = useStore((s) => s.detectCodeLanguages)
  // Diagrams carry their palette inside the SVG, so a theme switch has to
  // reconfigure this pane and redraw them (#530).
  const diagramTheme = useDiagramTheme()
  const mathRenderer = useStore((s) => s.mathRenderer)
  const editorFontSize = useStore((s) => s.editorFontSize)
  const editorLineHeight = useStore((s) => s.editorLineHeight)
  const editorTabSizeValue = useStore((s) => s.editorTabSize)
  const listIndentGuidesOn = useStore((s) => s.listIndentGuides)
  const editorScrollOff = useStore((s) => s.editorScrollOff)
  const lineNumberMode = useStore((s) => s.lineNumberMode)
  const textFont = useStore((s) => s.textFont)
  const tabsEnabled = useStore((s) => s.tabsEnabled)
  // Cloud sits beside the vault name, so without the sidebar it comes here:
  // once in the window, at the end of the line or, with tabs turned off, among
  // the controls at its start.
  const isTopRightPane = useStore((s) => isPaneInTopCorner(s.paneLayout, paneId, 'right'))
  const syncStatusHere =
    minimal && !sidebarOpen && !zenMode && (tabsEnabled ? isTopRightPane : isTopLeftPane)
  const [controlsNode, setControlsNode] = useState<HTMLDivElement | null>(null)
  const [measuredControlsWidth, setMeasuredControlsWidth] = useState(0)
  useLayoutEffect(() => {
    if (!controlsNode) return
    const observer = new ResizeObserver(() => setMeasuredControlsWidth(controlsNode.offsetWidth))
    observer.observe(controlsNode)
    return () => observer.disconnect()
  }, [controlsNode])
  // The minimal interface puts a note's tools at the end of the tab row and
  // draws no header under it.
  const noteHeaderShown = !minimal || !tabsEnabled
  const noteToolsPinned = useStore((s) => s.noteToolsPinned)
  const setNoteToolsPinned = useStore((s) => s.setNoteToolsPinned)
  const wrapTabs = useStore((s) => s.wrapTabs)
  const jumpToPreviousNote = useStore((s) => s.jumpToPreviousNote)
  const jumpToNextNote = useStore((s) => s.jumpToNextNote)
  const canGoBack = useStore((s) => s.noteBackstack.length > 0)
  const canGoForward = useStore((s) => s.noteForwardstack.length > 0)
  const tabNavOverrides = useStore((s) => s.keymapOverrides)
  // `Space l a` beside the callout rows of the right-click menu, in Vim mode
  // only: with Vim off the chord does nothing, so no row may name it.
  const calloutChordParts = (
    ['vim.leaderPrefix', 'vim.leaderNoteActions', 'vim.leaderCalloutType'] as KeymapId[]
  ).map((id) => getKeymapDisplay(tabNavOverrides, id))
  const calloutChordHint =
    vimMode && calloutChordParts.every(Boolean) ? calloutChordParts.join(' ') : undefined
  const workspaceMode = useStore((s) => s.workspaceMode)
  const wordWrap = useStore((s) => s.wordWrap)
  const cursorBlink = useStore((s) => s.cursorBlink)
  const systemFolderLabels = useStore((s) => s.systemFolderLabels)
  const folderLabels = resolveSystemFolderLabels(systemFolderLabels)
  const vaultSettings = useStore((s) => s.vaultSettings)
  const autoCalendarPanel = useStore((s) => s.autoCalendarPanel)
  const supportsCloudPublishing = window.zen.getCapabilities().supportsCloudSync === true
  // Tag-driven Typst definitions for this pane's note (#486); '' unless the
  // setting is on, Typst is the renderer, and the note's tags match a preamble.
  const typstPreamble = useStore((s) => selectTypstPreambleFor(s, content?.path ?? null))

  const modesByPath = useStore((s) => s.paneModes[paneId]) ?? EMPTY_PANE_MODES
  const setPaneModeForPath = useStore((s) => s.setPaneModeForPath)
  const keepViewModeAcrossNotes = useStore((s) => s.keepViewModeAcrossNotes)
  const defaultPaneMode = useStore((s) => s.defaultPaneMode)
  const paneStickyMode = useStore((s) => s.paneStickyModes[paneId])
  // With "keep view mode across notes" on, every note in this pane follows the
  // pane's current mode instead of its own remembered one (falls back to the
  // per-note mode until a mode has been picked in this pane). A note with no
  // remembered mode opens in the Default view mode preference. (#543)
  const mode =
    keepViewModeAcrossNotes && paneStickyMode
      ? paneStickyMode
      : paneModeForPath(modesByPath, activeTab, defaultPaneMode)
  // One sticky set per pane, or one per note when "Keep panels when switching
  // notes" is off (#794). Same names and setter shape as the four `useState`s
  // this replaced, so every toggle and auto-open below is unchanged.
  const {
    connections: connectionsOpen,
    outline: outlineOpen,
    comments: commentsOpen,
    calendar: calendarPanel,
    timeline: timelineOpen,
    calendarAutoOpenAllowed,
    setConnectionsOpen: setConnectionsOpenRaw,
    setOutlineOpen: setOutlineOpenRaw,
    setCommentsOpen: setCommentsOpenRaw,
    setCalendarPanel: setCalendarPanelRaw,
    setTimelineOpen: setTimelineOpenRaw
  } = usePanePanels(paneId, activeTab)
  // Which panel was asked for last, most recent first. In a pane too narrow
  // for all the open panels the most recent ones are shown and the rest are
  // tucked into a rail, see lib/side-panel-fit. (#805)
  const [sidePanelRecency, setSidePanelRecency] = useState<SidePanelId[]>([])
  const tuckedSidePanelsRef = useRef<readonly SidePanelId[]>([])
  const pinnedSidePanel = useStore((s) => s.pinnedSidePanel)
  const closeSidePanel = useCallback(
    (id: SidePanelId) => {
      if (id === 'connections') setConnectionsOpenRaw(false)
      else if (id === 'outline') setOutlineOpenRaw(false)
      else if (id === 'comments') setCommentsOpenRaw(false)
      else if (id === 'calendar') setCalendarPanelRaw(CALENDAR_PANEL_CLOSED)
      else setTimelineOpenRaw(false)
    },
    [
      setCalendarPanelRaw,
      setCommentsOpenRaw,
      setConnectionsOpenRaw,
      setOutlineOpenRaw,
      setTimelineOpenRaw
    ]
  )
  const openSidePanelsRef = useRef<readonly SidePanelId[]>([])
  const revealSidePanel = useCallback(
    (id: SidePanelId) => {
      setSidePanelRecency((recency) => bumpSidePanel(recency, id))
      // Minimal has one side panel with tabs, so a panel that comes forward
      // takes the place of the tab that was showing.
      if (minimal) panelsToClose(openSidePanelsRef.current, id, pinnedSidePanel).forEach(closeSidePanel)
    },
    [closeSidePanel, minimal, pinnedSidePanel]
  )
  // Opening a panel that is already open has to bring it forward, or code that
  // asks for a tucked panel (jumping to a comment opens Comments) would get
  // nothing. A panel that goes from closed to open is picked up by the effect
  // that keeps the recency in line with what is open.
  const setConnectionsOpen = useCallback(
    (next: SetStateAction<boolean>) => {
      if (next === true) revealSidePanel('connections')
      setConnectionsOpenRaw(next)
    },
    [revealSidePanel, setConnectionsOpenRaw]
  )
  const setOutlineOpen = useCallback(
    (next: SetStateAction<boolean>) => {
      if (next === true) revealSidePanel('outline')
      setOutlineOpenRaw(next)
    },
    [revealSidePanel, setOutlineOpenRaw]
  )
  const setCommentsOpen = useCallback(
    (next: SetStateAction<boolean>) => {
      if (next === true) revealSidePanel('comments')
      setCommentsOpenRaw(next)
    },
    [revealSidePanel, setCommentsOpenRaw]
  )
  const setCalendarPanel = useCallback(
    (next: SetStateAction<CalendarPanelState>) => {
      if (typeof next !== 'function' && next.open) revealSidePanel('calendar')
      setCalendarPanelRaw(next)
    },
    [revealSidePanel, setCalendarPanelRaw]
  )
  const setTimelineOpen = useCallback(
    (next: SetStateAction<boolean>) => {
      if (next === true) revealSidePanel('timeline')
      setTimelineOpenRaw(next)
    },
    [revealSidePanel, setTimelineOpenRaw]
  )
  const [activeOutlineLine, setActiveOutlineLine] = useState<number | null>(null)
  const calendarOpen = calendarPanel.open
  // The calendar panel is a date navigator. It auto-opens while the pane shows
  // a daily/weekly note, but stays available (Obsidian-style) on any note as
  // long as the daily or weekly feature is enabled.
  const isDateNote = useMemo(
    () => (content ? classifyDateNote(content, vaultSettings) != null : false),
    [content, vaultSettings]
  )
  const calendarAvailable = useMemo(() => {
    const s = normalizeVaultSettings(vaultSettings)
    if (!(s.dailyNotes.enabled || s.weeklyNotes.enabled)) return false
    // The calendar navigates daily/weekly notes — it's meaningless in the Quick
    // Notes scratchpad, and showing it there makes a quick note look like a
    // calendar-linked daily note (a real source of confusion). Hide it there.
    if (content?.folder === 'quick') return false
    return true
  }, [vaultSettings, content?.folder])
  const [commentDraft, setCommentDraft] = useState<CommentDraft | null>(null)
  const [selectionCommentAction, setSelectionCommentAction] =
    useState<SelectionCommentAction>(null)
  const [paneDropEdge, setPaneDropEdge] = useState<PaneEdge | null>(null)
  const [tabDropIndicator, setTabDropIndicator] = useState<TabDropIndicator>(null)
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; path: string } | null>(null)
  // Right-click menu for editor text (Copy/Cut/Paste/Select All/Undo/Redo).
  // Null when closed. Captures selection state at click time so menu items
  // reflect what was actually selected.
  const [editorMenu, setEditorMenu] = useState<{
    x: number
    y: number
    hasSelection: boolean
    // Snapshot the selection at open time; the menu steals focus, so the live
    // selection can't be trusted when an item (e.g. Highlight) runs. (#416)
    selFrom: number
    selTo: number
    /** The outside link under the pointer (or the caret, when opened from the
     *  keyboard), so the menu can offer to open or copy it. */
    link: CopyableLink | null
    /** What the callout items act on (#1016): the block or callout under the
     *  pointer, or the selection the click landed in. */
    calloutRange: CalloutRange
    callout: CalloutTarget
  } | null>(null)
  // The callout type menu (#1016), opened from the editor menu, the palette
  // or `Space l a` at the same spot. `current` is the type it checks.
  const [calloutMenu, setCalloutMenu] = useState<{
    x: number
    y: number
    range: CalloutRange
    current: string | null
  } | null>(null)
  // The code block language picker (#1014), opened from a block's label, the
  // palette or `Space l l`. `fenceFrom` is where the block's fence starts;
  // `current` is its language as written and `detected` the guess, if any.
  const [codeLanguageMenu, setCodeLanguageMenu] = useState<{
    x: number
    y: number
    /** The label's top, to open above it when there is no room below. */
    anchorTop?: number
    fenceFrom: number
    current: string | null
    detected: string | null
  } | null>(null)
  // The selection when a right-button press began. A right-click on Mac
  // selects the word under the pointer before the menu opens, so the
  // selection the menu sees is not the one the user made.
  const rightPressRef = useRef<{ from: number; to: number; at: number } | null>(null)
  const [editorHydration, setEditorHydration] = useState<EditorHydrationState | null>(null)
  const [assetDropActive, setAssetDropActive] = useState(false)
  const [imageDropIndicatorTop, setImageDropIndicatorTop] = useState<number | null>(null)
  const [tabStripOverflowing, setTabStripOverflowing] = useState(false)

  const viewRef = useRef<EditorView | null>(null)
  const importPastedImagesRef = useRef<
    ((files: File[], view: EditorView) => Promise<void>) | null
  >(null)
  const paneRootRef = useRef<HTMLDivElement | null>(null)
  const tabStripRef = useRef<HTMLDivElement | null>(null)
  const paneBodyRef = useRef<HTMLDivElement | null>(null)
  const editorSurfaceRef = useRef<HTMLDivElement | null>(null)
  const previewScrollRef = useRef<HTMLDivElement | null>(null)
  // Pending tab-scroll restore for the preview: set when a note is
  // (re)activated, re-applied once `onRendered` reports the preview (incl.
  // async diagrams) has reached full height. `lastProgrammaticPreviewTopRef`
  // lets us tell our own restore scroll apart from a user scroll, so we never
  // yank a reader who scrolled during the render window.
  const previewRestoreTargetRef = useRef<{ path: string; top: number } | null>(null)
  // A source line the reading view should open on once it has rendered blocks
  // to anchor against: the cursor's line when the user switches Edit/Split →
  // Preview (#543), or the target of a heading/block link followed while
  // reading (android#74). Applied and cleared from `onRendered`.
  const pendingPreviewLineRef = useRef<{ path: string; line: number } | null>(null)
  // The reverse trip: the line the editor opens on when the pane leaves
  // Preview, committed once the editor is back on screen. (#822)
  const pendingEditorLandingRef = useRef<PendingEditorLanding | null>(null)
  const lastProgrammaticPreviewTopRef = useRef<number | null>(null)
  const lastRestoredPathRef = useRef<string | null>(null)
  const vimCompartmentRef = useRef<Compartment | null>(null)
  const editorKeymapCompartmentRef = useRef<Compartment | null>(null)
  const markdownCompartmentRef = useRef<Compartment | null>(null)
  const markdownSyntaxCompartmentRef = useRef<Compartment | null>(null)
  const livePreviewCompartmentRef = useRef<Compartment | null>(null)
  const harperCompartmentRef = useRef<Compartment | null>(null)
  const lineNumbersCompartmentRef = useRef<Compartment | null>(null)
  const wordWrapCompartmentRef = useRef<Compartment | null>(null)
  const scrolloffCompartmentRef = useRef<Compartment | null>(null)
  const drawSelectionCompartmentRef = useRef<Compartment | null>(null)
  const tabSizeCompartmentRef = useRef<Compartment | null>(null)
  // Review mode for an assistant's edits (AgentEditReview.tsx): empty until a
  // review starts.
  const agentReviewCompartmentRef = useRef<Compartment | null>(null)
  // history() lives in a compartment so we can reset undo history on a note
  // switch — otherwise Cmd+Z crosses notes and overwrites the current one (#247).
  // The outgoing note's history is set aside first and handed back when that
  // note returns, see lib/note-undo-history. (#793)
  const historyCompartmentRef = useRef<Compartment | null>(null)
  // The editor's cover slot: present only while covers scroll with the text.
  const noteCoverCompartmentRef = useRef<Compartment | null>(null)
  const ignorePreviewScrollRef = useRef(false)
  // Split mode: which pane the reader is driving and until when, and which
  // one they drove last. The follower's scroll events are echoes while the
  // other pane leads, and an editor re-measure only moves the preview when
  // the editor was the pane last driven. (#859)
  const splitScrollLeadRef = useRef<SplitScrollLead | null>(null)
  const splitScrollDriverRef = useRef<SplitScrollPane>('editor')
  const pendingOutlineJumpLineRef = useRef<number | null>(null)
  const pendingPreviewOutlineJumpLineRef = useRef<number | null>(null)
  const outlinePreviewJumpFrameRef = useRef<number | null>(null)
  const outlinePreviewSyncLockUntilRef = useRef(0)
  const previewIsStaleRef = useRef(false)
  const modeRef = useRef<PaneMode>(mode)
  /** The keyboard is in a rendered table, whose cells hold a selection of their
   *  own. The editor's is the one from before, and the word count skips it. */
  const inTableRef = useRef(false)
  const hasContentRef = useRef(false)
  const editorViewportSyncFrameRef = useRef<number | null>(null)
  const syncPreviewToEditorScrollRef = useRef<() => boolean>(() => false)
  const syncEditorToPreviewScrollRef = useRef<() => void>(() => {})
  const activeOutlineLineRef = useRef<number | null>(null)
  const activeOutlineFrameRef = useRef<number | null>(null)
  const selectionActionFrameRef = useRef<number | null>(null)
  const taskJumpHighlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const deferredLivePreviewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const richMarkdownDeferredRef = useRef(false)
  /**
   * Path currently rendered in this pane's CodeMirror view. The CM update
   * listener writes through to `noteContents[viewPathRef.current]`; the
   * sync effect updates it whenever we swap the view's document.
   */
  const viewPathRef = useRef<string | null>(null)
  // Declared here, ahead of the layout effect that swaps the editor's
  // document, so a review always ends before the pane shows another note.
  const agentReviewLivePreview = useCallback(
    (): Extension => (useStore.getState().livePreview ? currentWysiwygExtensions(viewPathRef.current) : []),
    [currentWysiwygExtensions]
  )
  const agentReview = useAgentEditReview({
    viewRef,
    reviewCompartmentRef: agentReviewCompartmentRef,
    livePreviewCompartmentRef,
    livePreviewExtensions: agentReviewLivePreview,
    activePath: activeTab
  })
  /** The newest entry of the store's `recentPathRewrites` this editor has
   *  accounted for. Only newer ones can explain a path change as a rename, so
   *  an old rename can never make a real note switch look like one. */
  const seenPathRewriteSeqRef = useRef(0)
  /** The store's disk revision for the note on screen that this editor has
   *  accounted for. A body change under the same path with a newer revision
   *  is the file changing on disk, which starts the undo history clean; a
   *  peer pane or a rename rewrite leaves the revision alone (#852). */
  const seenDiskRevisionRef = useRef(0)

  const updateSelectionCommentAction = useCallback((view: EditorView | null = viewRef.current): void => {
    setSelectionCommentAction(view ? getSelectionCommentAction(view) : null)
  }, [])

  const scheduleSelectionCommentAction = useCallback((view: EditorView | null = viewRef.current): void => {
    if (selectionActionFrameRef.current != null) {
      cancelAnimationFrame(selectionActionFrameRef.current)
    }
    selectionActionFrameRef.current = requestAnimationFrame(() => {
      selectionActionFrameRef.current = null
      updateSelectionCommentAction(view)
    })
  }, [updateSelectionCommentAction])

  const openEditorContextMenu = useCallback((): boolean => {
    const view = viewRef.current
    if (!view || !viewPathRef.current) return false
    const pos = getEditorContextMenuPosition(view)
    const sel = view.state.selection.main
    const calloutRange = { from: sel.from, to: sel.to }
    setActivePane(paneId)
    setFocusedPanel('editor')
    setSelectionCommentAction(null)
    setEditorMenu({
      x: pos.x,
      y: pos.y,
      hasSelection: !sel.empty,
      selFrom: sel.from,
      selTo: sel.to,
      link: copyableLinkAt(view, sel.head),
      calloutRange,
      callout: editorCalloutTarget(view, calloutRange)
    })
    view.focus()
    return true
  }, [paneId, setActivePane, setFocusedPanel])

  /** Open the callout type menu at the caret (the palette and `Space l a`),
   *  or say why the caret's block cannot be a callout. */
  const openCalloutMenuAtCaret = useCallback((): void => {
    const view = viewRef.current
    if (!view || !viewPathRef.current) return
    const sel = view.state.selection.main
    const range = { from: sel.from, to: sel.to }
    const target = editorCalloutTarget(view, range)
    if (target.kind === 'refused') {
      useToastStore.getState().addToast(calloutRefusalMessage(target.reason), 'info')
      return
    }
    const pos = getEditorContextMenuPosition(view)
    setActivePane(paneId)
    setFocusedPanel('editor')
    setSelectionCommentAction(null)
    setCalloutMenu({
      x: pos.x,
      y: pos.y,
      range,
      current: target.kind === 'callout' ? target.callout.type : null
    })
  }, [paneId, setActivePane, setFocusedPanel])

  /** Open the code block language picker (#1014): under a block's label when
   *  the label was pressed, else for the block at the caret (the palette and
   *  `Space l l`), or say the caret is in none. */
  const openCodeLanguagePicker = useCallback(
    (detail: CodeLanguagePickerRequest | undefined): void => {
      const view = viewRef.current
      if (!view || !viewPathRef.current) return
      const { state } = view
      const fence =
        detail?.fenceFrom != null
          ? codeFenceStartingAt(state, detail.fenceFrom)
          : codeFenceAt(state, state.selection.main.head)
      if (!fence) {
        if (!detail?.view) useToastStore.getState().addToast('The cursor is not in a code block.', 'info')
        return
      }
      // Under the block's label, right edges lined up, when the label is on
      // screen (Edit mode); at the caret otherwise (Split has no label).
      const label =
        detail?.anchor ??
        view.dom
          .querySelector<HTMLElement>(`[data-code-fence-from="${fence.from}"] .cm-code-flair`)
          ?.getBoundingClientRect()
      const at: { x: number; y: number; anchorTop?: number } =
        label && label.width > 0
          ? { x: Math.max(8, label.right - CODE_LANGUAGE_PICKER_WIDTH), y: label.bottom + 4, anchorTop: label.top }
          : getEditorContextMenuPosition(view)
      setActivePane(paneId)
      setFocusedPanel('editor')
      setSelectionCommentAction(null)
      setCodeLanguageMenu({
        x: at.x,
        y: at.y,
        anchorTop: at.anchorTop,
        fenceFrom: fence.from,
        current: fence.language,
        detected: fence.language === null ? detectedCodeLanguage(state, fence.from) : null
      })
    },
    [paneId, setActivePane, setFocusedPanel]
  )

  const codeLanguageMenuItems = useMemo((): ContextMenuItem[] => {
    if (!codeLanguageMenu) return []
    const picks = codeLanguagePickerItems(codeLanguageMenu.current, codeLanguageMenu.detected)
    const items: ContextMenuItem[] = []
    picks.forEach((pick, index) => {
      if (pick.role === 'language' && picks[index - 1]?.role !== 'language') {
        items.push({ kind: 'separator' })
      }
      items.push({
        label: pick.label,
        mark: pick.hint,
        keywords: pick.keywords,
        checked: pick.checked,
        onSelect: () => {
          const view = viewRef.current
          if (!view) return
          setCodeFenceLanguage(view, codeLanguageMenu.fenceFrom, pick.tag)
          // A phone that opened the note to read keeps its keyboard down.
          if (!hostOpensNotesToRead()) view.focus()
        }
      })
    })
    return items
  }, [codeLanguageMenu])

  const rememberCurrentTabScroll = useCallback((path = viewPathRef.current): void => {
    if (!path) return
    const prev = recallTabScroll(path)
    const view = viewRef.current
    const previewEl = previewScrollRef.current
    const next: TabScrollPosition = {
      editor: view?.scrollDOM.scrollTop ?? prev?.editor ?? 0,
      preview: previewEl?.scrollTop ?? prev?.preview ?? 0
    }
    const selection = view && viewPathRef.current === path ? view.state.selection.main : null
    if (selection) {
      next.editorSelectionAnchor = selection.anchor
      next.editorSelectionHead = selection.head
    }
    rememberTabScroll(path, next)
  }, [])

  // The minimal interface's side panel: its tabs, its pinned panel, and the
  // one button that shows or hides both. What is on screen is worked out
  // further down, next to the widths, and read here through a ref.
  const setPinnedSidePanel = useStore((s) => s.setPinnedSidePanel)
  const setSidePanelTab = useStore((s) => s.setSidePanelTab)
  const sideOnScreenRef = useRef<{ pinned: SidePanelId | null; strip: SidePanelId | null }>({
    pinned: null,
    strip: null
  })
  const hideSidePanels = useCallback(
    (ids: readonly SidePanelId[]) => {
      ids.forEach(closeSidePanel)
      if (ids.includes('connections')) setConnectionPreview(null)
      const focused = useStore.getState().focusedPanel
      const lostFocus =
        (ids as readonly (string | null)[]).includes(focused) ||
        focused === 'sidehead' ||
        (focused === 'hoverpreview' && ids.includes('connections'))
      if (!lostFocus) return
      setFocusedPanel('editor')
      viewRef.current?.focus()
    },
    [closeSidePanel, setConnectionPreview, setFocusedPanel]
  )
  const showSidePanel = useCallback(
    (id: SidePanelId) => {
      const { strip } = sideOnScreenRef.current
      if (strip === 'connections' && id !== strip) setConnectionPreview(null)
      if (id === 'connections') setConnectionsOpen(true)
      else if (id === 'outline') setOutlineOpen(true)
      else if (id === 'comments') setCommentsOpen(true)
      else if (id === 'calendar') setCalendarPanel({ open: true, auto: false })
      else setTimelineOpen(true)
      // The keyboard was in the tab that is going away: it goes to the new one.
      if (strip && useStore.getState().focusedPanel === strip) setFocusedPanel(id)
    },
    [
      setCalendarPanel,
      setCommentsOpen,
      setConnectionPreview,
      setConnectionsOpen,
      setFocusedPanel,
      setOutlineOpen,
      setTimelineOpen
    ]
  )
  /** Every open panel but the pinned one, the ones behind the tab included. */
  const hideSideTabs = useCallback(() => {
    hideSidePanels(openSidePanelsRef.current.filter((id) => id !== sideOnScreenRef.current.pinned))
  }, [hideSidePanels])
  const toggleSideTab = useCallback(
    (id: SidePanelId) => {
      const { pinned, strip } = sideOnScreenRef.current
      if (id === pinned || (id === strip && id === pinnedSidePanel)) hideSidePanels([id])
      else if (id === strip) hideSideTabs()
      else showSidePanel(id)
    },
    [hideSidePanels, hideSideTabs, pinnedSidePanel, showSidePanel]
  )
  const toggleSidePanel = useCallback((focus = false) => {
    if (openSidePanelsRef.current.length > 0) return hideSidePanels(openSidePanelsRef.current)
    const last = useStore.getState().sidePanelTab
    // A pinned calendar has nothing to show without daily notes or in Quick
    // Notes: the button must still open something.
    const usable = (id: SidePanelId | null | undefined): boolean => !!id && (id !== 'calendar' || calendarAvailable)
    const pinned = usable(pinnedSidePanel)
    const tab = last && last !== pinnedSidePanel && usable(last) ? last : pinned ? null : 'connections'
    if (pinned && pinnedSidePanel) showSidePanel(pinnedSidePanel)
    if (tab) showSidePanel(tab)
    const opened = tab ?? pinnedSidePanel
    // Opened with a key, it takes the keyboard; with a click, the note keeps it.
    if (focus && opened) {
      setFocusedPanel(opened)
      requestAnimationFrame(() => focusPanel(opened))
    }
  }, [calendarAvailable, hideSidePanels, pinnedSidePanel, setFocusedPanel, showSidePanel])
  const toggleSidePanelPin = useCallback(
    (id: SidePanelId) => {
      if (pinnedSidePanel !== id) return setPinnedSidePanel(id)
      setPinnedSidePanel(null)
      // Unpinned beside the tabs, it is one tab among them again and they stay
      // on what they show; unpinned on its own, it is the tab that shows.
      if (sideOnScreenRef.current.pinned === id) hideSidePanels([id])
      else openSidePanelsRef.current.filter((other) => other !== id).forEach(closeSidePanel)
    },
    [closeSidePanel, hideSidePanels, pinnedSidePanel, setPinnedSidePanel]
  )

  const toggleConnectionsPanel = useCallback(() => {
    if (minimal) return toggleSideTab('connections')
    // Open but tucked away: the key that would close it shows it instead.
    if (tuckedSidePanelsRef.current.includes('connections')) {
      revealSidePanel('connections')
      return
    }
    setConnectionsOpen((open) => {
      const next = !open
      if (!next) {
        setConnectionPreview(null)
        if (focusedPanel === 'connections' || focusedPanel === 'hoverpreview') {
          setFocusedPanel('editor')
        }
      }
      return next
    })
  }, [
    focusedPanel,
    minimal,
    revealSidePanel,
    setConnectionPreview,
    setConnectionsOpen,
    setFocusedPanel,
    toggleSideTab
  ])

  // The panel shortcuts act on the note this pane is showing. On a view tab
  // (Trash, Tasks, Help, an asset) there is no panel to see, and the toggle
  // used to flip the pane's panels anyway, so they turned up on the next note
  // without having been asked for. Keyed on the kind of tab, not on loaded
  // content, so a shortcut pressed while a note is still loading is kept.
  const panelShortcutsApply =
    isActive && activeTab != null && !isWorkspaceVirtualTabPath(activeTab)

  // ⌘2 toggles the connections panel — only the active pane responds so
  // the shortcut targets the pane the user is currently working in.
  useEffect(() => {
    if (!panelShortcutsApply) return
    const handler = (): void => {
      toggleConnectionsPanel()
    }
    window.addEventListener('zen:toggle-connections', handler)
    return () => window.removeEventListener('zen:toggle-connections', handler)
  }, [panelShortcutsApply, toggleConnectionsPanel])

  // Mirror `set clipboard=unnamed`: when enabled, Vim yank/delete/change also
  // copy to the system clipboard, and `p` / `P` paste from it. The patch is
  // global, so any pane can drive it. Also install the highlight-on-yank
  // handler (idempotent). (#144, #357)
  useEffect(() => {
    setYankToClipboardEnabled(vimYankToClipboard)
    setPasteFromClipboardEnabled(vimYankToClipboard)
    wireYankHighlight()
  }, [vimYankToClipboard])

  const toggleOutlinePanel = useCallback(() => {
    if (minimal) return toggleSideTab('outline')
    if (tuckedSidePanelsRef.current.includes('outline')) return revealSidePanel('outline')
    setOutlineOpen((open) => !open)
  }, [minimal, revealSidePanel, setOutlineOpen, toggleSideTab])

  const toggleCommentsPanel = useCallback(() => {
    if (minimal) return toggleSideTab('comments')
    if (tuckedSidePanelsRef.current.includes('comments')) return revealSidePanel('comments')
    setCommentsOpen((open) => !open)
  }, [minimal, revealSidePanel, setCommentsOpen, toggleSideTab])

  const toggleCalendarPanel = useCallback(() => {
    if (minimal) return toggleSideTab('calendar')
    if (tuckedSidePanelsRef.current.includes('calendar')) return revealSidePanel('calendar')
    setCalendarPanel(calendarPanelOnToggle)
  }, [minimal, revealSidePanel, setCalendarPanel, toggleSideTab])

  const toggleTimelinePanel = useCallback(() => {
    if (minimal) return toggleSideTab('timeline')
    if (tuckedSidePanelsRef.current.includes('timeline')) return revealSidePanel('timeline')
    setTimelineOpen((open) => !open)
  }, [minimal, revealSidePanel, setTimelineOpen, toggleSideTab])


  const lockOutlinePreviewSync = useCallback((durationMs = OUTLINE_JUMP_SCROLL_SYNC_LOCK_MS): void => {
    // Outline jumps target a rendered heading; ratio sync can otherwise override them.
    outlinePreviewSyncLockUntilRef.current = nextOutlinePreviewSyncLockUntil(
      performance.now(),
      durationMs,
      outlinePreviewSyncLockUntilRef.current
    )
  }, [])

  // The block at the top of what the reader has on screen, or null when the
  // caret's own line is still in view (a peek at the rendering and back keeps
  // the cursor exactly where it was) or the reading view is not this note's
  // render yet.
  const readingPositionLanding = useCallback((view: EditorView, path: string) => {
    const previewEl = previewScrollRef.current
    if (!previewShowsNote(previewEl, path)) return null
    const visible = previewVisibleSourceLines(previewEl)
    if (!visible) return null
    const caretLine = view.state.doc.lineAt(view.state.selection.main.head).number
    if (previewShowsSourceLine(visible, caretLine)) return null
    // A reader at the very top of a note with a cover was looking at the
    // cover. The first block sits below it (and below the frontmatter, where
    // the caret usually is), so landing that block at the top would scroll the
    // cover away; a margin as deep as the block keeps both panes at the top.
    if (previewEl && previewEl.scrollTop <= 1 && editorShowsNoteCover(view.state)) {
      const block = view.lineBlockAt(view.state.doc.line(visible.top).from)
      return { line: visible.top, topMargin: block.bottom + OUTLINE_JUMP_TOP_MARGIN }
    }
    return { line: visible.top, topMargin: OUTLINE_JUMP_TOP_MARGIN }
  }, [])

  const applyPaneMode = useCallback((
    nextMode: PaneMode,
    options: { landing?: EditorLanding } = {}
  ) => {
    // Capture the cursor's line NOW, while the editor is still mounted:
    // preview-only mode tears the editor down, and "continue reading where I
    // was editing" needs this anchor to land the preview there. (#543)
    const view = viewRef.current
    if (
      nextMode === 'preview' &&
      modeRef.current !== 'preview' &&
      activeTab &&
      view &&
      viewPathRef.current === activeTab
    ) {
      pendingPreviewLineRef.current = {
        path: activeTab,
        line: view.state.doc.lineAt(view.state.selection.main.head).number
      }
    }
    // And the way back: read the reading view's viewport NOW, while it is
    // still in the DOM, so the editor can open where the reader is. (#822)
    if (nextMode !== 'preview' && modeRef.current === 'preview' && activeTab) {
      const landing = options.landing ?? 'reading-position'
      let target: { line: number; topMargin: number } | null = null
      if (landing === 'reading-position') {
        if (view && viewPathRef.current === activeTab) {
          target = readingPositionLanding(view, activeTab)
        }
      } else if (landing !== 'caller') {
        target = landing
      }
      if (target) {
        pendingEditorLandingRef.current = { path: activeTab, ...target }
        // Preview → Split: hold the split sync until the editor has landed,
        // or its first pass would drag the reading view to the editor's stale
        // scroll position. The landing then re-aligns the reading view itself.
        if (nextMode === 'split') lockOutlinePreviewSync()
      }
    }
    setPaneModeForPath(paneId, activeTab, nextMode)
    setActivePane(paneId)
    setFocusedPanel('editor')
    requestAnimationFrame(() => {
      if (nextMode === 'preview') {
        previewScrollRef.current?.focus()
        return
      }
      focusEditorNormalMode()
    })
  }, [
    activeTab,
    lockOutlinePreviewSync,
    paneId,
    readingPositionLanding,
    setPaneModeForPath,
    setActivePane,
    setFocusedPanel
  ])

  // The palette's Review Agent Changes: the active pane opens the review,
  // leaving Preview first, since the review happens in the editor.
  const { requestReview: requestAgentReview } = agentReview
  const reviewAgentChanges = useCallback(
    (path: string) => {
      if (modeRef.current === 'preview') applyPaneMode('edit')
      requestAgentReview(path)
    },
    [applyPaneMode, requestAgentReview]
  )
  useEffect(() => {
    if (!isActive) return
    const handler = (event: Event): void => {
      const path = (event as CustomEvent<{ path?: string }>).detail?.path
      if (path) reviewAgentChanges(path)
    }
    window.addEventListener(REVIEW_AGENT_EDITS_EVENT, handler)
    return () => window.removeEventListener(REVIEW_AGENT_EDITS_EVENT, handler)
  }, [isActive, reviewAgentChanges])

  // `zen:toggle-outline` — routed only to the active pane, same pattern
  // as the connections toggle.
  useEffect(() => {
    if (!panelShortcutsApply) return
    const handler = (): void => {
      toggleOutlinePanel()
    }
    window.addEventListener('zen:toggle-outline', handler)
    return () => window.removeEventListener('zen:toggle-outline', handler)
  }, [panelShortcutsApply, toggleOutlinePanel])

  useEffect(() => {
    if (!panelShortcutsApply) return
    const handler = (): void => {
      toggleCommentsPanel()
    }
    window.addEventListener('zen:toggle-comments', handler)
    return () => window.removeEventListener('zen:toggle-comments', handler)
  }, [panelShortcutsApply, toggleCommentsPanel])

  // `zen:toggle-calendar` — same active-pane routing as the panels above.
  useEffect(() => {
    if (!panelShortcutsApply) return
    const handler = (): void => {
      toggleCalendarPanel()
    }
    window.addEventListener('zen:toggle-calendar', handler)
    return () => window.removeEventListener('zen:toggle-calendar', handler)
  }, [panelShortcutsApply, toggleCalendarPanel])

  // `zen:toggle-timeline` (Mod+7, leader n, :timeline, the palette): the
  // same active-pane routing. (#1007)
  useEffect(() => {
    if (!panelShortcutsApply) return
    const handler = (): void => {
      toggleTimelinePanel()
    }
    window.addEventListener('zen:toggle-timeline', handler)
    return () => window.removeEventListener('zen:toggle-timeline', handler)
  }, [panelShortcutsApply, toggleTimelinePanel])

  // `zen:toggle-side-panel` and `zen:pin-side-panel`: the minimal interface's
  // side panel as a whole (leader E, :sidepanel, :pinpanel, the palette).
  useEffect(() => {
    if (!panelShortcutsApply || !minimal) return
    const pin = (): void => {
      const { strip } = sideOnScreenRef.current
      if (strip) toggleSidePanelPin(strip)
    }
    const toggle = (event: Event): void =>
      toggleSidePanel((event as CustomEvent<{ focus?: boolean } | null>).detail?.focus === true)
    window.addEventListener('zen:toggle-side-panel', toggle)
    window.addEventListener('zen:pin-side-panel', pin)
    return () => {
      window.removeEventListener('zen:toggle-side-panel', toggle)
      window.removeEventListener('zen:pin-side-panel', pin)
    }
  }, [minimal, panelShortcutsApply, toggleSidePanel, toggleSidePanelPin])

  // `zen:close-right-panel` — Esc (when a right panel is focused) or the
  // "Close right panel" command dismiss whichever right-hand panel is open in
  // the active pane and return focus to the editor.
  useEffect(() => {
    if (!isActive) return
    const handler = (): void => {
      setConnectionsOpen(false)
      setOutlineOpen(false)
      setCommentsOpen(false)
      setCalendarPanel(CALENDAR_PANEL_CLOSED)
      setTimelineOpen(false)
      setConnectionPreview(null)
      const panel = useStore.getState().focusedPanel
      if (
        panel === 'connections' ||
        panel === 'comments' ||
        panel === 'timeline' ||
        panel === 'hoverpreview'
      ) {
        setFocusedPanel('editor')
      }
    }
    window.addEventListener('zen:close-right-panel', handler)
    return () => window.removeEventListener('zen:close-right-panel', handler)
  }, [isActive, setConnectionPreview, setFocusedPanel])

  // Auto-show the calendar when this pane lands on a daily/weekly note. A
  // panel the USER opened keeps Obsidian-style persistence and stays open
  // while they browse; a panel THIS effect opened is scoped to the periodic
  // notes and closes on the way out, so a visit to a daily note can no longer
  // overwrite a close the user made elsewhere (#502). The transitions live in
  // `calendar-panel-auto`; keyed on the note identity (not every render) so a
  // manual `leader c` / icon close sticks until the note changes.
  useEffect(() => {
    setCalendarPanel((state) =>
      calendarPanelOnNote(state, {
        isDateNote,
        // With panels kept per note, a calendar the user closed on this note
        // stays closed when they come back to it. (#794)
        autoEnabled: autoCalendarPanel && calendarAutoOpenAllowed,
        available: calendarAvailable
      })
    )
  }, [content?.path, isDateNote, autoCalendarPanel, calendarAutoOpenAllowed, calendarAvailable])

  useEffect(() => {
    if (!isActive) return
    const handler = (): void => {
      openEditorContextMenu()
    }
    window.addEventListener(ZEN_OPEN_EDITOR_CONTEXT_MENU_EVENT, handler)
    return () => window.removeEventListener(ZEN_OPEN_EDITOR_CONTEXT_MENU_EVENT, handler)
  }, [isActive, openEditorContextMenu])

  useEffect(() => {
    if (!isActive) return
    window.addEventListener(ZEN_OPEN_CALLOUT_MENU_EVENT, openCalloutMenuAtCaret)
    return () => window.removeEventListener(ZEN_OPEN_CALLOUT_MENU_EVENT, openCalloutMenuAtCaret)
  }, [isActive, openCalloutMenuAtCaret])

  useEffect(() => {
    const handler = (event: Event): void => {
      const detail = (event as CustomEvent<CodeLanguagePickerRequest | undefined>).detail
      // A label belongs to one editor, active pane or not; the keyboard's
      // request is the active pane's.
      if (detail?.view ? detail.view !== viewRef.current : !isActive) return
      openCodeLanguagePicker(detail)
    }
    window.addEventListener(ZEN_OPEN_CODE_LANGUAGE_PICKER_EVENT, handler)
    return () => window.removeEventListener(ZEN_OPEN_CODE_LANGUAGE_PICKER_EVENT, handler)
  }, [isActive, openCodeLanguagePicker])

  // `zen:set-pane-mode` — active-pane-only route for command palette and
  // vim ex commands that switch the current note between Edit / Split /
  // Preview without touching the toolbar.
  useEffect(() => {
    if (!isActive) return
    const handler = (event: Event): void => {
      const nextMode = (event as CustomEvent<{ mode?: PaneMode }>).detail?.mode
      if (nextMode !== 'edit' && nextMode !== 'split' && nextMode !== 'preview') return
      applyPaneMode(nextMode)
    }
    window.addEventListener(ZEN_SET_PANE_MODE_EVENT, handler)
    return () => window.removeEventListener(ZEN_SET_PANE_MODE_EVENT, handler)
  }, [applyPaneMode, isActive])

  const scrollPreviewToOutlineLine = useCallback((line: number): boolean => {
    // Works wherever the preview is mounted (split or preview), not in edit.
    if (mode === 'edit' || !content) return false
    const previewEl = previewScrollRef.current
    if (!previewEl) return false
    const items = parseOutline(content.body)
    const heading = findRenderedHeadingForOutlineLine(previewEl, items, line)
    if (!heading) return false
    const nextTop = previewScrollTopForHeading(previewEl, heading, OUTLINE_JUMP_TOP_MARGIN)
    lockOutlinePreviewSync(OUTLINE_JUMP_SCROLL_SYNC_SETTLE_MS)
    if (Math.abs(previewEl.scrollTop - nextTop) >= 1) {
      ignorePreviewScrollRef.current = true
      previewEl.scrollTo({ top: nextTop, behavior: 'auto' })
    }
    return true
  }, [content?.body, lockOutlinePreviewSync, mode])

  // The pane the reader drives leads for a moment; `byReader` also makes it
  // the pane they drove last. Our own sync takes the lead for the pane it
  // copies from, so the follower's echo is recognized as one.
  const leadSplitScroll = useCallback((pane: SplitScrollPane, byReader: boolean): void => {
    splitScrollLeadRef.current = { pane, until: performance.now() + SPLIT_SCROLL_LEAD_MS }
    if (byReader) splitScrollDriverRef.current = pane
  }, [])

  // Both directions map through the same anchors (see split-scroll-sync), so
  // the same content sits at the top of both panes however differently a
  // block renders, and a round trip lands where it started. With no anchored
  // block the mapping is the plain scroll ratio.
  const syncPreviewToEditorScroll = useCallback((): boolean => {
    const view = viewRef.current
    const editorEl = view?.scrollDOM
    const previewEl = previewScrollRef.current
    if (!view || !editorEl || !previewEl) return false
    const nextTop = mapSplitScrollTop(splitScrollAnchorsFor(view, previewEl), 'editor', editorEl.scrollTop)
    if (Math.abs(previewEl.scrollTop - nextTop) < 1) return true
    leadSplitScroll('editor', false)
    previewEl.scrollTop = nextTop
    return true
  }, [leadSplitScroll])
  syncPreviewToEditorScrollRef.current = syncPreviewToEditorScroll

  const syncEditorToPreviewScroll = useCallback((): void => {
    const view = viewRef.current
    const editorEl = view?.scrollDOM
    const previewEl = previewScrollRef.current
    if (!view || !editorEl || !previewEl) return
    const nextTop = mapSplitScrollTop(splitScrollAnchorsFor(view, previewEl), 'preview', previewEl.scrollTop)
    if (Math.abs(editorEl.scrollTop - nextTop) < 1) return
    leadSplitScroll('preview', false)
    editorEl.scrollTop = nextTop
  }, [leadSplitScroll])
  syncEditorToPreviewScrollRef.current = syncEditorToPreviewScroll

  const canSyncPreviewFromEditorViewport = useCallback((): boolean => {
    return shouldSyncPreviewFromEditorViewport(
      modeRef.current,
      hasContentRef.current,
      previewIsStaleRef.current,
      performance.now() < outlinePreviewSyncLockUntilRef.current
    )
  }, [])

  const schedulePreviewSyncFromEditorViewport = useCallback((): void => {
    if (!canSyncPreviewFromEditorViewport()) return
    if (editorViewportSyncFrameRef.current != null) return
    editorViewportSyncFrameRef.current = requestAnimationFrame(() => {
      editorViewportSyncFrameRef.current = null
      if (!canSyncPreviewFromEditorViewport()) return
      // The reader is scrolling the preview: the editor measured the lines the
      // sync just revealed, so it is the editor that settles onto the preview.
      if (splitScrollEchoes(splitScrollLeadRef.current, 'editor', performance.now())) {
        syncEditorToPreviewScrollRef.current()
        return
      }
      // The reader last drove the preview. A click in the editor re-measures
      // the line it reveals, and that must not drag the preview away from what
      // they were reading. (#859)
      if (splitScrollDriverRef.current === 'preview') return
      syncPreviewToEditorScrollRef.current()
    })
  }, [canSyncPreviewFromEditorViewport])

  const schedulePreviewOutlineJump = useCallback((line: number): void => {
    if (mode === 'edit') return
    lockOutlinePreviewSync()
    pendingPreviewOutlineJumpLineRef.current = line
    if (outlinePreviewJumpFrameRef.current != null) {
      cancelAnimationFrame(outlinePreviewJumpFrameRef.current)
    }
    outlinePreviewJumpFrameRef.current = requestAnimationFrame(() => {
      outlinePreviewJumpFrameRef.current = null
      if (scrollPreviewToOutlineLine(line)) {
        pendingPreviewOutlineJumpLineRef.current = null
      }
    })
  }, [lockOutlinePreviewSync, mode, scrollPreviewToOutlineLine])

  // Scroll the preview so the rendered block for `line` sits near the top:
  // the nearest data-source-line block at or above the line, like the split
  // sync's anchor walk, but from a bare line number (no live editor needed).
  const scrollPreviewToSourceLine = useCallback((
    line: number,
    topMargin = OUTLINE_JUMP_TOP_MARGIN
  ): boolean => {
    const previewEl = previewScrollRef.current
    if (!previewEl) return false
    const blocks = previewEl.querySelectorAll<HTMLElement>('[data-source-line]')
    if (blocks.length === 0) return false
    let anchor: HTMLElement | null = null
    for (const el of blocks) {
      const ln = Number(el.dataset.sourceLine)
      if (Number.isFinite(ln) && ln <= line) {
        anchor = el
      } else if (ln > line) {
        break
      }
    }
    const nextTop = anchor
      ? scrollTopForElementRelativeTop(previewEl, anchor, topMargin)
      : 0
    previewEl.scrollTop = nextTop
    lastProgrammaticPreviewTopRef.current = previewEl.scrollTop
    return true
  }, [])

  const handlePreviewRendered = useCallback((): void => {
    if (previewIsStaleRef.current) return
    const pendingLine = pendingPreviewOutlineJumpLineRef.current
    if (pendingLine != null) {
      if (scrollPreviewToOutlineLine(pendingLine)) {
        pendingPreviewOutlineJumpLineRef.current = null
      }
      return
    }
    // A mode switch out of editing carries the cursor's line into the
    // reading view, and a heading or block link followed while reading
    // carries its target; either outranks a remembered preview offset from
    // an earlier visit. (#543, android#74)
    const lineTarget = pendingPreviewLineRef.current
    if (lineTarget && lineTarget.path === content?.path) {
      if (scrollPreviewToSourceLine(lineTarget.line)) {
        pendingPreviewLineRef.current = null
        previewRestoreTargetRef.current = null
        return
      }
    }
    // Re-apply a remembered scroll now that the preview has reached full
    // height — async diagrams grow the page after first paint, which would
    // otherwise have clamped the initial restore to a shorter document. Skip
    // it if the user has scrolled since our last programmatic set.
    const restore = previewRestoreTargetRef.current
    if (restore && restore.path === content?.path) {
      const el = previewScrollRef.current
      const last = lastProgrammaticPreviewTopRef.current
      if (el && (last == null || Math.abs(el.scrollTop - last) < 2)) {
        el.scrollTop = restore.top
        lastProgrammaticPreviewTopRef.current = el.scrollTop
      }
      previewRestoreTargetRef.current = null
      return
    }
    if (!canSyncPreviewFromEditorViewport()) return
    // A re-render while the reader drives the preview keeps their place.
    if (
      splitScrollDriverRef.current === 'preview' ||
      splitScrollEchoes(splitScrollLeadRef.current, 'editor', performance.now())
    ) {
      return
    }
    syncPreviewToEditorScroll()
  }, [
    canSyncPreviewFromEditorViewport,
    content?.path,
    mode,
    syncPreviewToEditorScroll,
    scrollPreviewToOutlineLine,
    scrollPreviewToSourceLine
  ])

  useEffect(() => {
    pendingPreviewOutlineJumpLineRef.current = null
    // A line the previous note never got to render must not fire on a later
    // visit. Declared before the pending-jump effect, so a jump that opens a
    // note in reading mode still sets its line after this reset.
    pendingPreviewLineRef.current = null
    pendingEditorLandingRef.current = null
    outlinePreviewSyncLockUntilRef.current = 0
  }, [content?.path])

  useEffect(() => {
    return () => {
      if (outlinePreviewJumpFrameRef.current != null) {
        cancelAnimationFrame(outlinePreviewJumpFrameRef.current)
      }
    }
  }, [])

  const commitOutlineJump = useCallback((line: number) => {
    const view = viewRef.current
    if (!view) return false
    const safeLine = Math.min(Math.max(1, line), view.state.doc.lines)
    const targetLine = view.state.doc.line(safeLine)
    const pos = targetLine.from + outlineHeadingTextOffset(targetLine.text)
    schedulePreviewOutlineJump(safeLine)
    view.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(targetLine.from, {
        y: 'start',
        yMargin: OUTLINE_JUMP_TOP_MARGIN
      })
    })
    setFocusedPanel('editor')
    // An outline jump is a search pick too: where the host opens notes to
    // read, the heading is shown without raising the keyboard.
    if (!hostOpensNotesToRead()) view.focus()
    return true
  }, [schedulePreviewOutlineJump, setFocusedPanel])

  const jumpToOutlineLine = useCallback((line: number) => {
    setActivePane(paneId)
    // Preview mode: scroll the rendered preview to the heading and stay in
    // preview — don't yank the user into edit mode. If the preview hasn't
    // rendered yet, schedule the scroll for when it does.
    if (mode === 'preview') {
      if (!scrollPreviewToOutlineLine(line)) {
        schedulePreviewOutlineJump(line)
      }
      return
    }
    pendingOutlineJumpLineRef.current = line
    setFocusedPanel('editor')
    if (!viewRef.current) {
      applyPaneMode('edit')
      return
    }
    if (commitOutlineJump(line)) {
      pendingOutlineJumpLineRef.current = null
    }
  }, [
    applyPaneMode,
    commitOutlineJump,
    mode,
    paneId,
    scrollPreviewToOutlineLine,
    schedulePreviewOutlineJump,
    setActivePane,
    setFocusedPanel
  ])

  const clearCommentDraft = useCallback((): void => {
    setCommentDraft(null)
  }, [])

  const captureCommentDraft = useCallback((): CommentDraft | null => {
    const view = viewRef.current
    if (!view || !content) return null
    const sel = view.state.selection.main
    const doc = view.state.doc.toString()
    let from = sel.from
    let to = sel.to
    if (sel.empty) {
      const line = view.state.doc.lineAt(sel.head)
      from = line.from
      to = line.to
    }
    const draft = selectionToCommentAnchor(doc, from, to)
    setCommentDraft(draft)
    setCommentsOpen(true)
    setActiveCommentId(null)
    setSelectionCommentAction(null)
    setActivePane(paneId)
    setFocusedPanel('editor')
    return draft
  }, [content, paneId, setActiveCommentId, setActivePane, setFocusedPanel])

  // `zen:add-comment` — keyboard shortcut (⌥⌘M) / palette command to start a
  // comment on the current selection (or line) in the active pane, no mouse.
  useEffect(() => {
    if (!isActive) return
    const handler = (): void => {
      captureCommentDraft()
    }
    window.addEventListener('zen:add-comment', handler)
    return () => window.removeEventListener('zen:add-comment', handler)
  }, [isActive, captureCommentDraft])

  const jumpToComment = useCallback((comment: NoteComment) => {
    const view = viewRef.current
    setActivePane(paneId)
    setFocusedPanel('editor')
    setActiveCommentId(comment.id)
    if (!view) return
    if (mode === 'preview') {
      applyPaneMode('edit', { landing: 'caller' })
    }
    const anchor = resolveCommentAnchor(comment, view.state.doc.toString())
    const selection =
      anchor.to > anchor.from
        ? { anchor: anchor.from, head: anchor.to }
        : { anchor: anchor.from }
    view.dispatch({
      selection,
      effects: EditorView.scrollIntoView(anchor.from, { y: 'center' })
    })
    view.focus()
  }, [applyPaneMode, mode, paneId, setActiveCommentId, setActivePane, setFocusedPanel])

  useEffect(() => {
    const pendingLine = pendingOutlineJumpLineRef.current
    if (pendingLine == null) return
    if (!isActive || mode === 'preview' || !content) return
    const raf = requestAnimationFrame(() => {
      if (commitOutlineJump(pendingLine)) {
        pendingOutlineJumpLineRef.current = null
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [commitOutlineJump, content?.path, isActive, mode])

  // `zen:outline-jump` lets global UI like the searchable outline
  // overlay route the jump through the active pane, which can switch
  // out of preview mode before placing the caret.
  useEffect(() => {
    if (!isActive) return
    const handler = (event: Event): void => {
      const line = (event as CustomEvent<{ line?: number }>).detail?.line
      if (typeof line !== 'number') return
      jumpToOutlineLine(line)
    }
    window.addEventListener('zen:outline-jump', handler)
    return () => window.removeEventListener('zen:outline-jump', handler)
  }, [isActive, jumpToOutlineLine])

  // Outline items derived from the current note body — line numbers
  // here are 1-based to match `parseOutline` and the editor's doc API.
  const outlineItems = useMemo(
    () => (outlineOpen ? parseOutline(content?.body ?? '') : []),
    [content?.body, outlineOpen]
  )

  useEffect(() => {
    if (!content) {
      setEditorHydration(null)
      return
    }

    const shouldDefer = shouldDeferEditorHydration(
      mode !== 'preview',
      mode,
      content.body.length,
      LARGE_DOC_LIVE_PREVIEW_DEFER_CHARS
    )
    if (!shouldDefer) {
      setEditorHydration((current) =>
        current?.path === content.path && current.ready
          ? current
          : { path: content.path, ready: true }
      )
      return
    }

    setEditorHydration((current) =>
      current?.path === content.path && current.ready
        ? current
        : { path: content.path, ready: false }
    )

    let cancelled = false
    let idleId: number | null = null
    const timeoutId = window.setTimeout(() => {
      const hydrate = (): void => {
        idleId = null
        if (cancelled) return
        setEditorHydration({ path: content.path, ready: true })
      }

      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(hydrate, { timeout: 700 })
        return
      }
      hydrate()
    }, LARGE_DOC_EDITOR_HYDRATE_DELAY_MS)

    return () => {
      cancelled = true
      window.clearTimeout(timeoutId)
      if (
        idleId != null &&
        typeof window.cancelIdleCallback === 'function'
      ) {
        window.cancelIdleCallback(idleId)
      }
    }
  }, [content?.body.length, content?.path, mode])

  const setActiveOutlineLineSafely = useCallback((line: number | null) => {
    if (activeOutlineLineRef.current === line) return
    activeOutlineLineRef.current = line
    setActiveOutlineLine(line)
  }, [])

  const computeActiveFromEditor = useCallback(() => {
    const view = viewRef.current
    if (!view) return
    if (outlineItems.length === 0) {
      setActiveOutlineLineSafely(null)
      return
    }
    const cursorLine = view.state.doc.lineAt(view.state.selection.main.head).number
    setActiveOutlineLineSafely(activeOutlineLineForCursor(outlineItems, cursorLine))
  }, [outlineItems, setActiveOutlineLineSafely])

  const computeActiveFromPreview = useCallback(() => {
    const dom = previewScrollRef.current
    if (!dom) return
    if (outlineItems.length === 0) {
      setActiveOutlineLineSafely(null)
      return
    }
    const headings = dom.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')
    if (headings.length === 0) {
      setActiveOutlineLineSafely(null)
      return
    }
    // Match the editor probe: a heading counts as active once it sits
    // inside the upper ~25% band of the preview viewport.
    const rect = dom.getBoundingClientRect()
    const threshold = rect.top + Math.min(140, rect.height * 0.25)
    let activeIndex = -1
    for (let i = 0; i < headings.length; i++) {
      if (headings[i].getBoundingClientRect().top <= threshold) activeIndex = i
      else break
    }
    if (activeIndex < 0) {
      setActiveOutlineLineSafely(null)
      return
    }
    const item = outlineItems[Math.min(activeIndex, outlineItems.length - 1)]
    setActiveOutlineLineSafely(item?.line ?? null)
  }, [outlineItems, setActiveOutlineLineSafely])

  const scheduleActiveOutlineUpdate = useCallback((compute: () => void) => {
    if (activeOutlineFrameRef.current != null) {
      cancelAnimationFrame(activeOutlineFrameRef.current)
    }
    activeOutlineFrameRef.current = requestAnimationFrame(() => {
      activeOutlineFrameRef.current = null
      compute()
    })
  }, [])

  // Mount / unmount the CodeMirror view via a callback ref on the host
  // div. The callback identity is stable so React only invokes it on
  // mount / unmount — `content` is read from `useStore.getState()` at
  // creation time and kept in sync afterward via the effect below.
  const setContainerRef = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) {
        if (selectionActionFrameRef.current != null) {
          cancelAnimationFrame(selectionActionFrameRef.current)
          selectionActionFrameRef.current = null
        }
        if (editorViewportSyncFrameRef.current != null) {
          cancelAnimationFrame(editorViewportSyncFrameRef.current)
          editorViewportSyncFrameRef.current = null
        }
        if (deferredLivePreviewTimerRef.current != null) {
          clearTimeout(deferredLivePreviewTimerRef.current)
          deferredLivePreviewTimerRef.current = null
        }
        richMarkdownDeferredRef.current = false
        setSelectionCommentAction(null)
        const existingView = viewRef.current
        rememberCurrentTabScroll()
        // The editor is torn down whenever the pane shows something that is
        // not a note (Trash, Tasks, an asset), so this is a way of leaving a
        // note too. (#793)
        if (existingView && viewPathRef.current) {
          setAsideNoteUndoHistory(
            noteUndoHistoryKey(useStore.getState().vault?.root, viewPathRef.current),
            existingView.state
          )
          saveNoteUndoFile(viewPathRef.current, existingView.state)
          rememberFoldsOf(noteFoldsKeyFor(viewPathRef.current), existingView.state)
        }
        if (
          existingView &&
          useStore.getState().editorViewRef === existingView
        ) {
          setEditorViewRef(null)
        }
        if (existingView) commitPendingEdits()
        existingView?.destroy()
        viewRef.current = null
        return
      }
      if (viewRef.current) return
      const vimCompartment = new Compartment()
      const editorKeymapCompartment = new Compartment()
      const markdownCompartment = new Compartment()
      const markdownSyntaxCompartment = new Compartment()
      const livePreviewCompartment = new Compartment()
      const harperCompartment = new Compartment()
      const lineNumbersCompartment = new Compartment()
      const wordWrapCompartment = new Compartment()
      const scrolloffCompartment = new Compartment()
      const drawSelectionCompartment = new Compartment()
      const tabSizeCompartment = new Compartment()
      const historyCompartment = new Compartment()
      const agentReviewCompartment = new Compartment()
      const noteCoverCompartment = new Compartment()
      agentReviewCompartmentRef.current = agentReviewCompartment
      noteCoverCompartmentRef.current = noteCoverCompartment
      vimCompartmentRef.current = vimCompartment
      harperCompartmentRef.current = harperCompartment
      editorKeymapCompartmentRef.current = editorKeymapCompartment
      markdownCompartmentRef.current = markdownCompartment
      markdownSyntaxCompartmentRef.current = markdownSyntaxCompartment
      livePreviewCompartmentRef.current = livePreviewCompartment
      lineNumbersCompartmentRef.current = lineNumbersCompartment
      wordWrapCompartmentRef.current = wordWrapCompartment
      scrolloffCompartmentRef.current = scrolloffCompartment
      drawSelectionCompartmentRef.current = drawSelectionCompartment
      tabSizeCompartmentRef.current = tabSizeCompartment
      historyCompartmentRef.current = historyCompartment
      const s0 = useStore.getState()
      const initialPath = findLeaf(s0.paneLayout, paneId)?.activeTab ?? null
      const initialContent = initialPath ? s0.noteContents[initialPath] ?? null : null
      const initialBody = initialContent?.body ?? ''
      const deferInitialRichMarkdown =
        initialBody.length >= LARGE_DOC_LIVE_PREVIEW_DEFER_CHARS && !s0.livePreview
      richMarkdownDeferredRef.current = deferInitialRichMarkdown
      const stateStartedAt = performance.now()
      viewPathRef.current = initialPath
      // A new editor starts on its note, so no earlier rename concerns it,
      // and no earlier disk change either.
      seenPathRewriteSeqRef.current = latestPathRewriteSeq(s0.recentPathRewrites)
      seenDiskRevisionRef.current = initialPath ? noteDiskRevision(initialPath) : 0
      followPathRewritesInNoteUndoHistories(s0.recentPathRewrites)
      const state = EditorState.create({
        doc: initialBody,
        extensions: [
          noteEditingLockExtension(() => ({ vault: useStore.getState().vault, path: viewPathRef.current })),
          noteEditorHostExtension(),
          // Outside the live-preview compartment, so toggling it keeps whether
          // the note is being edited or read.
          sourceRevealExtension,
          appMarkdownSnippetExtension(),
          vimCompartment.of(s0.vimMode ? vim() : []),
          // No text input outside Vim insert mode, so a CJK input method
          // cannot compose over motions (#84, #464). Reads the pref live.
          vimImeGuard(
            () => useStore.getState().vimBlockImeInNormalMode && !isTouchPrimaryDevice()
          ),
          historyCompartment.of(
            noteUndoHistoryFor(
              initialPath ? noteUndoHistoryKey(s0.vault?.root, initialPath) : null,
              initialBody
            )
          ),
          drawSelectionCompartment.of(cursorDrawSelection(s0.cursorBlink)),
          tabSizeCompartment.of([
            editorTabSize(s0.editorTabSize),
            listIndentWidth(s0.editorTabSize),
            listIndentGuidesExt(s0.listIndentGuides)
          ]),
          highlightActiveLine(),
          scrollerClickFocus,
          taskJumpHighlightField,
          yankHighlightExtension,
          vimVisualHighlightExtension,
          vimClipboardPasteExtension,
          editorImagePaste.of((files, view) => {
            void importPastedImagesRef.current?.(files, view)
          }),
          editorRecurrenceContext.of(() => ({ dailyDue: dailyDueForNote(viewPathRef.current) })),
          commentDecorationField,
          agentReviewCompartment.of([]),
          noteCoverCompartment.of(noteCoverEditorExtension(s0.noteCoverPlacement, noteCoverSlotSink)),
          wordWrapCompartment.of(s0.wordWrap ? EditorView.lineWrapping : []),
          scrolloffCompartment.of(scrollOff(s0.editorScrollOff)),
          markdownCompartment.of(
            deferInitialRichMarkdown
              ? []
              : markdownEditingExtensions(s0.showHeadingLevelLabels)
          ),
          markdownSyntaxCompartment.of(
            deferInitialRichMarkdown ? [] : markdownSyntaxHighlightExtensions()
          ),
          livePreviewCompartment.of(
            s0.livePreview && !deferInitialRichMarkdown
              ? currentWysiwygExtensions(initialPath)
              : []
          ),
          lineNumbersCompartment.of(lineNumberExtension(s0.lineNumberMode)),
          harperCompartment.of(
            s0.harperEnabled && harperSupported() ? harperExtensions(harperEditorConfig()) : []
          ),
          tooltips({ parent: document.body }),
          autocompletion({
            // Don't install @codemirror/autocomplete's stock keymap — it binds
            // mac-only `Alt-`` / `Alt-i` to completion and swallows the char
            // those combos type on AltGr-style layouts (#429). Our filtered
            // `completionKeymapExtension` (mounted below) covers the rest.
            defaultKeymap: false,
            override: [
              slashCommandSource,
              calloutTypeSource,
              taskFieldSource,
              dateShortcutSource,
              latexCommandSource,
              typstCommandSource,
              atNoteSource,
              frontmatterTagSource,
              hashtagSource,
              wikilinkSource,
              wikilinkHeadingSource,
              wikilinkBlockSource
            ],
            addToOptions: [{ render: slashCommandRender.render, position: 0 }],
            icons: false,
            optionClass: (completion) => {
              const kind = (completion as { _kind?: string })._kind
              if (kind === 'wikilink') return 'wikilink-cmd-option'
              if (kind === 'callout') return 'callout-cmd-option'
              return 'slash-cmd-option'
            }
          }),
          completionNavKeymap,
          completionKeymapExtension,
          editorKeymapCompartment.of(buildEditorKeymap(s0.vimMode, s0.keymapOverrides)),
          EditorView.domEventHandlers({
            mousedown: (event, view) => {
              const target = event.target as HTMLElement | null
              // Follow a Markdown link in live preview. A plain click follows a
              // *rendered* link (the cursor is outside it, so its `(url)` syntax
              // is hidden) — mirroring how `[[wikilinks]]` behave; clicking a
              // link the cursor is already inside edits it instead. Cmd/Ctrl-click
              // always follows (and reaches wikilinks too), gated to the primary
              // button so a macOS Ctrl+click right-click doesn't trigger it. (#201)
              if (event.button === 0 && !event.altKey && !event.shiftKey) {
                const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
                if (pos != null) {
                  const doc = view.state.doc.toString()
                  if (event.metaKey || event.ctrlKey) {
                    const link = linkRangeAtCursor(doc, pos)
                    // The modifier is the user's answer to "create it?": a
                    // link at a missing note creates it at once (#768).
                    if (
                      link &&
                      pointerOverRange(view, link.from, link.to, event.clientX, event.clientY) &&
                      followLinkTarget(link.target, { createWithoutAsking: true, kind: link.kind })
                    ) {
                      // Following the link ends its status-bar hover; a tap
                      // never sends the mouseleave that would (#820).
                      setHoveredLink(null)
                      event.preventDefault()
                      return true
                    }
                  } else {
                    const link = markdownLinkAt(doc, pos)
                    if (
                      link &&
                      useStore.getState().livePreview &&
                      pointerOverRange(view, link.from, link.to, event.clientX, event.clientY)
                    ) {
                      const sel = view.state.selection.main
                      const rendered = sel.to < link.from || sel.from > link.to
                      if (rendered && followLinkTarget(link.href)) {
                        setHoveredLink(null)
                        event.preventDefault()
                        return true
                      }
                    }
                  }
                }
              }
              const marker = target?.closest<HTMLElement>('.cm-comment-marker[data-comment-id]')
              const commentId = marker?.dataset.commentId
              if (!commentId) return false
              event.preventDefault()
              event.stopPropagation()
              setActivePane(paneId)
              setFocusedPanel('editor')
              setActiveCommentId(commentId)
              setCommentsOpen(true)
              setCommentDraft(null)
              setSelectionCommentAction(null)
              return true
            },
            // Show the link under the pointer in the status bar (browser-style).
            // Scoped to the pointer's line so this stays cheap on every move,
            // even in a large note (no full-document toString).
            mousemove: (event, view) => {
              const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
              if (pos == null) {
                setHoveredLink(null)
                return false
              }
              const line = view.state.doc.lineAt(pos)
              const link = linkRangeAtCursor(line.text, pos - line.from)
              const over =
                !!link &&
                pointerOverRange(
                  view,
                  line.from + link.from,
                  line.from + link.to,
                  event.clientX,
                  event.clientY
                )
              setHoveredLink(over && link ? link.target : null)
              // Resting on a [[wikilink]] opens its note in the link popover.
              // Not while a button is down (a selection drag crossing a link),
              // and not for `[[...]]` inside code, which is text.
              const from = line.from + (link?.from ?? 0)
              if (
                over &&
                link?.kind === 'wikilink' &&
                event.buttons === 0 &&
                !isInsideCode(view.state, from)
              ) {
                const to = line.from + link.to
                pointerOverWikilink(link.target, viewPathRef.current, () => rangeRect(view, from, to))
              } else {
                pointerLeftWikilink()
              }
              return false
            },
            mouseleave: () => {
              setHoveredLink(null)
              pointerLeftWikilink()
              return false
            },
            click: (event) => {
              const target = event.target as HTMLElement | null
              const marker = target?.closest<HTMLElement>('.cm-comment-marker[data-comment-id]')
              const commentId = marker?.dataset.commentId
              if (!commentId) return false
              event.preventDefault()
              event.stopPropagation()
              setActivePane(paneId)
              setFocusedPanel('editor')
              setActiveCommentId(commentId)
              setCommentsOpen(true)
              setCommentDraft(null)
              setSelectionCommentAction(null)
              return true
            },
            paste: (event, view) => {
              const files = pastedNoteImagesFromClipboard(event.clipboardData)
              if (files.length === 0) return false
              event.preventDefault()
              event.stopPropagation()
              void importPastedImagesRef.current?.(files, view)
              return true
            },
            keydown: (event, view) => {
              const state = useStore.getState()
              if (editorOpensKeyboardContextMenu(event, { vimMode: state.vimMode, mac: isMacPlatform() })) {
                event.preventDefault()
                event.stopPropagation()
                openEditorContextMenu()
                return true
              }
              if (
                event.key === 'm' &&
                !event.metaKey &&
                !event.ctrlKey &&
                !event.altKey &&
                !event.shiftKey &&
                state.vimMode
              ) {
                const cm = getCM(view)
                const insertMode = !!cm?.state.vim?.insertMode
                const sel = view.state.selection.main
                // A pending sequence owns the next key: `v f m` jumps to the
                // next `m`, it does not open the menu (#568).
                if (!insertMode && !sel.empty && !isVimAwaitingArgument(view)) {
                  event.preventDefault()
                  event.stopPropagation()
                  openEditorContextMenu()
                  return true
                }
              }
              if (event.key !== 'Escape') return false
              if (!state.vimMode) return false
              const cm = getCM(view)
              if (!cm?.state.vim?.insertMode) return false
              event.preventDefault()
              event.stopPropagation()
              Vim.exitInsertMode(cm as Parameters<typeof Vim.exitInsertMode>[0], true)
              return true
            }
          }),
          EditorView.updateListener.of((upd) => {
            if (upd.selectionSet || upd.docChanged || upd.focusChanged || upd.viewportChanged || upd.geometryChanged) {
              scheduleSelectionCommentAction(upd.view)
            }
            if (viewPathRef.current && upd.transactions.some(changesFolds)) {
              rememberFoldsOf(noteFoldsKeyFor(viewPathRef.current), upd.state)
            }
            if (upd.viewportChanged || upd.geometryChanged) {
              schedulePreviewSyncFromEditorViewport()
            }
            if (
              (upd.selectionSet || upd.docChanged) &&
              useStore.getState().editorViewRef === upd.view
            ) {
              useStore
                .getState()
                .setEditorCursorPosition(
                  editorCursorPosition(upd.state),
                  modeRef.current === 'preview' || inTableRef.current
                    ? null
                    : editorSelectionWords(upd.state)
                )
            }
            if (!upd.docChanged) return
            if (upd.transactions.some((tr: Transaction) => tr.annotation(programmatic))) return
            const path = viewPathRef.current
            if (!path) return
            updateNoteBody(path, upd.state.doc.toString())
          })
        ]
      })
      recordRendererPerf('editor.mount.state', performance.now() - stateStartedAt, {
        chars: initialBody.length,
        deferred: deferInitialRichMarkdown
      })
      const viewStartedAt = performance.now()
      const view = new EditorView({ state, parent: el })
      recordRendererPerf('editor.mount.view', performance.now() - viewStartedAt, {
        chars: initialBody.length,
        deferred: deferInitialRichMarkdown
      })
      viewRef.current = view
      viewPathRef.current = initialPath
      inTableRef.current = false
      // A table widget keeps its events from the editor's own handlers, and
      // moving in or out of a cell need not change the editor's selection.
      view.contentDOM.addEventListener('focusin', (event) => {
        const inTable = !!(event.target as Element | null)?.closest?.('.cm-table-widget')
        if (inTable === inTableRef.current) return
        inTableRef.current = inTable
        const store = useStore.getState()
        if (store.editorViewRef !== view) return
        store.setEditorSelectionWords(inTable ? null : editorSelectionWords(view.state))
      })
      loadNoteUndoFile(
        view,
        historyCompartment,
        initialPath,
        () => viewRef.current === view && viewPathRef.current === initialPath
      )
      registerNoteEditor(view, () => viewPathRef.current, paneId)
      if (initialPath) {
        followPathRewritesInNoteFolds(s0.recentPathRewrites)
        restoreNoteFolds(view, recallNoteFolds(noteFoldsKeyFor(initialPath)))
      }
      if (initialContent && useStore.getState().activePaneId === paneId) {
        setEditorViewRef(view)
      }
      if (deferInitialRichMarkdown && initialPath) {
        deferredLivePreviewTimerRef.current = setTimeout(() => {
          deferredLivePreviewTimerRef.current = null
          if (viewRef.current !== view) return
          if (viewPathRef.current !== initialPath) return
          richMarkdownDeferredRef.current = false
          const restoreEffects = [
            markdownCompartment.reconfigure(
              markdownEditingExtensions(useStore.getState().showHeadingLevelLabels)
            ),
            markdownSyntaxCompartment.reconfigure(markdownSyntaxHighlightExtensions())
          ]
          if (useStore.getState().livePreview) {
            restoreEffects.push(
              livePreviewCompartment.reconfigure(currentWysiwygExtensions(initialPath))
            )
          }
          view.dispatch({ effects: restoreEffects })
          // Folding arrives with the markdown support, so the note's folds can too.
          restoreNoteFolds(view, recallNoteFolds(noteFoldsKeyFor(initialPath)))
        }, LARGE_DOC_LIVE_PREVIEW_DEFER_MS)
      }
    },
    [
      currentWysiwygExtensions,
      openEditorContextMenu,
      paneId,
      rememberCurrentTabScroll,
      schedulePreviewSyncFromEditorViewport,
      scheduleSelectionCommentAction,
      setActiveCommentId,
      setActivePane,
      setEditorViewRef,
      setFocusedPanel,
      updateNoteBody
    ]
  )

  // The note on screen is never left, so nothing above would save its undo
  // history when the app quits. The host finishes the write after the window
  // is gone, the same way it finishes the note saves fired from here. (#793)
  useEffect(() => {
    const save = (): void => {
      const view = viewRef.current
      if (view) saveNoteUndoFile(viewPathRef.current, view.state)
      if (view && viewPathRef.current) {
        rememberFoldsOf(noteFoldsKeyFor(viewPathRef.current), view.state)
      }
    }
    window.addEventListener('beforeunload', save)
    return () => window.removeEventListener('beforeunload', save)
  }, [])

  // Register our view as the focused editor whenever our pane is active.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (isActive && content) {
      setEditorViewRef(view)
      // Preview hides the editor and keeps its selection for the way back.
      // Nothing looks selected there, so the count is the whole note's again.
      if (mode === 'preview' || inTableRef.current) {
        useStore.getState().setEditorSelectionWords(null)
      }
      return
    }
    if (useStore.getState().editorViewRef === view) {
      setEditorViewRef(null)
    }
  }, [isActive, setEditorViewRef, activeTab, content?.path, mode])

  useEffect(() => {
    const refresh = (): void => scheduleSelectionCommentAction()
    window.addEventListener('resize', refresh)
    window.addEventListener('scroll', refresh, true)
    return () => {
      window.removeEventListener('resize', refresh)
      window.removeEventListener('scroll', refresh, true)
    }
  }, [scheduleSelectionCommentAction])

  // Sync CM doc to external content changes (file watcher, peer panes, tab switch).
  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view) return
    const nextPath = content?.path ?? null
    const nextBody = content?.body ?? ''
    const prevPath = viewPathRef.current
    const pathChanged = prevPath !== nextPath
    const vaultRoot = useStore.getState().vault?.root ?? ''
    // A new path is not always a new note. When the note on screen was renamed
    // or moved (or its folder was), this editor is already showing the right
    // document, and treating it as a tab switch threw the caret to the top,
    // reset the scroll and dropped the undo history of a note nobody left.
    // The store logs every such rewrite in the same update that changes the
    // path, so a path change it explains is the same note.
    const rewrites = useStore.getState().recentPathRewrites
    const renamed =
      pathChanged &&
      prevPath !== null &&
      nextPath !== null &&
      pathAfterRewrites(rewrites, vaultRoot, prevPath, seenPathRewriteSeqRef.current) === nextPath
    seenPathRewriteSeqRef.current = latestPathRewriteSeq(rewrites)
    const switched = pathChanged && !renamed
    const bodyChanged =
      switched ||
      view.state.doc.length !== nextBody.length ||
      view.state.doc.toString() !== nextBody
    // The file changing on disk under the note on screen, as opposed to a
    // peer pane or a rename rewrite: the store bumps the note's disk revision
    // in the same update. Re-baseline on every path change, so a disk change
    // a note took while off screen (already handled by the set-aside history)
    // is not counted again when it comes back.
    const diskRevision = nextPath ? noteDiskRevision(nextPath) : 0
    const fromDisk = isDiskChange({
      pathChanged,
      bodyChanged,
      diskRevision,
      seenDiskRevision: seenDiskRevisionRef.current
    })
    seenDiskRevisionRef.current = diskRevision
    if (!pathChanged && !bodyChanged) return
    // While the editor still holds the outgoing note: a shortcut that leaves it
    // from a table cell does not take the focus out of the cell first.
    if (switched && prevPath) commitPendingEdits()
    followPathRewritesInNoteUndoHistories(rewrites)
    followPathRewritesInNoteFolds(rewrites)
    if (renamed && prevPath && nextPath) {
      // The remembered caret and scroll follow the note. The restore effect
      // below must not run for this path change at all: it re-applies the
      // remembered offsets on the next frame too, by which time the rename's
      // heading rewrite has usually shifted the text under them.
      const remembered = recallTabScroll(prevPath)
      if (remembered) rememberTabScroll(nextPath, remembered)
      forgetTabScroll(prevPath)
      lastRestoredPathRef.current = nextPath
      // A history saved under the old name would never be asked for again.
      forgetNoteUndoFile(prevPath)
    }
    if (deferredLivePreviewTimerRef.current != null) {
      clearTimeout(deferredLivePreviewTimerRef.current)
      deferredLivePreviewTimerRef.current = null
    }
    // Preserve selection on in-place body changes (peer pane edits,
    // external file watcher); jump to the start when switching tabs.
    const sel = view.state.selection.main
    const clampedAnchor = Math.min(sel.anchor, nextBody.length)
    const clampedHead = Math.min(sel.head, nextBody.length)
    const markdownCompartment = markdownCompartmentRef.current
    const markdownSyntaxCompartment = markdownSyntaxCompartmentRef.current
    const livePreviewCompartment = livePreviewCompartmentRef.current
    const livePreviewEnabled = useStore.getState().livePreview
    const deferRichMarkdown =
      switched &&
      nextBody.length >= LARGE_DOC_LIVE_PREVIEW_DEFER_CHARS &&
      !livePreviewEnabled &&
      !!markdownCompartment &&
      !!markdownSyntaxCompartment
    const effects: StateEffect<unknown>[] = []
    // Another note is read until the editor takes the focus (on desktop, the
    // focus every opener hands over right after), unless it holds it now.
    if (switched) effects.push(sourceRevealForNewNote(view))
    if (deferRichMarkdown && markdownCompartment && markdownSyntaxCompartment) {
      richMarkdownDeferredRef.current = true
      effects.push(
        markdownCompartment.reconfigure([]),
        markdownSyntaxCompartment.reconfigure([])
      )
      if (livePreviewCompartment) effects.push(livePreviewCompartment.reconfigure([]))
    } else if (
      richMarkdownDeferredRef.current &&
      markdownCompartment &&
      markdownSyntaxCompartment
    ) {
      richMarkdownDeferredRef.current = false
      effects.push(
        markdownCompartment.reconfigure(
          markdownEditingExtensions(useStore.getState().showHeadingLevelLabels)
        ),
        markdownSyntaxCompartment.reconfigure(markdownSyntaxHighlightExtensions())
      )
      if (livePreviewEnabled && livePreviewCompartment) {
        effects.push(livePreviewCompartment.reconfigure(currentWysiwygExtensions(nextPath)))
      }
    }
    const dispatchStartedAt = performance.now()
    // While the editor still holds the outgoing note: its undo history is set
    // aside under that note, to be handed back when it returns. (#793)
    if (switched && prevPath) {
      setAsideNoteUndoHistory(noteUndoHistoryKey(vaultRoot, prevPath), view.state)
      saveNoteUndoFile(prevPath, view.state)
      rememberFoldsOf(noteFoldsKey(vaultRoot, prevPath), view.state)
    }
    // Read before the swap: nothing the swap sets off may speak for the
    // incoming note's folds first.
    const incomingFolds =
      switched && nextPath ? recallNoteFolds(noteFoldsKey(vaultRoot, nextPath)) : null
    viewPathRef.current = nextPath
    refreshNoteEditingLock(view)
    // The same note changed underneath the editor (another pane typed, a
    // rename rewrote its title heading or a link, the file changed on disk):
    // say only what changed. A whole-document replace makes CodeMirror map the
    // caret and every undo step through "everything", which clamps the one and
    // empties the other. Text with carriage returns keeps the whole replace:
    // CodeMirror folds `\r\n` into one line break, so offsets in it are not
    // offsets in the document.
    const inPlaceChange =
      !switched && bodyChanged && !nextBody.includes('\r')
        ? minimalTextChange(view.state.doc.toString(), nextBody)
        : null
    if (bodyChanged || effects.length > 0) {
      view.dispatch({
        changes: !bodyChanged
          ? undefined
          : inPlaceChange ?? { from: 0, to: view.state.doc.length, insert: nextBody },
        annotations: [
          noteEditingSync.of(true),
          programmatic.of(true),
          skipOrderedListRenumber.of(true),
          // A programmatic swap (tab switch / external file sync) must never be
          // undoable: otherwise Cmd+Z reverts the editor to the other document
          // and the resulting change saves it over the current note (#247).
          Transaction.addToHistory.of(false)
        ],
        effects: effects.length > 0 ? effects : undefined,
        // A small change carries the selection along by itself.
        selection: switched
          ? { anchor: 0 }
          : inPlaceChange || !bodyChanged
            ? undefined
            : { anchor: clampedAnchor, head: clampedHead }
      })
    }
    if (fromDisk) {
      // The text came from disk (a sync tool, an external editor, a script),
      // not from anyone in this app. The user's undo steps were mapped through
      // the change and still apply, but onto text nobody here wrote: undoing
      // one made a document neither the user nor the other program ever had,
      // and the save that follows every edit wrote it to disk (#852). A note
      // reopened after such a change already starts clean; one that never left
      // the screen now does too. The caret and scroll stay where they are.
      const historyCompartment = historyCompartmentRef.current
      if (historyCompartment) resetUndoHistory(view, historyCompartment)
    }
    if (switched) {
      // Switching notes: also drop the previous note's undo history so undo
      // can't cross the boundary at all. There's no "clear history" command, so
      // remove the history field then re-add it (#247): empty, or holding the
      // incoming note's own history if it was set aside and the note still
      // reads as it did then (#793).
      const historyCompartment = historyCompartmentRef.current
      if (historyCompartment) {
        view.dispatch({ effects: historyCompartment.reconfigure([]) })
        view.dispatch({
          effects: historyCompartment.reconfigure(
            noteUndoHistoryFor(nextPath ? noteUndoHistoryKey(vaultRoot, nextPath) : null, nextBody)
          )
        })
        loadNoteUndoFile(
          view,
          historyCompartment,
          nextPath,
          () => viewRef.current === view && viewPathRef.current === nextPath
        )
      }
      // Before the remembered scroll is put back below, which was measured
      // with these folds closed.
      restoreNoteFolds(view, incomingFolds)
    }
    if (switched && pendingJumpLocation?.path !== nextPath) {
      // Clear scroll on a genuine tab switch; the activation effect below
      // restores a remembered position afterward when there is one.
      view.scrollDOM.scrollTop = 0
      previewScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' })
    }
    recordRendererPerf('editor.doc.sync', performance.now() - dispatchStartedAt, {
      chars: nextBody.length,
      deferred: deferRichMarkdown,
      pathChanged: switched
    })
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        recordRendererPerf('editor.doc.paint-latency', performance.now() - dispatchStartedAt, {
          chars: nextBody.length,
          deferred: deferRichMarkdown,
          pathChanged: switched
        })
      })
    })
    viewPathRef.current = nextPath
    if (
      deferRichMarkdown &&
      markdownCompartment &&
      markdownSyntaxCompartment &&
      nextPath
    ) {
      deferredLivePreviewTimerRef.current = setTimeout(() => {
        deferredLivePreviewTimerRef.current = null
        if (viewRef.current !== view) return
        if (viewPathRef.current !== nextPath) return
        richMarkdownDeferredRef.current = false
        const restoreEffects = [
          markdownCompartment.reconfigure(
            markdownEditingExtensions(useStore.getState().showHeadingLevelLabels)
          ),
          markdownSyntaxCompartment.reconfigure(markdownSyntaxHighlightExtensions())
        ]
        if (useStore.getState().livePreview && livePreviewCompartment) {
          restoreEffects.push(
            livePreviewCompartment.reconfigure(currentWysiwygExtensions(viewPathRef.current))
          )
        }
        view.dispatch({
          effects: restoreEffects
        })
        // Folding arrives with the markdown support, so the note's folds can too.
        restoreNoteFolds(view, recallNoteFolds(noteFoldsKeyFor(nextPath)))
      }, LARGE_DOC_LIVE_PREVIEW_DEFER_MS)
    }
  }, [content?.body, content?.path, livePreview, pendingJumpLocation?.path, currentWysiwygExtensions])

  useEffect(() => {
    if (!content) return
    void loadNoteComments(content.path)
  }, [content?.path, loadNoteComments])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: commentDecorationEffect.of({
        comments,
        activeId: activeCommentId
      })
    })
  }, [activeCommentId, comments, content?.path])

  // Toggle Vim / live-preview / line-numbers via compartments.
  useEffect(() => {
    const view = viewRef.current
    const comp = vimCompartmentRef.current
    if (!view || !comp) return
    const effects = [comp.reconfigure(vimMode ? vim() : [])]
    const keymapComp = editorKeymapCompartmentRef.current
    if (keymapComp) effects.push(keymapComp.reconfigure(buildEditorKeymap(vimMode, tabNavOverrides)))
    view.dispatch({ effects })
  }, [vimMode, tabNavOverrides])
  useEffect(() => {
    const view = viewRef.current
    const comp = harperCompartmentRef.current
    if (!view || !comp) return
    // Off is an empty compartment, so a disabled Harper costs the editor
    // nothing. A dialect or rule change rebuilds the extension, which runs the
    // linter again against the reconfigured session.
    view.dispatch({
      effects: comp.reconfigure(
        harperEnabled && harperSupported() ? harperExtensions(harperEditorConfig()) : []
      )
    })
  }, [harperEnabled, harperDialect, harperLintConfig])
  useEffect(() => {
    const view = viewRef.current
    if (!view || !harperEnabled) return
    // A dictionary or ignore change that arrived from outside this device
    // (Cloud sync, a vault switch) must show up without waiting for an edit.
    // The echo of this device's own `zg` is already in the session.
    const json = JSON.stringify(harperVaultState ?? { words: [], ignoredLints: [] })
    if (json === harperSeenVaultState()) return
    view.dispatch({ effects: harperRefresh.of() })
  }, [harperEnabled, harperVaultState])
  useLayoutEffect(() => {
    const view = viewRef.current
    const comp = livePreviewCompartmentRef.current
    if (!view || !comp || agentReview.session) return
    if (deferredLivePreviewTimerRef.current != null) {
      if (livePreview) {
        clearTimeout(deferredLivePreviewTimerRef.current)
        deferredLivePreviewTimerRef.current = null
        richMarkdownDeferredRef.current = false
        const effects: StateEffect<unknown>[] = []
        const markdownCompartment = markdownCompartmentRef.current
        const markdownSyntaxCompartment = markdownSyntaxCompartmentRef.current
        if (markdownCompartment) {
          effects.push(
            markdownCompartment.reconfigure(
              markdownEditingExtensions(useStore.getState().showHeadingLevelLabels)
            )
          )
        }
        if (markdownSyntaxCompartment) {
          effects.push(
            markdownSyntaxCompartment.reconfigure(markdownSyntaxHighlightExtensions())
          )
        }
        effects.push(comp.reconfigure(currentWysiwygExtensions(viewPathRef.current)))
        view.dispatch({ effects })
      }
      return
    }
    view.dispatch({
      effects: comp.reconfigure(
        livePreview ? currentWysiwygExtensions(viewPathRef.current) : []
      )
    })
    // `typstPreamble` is in the deps so retagging a note — or editing the
    // preamble note it points at — reconfigures this pane and repaints its
    // formulas with the new definitions. (#486)
  }, [livePreview, renderTablesInLivePreview, detectCodeLanguages, mathRenderer, typstPreamble, diagramTheme.key, currentWysiwygExtensions])
  useEffect(() => {
    const view = viewRef.current
    const comp = markdownCompartmentRef.current
    if (!view || !comp || richMarkdownDeferredRef.current) return
    view.dispatch({
      effects: comp.reconfigure(markdownEditingExtensions(showHeadingLevelLabels))
    })
  }, [showHeadingLevelLabels])
  useEffect(() => {
    const view = viewRef.current
    const comp = lineNumbersCompartmentRef.current
    if (!view || !comp) return
    view.dispatch({ effects: comp.reconfigure(lineNumberExtension(lineNumberMode)) })
  }, [lineNumberMode])
  useEffect(() => {
    const view = viewRef.current
    const comp = noteCoverCompartmentRef.current
    if (!view || !comp) return
    view.dispatch({
      effects: comp.reconfigure(noteCoverEditorExtension(noteCoverPlacement, noteCoverSlotSink))
    })
  }, [noteCoverPlacement, noteCoverSlotSink])
  useEffect(() => {
    const view = viewRef.current
    const comp = wordWrapCompartmentRef.current
    if (!view || !comp) return
    view.dispatch({
      effects: comp.reconfigure(wordWrap ? EditorView.lineWrapping : [])
    })
  }, [wordWrap])
  useEffect(() => {
    const view = viewRef.current
    const comp = scrolloffCompartmentRef.current
    if (!view || !comp) return
    view.dispatch({ effects: comp.reconfigure(scrollOff(editorScrollOff)) })
  }, [editorScrollOff])
  useEffect(() => {
    const view = viewRef.current
    const comp = drawSelectionCompartmentRef.current
    if (!view || !comp) return
    view.dispatch({ effects: comp.reconfigure(cursorDrawSelection(cursorBlink)) })
  }, [cursorBlink])
  useEffect(() => {
    const view = viewRef.current
    const comp = tabSizeCompartmentRef.current
    if (!view || !comp) return
    view.dispatch({
      effects: comp.reconfigure([
        editorTabSize(editorTabSizeValue),
        listIndentWidth(editorTabSizeValue),
        listIndentGuidesExt(listIndentGuidesOn)
      ])
    })
  }, [editorTabSizeValue, listIndentGuidesOn])

  // Re-measure CM on prefs that change line geometry.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const raf = requestAnimationFrame(() => view.requestMeasure())
    return () => cancelAnimationFrame(raf)
  }, [
    editorFontSize,
    editorLineHeight,
    lineNumberMode,
    textFont,
    mode,
    connectionsOpen,
    content?.path
  ])

  // Scroll sync between editor + preview when split mode is on.
  useEffect(() => {
    if (mode !== 'split' || !content) return
    const editorEl = viewRef.current?.scrollDOM
    const previewEl = previewScrollRef.current
    if (!editorEl || !previewEl) return

    splitScrollLeadRef.current = null
    splitScrollDriverRef.current = 'editor'
    // A scroll in the pane that does not lead is the echo of our own sync, or
    // of the editor settling onto it, and goes no further. Any other scroll is
    // the reader's (wheel, scrollbar, keys, the caret scrolled into view): that
    // pane leads and the other follows it.
    const onEditorScroll = (): void => {
      if (splitScrollEchoes(splitScrollLeadRef.current, 'editor', performance.now())) return
      leadSplitScroll('editor', true)
      if (!canSyncPreviewFromEditorViewport()) return
      syncPreviewToEditorScroll()
    }
    const onPreviewScroll = (): void => {
      if (ignorePreviewScrollRef.current) {
        ignorePreviewScrollRef.current = false
        return
      }
      if (splitScrollEchoes(splitScrollLeadRef.current, 'preview', performance.now())) return
      leadSplitScroll('preview', true)
      if (!canSyncPreviewFromEditorViewport()) return
      syncEditorToPreviewScroll()
    }
    // Input that scrolls a pane claims it before the scroll events arrive, so
    // an echo landing in the same frame is already known for one. Typing makes
    // the editor the pane last driven without taking the lead; a click does
    // neither.
    const leadEditor = (): void => leadSplitScroll('editor', true)
    const leadPreview = (): void => leadSplitScroll('preview', true)
    const typedInEditor = (): void => {
      splitScrollDriverRef.current = 'editor'
    }
    editorEl.addEventListener('scroll', onEditorScroll, { passive: true })
    previewEl.addEventListener('scroll', onPreviewScroll, { passive: true })
    editorEl.addEventListener('wheel', leadEditor, { passive: true })
    previewEl.addEventListener('wheel', leadPreview, { passive: true })
    editorEl.addEventListener('touchstart', leadEditor, { passive: true })
    previewEl.addEventListener('touchstart', leadPreview, { passive: true })
    editorEl.addEventListener('keydown', typedInEditor)
    previewEl.addEventListener('keydown', leadPreview)
    const raf = requestAnimationFrame(() => {
      if (!canSyncPreviewFromEditorViewport()) return
      syncPreviewToEditorScroll()
    })
    return () => {
      cancelAnimationFrame(raf)
      editorEl.removeEventListener('scroll', onEditorScroll)
      previewEl.removeEventListener('scroll', onPreviewScroll)
      editorEl.removeEventListener('wheel', leadEditor)
      previewEl.removeEventListener('wheel', leadPreview)
      editorEl.removeEventListener('touchstart', leadEditor)
      previewEl.removeEventListener('touchstart', leadPreview)
      editorEl.removeEventListener('keydown', typedInEditor)
      previewEl.removeEventListener('keydown', leadPreview)
      ignorePreviewScrollRef.current = false
      splitScrollLeadRef.current = null
      outlinePreviewSyncLockUntilRef.current = 0
    }
  }, [
    canSyncPreviewFromEditorViewport,
    content?.path,
    editorHydration?.path,
    editorHydration?.ready,
    leadSplitScroll,
    mode,
    syncEditorToPreviewScroll,
    syncPreviewToEditorScroll
  ])

  // Apply pendingJumpLocation — only for the active pane.
  useEffect(() => {
    if (!isActive) return
    if (!content || !pendingJumpLocation || pendingJumpLocation.path !== content.path) return
    if (mode === 'preview') {
      // Reading mode stays reading mode: a heading or block link, a search hit
      // and Ctrl+O land the rendered preview on the spot instead of dropping
      // the reader into the editor. Only a task jump still needs the editor,
      // for the highlight it paints on the line. (android#74)
      const plan = planPreviewJump(pendingJumpLocation, content.body)
      if (plan.kind === 'edit') {
        applyPaneMode('edit', { landing: 'caller' })
        return
      }
      const previewEl = previewScrollRef.current
      const rendered = previewShowsNote(previewEl, content.path)
      if (plan.kind === 'restore') {
        previewRestoreTargetRef.current = { path: content.path, top: plan.top }
        if (rendered && previewEl) {
          previewEl.scrollTop = plan.top
          lastProgrammaticPreviewTopRef.current = previewEl.scrollTop
        }
      } else if (rendered && scrollPreviewToSourceLine(plan.line)) {
        previewRestoreTargetRef.current = null
      } else {
        pendingPreviewLineRef.current = { path: content.path, line: plan.line }
      }
      clearPendingJumpLocation()
      return
    }
    const raf = requestAnimationFrame(() => {
      const view = viewRef.current
      if (!view) return
      const docLength = view.state.doc.length
      const anchor = Math.max(0, Math.min(docLength, pendingJumpLocation.editorSelectionAnchor))
      const head = Math.max(0, Math.min(docLength, pendingJumpLocation.editorSelectionHead))
      const scrollMode = pendingJumpLocation.editorScrollMode ?? 'preserve'
      const highlightEffects = pendingJumpLocation.highlightLine
        ? [taskJumpHighlightEffect.of(anchor)]
        : []
      if (scrollMode === 'preserve') {
        view.dispatch({
          selection: { anchor, head },
          effects: highlightEffects
        })
        view.scrollDOM.scrollTop = pendingJumpLocation.editorScrollTop
      } else {
        view.dispatch({
          selection: { anchor, head },
          effects: [
            EditorView.scrollIntoView(anchor, {
              y: scrollMode,
              yMargin: scrollMode === 'start' ? OUTLINE_JUMP_TOP_MARGIN : 0
            }),
            ...highlightEffects
          ]
        })
      }
      if (pendingJumpLocation.highlightLine) {
        if (taskJumpHighlightTimerRef.current) clearTimeout(taskJumpHighlightTimerRef.current)
        taskJumpHighlightTimerRef.current = setTimeout(() => {
          if (viewRef.current === view) view.dispatch({ effects: taskJumpHighlightEffect.of(null) })
          taskJumpHighlightTimerRef.current = null
        }, TASK_JUMP_HIGHLIGHT_MS)
      }
      previewScrollRef.current?.scrollTo({
        top: pendingJumpLocation.previewScrollTop,
        behavior: 'auto'
      })
      clearPendingJumpLocation()
    })
    return () => cancelAnimationFrame(raf)
  }, [
    applyPaneMode,
    isActive,
    mode,
    content?.path,
    clearPendingJumpLocation,
    pendingJumpLocation,
    scrollPreviewToSourceLine
  ])

  useEffect(() => {
    return () => {
      if (taskJumpHighlightTimerRef.current) clearTimeout(taskJumpHighlightTimerRef.current)
    }
  }, [])

  /** The press under way is a finger's, not a mouse's. */
  const fingerPressRef = useRef(false)
  /** The coming change of pane or panel was made by a finger on the note. */
  const fingerClaimRef = useRef(false)

  // Focus the CM view when activePane → this pane AND focusedPanel === 'editor'.
  useEffect(() => {
    // A finger on something in the note (a fold arrow, a checkbox) claims the
    // pane but not the keyboard. Focusing here raised the soft keyboard over
    // the note and scrolled to a caret that was still at its start, before the
    // control under the finger heard of the tap. A tap into the text needs no
    // help from here: the browser focuses it, with the caret under the finger.
    const claimedByFinger = fingerClaimRef.current
    fingerClaimRef.current = false
    if (claimedByFinger) return
    if (!isActive) return
    if (focusedPanel !== 'editor') return
    // A freshly created note focuses its title-rename field first (#214). That
    // input's onFocus flips focusedPanel to 'editor', which re-runs this effect
    // — don't bounce focus out of the title field and into the body H1. The
    // editor takes focus explicitly once the rename is committed (Enter/Escape).
    const active = document.activeElement
    if (active instanceof HTMLElement && active.dataset.noteTitleInput != null) return
    viewRef.current?.focus()
  }, [isActive, focusedPanel])

  // Flush save on unmount for whatever tab we currently hold. Tracking
  // `activeTab` in a ref keeps the cleanup reading the latest value
  // even though it only runs when the pane unmounts.
  const activeTabRef = useRef<string | null>(activeTab)
  activeTabRef.current = activeTab
  useEffect(() => {
    return () => {
      const path = activeTabRef.current
      if (!path) return
      if (useStore.getState().noteDirty[path]) {
        void persistNote(path)
      }
    }
  }, [persistNote])

  /* ---------- Tab strip DnD ---------- */
  const getTabDropInfo = useCallback(
    (
      payload: DragPayload | null,
      targetPath: string,
      targetEl: HTMLElement,
      clientX: number
    ): { dragPath: string; sourcePaneId?: string; targetPath: string; position: 'before' | 'after' } | null => {
      if (!payload || payload.kind !== 'note') return null
      if (payload.path === targetPath && payload.sourcePaneId === paneId) return null
      const rect = targetEl.getBoundingClientRect()
      return {
        dragPath: payload.path,
        sourcePaneId: payload.sourcePaneId,
        targetPath,
        position: clientX < rect.left + rect.width / 2 ? 'before' : 'after'
      }
    },
    [paneId]
  )

  /* ---------- Pane body DnD ---------- */
  const computePaneEdge = useCallback((clientX: number, clientY: number): PaneEdge => {
    const rect = paneBodyRef.current?.getBoundingClientRect()
    if (!rect) return 'center'
    return inferPaneDropEdge(rect, clientX, clientY)
  }, [])

  const handlePaneBodyDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (hasZenAssetItem(e)) {
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'copy'
        setAssetDropActive(true)
        setPaneDropEdge(null)
        setTabDropIndicator(null)
        setImageDropIndicatorTop(null)
        return
      }
      if (hasZenItem(e)) {
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'move'
        setPaneDropEdge(tabsEnabled ? computePaneEdge(e.clientX, e.clientY) : 'center')
        setTabDropIndicator(null)
        return
      }
      if (hasImageBlockDragPayload(e.dataTransfer)) {
        const imageBlock = readImageBlockDragPayload(e.dataTransfer)
        const view = viewRef.current
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'move'
        if (imageBlock && view && editorSurfaceRef.current) {
          const placement = getImageBlockDropPlacement(view, imageBlock, {
            x: e.clientX,
            y: e.clientY
          })
          const indicatorRect = placement ? view.coordsAtPos(placement.indicatorPos) : null
          const surfaceRect = editorSurfaceRef.current.getBoundingClientRect()
          setImageDropIndicatorTop(
            indicatorRect ? Math.max(0, indicatorRect.top - surfaceRect.top) : null
          )
        } else {
          setImageDropIndicatorTop(null)
        }
        setPaneDropEdge(null)
        return
      }
      if (!hasDroppedFiles(e.dataTransfer)) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'copy'
      // Show the "drop to attach" border only for importable attachments.
      // Markdown files open as a note (handled at the window level), so they
      // shouldn't flash an import affordance around the current note.
      setAssetDropActive(dragHasAttachmentFile(e.dataTransfer))
      setPaneDropEdge(null)
      setImageDropIndicatorTop(null)
    },
    [computePaneEdge, tabsEnabled]
  )

  const insertImportedAssets = useCallback(
    async (
      imported: ImportedAsset[],
      coords?: { x: number; y: number },
      targetView = viewRef.current
    ) => {
      if (imported.length === 0) return
      const view = targetView
      if (!view) return
      let insertAt = view.state.selection.main.head
      if (coords) insertAt = view.posAtCoords(coords) ?? insertAt
      const doc = view.state.doc
      const before = insertAt > 0 ? doc.sliceString(insertAt - 1, insertAt) : ''
      const after = insertAt < doc.length ? doc.sliceString(insertAt, insertAt + 1) : ''
      const insert = formatImportedAssetsForInsertion(imported, before, after)
      // The files are on disk, but the listing that would carry them lands
      // after the embeds; until then each embed would say its file is not on
      // this device.
      indexImportedAssets(imported)
      view.dispatch({
        changes: { from: insertAt, to: insertAt, insert },
        selection: { anchor: insertAt + insert.length }
      })
      await refreshNotes()
      setFocusedPanel('editor')
      view.focus()
    },
    [indexImportedAssets, refreshNotes, setFocusedPanel]
  )

  const insertExistingVaultAssets = useCallback(
    async (paths: string[], coords?: { x: number; y: number }) => {
      const byPath = new Map<string, AssetMeta>(assetFiles.map((asset) => [asset.path, asset]))
      const imported = paths
        .map((path) => byPath.get(path))
        .filter((asset): asset is AssetMeta => !!asset)
        .map(importedAssetForExistingVaultAsset)
      await insertImportedAssets(imported, coords)
    },
    [assetFiles, insertImportedAssets]
  )

  const importDroppedFiles = useCallback(
    async (sourcePaths: string[], coords?: { x: number; y: number }) => {
      if (!content || !vault || sourcePaths.length === 0) return
      try {
        const imported = await window.zen.importFilesToNote(content.path, sourcePaths)
        await insertImportedAssets(imported, coords)
      } catch (err) {
        window.alert((err as Error).message)
      }
    },
    [content, insertImportedAssets, vault]
  )

  const importPastedImages = useCallback(
    async (files: File[], view: EditorView) => {
      if (!viewPathRef.current || files.length === 0) return
      try {
        const imported: ImportedAsset[] = []
        for (const file of files) {
          imported.push(await window.zen.importPastedImage(await pastedImageInputFromFile(file)))
        }
        await insertImportedAssets(imported, undefined, view)
        await refreshAssets()
      } catch (err) {
        window.alert((err as Error).message)
      }
    },
    [insertImportedAssets, refreshAssets]
  )
  importPastedImagesRef.current = importPastedImages

  const handlePaneBodyDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (hasZenAssetItem(e)) {
        const payload = readDragPayload(e)
        setAssetDropActive(false)
        setPaneDropEdge(null)
        setImageDropIndicatorTop(null)
        if (!payload || payload.kind !== 'asset') return
        e.preventDefault()
        e.stopPropagation()
        void insertExistingVaultAssets([payload.path], { x: e.clientX, y: e.clientY })
        return
      }
      if (hasZenItem(e)) {
        const payload = readDragPayload(e)
        // With tabs disabled the user explicitly wants single-pane
        // mode — treat every drop as a center drop so splits can't
        // sneak back in through the drag layer.
        const rawEdge = computePaneEdge(e.clientX, e.clientY)
        const edge: PaneEdge = tabsEnabled ? rawEdge : 'center'
        setPaneDropEdge(null)
        if (!payload || payload.kind !== 'note') return
        e.preventDefault()
        e.stopPropagation()
        if (edge === 'center') {
          if (payload.sourcePaneId && payload.sourcePaneId !== paneId) {
            void movePaneTab({
              sourcePaneId: payload.sourcePaneId,
              targetPaneId: paneId,
              path: payload.path
            })
          } else {
            void openNoteInPane(paneId, payload.path)
          }
        } else {
          void splitPaneWithTab({
            targetPaneId: paneId,
            edge,
            path: payload.path,
            sourcePaneId: payload.sourcePaneId
          })
        }
        return
      }
      const imageBlock = readImageBlockDragPayload(e.dataTransfer)
      if (imageBlock) {
        e.preventDefault()
        e.stopPropagation()
        setImageDropIndicatorTop(null)
        if (!content || imageBlock.notePath !== content.path) return
        const view = viewRef.current
        if (!view) return
        moveImageBlockInEditor(view, imageBlock, { x: e.clientX, y: e.clientY })
        return
      }
      const fileDrop = hasDroppedFiles(e.dataTransfer)
      const sourcePaths = droppedPathsFromTransfer(e.dataTransfer)
      setAssetDropActive(false)
      setImageDropIndicatorTop(null)
      if (fileDrop) e.preventDefault()
      if (sourcePaths.length === 0) {
        if (fileDrop) {
          window.alert('Could not read the dropped file path. Restart the app and try again.')
        }
        return
      }
      e.stopPropagation()
      void importDroppedFiles(sourcePaths, { x: e.clientX, y: e.clientY })
    },
    [
      computePaneEdge,
      content,
      importDroppedFiles,
      insertExistingVaultAssets,
      movePaneTab,
      openNoteInPane,
      paneId,
      splitPaneWithTab,
      tabsEnabled
    ]
  )

  const handlePaneBodyDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
    setPaneDropEdge(null)
    setAssetDropActive(false)
    setImageDropIndicatorTop(null)
  }, [])

  useEffect(() => {
    const clear = (): void => {
      setPaneDropEdge(null)
      setTabDropIndicator(null)
      setAssetDropActive(false)
      setImageDropIndicatorTop(null)
    }
    window.addEventListener('dragend', clear)
    window.addEventListener('drop', clear)
    return () => {
      window.removeEventListener('dragend', clear)
      window.removeEventListener('drop', clear)
    }
  }, [])

  /* ---------- Tab strip drop-on-strip handler (for dropping onto empty area) ---------- */
  const handleTabStripDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!hasZenItem(e)) return
      const payload = readDragPayload(e)
      if (!payload || payload.kind !== 'note') return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
    },
    []
  )
  const handleTabStripDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!hasZenItem(e)) return
      const payload = readDragPayload(e)
      if (!payload || payload.kind !== 'note') return
      e.preventDefault()
      e.stopPropagation()
      setTabDropIndicator(null)
      if (payload.sourcePaneId && payload.sourcePaneId !== paneId) {
        void movePaneTab({
          sourcePaneId: payload.sourcePaneId,
          targetPaneId: paneId,
          path: payload.path
        })
      } else if (!payload.sourcePaneId) {
        void openNoteInPane(paneId, payload.path)
      }
    },
    [movePaneTab, openNoteInPane, paneId]
  )

  /* ---------- Tab rendering ---------- */
  // With no breadcrumb over the note, its tab is where it is named. A new note
  // asks for that once; the path keeps the field open after that is answered.
  const [tabNamingPath, setTabNamingPath] = useState<string | null>(null)
  const namesInTab = minimal && tabsEnabled && !zenMode && !noteHeaderShown
  const titleWanted =
    isActive && content != null && pendingTitleFocusPath === content.path
  const namingInTab =
    namesInTab && content != null && (titleWanted || tabNamingPath === content.path)
  useEffect(() => {
    if (namesInTab && titleWanted && content) setTabNamingPath(content.path)
  }, [namesInTab, titleWanted, content])
  useEffect(() => {
    setTabNamingPath((path) => (path && path !== activeTab ? null : path))
  }, [activeTab])
  const renameTitle = useCallback(
    (next: string) => {
      if (next && next !== content?.title) void renameActive(next)
    },
    [content?.title, renameActive]
  )
  const tabItems = useMemo(
    () => {
      const pinnedSet = new Set(pinnedTabs)
      return tabs.map((path) => {
        const base = {
          path,
          where: undefined as string | undefined,
          pinned: pinnedSet.has(path),
          preview: path === previewTab,
          isQuick: false,
          isTasks: false,
          isWorkflows: false,
          isOneLine: false,
          isTag: false,
          isHelp: false,
          isArchive: false,
          isTrash: false,
          isAssetsView: false,
          isUnresolvedLinks: false,
          isGallery: false,
          isAsset: false,
          isDiagram: false,
          isDatabase: false
        }
        if (isWorkflowsTabPath(path)) {
          return {
            ...base,
            title: 'Workflows',
            isWorkflows: true
          }
        }
        if (isAtlasTabPath(path)) {
          return {
            ...base,
            title: 'Atlas',
            isWorkflows: true
          }
        }
        if (isOneLineTabPath(path)) {
          return {
            ...base,
            title: oneLineName(vaultSettings),
            isOneLine: true
          }
        }
        if (isTasksTabPath(path)) {
          return {
            ...base,
            title: folderLabels.tasks,
            isTasks: true
          }
        }
        if (isQuickNotesTabPath(path)) {
          return {
            ...base,
            title: folderLabels.quick,
            isQuick: true
          }
        }
        if (isTagsTabPath(path)) {
          return {
            ...base,
            title: 'Tags',
            isTag: true
          }
        }
        if (isHelpTabPath(path)) {
          return {
            ...base,
            title: 'Help',
            isHelp: true
          }
        }
        if (isArchiveTabPath(path)) {
          return {
            ...base,
            title: folderLabels.archive,
            isArchive: true
          }
        }
        if (isTrashTabPath(path)) {
          return {
            ...base,
            title: folderLabels.trash,
            isTrash: true
          }
        }
        if (isAssetsViewTabPath(path)) {
          return {
            ...base,
            title: 'Assets',
            isAssetsView: true
          }
        }
        if (isUnresolvedLinksTabPath(path)) {
          return {
            ...base,
            title: 'Unresolved Links',
            isUnresolvedLinks: true
          }
        }
        if (isGalleryTabPath(path)) {
          const gallery = galleryFolderFromTabPath(path)
          return {
            ...base,
            title: gallery ? galleryFolderName(gallery, folderLabels) : 'Gallery',
            isGallery: true
          }
        }
        if (isAssetTabPath(path)) {
          const assetPath = assetPathFromTab(path)
          return {
            ...base,
            title: assetTitleFromPath(assetPath),
            isAsset: true
          }
        }
        if (isDiagramTabPath(path)) {
          return {
            ...base,
            title: diagramTitleFromTabPath(path),
            isDiagram: true
          }
        }
        if (isDatabaseTabPath(path)) {
          return {
            ...base,
            title: databaseTitleFromTab(path),
            isDatabase: true
          }
        }
        const meta = path === content?.path ? content : notes.find((n) => n.path === path)
        const title = meta?.title ?? path.split('/').pop()?.replace(/\.md$/i, '') ?? path
        const folder = meta ? noteFolderLabel(meta, vaultSettings) : ''
        return {
          ...base,
          title,
          where: folder ? `${folder.split('/').join(' › ')} › ${title}` : title
        }
      })
    },
    [tabs, pinnedTabs, previewTab, content, notes, folderLabels.inbox, folderLabels.quick, folderLabels.archive, folderLabels.trash, folderLabels.tasks, vaultSettings]
  )

  const tabMenuItems = useMemo<ContextMenuItem[]>(() => {
    if (!tabMenu) return []
    const path = tabMenu.path
    const tabIndex = tabs.indexOf(path)
    const isPinned = pinnedTabs.includes(path)
    const pinnedSet = new Set(pinnedTabs)
    // Closable tabs (everything that isn't pinned) that sit strictly
    // after this tab in the strip.
    const closableRight = tabs
      .slice(tabIndex + 1)
      .filter((t) => !pinnedSet.has(t))
    // Everything that could be closed by "Close Others" — every tab
    // except this one AND any pinned tabs.
    const closableOthers = tabs.filter((t) => t !== path && !pinnedSet.has(t))

    // Tasks tab gets a trimmed menu — no "Pin as Reference", "Reveal in
    // Finder", or floating-window since those only make sense for notes.
    if (isTasksTabPath(path)) {
      return [
        { label: 'Close', onSelect: async () => closeTabInPane(paneId, path) },
        {
          label: 'Close Others',
          disabled: closableOthers.length === 0,
          onSelect: async () => {
            for (const t of closableOthers) await closeTabInPane(paneId, t)
          }
        },
        {
          label: 'Close Tabs to Right',
          disabled: closableRight.length === 0,
          onSelect: async () => {
            for (const t of closableRight) await closeTabInPane(paneId, t)
          }
        },
        { kind: 'separator' },
        {
          label: 'Split Right',
          onSelect: async () =>
            splitPaneWithTab({ targetPaneId: paneId, edge: 'right', path })
        },
        {
          label: 'Split Down',
          onSelect: async () =>
            splitPaneWithTab({ targetPaneId: paneId, edge: 'bottom', path })
        },
        { kind: 'separator' },
        {
          label: 'Refresh',
          onSelect: async () => {
            await useStore.getState().refreshTasks()
          }
        }
      ]
    }

    // Quick Notes, Tags, Help, Archive, and Trash tabs share the same virtual-tab menu shape:
    // close, close relatives, or split them into another pane.
    if (
      isQuickNotesTabPath(path) ||
      isWorkflowsTabPath(path) ||
      isAtlasTabPath(path) ||
      isOneLineTabPath(path) ||
      isTagsTabPath(path) ||
      isHelpTabPath(path) ||
      isArchiveTabPath(path) ||
      isTrashTabPath(path) ||
      isUnresolvedLinksTabPath(path) ||
      isGalleryTabPath(path) ||
      isAssetTabPath(path) ||
      isDiagramTabPath(path) ||
      isDatabaseTabPath(path)
    ) {
      return [
        { label: 'Close', onSelect: async () => closeTabInPane(paneId, path) },
        {
          label: 'Close Others',
          disabled: closableOthers.length === 0,
          onSelect: async () => {
            for (const t of closableOthers) await closeTabInPane(paneId, t)
          }
        },
        {
          label: 'Close Tabs to Right',
          disabled: closableRight.length === 0,
          onSelect: async () => {
            for (const t of closableRight) await closeTabInPane(paneId, t)
          }
        },
        { kind: 'separator' },
        {
          label: 'Split Right',
          onSelect: async () =>
            splitPaneWithTab({ targetPaneId: paneId, edge: 'right', path })
        },
        {
          label: 'Split Down',
          onSelect: async () =>
            splitPaneWithTab({ targetPaneId: paneId, edge: 'bottom', path })
        }
      ]
    }

    const items: ContextMenuItem[] = [
      ...(namesInTab
        ? [
            {
              label: 'Rename',
              onSelect: async () => {
                await focusTabInPane(paneId, path)
                setTabNamingPath(path)
              }
            },
            { kind: 'separator' as const }
          ]
        : []),
      { label: 'Close', onSelect: async () => closeTabInPane(paneId, path) },
      {
        label: 'Close Others',
        disabled: closableOthers.length === 0,
        onSelect: async () => {
          for (const t of closableOthers) await closeTabInPane(paneId, t)
        }
      },
      {
        label: 'Close Tabs to Right',
        disabled: closableRight.length === 0,
        onSelect: async () => {
          for (const t of closableRight) await closeTabInPane(paneId, t)
        }
      },
      { kind: 'separator' },
      {
        label: isPinned ? 'Unpin Tab' : 'Pin Tab',
        onSelect: async () => {
          toggleTabPin(paneId, path)
        }
      },
      { kind: 'separator' },
      {
        // Clone the tab into a new split to the right — both panes
        // continue to show the note. Omitting sourcePaneId is what
        // tells the store to skip the move-out step.
        label: 'Split Right',
        onSelect: async () =>
          splitPaneWithTab({ targetPaneId: paneId, edge: 'right', path })
      },
      {
        label: 'Split Down',
        onSelect: async () =>
          splitPaneWithTab({ targetPaneId: paneId, edge: 'bottom', path })
      },
      { kind: 'separator' },
      {
        label: 'Pin as Reference',
        onSelect: async () => {
          await useStore.getState().pinReference(path)
        }
      },
      {
        label: 'Open in Floating Window',
        onSelect: async () => {
          await window.zen.openNoteWindow(path)
        }
      }
    ]
    if (window.zen.getAppInfo().runtime === 'desktop' && workspaceMode !== 'remote') {
      items.push({
        label: 'Reveal in File Manager',
        onSelect: async () => window.zen.revealNote(path)
      })
    }
    return items
  }, [tabMenu, tabs, pinnedTabs, paneId, closeTabInPane, splitPaneWithTab, toggleTabPin, workspaceMode])

  const renderTab = useCallback(
    (tab: {
      path: string
      title: string
      where?: string
      pinned: boolean
      preview: boolean
      isQuick: boolean
      isTasks: boolean
      isWorkflows: boolean
      isOneLine: boolean
      isTag: boolean
      isHelp: boolean
      isArchive: boolean
      isTrash: boolean
      isAssetsView: boolean
      isUnresolvedLinks: boolean
      isGallery: boolean
      isAsset: boolean
      isDiagram: boolean
    }) => {
      const active = tab.path === activeTab
      const naming = active && namingInTab && content != null
      const isVirtual =
        tab.isQuick ||
        tab.isTasks ||
        tab.isWorkflows ||
        tab.isOneLine ||
        tab.isTag ||
        tab.isHelp ||
        tab.isArchive ||
        tab.isTrash ||
        tab.isAssetsView ||
        tab.isUnresolvedLinks ||
        tab.isGallery ||
        tab.isAsset ||
        tab.isDiagram
      return (
        <div
          key={tab.path}
          data-tab-menu-target="true"
          data-tab-pane-id={paneId}
          data-tab-path={tab.path}
          data-tab-active={active ? 'true' : undefined}
          data-tab-pinned={tab.pinned ? '' : undefined}
          // A window-drag strip takes the mouse from everything in it that is
          // not marked no-drag, and a tab is dragged and right-clicked itself.
          className={dragsWindow ? 'relative no-drag' : 'relative'}
          draggable={!isVirtual && !naming}
          onDragStart={(e) => {
            if (isVirtual) {
              e.preventDefault()
              return
            }
            setDragPayload(e, { kind: 'note', path: tab.path, sourcePaneId: paneId })
          }}
          onDragOver={(e) => {
            // Chromium masks `dataTransfer.getData()` for custom MIMEs
            // during dragover, so we can't parse the payload here —
            // fall back to `hasZenItem()` which only reads `types`.
            if (!hasZenItem(e)) return
            e.preventDefault()
            e.stopPropagation()
            e.dataTransfer.dropEffect = 'move'
            const rect = e.currentTarget.getBoundingClientRect()
            const position: 'before' | 'after' =
              e.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
            setTabDropIndicator({ path: tab.path, position })
          }}
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
            setTabDropIndicator((cur) => (cur?.path === tab.path ? null : cur))
          }}
          onDrop={(e) => {
            const info = getTabDropInfo(readDragPayload(e), tab.path, e.currentTarget, e.clientX)
            setTabDropIndicator(null)
            if (!info) return
            e.preventDefault()
            e.stopPropagation()
            if (info.sourcePaneId === paneId) {
              reorderTabInPane(paneId, info.dragPath, info.targetPath, info.position)
            } else if (info.sourcePaneId) {
              const insertIndex =
                info.position === 'after'
                  ? tabs.indexOf(info.targetPath) + 1
                  : tabs.indexOf(info.targetPath)
              void movePaneTab({
                sourcePaneId: info.sourcePaneId,
                targetPaneId: paneId,
                path: info.dragPath,
                insertIndex
              })
            } else {
              const insertIndex =
                info.position === 'after'
                  ? tabs.indexOf(info.targetPath) + 1
                  : tabs.indexOf(info.targetPath)
              void openNoteInPane(paneId, info.dragPath, insertIndex)
            }
          }}
          // The whole tab switches to it, not only its name. The name stays a
          // button, for the keyboard and for screen readers.
          onClick={(e) => {
            if (isTabControl(e.target)) return
            // A mouse click parks DOM focus on the name, so the next
            // keystrokes went to the tab (and drew its focus ring) instead
            // of the note (#679). Land in the editor the way a hint or a
            // palette pick does; a panel tab just lets go of the button.
            const button = e.currentTarget.querySelector<HTMLElement>('[data-tab-name]')
            void focusTabInPane(paneId, tab.path).then(() => {
              if (isVirtual) button?.blur()
              else focusEditorNormalMode({ attempts: 10, delayMs: 24 })
            })
          }}
          onDoubleClick={(e) => {
            if (tab.preview && !isTabControl(e.target)) promoteTabInPane(paneId, tab.path)
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            setTabMenu({ x: e.clientX, y: e.clientY, path: tab.path })
          }}
          onMouseDown={(e) => {
            if (e.button === 1) {
              e.preventDefault()
            }
          }}
          onMouseUp={(e) => {
            // Some Chromium paths run the Linux primary-selection paste as the
            // mouseup default action, before auxclick can refuse it. (#498)
            if (e.button === 1) {
              e.preventDefault()
            }
          }}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault()
              // Under Wayland the paste can be delivered to the FOCUSED editor
              // rather than to this tab, so cancelling events here is not
              // enough on its own; the guard catches the paste itself. (#498)
              armMiddleClickPasteGuard()
              void closeTabInPane(paneId, tab.path)
            }
          }}
        >
          {tabDropIndicator?.path === tab.path && (
            <div
              className={[
                'pointer-events-none absolute inset-y-1 z-10 w-0.5 rounded-full bg-accent',
                tabDropIndicator.position === 'before' ? '-left-0.5' : '-right-0.5'
              ].join(' ')}
            />
          )}
          <div
            className={[
              // Flat, full-height segmented tabs (VS Code-style): right-border
              // separators, no rounded tops; the active tab is filled. (#185)
              'group relative flex h-full min-w-0 items-center gap-1.5 border-r border-paper-300/60 px-[var(--z-tab-pad-x)] text-sm transition-colors',
              // `min-h-8` gives wrapped rows a consistent floor. In no-wrap mode
              // the strip is a fixed-height single row with a horizontal
              // scrollbar; forcing the tab to that same min-height made it
              // overflow the area the scrollbar leaves and clipped the title in
              // Compact density (#421). Let `h-full` size it to the scroll area
              // there instead.
              wrapTabs ? 'min-h-8' : '',
              tab.pinned ? 'max-w-[140px]' : 'max-w-[220px]',
              active && isActive
                ? focusedPanel === 'tabs'
                  ? 'bg-paper-200 font-medium text-ink-900 ring-1 ring-inset ring-accent/60'
                  : 'bg-paper-200 font-medium text-ink-900'
                : active
                  ? 'bg-paper-200/70 text-ink-700'
                  : 'text-ink-500 hover:bg-paper-200/40 hover:text-ink-900'
            ].join(' ')}
          >
            {tab.pinned && (
              <button
                type="button"
                aria-label={`Unpin ${tab.title}`}
                title="Unpin tab"
                onClick={() => unpinTabInPane(paneId, tab.path)}
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded-sm text-accent transition-colors hover:bg-paper-200"
              >
                <PinIcon width={11} height={11} />
              </button>
            )}
            {naming ? (
              <NoteTitleInput
                note={content}
                autoFocus={isActive && pendingTitleFocusPath === content.path}
                onAutoFocusHandled={clearPendingTitleFocus}
                onRename={renameTitle}
                onDone={() => setTabNamingPath(null)}
              />
            ) : (
            <button
              type="button"
              data-tab-name
              title={tab.preview ? `${tab.title} · preview (double-click to keep open)` : minimal ? (tab.where ?? tab.title) : undefined}
              className="flex min-w-0 flex-1 items-center gap-1.5 truncate px-1.5 text-left"
            >
              {tab.isTasks && (
                <CheckSquareIcon width={13} height={13} className="shrink-0 text-accent" />
              )}
              {tab.isWorkflows && (
                <WorkflowIcon width={13} height={13} className="shrink-0 text-accent" />
              )}
              {tab.isOneLine && (
                <OneLineIcon width={13} height={13} className="shrink-0 text-accent" />
              )}
              {tab.isQuick && (
                <ZapIcon width={13} height={13} className="shrink-0 text-accent" />
              )}
              {tab.isTag && (
                <TagIcon width={13} height={13} className="shrink-0 text-accent" />
              )}
              {tab.isHelp && (
                <DocumentIcon width={13} height={13} className="shrink-0 text-accent" />
              )}
              {tab.isArchive && (
                <ArchiveIcon width={13} height={13} className="shrink-0 text-accent" />
              )}
              {tab.isTrash && (
                <TrashIcon width={13} height={13} className="shrink-0 text-accent" />
              )}
              {tab.isAssetsView && (
                <PaperclipIcon width={13} height={13} className="shrink-0 text-accent" />
              )}
              {tab.isUnresolvedLinks && (
                <LinkIcon width={13} height={13} className="shrink-0 text-accent" />
              )}
              {tab.isGallery && (
                <GalleryIcon width={13} height={13} className="shrink-0 text-accent" />
              )}
              {tab.isAsset && (
                <DocumentIcon width={13} height={13} className="shrink-0 text-accent" />
              )}
              {tab.isDiagram && (
                <DocumentIcon width={13} height={13} className="shrink-0 text-accent" />
              )}
              <span className={['min-w-0 flex-1 truncate', tab.preview ? 'italic' : ''].join(' ')}>
                {tab.title}
              </span>
            </button>
            )}
            <button
              type="button"
              aria-label={`Close ${tab.title}`}
              onClick={() => void closeTabInPane(paneId, tab.path)}
              className={[
                // The active tab keeps its close affordance; inactive tabs
                // reveal it on hover/focus (VS Code convention). (#185)
                'flex h-4 w-4 shrink-0 items-center justify-center rounded-sm transition',
                active
                  ? 'text-ink-500 hover:bg-paper-200 hover:text-ink-900'
                  : 'zn-hover-reveal opacity-0 hover:bg-paper-300/70 group-hover:opacity-100 focus-visible:opacity-100'
              ].join(' ')}
            >
              <CloseIcon width={12} height={12} />
            </button>
          </div>
        </div>
      )
    },
    [
      activeTab,
      closeTabInPane,
      focusTabInPane,
      focusedPanel,
      getTabDropInfo,
      isActive,
      minimal,
      content,
      namingInTab,
      pendingTitleFocusPath,
      clearPendingTitleFocus,
      renameTitle,
      movePaneTab,
      openNoteInPane,
      paneId,
      promoteTabInPane,
      reorderTabInPane,
      tabDropIndicator,
      tabs,
      unpinTabInPane,
      wrapTabs
    ]
  )

  const openCommentCount = useMemo(
    () => comments.filter((comment) => comment.resolvedAt == null).length,
    [comments]
  )

  // The note keeps a readable width; the panels share what is left. (#805)
  const paneRowRef = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const row = paneRowRef.current
    if (!row) return
    const measure = (): void => setPaneRowWidth(Math.round(row.getBoundingClientRect().width))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    return () => observer.disconnect()
  }, [])
  const sidePanelWidths = useStore((s) => s.panelWidths)
  const setPanelWidth = useStore((s) => s.setPanelWidth)
  const openSidePanels = useMemo(() => {
    const open: SidePanelId[] = []
    if (!content || zenMode) return open
    if (connectionsOpen && isActive) open.push('connections')
    if (commentsOpen) open.push('comments')
    if (outlineOpen) open.push('outline')
    if (calendarOpen && calendarAvailable) open.push('calendar')
    if (timelineOpen) open.push('timeline')
    return open
  }, [
    calendarAvailable,
    calendarOpen,
    commentsOpen,
    connectionsOpen,
    content,
    isActive,
    outlineOpen,
    timelineOpen,
    zenMode
  ])
  useEffect(() => {
    setSidePanelRecency((recency) => syncSidePanelRecency(recency, openSidePanels))
  }, [openSidePanels])
  const sidePanelFit = useMemo((): SidePanelFit & {
    pinned: SidePanelId | null
    strip: SidePanelId | null
  } => {
    // Synced here as well as in the effect above, so the render in which
    // a panel opens already treats it as the most recent one.
    const open = syncSidePanelRecency(sidePanelRecency, openSidePanels)
    const fit = (ids: readonly SidePanelId[], width: (id: SidePanelId) => number): SidePanelFit =>
      fitSidePanels(
        paneRowWidth,
        mode === 'split' ? MIN_SPLIT_NOTE_WIDTH : MIN_NOTE_WIDTH,
        ids.map((id) => ({ id, width: width(id) })),
        MIN_RIGHT_PANEL_WIDTH
      )
    if (!minimal) {
      return { ...fit(open, (id) => sidePanelWidths[id]), pinned: null, strip: null }
    }
    // At most two columns: the pinned panel and the one behind the tabs. Where
    // both do not fit, or only one is open, there is one column and it has the
    // tabs, the pinned panel's among them.
    const { pinned, tab } = sideColumns(open, pinnedSidePanel)
    if (pinned && tab) {
      const both = fit(
        open.filter((id) => id === pinned || id === tab),
        (id) => (id === pinned ? sidePanelWidths.sidePinned : sidePanelWidths.side)
      )
      if (both.tucked.length === 0) {
        return { ...both, tucked: open.filter((id) => id !== pinned && id !== tab), pinned, strip: tab }
      }
    }
    const strip = (pinned && tab ? open.find((id) => id === pinned || id === tab) : tab ?? pinned) ?? null
    const one = fit(strip ? [strip] : [], () => sidePanelWidths.side)
    return { ...one, tucked: open.filter((id) => id !== strip), pinned: null, strip }
  }, [
    minimal,
    mode,
    openSidePanels,
    paneRowWidth,
    pinnedSidePanel,
    sidePanelRecency,
    sidePanelWidths
  ])
  tuckedSidePanelsRef.current = sidePanelFit.tucked
  openSidePanelsRef.current = openSidePanels
  sideOnScreenRef.current = sidePanelFit
  // What the button brings back after the side panel was put away.
  const { strip: sideStrip } = sidePanelFit
  useEffect(() => {
    if (isActive && sideStrip) setSidePanelTab(sideStrip === pinnedSidePanel ? null : sideStrip)
  }, [isActive, pinnedSidePanel, setSidePanelTab, sideStrip])
  const sidePanelShown = (id: SidePanelId): boolean =>
    openSidePanels.includes(id) && !sidePanelFit.tucked.includes(id)
  // A panel that is tucked away while it has the keyboard would leave the keys
  // going nowhere, so they go back to the note.
  useEffect(() => {
    if (!isActive) return
    if (!focusedPanel || !(sidePanelFit.tucked as readonly string[]).includes(focusedPanel)) return
    setFocusedPanel('editor')
    viewRef.current?.focus()
  }, [focusedPanel, isActive, setFocusedPanel, sidePanelFit.tucked])

  const canToggleTables = !!content && livePreview && mode !== 'preview' &&
    !isExcalidrawPath(content.path) && !agentReview.session
  const toggleTables = useCallback(() => {
    const view = viewRef.current
    if (!canToggleTables || !activeTab || !view || viewPathRef.current !== activeTab) return
    // A cell commits on focusout. Let it write before removing its widget,
    // including when the command was triggered from the keyboard.
    view.focus()
    setTableOverrides((prev) => {
      const next = new Map(prev)
      if (next.has(activeTab)) next.delete(activeTab)
      else next.set(activeTab, !defaultTableRendering)
      return next
    })
  }, [canToggleTables, activeTab, defaultTableRendering])

  useEffect(() => {
    if (!isActive || !canToggleTables) return
    window.addEventListener('zen:toggle-table-rendering', toggleTables)
    return () => window.removeEventListener('zen:toggle-table-rendering', toggleTables)
  }, [isActive, canToggleTables, toggleTables])

  const hiddenButtons = useStore((s) => s.hiddenNoteToolbarButtons)
  const setHiddenButtons = useStore((s) => s.setHiddenNoteToolbarButtons)
  const noteHeaderRef = useRef<HTMLElement>(null)
  const [toolbarMenu, setToolbarMenu] = useState<{
    x: number
    y: number
    button?: string
  } | null>(null)

  useEffect(() => {
    if (!isActive || zenMode) return
    const open = (): void => {
      if (noteHeaderRef.current?.closest('.zn-mobile.zn-phone')) return
      const rect = noteHeaderRef.current?.getBoundingClientRect()
      if (rect) setToolbarMenu({ x: rect.right, y: rect.bottom + 4 })
    }
    window.addEventListener('zen:customize-note-toolbar', open)
    return () => window.removeEventListener('zen:customize-note-toolbar', open)
  }, [isActive, zenMode])

  const toolbar = useMemo(() => {
    if (!content) return null
    const folder = content.folder
    // Excalidraw drawings only get the file-level actions (archive/trash) — the
    // Markdown-specific controls (edit/split/preview, connections, comments,
    // outline, calendar, PDF export) don't apply to a canvas.
    const isDrawing = isExcalidrawPath(content.path)
    // A tucked panel is open, but the button brings it forward rather than
    // closing it, so its tooltip has to say so.
    const tucked = sidePanelFit.tucked
    const panelTitle = (name: (typeof tucked)[number], open: boolean): string =>
      open && !tucked.includes(name) ? 'Hide ' + name : 'Show ' + name
    const inTrash = folder === 'trash'
    const inArchive = folder === 'archive'
    const actions: Array<{
      id: NoteToolbarButton
      label: string
      title?: string
      icon: JSX.Element
      active?: boolean
      onClick: () => void
    }> = []
    if (!isDrawing) {
      if (canToggleTables) actions.push({
        id: 'tables', label: 'Table rendering', icon: <TableIcon />,
        title: renderTablesInLivePreview ? 'Show table source in this tab' : 'Render tables in this tab',
        active: renderTablesInLivePreview, onClick: toggleTables
      })
      actions.push(
        {
          id: 'connections', label: 'Connections', icon: <PanelRightIcon />,
          title: panelTitle('connections', connectionsOpen),
          active: connectionsOpen, onClick: toggleConnectionsPanel
        },
        {
          id: 'comments', label: 'Comments', icon: <FeedbackIcon />,
          title: commentsOpen && !tucked.includes('comments')
            ? 'Hide comments'
            : 'Show comments' + (openCommentCount > 0 ? ' (' + openCommentCount + ')' : ''),
          active: commentsOpen, onClick: toggleCommentsPanel
        },
        {
          id: 'outline', label: 'Outline', icon: <ListTreeIcon />,
          title: panelTitle('outline', outlineOpen),
          active: outlineOpen, onClick: toggleOutlinePanel
        }
      )
      if (calendarAvailable) actions.push({
        id: 'calendar', label: 'Calendar', icon: <CalendarIcon />,
        title: panelTitle('calendar', calendarOpen),
        active: calendarOpen, onClick: toggleCalendarPanel
      })
      actions.push(
        {
          id: 'timeline', label: 'Timeline', icon: <TimelineIcon />,
          title: panelTitle('timeline', timelineOpen),
          active: timelineOpen, onClick: toggleTimelinePanel
        },
        {
          id: 'export-pdf', label: 'Export as PDF', icon: <FileDownIcon />,
          title: labelWithShortcut('Export as PDF', getKeymapDisplay(tabNavOverrides, 'global.exportNotePdf')),
          onClick: () => void exportActiveNotePdf()
        }
      )
    }
    actions.push(
      {
        id: 'archive',
        label: inTrash ? 'Restore' : inArchive ? 'Unarchive' : folderLabels.archive,
        icon: inTrash || inArchive ? <ArrowUpRightIcon /> : <ArchiveIcon />,
        onClick: inTrash ? restoreActive : inArchive ? unarchiveActive : archiveActive
      },
      {
        id: 'trash', icon: <TrashIcon />,
        label: inTrash ? 'Delete permanently' : 'Move to ' + folderLabels.trash.toLowerCase(),
        onClick: inTrash ? deleteActivePermanently : trashActive
      }
    )

    const modes = isDrawing ? [] : MODE_OPTIONS.filter(({ mode }) => !hiddenButtons.includes(mode))
    // Minimal has one button for the side panel, where the default interface
    // has one for each of its panels; those are its tabs. Taking every panel
    // off the toolbar takes the button off too.
    const isPanel = (id: string): boolean => (SIDE_PANEL_IDS as readonly string[]).includes(id)
    const shown = actions.filter(({ id }) => !hiddenButtons.includes(id))
    const firstPanel = shown.find(({ id }) => isPanel(id))?.id
    const sideOpen = sideStrip != null
    const visible = !minimal
      ? shown
      : shown.flatMap((action) => {
          if (!isPanel(action.id)) return [action]
          if (action.id !== firstPanel) return []
          return [
            {
              ...action,
              label: 'Side panel',
              icon: <PanelRightIcon />,
              title: labelWithShortcut(
                sideOpen ? 'Hide side panel' : 'Show side panel',
                vimMode ? getLeaderChordDisplay(tabNavOverrides, 'vim.leaderSidePanel') : ''
              ),
              active: sideOpen,
              onClick: () => toggleSidePanel()
            }
          ]
        })
    const divider = visible.findIndex(({ id }) => id !== 'tables')
    const menuItems: ContextMenuItem[] = []
    let initialIndex = 0
    if (toolbarMenu) {
      const add = (id: NoteToolbarButton, label: string, icon?: JSX.Element): void => {
        if (toolbarMenu.button === id) initialIndex = menuItems.length
        const hidden = hiddenButtons.includes(id)
        menuItems.push({
          label, icon, checked: !hidden,
          onSelect: () => setHiddenButtons(
            hidden ? hiddenButtons.filter((button) => button !== id) : [...hiddenButtons, id]
          )
        })
      }
      if (!isDrawing) {
        for (const option of MODE_OPTIONS) add(option.mode, option.label)
        menuItems.push({ kind: 'separator' })
      }
      for (const action of actions) add(action.id, action.label, action.icon)
      menuItems.push(
        { kind: 'separator' },
        { label: 'Restore defaults', disabled: !hiddenButtons.length, onSelect: () => setHiddenButtons([]) }
      )
    }
    const modeSwitch = <ToggleGroup options={modes} mode={mode} onChange={applyPaneMode} />
    return (
      <>
        <div
          data-note-toolbar
          className="no-drag flex min-h-7 min-w-7 max-w-full shrink-0 flex-wrap items-center gap-1 text-ink-500"
        >
          {modes.length > 0 && !minimal && modeSwitch}
          {visible.map((action, index) => (
            <Fragment key={action.id}>
              {index === divider && ((modes.length > 0 && !minimal) || index > 0) && (
                <div className="mx-2 h-4 w-px bg-paper-300" />
              )}
              <IconBtn
                toolbarButton={action.id}
                hideTooltip={!!toolbarMenu}
                title={action.title ?? action.label}
                active={action.active}
                onClick={action.onClick}
                tooltipAlign={index === visible.length - 1 ? 'right' : 'center'}
              >
                {action.icon}
              </IconBtn>
            </Fragment>
          ))}
        </div>
        {minimal && modes.length > 0 && <div className="no-drag shrink-0">{modeSwitch}</div>}
        {minimal && !isDrawing && <NoteStatsLabel note={content} active={isActive} />}
        {toolbarMenu && (
          <ContextMenu
            multiple
            title="Customize note toolbar"
            x={toolbarMenu.x}
            y={toolbarMenu.y}
            initialIndex={initialIndex}
            items={menuItems}
            onClose={() => {
              setToolbarMenu(null)
              resumeNoteTools()
            }}
          />
        )}
      </>
    )
  }, [
    content,
    mode,
    minimal,
    isActive,
    hiddenButtons,
    setHiddenButtons,
    toolbarMenu,
    folderLabels.archive,
    folderLabels.trash,
    tabNavOverrides,
    applyPaneMode,
    canToggleTables,
    renderTablesInLivePreview,
    toggleTables,
    connectionsOpen,
    toggleConnectionsPanel,
    commentsOpen,
    openCommentCount,
    toggleCommentsPanel,
    outlineOpen,
    toggleOutlinePanel,
    calendarAvailable,
    calendarOpen,
    toggleCalendarPanel,
    timelineOpen,
    toggleTimelinePanel,
    sidePanelFit.tucked,
    sideStrip,
    toggleSidePanel,
    trashActive,
    deleteActivePermanently,
    archiveActive,
    restoreActive,
    unarchiveActive,
    exportActiveNotePdf
  ])

  const showEditor = !!content && mode !== 'preview'
  const showPreview = !!content && mode !== 'edit'
  const splitMode = mode === 'split'
  // The minimal interface keeps the tab row whatever is open, so opening a
  // second note adds a name to it and moves nothing.
  const hasTabs = !zenMode && tabsEnabled && (minimal || tabs.length > 0)
  const controlsSlot =
    minimal && !zenMode
      ? paneControlsSlot({
          hasTabs,
          viewHasHeader:
            (content != null || viewDrawsHeader(activeTab)) &&
            (paneRowWidth === 0 || paneRowWidth >= MIN_WIDTH_FOR_HEADER_CONTROLS)
        })
      : null
  const sidebarSlot = minimal ? null : sidebarRestoreSlot({
    sidebarOpen,
    zenMode,
    hasTabs,
    hasNote: content != null,
    hasVirtualTab: activeTab != null && isWorkspaceVirtualTabPath(activeTab)
  })
  const tabStripMeasureKey = useMemo(
    () =>
      tabItems
        .map((tab) => `${tab.path}\u0000${tab.title}\u0000${tab.pinned ? '1' : '0'}`)
        .join('\u0001'),
    [tabItems]
  )

  useLayoutEffect(() => {
    if (!hasTabs || wrapTabs) {
      setTabStripOverflowing(false)
      return
    }

    const el = tabStripRef.current
    if (!el) return

    const measure = (): void => {
      const next = isTabStripOverflowing(el)
      setTabStripOverflowing((current) => (current === next ? current : next))
    }

    measure()

    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    if (observer) {
      observer.observe(el)
      for (const child of Array.from(el.children)) {
        observer.observe(child)
      }
    }
    window.addEventListener('resize', measure)

    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [hasTabs, wrapTabs, tabStripMeasureKey])

  // The minimal tab row draws no scrollbar, so a fade at an end says there are
  // more tabs past it (`data-more-left` / `data-more-right` in index.css).
  useEffect(() => {
    const el = tabStripRef.current
    if (!el || !hasTabs) return
    const mark = (): void => {
      const max = el.scrollWidth - el.clientWidth
      el.toggleAttribute('data-more-left', minimal && tabStripOverflowing && el.scrollLeft > 1)
      el.toggleAttribute(
        'data-more-right',
        minimal && tabStripOverflowing && el.scrollLeft < max - 1
      )
    }
    mark()
    el.addEventListener('scroll', mark, { passive: true })
    // These tabs shrink with the row, so a narrower window can start it
    // scrolling with the open tab past the edge: bring that tab back.
    const observer =
      minimal && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            el.querySelector('[data-tab-active="true"]')?.scrollIntoView({
              inline: 'nearest',
              block: 'nearest'
            })
            mark()
          })
        : null
    observer?.observe(el)
    return () => {
      el.removeEventListener('scroll', mark)
      observer?.disconnect()
    }
  }, [minimal, hasTabs, tabStripOverflowing, tabStripMeasureKey])

  // Keep the active tab scrolled into view in the horizontally-scrolling strip,
  // so switching tabs (e.g. via the keyboard) never leaves it off-screen. (#185)
  useEffect(() => {
    if (!hasTabs || wrapTabs || !activeTab) return
    const el = tabStripRef.current?.querySelector<HTMLElement>('[data-tab-active="true"]')
    el?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [activeTab, hasTabs, wrapTabs, tabStripMeasureKey])

  // Outer header holds the back/forward nav buttons + the (flex-1) tab strip.
  const tabStripHeaderClass = [
    'glass-header flex shrink-0 items-stretch border-b border-paper-300/70 pl-1',
    wrapTabs ? 'min-h-[var(--z-tab-height)]' : 'h-[var(--z-tab-height)]',
    dragsWindow ? 'drag-region' : ''
  ].join(' ')
  const tabStripStyle = windowInsets.right
    ? ({
        paddingRight: windowInsets.right,
        '--zn-end-inset': `${windowInsets.right}px`
      } as CSSProperties)
    : undefined
  const tabStripClass = [
    'workspace-tab-strip flex min-w-0 flex-1 items-stretch gap-0',
    wrapTabs
      ? 'min-h-[var(--z-tab-height)] flex-wrap content-start overflow-x-hidden overflow-y-visible'
      : `h-[var(--z-tab-height)] ${tabStripOverflowing ? 'overflow-x-auto' : 'overflow-x-hidden'} overflow-y-hidden`
  ].join(' ')
  const deferEditorHydration = shouldDeferEditorHydration(
    showEditor,
    mode,
    content?.body.length ?? 0,
    LARGE_DOC_LIVE_PREVIEW_DEFER_CHARS
  )
  const editorReady = isEditorReadyForContent(
    content != null,
    showEditor,
    deferEditorHydration,
    content?.path ?? null,
    editorHydration
  )
  const { flushPendingReview } = agentReview
  useEffect(() => {
    if (editorReady && mode !== 'preview') flushPendingReview()
  }, [editorReady, mode, content?.path, flushPendingReview])
  const previewSourceMarkdown = showPreview ? content?.body ?? '' : ''
  const previewSettleKey = showPreview && content ? content.path : ''
  const { settledMarkdown: previewMarkdown, isStale: previewIsStale } = useSettledMarkdown(
    previewSourceMarkdown,
    splitMode ? 75 : 0,
    previewSettleKey
  )
  modeRef.current = mode
  hasContentRef.current = content != null
  previewIsStaleRef.current = previewIsStale

  // Commit the line a reader carried out of Preview once the editor is on
  // screen again: a frame after the mode switch, like an outline jump, so
  // CodeMirror measures the freshly shown scroller before it scrolls. (#822)
  useEffect(() => {
    const target = pendingEditorLandingRef.current
    if (!target || mode === 'preview' || !editorReady) return
    if (target.path !== content?.path) return
    const raf = requestAnimationFrame(() => {
      const view = viewRef.current
      if (!view || viewPathRef.current !== target.path) return
      pendingEditorLandingRef.current = null
      landEditorOnLine(view, target.line, target.topMargin)
      if (mode === 'split') {
        // Entering split reflowed the reading view to half its width, which
        // moved the block the reader had at the top. Put it back there beside
        // the editor's copy, and hold the split sync while both settle: its
        // block-plus-pixel-offset mapping would otherwise pull the reading
        // view a few lines off the line the editor just landed on.
        lockOutlinePreviewSync()
        scrollPreviewToSourceLine(target.line, target.topMargin)
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [content?.path, editorReady, lockOutlinePreviewSync, mode, scrollPreviewToSourceLine])

  // A double-click on a rendered block (or the image embed's "Edit this
  // block" button) opens that block in the editor, at the height it had on
  // screen so the eye does not have to travel. Without a block to point at,
  // leaving Preview still lands where the reader is. (#822)
  const handlePreviewRequestEdit = useCallback((request?: PreviewEditRequest | null) => {
    const previewEl = previewScrollRef.current
    const landing: EditorLanding =
      request?.sourceLine != null && previewEl
        ? {
            line: request.sourceLine,
            topMargin: editorLandingTopMargin(
              request.blockClientTop,
              previewEl.getBoundingClientRect().top,
              previewEl.clientHeight,
              OUTLINE_JUMP_TOP_MARGIN
            )
          }
        : 'reading-position'
    if (mode === 'preview') {
      applyPaneMode('edit', { landing })
      return
    }
    const view = viewRef.current
    if (typeof landing === 'object' && view && viewPathRef.current === content?.path) {
      // Split: the editor is already on screen. Hold the scroll sync so the
      // reading view stays put while the editor comes to the block.
      lockOutlinePreviewSync()
      landEditorOnLine(view, landing.line, landing.topMargin)
    }
    focusEditorNormalMode()
  }, [applyPaneMode, content?.path, lockOutlinePreviewSync, mode])

  // Editing follows the cursor so keyboard motion updates the Outline even
  // when the viewport barely moves. Preview mode remains scroll-driven.
  useEffect(() => {
    if (!outlineOpen) {
      setActiveOutlineLineSafely(null)
      return
    }
    if (mode === 'preview') return
    const view = viewRef.current
    if (!view) return
    const dom = view.scrollDOM
    const handler = (): void => scheduleActiveOutlineUpdate(computeActiveFromEditor)
    dom.addEventListener('scroll', handler, { passive: true })
    handler()
    return () => {
      dom.removeEventListener('scroll', handler)
      if (activeOutlineFrameRef.current != null) {
        cancelAnimationFrame(activeOutlineFrameRef.current)
        activeOutlineFrameRef.current = null
      }
    }
  }, [
    activeEditorCursorPosition?.line,
    computeActiveFromEditor,
    content?.path,
    mode,
    outlineItems,
    outlineOpen,
    scheduleActiveOutlineUpdate,
    setActiveOutlineLineSafely
  ])

  useEffect(() => {
    if (!outlineOpen) return
    if (mode !== 'preview') return
    const dom = previewScrollRef.current
    if (!dom) return
    const handler = (): void => scheduleActiveOutlineUpdate(computeActiveFromPreview)
    dom.addEventListener('scroll', handler, { passive: true })
    // Wait a frame so the preview has had a chance to render headings
    // for the current `previewMarkdown` before we measure.
    const initial = requestAnimationFrame(() => computeActiveFromPreview())
    return () => {
      cancelAnimationFrame(initial)
      dom.removeEventListener('scroll', handler)
      if (activeOutlineFrameRef.current != null) {
        cancelAnimationFrame(activeOutlineFrameRef.current)
        activeOutlineFrameRef.current = null
      }
    }
  }, [
    computeActiveFromPreview,
    content?.path,
    mode,
    outlineItems,
    outlineOpen,
    previewMarkdown,
    scheduleActiveOutlineUpdate
  ])

  // Remember this tab's scroll position as the user scrolls, so switching
  // away and back (e.g. opening another note or a diagram in a tab) restores
  // it instead of snapping to the top. This intentionally uses a layout
  // effect: its cleanup runs before the next tab's doc-sync layout effect
  // resets the shared CodeMirror scroller to 0, so the outgoing tab cannot be
  // overwritten by that programmatic reset.
  useLayoutEffect(() => {
    const path = content?.path
    if (!path) return
    const editorEl = editorReady ? viewRef.current?.scrollDOM ?? null : null
    const previewEl = previewScrollRef.current
    if (!editorEl && !previewEl) return

    let frame = 0
    const captureNow = (): void => {
      frame = 0
      const prev = recallTabScroll(path)
      const view = viewRef.current
      const selection =
        view && viewPathRef.current === path ? view.state.selection.main : null
      const next: TabScrollPosition = {
        // Keep the other surface's value when one isn't mounted (e.g.
        // preview-only mode has no editor scroller), so we don't clobber it.
        editor: editorEl?.scrollTop ?? prev?.editor ?? 0,
        preview: previewEl?.scrollTop ?? prev?.preview ?? 0
      }
      if (selection) {
        next.editorSelectionAnchor = selection.anchor
        next.editorSelectionHead = selection.head
      }
      rememberTabScroll(path, next)
    }
    const scheduleCapture = (): void => {
      if (frame) return
      frame = requestAnimationFrame(captureNow)
    }
    editorEl?.addEventListener('scroll', scheduleCapture, { passive: true })
    previewEl?.addEventListener('scroll', scheduleCapture, { passive: true })
    return () => {
      if (frame) cancelAnimationFrame(frame)
      captureNow()
      editorEl?.removeEventListener('scroll', scheduleCapture)
      previewEl?.removeEventListener('scroll', scheduleCapture)
    }
  }, [content?.path, mode, editorReady])

  // Restore a note tab's remembered editor state on (re)activation. Keyed on the
  // active path, which flips note → (diagram tab) → note even though the
  // editor view's own `pathChanged` does not — that's why opening a diagram
  // in a tab and returning otherwise snapped the note to the top. Runs after
  // the doc-sync effect dispatches the body so the editor selection and scroll
  // are restored before paint; the preview is restored best-effort now and
  // again from `onRendered` once async diagrams settle. Explicit jumps own the
  // scroll, so defer to a matching `pendingJumpLocation`.
  useLayoutEffect(() => {
    const path = content?.path ?? null
    // Only act on a genuine activation (path change). The `pendingJumpLocation`
    // dep keeps this closure's value fresh, but its later clearing must not
    // re-trigger a restore that would clobber an explicit jump.
    if (path === lastRestoredPathRef.current) return
    lastRestoredPathRef.current = path
    previewRestoreTargetRef.current = null
    lastProgrammaticPreviewTopRef.current = null
    if (!path || pendingJumpLocation?.path === path) return
    const remembered = recallTabScroll(path)
    if (!remembered) return

    const applyEditor = (): void => {
      const view = viewRef.current
      if (!view) return
      let restoredHead: number | null = null
      if (
        remembered.editorSelectionAnchor != null &&
        remembered.editorSelectionHead != null
      ) {
        const docLength = view.state.doc.length
        const anchor = Math.max(
          0,
          Math.min(docLength, remembered.editorSelectionAnchor)
        )
        const head = Math.max(
          0,
          Math.min(docLength, remembered.editorSelectionHead)
        )
        restoredHead = head
        const current = view.state.selection.main
        if (current.anchor !== anchor || current.head !== head) {
          view.dispatch({ selection: { anchor, head } })
        }
      }
      view.scrollDOM.scrollTop = remembered.editor
      if (remembered.editor <= 0 && restoredHead != null) {
        const cursor = view.coordsAtPos(restoredHead)
        const scroller = view.scrollDOM.getBoundingClientRect()
        if (!cursor || cursor.bottom < scroller.top || cursor.top > scroller.bottom) {
          view.dispatch({ effects: EditorView.scrollIntoView(restoredHead, { y: 'center' }) })
        }
      }
    }
    applyEditor()
    const raf = requestAnimationFrame(applyEditor)
    const postFocusTimeout = window.setTimeout(applyEditor, 0)

    if (remembered.preview > 0) {
      previewRestoreTargetRef.current = { path, top: remembered.preview }
      const previewEl = previewScrollRef.current
      if (previewEl) {
        previewEl.scrollTop = remembered.preview
        lastProgrammaticPreviewTopRef.current = previewEl.scrollTop
      }
    }
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(postFocusTimeout)
    }
  }, [content?.path, pendingJumpLocation?.path])

  // Beside the open note, or in the main notes when the tab has no folder.
  const newNoteBesideActive = async (): Promise<void> => {
    const state = useStore.getState()
    if (content && content.folder !== 'trash') await state.createNoteInCurrentFolder()
    else await state.createAndOpen('inbox', '', { focusTitle: true })
  }
  const openToolbarMenu = (e: ReactMouseEvent<HTMLElement>): void => {
    // Phone layouts replace this toolbar with a native action sheet.
    if (e.currentTarget.closest('.zn-mobile.zn-phone')) return
    const target = e.target as HTMLElement
    if (e.defaultPrevented || target.closest('input, textarea, [contenteditable="true"]')) return
    e.preventDefault()
    e.stopPropagation()
    setToolbarMenu({
      x: e.clientX,
      y: e.currentTarget.getBoundingClientRect().bottom + 4,
      button: target.closest<HTMLElement>('[data-toolbar-button]')?.dataset.toolbarButton
    })
  }
  const publishButton = content && supportsCloudPublishing && content.folder !== 'trash' && (
    <PublishedNoteButton key={content.path} note={content} />
  )
  const saveState = content && (
    <>
      {isDirty && saveError ? (
        // The save failed and the buffer is the only copy (#1108): a
        // word, not the dot every pending save shows for a moment.
        <span
          role="status"
          title={`${saveError} ZenNotes keeps trying.`}
          className="ml-2 shrink-0 rounded-full bg-danger/15 px-2 py-0.5 text-xs font-medium text-danger"
        >
          Not saved
        </span>
      ) : (
        isDirty && (
          <span
            data-unsaved
            aria-label="Unsaved changes"
            title="Unsaved changes"
            className="ml-2 h-2 w-2 rounded-full bg-accent/80"
          />
        )
      )}
    </>
  )
  // The minimal interface's one button for all of a note's tools. The pointer
  // or the keyboard on it opens them over the tabs; pressed, they stay, in the
  // row where there is room and else under it (styles/index.css).
  const toolsNeedOwnLine =
    paneRowWidth > 0 &&
    paneRowWidth - windowInsets.left - windowInsets.right < MIN_WIDTH_FOR_OPEN_TOOLS
  const openToolsUnder = noteToolsPinned && toolsNeedOwnLine
  const noteTools = (
    <>
      {publishButton}
      {toolbar}
    </>
  )
  const noteEnd = minimal && content && (
    <div
      ref={noteHeaderRef as RefObject<HTMLDivElement>}
      data-note-end
      className="no-drag flex shrink-0 items-center gap-3"
      onContextMenu={openToolbarMenu}
    >
      {!openToolsUnder && (
        <div data-note-tools={noteToolsPinned ? 'open' : 'hover'} className="flex items-center gap-3">
          {noteTools}
        </div>
      )}
      {saveError && saveState}
      <div
        data-note-more
        className="relative mr-2"
        // The click changes what is drawn, not where the typing goes.
        onMouseDown={(e) => e.preventDefault()}
      >
        <IconBtn
          title={noteToolsPinned ? 'Hide note tools' : 'Keep note tools open'}
          active={noteToolsPinned}
          // There the tools wrap down to where the tooltip would be.
          hideTooltip={toolsNeedOwnLine}
          onClick={() => setNoteToolsPinned(!noteToolsPinned)}
          tooltipAlign="right"
        >
          <MoreIcon width={16} height={16} />
        </IconBtn>
        {!saveError && saveState}
      </div>
    </div>
  )
  const openToolsRow = noteEnd && openToolsUnder && (
    <div
      data-note-tools-row
      className="no-drag flex shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-1 border-b border-paper-300/70 px-2 py-1.5"
      onContextMenu={openToolbarMenu}
    >
      {noteTools}
    </div>
  )
  const sidePanel = (id: SidePanelId, embedded = false): JSX.Element | null => {
    if (!content) return null
    const frame = { fitWidth: sidePanelFit.widths[id], embedded }
    if (id === 'connections') return <ConnectionsPanel note={content} {...frame} />
    if (id === 'comments') {
      return (
        <CommentsPanel
          note={content}
          {...frame}
          draft={commentDraft}
          onCaptureDraft={captureCommentDraft}
          onClearDraft={clearCommentDraft}
          onJump={jumpToComment}
        />
      )
    }
    if (id === 'outline') {
      return (
        <OutlinePanel
          note={content}
          {...frame}
          activeLine={activeOutlineLine}
          onJump={jumpToOutlineLine}
        />
      )
    }
    if (id === 'calendar') return <CalendarPanel note={content} {...frame} />
    return <TimelinePanel {...frame} />
  }
  const sideTabTitle = (id: SidePanelId): string => {
    const { label } = SIDE_PANEL_META[id]
    const count = id === 'comments' && openCommentCount > 0 ? ` (${openCommentCount})` : ''
    const key = SIDE_PANEL_KEYS[id]
    return labelWithShortcut(label + count, key ? getKeymapDisplay(tabNavOverrides, key) : '')
  }
  const paneControls = (
    <>
      {offersSidebar && (
        <IconBtn
          title={labelWithShortcut(
            'Show sidebar',
            getKeymapDisplay(tabNavOverrides, 'global.toggleSidebar')
          )}
          onClick={toggleSidebar}
          tooltipAlign="left"
        >
          <PanelLeftIcon width={16} height={16} />
        </IconBtn>
      )}
      <IconBtn
        title={labelWithShortcut(
          'Go back',
          getKeymapDisplay(tabNavOverrides, vimMode ? 'vim.historyBack' : 'global.historyBack')
        )}
        onClick={() => void jumpToPreviousNote()}
        disabled={!canGoBack}
        tooltipAlign="left"
      >
        <ArrowLeftIcon width={16} height={16} />
      </IconBtn>
      <IconBtn
        title={labelWithShortcut(
          'Go forward',
          getKeymapDisplay(tabNavOverrides, vimMode ? 'vim.historyForward' : 'global.historyForward')
        )}
        onClick={() => void jumpToNextNote()}
        disabled={!canGoForward}
        tooltipAlign="left"
      >
        <ArrowRightIcon width={16} height={16} />
      </IconBtn>
      {syncStatusHere && !hasTabs && <CompactSyncStatus />}
    </>
  )
  // What the controls (and the window buttons) take from the start and end of
  // the view's own header.
  const controlsWidth = Math.max((offersSidebar ? 3 : 2) * 30, measuredControlsWidth)
  const headerInsets =
    controlsSlot === 'view-header'
      ? ({
          '--zn-header-start': `${(windowInsets.left || 8) + controlsWidth + 8}px`,
          '--zn-header-end': `${windowInsets.right || 16}px`
        } as CSSProperties)
      : undefined

  const paneFrameClass = [
    'relative flex min-h-0 min-w-0 flex-1 flex-col',
    isActive ? '' : 'opacity-[0.98]'
  ].join(' ')

  return (
    <section
      ref={paneRootRef}
      data-pane-id={paneId}
      data-active-pane={isActive ? 'true' : undefined}
      className={paneFrameClass}
      style={headerInsets}
      data-header-drags={headerInsets && dragsWindow ? '' : undefined}
      onPointerDownCapture={(e) => {
        fingerPressRef.current = e.pointerType === 'touch'
      }}
      onMouseDownCapture={(e) => {
        // Set only when the claim changes something, so the focus effect runs
        // and takes it back: left standing, it would refuse a later focus.
        fingerClaimRef.current =
          fingerPressRef.current &&
          (!isActive || focusedPanel !== 'editor') &&
          e.target instanceof Element &&
          e.target.closest('.cm-editor') !== null
        setActivePane(paneId)
        setFocusedPanel('editor')
      }}
      onFocusCapture={(e) => {
        setActivePane(paneId)
        // The right-side panels live inside this pane, so focusing one of them
        // bubbles up here. Claiming 'editor' then would undo the panel focus
        // that pane navigation just set — which is why `<C-w>l` onto the
        // calendar used to bounce back to the editor, making it a dead end in
        // the focus cycle. Only the editor's own surfaces claim it. (#477)
        if (
          e.target instanceof HTMLElement &&
          e.target.closest(
            '[data-side-panel],[data-connections-panel],[data-comments-panel],[data-outline-panel],[data-calendar-panel],[data-timeline-panel]'
          )
        ) {
          return
        }
        setFocusedPanel('editor')
      }}
    >
      {hasTabs && (
        <div className={tabStripHeaderClass} style={tabStripStyle}>
          <div
            className="flex shrink-0 items-center gap-0.5 self-center"
            style={windowInsets.left ? { marginLeft: windowInsets.left } : undefined}
          >
            {paneControls}
          </div>
          <div
            ref={tabStripRef}
            className={tabStripClass}
            onDragOver={handleTabStripDragOver}
            onDrop={handleTabStripDrop}
          >
            {tabItems.map((tab, i) => {
            // Draw a subtle vertical separator between the last pinned
            // tab and the first unpinned one (VSCode convention). The
            // separator is a flex sibling, not a wrapper, so drag hit-
            // detection on the tab itself is unchanged.
            const prevPinned = i > 0 ? tabItems[i - 1].pinned : false
            const needsSeparator = prevPinned && !tab.pinned
            return (
              <Fragment key={tab.path}>
                {needsSeparator && (
                  <div
                    aria-hidden
                    className="mx-0.5 h-5 shrink-0 self-center border-l border-paper-300/70"
                  />
                )}
                {renderTab(tab)}
              </Fragment>
            )
          })}
          </div>
          {minimal && (
            <>
              <div data-line-new className="no-drag ml-1 shrink-0 self-center">
                <IconBtn
                  title={labelWithShortcut(
                    'New note',
                    getKeymapDisplay(tabNavOverrides, 'global.newNoteHere')
                  )}
                  onClick={() => void newNoteBesideActive()}
                >
                  <PlusIcon width={15} height={15} />
                </IconBtn>
              </div>
              {/* The free end of the row moves the window and takes a dropped tab. */}
              <div
                className="min-w-0 flex-1"
                onDragOver={handleTabStripDragOver}
                onDrop={handleTabStripDrop}
              />
              {syncStatusHere && (
                <div data-line-sync className="no-drag shrink-0 self-center">
                  <CompactSyncStatus />
                </div>
              )}
              {!noteHeaderShown && noteEnd}
            </>
          )}
        </div>
      )}
      {controlsSlot === 'own-row' && (
        <div
          data-pane-controls
          className={`flex h-10 shrink-0 items-center gap-0.5 px-2${dragsWindow ? ' drag-region' : ''}`}
          style={windowInsets.left ? { paddingLeft: windowInsets.left } : undefined}
        >
          {paneControls}
        </div>
      )}
      {sidebarSlot === 'pane-strip' && (
        <div data-sidebar-restore className={tabStripHeaderClass}>
          <div className="flex shrink-0 items-center self-center">
            <IconBtn
              title={labelWithShortcut(
                'Show sidebar',
                getKeymapDisplay(tabNavOverrides, 'global.toggleSidebar')
              )}
              onClick={toggleSidebar}
              tooltipAlign="left"
            >
              <PanelLeftIcon width={16} height={16} />
            </IconBtn>
          </div>
        </div>
      )}
      {dragsWindow && !minimal && !hasTabs && !content && !zenMode && sidebarSlot !== 'pane-strip' && (
        // No tab strip and no header: keep something to move the window by.
        <div aria-hidden className="drag-region h-8 shrink-0" />
      )}
      {content && !zenMode && noteHeaderShown && (
        <header
          ref={minimal ? undefined : noteHeaderRef}
          data-view-header
          onContextMenu={openToolbarMenu}
          className={`glass-header note-pane-header flex shrink-0 items-center justify-between gap-x-3 gap-y-1 px-4${
            dragsWindow && !hasTabs ? ' drag-region' : ''
          }`}
        >
          {/* The buttons used to run off the edge of a narrow pane (#1164). They
              take a row of their own once the title would have less than this. */}
          <div className="flex min-w-20 flex-1 items-center gap-1">
            {sidebarSlot === 'note-header' && (
              <div data-sidebar-restore className="-ml-2 mr-1 shrink-0">
                <IconBtn
              title={labelWithShortcut(
                'Show sidebar',
                getKeymapDisplay(tabNavOverrides, 'global.toggleSidebar')
              )}
              onClick={toggleSidebar}
              tooltipAlign="left"
            >
                  <PanelLeftIcon width={16} height={16} />
                </IconBtn>
              </div>
            )}
            <Breadcrumb
              note={content}
              autoFocus={isActive && pendingTitleFocusPath === content.path}
              onAutoFocusHandled={clearPendingTitleFocus}
              onRename={renameTitle}
            />
            {!minimal && publishButton}
            {!minimal && saveState}
          </div>
          {minimal ? noteEnd : toolbar}
        </header>
      )}
      {!zenMode && openToolsRow}
      <div ref={paneRowRef} className="min-h-0 min-w-0 flex flex-1">
        <div
          ref={paneBodyRef}
          className={[
            'relative flex min-h-0 min-w-0 flex-1 flex-col',
            paneDropEdge && paneDropEdge !== 'center' ? 'bg-accent/4' : ''
          ].join(' ')}
          onDragOver={handlePaneBodyDragOver}
          onDragLeave={handlePaneBodyDragLeave}
          onDrop={handlePaneBodyDrop}
        >
          {paneDropEdge && <PaneDropOverlay edge={paneDropEdge} />}
          {assetDropActive && (
            <div className="pointer-events-none absolute inset-3 z-20 rounded-xl border-2 border-dashed border-accent/55 bg-accent/8" />
          )}
          {isWorkflowsTabPath(activeTab) ? (
            <LazyWorkflowsView />
          ) : isAtlasTabPath(activeTab) ? (
            <LazyAtlasView />
          ) : isOneLineTabPath(activeTab) ? (
            <LazyOneLineView isActive={isActive} />
          ) : isTasksTabPath(activeTab) ? (
            <TasksView />
          ) : isQuickNotesTabPath(activeTab) ? (
            <QuickNotesView />
          ) : isTagsTabPath(activeTab) ? (
            <TagView />
          ) : isHelpTabPath(activeTab) ? (
            <HelpView />
          ) : isArchiveTabPath(activeTab) ? (
            <ArchiveView />
          ) : isTrashTabPath(activeTab) ? (
            <TrashView />
          ) : isAssetsViewTabPath(activeTab) ? (
            <AssetsView />
          ) : isUnresolvedLinksTabPath(activeTab) ? (
            <UnresolvedLinksView />
          ) : activeTab && isGalleryTabPath(activeTab) ? (
            <GalleryView key={activeTab} tabPath={activeTab} isActive={isActive} />
          ) : activeTab && isAssetTabPath(activeTab) ? (
            isDatabaseCsvPath(assetPathFromTab(activeTab) ?? '') ? (
              // Keyed like GalleryView: another database opened in this pane
              // starts fresh instead of inheriting this one's scroll, raw-CSV
              // mode and open menus.
              <DatabaseView
                key={activeTab}
                tabPath={databaseTabPath(assetPathFromTab(activeTab) as string)}
                isActive={isActive}
              />
            ) : (
              <AssetTabView tabPath={activeTab} vaultRoot={vault?.root ?? null} />
            )
          ) : activeTab && isDiagramTabPath(activeTab) ? (
            <LazyDiagramTabView diagram={diagramFromTabPath(activeTab)} />
          ) : activeTab && isDatabaseTabPath(activeTab) ? (
            <DatabaseView key={activeTab} tabPath={activeTab} isActive={isActive} />
          ) : activeTab && isExcalidrawPath(activeTab) ? (
            <LazyExcalidrawView path={activeTab} />
          ) : activeTab &&
            content &&
            (isObsidianExcalidrawPath(activeTab) ||
              isObsidianExcalidrawMarkdown(content.body)) ? (
            <ObsidianExcalidrawPrompt path={activeTab} />
          ) : content ? (
            <>
              {/* Above both surfaces, so Edit, Preview and split all show it; a
                  sibling that renders nothing keeps the editor's DOM in place
                  when it comes and goes. */}
              <CloudConflictNoteBanner path={content.path} />
              <AgentEditNoteBanner
                path={content.path}
                reviewing={agentReview.session?.path === content.path}
                onReview={() => reviewAgentChanges(content.path)}
              />
              {agentReview.session?.path === content.path && (
                <AgentReviewBar
                  session={agentReview.session}
                  onAcceptAll={agentReview.acceptAll}
                  onRejectAll={agentReview.rejectAll}
                  onDone={agentReview.stopReview}
                />
              )}
              {noteCover && noteCoverPlacement === 'pinned' && (
                <NoteCover
                  notePath={content.path}
                  cover={noteCover}
                  variant="pinned"
                  claimable={isActive}
                />
              )}
              {noteCover &&
                noteCoverPlacement === 'scroll' &&
                noteCoverSlot &&
                createPortal(
                  <NoteCover
                    notePath={content.path}
                    cover={noteCover}
                    variant="scroll"
                    claimable={isActive}
                  />,
                  noteCoverSlot
                )}
              <div
                className={[
                  'min-h-0 min-w-0 flex-1 overflow-hidden',
                  splitMode ? 'flex flex-row' : 'flex flex-col'
                ].join(' ')}
              >
                <div
                  ref={editorSurfaceRef}
                  className={[
                    'relative min-h-0 min-w-0',
                    splitMode
                      ? 'flex min-w-0 flex-[1.05] flex-col border-r border-paper-300/70'
                      : 'flex flex-1 flex-col'
                  ].join(' ')}
                  style={{ display: showEditor ? 'flex' : 'none' }}
                  onMouseDown={(e) => {
                    const view = viewRef.current
                    if (!view) return
                    const sel = view.state.selection.main
                    rightPressRef.current =
                      e.button === 2 ? { from: sel.from, to: sel.to, at: Date.now() } : null
                  }}
                  onContextMenu={(e) => {
                    // Native browser context menu in Electron is threadbare
                    // (no Copy/Cut/Paste unless dev tools are open), so we
                    // roll our own using CodeMirror's selection state.
                    const view = viewRef.current
                    if (!view) return
                    e.preventDefault()
                    view.focus()
                    const sel = view.state.selection.main
                    const press = rightPressRef.current
                    rightPressRef.current = null
                    const recentPress = press && Date.now() - press.at < 5000 ? press : null
                    const calloutRange = calloutRangeForMenu(
                      view,
                      recentPress ?? { from: sel.from, to: sel.to },
                      recentPress || e.button === 2 ? { x: e.clientX, y: e.clientY } : null
                    )
                    setSelectionCommentAction(null)
                    setEditorMenu({
                      x: e.clientX,
                      y: e.clientY,
                      hasSelection: !sel.empty,
                      selFrom: sel.from,
                      selTo: sel.to,
                      link: copyableLinkAtPointer(view, e.clientX, e.clientY),
                      calloutRange,
                      callout: editorCalloutTarget(view, calloutRange)
                    })
                  }}
                  >
                    {imageDropIndicatorTop != null && (
                    <div
                      className="pointer-events-none absolute inset-x-4 z-20"
                      style={{ top: imageDropIndicatorTop }}
                    >
                      <div className="relative h-0.5 rounded-full bg-accent shadow-[0_0_0_1px_rgb(var(--z-accent)/0.18)]">
                        <div className="absolute -left-1.5 -top-1 h-2.5 w-2.5 rounded-full border border-paper-50/70 bg-accent" />
                        </div>
                      </div>
                    )}
                    {editorReady ? (
                      <div
                        ref={setContainerRef}
                        className={[
                          'min-h-0 min-w-0 flex-1',
                          // WYSIWYG styling (code-block cards, etc.) is gated on
                          // the same `livePreview` condition that loads the
                          // wysiwyg plugins, so CSS and plugins stay in lockstep.
                          livePreview ? 'cm-wysiwyg' : ''
                        ].join(' ')}
                      />
                    ) : (
                      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center text-sm text-ink-400">
                        Preparing editor…
                      </div>
                    )}
                  </div>
                {showPreview && (
                  <div
                    ref={previewScrollRef}
                    data-preview-scroll
                    tabIndex={0}
                    aria-label="Note preview"
                    className={[
                      'min-h-0 min-w-0 overflow-y-auto outline-none focus:outline-none focus-visible:outline-none',
                      splitMode
                        ? 'flex min-w-0 flex-1 flex-col bg-paper-50/10'
                        : 'flex-1'
                    ].join(' ')}
                  >
                    {noteCover && noteCoverPlacement === 'scroll' && (
                      <NoteCover
                        notePath={content.path}
                        cover={noteCover}
                        variant="scroll"
                        claimable={isActive}
                      />
                    )}
                    <Preview
                      markdown={previewMarkdown}
                      notePath={content.path}
                      onRequestEdit={handlePreviewRequestEdit}
                      onRendered={handlePreviewRendered}
                    />
                  </div>
                )}
              </div>
            </>
          ) : loading ? (
            <div className="flex min-h-0 flex-1 items-center justify-center text-sm text-ink-400">
              Loading…
            </div>
          ) : zenMode ? (
            <EmptyPaneState
              sidebarOpen={sidebarOpen}
              zenMode={zenMode}
              onShowSidebar={() => {
                toggleSidebar()
                setFocusedPanel('sidebar')
              }}
            />
          ) : (
            <HomeView
              sidebarOpen={sidebarOpen}
              onShowSidebar={() => {
                toggleSidebar()
                setFocusedPanel('sidebar')
              }}
            />
          )}
        </div>
        {content &&
          !minimal &&
          SIDE_PANEL_IDS.filter(sidePanelShown).map((id) => (
            <Fragment key={id}>{sidePanel(id)}</Fragment>
          ))}
        {content &&
          minimal &&
          [sidePanelFit.pinned, sidePanelFit.strip].map(
            (id) =>
              id && (
                // Keyed by panel, so pinning one moves it and keeps what is
                // typed in it.
                <SidePanelColumn
                  key={id}
                  id={id}
                  width={sidePanelFit.widths[id] ?? sidePanelWidths.side}
                  onResize={(px) =>
                    setPanelWidth(id === sidePanelFit.pinned ? 'sidePinned' : 'side', px)
                  }
                  tabs={
                    id === sidePanelFit.pinned
                      ? []
                      : sideTabs({
                          available: (tab) => tab !== 'calendar' || calendarAvailable,
                          hidden: hiddenButtons,
                          current: id,
                          elsewhere: sidePanelFit.pinned
                        })
                  }
                  tabTitle={sideTabTitle}
                  pinned={id === pinnedSidePanel}
                  onSelect={showSidePanel}
                  onTogglePin={() => toggleSidePanelPin(id)}
                  onClose={sidePanelFit.pinned ? hideSideTabs : () => toggleSidePanel()}
                  onContextMenu={openToolbarMenu}
                  hideTooltips={!!toolbarMenu}
                >
                  {sidePanel(id, true)}
                </SidePanelColumn>
              )
          )}
        {!minimal && (
          <TuckedPanelsRail
            tucked={sidePanelFit.tucked}
            onReveal={(id) => {
              revealSidePanel(id)
              // The button that was clicked is gone once its panel is showing,
              // and focus must not fall to the page body with it.
              viewRef.current?.focus()
            }}
          />
        )}
      </div>
      {content &&
        showEditor &&
        selectionCommentAction &&
        !commentDraft &&
        !zenMode && (
          <EditorSelectionToolbar
            x={selectionCommentAction.x}
            y={selectionCommentAction.y}
            onWrap={(marker) => {
              const view = viewRef.current
              if (view) toggleWrap(view, marker)
            }}
            onLink={() => {
              const view = viewRef.current
              if (view) wrapLink(view)
            }}
            onComment={() => captureCommentDraft()}
            onBlockType={(type) => {
              const view = viewRef.current
              if (view) setBlockType(view, type)
            }}
            onDismiss={() => viewRef.current?.focus()}
          />
        )}
      {controlsSlot === 'view-header' && (
        // Over the start of the view's header, which leaves this room free
        // (`--zn-header-start`). Last in the pane, so the header's drag region
        // does not cover it.
        <div
          ref={setControlsNode}
          data-pane-controls
          className="absolute top-0 z-20 flex h-12 items-center gap-0.5"
          style={{ left: windowInsets.left || 8 }}
        >
          {paneControls}
        </div>
      )}
      {tabMenu && (
        <ContextMenu
          x={tabMenu.x}
          y={tabMenu.y}
          items={tabMenuItems}
          onClose={() => setTabMenu(null)}
        />
      )}
      {editorMenu && (
        <ContextMenu
          x={editorMenu.x}
          y={editorMenu.y}
          items={buildEditorContextItems(
            viewRef.current,
            editorMenu.hasSelection,
            captureCommentDraft,
            { from: editorMenu.selFrom, to: editorMenu.selTo },
            editorMenu.link,
            calloutMenuEntries(editorMenu.callout).map(
              (entry): ContextMenuItem => ({
                label: entry.label,
                disabled: entry.disabled,
                mark: entry.reason,
                hint: entry.action === 'remove' ? undefined : calloutChordHint,
                onSelect: () => {
                  const view = viewRef.current
                  if (!view) return
                  const { calloutRange, callout } = editorMenu
                  if (entry.action === 'remove') {
                    removeCalloutIn(view, calloutRange)
                    // A phone that opened the note to read keeps its keyboard down.
                    if (!hostOpensNotesToRead()) view.focus()
                    return
                  }
                  setCalloutMenu({
                    x: editorMenu.x,
                    y: editorMenu.y,
                    range: calloutRange,
                    current: callout.kind === 'callout' ? callout.callout.type : null
                  })
                }
              })
            )
          )}
          onClose={() => setEditorMenu(null)}
        />
      )}
      {calloutMenu && (
        <ContextMenu
          x={calloutMenu.x}
          y={calloutMenu.y}
          title="Callout type"
          items={calloutTypeChoices(calloutMenu.current).map(
            (choice): ContextMenuItem => ({
              label: choice.label,
              icon: (
                <span aria-hidden className="w-5 text-center">
                  {choice.icon}
                </span>
              ),
              checked: choice.checked,
              keywords: choice.keywords,
              onSelect: () => {
                const view = viewRef.current
                if (!view) return
                setCalloutType(view, calloutMenu.range, choice.type)
                // A phone that opened the note to read keeps its keyboard down.
                if (!hostOpensNotesToRead()) view.focus()
              }
            })
          )}
          onClose={() => setCalloutMenu(null)}
        />
      )}
      {codeLanguageMenu && (
        <ContextMenu
          x={codeLanguageMenu.x}
          y={codeLanguageMenu.y}
          title="Code block language"
          findPlaceholder="Find a language"
          anchorTop={codeLanguageMenu.anchorTop}
          items={codeLanguageMenuItems}
          onClose={() => setCodeLanguageMenu(null)}
        />
      )}
    </section>
  )
}

/** The shortcut that shows each panel; the calendar has one in Vim mode only. */
const SIDE_PANEL_KEYS: Partial<Record<SidePanelId, KeymapId>> = {
  connections: 'global.toggleConnections',
  comments: 'global.toggleCommentsPanel',
  outline: 'global.toggleOutlinePanel',
  timeline: 'global.toggleTimelinePanel'
}
/** Below this, note tools that are kept open get a line of their own. */
const MIN_WIDTH_FOR_OPEN_TOOLS = 700
/** Below this Back and Forward leave the header to the note's own controls. */
const MIN_WIDTH_FOR_HEADER_CONTROLS = 300

/** Whether a page view starts with a header the pane's controls can sit in. */
function viewDrawsHeader(tab: string | null): boolean {
  if (!tab) return false
  // A note, whose header arrives with its text.
  if (!tab.startsWith('zen://')) return true
  return (
    isTasksTabPath(tab) ||
    isTagsTabPath(tab) ||
    isWorkflowsTabPath(tab) ||
    isAssetsViewTabPath(tab) ||
    isUnresolvedLinksTabPath(tab) ||
    isGalleryTabPath(tab) ||
    isAssetTabPath(tab) ||
    isDatabaseTabPath(tab)
  )
}

function AssetTabView({
  tabPath,
  vaultRoot
}: {
  tabPath: string
  vaultRoot: string | null
}): JSX.Element {
  const assetPath = assetPathFromTab(tabPath)
  const title = assetTitleFromPath(assetPath)
  const assetUrl =
    assetPath && vaultRoot ? window.zen.resolveVaultAssetUrl(vaultRoot, assetPath) : null
  const assetKind = assetPath ? classifyLocalAssetHref(assetPath) ?? 'file' : 'file'
  // The page a followed link named (#1085). A new nonce remounts the frame, so
  // following the same link again returns to that spot.
  const location = useAssetTabLocations((s) => s.byTab[tabPath] ?? null)
  const [pdfFrameName] = useState(nextPdfFrameName)
  const pdfFrameRef = useRef<HTMLIFrameElement | null>(null)
  const showsPdf = assetKind === 'pdf' && !!assetPath && !!assetUrl && canShowPdfInline()
  const canCopyPdfLink = showsPdf && typeof window.zen.readPdfViewLocation === 'function'
  // Mark the spot a followed link landed on, once per follow (#1085).
  const locationNonce = location?.nonce ?? 0
  const locationFragment = location?.fragment ?? null
  useEffect(() => {
    if (!showsPdf || !locationNonce) return
    flashPdfFrameOnce(`tab:${tabPath}:${locationNonce}`, pdfFrameName, locationFragment)
  }, [showsPdf, locationNonce, locationFragment, tabPath, pdfFrameName])
  const canReveal =
    !!assetPath &&
    window.zen.getAppInfo().runtime === 'desktop' &&
    useStore.getState().workspaceMode !== 'remote'

  const body = !assetPath || !assetUrl ? (
    <div className="flex min-h-0 flex-1 items-center justify-center text-sm text-ink-400">
      Couldn't resolve asset path.
    </div>
  ) : assetKind === 'image' ? (
    <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-auto bg-black/5 p-6">
      <img
        src={assetUrl}
        alt={title}
        className="max-h-full max-w-full rounded-lg object-contain shadow-sm"
      />
    </div>
  ) : assetKind === 'video' ? (
    <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center bg-black">
      <video src={assetUrl} controls className="max-h-full max-w-full" />
    </div>
  ) : assetKind === 'audio' ? (
    <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center bg-paper-100/35 p-6">
      <div className="w-full max-w-md rounded-lg border border-paper-300/70 bg-paper-50/80 p-4 shadow-sm">
        <div className="mb-3 truncate text-sm font-medium text-ink-900">{title}</div>
        <audio src={assetUrl} controls className="w-full" />
      </div>
    </div>
  ) : assetKind === 'pdf' && !canShowPdfInline() ? (
    <PdfOpenElsewhere assetPath={assetPath} title={title} />
  ) : (
    <iframe
      key={assetKind === 'pdf' && location ? location.nonce : 0}
      ref={pdfFrameRef}
      src={assetKind === 'pdf' && location ? assetUrl + location.fragment : assetUrl}
      name={showsPdf ? pdfFrameName : undefined}
      {...(showsPdf ? { [PDF_FRAME_ATTR]: assetPath } : {})}
      title={title}
      className="min-h-0 min-w-0 flex-1 border-0 bg-paper-50"
    />
  )

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header
        data-view-header
        className="glass-header flex h-12 shrink-0 items-center justify-between gap-3 border-b border-paper-300/70 px-4"
      >
        <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-ink-900">
          <DocumentIcon width={15} height={15} className="shrink-0 text-accent" />
          <span className="truncate">{title}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {canCopyPdfLink && (
            <button
              type="button"
              title="Copy a Markdown link to the page you're on"
              className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-ink-500 hover:bg-paper-200 hover:text-ink-900"
              onClick={() => void copyPdfLocationLink(pdfFrameRef.current)}
            >
              <LinkIcon width={13} height={13} />
              Copy link
            </button>
          )}
          {canReveal && assetPath && (
            <button
              type="button"
              className="rounded-md px-2 py-1 text-xs font-medium text-ink-500 hover:bg-paper-200 hover:text-ink-900"
              onClick={() => void window.zen.revealNote(assetPath)}
            >
              Reveal
            </button>
          )}
        </div>
      </header>
      {body}
    </div>
  )
}

/**
 * Build the right-click menu shown over the editor text. Uses the live
 * CodeMirror view for clipboard / undo / redo / select-all commands.
 */
function HighlightSwatch({ color }: { color: string }): JSX.Element {
  return (
    <span
      className="inline-block h-3.5 w-3.5 rounded-[3px] border border-paper-300"
      style={{ backgroundColor: `rgb(var(--hl-${color}) / 0.7)` }}
    />
  )
}

/** The outside link whose rendered glyphs sit under the pointer, or null. The
 *  range check is what tells "on the link" from "clamped to the link" when
 *  the pointer is in blank space beside a line (#587). */
function copyableLinkAtPointer(view: EditorView, x: number, y: number): CopyableLink | null {
  const pos = view.posAtCoords({ x, y })
  if (pos == null) return null
  const range = linkRangeAtCursor(view.state.doc.toString(), pos)
  if (!range || !pointerOverRange(view, range.from, range.to, x, y)) return null
  return copyableLink(range.target, range.kind)
}

function buildEditorContextItems(
  view: EditorView | null,
  hasSelection: boolean,
  onAddComment: () => void,
  // Selection snapshotted when the menu opened, applied by the highlight actions
  // so they don't depend on the live selection surviving the menu. (#416)
  selRange: { from: number; to: number },
  link: CopyableLink | null,
  // Turn into callout, or Change type and Remove inside one (#1016).
  calloutItems: ContextMenuItem[]
): ContextMenuItem[] {
  if (!view) return []

  // "Highlight" group (selection only): default (yellow) via `==`, named colors
  // via `<mark class>`, and a remove action. Shares applyHighlight with ⇧⌘H.
  const highlightItems: ContextMenuItem[] = hasSelection
    ? [
        {
          label: 'Highlight',
          hint: formatKeyToken('Mod+Shift+H'),
          icon: <HighlighterIcon width={14} height={14} />,
          onSelect: async () => applyHighlight(view, 'yellow', selRange)
        },
        ...HIGHLIGHT_COLORS.filter((c) => c.id !== 'yellow').map(
          (c): ContextMenuItem => ({
            label: `Highlight: ${c.label}`,
            icon: <HighlightSwatch color={c.id} />,
            onSelect: async () => applyHighlight(view, c.id, selRange)
          })
        ),
        {
          label: 'Remove highlight',
          onSelect: async () => applyHighlight(view, 'remove', selRange)
        },
        { kind: 'separator' }
      ]
    : []

  const copy = async (): Promise<void> => {
    const sel = view.state.selection.main
    if (sel.empty) return
    const text = view.state.sliceDoc(sel.from, sel.to)
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      /* clipboard may be blocked */
    }
  }

  const cut = async (): Promise<void> => {
    const sel = view.state.selection.main
    if (sel.empty) return
    await copy()
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: '' },
      selection: { anchor: sel.from }
    })
    view.focus()
  }

  const paste = async (): Promise<void> => {
    // A menu click carries no clipboard data, so read it: an image takes the
    // same import as Mod+V, anything else goes in as text.
    const { images, text } = await readSystemClipboardForNote()
    if (pasteImageFilesIntoEditor(view, images)) return
    if (!text) return
    const sel = view.state.selection.main
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: text },
      selection: { anchor: sel.from + text.length }
    })
    view.focus()
  }

  return [
    // A right-click on a web link or an email address leads with the link
    // itself, the way a browser's menu does.
    ...(link ? linkMenuItems(link) : []),
    {
      label: 'Add comment',
      hint: 'Enter',
      icon: <FeedbackIcon width={14} height={14} />,
      disabled: !hasSelection,
      onSelect: async () => {
        onAddComment()
      }
    },
    { kind: 'separator' },
    ...highlightItems,
    { label: 'Cut', hint: formatKeyToken('Mod+X'), disabled: !hasSelection, onSelect: cut },
    { label: 'Copy', hint: formatKeyToken('Mod+C'), disabled: !hasSelection, onSelect: copy },
    { label: 'Paste', hint: formatKeyToken('Mod+V'), onSelect: paste },
    { kind: 'separator' },
    ...(calloutItems.length > 0 ? [...calloutItems, { kind: 'separator' as const }] : []),
    {
      label: 'Select All',
      hint: formatKeyToken('Mod+A'),
      onSelect: async () => {
        // The same select all as Mod+A, title left out first (#1006).
        selectNoteText(view)
        view.focus()
      }
    },
    { kind: 'separator' },
    {
      label: 'Undo',
      hint: formatKeyToken('Mod+Z'),
      onSelect: async () => {
        undo(view)
        view.focus()
      }
    },
    {
      label: 'Redo',
      hint: formatKeyToken('Mod+Shift+Z'),
      onSelect: async () => {
        redo(view)
        view.focus()
      }
    }
  ]
}

function PaneDropOverlay({ edge }: { edge: PaneEdge }): JSX.Element {
  const classByEdge: Record<PaneEdge, string> = {
    center:
      'inset-3 rounded-xl border-2 border-dashed border-accent/65 bg-accent/10 shadow-[inset_0_0_0_1px_rgb(var(--z-accent)/0.22)]',
    left: 'left-3 top-3 bottom-3 w-1/3 rounded-xl border border-accent/55 bg-accent/10',
    right: 'right-3 top-3 bottom-3 w-1/3 rounded-xl border border-accent/55 bg-accent/10',
    top: 'left-3 right-3 top-3 h-1/3 rounded-xl border border-accent/55 bg-accent/10',
    bottom: 'left-3 right-3 bottom-3 h-1/3 rounded-xl border border-accent/55 bg-accent/10'
  }
  return (
    <div className="pointer-events-none absolute inset-0 z-20">
      <div className={['absolute', classByEdge[edge]].join(' ')} />
    </div>
  )
}

function EmptyPaneState({
  sidebarOpen,
  zenMode,
  onShowSidebar
}: {
  sidebarOpen: boolean
  zenMode: boolean
  onShowSidebar: () => void
}): JSX.Element {
  const overrides = useStore((s) => s.keymapOverrides)
  const zenKey = getKeymapDisplay(overrides, 'global.toggleZenMode')
  const sidebarKey = getKeymapDisplay(overrides, 'global.toggleSidebar')
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-6">
      <div className="max-w-md rounded-3xl border border-paper-300/70 bg-paper-50/35 px-6 py-6 text-center shadow-[0_18px_48px_rgba(15,23,42,0.08)] backdrop-blur-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-paper-300/70 bg-paper-100/80 text-ink-600">
          <PanelLeftIcon width={20} height={20} />
        </div>
        <h2 className="mt-4 text-base font-medium text-ink-900">
          {zenMode ? 'Zen mode is on' : sidebarOpen ? 'No note selected' : 'Sidebar hidden'}
        </h2>
        <p className="mt-2 text-sm leading-6 text-ink-500">
          {zenMode
            ? `Leave Zen mode${zenKey ? ` with ${zenKey}` : ''} to bring the rest of the app chrome back.`
            : sidebarOpen
            ? 'Select a note from the sidebar, or create a new one to start writing.'
            : 'Bring the sidebar back to browse your notes, folders, and shortcuts.'}
        </p>
        {!zenMode && !sidebarOpen && (
          <div className="mt-5 flex items-center justify-center">
            <button
              type="button"
              onClick={onShowSidebar}
              className="inline-flex items-center gap-2 rounded-xl border border-paper-300 bg-paper-100 px-3.5 py-2 text-sm font-medium text-ink-900 transition-colors hover:bg-paper-200"
            >
              <PanelLeftIcon width={16} height={16} />
              <span>Show sidebar</span>
              {sidebarKey && (
                <span className="rounded-md border border-paper-300/80 bg-paper-50/80 px-1.5 py-0.5 font-mono text-xs text-ink-500">
                  {sidebarKey}
                </span>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/** Where the folds of `path` in the open vault are kept (lib/note-folds). */
function noteFoldsKeyFor(path: string): string {
  return noteFoldsKey(useStore.getState().vault?.root, path)
}

/**
 * Undo history between launches (Vim's `undofile`, #793): only with the
 * setting on, and only on a host that can keep it somewhere that is not the
 * vault. Everything here is fire and forget; a note whose history cannot be
 * saved or read simply starts a clean one next time.
 */
function noteUndoFileEnabled(): boolean {
  return useStore.getState().persistUndoHistory && !!window.zen?.writeNoteUndoHistory
}

/**
 * Save the history of the note `state` shows. With nothing to undo there is
 * nothing to write, and nothing is erased either: the same note can be open in
 * a second pane whose history was just saved, and a file that no longer fits
 * the text is ignored when it is read and replaced by the next real save.
 */
function saveNoteUndoFile(path: string | null, state: EditorState): void {
  if (!path || !noteUndoFileEnabled()) return
  const saved = serializeNoteUndoHistory(state)
  if (saved === null) return
  void window.zen.writeNoteUndoHistory?.(path, saved)?.catch(() => undefined)
}

function forgetNoteUndoFile(path: string | null): void {
  if (!path || !noteUndoFileEnabled()) return
  void window.zen.writeNoteUndoHistory?.(path, null)?.catch(() => undefined)
}

/**
 * Hand a note the history it had when the app last quit. It only applies while
 * `view` still shows that note with nothing to undo yet: a history kept in
 * memory, or an edit made while the file was being read, wins.
 */
function loadNoteUndoFile(
  view: EditorView,
  compartment: Compartment | null,
  path: string | null,
  stillShowing: () => boolean
): void {
  if (!path || !compartment || !noteUndoFileEnabled()) return
  if (undoDepth(view.state) > 0 || redoDepth(view.state) > 0) return
  void window.zen
    .readNoteUndoHistory?.(path)
    ?.then((saved) => {
      if (!saved || !stillShowing()) return
      if (undoDepth(view.state) > 0 || redoDepth(view.state) > 0) return
      const restored = noteUndoHistoryFromFile(saved, view.state.doc.toString())
      if (!restored) return
      view.dispatch({ effects: compartment.reconfigure([]) })
      view.dispatch({ effects: compartment.reconfigure(restored) })
    })
    .catch(() => undefined)
}

function ToggleGroup({
  options,
  mode,
  onChange
}: {
  options: typeof MODE_OPTIONS
  mode: PaneMode
  onChange: (m: PaneMode) => void
}): JSX.Element {
  const keymapOverrides = useStore((s) => s.keymapOverrides)
  return (
    <div className="flex items-center gap-1 rounded-md bg-paper-200/70 p-0.5 text-xs">
      {options.map((option) => {
        const label = labelWithShortcut(
          option.tooltipLabel,
          getKeymapDisplay(keymapOverrides, option.keymapId)
        )
        return (
          <button
            key={option.mode}
            data-toolbar-button={option.mode}
            onClick={() => onChange(option.mode)}
            title={label}
            aria-label={label}
            className={[
              'rounded px-2 py-1 transition-colors',
              mode === option.mode
                ? 'bg-paper-50 text-ink-900 shadow-sm'
                : 'text-ink-500 hover:text-ink-800'
            ].join(' ')}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

const INVALID_FILENAME_CHARS = /[/\\:*?"<>|#^\[\]]/

/** The field a note is named in: the breadcrumb's title, or its own tab. */
function NoteTitleInput({
  note,
  autoFocus,
  onAutoFocusHandled,
  onRename,
  onDone
}: {
  note: { path: string; title: string }
  autoFocus: boolean
  onAutoFocusHandled: () => void
  onRename: (next: string) => void
  onDone: () => void
}): JSX.Element {
  const [value, setValue] = useState(note.title)
  const [warning, setWarning] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => setValue(note.title), [note.title])
  useEffect(() => setWarning(''), [note.path])
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
      // Focusing scrolls a name wider than the row to its tail. Show its start
      // instead, still fully selected (zennotesandroid#126).
      if (inputRef.current) inputRef.current.scrollLeft = 0
      if (autoFocus) onAutoFocusHandled()
    })
    return () => cancelAnimationFrame(raf)
  }, [autoFocus, onAutoFocusHandled, note.path])

  const commitRename = (rawValue = value): boolean => {
    setWarning('')
    const trimmed = rawValue.trim()
    if (!trimmed || trimmed === note.title) {
      setValue(note.title)
      return true
    }
    if (INVALID_FILENAME_CHARS.test(trimmed)) {
      setWarning('Invalid characters: # ^ [ ] | \\ : * ? " < >')
      requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      })
      return false
    }
    onRename(trimmed)
    return true
  }

  return (
    <input
      ref={inputRef}
      data-note-title-input=""
      spellCheck={false}
      value={value}
      placeholder="Untitled"
      onFocus={() => useStore.getState().setFocusedPanel('editor')}
      onChange={(e) => {
        setValue(e.target.value)
        setWarning('')
      }}
      onBlur={() => {
        if (commitRename()) onDone()
      }}
      onKeyDown={(e) => {
        // While an IME composition is active, Enter confirms the conversion
        // (and Escape cancels it), so don't commit/cancel the rename. (#183)
        if (isImeComposing(e)) return
        if (e.key === 'Enter') {
          e.preventDefault()
          e.stopPropagation()
          if (!commitRename()) return
          onDone()
          focusEditorNormalMode()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          setValue(note.title)
          setWarning('')
          onDone()
          focusEditorNormalMode()
        }
      }}
      title={warning || 'Rename note'}
      aria-invalid={warning ? 'true' : 'false'}
      // As wide as the name, up to the whole row, so the field shows the
      // name being renamed rather than its tail. An engine without
      // field-sizing keeps the default width, still clear of the crumbs.
      style={{ fieldSizing: 'content' }}
      className={[
        'min-w-[88px] max-w-full shrink-0 rounded px-1.5 py-0.5 text-sm font-semibold text-ink-900 outline-none',
        warning ? 'bg-red-500/12 ring-1 ring-red-500/60' : 'bg-paper-200/60'
      ].join(' ')}
    />
  )
}

function Breadcrumb({
  note,
  autoFocus,
  onAutoFocusHandled,
  onRename
}: {
  note: { path: string; title: string; folder: NoteFolder }
  autoFocus: boolean
  onAutoFocusHandled: () => void
  onRename: (next: string) => void
}): JSX.Element {
  const setView = useStore((s) => s.setView)
  const systemFolderLabels = useStore((s) => s.systemFolderLabels)
  const vaultSettings = useStore((s) => s.vaultSettings)
  const createAndOpen = useStore((s) => s.createAndOpen)
  const createDrawingAndOpen = useStore((s) => s.createDrawingAndOpen)
  const createFolder = useStore((s) => s.createFolder)
  // `m` on a focused crumb is VimNav's, so the tooltip names it only in Vim mode.
  const vimMode = useStore((s) => s.vimMode)
  const [crumbMenu, setCrumbMenu] = useState<{ x: number; y: number; subpath: string } | null>(
    null
  )
  const [editing, setEditing] = useState(false)
  const editingNow = editing || autoFocus

  // Switching to a different note never inherits a previous note's open rename
  // field. Listed before the autoFocus latch so a freshly created note (path +
  // autoFocus change together) ends up editing.
  useEffect(() => {
    setEditing(false)
  }, [note.path])
  // Enter title-edit mode when a freshly created note requests it (#214).
  // Entering is a one-way latch: when `onAutoFocusHandled` clears the pending
  // flag (autoFocus → false) we must NOT drop out of editing, or the focused
  // input would unmount mid-create and focus would fall back to the body. Only
  // Enter/Escape/blur or a note switch leaves edit mode.
  useEffect(() => {
    if (autoFocus) setEditing(true)
  }, [autoFocus])

  const topFolder = note.folder
  const segments = noteFolderSubpath(note, vaultSettings)
    .split('/')
    .filter(Boolean)
  const openCrumb = (subpath: string): void => {
    if (!openQuickFolderWithoutRow(topFolder, subpath)) {
      setView({ kind: 'folder', folder: topFolder, subpath })
    }
  }
  const ancestors: { label: string; subpath: string; onClick: () => void }[] = []
  if (!(topFolder === 'inbox' && isPrimaryNotesAtRoot(vaultSettings))) {
    ancestors.push({
      label: getSystemFolderLabel(topFolder, systemFolderLabels),
      subpath: '',
      onClick: () => openCrumb('')
    })
  }
  let acc = ''
  for (const seg of segments) {
    acc = acc ? `${acc}/${seg}` : seg
    const subpath = acc
    ancestors.push({
      label: seg,
      subpath,
      onClick: () => openCrumb(subpath)
    })
  }

  // The note's name outranks its folders when the row runs out
  // (zennotesandroid#126). On a phone or a narrow split pane, full-width crumbs
  // used to squeeze the title of a note a few folders deep to a sliver. The
  // crumbs share one group that gives way first, clipped at the vault end so
  // the nearest folder stays beside the title, which truncates only once it
  // alone fills the row. Crumbs carry their trailing space as padding, not a
  // flex gap, so a collapsed group leaves nothing to push the title past the
  // edge.
  return (
    <div className="flex min-w-0 shrink items-center overflow-hidden text-sm text-ink-500">
      {ancestors.length > 0 && (
        <span className="flex min-w-0 items-center justify-end overflow-hidden">
          {ancestors.map((c, i) => (
            <span key={i} className="flex shrink-0 items-center gap-1 pr-1">
              <button
                data-crumb-menu=""
                onClick={c.onClick}
                onContextMenu={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setCrumbMenu({ x: e.clientX, y: e.clientY, subpath: c.subpath })
                }}
                className="truncate rounded px-1 hover:bg-paper-200/70 hover:text-ink-800"
                title={`Go to ${c.label}, right-click${vimMode ? ' (or m)' : ''} to create here`}
              >
                {c.label}
              </button>
              <span className="text-ink-400">›</span>
            </span>
          ))}
        </span>
      )}
      {crumbMenu && (
        <ContextMenu
          x={crumbMenu.x}
          y={crumbMenu.y}
          onClose={() => setCrumbMenu(null)}
          items={[
            {
              label: 'New note',
              onSelect: () =>
                void createAndOpen(topFolder, crumbMenu.subpath, { focusTitle: true })
            },
            {
              label: 'New drawing',
              onSelect: () => void createDrawingAndOpen(topFolder, crumbMenu.subpath)
            },
            {
              label: 'New folder',
              onSelect: async () => {
                const name = await promptApp({
                  title: 'New folder',
                  placeholder: 'Folder name',
                  okLabel: 'Create',
                  validate: (v) => (v.includes('/') ? 'Folder name cannot contain "/"' : null)
                })
                if (!name) return
                const clean = name.trim().replace(/^\/+|\/+$/g, '')
                if (!clean) return
                const next = crumbMenu.subpath ? `${crumbMenu.subpath}/${clean}` : clean
                try {
                  await createFolder(topFolder, next)
                } catch (err) {
                  window.alert((err as Error).message)
                }
              }
            }
          ]}
        />
      )}
      {editingNow ? (
        <NoteTitleInput
          note={note}
          autoFocus={autoFocus}
          onAutoFocusHandled={onAutoFocusHandled}
          onRename={onRename}
          onDone={() => setEditing(false)}
        />
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          title="Rename note"
          className="max-w-full shrink-0 truncate rounded px-1.5 py-0.5 text-sm font-semibold text-ink-900 hover:bg-paper-200/70"
        >
          {note.title || 'Untitled'}
        </button>
      )}
    </div>
  )
}
