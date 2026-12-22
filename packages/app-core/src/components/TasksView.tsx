import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isTasksViewActive, useStore, type KanbanCardSort, type TasksListOrder, type TasksViewMode } from '../store'
import {
  filterTasksForDisplay,
  inferDailyTaskDueDates,
  isCalendarTask,
  toIsoDateLocal,
  type VaultTask
} from '@shared/tasks'
import { buildDailyNoteDateByPath } from '../lib/vault-layout'
import {
  TASK_FILTER_HINT,
  TASK_FILTER_WIDTH_VAR,
  computeTasksRender,
  filterTasks,
  isNarrowingFilter,
  isOverdue,
  noteTagsByPath,
  taskFilterBoxWidth
} from '../lib/tasks-filter'
import { forwardTaskWithPicker } from '../lib/forward-task'
import { TasksRow } from './TasksRow'
import { TasksCalendar } from './TasksCalendar'
import { TasksKanban, parseWipLimitInput, type BoardCount, type KanbanControl } from './TasksKanban'
import { TasksKeysButton, TasksViewOptions, tasksToolbarOwnsKey } from './TasksToolbar'
import { laneFieldLabel, parseLanesArg } from '../lib/kanban-lanes'
import { kanbanColumnColorLabel, parseKanbanColumnColor } from '../lib/kanban-column-colors'
import { isEmptyTask, withoutEmptyTasks } from '../lib/empty-tasks'
import { CalendarIcon, CheckSquareIcon, KanbanIcon, ListIcon } from './icons'
import { advanceSequence, getKeymapBinding, matchesSequenceToken, type KeymapId } from '../lib/keymaps'
import {
  listViewBindingMatches,
  listViewKey,
  listViewSequencesLive,
  listViewYieldsKey
} from '../lib/list-view-keys'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { buildTaskMenuItems, chooseTaskDueDate, planTask, planTaskForToday } from '../lib/task-context-menu'
import { chooseTaskRemind, chooseTaskRepeat } from '../lib/task-recurrence-pickers'
import { repeatRuleOfLine } from '@shared/task-recurrence'
import {
  buildBulkTaskMenuItems,
  chooseBulkDueDate,
  forwardTasksWithPicker,
  planBulkTaskAction,
  runBulkTaskAction,
  taskSelectionKeys,
  type BulkOutcome,
  type BulkTaskAction,
  type BulkTaskPlan
} from '../lib/task-bulk'
import { isKeyboardContextMenuKey, keyboardMenuPosition } from '../lib/keyboard-context-menu'
import { chordHeldByApp } from '../lib/list-view-keys'
import { Button } from './ui'
import { isImeComposing } from '../lib/ime'
import { useKeyboardCursor } from '../lib/keyboard-cursor'
import { isOverlayOrDialogOpen } from '../lib/overlay-open'
import { promptApp } from '../lib/prompt-requests'
import { useToastStore } from '../lib/toast'
import { findSavedTaskFilterName, savedTaskFilterNameForQuery } from '../lib/saved-task-filters'

// Every action this view answers, so a chord bound to one reaches it.
const TASKS_VIEW_ACTIONS: readonly KeymapId[] = [
  'nav.filter',
  'tasks.savedFilters',
  'nav.localEx',
  'nav.moveDown',
  'nav.moveUp',
  'tasks.moveTaskUp',
  'tasks.moveTaskDown',
  'nav.jumpBottom',
  'nav.jumpTop',
  'nav.openResult',
  'nav.toggleTask',
  'nav.contextMenu'
]

type GroupKey = 'today' | 'upcoming' | 'undated' | 'waiting' | 'forwarded' | 'done' | 'cancelled'

const GROUP_LABELS: Record<GroupKey, string> = {
  today: 'Today',
  upcoming: 'Upcoming',
  undated: 'No due date',
  waiting: 'Waiting',
  forwarded: 'Forwarded',
  done: 'Done',
  cancelled: 'Cancelled'
}

const VIEW_BUTTONS: Array<{
  id: TasksViewMode
  label: string
  shortcut: string
  Icon: typeof ListIcon
}> = [
  { id: 'list', label: 'List', shortcut: '1', Icon: ListIcon },
  { id: 'calendar', label: 'Calendar', shortcut: '2', Icon: CalendarIcon },
  { id: 'kanban', label: 'Kanban', shortcut: '3', Icon: KanbanIcon }
]

// Grace period (ms) after toggling a task in the list before it re-groups, so a
// just-checked task doesn't immediately vanish into the collapsed Done group.
const TASK_LINGER_MS = 2500

