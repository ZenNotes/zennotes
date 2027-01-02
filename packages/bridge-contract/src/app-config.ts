/**
 * Preference keys (matching the renderer's `Prefs` shape) persisted to the
 * portable config file. Keep this list in sync with `Prefs` in
 * `packages/app-core/src/store.ts`; new portable settings should be added
 * here AND given a TOML mapping in `apps/desktop/src/main/app-config.ts`.
 */
export const PORTABLE_PREF_KEYS = [
  // vim
  'vimMode',
  'vimInsertEscape',
  'vimYankToClipboard',
  'vimBlockImeInNormalMode',
  'vimWrappedLineMotions',
  'whichKeyHints',
  'whichKeyHintMode',
  'whichKeyHintTimeoutMs',
  // keymaps (overrides only)
  'keymapOverrides',
  'commandKeymaps',
  'ignoredKeys',
  'externalApplicationSchemes',
  // search
  'vaultTextSearchBackend',
  'ripgrepBinaryPath',
  'fzfBinaryPath',
  'searchTaggedBlocks',
  // editor
  'livePreview',
  'showHeadingLevelLabels',
  'colorHeadings',
  'indentSections',
  'sectionIndentWidth',
  'headingStyles',
  'listIndentGuides',
  'linkPopoverOnHover',
  'renderTablesInLivePreview',
  'detectCodeLanguages',
  'completedTaskStyle',
  'mathRenderer',
  'typstTagPreambles',
  'harperEnabled',
  'harperDialect',
  'looseMathDelimiters',
  'keepViewModeAcrossNotes',
  'keepPanelsAcrossNotes',
  'persistUndoHistory',
  'defaultPaneMode',
  'syncTitleHeadingOnRename',
  'reviewAgentEdits',
  'usageCount',
  'markdownSnippets',
  'textReplacementsEnabled',
  'textReplacements',
  'autoPairs',
  'autoPairQuotesInProse',
  'hideBuiltinTemplates',
  'tabsEnabled',
  'wrapTabs',
  'editorFontSize',
  'mathFontScale',
  'editorLineHeight',
  'editorTabSize',
  'editorScrollOff',
  'timeFormat',
  'previewMaxWidth',
  'editorMaxWidth',
  'lineNumberMode',
  'lineNumberPosition',
  'viewSettingsScope',
  'wordWrap',
  'previewSmoothScroll',
  'pdfEmbedInEditMode',
  'pdfExportUseTheme',
  'pdfExportFontSize',
  // appearance
  'themeId',
  'themeFamily',
  'themeMode',
  'enabledOverrides',
  'themeTweaks',
  'interfaceStyle',
  'darkSidebar',
  'showWindowTitleBar',
  'showStatusBar',
  'hiddenNoteToolbarButtons',
  'showSidebarChevrons',
  'showQuickAccess',
  'showHomeGreeting',
  'contentAlign',
  'noteCoverPlacement',
  'unifiedSidebar',
  // typography
  'interfaceFont',
  'textFont',
  'monoFont',
  // features
  'workflowsEnabled',
  'workflowEventTriggers',
  'hiddenWorkflowPresets',
  'atlasEnabled',
  'oneLineEnabled',
  // view
  'systemFolderLabels',
  'noteSortOrder',
  'assetSortOrder',
  'groupByKind',
  'nestedTags',
  'autoReveal',
  'quickNoteDateTitle',
  'quickNoteTitlePrefix',
  'autoCalendarPanel',
  'calendarWeekStart',
  'calendarShowWeekNumbers',
  'tasksViewMode',
  'showArchivedTasks',
  'kanbanGroupBy',
  'kanbanCardSort',
  'hideEmptyTasks',
  'taskReminders',
  'taskReminderTime',
  'kanbanWipLimits',
  'kanbanColumnColors',
  'kanbanLanes',
  'tasksListOrder',
  'timelineRange',
  'gallerySort',
  'galleryIncludeSubfolders',
  'kanbanFolderRoot',
  'kanbanColumnTitles',
  'kanbanStatuses',
  // tasks
  'savedTaskFilters'
] as const

export type PortablePrefKey = (typeof PORTABLE_PREF_KEYS)[number]

/**
 * Transport shape for the portable config across the IPC boundary. Values are
 * `unknown` on purpose , the file is user-editable plain text, so the renderer
 * funnels everything through `normalizePrefs()` for validation rather than
 * trusting compile-time types here.
 */
export type AppConfigPortable = Partial<Record<PortablePrefKey, unknown>>
