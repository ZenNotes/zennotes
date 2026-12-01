/**
 * Month-grid Calendar view for the Tasks tab.
 *
 * - Each cell shows a date number plus dots for the tasks that sit on that
 *   day: on their planned day when they have one, on their due date
 *   otherwise (`taskDay`, #1119). Today's cell is ringed; the focused cell is
 *   highlighted.
 * - Tasks without a date land in the "No date" strip below the
 *   grid so they stay actionable from the calendar surface.
 * - Vim navigation: h/j/k/l moves between days, [ / ] flips the
 *   month, gt jumps to today, Enter opens the source note for the
 *   currently-focused task.
 *
 * Date arithmetic is done in the user's local timezone using `Date`
 * + manual ISO formatting — no external date library, matching the
 * rest of the codebase.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useKeyboardCursor } from '../lib/keyboard-cursor'
import type { VaultTask } from '@shared/tasks'
import {
  bucketTasksByDay,
  isOverdue as isTaskOverdue,
  toIsoDateLocal
} from '@shared/tasks'
import { useStore } from '../store'
import { ChevronLeftIcon, ChevronRightIcon } from './icons'
import { InlineMarkdown } from '../lib/inline-markdown'
import { CloudTaskConflictIndicator } from './CloudTaskConflictIndicator'
import { resolveWeekStartDay } from '../lib/week-start'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import {
  buildTaskMenuItems,
  canPlanTask,
  chooseTaskDueDate,
  planTaskForToday
} from '../lib/task-context-menu'
import { TaskDeadlineFlag, TaskPlanBadge } from './TaskRecurrenceBadges'
import { nudgedDueDate } from '@shared/task-planning'
import { chooseTaskRemind, chooseTaskRepeat } from '../lib/task-recurrence-pickers'
import { isOverlayOrDialogOpen } from '../lib/overlay-open'
import { TasksKeysButton, TasksViewOptions, tasksToolbarOwnsKey } from './TasksToolbar'

interface Props {
  tasks: VaultTask[]
  today: Date
  onOpenTask: (task: VaultTask) => void
  onToggleTask: (task: VaultTask) => void
  /** Set a task's due date (keyboard reschedule + the drop "set due" choice). */
  onRescheduleTask: (task: VaultTask, dueIso: string) => void
  /** Physically move a task into the daily note for the given date. */
  onMoveTask: (task: VaultTask, dateIso: string) => void
  /** Plan a task for the given date, its deadline left alone (the drop's
   *  third choice, #1119). */
  onPlanTask: (task: VaultTask, dateIso: string) => void
  /** Add a `- [ ] …` task to the daily note for the given date. */
  onAddTask: (dateIso: string, text: string) => void | Promise<void>
  /** Whether daily notes are enabled — gates the quick-add box, which writes
   *  into the selected day's daily note. */
  dailyNotesEnabled: boolean
  /** Empty tasks left off the calendar, for the View menu's "3 hidden". (#1026) */
  hiddenEmpty?: number
  /** The Tasks filter is narrowing `tasks`: an empty day may only be empty of
   *  matches, and says so instead of telling how to schedule a task. */
  filtering?: boolean
}

/** Canonical Sun..Sat labels; rotated to the user's `calendarWeekStart` at
 *  render (#300). The month grid is 6 weeks (42 cells) so layouts don't reflow
 *  when months span 4-vs-5-vs-6 weeks. */
const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function firstOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1)
}

function addMonths(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + n, 1)
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
}

function parseIsoLocal(iso: string): Date {
  // Manual parse so we always land in local-time midnight (avoiding
  // the `new Date('YYYY-MM-DD')` UTC quirk).
  const [y, m, dd] = iso.split('-').map((s) => Number.parseInt(s, 10))
  return new Date(y, m - 1, dd)
}

// Every task state, not just `[ ]`/`[x]`: a prefix that fails to match falls
// back to `task.content`, which has the metadata tokens stripped, so editing a
// `[>]` or `[/]` task here used to save the line back WITHOUT its `due:`,
// `!priority`, `#tags` or `[[wikilink]]`. (#512)
const TASK_PREFIX_RE = /^\s*(?:>\s*)*(?:[-+*]|\d+[.)])\s+\[[ xX>/-]\]\s?/

