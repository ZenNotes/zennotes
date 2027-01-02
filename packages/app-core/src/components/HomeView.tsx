import { getKeymapDisplay } from '../lib/keymaps'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { NoteMeta } from '@shared/ipc'
import { filterTasksForDisplay, inferDailyTaskDueDates, type VaultTask } from '@shared/tasks'
import { useStore } from '../store'
import { computeTasksRender } from '../lib/tasks-filter'
import { withoutEmptyTasks } from '../lib/empty-tasks'
import { focusEditorNormalMode } from '../lib/editor-focus'
import { InlineMarkdown } from '../lib/inline-markdown'
import { getSystemFolderLabel } from '../lib/system-folder-labels'
import {
  buildDailyNoteDateByPath,
  isPrimaryNotesAtRoot,
  noteFolderSubpath,
  resolveFavoriteItems,
  type FavoriteItem
} from '../lib/vault-layout'
import { colorGlyphClassById, resolveFolderColorGlyphClass } from './FolderColors'
import { iconOptionById, resolveFolderIconOption } from './FolderIcons'
import {
  ArrowUpRightIcon,
  CalendarIcon,
  CheckSquareIcon,
  DatabaseIcon,
  DocumentTextIcon,
  ExcalidrawIcon,
  NotePlusIcon,
  OneLineIcon,
  PanelLeftIcon,
  StarIcon,
  ZapIcon
} from './icons'

const MAX_RECENT = 5
const MAX_TASKS = 6

const NO_COLLAPSE = {
  today: false,
  upcoming: false,
  undated: false,
  waiting: false,
  forwarded: false,
  done: false,
  cancelled: false
}

function greetingFor(date: Date): string {
  const h = date.getHours()
  if (h < 12) return 'Good morning'
  if (h < 18) return 'Good afternoon'
  return 'Good evening'
}