export function TasksView(): JSX.Element {
  const rawTasks = useStore((s) => s.vaultTasks)
  const notes = useStore((s) => s.notes)
  const vaultSettings = useStore((s) => s.vaultSettings)
  const loading = useStore((s) => s.tasksLoading)
  const filter = useStore((s) => s.tasksFilter)
  const cursorIndex = useStore((s) => s.taskCursorIndex)
  const keyCursor = useKeyboardCursor()
  const setFilter = useStore((s) => s.setTasksFilter)
  const savedFilters = useStore((s) => s.savedTaskFilters)
  const saveTaskFilter = useStore((s) => s.saveTaskFilter)
  const renameSavedTaskFilter = useStore((s) => s.renameSavedTaskFilter)
  const deleteSavedTaskFilter = useStore((s) => s.deleteSavedTaskFilter)
  const applySavedTaskFilter = useStore((s) => s.applySavedTaskFilter)
  const setCursorIndex = useStore((s) => s.setTaskCursorIndex)
  const refreshTasks = useStore((s) => s.refreshTasks)
  const openTaskAt = useStore((s) => s.openTaskAt)
  const toggleTaskFromList = useStore((s) => s.toggleTaskFromList)
  const cancelTaskFromList = useStore((s) => s.cancelTaskFromList)
  const startTaskFromList = useStore((s) => s.startTaskFromList)
  const applyTaskMutation = useStore((s) => s.applyTaskMutation)
  const moveTaskToDate = useStore((s) => s.moveTaskToDate)
  const addTaskForDate = useStore((s) => s.addTaskForDate)
  const closeTasksView = useStore((s) => s.closeTasksView)
  const reorderTaskInNote = useStore((s) => s.reorderTaskInNote)
  const newTaskFile = useStore((s) => s.newTaskFile)
  const setFocusedPanel = useStore((s) => s.setFocusedPanel)

  // Tasks written inside a daily note inherit that note's date as an implicit
  // due date (a clean line, no `due:` token) so they appear on the calendar.
  // Done at the display layer so it works on desktop + web identically and
  // re-derives whenever notes/settings change. Explicit `due:` still wins.
  const dueByPath = useMemo(
    () => buildDailyNoteDateByPath(notes, vaultSettings),
    [notes, vaultSettings]
  )
  const showArchivedTasks = useStore((s) => s.showArchivedTasks)
  const tasks = useMemo(
    () => inferDailyTaskDueDates(filterTasksForDisplay(rawTasks, showArchivedTasks), dueByPath),
    [rawTasks, showArchivedTasks, dueByPath]
  )
  // One filter, three sub-views: the list applies it inside computeTasksRender,
  // the calendar takes this pre-filtered list, and the Kanban receives the raw
  // query so it can narrow cards without losing the full board (its group-by
  // options and card-order persistence must keep seeing every task).
  // A file task also matches the tags written in its note's body (#1008).
  const noteTags = useMemo(() => noteTagsByPath(notes), [notes])
  // "Today" is computed once per render from the clock: stable enough for a
  // single view session. If the user leaves the view past midnight and comes
  // back, reopening the view is sufficient to refresh the anchor. The filter
  // reads it too (`where: due:today`), so every sub-view counts from one day.
  const today = useMemo(() => new Date(), [])
  const todayIso = useMemo(() => toIsoDateLocal(today), [today])
  // Empty tasks (a template's bare `- [ ]`) leave the list and the calendar
  // here (#1026). The board gets every task and hides them itself, off its
  // visible columns only, so its saved card arrangement keeps them.
  const hideEmptyTasks = useStore((s) => s.hideEmptyTasks)
  const setHideEmptyTasks = useStore((s) => s.setHideEmptyTasks)
  const shownTasks = useMemo(
    () => (hideEmptyTasks ? withoutEmptyTasks(tasks).shown : tasks),
    [tasks, hideEmptyTasks]
  )
  // What the list and the calendar left out, under the same filter as what
  // they show (both list every task, the calendar its undated ones apart).
  const hiddenEmpty = useMemo(
    () =>
      hideEmptyTasks ? filterTasks(tasks.filter(isEmptyTask), filter, noteTags, today).length : 0,
    [tasks, hideEmptyTasks, filter, noteTags, today]
  )
  const filteredTasks = useMemo(
    () => filterTasks(shownTasks, filter, noteTags, today),
    [shownTasks, filter, noteTags, today]
  )
  // The board's handle for `:wip` and `:color`, which need the column under
  // its cursor.
  const kanbanControlRef = useRef<KanbanControl | null>(null)
  const keymapOverrides = useStore((s) => s.keymapOverrides)
  const vimMode = useStore((s) => s.vimMode)
  const listOrder = useStore((s) => s.tasksListOrder)
  const setTasksListOrder = useStore((s) => s.setTasksListOrder)
  const viewMode = useStore((s) => s.tasksViewMode)
  const setViewMode = useStore((s) => s.setTasksViewMode)
  // The header's count says what the view on screen shows. The three views do
  // not show the same tasks: the calendar leaves out finished and cancelled
  // ones, and the board has no column for a forwarded or cancelled task and
  // folds subtasks into their cards. One count for all three read "1 of 23"
  // over a board with no card on it.
  const [boardCount, setBoardCount] = useState<BoardCount | null>(null)
  const viewCount = useMemo((): BoardCount => {
    if (viewMode === 'calendar') {
      const onCalendar = (task: VaultTask): boolean => isCalendarTask(task, todayIso)
      return { shown: filteredTasks.filter(onCalendar).length, total: shownTasks.filter(onCalendar).length }
    }
    // Until the board has reported (its first render), count as the list does.
    if (viewMode === 'kanban' && boardCount) return boardCount
    return { shown: filteredTasks.length, total: shownTasks.length }
  }, [viewMode, filteredTasks, shownTasks, todayIso, boardCount])
  // With daily notes on, the calendar's `a` adds a task to the selected day
  // (its key sheet's "add to day"), so New task leaves `a` to it there.
  const calendarAddsToDay = viewMode === 'calendar' && vaultSettings.dailyNotes.enabled
  // Only the Tasks panel in the *active* pane should listen for j/k/etc.
  // Splits can show Tasks in multiple panes simultaneously; without this
  // gate every keypress would fire once per mounted panel.
  const isActivePanel = useStore(isTasksViewActive)

  // Collapse state is local — survives within a session but not across app
  // restarts. Done is collapsed by default because it's usually noise.
  const [collapsed, setCollapsed] = useState<Record<GroupKey, boolean>>({
    today: false,
    upcoming: false,
    undated: false,
    waiting: false,
    forwarded: true,
    done: true,
    cancelled: true
  })
  // The groups whose fold the user set with their own click. A filter opens a
  // folded group that holds matches, unless it is one of these.
  const [chosenFolds, setChosenFolds] = useState<ReadonlySet<GroupKey>>(() => new Set())

  // Keep a just-toggled task in its pre-toggle group for TASK_LINGER_MS so it
  // doesn't vanish into (collapsed) Done before you can undo. `groupChecked` is
  // the checked state to group by while it lingers; toggle again to revert.
  // Keyed by `taskKeys` rather than id, so a write that renumbers the note
  // (a recurring task's next occurrence) keeps the hold on the same task.
  const lingerRef = useRef<Map<string, { groupChecked: boolean }>>(new Map())
  const lingerTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const [lingerVersion, setLingerVersion] = useState(0)

  // What names a task across renumbering writes, for the selection and the
  // linger hold (see `taskSelectionKeys`). The refs give callbacks the
  // current maps without making them depend on every vault change.
  const taskKeys = useMemo(() => taskSelectionKeys(rawTasks), [rawTasks])
  const taskIdsByKey = useMemo(
    () => new Map([...taskKeys].map(([id, key]) => [key, id])),
    [taskKeys]
  )
  const taskKeysRef = useRef(taskKeys)
  taskKeysRef.current = taskKeys
  const taskIdsByKeyRef = useRef(taskIdsByKey)
  taskIdsByKeyRef.current = taskIdsByKey

  const filterRef = useRef<HTMLInputElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const exRef = useRef<HTMLInputElement>(null)
  const gPending = useRef(0)
  const gTimer = useRef<ReturnType<typeof setTimeout>>()
  // After a manual reorder the rows re-sort; keep the cursor on the task that
  // moved so repeated Shift+J/K keep nudging the same one.
  const followTaskRef = useRef<string | null>(null)
  // Vim-style command line. Not backed by CodeMirror (Tasks has no CM
  // view) — just a tiny bottom-of-panel input that dispatches a handful
  // of ex commands.
  const [exOpen, setExOpen] = useState(false)
  const [exValue, setExValue] = useState('')
  const [menu, setMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null)
  // The list's selection (#1123): Cmd/Ctrl-click, Shift-click, Shift+arrows,
  // Mod+A, and Vim's `V`. `visual` is a `V` range in progress, whose far end
  // follows the cursor; the anchor is the range's fixed end. Both are held by
  // task key, not id: an id is the task's index in its note, and a write that
  // renumbers the note would hand a selected id to another task, which the
  // next bulk action would then change in its place. `selectedIds` is the
  // selection as the list's ids stand now; a task whose line changed is no
  // longer in it.
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(() => new Set())
  const selectedIds = useMemo((): ReadonlySet<string> => {
    const ids = new Set<string>()
    for (const key of selectedKeys) {
      const id = taskIdsByKey.get(key)
      if (id) ids.add(id)
    }
    return ids
  }, [selectedKeys, taskIdsByKey])
  const setSelectedIds = useCallback(
    (next: ReadonlySet<string> | ((prev: ReadonlySet<string>) => ReadonlySet<string>)): void => {
      setSelectedKeys((prevKeys) => {
        const byKey = taskIdsByKeyRef.current
        const prevIds = new Set<string>()
        for (const key of prevKeys) {
          const id = byKey.get(key)
          if (id) prevIds.add(id)
        }
        const nextIds = typeof next === 'function' ? next(prevIds) : next
        // A key whose task is gone is dropped too, so an Undo that brings
        // the line back does not quietly select it again.
        if (nextIds === prevIds && prevIds.size === prevKeys.size) return prevKeys
        const keys = new Set<string>()
        for (const id of nextIds) {
          const key = taskKeysRef.current.get(id)
          if (key) keys.add(key)
        }
        return keys
      })
    },
    []
  )
  const [visual, setVisual] = useState(false)
  const anchorRef = useRef<string | null>(null)
  const anchorId = useCallback(
    (): string | null => (anchorRef.current ? taskIdsByKeyRef.current.get(anchorRef.current) ?? null : null),
    []
  )
  const setAnchor = useCallback((id: string | null): void => {
    anchorRef.current = id ? taskKeysRef.current.get(id) ?? null : null
  }, [])
  // One bulk action at a time: a second `x` while a batch is still writing
  // would plan against tasks the first is about to change.
  const bulkBusyRef = useRef(false)

  const render = useMemo(() => {
    const linger = lingerRef.current
    if (linger.size === 0) {
      return computeTasksRender(shownTasks, filter, today, collapsed, listOrder, noteTags, chosenFolds)
    }
    // Group lingering tasks by their PRE-toggle checked state so a just-checked
    // task stays in its current group instead of jumping straight to Done.
    const source = shownTasks.map((t) => {
      const l = linger.get(taskKeys.get(t.id) ?? t.id)
      return l ? { ...t, checked: l.groupChecked } : t
    })
    const r = computeTasksRender(source, filter, today, collapsed, listOrder, noteTags, chosenFolds)
    // Render the real task so the checkbox reflects the actual (new) state while
    // the row lingers in place.
    const byId = new Map(shownTasks.map((t) => [t.id, t]))
    const rows = r.rows.map((row) =>
      row.kind === 'task' && row.task ? { ...row, task: byId.get(row.task.id) ?? row.task } : row
    )
    return { ...r, rows }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownTasks, filter, today, collapsed, chosenFolds, lingerVersion, listOrder, noteTags, taskKeys])
  // What a header click turns around is the fold on screen, which under a
  // filter is not always the stored one.
  const foldsRef = useRef(render.folds)
  foldsRef.current = render.folds

  // Index-into-rows map for just the 'task' rows (what the cursor navigates).
  const taskRowIndices = useMemo(() => {
    const idxs: number[] = []
    render.rows.forEach((row, i) => {
      if (row.kind === 'task') idxs.push(i)
    })
    return idxs
  }, [render.rows])

  const safeCursor = Math.min(cursorIndex, Math.max(0, taskRowIndices.length - 1))
  const currentRowIdx = taskRowIndices[safeCursor] ?? -1
  const currentTask: VaultTask | undefined =
    currentRowIdx >= 0 && render.rows[currentRowIdx]?.kind === 'task'
      ? render.rows[currentRowIdx].task
      : undefined

  // The task ids the list shows, top to bottom: what a range spans and what
  // Mod+A takes. A collapsed group's tasks are not in it, so a range never
  // reaches into rows you cannot see.
  const visibleTaskIds = useMemo(
    () => taskRowIndices.map((i) => render.rows[i].task!.id),
    [taskRowIndices, render.rows]
  )
  // Where a Shift-click's range starts when nothing is anchored yet: the
  // cursor as the keyboard or a click last left it. A hover moves the cursor
  // as well (see the rows' onHoverRow) and is not counted.
  const rangeOriginRef = useRef<string | null>(null)
  const pointerMovedCursorRef = useRef(false)
  const currentTaskId = currentTask?.id
  useEffect(() => {
    if (pointerMovedCursorRef.current) {
      pointerMovedCursorRef.current = false
      return
    }
    rangeOriginRef.current = currentTaskId ? taskKeysRef.current.get(currentTaskId) ?? null : null
  }, [currentTaskId])

  // Only what is on screen counts: a task the filter hid since it was
  // selected is not acted on behind your back.
  const selectedTasks = useMemo(
    () =>
      selectedIds.size === 0
        ? []
        : taskRowIndices.map((i) => render.rows[i].task!).filter((t) => selectedIds.has(t.id)),
    [selectedIds, taskRowIndices, render.rows]
  )
  const hasSelection = selectedTasks.length > 0
  // What `x` does to this selection: done, unless every task is done already.
  const selectionMarksDone = useMemo(
    () => planBulkTaskAction(selectedTasks, { kind: 'done' }).on || selectedTasks.length === 0,
    [selectedTasks]
  )

  const clearSelection = useCallback((): void => {
    anchorRef.current = null
    setVisual(false)
    setSelectedIds((prev) => (prev.size === 0 ? prev : new Set()))
  }, [])

  /** The ids from the anchor to `toId`, in list order. */
  const rangeTo = useCallback(
    (toId: string): Set<string> => {
      const to = visibleTaskIds.indexOf(toId)
      if (to < 0) return new Set()
      const fixed = anchorId()
      const anchor = fixed ? visibleTaskIds.indexOf(fixed) : -1
      const from = anchor < 0 ? to : anchor
      if (anchor < 0) setAnchor(toId)
      const [lo, hi] = from <= to ? [from, to] : [to, from]
      return new Set(visibleTaskIds.slice(lo, hi + 1))
    },
    [visibleTaskIds, anchorId, setAnchor]
  )

  // A `V` range follows the cursor, however it moves (j/k, gg/G, a click).
  useEffect(() => {
    if (!visual || !currentTask) return
    setSelectedIds(rangeTo(currentTask.id))
  }, [visual, currentTask, rangeTo, setSelectedIds])

  // The selection belongs to the list as it stands: drop tasks the list no
  // longer shows (filtered out, folded away, or gone from their note), and
  // all of it when the view leaves the list.
  useEffect(() => {
    if (viewMode !== 'list') {
      clearSelection()
      return
    }
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev
      const shown = new Set(visibleTaskIds)
      const kept = [...prev].filter((id) => shown.has(id))
      return kept.length === prev.size ? prev : new Set(kept)
    })
  }, [viewMode, visibleTaskIds, clearSelection, setSelectedIds])

  // The hint chip on the cursor row must name a key that actually works here.
  // `Space` reaches this view only when it is not the Vim leader, and it is the
  // leader by default, so Space opens leader hints and the row's promise of
  // "Space check" never fires. Name the toggle binding instead (`x`), and with
  // Vim mode off name nothing: single-key list shortcuts are disabled there, so
  // only Enter/arrows remain.
  const toggleKeyLabel = useMemo(() => {
    if (!vimMode) return null
    const leader = getKeymapBinding(keymapOverrides, 'vim.leaderPrefix')
    const toggle = getKeymapBinding(keymapOverrides, 'nav.toggleTask')
    return leader.trim().toLowerCase() === 'space' ? toggle : 'Space'
  }, [vimMode, keymapOverrides])

  const openTaskMenu = useCallback(
    (e: React.MouseEvent, task: VaultTask): void => {
      e.preventDefault()
      e.stopPropagation()
      // A right-click inside the selection acts on all of it, as in the
      // sidebar; one outside it is about that task alone.
      if (selectedTasks.length > 1 && selectedIds.has(task.id)) {
        setMenu({ x: e.clientX, y: e.clientY, items: bulkMenuItems(selectedTasks) })
        return
      }
      if (selectedIds.size > 0) clearSelection()
      setMenu({
        x: e.clientX,
        y: e.clientY,
        items: buildTaskMenuItems(task, { today, showKeyHints: vimMode })
      })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [today, vimMode, selectedTasks, selectedIds, clearSelection]
  )

  // Saved filters (#731): named queries kept in the prefs and mirrored to
  // config.toml as [saved_filters]. The chip row shows them in stored order;
  // the chip whose query is the current filter reads as active.
  const savedEntries = useMemo(() => Object.entries(savedFilters), [savedFilters])
  const activeSavedName = useMemo(
    () => savedTaskFilterNameForQuery(savedFilters, filter),
    [savedFilters, filter]
  )
  const toast = useCallback((message: string, kind: 'info' | 'success' = 'info'): void => {
    useToastStore.getState().addToast(message, kind)
  }, [])
  // The name prompt lists the existing names, so picking one overwrites it
  // with the current query instead of creating a near-duplicate.
  const saveCurrentFilter = useCallback(
    async (name?: string): Promise<void> => {
      const query = filter.trim()
      if (!query) {
        toast('Type a filter first, then save it')
        return
      }
      let chosen = (name ?? '').trim()
      if (!chosen) {
        const names = Object.keys(savedFilters)
        const answer = await promptApp({
          title: 'Save filter',
          description: `A name for "${query}". Saved filters live in config.toml under [saved_filters].`,
          placeholder: 'Project alpha',
          okLabel: 'Save',
          suggestions: names.map((n) => ({ value: n, detail: savedFilters[n] })),
          suggestionsHint: names.length > 0 ? 'Pick an existing name to overwrite it.' : undefined
        })
        if (answer === null) return
        chosen = answer.trim()
        if (!chosen) return
      }
      saveTaskFilter(chosen, query)
      toast(`Saved filter "${chosen}"`, 'success')
    },
    [filter, savedFilters, saveTaskFilter, toast]
  )
  const pickSavedFilter = useCallback(async (): Promise<void> => {
    const names = Object.keys(savedFilters)
    if (names.length === 0) {
      toast('No saved filters yet. Type a filter, then press Save filter (or :savefilter <name>)')
      return
    }
    const answer = await promptApp({
      title: 'Saved filters',
      placeholder: 'Name',
      okLabel: 'Apply',
      suggestions: names.map((n) => ({ value: n, detail: savedFilters[n] })),
      autoHighlightFirst: true,
      suggestionsHint: 'Type to narrow · ↑↓ move · Enter applies'
    })
    if (answer === null) return
    if (!applySavedTaskFilter(answer)) toast(`No saved filter called "${answer.trim()}"`)
  }, [savedFilters, applySavedTaskFilter, toast])
  const renameSavedFilter = useCallback(
    async (name: string): Promise<void> => {
      const answer = await promptApp({
        title: 'Rename saved filter',
        initialValue: name,
        okLabel: 'Rename'
      })
      if (answer === null) return
      const next = answer.trim()
      if (!next || next === name) return
      renameSavedTaskFilter(name, next)
    },
    [renameSavedTaskFilter]
  )
  const openSavedFilterMenu = useCallback(
    (e: React.MouseEvent, name: string): void => {
      e.preventDefault()
      e.stopPropagation()
      setMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          {
            label: 'Apply',
            onSelect: () => {
              applySavedTaskFilter(name)
            }
          },
          { label: 'Rename…', onSelect: () => void renameSavedFilter(name) },
          { kind: 'separator' },
          {
            label: 'Delete',
            danger: true,
            onSelect: () => {
              deleteSavedTaskFilter(name)
              toast(`Deleted saved filter "${name}"`)
            }
          }
        ]
      })
    },
    [applySavedTaskFilter, renameSavedFilter, deleteSavedTaskFilter, toast]
  )

  // On first mount, pull fresh if we have nothing yet.
  useEffect(() => {
    if (tasks.length === 0 && !loading) void refreshTasks()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Scroll the cursor row into view when it moves (list mode only).
  useEffect(() => {
    if (viewMode !== 'list') return
    if (!currentTask) return
    const el = rootRef.current?.querySelector<HTMLElement>(
      `[data-task-row="${cssEscape(currentTask.id)}"]`
    )
    if (el) el.scrollIntoView({ block: 'nearest' })
  }, [currentTask, viewMode])

  // Keep the cursor on a task that was just reordered. We match by
  // sourcePath + content, not id: a line move changes the task's index (and
  // therefore its `${path}#${index}` id), but its text stays the same.
  useEffect(() => {
    const key = followTaskRef.current
    if (!key) return
    followTaskRef.current = null
    const rowIdx = render.rows.findIndex(
      (r) => r.kind === 'task' && r.task != null && taskFollowKey(r.task) === key
    )
    if (rowIdx < 0) return
    const ti = taskRowIndices.indexOf(rowIdx)
    if (ti >= 0) setCursorIndex(ti)
  }, [render.rows, taskRowIndices, setCursorIndex])

  const moveCursor = useCallback(
    (delta: number) => {
      if (taskRowIndices.length === 0) return
      const next = Math.max(0, Math.min(taskRowIndices.length - 1, safeCursor + delta))
      setCursorIndex(next)
    },
    [safeCursor, setCursorIndex, taskRowIndices.length]
  )

  // Toggle a list task, then keep it pinned in place for a grace period (see the
  // linger refs). The checked state is written immediately; only the re-group is
  // deferred, so toggling again within the window simply reverts it in place.
  // Hold a task about to be checked or unchecked in its group for the grace
  // period. False for a recurring task being checked off, which leaves its
  // row to the next occurrence (#1036): lingering it would offer a second
  // `x` that checks THAT one off. Its undo is the toast's Undo.
  const holdInPlace = useCallback((task: VaultTask): boolean => {
    if (!task.checked && task.kind !== 'file' && repeatRuleOfLine(task.rawText)) return false
    const key = taskKeysRef.current.get(task.id) ?? task.id
    if (!lingerRef.current.has(key)) lingerRef.current.set(key, { groupChecked: task.checked })
    const prev = lingerTimers.current.get(key)
    if (prev) clearTimeout(prev)
    lingerTimers.current.set(
      key,
      setTimeout(() => {
        lingerRef.current.delete(key)
        lingerTimers.current.delete(key)
        setLingerVersion((v) => v + 1)
      }, TASK_LINGER_MS)
    )
    setLingerVersion((v) => v + 1)
    return true
  }, [])

  const lingerToggle = useCallback(
    (task: VaultTask) => {
      holdInPlace(task)
      void toggleTaskFromList(task)
    },
    [holdInPlace, toggleTaskFromList]
  )

  // A checked-off batch lingers like a single `x`, so the rows stay put long
  // enough to see what happened.
  const holdCheckedOff = useCallback(
    (plan: BulkTaskPlan): void => {
      if (plan.action.kind !== 'done') return
      for (const step of plan.steps) holdInPlace(step.task)
    },
    [holdInPlace]
  )

  // A bulk action, then the selection goes once every task in it changed. A
  // dismissed picker keeps it, and so does a batch where some writes failed,
  // so the same keys can try again on what is left.
  const runBulk = useCallback(
    (work: () => Promise<BulkOutcome>): void => {
      if (bulkBusyRef.current) {
        toast('Wait for the last change to finish')
        return
      }
      bulkBusyRef.current = true
      void work()
        .then((outcome) => {
          if (outcome.changed > 0 && outcome.failed === 0) clearSelection()
        })
        .finally(() => {
          bulkBusyRef.current = false
        })
    },
    [clearSelection, toast]
  )
  const bulk = useCallback(
    (action: BulkTaskAction): void =>
      runBulk(() => runBulkTaskAction(selectedTasks, action, { beforeRun: holdCheckedOff })),
    [runBulk, selectedTasks, holdCheckedOff]
  )
  const bulkMenuItems = useCallback(
    (tasks: readonly VaultTask[]): ContextMenuItem[] =>
      buildBulkTaskMenuItems(tasks, {
        today,
        showKeyHints: vimMode,
        beforeRun: holdCheckedOff,
        runner: runBulk,
        onClearSelection: clearSelection
      }),
    [today, vimMode, holdCheckedOff, runBulk, clearSelection]
  )

  // The menu for the keyboard (Shift+F10, the Context Menu key, or `m` in
  // Vim mode), beside the cursor row: the selection's when there is one.
  const openKeyboardMenu = useCallback((): void => {
    if (!currentTask && !hasSelection) return
    const anchorTask = currentTask ?? selectedTasks[0]
    const el = rootRef.current?.querySelector<HTMLElement>(
      `[data-task-row="${cssEscape(anchorTask.id)}"]`
    )
    const rect = el?.getBoundingClientRect()
    const { x, y } = rect ? keyboardMenuPosition(rect) : { x: 120, y: 120 }
    setMenu({
      x,
      y,
      items: hasSelection
        ? bulkMenuItems(selectedTasks)
        : buildTaskMenuItems(anchorTask, { today, showKeyHints: vimMode })
    })
  }, [currentTask, hasSelection, selectedTasks, bulkMenuItems, today, vimMode])

  const selectAllVisible = useCallback((): void => {
    if (visibleTaskIds.length === 0) return
    setVisual(false)
    setAnchor(visibleTaskIds[0])
    setSelectedIds(new Set(visibleTaskIds))
  }, [visibleTaskIds, setAnchor, setSelectedIds])

  // Cmd/Ctrl-click adds or removes one task; Shift-click selects the run
  // from the last one clicked (or the cursor) to this one. "The cursor" is
  // where the keyboard or a click left it: hovering moves the cursor too, so
  // by the time of a Shift-click it sits on the clicked row, and a range from
  // there would be that row alone.
  const selectByClick = useCallback(
    (task: VaultTask, mode: 'toggle' | 'range'): void => {
      setVisual(false)
      const ti = visibleTaskIds.indexOf(task.id)
      if (mode === 'range') {
        if (!anchorId()) {
          const origin = rangeOriginRef.current
            ? taskIdsByKeyRef.current.get(rangeOriginRef.current)
            : undefined
          setAnchor(origin ?? task.id)
        }
        setSelectedIds(rangeTo(task.id))
      } else {
        setAnchor(task.id)
        setSelectedIds((prev) => {
          const next = new Set(prev)
          if (next.has(task.id)) next.delete(task.id)
          else next.add(task.id)
          return next
        })
      }
      if (ti >= 0) setCursorIndex(ti)
    },
    [visibleTaskIds, rangeTo, setCursorIndex, anchorId, setAnchor, setSelectedIds]
  )

  // Clear any pending linger timers on unmount.
  useEffect(() => {
    const timers = lingerTimers.current
    return () => {
      for (const t of timers.values()) clearTimeout(t)
    }
  }, [])

  // Move the cursored task one slot up/down by swapping with its neighbor in
  // the same note — this rewrites the note's markdown line order, the single
  // source of truth. No-op at a group edge or a note boundary (can't move a
  // task line into a different file).
  // Reordering moves lines in the note, which only means something while the
  // list shows the notes' line order; by priority it would seem to do nothing.
  const reorderBlockedByPriority = useCallback((): boolean => {
    if (listOrder !== 'priority') return false
    toast(
      vimMode
        ? 'Reordering works in Note order. Press s to switch.'
        : 'Reordering works in Note order. Switch Order to Note order.'
    )
    return true
  }, [listOrder, vimMode, toast])

  const moveSelectedTask = useCallback(
    (delta: -1 | 1) => {
      if (viewMode !== 'list' || !currentTask) return
      if (reorderBlockedByPriority()) return
      const row = render.rows[currentRowIdx]
      if (!row || row.kind !== 'task') return
      const list = render.groups[row.group]
      const from = list.findIndex((t) => t.id === currentTask.id)
      const neighbor = from >= 0 ? list[from + delta] : undefined
      if (!neighbor || neighbor.sourcePath !== currentTask.sourcePath) return
      followTaskRef.current = taskFollowKey(currentTask)
      void reorderTaskInNote(currentTask, neighbor, delta < 0 ? 'before' : 'after')
    },
    [viewMode, currentTask, currentRowIdx, render.rows, render.groups, reorderTaskInNote, reorderBlockedByPriority]
  )

  // Drag-to-reorder: only within the same note (a task line can't move between
  // files), so cross-note drops are ignored.
  const reorderTaskByDrag = useCallback(
    (draggedId: string, targetId: string, position: 'before' | 'after') => {
      if (draggedId === targetId) return
      const keys: GroupKey[] = ['today', 'upcoming', 'undated', 'waiting', 'done']
      for (const group of keys) {
        const list = render.groups[group]
        const dragged = list.find((t) => t.id === draggedId)
        const target = list.find((t) => t.id === targetId)
        if (dragged && target && dragged.sourcePath === target.sourcePath) {
          followTaskRef.current = taskFollowKey(dragged)
          void reorderTaskInNote(dragged, target, position)
          return
        }
      }
    },
    [render.groups, reorderTaskInNote]
  )

  const toggleGroup = useCallback((g: GroupKey) => {
    const folded = foldsRef.current[g]
    setChosenFolds((prev) => (prev.has(g) ? prev : new Set(prev).add(g)))
    setCollapsed((prev) => ({ ...prev, [g]: !folded }))
  }, [])

  const runExCommand = useCallback(
    (raw: string): void => {
      const input = raw.trim().replace(/^:/, '')
      if (!input) return
      // `:filter <text>` sets the shared filter (all three sub-views);
      // bare `:filter` (or `:f`) clears it. Parsed off the un-lowercased
      // input so the query lands in the box as typed.
      const spaceIdx = input.indexOf(' ')
      const head = (spaceIdx === -1 ? input : input.slice(0, spaceIdx)).toLowerCase()
      const arg = spaceIdx === -1 ? '' : input.slice(spaceIdx + 1).trim()
      if (head === 'filter' || head === 'f') {
        // A saved filter's name applies its query (#731); any other text is
        // the query itself, as before.
        if (arg && applySavedTaskFilter(arg)) return
        setFilter(arg)
        return
      }
      // `:savefilter <name>` keeps the current query under that name (bare, it
      // asks for one); `:delfilter <name>` forgets it. (#731)
      if (head === 'savefilter' || head === 'sf') {
        void saveCurrentFilter(arg)
        return
      }
      // `:folderroot <path>` groups the folder board by the folders inside
      // <path>; bare `:folderroot` returns to each note's own folder. (#730)
      if (head === 'folderroot' || head === 'fr') {
        const store = useStore.getState()
        store.setKanbanFolderRoot(arg)
        if (store.kanbanGroupBy !== 'folder') store.setKanbanGroupBy('folder')
        setViewMode('kanban')
        // Read back after the set: the snapshot above predates it.
        const applied = useStore.getState().kanbanFolderRoot
        toast(
          applied
            ? `Folder board: columns are the folders inside ${applied}`
            : 'Folder board: columns are each note’s own folder'
        )
        return
      }
      // `:order due` sorts every Kanban column by due date, `:order manual`
      // brings back the dragged arrangement, and bare `:order` switches
      // between the two, like `s` on the board. (#889) `:order priority` and
      // `:order note` set the list's order instead, and bare `:order` in the
      // list switches that one, like `s` there. (#989)
      if (head === 'order') {
        const wanted = arg.toLowerCase()
        if (wanted && !['due', 'manual', 'priority', 'note'].includes(wanted)) {
          toast('Usage: :order due | manual | priority | note')
          return
        }
        if (wanted === 'priority' || wanted === 'note' || (!wanted && viewMode === 'list')) {
          const store = useStore.getState()
          const next: TasksListOrder = wanted
            ? (wanted as TasksListOrder)
            : store.tasksListOrder === 'priority'
              ? 'note'
              : 'priority'
          store.setTasksListOrder(next)
          setViewMode('list')
          toast(next === 'priority' ? 'Tasks ordered by priority' : 'Tasks in their notes’ order')
          return
        }
        const store = useStore.getState()
        const next: KanbanCardSort = wanted
          ? (wanted as KanbanCardSort)
          : store.kanbanCardSort === 'due'
            ? 'manual'
            : 'due'
        store.setKanbanCardSort(next)
        setViewMode('kanban')
        toast(next === 'due' ? 'Kanban cards ordered by due date' : 'Kanban cards in your own order')
        return
      }
      // `:wip 3` caps the focused Kanban column at three cards; bare `:wip`
      // clears its limit, like the column menu's Clear WIP limit. (#1025)
      if (head === 'wip') {
        const control = kanbanControlRef.current
        if (viewMode !== 'kanban' || !control) {
          toast(':wip works on the board')
          return
        }
        const parsed = parseWipLimitInput(arg)
        if (!parsed.ok) {
          toast('Usage: :wip 1-999, or :wip to clear')
          return
        }
        const label = control.setFocusedColumnWipLimit(parsed.limit)
        if (label === null) return
        toast(parsed.limit === null ? `${label}: no WIP limit` : `${label}: WIP limit ${parsed.limit}`)
        return
      }
      // `:color blue` colours the focused column; bare `:color` clears it,
      // like the colour menu's No color. (#1037)
      if (head === 'color' || head === 'colour') {
        const control = kanbanControlRef.current
        if (viewMode !== 'kanban' || !control) {
          toast(':color works on the board')
          return
        }
        const color = arg ? parseKanbanColumnColor(arg) : null
        if (arg && color === null) {
          toast('Usage: :color gray, red, yellow, green, teal, blue or purple')
          return
        }
        const label = control.setFocusedColumnColor(color)
        if (label === null) return
        toast(color === null ? `${label}: no color` : `${label}: ${kanbanColumnColorLabel(color)}`)
        return
      }
      // `:lanes priority` splits the board into lanes by a second field
      // (priority, folder, tag, or any @field); bare `:lanes` turns them off,
      // like Lanes: None in the View menu. (#1027)
      if (head === 'lanes') {
        const store = useStore.getState()
        const wanted = parseLanesArg(arg)
        if (wanted === null) {
          toast('Usage: :lanes priority | folder | tag | @field, or :lanes to turn off')
          return
        }
        if (wanted !== 'none' && wanted === store.kanbanGroupBy) {
          toast('The columns already use that field')
          return
        }
        store.setKanbanLanes(wanted)
        setViewMode('kanban')
        toast(wanted === 'none' ? 'Lanes off' : `Lanes: ${laneFieldLabel(wanted)}`)
        return
      }
      if (head === 'delfilter' || head === 'df') {
        if (!arg) {
          toast('Usage: :delfilter <name>')
          return
        }
        const stored = findSavedTaskFilterName(savedFilters, arg)
        if (!stored) {
          toast(`No saved filter called "${arg}"`)
          return
        }
        deleteSavedTaskFilter(stored)
        toast(`Deleted saved filter "${stored}"`)
        return
      }
      const cmd = input.toLowerCase()
      const store = useStore.getState()
      const path = store.selectedPath
      switch (cmd) {
        case 'q':
        case 'quit':
        case 'wq':
        case 'x':
          closeTasksView()
          return
        case 'w':
        case 'write':
          // Tasks aren't a file — silently succeed so `:w` isn't jarring.
          return
        case 'tasks':
          // Already here; no-op.
          return
        case 'h':
        case 'help':
          void store.openHelpView()
          return
        case 'refresh':
        case 'r':
          void refreshTasks()
          return
        case 'new':
        case 'add':
          void store.newTaskFile()
          return
        case 'list':
        case 'ls':
          setViewMode('list')
          return
        case 'cal':
        case 'calendar':
          setViewMode('calendar')
          return
        case 'kan':
        case 'kanban':
        case 'board':
          setViewMode('kanban')
          return
        case 'sp':
        case 'split':
          if (path) {
            void store.splitPaneWithTab({
              targetPaneId: store.activePaneId,
              edge: 'bottom',
              path
            })
          }
          return
        case 'vs':
        case 'vsp':
        case 'vsplit':
          if (path) {
            void store.splitPaneWithTab({
              targetPaneId: store.activePaneId,
              edge: 'right',
              path
            })
          }
          return
        default:
          // Unknown command — stay silent rather than popping an alert.
          return
      }
    },
    [
      closeTasksView,
      refreshTasks,
      setFilter,
      setViewMode,
      applySavedTaskFilter,
      saveCurrentFilter,
      deleteSavedTaskFilter,
      savedFilters,
      toast,
      viewMode
    ]
  )

  // Window-level handler with two responsibilities:
  //   1. View-switcher shortcuts (1/2/3) — work in every sub-view.
  //   2. List-mode navigation (j/k/Enter/Space/g/G etc.) — only when
  //      the List sub-view is active. Calendar and Kanban have their
  //      own keyboard handlers in those components.
  // Registered in CAPTURE phase + uses `stopImmediatePropagation` so it
  // beats VimNav's global handler.
  // Activating the Tasks tab claims panel focus for the Tasks view so pane
  // navigation and the key handler below agree on where focus is. Fires only on
  // the activation edge, so a later Ctrl+W to another panel isn't overridden. (#412)
  useEffect(() => {
    if (isActivePanel) useStore.getState().setFocusedPanel('tasks')
  }, [isActivePanel])

  useEffect(() => {
    if (!isActivePanel) return
    const handler = (e: KeyboardEvent): void => {
      // A modal or menu owns the keyboard while open, so list shortcuts never
      // fire through it (songgenqing report). Settings counts: `1`/`2`/`3`
      // switched the view behind it, and `a` opened the new-task prompt.
      if (isOverlayOrDialogOpen()) return
      // While the Vim hint overlay is open it owns the keyboard; don't let
      // task navigation (or Esc closing the view) steal its keys. (#151)
      if (document.querySelector('[data-vim-hint-overlay]')) return
      // A task the calendar picked up (`m`) holds every key until Enter places
      // it or Esc puts it back, and the calendar's handler takes them all. This
      // one runs first whenever the calendar re-registered after it, which it
      // does on every pick-up, so it yields: Esc used to clear the filter and
      // leave the task held, and `a` opened New task mid-move.
      if (rootRef.current?.querySelector('[data-tasks-calendar-moving]')) return
      // The Tasks tab can stay "active" while pane navigation (Ctrl+W h/j/k/l)
      // moves keyboard focus to another panel. Once focusedPanel is no longer
      // 'tasks', release the keys so the target panel (e.g. the sidebar) gets
      // j/k instead of this capture listener beating VimNav to them. A `null`
      // panel means "no explicit focus yet" — keep handling as before. (#412)
      const fp = useStore.getState().focusedPanel
      if (fp != null && fp !== 'tasks') return
      const active = document.activeElement as HTMLElement | null
      if (active) {
        const tag = active.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable) return
      }
      // A toolbar button reached with Tab takes its own keys.
      if (tasksToolbarOwnsKey(e)) return
      // The board holds a `z` for a lane fold (#1027): its a / M / R are the
      // board's, not New task's `a`, whichever handler runs first.
      if (rootRef.current?.querySelector('[data-kanban-key-pending]')) return
      const overrides = keymapOverrides
      // Mod+A selects every task the list shows (#1123), in either mode, the
      // way it selects every step on a workflow canvas. Ahead of the chord
      // rule below, which would step aside for it, and never over an app-wide
      // shortcut someone bound to it.
      if (
        viewMode === 'list' &&
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'a' &&
        !chordHeldByApp(e, overrides, vimMode)
      ) {
        e.preventDefault()
        e.stopImmediatePropagation()
        selectAllVisible()
        return
      }
      // A chord gets through only as the key of one of this view's actions,
      // and never past a global shortcut (#972, lib/list-view-keys.ts).
      if (listViewYieldsKey(e, overrides, TASKS_VIEW_ACTIONS, vimMode)) return

      const key = listViewKey(e)
      // When Vim mode is off, the single-key Vim shortcuts (j/k/gg/G/o/Space/1-3/…)
      // are disabled: only arrows/Enter/Escape navigate, plus any action the
      // user bound to a chord. (songgenqing report)
      const seq = (id: KeymapId): boolean => listViewBindingMatches(e, overrides, id, vimMode)
      const consume = (): void => {
        e.preventDefault()
        e.stopImmediatePropagation()
      }

      if (key === 'Escape') {
        // On the board, Esc first takes the cursor off a card's subtask and
        // back to the card (#1028). The board's handler does that; this one
        // runs first whenever the board re-registered after it, so it yields.
        if (rootRef.current?.querySelector('[data-kanban-subtask-focused]')) return
        // Tasks is a tab like a note tab — Esc clears an active filter but must
        // never close the tab (other tabs don't close on Esc). Close with :q,
        // the header ✕, or ⌘W. (#151) A selection goes first, filter second.
        consume()
        if (hasSelection || visual) clearSelection()
        else if (filter) setFilter('')
        return
      }

      // View switcher works regardless of sub-view (Vim mode only).
      if (vimMode && key === '1') {
        consume()
        setViewMode('list')
        return
      }
      if (vimMode && key === '2') {
        consume()
        setViewMode('calendar')
        return
      }
      if (vimMode && key === '3') {
        consume()
        setViewMode('kanban')
        return
      }

      // Quick-add a new task file. View-independent (works in list/calendar/
      // kanban). A single-key shortcut, so it's gated on Vim mode like the rest;
      // with Vim off, the header "+ New task" button is the way in. Not on a
      // calendar that adds to its day: this handler runs first whenever the
      // calendar registered after it (every day it moves to), and took `a`
      // for New task there, while a fresh open left it to the calendar.
      if (vimMode && key === 'a' && !calendarAddsToDay) {
        consume()
        void newTaskFile()
        return
      }

      // Show or hide the empty tasks (#1026). One setting for all three
      // sub-views, so the key works in each; Vim-gated like `a`.
      if (vimMode && key === 'E') {
        consume()
        const hide = !useStore.getState().hideEmptyTasks
        setHideEmptyTasks(hide)
        toast(hide ? 'Empty tasks hidden' : 'Empty tasks shown')
        return
      }

      // The View menu (`v`) and the keys cheat sheet (`?`) of whichever
      // sub-view is showing; each lives on its toolbar as a button.
      if (vimMode && (key === 'v' || key === '?')) {
        const button = rootRef.current?.querySelector<HTMLButtonElement>(
          key === 'v' ? '[data-tasks-view-options]' : '[data-tasks-keys]'
        )
        if (button) {
          consume()
          button.click()
        }
        return
      }

      if (seq('nav.filter')) {
        consume()
        filterRef.current?.focus()
        filterRef.current?.select()
        return
      }

      // View-independent like the filter box it recalls into. (#731)
      if (seq('tasks.savedFilters')) {
        consume()
        void pickSavedFilter()
        return
      }

      if (seq('nav.localEx')) {
        consume()
        setExValue('')
        setExOpen(true)
        // Focus after the input mounts.
        requestAnimationFrame(() => exRef.current?.focus())
        return
      }

      // List-mode-only navigation. Calendar and Kanban have their own.
      if (viewMode !== 'list') return

      // The menu key, in either mode: the cursor task's menu, or the
      // selection's when there is one (#1123). `m` too, with Vim on.
      if (isKeyboardContextMenuKey(e) || seq('nav.contextMenu')) {
        consume()
        openKeyboardMenu()
        return
      }

      // `V` starts a Visual range at the cursor, as Vim's line-wise Visual
      // mode does; j/k, gg and G stretch it, and `V` again or Esc ends it
      // without acting. Vim-gated: with Vim off, Shift+arrows do the same.
      if (vimMode && key === 'V') {
        consume()
        if (visual) {
          clearSelection()
          return
        }
        if (!currentTask) return
        setAnchor(currentTask.id)
        setSelectedIds(new Set([currentTask.id]))
        setVisual(true)
        return
      }

      // Shift+arrows stretch the selection from its anchor (the cursor, the
      // first time), in either mode: they are not letters.
      if (e.shiftKey && (key === 'ArrowDown' || key === 'ArrowUp') && currentTask) {
        consume()
        const fixed = anchorId()
        if (!fixed || !selectedIds.has(fixed)) setAnchor(currentTask.id)
        const next = Math.max(
          0,
          Math.min(taskRowIndices.length - 1, safeCursor + (key === 'ArrowDown' ? 1 : -1))
        )
        setCursorIndex(next)
        const toId = visibleTaskIds[next]
        if (toId) setSelectedIds(rangeTo(toId))
        return
      }

      // The list's Order (#989), like `s` for the board's card order.
      if (vimMode && key === 's') {
        consume()
        const next: TasksListOrder = listOrder === 'priority' ? 'note' : 'priority'
        setTasksListOrder(next)
        toast(next === 'priority' ? 'Tasks ordered by priority' : 'Tasks in their notes’ order')
        return
      }

      if (seq('nav.moveDown') || key === 'ArrowDown') {
        consume()
        moveCursor(1)
        return
      }
      if (seq('nav.moveUp') || key === 'ArrowUp') {
        consume()
        moveCursor(-1)
        return
      }
      // Task reorder works whether or not Vim mode is on (Shift+J/K are an
      // explicit action chord, not a single-key list shortcut), so match the
      // binding directly rather than through the Vim-gated `seq` helper.
      if (matchesSequenceToken(e, overrides, 'tasks.moveTaskUp')) {
        consume()
        moveSelectedTask(-1)
        return
      }
      if (matchesSequenceToken(e, overrides, 'tasks.moveTaskDown')) {
        consume()
        moveSelectedTask(1)
        return
      }
      if (seq('nav.jumpBottom')) {
        consume()
        setCursorIndex(taskRowIndices.length - 1)
        return
      }
      if (
        listViewSequencesLive(e, vimMode) &&
        advanceSequence(
          e,
          getKeymapBinding(overrides, 'nav.jumpTop'),
          gPending,
          gTimer,
          () => setCursorIndex(0),
          consume,
          500
        )
      ) {
        return
      }

      if ((key === 'Enter' || seq('nav.openResult')) && currentTask) {
        consume()
        void openTaskAt(currentTask)
        return
      }
      // With tasks selected, the task keys act on all of them (#1123): one
      // prompt for a date or a destination, and one toast for the batch.
      // Repeat and Remind set a rule per task, so they stay single.
      if (hasSelection) {
        if ((vimMode && key === ' ') || seq('nav.toggleTask')) {
          consume()
          bulk({ kind: 'done' })
          return
        }
        if (vimMode && key === '>') {
          consume()
          runBulk(() => forwardTasksWithPicker(selectedTasks))
          return
        }
        if (vimMode && key === 'c') {
          consume()
          bulk({ kind: 'cancel' })
          return
        }
        if (vimMode && key === 'i') {
          consume()
          bulk({ kind: 'start' })
          return
        }
        if (vimMode && key === '@') {
          consume()
          runBulk(() => chooseBulkDueDate(selectedTasks, today))
          return
        }
        if (vimMode && key === 'p') {
          consume()
          bulk({ kind: 'plan', day: todayIso })
          return
        }
        if (vimMode && (key === 'r' || key === 'R')) {
          consume()
          toast(`${key === 'r' ? 'Repeat' : 'Remind'} works on one task at a time. Esc clears the selection.`)
          return
        }
      }
      if (((vimMode && key === ' ') || seq('nav.toggleTask')) && currentTask) {
        consume()
        lingerToggle(currentTask)
        return
      }
      // Forward the selected task to another note (#316). Vim-gated single key.
      if (vimMode && key === '>' && currentTask) {
        consume()
        void forwardTaskWithPicker(currentTask)
        return
      }
      // Cancel / un-cancel the selected task (#450). Vim-gated single key.
      if (vimMode && key === 'c' && currentTask) {
        consume()
        void cancelTaskFromList(currentTask)
        return
      }
      // Start / un-start the selected task (#512). Vim-gated single key. The
      // task stays in Today, so the row keeps its place and the cursor with it.
      if (vimMode && key === 'i' && currentTask) {
        consume()
        void startTaskFromList(currentTask)
        return
      }
      // Any due date from the calendar `@date` opens (#991). Vim-gated single key.
      if (vimMode && key === '@' && currentTask) {
        consume()
        void chooseTaskDueDate(currentTask)
        return
      }
      // Repeat… and Remind… (#1036). Vim-gated single keys.
      if (vimMode && (key === 'r' || key === 'R') && currentTask) {
        consume()
        void (key === 'r' ? chooseTaskRepeat(currentTask) : chooseTaskRemind(currentTask))
        return
      }
      // Plan the selected task for today (#1119). Vim-gated single key; the
      // task menu's Plan for… picks any day, and is the way in with Vim off.
      if (vimMode && key === 'p' && currentTask) {
        consume()
        void planTaskForToday(currentTask, today)
        return
      }
    }
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [
    isActivePanel,
    filter,
    moveCursor,
    moveSelectedTask,
    setCursorIndex,
    taskRowIndices.length,
    currentTask,
    keymapOverrides,
    vimMode,
    openTaskAt,
    lingerToggle,
    cancelTaskFromList,
    startTaskFromList,
    closeTasksView,
    setFilter,
    viewMode,
    setViewMode,
    calendarAddsToDay,
    newTaskFile,
    pickSavedFilter,
    listOrder,
    setTasksListOrder,
    setHideEmptyTasks,
    toast,
    today,
    todayIso,
    hasSelection,
    visual,
    selectedIds,
    selectedTasks,
    visibleTaskIds,
    safeCursor,
    clearSelection,
    rangeTo,
    bulk,
    runBulk,
    openKeyboardMenu,
    selectAllVisible
  ])

  return (
    <div
      ref={rootRef}
      data-tasks-view
      className="flex min-h-0 flex-1 flex-col bg-paper-100 text-ink-900"
      // The pane's capture handlers claim focusedPanel 'editor' for any click
      // or focus inside the pane (#477), which disconnects this view's window
      // keydown handler (gated on 'tasks', #412): after focusing the filter
      // box, 1/2/3, `/`, `:` and the list keys all fell through to VimNav,
      // which walked the SIDEBAR cursor instead. This view is a panel, not an
      // editor surface, so re-claim 'tasks'. Outer capture handlers run before
      // inner ones, so this always lands after the pane's claim and wins.
      onMouseDownCapture={() => setFocusedPanel('tasks')}
      onFocusCapture={() => setFocusedPanel('tasks')}
    >
      {/* Nothing here wraps inside itself: on a narrow pane the filter box
          gives up its width first. */}
      {/* Wraps instead of squeezing: on a tablet the filter was clipped to "/ to fo",
          and "scanning…" appearing pushed Refresh and Close off the edge. */}
      <div
        data-tasks-header
        data-view-header
        className="flex flex-wrap items-center gap-2 whitespace-nowrap border-b border-paper-300/45 px-4 py-3"
      >
        <CheckSquareIcon width={18} height={18} className="shrink-0" />
        <h1 className="shrink-0 text-sm font-semibold">Tasks</h1>
        <span
          data-tasks-count
          className="ml-2 shrink-0 whitespace-nowrap rounded bg-paper-300/60 px-1.5 py-0.5 text-xs text-current/60"
        >
          {filter.trim() ? `${viewCount.shown} of ${viewCount.total}` : `${viewCount.total} total`}
        </span>
        {loading && <span className="shrink-0 text-xs text-current/50">scanning…</span>}

        <div className="ml-2 flex shrink-0 items-center gap-0.5 rounded-md bg-paper-200/60 p-0.5">
          {VIEW_BUTTONS.map(({ id, label, shortcut, Icon }) => {
            const isActive = viewMode === id
            return (
              <button
                key={id}
                type="button"
                onClick={() => setViewMode(id)}
                title={vimMode ? `${label} (${shortcut})` : label}
                className={[
                  'flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors',
                  isActive
                    ? 'bg-paper-50 text-current/90 shadow-sm'
                    : 'text-current/55 hover:bg-paper-200/60 hover:text-current/85'
                ].join(' ')}
              >
                <Icon width={13} height={13} />
                <span className="hidden sm:inline">{label}</span>
              </button>
            )
          })}
        </div>

        <div className="ml-auto flex max-w-full items-center gap-2">
          {/* Mounted in every sub-view: the same query narrows the list, the
              calendar, and the Kanban board, so switching views keeps the
              focus you typed. (#583) */}
          <input
            ref={filterRef}
            type="text"
            placeholder={vimMode ? 'Filter…  /  to focus' : 'Filter…'}
            title={TASK_FILTER_HINT}
            // A filter is terms (where: is:open, #tag), not a sentence: a
            // phone keyboard must not capitalize or correct them. Found on
            // the iPhone candidate, where the box read "Where:".
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="off"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              // While composing (IME), let the input own Enter/Arrows. (#183)
              if (isImeComposing(e)) return
              if (e.key === 'Escape') {
                e.stopPropagation()
                if (filter) setFilter('')
                else e.currentTarget.blur()
              }
              if (e.key === 'Enter') {
                e.currentTarget.blur()
              }
            }}
            // As wide as what it holds, between 14rem and 30rem. It still
            // gives up its width first on a narrow pane (shrink, max-w-full).
            // The width is a variable that a class reads, not an inline
            // width: the phone shells size this box with a rule of their
            // own, which an inline width would beat (see taskFilterBoxWidth).
            style={{ [TASK_FILTER_WIDTH_VAR]: taskFilterBoxWidth(filter) } as React.CSSProperties}
            className="w-[var(--tasks-filter-width)] min-w-24 max-w-full shrink rounded-md border border-paper-300/60 bg-paper-200/60 px-2 py-1 text-xs outline-none focus:border-paper-400/70"
          />
          <button
            type="button"
            onClick={() => void newTaskFile()}
            className="shrink-0 rounded-md border border-accent/45 bg-accent/10 px-2 py-1 text-xs font-medium text-accent hover:bg-accent/20"
            title={vimMode && !calendarAddsToDay ? 'New task (a)' : 'New task'}
          >
            + New task
          </button>
          <button
            type="button"
            onClick={() => void refreshTasks()}
            className="shrink-0 rounded-md px-2 py-1 text-xs text-current/70 hover:bg-paper-200/80"
            title="Rescan vault"
          >
            Refresh
          </button>
          <button
            type="button"
            onClick={closeTasksView}
            className="shrink-0 rounded-md px-2 py-1 text-xs text-current/70 hover:bg-paper-200/80"
            title="Close (:q)"
          >
            Close
          </button>
        </div>
      </div>

      {/* Saved filters (#731): recall with a click, `:filter <name>`, or F.
          The row appears once there is something to recall, or a query
          worth keeping. */}
      {(savedEntries.length > 0 || filter.trim()) && (
        <div
          data-saved-filters
          className="flex flex-wrap items-center gap-1.5 border-b border-paper-300/45 px-4 py-1.5"
        >
          {savedEntries.length > 0 && (
            <span className="text-2xs font-medium uppercase tracking-wide text-current/45">
              Saved
            </span>
          )}
          {savedEntries.map(([name, query]) => {
            const active = name === activeSavedName
            return (
              <button
                key={name}
                type="button"
                data-saved-filter={name}
                data-active={active ? '' : undefined}
                title={active ? `${query} (click to clear)` : query}
                onClick={() => {
                  if (active) setFilter('')
                  else applySavedTaskFilter(name)
                }}
                onContextMenu={(e) => openSavedFilterMenu(e, name)}
                className={[
                  'rounded-full border px-2 py-0.5 text-xs transition-colors',
                  active
                    ? 'border-accent/50 bg-accent/15 text-accent'
                    : 'border-paper-300/70 bg-paper-200/50 text-current/70 hover:bg-paper-200 hover:text-current/90'
                ].join(' ')}
              >
                {name}
              </button>
            )
          })}
          {filter.trim() && !activeSavedName && (
            <button
              type="button"
              data-save-filter
              onClick={() => void saveCurrentFilter()}
              title={vimMode ? 'Keep this query under a name (:savefilter <name>)' : 'Keep this query under a name'}
              className="rounded-full border border-dashed border-paper-400/60 px-2 py-0.5 text-xs text-current/60 transition-colors hover:border-accent/50 hover:text-accent"
            >
              + Save filter…
            </button>
          )}
        </div>
      )}

      {/* The list's toolbar, laid out like the board's: Order and the View
          menu, the keys behind Keys. The calendar carries the same two
          buttons in its own header row; the board in its toolbar. */}
      {viewMode === 'list' && (
        <div
          data-tasks-toolbar
          className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-paper-300/45 px-4 py-1.5 text-xs text-current/60"
        >
          <div className="flex shrink-0 items-center gap-1 whitespace-nowrap">
            <span>Order</span>
            <select
              data-tasks-list-order
              value={listOrder}
              onChange={(e) => setTasksListOrder(e.target.value as TasksListOrder)}
              title={
                listOrder === 'priority'
                  ? `Each group puts high priority first, then medium, low, and none; ties follow the due date. Note order brings back the notes' line order${vimMode ? ' (s)' : ''}.`
                  : `Each group follows its notes' line order, which J/K rearrange. Priority puts high priority first${vimMode ? ' (s)' : ''}.`
              }
              className="rounded-md border border-paper-300/60 bg-paper-200/60 px-2 py-0.5 text-xs text-current/85 outline-none focus:border-paper-400/70"
            >
              <option value="note">Note order</option>
              <option value="priority">Priority</option>
            </select>
          </div>
          <TasksViewOptions hidden={hiddenEmpty} />
          <div className="ml-auto shrink-0">
            <TasksKeysButton view="list" />
          </div>
        </div>
      )}

      {/* The selection bar (#1123): only while tasks are selected, so the
          toolbar stays as it was the rest of the time. Its buttons are the
          commonest batch actions; Actions… is the whole selection menu. */}
      {viewMode === 'list' && (hasSelection || visual) && (
        <div
          data-tasks-selection-bar
          className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-paper-300/45 bg-paper-100 px-4 py-1.5 text-xs"
        >
          <span className="whitespace-nowrap font-medium text-ink-700" data-tasks-selection-count>
            {selectedTasks.length} selected
          </span>
          {visual && <span className="whitespace-nowrap text-2xs uppercase tracking-wide text-ink-500">Visual</span>}
          <Button
            variant="ghost"
            size="sm"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => bulk({ kind: 'done' })}
            title={`${selectionMarksDone ? 'Mark done' : 'Mark not done'}${vimMode ? ' (x)' : ''}`}
          >
            {selectionMarksDone ? 'Done' : 'Not done'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => runBulk(() => chooseBulkDueDate(selectedTasks, today))}
            title={vimMode ? 'Due date (@)' : 'Due date'}
          >
            Due…
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => runBulk(() => forwardTasksWithPicker(selectedTasks))}
            title={vimMode ? 'Forward to note (>)' : 'Forward to note'}
          >
            Forward…
          </Button>
          <Button
            variant="ghost"
            size="sm"
            data-tasks-selection-actions
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              setMenu({ x: rect.left, y: rect.bottom + 4, items: bulkMenuItems(selectedTasks) })
            }}
            title={vimMode ? 'Every action for the selection (m)' : 'Every action for the selection (Shift+F10)'}
          >
            Actions…
          </Button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={clearSelection}
            title="Clear selection (Esc)"
            className="ml-auto whitespace-nowrap text-ink-500 hover:text-ink-900"
          >
            Clear
          </button>
        </div>
      )}

      {viewMode === 'list' && (
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {render.rows.length === 0 && !loading && isNarrowingFilter(filter) && (
            <div data-tasks-no-match className="px-6 py-10 text-center text-sm text-current/50">
              No tasks match this filter.
            </div>
          )}
          {render.rows.length === 0 && !loading && !isNarrowingFilter(filter) && (
            <div className="px-6 py-10 text-center text-sm text-current/50">
              No tasks found. Add <code className="rounded bg-paper-300/60 px-1">- [ ] …</code> lines in any note to see them here.
            </div>
          )}
          {render.rows.map((row, idx) => {
            if (row.kind === 'header') {
              const key = row.group
              const isCollapsed = render.folds[key]
              return (
                <div key={`hdr-${key}`} className="mt-3 first:mt-1">
                  <button
                    type="button"
                    onClick={() => toggleGroup(key)}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs font-semibold uppercase tracking-wide text-current/60 hover:bg-paper-200/60"
                  >
                    <span className="w-3">{isCollapsed ? '▸' : '▾'}</span>
                    <span>{GROUP_LABELS[key]}</span>
                    <span className="text-current/40">{row.count ?? 0}</span>
                    {key === 'today' && row.overdueCount ? (
                      <span className="ml-1 rounded bg-rose-500/15 px-1.5 py-0.5 text-2xs font-medium text-rose-300">
                        {row.overdueCount} overdue
                      </span>
                    ) : null}
                  </button>
                </div>
              )
            }
            const task = row.task!
            const overdue = isOverdue(task, today)
            return (
              <TasksRow
                key={task.id}
                task={task}
                isOverdue={overdue}
                todayIso={todayIso}
                isCursor={keyCursor && idx === currentRowIdx}
                onToggle={() => lingerToggle(task)}
                onOpen={() => void openTaskAt(task)}
                onFocusRow={() => {
                  const ti = taskRowIndices.indexOf(idx)
                  if (ti >= 0) setCursorIndex(ti)
                  // A click counts even when a hover already put the cursor
                  // here, which leaves the cursor effect nothing to notice.
                  pointerMovedCursorRef.current = false
                  rangeOriginRef.current = taskKeysRef.current.get(task.id) ?? null
                }}
                onHoverRow={() => {
                  const ti = taskRowIndices.indexOf(idx)
                  if (ti < 0 || ti === safeCursor) return
                  pointerMovedCursorRef.current = true
                  setCursorIndex(ti)
                }}
                onReorder={listOrder === 'note' ? reorderTaskByDrag : undefined}
                onContextMenu={openTaskMenu}
                // With tasks selected, `x` checks off all of them, so the
                // cursor row stops promising it checks this one.
                toggleKeyLabel={hasSelection ? null : toggleKeyLabel}
                vimMode={vimMode}
                isSelected={selectedIds.has(task.id)}
                onSelectClick={(mode) => selectByClick(task, mode)}
                hoverMovesCursor={!visual}
              />
            )
          })}
        </div>
      )}

      {viewMode === 'calendar' && (
        <TasksCalendar
          filtering={isNarrowingFilter(filter)}
          tasks={filteredTasks}
          today={today}
          onOpenTask={(task) => void openTaskAt(task)}
          onToggleTask={(task) => void toggleTaskFromList(task)}
          onRescheduleTask={(task, dueIso) =>
            void applyTaskMutation(task, { kind: 'set-due', due: dueIso })
          }
          onMoveTask={(task, dateIso) => void moveTaskToDate(task, dateIso)}
          onPlanTask={(task, dateIso) => void planTask(task, dateIso)}
          onAddTask={(dateIso, text) => addTaskForDate(dateIso, text)}
          dailyNotesEnabled={vaultSettings.dailyNotes.enabled}
          hiddenEmpty={hiddenEmpty}
        />
      )}

      {viewMode === 'kanban' && (
        <TasksKanban
          tasks={tasks}
          filter={filter}
          noteTags={noteTags}
          today={today}
          onOpenTask={(task) => void openTaskAt(task)}
          onToggleTask={(task) => void toggleTaskFromList(task)}
          controlRef={kanbanControlRef}
          onCountChange={setBoardCount}
        />
      )}

      {exOpen ? (
        <form
          className="flex items-center gap-1 border-t border-paper-300/45 px-4 py-1.5 font-mono text-xs"
          onSubmit={(e) => {
            e.preventDefault()
            runExCommand(exValue)
            setExOpen(false)
            setExValue('')
          }}
        >
          <span className="text-current/80">:</span>
          <input
            ref={exRef}
            autoFocus
            value={exValue}
            onChange={(e) => setExValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                setExOpen(false)
                setExValue('')
              }
            }}
            onBlur={() => {
              setExOpen(false)
              setExValue('')
            }}
            className="flex-1 bg-transparent outline-none"
            spellCheck={false}
            autoComplete="off"
          />
        </form>
      ) : null}
      {/* No key-hint line under the views: each view's keys are behind its
          Keys button (`?` in Vim mode), named for the mode that is on. */}

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.items}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  )
}

/** Stable identity for cursor-follow across a reorder: a task's id encodes its
 *  index (which a line move changes), but sourcePath + content do not. */
function taskFollowKey(task: VaultTask): string {
  return `${task.sourcePath} ${task.content}`
}

function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value)
  return value.replace(/["\\]/g, '\\$&')
}