/** Text after the checkbox (content + any tokens) — prefill for inline edit. */
function taskTail(task: VaultTask): string {
  const m = task.rawText.match(TASK_PREFIX_RE)
  return m ? task.rawText.slice(m[0].length) : task.content
}

function buildMonthGrid(anchor: Date, firstDay: number): Date[] {
  const first = firstOfMonth(anchor)
  // Walk back to the most recent `firstDay` weekday (may be in the prev month).
  const offset = (first.getDay() - firstDay + 7) % 7
  const start = addDays(first, -offset)
  return Array.from({ length: 42 }, (_, i) => addDays(start, i))
}

function formatMonthLabel(d: Date): string {
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

export function TasksCalendar({
  tasks,
  today,
  onOpenTask,
  onToggleTask,
  onRescheduleTask,
  onMoveTask,
  onPlanTask,
  onAddTask,
  dailyNotesEnabled,
  hiddenEmpty = 0,
  filtering = false
}: Props): JSX.Element {
  const monthAnchorIso = useStore((s) => s.tasksCalendarMonthAnchor)
  const keyCursor = useKeyboardCursor()
  const setMonthAnchor = useStore((s) => s.setTasksCalendarMonthAnchor)
  const selectedDateIso = useStore((s) => s.tasksCalendarSelectedDate)
  const setSelectedDate = useStore((s) => s.setTasksCalendarSelectedDate)
  const weekStart = useStore((s) => s.calendarWeekStart)
  const applyTaskMutation = useStore((s) => s.applyTaskMutation)
  const deleteTaskFromList = useStore((s) => s.deleteTaskFromList)
  const startTaskFromList = useStore((s) => s.startTaskFromList)
  const cancelTaskFromList = useStore((s) => s.cancelTaskFromList)
  const vimMode = useStore((s) => s.vimMode)
  const rootRef = useRef<HTMLDivElement>(null)
  // Pointer-based drag-to-reschedule. Native HTML5 DnD is flaky for these rows
  // inside the pane, so (like the Kanban) we grab on pointerdown, float a ghost
  // while moving, detect the day under the cursor via a `data-cal-day` attribute,
  // and offer the move / set-due choice on release.
  const pointerDragRef = useRef<{
    task: VaultTask
    startX: number
    startY: number
    dragging: boolean
  } | null>(null)
  const suppressClickRef = useRef(false)
  const [ghost, setGhost] = useState<{ x: number; y: number; label: string } | null>(null)
  const [dragOverIso, setDragOverIso] = useState<string | null>(null)
  // Shared context menu — the drop "move vs set due" choice and the right-click
  // task actions both feed it.
  const [menu, setMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null)
  // Inline task editing (right-click → Edit).
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')
  const cancelEditRef = useRef(false)
  // Keyboard reschedule: which task in the selected day's list is "active".
  const [activeTaskIndex, setActiveTaskIndex] = useState(0)
  // Keyboard "grab & place": the task picked up with `m`. While set, grid
  // navigation chooses a target day; Enter places it (move/set-due choice).
  const [grabbedTask, setGrabbedTask] = useState<VaultTask | null>(null)
  const dPending = useRef(false)
  const dTimer = useRef<ReturnType<typeof setTimeout>>()
  const addInputRef = useRef<HTMLInputElement>(null)
  // Quick-add box for the selected day.
  const [addValue, setAddValue] = useState('')

  const todayIso = useMemo(() => toIsoDateLocal(today), [today])

  // Initialise anchor + selection lazily — first time the view mounts
  // we land on this month with today selected.
  const monthAnchor = useMemo(
    () => (monthAnchorIso ? firstOfMonth(parseIsoLocal(monthAnchorIso)) : firstOfMonth(today)),
    [monthAnchorIso, today]
  )
  const selectedDate = useMemo(
    () => (selectedDateIso ? parseIsoLocal(selectedDateIso) : today),
    [selectedDateIso, today]
  )
  useEffect(() => {
    if (!monthAnchorIso) setMonthAnchor(toIsoDateLocal(firstOfMonth(today)))
    if (!selectedDateIso) setSelectedDate(todayIso)
    // Run once on mount; the deps cover lazy initialization, not subsequent updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const firstDay = resolveWeekStartDay(weekStart)
  const dayLabels = useMemo(
    () => Array.from({ length: 7 }, (_, i) => WEEKDAY_LABELS[(firstDay + i) % 7]),
    [firstDay]
  )
  const cells = useMemo(
    () => buildMonthGrid(monthAnchor, firstDay),
    [monthAnchor, firstDay]
  )

  const buckets = useMemo(() => bucketTasksByDay(tasks, todayIso), [tasks, todayIso])
  const unscheduled = buckets.get('unscheduled') ?? []
  const selectedIso = toIsoDateLocal(selectedDate)
  const selectedTasks = buckets.get(selectedIso) ?? []
  const activeIdx = Math.min(activeTaskIndex, Math.max(0, selectedTasks.length - 1))
  const addLabel = selectedDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

  const addDaysIso = (n: number): string =>
    toIsoDateLocal(new Date(today.getFullYear(), today.getMonth(), today.getDate() + n))

  const startPointerDrag = (task: VaultTask, e: React.PointerEvent): void => {
    if (e.button !== 0) return
    suppressClickRef.current = false
    pointerDragRef.current = { task, startX: e.clientX, startY: e.clientY, dragging: false }
  }

  // Keep the latest reschedule/move callbacks in a ref so the window listeners
  // can mount once (the parent passes fresh arrows each render).
  const dropCbRef = useRef({ onMoveTask, onRescheduleTask, onPlanTask })
  dropCbRef.current = { onMoveTask, onRescheduleTask, onPlanTask }

  useEffect(() => {
    const dayUnder = (x: number, y: number): string | null => {
      const el = document.elementFromPoint(x, y)
      const dayEl = el?.closest('[data-cal-day]') as HTMLElement | null
      return dayEl?.dataset.calDay ?? null
    }
    const onMove = (e: PointerEvent): void => {
      const drag = pointerDragRef.current
      if (!drag) return
      if (!drag.dragging) {
        if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 5) return
        drag.dragging = true
      }
      setGhost({ x: e.clientX, y: e.clientY, label: drag.task.content || 'task' })
      setDragOverIso(dayUnder(e.clientX, e.clientY))
    }
    const onUp = (e: PointerEvent): void => {
      const drag = pointerDragRef.current
      if (!drag) return
      pointerDragRef.current = null
      setGhost(null)
      setDragOverIso(null)
      if (!drag.dragging) return
      // It was a drag, not a click — keep the row's onClick from firing.
      suppressClickRef.current = true
      const iso = dayUnder(e.clientX, e.clientY)
      if (iso) {
        const { onMoveTask: move, onRescheduleTask: resched, onPlanTask: plan } = dropCbRef.current
        setMenu({
          x: e.clientX,
          y: e.clientY,
          items: dropChoiceItems(drag.task, iso, move, resched, plan)
        })
      }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [])

  // Right-click a task: the shared task menu (open, state, due, priority,
  // delete) plus the two gestures that only make sense on a calendar, inline
  // edit and moving the task into its day's note. Drag still offers the
  // move/set-due choice.
  const openTaskMenu = (e: React.MouseEvent, task: VaultTask): void => {
    e.preventDefault()
    e.stopPropagation()
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: buildTaskMenuItems(task, {
        today,
        showKeyHints: vimMode,
        onEdit: () => {
          setEditingTaskId(task.id)
          setEditValue(taskTail(task))
        },
        onMoveToDayNote: (t, iso) => onMoveTask(t, iso)
      })
    })
  }

  const renderTask = (
    task: VaultTask,
    extra: { isActive?: boolean; buttonRef?: React.RefObject<HTMLDivElement> | null }
  ): JSX.Element =>
    editingTaskId === task.id ? (
      <div key={task.id} className="flex items-center gap-2 rounded-md px-2 py-1">
        <span className="h-4 w-4 shrink-0 rounded border border-paper-400/70" />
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
          className="min-w-0 flex-1 rounded border border-accent/60 bg-paper-100 px-1 py-0.5 text-sm outline-none"
          spellCheck={false}
          autoComplete="off"
        />
      </div>
    ) : (
      <CalendarTaskRow
        key={task.id}
        task={task}
        isOverdue={isTaskOverdue(task, today)}
        todayIso={todayIso}
        isActive={extra.isActive}
        buttonRef={extra.buttonRef ?? null}
        onToggle={() => onToggleTask(task)}
        onOpen={() => {
          if (suppressClickRef.current) {
            suppressClickRef.current = false
            return
          }
          onOpenTask(task)
        }}
        onContextMenu={(e) => openTaskMenu(e, task)}
        onPointerDownTask={(e) => startPointerDrag(task, e)}
      />
    )

  // Reset the keyboard "active task" cursor whenever the selected day changes.
  useEffect(() => {
    setActiveTaskIndex(0)
  }, [selectedIso])

  // gt sequence (vim "go to today")
  const gPending = useRef(0)
  const gTimer = useRef<ReturnType<typeof setTimeout>>()

  const moveSelection = (deltaDays: number): void => {
    const next = addDays(selectedDate, deltaDays)
    const nextIso = toIsoDateLocal(next)
    setSelectedDate(nextIso)
    // If selection moved out of the visible month, follow it.
    if (next.getMonth() !== monthAnchor.getMonth()) {
      setMonthAnchor(toIsoDateLocal(firstOfMonth(next)))
    }
  }

  const goToMonth = (delta: number): void => {
    const next = addMonths(monthAnchor, delta)
    setMonthAnchor(toIsoDateLocal(next))
    // Keep the selection roughly in the same day-of-month if possible.
    const desiredDay = Math.min(selectedDate.getDate(), 28)
    const newSel = new Date(next.getFullYear(), next.getMonth(), desiredDay)
    setSelectedDate(toIsoDateLocal(newSel))
  }

  const goToToday = (): void => {
    setMonthAnchor(toIsoDateLocal(firstOfMonth(today)))
    setSelectedDate(todayIso)
  }

  // Local key handler. Registers in capture phase + uses
  // stopImmediatePropagation so it beats VimNav's `gg`/`G`/`hjkl`
  // sidebar bindings (same trick TasksView's list mode uses).
  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      // A modal, menu or Settings owns the keyboard while open, as in the list
      // and the board. This handler runs first (capture phase), so without it
      // Space on a button in Settings or What's New marked the day's task
      // done behind the dialog, Tab cycled the calendar's tasks instead of
      // the dialog's buttons, and in Vim mode `dd` deleted a task.
      if (isOverlayOrDialogOpen()) return
      // While the Vim hint overlay is open it owns the keyboard; yield to it. (#151)
      if (document.querySelector('[data-vim-hint-overlay]')) return
      const active = document.activeElement as HTMLElement | null
      if (active) {
        const tag = active.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable) return
      }
      // A header button reached with Tab takes its own keys.
      if (tasksToolbarOwnsKey(e)) return

      const consume = (): void => {
        e.preventDefault()
        e.stopImmediatePropagation()
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return
      // With Vim off the single-character keys stay with the page, the rule
      // every list in the app follows: arrows, Enter, Space, Tab and Escape
      // are universal, the letters (and < > [ ]) are Vim's. A stray letter
      // then never edits, deletes, moves or reschedules the task under the
      // cursor, and the hint line names nothing that is not live.
      if (!vimMode && e.key.length === 1 && e.key !== ' ') return

      // Grab & place: while a task is picked up, the grid navigation chooses a
      // target day; Enter places it (move / set-due choice), Esc cancels.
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
          setMenu({
            x: rect ? rect.left + rect.width / 2 : window.innerWidth / 2,
            y: rect ? rect.bottom : window.innerHeight / 2,
            items: dropChoiceItems(grabbedTask, selectedIso, onMoveTask, onRescheduleTask, onPlanTask)
          })
          setGrabbedTask(null)
          return
        }
        switch (e.key) {
          case 'h':
          case 'ArrowLeft':
            consume()
            moveSelection(-1)
            return
          case 'l':
          case 'ArrowRight':
            consume()
            moveSelection(1)
            return
          case 'j':
          case 'ArrowDown':
            consume()
            moveSelection(7)
            return
          case 'k':
          case 'ArrowUp':
            consume()
            moveSelection(-7)
            return
          case '[':
            consume()
            goToMonth(-1)
            return
          case ']':
            consume()
            goToMonth(1)
            return
          default:
            consume()
            return
        }
      }

      // `a` focuses the quick-add box for the selected day.
      if (e.key === 'a' && dailyNotesEnabled) {
        consume()
        requestAnimationFrame(() => addInputRef.current?.focus())
        return
      }

      // Two-key `gt` — go to today.
      if (e.key === 't' && gPending.current > 0) {
        consume()
        gPending.current = 0
        if (gTimer.current) clearTimeout(gTimer.current)
        goToToday()
        return
      }
      if (e.key === 'g') {
        consume()
        if (gPending.current > 0) {
          // gg jumps the selection to the first cell in the grid.
          gPending.current = 0
          if (gTimer.current) clearTimeout(gTimer.current)
          const first = cells[0]
          setSelectedDate(toIsoDateLocal(first))
          if (first.getMonth() !== monthAnchor.getMonth()) {
            setMonthAnchor(toIsoDateLocal(firstOfMonth(first)))
          }
          return
        }
        gPending.current = 1
        if (gTimer.current) clearTimeout(gTimer.current)
        gTimer.current = setTimeout(() => (gPending.current = 0), 600)
        return
      }
      if (e.key === 'G') {
        consume()
        const last = cells[cells.length - 1]
        setSelectedDate(toIsoDateLocal(last))
        if (last.getMonth() !== monthAnchor.getMonth()) {
          setMonthAnchor(toIsoDateLocal(firstOfMonth(last)))
        }
        return
      }

      // Task-list actions on the active task (keyboard analogs of the row's
      // drag / right-click menu).
      if (selectedTasks.length > 0) {
        if (e.key === 'Tab') {
          consume()
          const n = selectedTasks.length
          const dir = e.shiftKey ? -1 : 1
          setActiveTaskIndex((i) => (((Math.min(i, n - 1) + dir) % n) + n) % n)
          return
        }
        const active = selectedTasks[Math.min(activeTaskIndex, selectedTasks.length - 1)]
        if (active) {
          if (e.key === '>' || e.key === '<') {
            consume()
            // From the task's due date, not the selected day, which for a
            // planned task is its planned day.
            onRescheduleTask(active, nudgedDueDate(active, selectedIso, e.key === '>' ? 1 : -1))
            return
          }
          if (e.key === 'T') {
            consume()
            onRescheduleTask(active, todayIso)
            return
          }
          if (e.key === 'x' || e.key === ' ') {
            consume()
            onToggleTask(active)
            return
          }
          // The same state keys the list and the right-click menu offer, so a
          // task is not less editable because you are looking at a calendar.
          // Vim-gated, and the menu hides its key hints in step.
          if (vimMode && e.key === 'i') {
            consume()
            void startTaskFromList(active)
            return
          }
          if (vimMode && e.key === 'c') {
            consume()
            void cancelTaskFromList(active)
            return
          }
          // Any due date from the calendar `@date` opens (#991).
          if (vimMode && e.key === '@') {
            consume()
            void chooseTaskDueDate(active)
            return
          }
          // Repeat… and Remind… (#1036).
          if (vimMode && (e.key === 'r' || e.key === 'R')) {
            consume()
            void (e.key === 'r' ? chooseTaskRepeat(active) : chooseTaskRemind(active))
            return
          }
          // Plan for today (#1119). `<`, `>` and `T` still move the due date.
          if (vimMode && e.key === 'p') {
            consume()
            void planTaskForToday(active, today)
            return
          }
          if (e.key === 'e') {
            consume()
            setEditingTaskId(active.id)
            setEditValue(taskTail(active))
            return
          }
          if (e.key === 'm') {
            consume()
            setGrabbedTask(active)
            return
          }
          if (e.key === 'd') {
            consume()
            if (dPending.current) {
              dPending.current = false
              if (dTimer.current) clearTimeout(dTimer.current)
              void deleteTaskFromList(active)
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
          moveSelection(-1)
          return
        case 'l':
        case 'ArrowRight':
          consume()
          moveSelection(1)
          return
        case 'j':
        case 'ArrowDown':
          consume()
          moveSelection(7)
          return
        case 'k':
        case 'ArrowUp':
          consume()
          moveSelection(-7)
          return
        case '[':
          consume()
          goToMonth(-1)
          return
        case ']':
          consume()
          goToMonth(1)
          return
        case 'Enter':
          consume()
          if (selectedTasks.length > 0) {
            onOpenTask(selectedTasks[Math.min(activeTaskIndex, selectedTasks.length - 1)])
          }
          return
        default:
          return
      }
    }
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
    // We deliberately re-bind on every relevant change so the closure
    // sees the latest selection / month / cells.
  }, [
    cells,
    monthAnchor,
    selectedDate,
    selectedIso,
    selectedTasks,
    activeTaskIndex,
    grabbedTask,
    todayIso,
    dailyNotesEnabled,
    onOpenTask,
    onToggleTask,
    onRescheduleTask,
    onMoveTask,
    onPlanTask,
    deleteTaskFromList,
    vimMode,
    today
  ])

  const focusedTaskRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    focusedTaskRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selectedIso, activeIdx])

  return (
    <div
      ref={rootRef}
      data-tasks-calendar-moving={grabbedTask ? 'true' : undefined}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div
        data-tasks-toolbar
        className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 whitespace-nowrap px-3 pt-3"
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => goToMonth(-1)}
            title="Previous month ([)"
            className="flex h-7 w-7 items-center justify-center rounded-md text-current/60 hover:bg-paper-200/80 hover:text-current/90"
          >
            <ChevronLeftIcon width={14} height={14} />
          </button>
          <button
            type="button"
            onClick={() => goToMonth(1)}
            title="Next month (])"
            className="flex h-7 w-7 items-center justify-center rounded-md text-current/60 hover:bg-paper-200/80 hover:text-current/90"
          >
            <ChevronRightIcon width={14} height={14} />
          </button>
          <button
            type="button"
            onClick={goToToday}
            title="Today (gt)"
            className="ml-1 rounded-md px-2 py-0.5 text-xs text-current/70 hover:bg-paper-200/80 hover:text-current/90"
          >
            Today
          </button>
        </div>
        <div className="text-sm font-semibold text-current/85">
          {formatMonthLabel(monthAnchor)}
        </div>
        {/* The keys sit behind Keys; only the grab mode, a state rather
            than a hint, still says how to finish what it started. */}
        <div className="flex items-center gap-3 text-xs text-current/60">
          {grabbedTask ? (
            <span className="text-current/40">
              {`Moving “${grabbedTask.content || 'task'}”: h/j/k/l pick a day · Enter place · Esc cancel`}
            </span>
          ) : (
            <>
              <TasksViewOptions hidden={hiddenEmpty} />
              <TasksKeysButton view="calendar" />
            </>
          )}
        </div>
      </div>

      <div className="grid shrink-0 grid-cols-7 px-3 pt-2 text-2xs uppercase tracking-wide text-current/40">
        {dayLabels.map((d) => (
          <div key={d} className="px-1 py-1 text-center">
            {d}
          </div>
        ))}
      </div>

      <div className="grid shrink-0 grid-cols-7 gap-px bg-paper-300/45 px-3 pb-3">
        {cells.map((cell) => {
          const cellIso = toIsoDateLocal(cell)
          const cellTasks = buckets.get(cellIso) ?? []
          const isOtherMonth = cell.getMonth() !== monthAnchor.getMonth()
          const isToday = cellIso === todayIso
          const isSelected = cellIso === selectedIso
          const isDragOver = dragOverIso === cellIso
          return (
            <button
              type="button"
              key={cellIso}
              data-cal-day={cellIso}
              onClick={() => {
                setSelectedDate(cellIso)
                if (isOtherMonth) setMonthAnchor(toIsoDateLocal(firstOfMonth(cell)))
              }}
              className={[
                'flex h-16 flex-col items-stretch gap-1 px-1.5 py-1 text-left text-xs transition-colors',
                isOtherMonth ? 'bg-paper-100/40 text-current/35' : 'bg-paper-100/85 text-current/80',
                isDragOver
                  ? 'bg-accent/10 ring-2 ring-inset ring-accent/80'
                  : isSelected
                    ? 'ring-2 ring-inset ring-accent/60'
                    : isToday
                      ? 'ring-1 ring-inset ring-accent/40'
                      : 'hover:bg-paper-200/60'
              ].join(' ')}
            >
              <div className="flex items-center justify-between">
                <span className={isToday ? 'font-semibold text-accent' : ''}>
                  {cell.getDate()}
                </span>
                {cellTasks.length > 0 && (
                  <span className="rounded bg-paper-300/60 px-1 text-2xs text-current/60">
                    {cellTasks.length}
                  </span>
                )}
              </div>
              {cellTasks.length > 0 && (
                <div className="mt-auto flex flex-wrap gap-0.5">
                  {cellTasks.slice(0, 6).map((task) => (
                    <span
                      key={task.id}
                      className={[
                        'h-1.5 w-1.5 rounded-full',
                        isTaskOverdue(task, today)
                          ? 'bg-rose-400/80'
                          : task.priority === 'high'
                            ? 'bg-rose-300/80'
                            : task.priority === 'med'
                              ? 'bg-amber-300/80'
                              : task.priority === 'low'
                                ? 'bg-sky-300/80'
                                : 'bg-paper-400/80'
                      ].join(' ')}
                    />
                  ))}
                  {cellTasks.length > 6 && (
                    <span className="text-2xs text-current/50">+{cellTasks.length - 6}</span>
                  )}
                </div>
              )}
            </button>
          )
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto border-t border-paper-300/45 px-3 py-3">
        <div className="mb-2 flex items-baseline gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-current/60">
            {selectedIso === todayIso
              ? 'Today'
              : selectedDate.toLocaleDateString(undefined, {
                  weekday: 'long',
                  month: 'short',
                  day: 'numeric'
                })}
          </h2>
          <span className="text-xs text-current/40">
            {selectedTasks.length} task{selectedTasks.length === 1 ? '' : 's'}
          </span>
        </div>
        {dailyNotesEnabled && (
          <form
            className="mb-2 flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              const value = addValue.trim()
              if (!value) return
              void onAddTask(selectedIso, value)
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
                  else e.currentTarget.blur()
                }
              }}
              placeholder={`Add a task for ${selectedIso === todayIso ? 'today' : addLabel}…`}
              className="min-w-0 flex-1 rounded-md border border-paper-300/60 bg-paper-200/50 px-2 py-1 text-sm outline-none placeholder:text-current/40 focus:border-accent/60"
              spellCheck={false}
              autoComplete="off"
            />
            <button
              type="submit"
              disabled={!addValue.trim()}
              className="shrink-0 rounded-md bg-accent/90 px-2.5 py-1 text-xs font-medium text-white transition-opacity hover:bg-accent disabled:opacity-40"
            >
              Add
            </button>
          </form>
        )}
        {selectedTasks.length === 0 ? (
          <div
            data-calendar-day-empty
            className="rounded-md border border-dashed border-paper-300/60 px-3 py-4 text-center text-xs text-current/50"
          >
            {filtering ? (
              'Nothing on this day matches the filter.'
            ) : dailyNotesEnabled ? (
              'Nothing scheduled for this day yet.'
            ) : (
              <>
                Nothing scheduled. Add{' '}
                <code className="rounded bg-paper-300/60 px-1">due:{selectedIso}</code> to a task to
                see it here.
              </>
            )}
          </div>
        ) : (
          <div className="space-y-1">
            {selectedTasks.map((task, i) =>
              renderTask(task, {
                isActive: keyCursor && i === activeIdx,
                buttonRef: i === activeIdx ? focusedTaskRef : null
              })
            )}
          </div>
        )}

        {unscheduled.length > 0 && (
          <details className="mt-4">
            <summary className="cursor-pointer text-xs text-current/50 hover:text-current/80">
              {unscheduled.length} task{unscheduled.length === 1 ? '' : 's'} without a date
            </summary>
            <div className="mt-2 space-y-1">
              {unscheduled.map((task) => renderTask(task, {}))}
            </div>
          </details>
        )}
      </div>

      {ghost && (
        <div
          className="pointer-events-none fixed z-[70] max-w-[220px] truncate rounded-md border border-accent/50 bg-paper-100 px-2 py-1 text-sm text-ink-900 shadow-float"
          style={{ left: ghost.x + 12, top: ghost.y + 12 }}
        >
          {ghost.label}
        </div>
      )}

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />
      )}
    </div>
  )
}