/** Compact "edited 3h ago" style stamp; falls back to a short date past a week. */
function timeAgo(ts: number, now: number): string {
  const mins = Math.round((now - ts) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.round(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.round(hrs / 24)
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days}d ago`
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** A light landing view shown when no note is open: the few most recently
 *  edited notes, the vault's favorites, plus the open tasks for today.
 *  Keyboard: ↑/↓ (and j/k in vim mode) move between rows, Enter opens. */
export function HomeView({
  sidebarOpen,
  onShowSidebar
}: {
  sidebarOpen: boolean
  onShowSidebar: () => void
}): JSX.Element {
  const notes = useStore((s) => s.notes)
  const folders = useStore((s) => s.folders)
  const sidebarKey = getKeymapDisplay(
    useStore((s) => s.keymapOverrides),
    'global.toggleSidebar'
  )
  const vaultTasks = useStore((s) => s.vaultTasks)
  const showArchivedTasks = useStore((s) => s.showArchivedTasks)
  const hideEmptyTasks = useStore((s) => s.hideEmptyTasks)
  const tasksLoading = useStore((s) => s.tasksLoading)
  const vimMode = useStore((s) => s.vimMode)
  const selectNote = useStore((s) => s.selectNote)
  const setView = useStore((s) => s.setView)
  const systemFolderLabels = useStore((s) => s.systemFolderLabels)
  const openTaskAt = useStore((s) => s.openTaskAt)
  const toggleTaskFromList = useStore((s) => s.toggleTaskFromList)
  const refreshTasks = useStore((s) => s.refreshTasks)
  const openTasksView = useStore((s) => s.openTasksView)
  const vaultSettings = useStore((s) => s.vaultSettings)
  const createAndOpen = useStore((s) => s.createAndOpen)
  const newDatabase = useStore((s) => s.newDatabase)
  const newDrawing = useStore((s) => s.newDrawing)
  const setTemplatePaletteOpen = useStore((s) => s.setTemplatePaletteOpen)
  const openTodayDailyNote = useStore((s) => s.openTodayDailyNote)
  const oneLineEnabled = useStore((s) => s.oneLineEnabled)
  const openOneLineView = useStore((s) => s.openOneLineView)
  const showHomeGreeting = useStore((s) => s.showHomeGreeting)
  const openWeeklyNoteForDate = useStore((s) => s.openWeeklyNoteForDate)

  const containerRef = useRef<HTMLDivElement>(null)

  // Opening a note from here swaps this view out, button and all, so DOM
  // focus fell to <body>: the note showed, but with Vim mode off typing went
  // nowhere, and with it on the keys drove the sidebar and the leader
  // instead of the note (#863). Hand the keyboard to the editor the way the
  // sidebar and the palettes do (#599).
  const openNote = useCallback(
    (path: string): void => {
      void selectNote(path).then(() => focusEditorNormalMode())
    },
    [selectNote]
  )

  // Quick-create actions. Daily/weekly only appear when enabled in settings
  // (they default off), matching the command palette's gating.
  const actions = useMemo<Array<{ label: string; icon: JSX.Element; run: () => void }>>(() => {
    const list: Array<{ label: string; icon: JSX.Element; run: () => void }> = [
      {
        label: 'New note',
        icon: <NotePlusIcon width={15} height={15} />,
        run: () => void createAndOpen('inbox', '', { focusTitle: true })
      },
      {
        label: 'Database',
        icon: <DatabaseIcon width={15} height={15} />,
        run: () => void newDatabase()
      },
      {
        label: 'Drawing',
        icon: <ExcalidrawIcon width={15} height={15} />,
        run: () => void newDrawing()
      }
    ]
    if (oneLineEnabled) {
      list.push({
        label: 'New line',
        icon: <OneLineIcon width={15} height={15} />,
        run: () => void openOneLineView()
      })
    }
    if (vaultSettings?.dailyNotes?.enabled) {
      list.push({
        label: 'Daily note',
        icon: <CalendarIcon width={15} height={15} />,
        run: () => void openTodayDailyNote()
      })
    }
    if (vaultSettings?.weeklyNotes?.enabled) {
      list.push({
        label: 'Weekly note',
        icon: <CalendarIcon width={15} height={15} />,
        run: () => void openWeeklyNoteForDate(new Date())
      })
    }
    return list
  }, [
    oneLineEnabled,
    openOneLineView,
    vaultSettings?.dailyNotes?.enabled,
    vaultSettings?.weeklyNotes?.enabled,
    createAndOpen,
    newDatabase,
    newDrawing,
    openTodayDailyNote,
    openWeeklyNoteForDate
  ])

  // Tasks are scanned lazily (normally on first Tasks-view open), so the home
  // view kicks off its own scan when it has nothing yet. The view re-renders
  // from the store once `vaultTasks` lands.
  useEffect(() => {
    if (vaultTasks.length === 0 && !tasksLoading) void refreshTasks()
    // Intentionally mount-only: re-running on every task change would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // One clock read per mount drives both the greeting and the relative stamps.
  const now = useMemo(() => Date.now(), [])

  const recent = useMemo<NoteMeta[]>(
    () =>
      notes
        .filter((n) => n.folder !== 'trash' && n.folder !== 'archive')
        .slice()
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, MAX_RECENT),
    [notes]
  )

  // Favorites (#810) share the sidebar's resolver, so a stale key (note moved
  // to trash, folder deleted) disappears from both surfaces at the same time.
  // Stored order is kept: the user arranged the list, the home view shows it.
  const favorites = useMemo<FavoriteItem[]>(
    () => resolveFavoriteItems(vaultSettings.favorites, notes, folders),
    [vaultSettings.favorites, notes, folders]
  )

  // Where a favorited note lives, as the breadcrumb would spell it: the
  // system-folder label (skipped for inbox notes kept at the vault root) and
  // the subpath segments. Empty for a top-level note.
  const favoriteNoteLocation = useCallback(
    (path: string): string => {
      const note = notes.find((n) => n.path === path)
      if (!note) return ''
      const segments: string[] = []
      if (!(note.folder === 'inbox' && isPrimaryNotesAtRoot(vaultSettings))) {
        segments.push(getSystemFolderLabel(note.folder, systemFolderLabels))
      }
      const sub = noteFolderSubpath(note, vaultSettings)
      if (sub) segments.push(...sub.split('/'))
      return segments.join(' / ')
    },
    [notes, vaultSettings, systemFolderLabels]
  )

  // A favorited folder opens as the folder view, the same target the sidebar's
  // Favorites row uses. Two things make that visible from here: the sidebar
  // comes back if it was hidden, and the folder plus its ancestors expand in
  // the tree. Folders start collapsed, and in the unified sidebar the tree is
  // the only place the folder's notes appear, so a highlighted collapsed row
  // would look like nothing happened.
  const openFavoriteFolder = useCallback(
    (item: Extract<FavoriteItem, { kind: 'folder' }>) => {
      // With Quick access hidden the sidebar has no Quick Notes tree to open
      // the folder in, so its notes show as a gallery instead (#1217).
      const { showQuickAccess, unifiedSidebar, openFolderGallery } = useStore.getState()
      if (item.folder === 'quick' && !showQuickAccess && unifiedSidebar) {
        void openFolderGallery(item.folder, item.subpath)
        return
      }
      if (!sidebarOpen) onShowSidebar()
      const chain = new Set([`${item.folder}:`])
      let acc = ''
      for (const segment of item.subpath.split('/')) {
        acc = acc ? `${acc}/${segment}` : segment
        chain.add(`${item.folder}:${acc}`)
      }
      const { collapsedFolders, setCollapsedFolders } = useStore.getState()
      const expanded = collapsedFolders.filter((key) => !chain.has(key))
      if (expanded.length !== collapsedFolders.length) setCollapsedFolders(expanded)
      setView({ kind: 'folder', folder: item.folder, subpath: item.subpath })
    },
    [sidebarOpen, onShowSidebar, setView]
  )

  // Today is what is due today or overdue, as in the Tasks list: a task in a
  // daily note takes the note's date there, and an undated one waits under No
  // due date instead (#990), so Home applies the same daily-note dates. Empty
  // tasks stay out on the Tasks views' switch (#1026), from the rows, the
  // overdue badge and the "+N more" alike.
  const { today, overdueCount } = useMemo(() => {
    const dueByPath = buildDailyNoteDateByPath(notes, vaultSettings)
    const shown = filterTasksForDisplay(vaultTasks, showArchivedTasks)
    const render = computeTasksRender(
      inferDailyTaskDueDates(hideEmptyTasks ? withoutEmptyTasks(shown).shown : shown, dueByPath),
      '',
      new Date(now),
      NO_COLLAPSE
    )
    return { today: render.groups.today, overdueCount: render.groups.overdueCount }
  }, [vaultTasks, showArchivedTasks, hideEmptyTasks, now, notes, vaultSettings])

  const visibleTasks = today.slice(0, MAX_TASKS)
  const hiddenTaskCount = today.length - visibleTasks.length

  // Focus the view on mount so keyboard navigation works without a click.
  useEffect(() => {
    containerRef.current?.focus()
  }, [])

  // Roving focus across the recent-note + task rows (`[data-home-item]`).
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const down = e.key === 'ArrowDown' || (vimMode && e.key === 'j')
      const up = e.key === 'ArrowUp' || (vimMode && e.key === 'k')
      if (!down && !up) return
      const items = Array.from(
        containerRef.current?.querySelectorAll<HTMLElement>('[data-home-item]') ?? []
      )
      if (items.length === 0) return
      e.preventDefault()
      e.stopPropagation()
      const current = items.indexOf(document.activeElement as HTMLElement)
      let next: number
      if (current < 0) next = 0
      else if (down) next = Math.min(current + 1, items.length - 1)
      else next = Math.max(current - 1, 0)
      items[next]?.focus()
    },
    [vimMode]
  )

  const dateLine = new Date(now).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric'
  })

  const showSidebarButton = !sidebarOpen && (
    <button
      type="button"
      onClick={onShowSidebar}
      className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-paper-300 bg-paper-100 px-3 py-1.5 text-xs font-medium text-ink-600 transition-colors hover:bg-paper-200"
    >
      <PanelLeftIcon width={14} height={14} />
      <span>Sidebar</span>
      {sidebarKey && <span className="font-mono text-ink-400">{sidebarKey}</span>}
    </button>
  )

  return (
    <div
      ref={containerRef}
      data-home-nav
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto outline-none"
    >
      <div className="mx-auto w-full max-w-2xl px-6 py-14">
        {/* Without the greeting it takes no room, but it stays in the page: the
            phone apps put their vault button in it. */}
        <header className="mb-10 flex items-start justify-between gap-4 empty:hidden">
          {showHomeGreeting && (
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-ink-900">
                {greetingFor(new Date(now))}
              </h1>
              <p className="mt-1 text-sm text-ink-400">{dateLine}</p>
            </div>
          )}
          {showHomeGreeting && showSidebarButton}
        </header>

        <div className="mb-10 flex flex-wrap gap-2">
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              onClick={action.run}
              className="inline-flex items-center gap-2 rounded-lg border border-paper-300/70 bg-paper-100/60 px-3 py-1.5 text-sm text-ink-700 transition-colors hover:border-paper-300 hover:bg-paper-200 hover:text-ink-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
            >
              <span className="text-ink-400">{action.icon}</span>
              {action.label}
            </button>
          ))}
          {/* No greeting to sit beside: it ends this row instead of taking one. */}
          {!showHomeGreeting && showSidebarButton && <div className="ml-auto self-center">{showSidebarButton}</div>}
        </div>

        <section className="mb-9" data-home-section="recent">
          {recent.length > 0 && (
            <SectionLabel icon={<ZapIcon width={13} height={13} />} text="Recent" />
          )}
          {recent.length > 0 ? (
            <ul className="mt-1.5 space-y-0.5">
              {recent.map((note) => (
                <li key={note.path}>
                  <button
                    type="button"
                    data-home-item
                    data-home-note-path={note.path}
                    onClick={() => openNote(note.path)}
                    className="group flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-paper-200/60 focus:bg-paper-200/70 focus:outline-none"
                  >
                    <DocumentTextIcon
                      width={16}
                      height={16}
                      className="shrink-0 text-ink-400 group-hover:text-ink-600"
                    />
                    <span className="min-w-0 flex-1 truncate text-sm text-ink-800">
                      {note.title || 'Untitled'}
                    </span>
                    <span className="shrink-0 text-xs text-ink-400">
                      {timeAgo(note.updatedAt, now)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-1.5 flex flex-col gap-2">
              {(
                [
                  {
                    label: 'New note',
                    icon: NotePlusIcon,
                    run: () => void createAndOpen('inbox', '', { focusTitle: true })
                  },
                  {
                    label: 'New from template',
                    icon: DocumentTextIcon,
                    run: () => setTemplatePaletteOpen(true)
                  },
                  {
                    label: 'New database',
                    icon: DatabaseIcon,
                    run: () => void newDatabase()
                  }
                ] as const
              ).map(({ label, icon: EmptyIcon, run }) => (
                <button
                  key={label}
                  type="button"
                  onClick={run}
                  className="group flex items-center gap-3 rounded-lg border border-paper-300/70 bg-paper-100/60 px-3 py-2.5 text-left text-sm text-ink-800 transition-colors hover:bg-paper-200/60 focus:bg-paper-200/70 focus:outline-none"
                >
                  <EmptyIcon
                    width={15}
                    height={15}
                    className="shrink-0 text-ink-400 group-hover:text-ink-600"
                  />
                  {label}
                </button>
              ))}
            </div>
          )}
        </section>

        {favorites.length > 0 && (
          <section className="mb-9" data-home-section="favorites">
            <SectionLabel icon={<StarIcon width={13} height={13} />} text="Favorites" />
            <ul className="mt-1.5 space-y-0.5">
              {favorites.map((item) => {
                // Same glyph and tint the sidebar gives the favorite, so the
                // item is recognisable across both surfaces.
                const icon =
                  item.kind === 'note'
                    ? vaultSettings.folderIcons[item.path]
                      ? iconOptionById(vaultSettings.folderIcons[item.path]).icon
                      : item.isDrawing
                        ? <ExcalidrawIcon width={16} height={16} />
                        : <DocumentTextIcon width={16} height={16} />
                    : resolveFolderIconOption(item.folder, item.subpath, vaultSettings.folderIcons)
                        .icon
                const colorClass =
                  item.kind === 'note'
                    ? colorGlyphClassById(vaultSettings.folderColors[item.path])
                    : resolveFolderColorGlyphClass(
                        item.folder,
                        item.subpath,
                        vaultSettings.folderColors
                      )
                const label = item.kind === 'note' ? item.title || 'Untitled' : item.label
                const location = item.kind === 'note' ? favoriteNoteLocation(item.path) : 'Folder'
                return (
                  <li key={item.key}>
                    <button
                      type="button"
                      data-home-item
                      data-home-favorite={item.kind}
                      {...(item.kind === 'note' ? { 'data-home-note-path': item.path } : {})}
                      onClick={() =>
                        item.kind === 'note' ? openNote(item.path) : openFavoriteFolder(item)
                      }
                      className="group flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-paper-200/60 focus:bg-paper-200/70 focus:outline-none"
                    >
                      <span
                        className={[
                          'flex h-4 w-4 shrink-0 items-center justify-center',
                          colorClass ?? 'text-ink-400 group-hover:text-ink-600'
                        ].join(' ')}
                      >
                        {icon}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm text-ink-800">{label}</span>
                      {location && (
                        <span className="shrink-0 truncate text-xs text-ink-400">{location}</span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        )}

        <section data-home-section="today">
          <SectionLabel
            icon={<CheckSquareIcon width={13} height={13} />}
            text="Today"
            trailing={
              overdueCount > 0 ? (
                <span className="rounded-md bg-danger/10 px-1.5 py-0.5 text-xs font-medium text-danger">
                  {overdueCount} overdue
                </span>
              ) : null
            }
          />
          {visibleTasks.length > 0 ? (
            <ul className="mt-1.5 space-y-0.5">
              {visibleTasks.map((task) => (
                <li
                  key={task.id}
                  className="group flex items-center gap-2.5 rounded-lg px-3 py-2 transition-colors hover:bg-paper-200/60"
                >
                  <button
                    type="button"
                    aria-label={task.checked ? 'Mark not done' : 'Mark done'}
                    onClick={() => void toggleTaskFromList(task)}
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded border border-paper-400 text-accent transition-colors hover:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                  >
                    {task.checked && <CheckSquareIcon width={12} height={12} />}
                  </button>
                  <button
                    type="button"
                    data-home-item
                    onClick={() => void openTaskAt(task)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left focus:outline-none"
                  >
                    <InlineMarkdown
                      text={task.content || task.rawText}
                      interactiveLinks={false}
                      className="min-w-0 flex-1 truncate text-sm text-ink-800"
                    />
                    <span className="shrink-0 truncate text-xs text-ink-400">{task.noteTitle}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : tasksLoading ? (
            <EmptyHint text="Loading tasks…" />
          ) : (
            <EmptyHint text="No open tasks. All clear." />
          )}
          {hiddenTaskCount > 0 && (
            <button
              type="button"
              data-home-item
              onClick={() => void openTasksView()}
              className="mt-2 inline-flex items-center gap-1 rounded-md px-3 py-1 text-xs text-ink-400 transition-colors hover:text-ink-700 focus:text-ink-700 focus:outline-none"
            >
              <span>
                +{hiddenTaskCount} more {hiddenTaskCount === 1 ? 'task' : 'tasks'}
              </span>
              <ArrowUpRightIcon width={12} height={12} />
            </button>
          )}
        </section>
      </div>
    </div>
  )
}

function SectionLabel({
  icon,
  text,
  trailing
}: {
  icon: React.ReactNode
  text: string
  trailing?: React.ReactNode
}): JSX.Element {
  return (
    <div className="flex items-center gap-2 px-3">
      <span className="text-ink-400">{icon}</span>
      <span className="text-xs font-semibold uppercase tracking-wide text-ink-400">{text}</span>
      {trailing && <span className="ml-auto">{trailing}</span>}
    </div>
  )
}

function EmptyHint({ text }: { text: string }): JSX.Element {
  return <p className="mt-1.5 px-3 py-2 text-sm text-ink-400">{text}</p>
}
