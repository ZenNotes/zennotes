import { runNoteLifecycleAction } from '../lib/note-lifecycle-actions'
/**
 * Right-side calendar panel — a date navigator for daily and weekly notes,
 * modelled on Obsidian's Calendar plugin.
 *
 * Auto-opens while the active note is a daily/weekly note (anchored to and
 * highlighting that note), but stays available on any note so it works like a
 * persistent sidebar. Each existing note shows word-count dots (more writing →
 * more dots) and a corner mark when it has unfinished tasks. Hover a day for a
 * preview; right-click for open / create / trash.
 *
 * Word counts and task counts need the note body, which isn't in the index, so
 * we read the visible month's notes lazily (preferring the in-memory cache) and
 * memoise them by `updatedAt:size` so edits invalidate cleanly.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { NoteContent, NoteMeta } from '@shared/ipc'
import {
  filterTasksForDisplay,
  inferDailyTaskDueDates,
  tasksOnDay,
  type VaultTask,
} from '@shared/tasks'
import { useStore } from '../store'
import {
  buildDailyNoteDateByPath,
  buildDateNoteIndexes,
  classifyDateNote,
  normalizeVaultSettings,
  weeklyNoteTitle,
} from '../lib/vault-layout'
import { getISOWeek } from '../lib/template-render'
import {
  addMonths,
  buildGrid,
  dotsFor,
  isoDateStr,
  isoWeekStr,
  measureNote,
  parseIsoDate,
  shownOpenTasks,
  type NoteStats,
} from '../lib/calendar-data'
import { withoutEmptyTasks } from '../lib/empty-tasks'
import { InlineMarkdown } from '../lib/inline-markdown'
import { CloudTaskConflictIndicator } from './CloudTaskConflictIndicator'
import { resolveWeekStartDay } from '../lib/week-start'
import { ChevronLeftIcon, ChevronRightIcon } from './icons'
import { confirmApp } from '../lib/confirm-requests'
import { usePanelResize } from '../lib/use-panel-resize'
import { PanelResizeHandle } from './PanelResizeHandle'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { LazyNoteHoverPreview as NoteHoverPreview } from './LazyNoteHoverPreview'
import {
  buildTaskMenuItems,
  canPlanTask,
  planTask,
  planTaskForToday
} from '../lib/task-context-menu'
import { TaskDeadlineFlag, TaskPlanBadge } from './TaskRecurrenceBadges'
import { nudgedDueDate } from '@shared/task-planning'
import { taskTail } from '../lib/task-tail'

const FULL_DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const HOVER_DELAY_MS = 280

function monthLabel(d: Date): string {
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

export function CalendarPanel({
  note,
  fitWidth,
  embedded = false,
  onOpen,
  initialDate,
  focusAdd
}: {
  /** The note beside the calendar, or null where the calendar stands on its
   *  own with no note open (the phones' Calendar entry); it then orients on
   *  today. */
  note: NoteContent | null
  /** Width to render at when the pane has less room than the width the user
   *  chose; see lib/side-panel-fit. (#805) */
  fitWidth?: number
  /** In the minimal interface's side panel, which draws the frame and the name. */
  embedded?: boolean
  /** Called once the calendar has opened a day, a week or a task's line, even
   *  a note that was already open, so a host that shows it as a sheet can put
   *  it away. Beside a note it stays open, so the pane passes none. */
  onOpen?: () => void
  /** A `YYYY-MM-DD` day to open on instead of the active note's date or
   *  today: the phones' home-screen widget opens the calendar on the day it
   *  shows. Read when the panel mounts; a host that needs another day
   *  remounts it. */
  initialDate?: string
  /** Focus "Add a task for …" on mount, for the widget's add button. */
  focusAdd?: boolean
}): JSX.Element {
  const notes = useStore((s) => s.notes)
  const vaultSettings = useStore((s) => s.vaultSettings)
  const vimMode = useStore((s) => s.vimMode)
  const storeOpenDailyNote = useStore((s) => s.openDailyNoteForDate)
  const storeOpenWeeklyNote = useStore((s) => s.openWeeklyNoteForDate)
  const vaultTasks = useStore((s) => s.vaultTasks)
  const showArchivedTasks = useStore((s) => s.showArchivedTasks)
  const hideEmptyTasks = useStore((s) => s.hideEmptyTasks)
  const tasksLoading = useStore((s) => s.tasksLoading)
  const refreshTasks = useStore((s) => s.refreshTasks)
  const addTaskForDate = useStore((s) => s.addTaskForDate)
  const toggleTaskFromList = useStore((s) => s.toggleTaskFromList)
  const storeOpenTask = useStore((s) => s.openTaskAt)
  const onOpenRef = useRef(onOpen)
  onOpenRef.current = onOpen
  const openDailyNoteForDate = useCallback(
    async (date: Date) => {
      await storeOpenDailyNote(date)
      onOpenRef.current?.()
    },
    [storeOpenDailyNote]
  )
  const openWeeklyNoteForDate = useCallback(
    async (date: Date) => {
      await storeOpenWeeklyNote(date)
      onOpenRef.current?.()
    },
    [storeOpenWeeklyNote]
  )
  const openTaskAt = useCallback(
    async (task: VaultTask) => {
      await storeOpenTask(task)
      onOpenRef.current?.()
    },
    [storeOpenTask]
  )
  const applyTaskMutation = useStore((s) => s.applyTaskMutation)
  const moveTaskToDate = useStore((s) => s.moveTaskToDate)
  const deleteTaskFromList = useStore((s) => s.deleteTaskFromList)
  const width = useStore((s) => s.panelWidths.calendar)
  const setPanelWidth = useStore((s) => s.setPanelWidth)
  const weekStart = useStore((s) => s.calendarWeekStart)
  const showWeekNumbers = useStore((s) => s.calendarShowWeekNumbers)
  const { startResize } = usePanelResize(fitWidth ?? width, (px) => setPanelWidth('calendar', px))

  const settings = useMemo(() => normalizeVaultSettings(vaultSettings), [vaultSettings])
  const dailyEnabled = settings.dailyNotes.enabled
  const weeklyEnabled = settings.weeklyNotes.enabled

  const firstDay = resolveWeekStartDay(weekStart)
  const dayLabels = useMemo(
    () => Array.from({ length: 7 }, (_, i) => FULL_DAY_LABELS[(firstDay + i) % 7]),
    [firstDay]
  )

  // The date the active note represents — what the calendar orients around.
  const active = useMemo(
    () => (note ? classifyDateNote(note, vaultSettings) : null),
    [note, vaultSettings]
  )
  const refDate = active?.date ?? new Date()
  const activeDayIso = active?.kind === 'daily' ? isoDateStr(active.date) : null
  const activeWeekIso = active?.kind === 'weekly' ? isoWeekStr(active.date) : null
  // The host's day wins only beside the note the panel mounted with; once the
  // active note changes the calendar follows it again. Keyed on the path, not
  // cleared in an effect, so a re-run effect still sees it.
  const mountedWith = useRef({
    path: note?.path,
    iso: initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) && isoDateStr(parseIsoDate(initialDate)) === initialDate
      ? initialDate
      : undefined
  })
  const hostIso = mountedWith.current.path === note?.path ? mountedWith.current.iso : undefined
  const orientDate = hostIso ? parseIsoDate(hostIso) : refDate

  const today = useMemo(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), now.getDate())
  }, [])
  const todayIso = isoDateStr(today)

  const [anchor, setAnchor] = useState(
    () => new Date(orientDate.getFullYear(), orientDate.getMonth(), 1)
  )

  // Re-center on the active note whenever it changes.
  useEffect(() => {
    setAnchor(new Date(orientDate.getFullYear(), orientDate.getMonth(), 1))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note?.path])

  // Calendar key -> NoteMeta for the daily/weekly notes that exist on disk.
  const { dailyByDate, weeklyByWeek } = useMemo(
    () => buildDateNoteIndexes(notes, settings),
    [notes, settings]
  )

  // The day the user has clicked to inspect (tasks + actions shown below the
  // grid). Defaults to the active daily note's date, else today; follows the
  // active note as it changes.
  const [selectedIso, setSelectedIso] = useState<string>(() => hostIso ?? activeDayIso ?? todayIso)
  useEffect(() => {
    setSelectedIso(hostIso ?? activeDayIso ?? todayIso)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note?.path])
  const selectedDate = useMemo(() => parseIsoDate(selectedIso), [selectedIso])
  // A finger has no double-click, so on a touch screen a second tap on the
  // selected day opens it, the way a phone's own calendar opens the day it
  // shows. The first tap still only selects, which keeps that week's tasks
  // below a tap away; a mouse keeps click to select, double-click to open.
  const touchPressRef = useRef(false)
  const selectedWeekIso = useMemo(() => isoWeekStr(selectedDate), [selectedDate])

  // Tasks scheduled for the selected day. Tasks written in a daily note inherit
  // that note's date (implicit due) just like the full Tasks calendar, so we run
  // the same inference over the vault-wide index. Load it lazily the first time.
  // Empty tasks stay out on the Tasks views' switch (#1026), so a day whose
  // only tasks are a template's bare `- [ ]` reads as a quiet day.
  const dueByPath = useMemo(
    () => buildDailyNoteDateByPath(notes, vaultSettings),
    [notes, vaultSettings]
  )
  const inferredTasks = useMemo(() => {
    const shown = filterTasksForDisplay(vaultTasks, showArchivedTasks)
    return inferDailyTaskDueDates(hideEmptyTasks ? withoutEmptyTasks(shown).shown : shown, dueByPath)
  }, [vaultTasks, showArchivedTasks, hideEmptyTasks, dueByPath])
  // The 7 days of the selected day's week (respecting the week-start setting),
  // shown as an agenda under the calendar.
  const weekDays = useMemo(() => {
    const offset = (selectedDate.getDay() - firstDay + 7) % 7
    const start = new Date(
      selectedDate.getFullYear(),
      selectedDate.getMonth(),
      selectedDate.getDate() - offset
    )
    return Array.from(
      { length: 7 },
      (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    )
  }, [selectedDate, firstDay])
  const weekRangeLabel = useMemo(() => {
    const start = weekDays[0]
    const end = weekDays[6]
    const startStr = start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    const endStr =
      end.getMonth() === start.getMonth()
        ? end.toLocaleDateString(undefined, { day: 'numeric' })
        : end.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    return `${startStr} – ${endStr}`
  }, [weekDays])
  useEffect(() => {
    if (dailyEnabled && vaultTasks.length === 0 && !tasksLoading) void refreshTasks()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dailyEnabled])

  const [addValue, setAddValue] = useState('')
  // Drag-to-reschedule: dragged task held in a ref (drop handlers read it
  // synchronously); the hovered day is highlighted while dragging.
  const dragTaskRef = useRef<VaultTask | null>(null)
  const [dragOverIso, setDragOverIso] = useState<string | null>(null)
  // Inline task editing (right-click → Edit).
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')
  // Set just before blurring on Escape so the blur handler cancels instead of commits.
  const cancelEditRef = useRef(false)
  // Keyboard control (active only while the panel has focus, so it never steals
  // keys from the editor). Mirrors the big calendar.
  const panelRef = useRef<HTMLElement>(null)
  const addInputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!focusAdd) return
    const frame = requestAnimationFrame(() => addInputRef.current?.focus())
    return () => cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const focusedTaskRef = useRef<HTMLDivElement | null>(null)
  const [activeTaskIndex, setActiveTaskIndex] = useState(0)
  const [grabbedTask, setGrabbedTask] = useState<VaultTask | null>(null)
  const gPending = useRef(0)
  const gTimer = useRef<ReturnType<typeof setTimeout>>()
  const dPending = useRef(false)
  const dTimer = useRef<ReturnType<typeof setTimeout>>()

  // The selected day's tasks drive the keyboard "active task" cursor.
  const selectedDayTasks = useMemo(
    () => tasksOnDay(inferredTasks, selectedIso, todayIso),
    [inferredTasks, selectedIso, todayIso]
  )
  const activeIdx = Math.min(activeTaskIndex, Math.max(0, selectedDayTasks.length - 1))
  useEffect(() => {
    setActiveTaskIndex(0)
  }, [selectedIso])
  useEffect(() => {
    focusedTaskRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selectedIso, activeIdx])

  const grid = useMemo(() => buildGrid(anchor, firstDay), [anchor, firstDay])
  const rows = useMemo(() => {
    const out: { days: Date[]; monday: Date }[] = []
    for (let i = 0; i < 6; i++) {
      const days = grid.slice(i * 7, i * 7 + 7)
      out.push({ days, monday: days.find((d) => d.getDay() === 1) ?? days[0] })
    }
    return out
  }, [grid])
  const anchorMonth = anchor.getMonth()

  // Notes visible in the current month view that need stats loaded.
  const visibleNotes = useMemo(() => {
    const list: NoteMeta[] = []
    const seen = new Set<string>()
    const push = (n: NoteMeta | undefined): void => {
      if (n && !seen.has(n.path)) {
        seen.add(n.path)
        list.push(n)
      }
    }
    for (const d of grid) push(dailyByDate.get(isoDateStr(d)))
    for (const { monday } of rows) push(weeklyByWeek.get(isoWeekStr(monday)))
    return list
  }, [grid, rows, dailyByDate, weeklyByWeek])

  const [stats, setStats] = useState<Map<string, NoteStats>>(new Map())
  const statsRef = useRef(stats)
  statsRef.current = stats

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const updates: Array<[string, NoteStats]> = []
      for (const n of visibleNotes) {
        const sig = `${n.updatedAt}:${n.size}`
        if (statsRef.current.get(n.path)?.sig === sig) continue
        let body = useStore.getState().noteContents[n.path]?.body
        if (body == null) {
          try {
            body = (await window.zen.readNote(n.path)).body
          } catch {
            continue
          }
        }
        if (cancelled) return
        updates.push([n.path, measureNote(n, body)])
      }
      if (!cancelled && updates.length) {
        setStats((prev) => {
          const next = new Map(prev)
          for (const [p, v] of updates) next.set(p, v)
          return next
        })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [visibleNotes])

  // Open the daily note for a day, creating it (with a prompt) if missing.
  // Single-click now just *selects* a day (see the grid); this runs on
  // double-click, the "Open/Create note" action, and the context menu.
  const openOrCreateDay = useCallback(
    async (day: Date, iso: string) => {
      if (!dailyEnabled) return
      if (dailyByDate.has(iso)) {
        await openDailyNoteForDate(day)
        return
      }
      const ok = await confirmApp({
        title: 'New daily note',
        description: `${iso} does not exist yet. Create it?`,
        confirmLabel: 'Create',
        cancelLabel: 'Never mind',
      })
      if (ok) await openDailyNoteForDate(day)
    },
    [dailyEnabled, dailyByDate, openDailyNoteForDate]
  )

  const addDaysIso = useCallback(
    (n: number) =>
      isoDateStr(new Date(today.getFullYear(), today.getMonth(), today.getDate() + n)),
    [today]
  )

  const handleWeekClick = useCallback(
    async (monday: Date, weekIso: string) => {
      if (!weeklyEnabled) return
      if (weeklyByWeek.has(weekIso)) {
        await openWeeklyNoteForDate(monday)
        return
      }
      const ok = await confirmApp({
        title: 'New weekly note',
        description: `${weeklyNoteTitle(monday)} does not exist yet. Create it?`,
        confirmLabel: 'Create',
        cancelLabel: 'Never mind',
      })
      if (ok) await openWeeklyNoteForDate(monday)
    },
    [weeklyEnabled, weeklyByWeek, openWeeklyNoteForDate]
  )

  // --- Hover preview -------------------------------------------------------
  const [hover, setHover] = useState<{
    meta: NoteMeta
    rect: Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'>
  } | null>(null)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clearHover = useCallback(() => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    hoverTimer.current = null
    setHover(null)
  }, [])
  const armHover = useCallback((el: HTMLElement, meta: NoteMeta | undefined) => {
    if (!meta) return
    // The preview opens beside the panel, level with the day, so it never
    // covers the days and weeks the pointer moves on to next.
    const day = el.getBoundingClientRect()
    const edge = el.closest('[data-calendar-panel]')?.getBoundingClientRect().left ?? day.left
    const rect = { left: edge, right: edge, width: 0, top: day.top, bottom: day.bottom, height: day.height }
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    hoverTimer.current = setTimeout(() => {
      setHover({ meta, rect })
    }, HOVER_DELAY_MS)
  }, [])
  useEffect(() => clearHover, [clearHover])

  // --- Context menu --------------------------------------------------------
  const [menu, setMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null)
  const trashNote = useCallback(async (meta: NoteMeta) => {
    await runNoteLifecycleAction(meta.path, 'trash')
  }, [])
  const openDayMenu = useCallback(
    (e: React.MouseEvent, day: Date, iso: string) => {
      if (!dailyEnabled) return
      e.preventDefault()
      clearHover()
      const meta = dailyByDate.get(iso)
      const items: ContextMenuItem[] = meta
        ? [
            { label: 'Open note', onSelect: () => void openDailyNoteForDate(day) },
            { kind: 'separator' },
            { label: 'Move to Trash', danger: true, onSelect: () => void trashNote(meta) },
          ]
        : [{ label: `Create ${iso}`, onSelect: () => void openOrCreateDay(day, iso) }]
      setMenu({ x: e.clientX, y: e.clientY, items })
    },
    [dailyEnabled, dailyByDate, openDailyNoteForDate, openOrCreateDay, trashNote, clearHover]
  )
  const openWeekMenu = useCallback(
    (e: React.MouseEvent, monday: Date, weekIso: string) => {
      if (!weeklyEnabled) return
      e.preventDefault()
      clearHover()
      const meta = weeklyByWeek.get(weekIso)
      const items: ContextMenuItem[] = meta
        ? [
            { label: 'Open note', onSelect: () => void openWeeklyNoteForDate(monday) },
            { kind: 'separator' },
            { label: 'Move to Trash', danger: true, onSelect: () => void trashNote(meta) },
          ]
        : [
            {
              label: `Create ${weeklyNoteTitle(monday)}`,
              onSelect: () => void handleWeekClick(monday, weekIso),
            },
          ]
      setMenu({ x: e.clientX, y: e.clientY, items })
    },
    [weeklyEnabled, weeklyByWeek, openWeeklyNoteForDate, handleWeekClick, trashNote, clearHover]
  )

  // Right-click a task in the detail panel: the same shared task menu the Tasks
  // list, board and calendar use, plus inline edit which only exists here.
  // Arbitrary dates are still assigned by dragging the task onto a day.
  const openTaskMenu = useCallback(
    (e: React.MouseEvent, task: VaultTask) => {
      e.preventDefault()
      e.stopPropagation()
      clearHover()
      setMenu({
        x: e.clientX,
        y: e.clientY,
        items: buildTaskMenuItems(task, {
          today,
          // The side panel has no single-key task shortcuts of its own, so the
          // hints would name keys that do nothing here.
          showKeyHints: false,
          onEdit: () => {
            setEditingTaskId(task.id)
            setEditValue(taskTail(task))
          }
        })
      })
    },
    [clearHover, today]
  )

  // After dropping a task on a day (calendar cell or week-agenda row), offer to
  // move it into that day's note or just set its due date.
  const openDropMenu = useCallback(
    (clientX: number, clientY: number, task: VaultTask, iso: string, day: Date) => {
      const dropLabel = day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      setMenu({
        x: clientX,
        y: clientY,
        items: [
          {
            label: `Move into ${dropLabel}'s note`,
            onSelect: () => void moveTaskToDate(task, iso),
          },
          {
            label: `Just set due: ${dropLabel}`,
            onSelect: () => void applyTaskMutation(task, { kind: 'set-due', due: iso }),
          },
          {
            // The deadline stays; only the day to work on it moves (#1119).
            label: `Plan for ${dropLabel}`,
            disabled: !canPlanTask(task),
            onSelect: () => void planTask(task, iso),
          },
        ],
      })
    },
    [moveTaskToDate, applyTaskMutation]
  )

  const moveSelectedDay = useCallback(
    (deltaDays: number): void => {
      const next = new Date(
        selectedDate.getFullYear(),
        selectedDate.getMonth(),
        selectedDate.getDate() + deltaDays
      )
      setSelectedIso(isoDateStr(next))
      if (next.getMonth() !== anchor.getMonth() || next.getFullYear() !== anchor.getFullYear()) {
        setAnchor(new Date(next.getFullYear(), next.getMonth(), 1))
      }
    },
    [selectedDate, anchor]
  )

  // #285: keyboard-focus integration. Take focus when this becomes the focused
  // panel (via pane navigation or <leader>c) so the in-panel h/j/k/l + arrow
  // day navigation below activates; hand focus back to the editor when the
  // panel closes so focusedPanel never dangles on a gone panel.
  const focusedPanel = useStore((s) => s.focusedPanel)
  useEffect(() => {
    if (focusedPanel === 'calendar') panelRef.current?.focus({ preventScroll: true })
  }, [focusedPanel])
  useEffect(
    () => () => {
      const s = useStore.getState()
      if (s.focusedPanel === 'calendar') s.setFocusedPanel('editor')
    },
    []
  )

  // Vim keyboard control — active only while focus is inside the panel, so it
  // never intercepts keys meant for the editor. Mirrors the big calendar.
  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      const panel = panelRef.current
      const active = document.activeElement as HTMLElement | null
      if (!panel || !active || !panel.contains(active)) return
      if (document.querySelector('[data-vim-hint-overlay]')) return
      const tag = active.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable) return

      const consume = (): void => {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
      // Without daily notes the day's tasks are not listed, and a key must not
      // act on one nobody can see.
      const tasks = dailyEnabled ? selectedDayTasks : []
      const cur = tasks[Math.min(activeTaskIndex, Math.max(0, tasks.length - 1))]

      if (e.metaKey || e.ctrlKey || e.altKey) return
      // With Vim off the single-character keys stay with the page, the rule
      // every list in the app follows: arrows, Enter, Space, Tab and Escape
      // are universal, the letters (and < > [ ]) are Vim's. Nothing below
      // then names a key that is not live, and a note typed into by mistake
      // is not toggled, moved or deleted by a stray letter.
      if (!vimMode && e.key.length === 1 && e.key !== ' ') return

      if (grabbedTask) {
        if (e.key === 'Escape') {
          consume()
          setGrabbedTask(null)
          return
        }
        if (e.key === 'Enter') {
          consume()
          const cell = document.querySelector(`[data-cal-day="${selectedIso}"]`)
          const rect = cell?.getBoundingClientRect()
          openDropMenu(
            rect ? rect.left + rect.width / 2 : window.innerWidth / 2,
            rect ? rect.bottom : window.innerHeight / 2,
            grabbedTask,
            selectedIso,
            selectedDate
          )
          setGrabbedTask(null)
          return
        }
        switch (e.key) {
          case 'h':
          case 'ArrowLeft':
            consume()
            moveSelectedDay(-1)
            return
          case 'l':
          case 'ArrowRight':
            consume()
            moveSelectedDay(1)
            return
          case 'j':
          case 'ArrowDown':
            consume()
            moveSelectedDay(7)
            return
          case 'k':
          case 'ArrowUp':
            consume()
            moveSelectedDay(-7)
            return
          case '[':
            consume()
            setAnchor((a) => addMonths(a, -1))
            return
          case ']':
            consume()
            setAnchor((a) => addMonths(a, 1))
            return
          default:
            consume()
            return
        }
      }

      // #285: Escape hands focus back to the editor (h/l are taken by day
      // navigation, so there's no pane-nav-out; Escape is the way back).
      if (e.key === 'Escape') {
        consume()
        const s = useStore.getState()
        s.setFocusedPanel('editor')
        s.editorViewRef?.focus()
        return
      }
      // The two notes the header's Day and Week buttons open. Enter opens the
      // day too, but the day's task when it has one.
      if (e.key === 'o' && dailyEnabled) {
        consume()
        void openOrCreateDay(selectedDate, selectedIso)
        return
      }
      if (weeklyEnabled && (e.key === 'w' || (e.key === 'Enter' && !dailyEnabled))) {
        consume()
        void handleWeekClick(selectedDate, selectedWeekIso)
        return
      }
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        const at = cur
          ? panel.querySelector(`[data-cal-task="${CSS.escape(cur.id)}"]`)
          : panel.querySelector(`[data-cal-day="${selectedIso}"]`)
        if (!at) return
        consume()
        const rect = at.getBoundingClientRect()
        at.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: rect.left + 12,
            clientY: rect.bottom
          })
        )
        return
      }
      if (e.key === 'a' && dailyEnabled) {
        consume()
        requestAnimationFrame(() => addInputRef.current?.focus())
        return
      }
      if (e.key === 't' && gPending.current > 0) {
        consume()
        gPending.current = 0
        if (gTimer.current) clearTimeout(gTimer.current)
        setSelectedIso(todayIso)
        setAnchor(new Date(today.getFullYear(), today.getMonth(), 1))
        return
      }
      if (e.key === 'g') {
        consume()
        if (gPending.current > 0) {
          gPending.current = 0
          if (gTimer.current) clearTimeout(gTimer.current)
          setSelectedIso(isoDateStr(grid[0]))
          return
        }
        gPending.current = 1
        if (gTimer.current) clearTimeout(gTimer.current)
        gTimer.current = setTimeout(() => (gPending.current = 0), 600)
        return
      }
      if (e.key === 'G') {
        consume()
        setSelectedIso(isoDateStr(grid[grid.length - 1]))
        return
      }

      if (tasks.length > 0) {
        if (e.key === 'Tab' || e.key === 'J' || e.key === 'K') {
          consume()
          const n = tasks.length
          const dir = e.key === 'K' || (e.key === 'Tab' && e.shiftKey) ? -1 : 1
          setActiveTaskIndex((i) => (((Math.min(i, n - 1) + dir) % n) + n) % n)
          return
        }
        if (cur) {
          if (e.key === '>' || e.key === '<') {
            consume()
            // From the task's due date, not the selected day, which for a
            // planned task is its planned day.
            const due = nudgedDueDate(cur, isoDateStr(selectedDate), e.key === '>' ? 1 : -1)
            void applyTaskMutation(cur, { kind: 'set-due', due })
            return
          }
          if (e.key === 'T') {
            consume()
            void applyTaskMutation(cur, { kind: 'set-due', due: todayIso })
            return
          }
          // Plan for today (#1119), as on the big calendar.
          if (e.key === 'p') {
            consume()
            void planTaskForToday(cur, today)
            return
          }
          if (e.key === 'x' || e.key === ' ') {
            consume()
            void toggleTaskFromList(cur)
            return
          }
          if (e.key === 'e') {
            consume()
            setEditingTaskId(cur.id)
            setEditValue(taskTail(cur))
            return
          }
          if (e.key === 'm') {
            consume()
            setGrabbedTask(cur)
            return
          }
          if (e.key === 'd') {
            consume()
            if (dPending.current) {
              dPending.current = false
              if (dTimer.current) clearTimeout(dTimer.current)
              void deleteTaskFromList(cur)
            } else {
              dPending.current = true
              if (dTimer.current) clearTimeout(dTimer.current)
              dTimer.current = setTimeout(() => (dPending.current = false), 600)
            }
            return
          }
        }
      }

      switch (e.key) {
        case 'h':
        case 'ArrowLeft':
          consume()
          moveSelectedDay(-1)
          return
        case 'l':
        case 'ArrowRight':
          consume()
          moveSelectedDay(1)
          return
        case 'j':
        case 'ArrowDown':
          consume()
          moveSelectedDay(7)
          return
        case 'k':
        case 'ArrowUp':
          consume()
          moveSelectedDay(-7)
          return
        case '[':
          consume()
          setAnchor((a) => addMonths(a, -1))
          return
        case ']':
          consume()
          setAnchor((a) => addMonths(a, 1))
          return
        case 'Enter':
          consume()
          if (cur) void openTaskAt(cur)
          else if (dailyEnabled) void openOrCreateDay(selectedDate, selectedIso)
          return
        default:
          return
      }
    }
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [
    dailyEnabled,
    weeklyEnabled,
    selectedWeekIso,
    handleWeekClick,
    vimMode,
    selectedDayTasks,
    activeTaskIndex,
    grabbedTask,
    selectedIso,
    selectedDate,
    anchor,
    grid,
    todayIso,
    today,
    moveSelectedDay,
    openDropMenu,
    applyTaskMutation,
    toggleTaskFromList,
    deleteTaskFromList,
    openTaskAt,
    openOrCreateDay
  ])

  const atRefMonth =
    anchor.getFullYear() === refDate.getFullYear() && anchor.getMonth() === refDate.getMonth()
  const atTodayMonth =
    anchor.getFullYear() === today.getFullYear() && anchor.getMonth() === today.getMonth()
  const gridCols = showWeekNumbers ? 'grid-cols-[1.75rem_repeat(7,1fr)]' : 'grid-cols-7'

  const renderDots = (count: number, faint: boolean, light: boolean): JSX.Element => (
    <span className="mt-0.5 flex h-1 items-center justify-center gap-0.5">
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          className={[
            'h-1 w-1 rounded-full',
            light ? 'bg-white' : 'bg-ink-400',
            faint ? 'opacity-40' : '',
          ].join(' ')}
        />
      ))}
    </span>
  )

  // One task row in the week agenda: draggable to a calendar day (move / set
  // due), click to open, right-click for actions, inline-editable.
  const renderTaskRow = (
    task: VaultTask,
    dayIso: string,
    opts?: { isActive?: boolean; rowRef?: React.RefObject<HTMLDivElement> | null }
  ): JSX.Element =>
    editingTaskId === task.id ? (
      <div key={task.id} className="flex items-center gap-2 px-1.5 py-1">
        <span className="h-3.5 w-3.5 shrink-0 rounded-sm border border-paper-400/70" />
        <input
          autoFocus
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              e.currentTarget.blur()
            } else if (e.key === 'Escape') {
              e.stopPropagation()
              cancelEditRef.current = true
              e.currentTarget.blur()
            }
          }}
          onBlur={() => {
            if (cancelEditRef.current) {
              cancelEditRef.current = false
            } else {
              const text = editValue.trim()
              if (text && text !== taskTail(task)) {
                void applyTaskMutation(task, { kind: 'set-text', text })
              }
            }
            setEditingTaskId(null)
          }}
          className="min-w-0 flex-1 rounded border border-accent/60 bg-paper-100 px-1 py-0.5 text-xs outline-none"
          spellCheck={false}
          autoComplete="off"
        />
      </div>
    ) : (
      // Draggable <div> (not <button>) — Chromium/Electron won't fire dragstart
      // on a native button.
      <div
        key={task.id}
        ref={opts?.rowRef ?? undefined}
        data-cal-task={task.id}
        role="button"
        tabIndex={0}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', task.id)
          dragTaskRef.current = task
        }}
        onDragEnd={() => {
          dragTaskRef.current = null
          setDragOverIso(null)
        }}
        onClick={() => void openTaskAt(task)}
        onContextMenu={(e) => openTaskMenu(e, task)}
        title={`${task.content} · drag to a day to reschedule, right-click for more`}
        className={[
          'flex w-full cursor-grab items-center gap-2 rounded px-1.5 py-1 text-left text-xs text-ink-700 transition-colors active:cursor-grabbing',
          opts?.isActive
            ? 'bg-accent/10 ring-1 ring-inset ring-accent/40'
            : 'hover:bg-paper-200',
          grabbedTask?.id === task.id ? 'opacity-50' : ''
        ].join(' ')}
      >
        <span
          role="checkbox"
          aria-checked={false}
          onClick={(e) => {
            e.stopPropagation()
            void toggleTaskFromList(task)
          }}
          className="flex h-3.5 w-3.5 shrink-0 cursor-pointer items-center justify-center rounded-sm border border-paper-400/70 transition-colors hover:bg-paper-300/60"
        />
        <InlineMarkdown
          text={task.content || '(empty task)'}
          interactiveLinks={false}
          className="min-w-0 flex-1 truncate"
        />
        {task.sourcePath !== (dailyByDate.get(dayIso)?.path ?? '') && (
          <span className="shrink-0 truncate text-2xs text-ink-400">{task.noteTitle}</span>
        )}
        <span className="contents text-2xs text-ink-500">
          <TaskPlanBadge task={task} compact />
          <TaskDeadlineFlag task={task} todayIso={todayIso} />
        </span>
        <CloudTaskConflictIndicator path={task.sourcePath} />
      </div>
    )

  return (
    <section
      ref={panelRef}
      data-calendar-panel
      aria-label="Calendar"
      tabIndex={0}
      style={embedded ? undefined : { width: fitWidth ?? width }}
      className={`relative flex flex-col outline-none ${
        embedded
          ? 'min-h-0 flex-1'
          : 'shrink-0 border-l border-paper-300/70 bg-paper-50/18'
      }`}
    >
      {!embedded && <PanelResizeHandle onStart={startResize} />}

      <div className={`border-b border-paper-300/60 px-4 ${embedded ? 'py-2.5' : 'py-4'}`}>
        {!embedded && (
          <div className="text-xs font-medium uppercase tracking-[0.16em] text-ink-400">
            Calendar
          </div>
        )}
        <div className={`${embedded ? '' : 'mt-2 '}flex items-center justify-between`}>
          <button
            type="button"
            onClick={() => setAnchor((a) => addMonths(a, -1))}
            className="rounded p-1 text-ink-500 transition-colors hover:bg-paper-200 hover:text-ink-800"
            aria-label="Previous month"
          >
            <ChevronLeftIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setAnchor(new Date(today.getFullYear(), today.getMonth(), 1))}
            title="Go to current month"
            className="rounded px-1.5 py-0.5 text-xs font-medium text-ink-700 transition-colors hover:text-accent"
          >
            {monthLabel(anchor)}
          </button>
          <button
            type="button"
            onClick={() => setAnchor((a) => addMonths(a, 1))}
            className="rounded p-1 text-ink-500 transition-colors hover:bg-paper-200 hover:text-ink-800"
            aria-label="Next month"
          >
            <ChevronRightIcon className="h-4 w-4" />
          </button>
        </div>
        {!atTodayMonth && (
          <button
            type="button"
            onClick={() => setAnchor(new Date(today.getFullYear(), today.getMonth(), 1))}
            className="mt-2 w-full rounded px-2 py-1 text-xs text-ink-500 transition-colors hover:bg-paper-200 hover:text-accent"
          >
            Today
          </button>
        )}
        {active && !atRefMonth && (
          <button
            type="button"
            onClick={() => setAnchor(new Date(refDate.getFullYear(), refDate.getMonth(), 1))}
            className="mt-1 w-full rounded px-2 py-1 text-xs text-ink-500 transition-colors hover:bg-paper-200 hover:text-accent"
          >
            Back to {monthLabel(refDate)}
          </button>
        )}
      </div>

      <div className="shrink-0 px-3 py-3">
        <div className={`grid ${gridCols} gap-y-1`}>
          {showWeekNumbers && (
            <div className="flex items-center justify-center text-2xs font-medium uppercase text-ink-400">
              W
            </div>
          )}
          {dayLabels.map((label, i) => (
            <div
              key={`${label}-${i}`}
              className="text-center text-2xs font-medium uppercase text-ink-400"
            >
              {label}
            </div>
          ))}

          {rows.map(({ days, monday }, rowIdx) => {
            const weekIso = isoWeekStr(monday)
            const weekNum = getISOWeek(monday)
            const isActiveWeek = weekIso === activeWeekIso
            const weekMeta = weeklyByWeek.get(weekIso)
            const weekDots = dotsFor(weekMeta ? stats.get(weekMeta.path) : undefined)
            const weekTasks = weekMeta ? shownOpenTasks(stats.get(weekMeta.path), hideEmptyTasks) : 0

            const weekCell = !showWeekNumbers ? null : weeklyEnabled ? (
              <button
                key={`w${rowIdx}`}
                type="button"
                onClick={() => void handleWeekClick(monday, weekIso)}
                onContextMenu={(e) => openWeekMenu(e, monday, weekIso)}
                onMouseEnter={(e) => armHover(e.currentTarget, weekMeta)}
                onMouseLeave={clearHover}
                title={`Open ${weeklyNoteTitle(monday)}`}
                className={[
                  'relative flex flex-col items-center rounded py-1 text-xs leading-tight transition-colors',
                  isActiveWeek
                    ? 'bg-accent font-semibold text-white'
                    : !dailyEnabled && weekIso === selectedWeekIso
                      ? // With no days to select, the week is what the keys move.
                        'bg-paper-200 font-semibold text-ink-900 ring-1 ring-inset ring-accent/60'
                      : 'text-ink-400 hover:bg-paper-200',
                ].join(' ')}
              >
                {weekTasks > 0 && (
                  <span
                    className={[
                      'absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full',
                      isActiveWeek ? 'bg-white' : 'bg-accent',
                    ].join(' ')}
                  />
                )}
                <span>{weekNum}</span>
                {weekMeta ? (
                  renderDots(weekDots.count, weekDots.faint, isActiveWeek)
                ) : (
                  <span className="mt-0.5 h-1" />
                )}
              </button>
            ) : (
              <div
                key={`w${rowIdx}`}
                className="flex items-center justify-center text-2xs text-ink-400"
              >
                {weekNum}
              </div>
            )

            const dayCells = days.map((day) => {
              const iso = isoDateStr(day)
              const inMonth = day.getMonth() === anchorMonth
              const isActiveDay = iso === activeDayIso
              const isSelected = iso === selectedIso
              const isToday = iso === todayIso
              const isDragOver = dragOverIso === iso
              const dayMeta = dailyByDate.get(iso)
              const dayStats = dayMeta ? stats.get(dayMeta.path) : undefined
              const dots = dotsFor(dayStats)
              const openTasks = shownOpenTasks(dayStats, hideEmptyTasks)

              return (
                <button
                  key={iso}
                  type="button"
                  data-cal-day={iso}
                  onPointerDown={(e) => {
                    touchPressRef.current = e.pointerType === 'touch'
                  }}
                  onClick={() => {
                    const touch = touchPressRef.current
                    touchPressRef.current = false
                    if (!dailyEnabled) return
                    if (touch && iso === selectedIso) void openOrCreateDay(day, iso)
                    else setSelectedIso(iso)
                  }}
                  onDoubleClick={() => void openOrCreateDay(day, iso)}
                  onContextMenu={(e) => openDayMenu(e, day, iso)}
                  onMouseEnter={(e) => armHover(e.currentTarget, dayMeta)}
                  onMouseLeave={clearHover}
                  onDragOver={(e) => {
                    if (!dragTaskRef.current || !dailyEnabled) return
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                    if (dragOverIso !== iso) setDragOverIso(iso)
                  }}
                  onDragLeave={() => {
                    if (dragOverIso === iso) setDragOverIso(null)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    const dragged = dragTaskRef.current
                    dragTaskRef.current = null
                    setDragOverIso(null)
                    if (dragged) openDropMenu(e.clientX, e.clientY, dragged, iso, day)
                  }}
                  disabled={!dailyEnabled}
                  title={`${iso} · click to view, double-click to open`}
                  className={[
                    'relative flex flex-col items-center rounded py-1 text-xs leading-tight transition-colors',
                    !dailyEnabled
                      ? inMonth
                        ? 'cursor-default text-ink-600'
                        : 'cursor-default text-ink-400'
                      : isDragOver
                        ? 'bg-accent/25 font-semibold text-ink-900 ring-2 ring-inset ring-accent/80'
                        : isActiveDay
                          ? 'bg-accent font-semibold text-white'
                          : isSelected
                            ? 'bg-paper-200 font-semibold text-ink-900 ring-1 ring-inset ring-accent/60'
                            : isToday
                              ? 'font-semibold text-accent ring-1 ring-inset ring-accent/50'
                              : inMonth
                                ? 'text-ink-700 hover:bg-paper-200'
                                : 'text-ink-400 hover:bg-paper-200',
                  ].join(' ')}
                >
                  {openTasks > 0 && (
                    <span
                      title={`${openTasks} open task${openTasks === 1 ? '' : 's'}`}
                      className={[
                        'absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full',
                        isActiveDay ? 'bg-white' : 'bg-accent',
                      ].join(' ')}
                    />
                  )}
                  <span>{day.getDate()}</span>
                  {dayMeta ? (
                    renderDots(dots.count, dots.faint, isActiveDay)
                  ) : (
                    <span className="mt-0.5 h-1" />
                  )}
                </button>
              )
            })

            return showWeekNumbers ? [weekCell, ...dayCells] : dayCells
          })}
        </div>
      </div>

      {dailyEnabled && (
        <div className="flex min-h-0 flex-1 flex-col border-t border-paper-300/60 px-3 py-3">
          {grabbedTask && (
            <div className="mb-2 rounded bg-accent/10 px-2 py-1 text-2xs text-accent">
              Moving “{grabbedTask.content || 'task'}”: h/j/k/l pick a day · Enter place · Esc cancel
            </div>
          )}
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="min-w-0 truncate text-xs font-semibold text-ink-800">
              Week of {weekRangeLabel}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => void openOrCreateDay(selectedDate, selectedIso)}
                title={`${dailyByDate.has(selectedIso) ? 'Open' : 'Create'} daily note (${selectedIso})`}
                className="shrink-0 rounded px-1.5 py-0.5 text-2xs text-ink-500 transition-colors hover:bg-paper-200 hover:text-accent"
              >
                {dailyByDate.has(selectedIso) ? 'Day →' : 'Day +'}
              </button>
              {weeklyEnabled && (
                <button
                  type="button"
                  onClick={() => void handleWeekClick(selectedDate, selectedWeekIso)}
                  title={`${weeklyByWeek.has(selectedWeekIso) ? 'Open' : 'Create'} weekly note (${weeklyNoteTitle(selectedDate)})`}
                  className="shrink-0 rounded px-1.5 py-0.5 text-2xs text-ink-500 transition-colors hover:bg-paper-200 hover:text-accent"
                >
                  {weeklyByWeek.has(selectedWeekIso) ? 'Week →' : 'Week +'}
                </button>
              )}
            </div>
          </div>

          <form
            className="mb-2"
            onSubmit={(e) => {
              e.preventDefault()
              const value = addValue.trim()
              if (!value) return
              void addTaskForDate(selectedIso, value)
              setAddValue('')
            }}
          >
            <input
              ref={addInputRef}
              type="text"
              value={addValue}
              onChange={(e) => setAddValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  if (addValue) setAddValue('')
                  else panelRef.current?.focus({ preventScroll: true })
                }
              }}
              placeholder={`Add a task for ${selectedDate.toLocaleDateString(undefined, {
                weekday: 'short',
                day: 'numeric',
              })}…`}
              className="w-full rounded-md border border-paper-300/60 bg-paper-200/40 px-2 py-1 text-xs outline-none placeholder:text-ink-400 focus:border-accent/60"
              spellCheck={false}
              autoComplete="off"
            />
          </form>

          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
            {weekDays.map((day) => {
              const iso = isoDateStr(day)
              const dayTasks = tasksOnDay(inferredTasks, iso, todayIso)
              const isSel = iso === selectedIso
              const isDragOver = dragOverIso === iso
              return (
                <div
                  key={iso}
                  data-cal-agenda-day={iso}
                  onDragOver={(e) => {
                    if (!dragTaskRef.current) return
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                    if (dragOverIso !== iso) setDragOverIso(iso)
                  }}
                  onDragLeave={() => {
                    if (dragOverIso === iso) setDragOverIso(null)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    const dragged = dragTaskRef.current
                    dragTaskRef.current = null
                    setDragOverIso(null)
                    if (dragged) openDropMenu(e.clientX, e.clientY, dragged, iso, day)
                  }}
                  className={[
                    'rounded',
                    isDragOver ? 'bg-accent/5 ring-1 ring-inset ring-accent/50' : '',
                  ].join(' ')}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedIso(iso)}
                    className={[
                      'flex w-full items-center justify-between rounded px-1.5 py-0.5 text-left text-2xs font-semibold uppercase tracking-wide transition-colors',
                      isSel ? 'text-ink-900' : 'text-ink-400 hover:text-ink-700',
                    ].join(' ')}
                  >
                    <span>
                      {day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}
                      {iso === todayIso && (
                        <span className="ml-1.5 rounded bg-accent/15 px-1 py-px text-2xs font-medium normal-case text-accent">
                          Today
                        </span>
                      )}
                    </span>
                    {dayTasks.length > 0 && (
                      <span data-cal-agenda-count className="text-ink-400">
                        {dayTasks.length}
                      </span>
                    )}
                  </button>
                  {dayTasks.length > 0 && (
                    <div className="mt-0.5 space-y-0.5">
                      {dayTasks.map((task, ti) => {
                        const isActive = iso === selectedIso && ti === activeIdx
                        return renderTaskRow(task, iso, {
                          isActive,
                          rowRef: isActive ? focusedTaskRef : null
                        })
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* The day's note drawn as the note, the same preview a link gets. The
          index excerpt runs every line together, so a day's plan would read
          as one paragraph. */}
      {hover && <NoteHoverPreview note={hover.meta} anchorRect={hover.rect} />}

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />
      )}
    </section>
  )
}