/** "Move into that day's note", "just set the due date" or "plan for that
 *  day" (the deadline left alone, #1119): the menu shown after dropping a task
 *  on a calendar day. */
function dropChoiceItems(
  task: VaultTask,
  dateIso: string,
  onMoveTask: (task: VaultTask, dateIso: string) => void,
  onRescheduleTask: (task: VaultTask, dueIso: string) => void,
  onPlanTask: (task: VaultTask, dateIso: string) => void
): ContextMenuItem[] {
  const label = parseIsoLocal(dateIso).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric'
  })
  return [
    { label: `Move into ${label}'s note`, onSelect: () => onMoveTask(task, dateIso) },
    { label: `Just set due: ${label}`, onSelect: () => onRescheduleTask(task, dateIso) },
    {
      label: `Plan for ${label}`,
      disabled: !canPlanTask(task),
      onSelect: () => onPlanTask(task, dateIso)
    }
  ]
}

interface RowProps {
  task: VaultTask
  isOverdue: boolean
  todayIso: string
  isActive?: boolean
  buttonRef?: React.RefObject<HTMLDivElement> | null
  onToggle: () => void
  onOpen: () => void
  onContextMenu?: (e: React.MouseEvent) => void
  onPointerDownTask?: (e: React.PointerEvent) => void
}

function CalendarTaskRow({
  task,
  isOverdue,
  todayIso,
  isActive,
  buttonRef,
  onToggle,
  onOpen,
  onContextMenu,
  onPointerDownTask
}: RowProps): JSX.Element {
  return (
    // Pointer-based drag (see TasksCalendar) instead of native HTML5 DnD.
    // role/tabIndex/onKeyDown keep it keyboard-accessible.
    <div
      role="button"
      tabIndex={0}
      ref={buttonRef ?? undefined}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
      onPointerDown={onPointerDownTask}
      onContextMenu={onContextMenu}
      title="Drag to a day to reschedule · right-click for actions"
      className={[
        'flex w-full cursor-grab select-none items-center gap-2 rounded-md border-l-2 px-2 py-1 text-left text-sm active:cursor-grabbing',
        isOverdue ? 'border-rose-500/70' : 'border-transparent',
        isActive ? 'bg-accent/10 ring-1 ring-inset ring-accent/40' : 'hover:bg-paper-200/60'
      ].join(' ')}
    >
      <span
        role="checkbox"
        aria-checked={task.checked}
        onClick={(e) => {
          e.stopPropagation()
          onToggle()
        }}
        className={[
          'flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded transition-colors',
          task.checked
            ? 'border border-accent bg-accent text-white'
            : 'border border-paper-400/70 hover:bg-paper-200/80'
        ].join(' ')}
      >
        {task.checked && (
          <svg
            viewBox="0 0 24 24"
            width="11"
            height="11"
            fill="none"
            stroke="currentColor"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m5 12 5 5L20 7" />
          </svg>
        )}
      </span>
      <span
        className={[
          'min-w-0 flex-1 truncate',
          task.checked ? 'text-current/50 line-through' : ''
        ].join(' ')}
      >
        {task.content ? (
          <InlineMarkdown text={task.content} interactiveLinks={false} />
        ) : (
          '(empty task)'
        )}
      </span>
      <span className="shrink-0 truncate text-xs text-current/45">{task.noteTitle}</span>
      <CloudTaskConflictIndicator path={task.sourcePath} />
      {/* The row is already under its day, so the plan is a mark alone and
          only a deadline on another day spells its date. */}
      <span className="contents text-xs">
        <TaskPlanBadge task={task} compact />
        <TaskDeadlineFlag task={task} todayIso={todayIso} />
      </span>
      {task.priority && (
        <span
          className={[
            'shrink-0 text-xs font-medium',
            task.priority === 'high'
              ? 'text-rose-400'
              : task.priority === 'med'
                ? 'text-amber-400'
                : 'text-sky-400'
          ].join(' ')}
        >
          !{task.priority}
        </span>
      )}
    </div>
  )
}
