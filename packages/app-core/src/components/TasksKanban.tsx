import {
  boardDropMutations,
  dropMutationsFor,
  laneDropMutationsFor,
  type BoardCell
} from '../lib/task-column-mutations'
/**
 * Kanban view for the Tasks tab.
 *
 * Columns are driven by the user's `kanbanGroupBy` choice:
 *   - 'status'  — Today / Upcoming / Waiting / Done   (mirrors list groups)
 *   - 'priority' — High / Med / Low / None
 *   - 'folder'  one column per note folder (read-only); with a folder
 *                root set, the children of that folder (#730)
 *
 * Drag-and-drop:
 *   - Status: drop changes `[ ]`/`[x]`, `@waiting`, and due-date tokens
 *             on the source line. Dropping on Today sets `due:` to
 *             today; Upcoming preserves a future due date or sets
 *             tomorrow; Waiting sets `@waiting`; Done checks the box.
 *   - Priority: drop replaces / inserts / removes the `!high|!med|!low`
 *               token on the source line.
 *   - Folder: DnD is disabled — moving a task between folders means
 *             moving its source note, which carries other content
 *             with it. Cards still click to open and Space/x still
 *             toggle in place.
 *
 * Vim navigation:
 *   h/l: move between columns
 *   j/k: move between cards within the active column; k above the first
 *        card reaches the column's header (the arrows too, in either mode)
 *   Enter: open the card's source note; on a header, rename the column
 *   Space / x: toggle the checkbox on the focused card
 *   Tab / Shift+Tab: step through the focused card's subtasks (#1028),
 *        so Space / x / Enter / i / c / @ act on that subtask; Escape or
 *        any card move returns to the card. Universal, like the calendar's
 *        Tab through a day, since it is not a letter.
 *   W: set the focused column's WIP limit (#1025)
 *   m, or Shift+F10 in either mode: the card's or the header's menu
 *
 * Subtasks: a task's indented subtasks fold into its card (listed under the
 * title, checkable, with a progress bar) instead of standing as cards of
 * their own; see `lib/kanban-subtasks.ts`.
 *
 * Swimlanes (#1027): the View menu (or `S`, or `:lanes`) splits the board
 * into horizontal lanes by a second field, each lane a row across the same
 * columns. A drop on another lane writes that lane's field and nothing else
 * (`boardDropMutations`); folder lanes are read-only. In lane mode j/k walk
 * the column header, each lane's header and its cell; `{` / `}` hop lane to
 * lane; Shift+J/K move the card a lane down or up; `za` folds the lane, `zM` /
 * `zR` fold or open them all; Enter (or Space with Vim off) on a lane header
 * folds it. WIP limits still count the whole column.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { NoteFolder } from '@shared/ipc'
import {
  resolveFolderPath,
  systemFolderForDirName,
  type SystemFolderPaths
} from '@shared/system-folder-paths'
import { resolveSystemFolderLabels, type SystemFolderLabels } from '../lib/system-folder-labels'
import { promptApp } from '../lib/prompt-requests'
import type { VaultTask } from '@shared/tasks'
import { setFirstTag, withFirstTag } from '@shared/tasklists'
import { groupTasks, isOverdue as isTaskOverdue, toIsoDateLocal } from '@shared/tasks'
import {
  MAX_KANBAN_WIP_LIMIT,
  kanbanCollapsedLanesKey,
  normalizeKanbanFolderRoot,
  useStore,
  type KanbanCardSort,
  type KanbanGroupBy,
  type KanbanLaneBy,
  type TaskMutation
} from '../store'
import type { NoteTagsByPath } from '../lib/tasks-filter'
import { isEmptyTask } from '../lib/empty-tasks'
import {
  cardsMatchingFilter,
  foldSubtasks,
  nextSubtaskFocus,
  progressPercent,
  subtaskProgress,
  type CardSubtask
} from '../lib/kanban-subtasks'
import { rollupLabel, type TaskRollup } from '../lib/task-rollup'
import {
  activeLaneBy,
  clampLaneCursor,
  laneCursorStep,
  laneFieldLabel,
  laneJump,
  laneOptions,
  nextLaneBy,
  type LaneCursor,
  type LaneShape
} from '../lib/kanban-lanes'
import { useToastStore } from '../lib/toast'
import { isOverlayOrDialogOpen } from '../lib/overlay-open'
import { isKeyboardContextMenuKey, keyboardMenuPosition } from '../lib/keyboard-context-menu'
import { listViewBindingMatches } from '../lib/list-view-keys'
import {
  kanbanColumnColorCss,
  kanbanColumnColorLabel,
  kanbanColumnColorVar,
  type KanbanColumnColor
} from '../lib/kanban-column-colors'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { columnColorMenuItems } from './ColumnColorMenu'
import { buildTaskMenuItems, chooseTaskDueDate, planTaskForToday } from '../lib/task-context-menu'
import { chooseTaskRemind, chooseTaskRepeat } from '../lib/task-recurrence-pickers'
import {
  AlertTriangleIcon,
  ArrowUpRightIcon,
  ChevronRightIcon,
  FlagIcon,
  PencilIcon
} from './icons'
import { TasksKeysButton, TasksViewOptions, tasksToolbarOwnsKey } from './TasksToolbar'
import { InlineMarkdown } from '../lib/inline-markdown'
import { CloudTaskConflictIndicator } from './CloudTaskConflictIndicator'
import { TaskStateBox } from './TaskStateBox'
import { isImeComposing } from '../lib/ime'
import { useKeyboardCursor } from '../lib/keyboard-cursor'
import { createDragAutoScroller } from '../lib/drag-autoscroll'
import {
  getSequenceTokens,
  sequenceTokenFromEvent,
  type KeymapOverrides
} from '../lib/keymaps'
import {
  SCHEDULING_FIELDS,
  TaskPlanBadge,
  TaskRecurrenceBadges,
  shortTaskDay
} from './TaskRecurrenceBadges'
import { PLANNED_DAY_FIELD, deadlineApartFromDay, taskDeadline } from '@shared/task-planning'

interface Props {
  tasks: VaultTask[]
  /** The Tasks header's filter query. Narrows the cards on the board; the
   *  column set, group-by options, and card-order persistence keep working
   *  from the full task list. (#583) */
  filter?: string
  /** Each note's tags, so the filter finds a file task by a tag in its body,
   *  as the list and calendar do (#1008). */
  noteTags?: NoteTagsByPath | null
  today: Date
  onOpenTask: (task: VaultTask) => void
  onToggleTask: (task: VaultTask) => void
  /** Filled while the board is mounted, for the Tasks ex line's `:wip` and
   *  `:color`. */
  controlRef?: React.MutableRefObject<KanbanControl | null>
  /** Told how many cards the board shows, and how many it would show with no
   *  filter, for the Tasks header's count. The board alone knows: a forwarded
   *  or cancelled task has no column, and a subtask rides in its card. */
  onCountChange?: (count: BoardCount) => void
}

/** What the board shows: cards on it now, and cards with no filter. */
export interface BoardCount {
  shown: number
  total: number
}

function cardsOn(columns: readonly { tasks: readonly unknown[] }[]): number {
  return columns.reduce((sum, column) => sum + column.tasks.length, 0)
}

/** What the Tasks view's ex line asks of the board, which alone knows the
 *  column under its cursor. */
export interface KanbanControl {
  /** Set or clear the focused column's WIP limit (#1025). Returns that
   *  column's label, or null on a board with no columns. */
  setFocusedColumnWipLimit: (limit: number | null) => string | null
  /** Set or clear the focused column's colour (#1037), the same way. */
  setFocusedColumnColor: (color: KanbanColumnColor | null) => string | null
}

// Sentinel column id for the "No status" bucket on the custom-status board.
// Starts with `_`, which the status-id grammar (`[\p{L}\d]…`) forbids, so it can
// never collide with a real `@status:<id>`. (#354)
export const NO_VALUE_COLUMN_ID = '__none__'

// Stable auto-assigned accent per field-value column, so a discovery-first board
// still reads as distinct columns with zero color config. The No-value column is
// intentionally neutral (null).
const COLUMN_ACCENTS = ['#e0a34a', '#57a55a', '#4a9ec0', '#b57edc', '#d9788f', '#7f8c9a', '#c4a63a']
function columnAccent(id: string): string | null {
  if (id === NO_VALUE_COLUMN_ID) return null
  let hash = 0
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0
  return COLUMN_ACCENTS[hash % COLUMN_ACCENTS.length]
}

export { dropMutationsFor } from '../lib/task-column-mutations'

const NO_SUBTASKS: readonly CardSubtask[] = []
const NO_LANE_IDS: readonly string[] = []

/** The dot beside a lane's label: the card chips' priority colours, a field
 *  value's column colour or accent, none for tags and folders. */
function laneDotOf(
  laneBy: KanbanLaneBy,
  laneId: string,
  columnColors: Record<string, KanbanColumnColor>
): { className?: string; color?: string } | null {
  if (laneBy === 'priority') {
    if (laneId === 'high') return { className: 'bg-rose-400' }
    if (laneId === 'med') return { className: 'bg-amber-400' }
    if (laneId === 'low') return { className: 'bg-sky-400' }
    return null
  }
  if (laneBy.startsWith('field:')) {
    const chosen = laneId === NO_VALUE_COLUMN_ID ? undefined : columnColors[`${laneBy}:${laneId}`]
    const color = chosen ? kanbanColumnColorCss(chosen) : columnAccent(laneId)
    return color ? { color } : null
  }
  return null
}

export interface Column {
  id: string
  label: string
  /** Optional secondary label (e.g. count, overdue badge). */
  badge?: { kind: 'overdue' | 'count'; value: number }
  tasks: VaultTask[]
}

/** Column id of the Status board's started-work bucket. */
export const IN_PROGRESS_COLUMN_ID = 'in-progress'

/** Due date first (cards without one last), then the note and the task's place
 *  in it, so cards on the same day keep a stable, file-like order. Columns
 *  are built in this order, and with cards ordered by due date (#889) every
 *  column stays in it. */
export function compareCardsByDue(a: VaultTask, b: VaultTask): number {
  const ad = a.due ?? '9999-12-31'
  const bd = b.due ?? '9999-12-31'
  if (ad !== bd) return ad < bd ? -1 : 1
  if (a.sourcePath !== b.sourcePath) return a.sourcePath < b.sourcePath ? -1 : 1
  return a.taskIndex - b.taskIndex
}

export function statusColumns(tasks: VaultTask[], today: Date): Column[] {
  const groups = groupTasks(tasks, today)
  // `[/]` is an open task everywhere else: it keeps its place in Today, on the
  // calendar and in the rollups (#512). A board is about flow, though, so
  // started work gets its own column between the to-do buckets and Done, and
  // a glance shows how much is in flight (#677). `@waiting` still wins: a
  // blocked card reads as blocked and comes back here when the wait clears.
  const inProgress = [...groups.today, ...groups.upcoming, ...groups.undated].filter((t) => t.inProgress)
  const today_ = groups.today.filter((t) => !t.inProgress)
  const upcoming = groups.upcoming.filter((t) => !t.inProgress)
  const undated = groups.undated.filter((t) => !t.inProgress)
  const overdueBadge = (list: VaultTask[]): Column['badge'] => {
    const value = list.filter((t) => isTaskOverdue(t, today)).length
    return value > 0 ? { kind: 'overdue', value } : undefined
  }
  return [
    { id: 'today', label: 'Today', tasks: today_, badge: overdueBadge(today_) },
    { id: 'upcoming', label: 'Upcoming', tasks: upcoming },
    // Open work with no date (#990); dropping a card here clears its `due:`.
    { id: 'undated', label: 'No due date', tasks: undated },
    {
      id: IN_PROGRESS_COLUMN_ID,
      label: 'In progress',
      tasks: inProgress,
      badge: overdueBadge(inProgress)
    },
    { id: 'waiting', label: 'Waiting', tasks: groups.waiting },
    { id: 'done', label: 'Done', tasks: groups.done }
  ]
}

/** A saved Status-board column order predates the In progress column for
 *  anyone who reordered that board before 2.38. `arrangeColumns` would park an
 *  unlisted column after the saved ones, i.e. after Done, so a built column
 *  missing from the saved order is slotted right after the built neighbour
 *  that precedes it instead. Field boards keep the append rule: there a new
 *  value really is new. */
export function completeStatusOrder(saved: string[], builtIds: string[]): string[] {
  if (saved.length === 0) return saved
  const result = saved.filter((id) => builtIds.includes(id))
  for (let i = 0; i < builtIds.length; i += 1) {
    const id = builtIds[i]
    if (result.includes(id)) continue
    let at = 0
    for (let j = i - 1; j >= 0; j -= 1) {
      const prevAt = result.indexOf(builtIds[j])
      if (prevAt >= 0) {
        at = prevAt + 1
        break
      }
    }
    result.splice(at, 0, id)
  }
  return result
}

/** A board shows work that is still live. Besides done cards, the two other
 *  closed states stay off it: a `[>]` forwarded record is the trail a task left
 *  behind when it moved to another note (its live copy is the card), and a
 *  `[-]` cancelled task was abandoned on purpose. The Status board drops both
 *  through `groupTasks`; the field boards skip them explicitly; these two
 *  boards only skipped done cards, so a task forwarded across three notes read
 *  as three cards (#786). */
function isBoardCard(task: VaultTask): boolean {
  return !task.checked && !task.forwarded && !task.cancelled
}

export function priorityColumns(tasks: VaultTask[]): Column[] {
  const high: VaultTask[] = []
  const med: VaultTask[] = []
  const low: VaultTask[] = []
  const none: VaultTask[] = []
  for (const task of tasks) {
    if (!isBoardCard(task)) continue
    if (task.priority === 'high') high.push(task)
    else if (task.priority === 'med') med.push(task)
    else if (task.priority === 'low') low.push(task)
    else none.push(task)
  }
  // Within each column, surface overdue/today first, then by due date.
  high.sort(compareCardsByDue)
  med.sort(compareCardsByDue)
  low.sort(compareCardsByDue)
  none.sort(compareCardsByDue)
  return [
    { id: 'high', label: 'High', tasks: high },
    { id: 'med', label: 'Medium', tasks: med },
    { id: 'low', label: 'Low', tasks: low },
    { id: 'none', label: 'No priority', tasks: none }
  ]
}

const FOLDER_ORDER: NoteFolder[] = ['inbox', 'quick', 'archive', 'trash']

/** What the folder board needs to know about the vault to place a note. */
export interface FolderBoardLayout {
  /** vault.json `systemFolderPaths`: the on-disk names of the system folders. */
  systemFolderPaths?: SystemFolderPaths | null
  /** Display names for the system folders (Settings, Sidebar). */
  systemFolderLabels?: SystemFolderLabels | null
  /** `kanbanFolderRoot`: group by the children of this folder; '' = each
   *  note's own folder. Relative to the notes area, posix, no slashes at
   *  the ends. */
  folderRoot: string
}

export const FOLDER_OTHER_LABEL = 'Other folders'

/**
 * Where a task's note lives, split into the system folder that owns it and
 * the directory path under that folder ('' at its root). A note in the
 * primary area of a root-mode vault has no system-folder prefix in its
 * path, so the first segment is classified by name rather than assumed:
 * `Projects/alpha/x.md` with noteFolder inbox is at `Projects/alpha` under
 * the inbox, while `01 - Entry/Projects/x.md` in a vault whose inbox is
 * remapped to `01 - Entry` strips that prefix first.
 */
export function noteLocationOf(
  task: Pick<VaultTask, 'sourcePath' | 'noteFolder'>,
  systemFolderPaths?: SystemFolderPaths | null
): { folder: NoteFolder; dir: string; prefix: string } {
  const segments = task.sourcePath.split('/')
  segments.pop()
  const first = segments[0]
  const owner = first ? systemFolderForDirName(first, systemFolderPaths) : null
  if (owner && owner === task.noteFolder) {
    return { folder: task.noteFolder, dir: segments.slice(1).join('/'), prefix: first }
  }
  return { folder: task.noteFolder, dir: segments.join('/'), prefix: '' }
}

function folderColumnLabel(
  folder: NoteFolder,
  dir: string,
  labels: Record<string, string>
): string {
  if (!dir) return labels[folder]
  return folder === 'inbox' ? dir : `${labels[folder]} / ${dir}`
}

export function folderColumns(
  tasks: VaultTask[],
  showArchived: boolean,
  layout: FolderBoardLayout
): Column[] {
  return folderGroups(
    tasks.filter(
      (task) => isBoardCard(task) && (task.noteFolder !== 'archive' || showArchived)
    ),
    layout
  )
}

interface FolderPlace {
  id: string
  label: string
  folder: NoteFolder
  dir: string
}

/** The folder group a task's note belongs to, or null for the trailing Other
 *  folders group (a folder root is set and the note is outside it). */
function folderPlacement(
  task: VaultTask,
  layout: FolderBoardLayout,
  labels: Record<string, string>
): FolderPlace | null {
  const root = normalizeKanbanFolderRoot(layout.folderRoot)
  const location = noteLocationOf(task, layout.systemFolderPaths)
  const vaultDir = [location.prefix, location.dir].filter(Boolean).join('/')
  if (!root) {
    // Each note's own folder: the system folder's root as its label, a
    // subfolder as its path.
    const id = vaultDir || resolveFolderPath(location.folder, layout.systemFolderPaths)
    return {
      id,
      label: folderColumnLabel(location.folder, location.dir, labels),
      folder: location.folder,
      dir: location.dir
    }
  }
  // A root narrows the board to the primary area: the root's direct
  // children are the columns, deeper notes roll up to their child, notes
  // in the root itself get the root's column, and everything else (other
  // system folders, folders beside the root) shares one trailing column.
  if (location.folder !== 'inbox') return null
  const rootLower = root.toLowerCase()
  const dirLower = location.dir.toLowerCase()
  if (dirLower === rootLower) {
    const id = [location.prefix, location.dir].filter(Boolean).join('/')
    return { id, label: location.dir.split('/').pop() ?? location.dir, folder: 'inbox', dir: location.dir }
  }
  if (dirLower.startsWith(rootLower + '/')) {
    const child = location.dir.slice(root.length + 1).split('/')[0]
    const childDir = `${location.dir.slice(0, root.length)}/${child}`
    const id = [location.prefix, childDir].filter(Boolean).join('/')
    return { id, label: child, folder: 'inbox', dir: childDir }
  }
  return null
}

/** Group tasks by their notes' folders, in the folder board's order: system
 *  folder order first, a folder's root before its subfolders, subfolders
 *  alphabetically, Other folders last. Every task is placed; which tasks
 *  belong on a board is the caller's choice (columns leave closed work out,
 *  folder lanes split whatever the columns hold, #1027). */
export function folderGroups(tasks: VaultTask[], layout: FolderBoardLayout): Column[] {
  const labels = resolveSystemFolderLabels(layout.systemFolderLabels)
  const byId = new Map<string, { label: string; folder: NoteFolder; dir: string; tasks: VaultTask[] }>()
  const other: VaultTask[] = []
  for (const task of tasks) {
    const place = folderPlacement(task, layout, labels)
    if (!place) {
      other.push(task)
      continue
    }
    const entry = byId.get(place.id)
    if (entry) entry.tasks.push(task)
    else byId.set(place.id, { label: place.label, folder: place.folder, dir: place.dir, tasks: [task] })
  }

  const folderRank = (folder: NoteFolder): number => FOLDER_ORDER.indexOf(folder)
  const columns: Column[] = [...byId.entries()]
    .sort(([, a], [, b]) => {
      // System folder order first, a folder's root before its subfolders,
      // then subfolders alphabetically.
      if (a.folder !== b.folder) return folderRank(a.folder) - folderRank(b.folder)
      if (!a.dir !== !b.dir) return a.dir ? 1 : -1
      return a.dir.localeCompare(b.dir, undefined, { sensitivity: 'base', numeric: true })
    })
    .map(([id, entry]) => ({ id, label: entry.label, tasks: entry.tasks.sort(compareCardsByDue) }))
  if (other.length > 0) {
    columns.push({
      id: NO_VALUE_COLUMN_ID,
      label: FOLDER_OTHER_LABEL,
      tasks: other.sort(compareCardsByDue)
    })
  }
  return columns
}

/** Title-case a field value for its default column label; users can still
 *  override status column titles via `[kanban_column_titles]`. */
function prettifyFieldValue(id: string): string {
  const words = id.replace(/[_/-]+/g, ' ').trim()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : id
}

/** The `field:<key>` part of a group-by, or null for the static boards. */
function fieldKeyOf(groupBy: KanbanGroupBy): string | null {
  return groupBy.startsWith('field:') ? groupBy.slice('field:'.length) : null
}

/** Columns for a free-form `@<key>:<value>` field board. Configured values come
 *  first in order, then any value found on tasks but not configured (sorted, so
 *  nothing is hidden), then a trailing "No <key>" column. Completed and
 *  forwarded tasks are left off, matching the priority/folder boards. (#354)
 *
 *  One exception (#949): a task note whose value names a configured column
 *  stays in it, done or cancelled. A task note's `status:` is its one state,
 *  so `status: done` both closes it and names its column, and a `done` column
 *  someone listed in `kanban_statuses` is a request to see that work. Only a
 *  configured column counts: a discovered one would turn every finished note in
 *  the vault into a column. Checkbox tasks keep the live-work rule, because
 *  their box and their `@status:` are separate, and a status they inherit from
 *  the note's frontmatter would pull every checked subtask into that column. */
export function fieldColumns(tasks: VaultTask[], fieldKey: string, order: string[]): Column[] {
  const byValue = new Map<string, VaultTask[]>()
  const noValue: VaultTask[] = []
  const configured = new Set(order)
  for (const task of tasks) {
    const value = task.fields?.[fieldKey]
    if (!isBoardCard(task) && !(task.kind === 'file' && value && configured.has(value))) continue
    if (value) {
      const list = byValue.get(value)
      if (list) list.push(task)
      else byValue.set(value, [task])
    } else {
      noValue.push(task)
    }
  }

  const ordered: string[] = []
  const seen = new Set<string>()
  for (const id of order) {
    if (!seen.has(id)) {
      seen.add(id)
      ordered.push(id)
    }
  }
  // Discovery-first: values used on tasks but not in the config still appear,
  // sorted for a stable order, so a freshly-tagged value shows up immediately.
  for (const id of [...byValue.keys()].sort()) {
    if (!seen.has(id)) {
      seen.add(id)
      ordered.push(id)
    }
  }

  const columns: Column[] = ordered.map((id) => ({
    id,
    label: prettifyFieldValue(id),
    tasks: (byValue.get(id) ?? []).sort(compareCardsByDue)
  }))
  columns.push({
    id: NO_VALUE_COLUMN_ID,
    label: `No ${fieldKey}`,
    tasks: noValue.sort(compareCardsByDue)
  })
  return columns
}

function buildColumns(
  groupBy: KanbanGroupBy,
  tasks: VaultTask[],
  today: Date,
  statuses: string[],
  showArchived: boolean,
  folderLayout: FolderBoardLayout
): Column[] {
  if (groupBy === 'priority') return priorityColumns(tasks)
  if (groupBy === 'folder') return folderColumns(tasks, showArchived, folderLayout)
  const fieldKey = fieldKeyOf(groupBy)
  if (fieldKey) {
    // The status field keeps its friendly `kanban_statuses` order; other fields
    // use discovery order.
    return fieldColumns(tasks, fieldKey, fieldKey === 'status' ? statuses : [])
  }
  return statusColumns(tasks, today)
}

/** A swimlane (#1027) before it holds cards: its id is what a drop on it
 *  writes (a priority, a tag, a field value, a folder), its label what its
 *  header reads. */
export interface LaneDef {
  id: string
  label: string
}

/** A swimlane: a row across the board's columns, each cell the column's cards
 *  that carry the lane's value, in the column's own order. */
export interface Lane extends LaneDef {
  columns: Column[]
  /** Cards in the lane, across every column. */
  count: number
}

const PRIORITY_LANES: readonly LaneDef[] = [
  { id: 'high', label: 'High' },
  { id: 'med', label: 'Medium' },
  { id: 'low', label: 'Low' },
  { id: 'none', label: 'No priority' }
]

/**
 * The lanes a board splits into and the lane each card belongs to, ordered
 * the way the same field orders columns: priority High to No priority, a
 * field's configured values then the ones found on tasks, folders by the
 * folder board's order, tags sorted. The No <value> lane comes last. A card
 * sits in exactly one lane: a tagged card in the lane of its first tag.
 *
 * Built from every card on the board, before the filter and the empty-task
 * hiding narrow it, so a lane stays put while a query hides its cards, as a
 * column does. Priority lanes and the No tag / No <field> lane always show,
 * empty or not, since they are where a drop clears or sets the field.
 */
export function laneDefsFor(
  laneBy: KanbanLaneBy,
  cards: readonly VaultTask[],
  { statuses, folderLayout }: { statuses: string[]; folderLayout: FolderBoardLayout }
): { defs: LaneDef[]; laneOf: (task: VaultTask) => string } {
  if (laneBy === 'priority') {
    return { defs: [...PRIORITY_LANES], laneOf: (task) => task.priority ?? 'none' }
  }
  if (laneBy === 'tag') {
    const tags = new Set<string>()
    for (const card of cards) if (card.tags?.[0]) tags.add(card.tags[0])
    const defs: LaneDef[] = [...tags].sort().map((tag) => ({ id: tag, label: `#${tag}` }))
    defs.push({ id: NO_VALUE_COLUMN_ID, label: 'No tag' })
    return { defs, laneOf: (task) => task.tags?.[0] ?? NO_VALUE_COLUMN_ID }
  }
  if (laneBy === 'folder') {
    const defs = folderGroups([...cards], folderLayout).map(({ id, label }) => ({ id, label }))
    const labels = resolveSystemFolderLabels(folderLayout.systemFolderLabels)
    return {
      defs,
      laneOf: (task) => folderPlacement(task, folderLayout, labels)?.id ?? NO_VALUE_COLUMN_ID
    }
  }
  const fieldKey = laneBy.startsWith('field:') ? laneBy.slice('field:'.length) : null
  if (!fieldKey) return { defs: [], laneOf: () => NO_VALUE_COLUMN_ID }
  // The field board's column order (fieldColumns): configured values, then
  // the ones found on tasks, sorted.
  const ids: string[] = []
  for (const id of fieldKey === 'status' ? statuses : []) if (!ids.includes(id)) ids.push(id)
  const found = new Set<string>()
  for (const card of cards) {
    const value = card.fields?.[fieldKey]
    if (value) found.add(value)
  }
  for (const id of [...found].sort()) if (!ids.includes(id)) ids.push(id)
  const defs: LaneDef[] = ids.map((id) => ({ id, label: prettifyFieldValue(id) }))
  defs.push({ id: NO_VALUE_COLUMN_ID, label: `No ${fieldKey}` })
  return { defs, laneOf: (task) => task.fields?.[fieldKey] ?? NO_VALUE_COLUMN_ID }
}

/**
 * Split built columns into lanes: every lane a row of the same columns, each
 * cell the column's cards in that lane, in the column's order. Every card
 * lands in exactly one lane, so a column's cards across its cells are the
 * column, and its WIP count (taken on the columns) is the whole column's. A
 * card whose lane is not among `defs` gets a lane of its own at the end rather
 * than leave the board.
 */
export function splitIntoLanes(
  columns: readonly Column[],
  defs: readonly LaneDef[],
  laneOf: (task: VaultTask) => string
): Lane[] {
  const lanes: Lane[] = defs.map((def) => ({
    ...def,
    columns: columns.map((column) => ({ ...column, tasks: [] as VaultTask[], badge: undefined })),
    count: 0
  }))
  const byId = new Map(lanes.map((lane, index) => [lane.id, index] as const))
  columns.forEach((column, ci) => {
    for (const task of column.tasks) {
      const id = laneOf(task)
      let at = byId.get(id)
      if (at === undefined) {
        at = lanes.length
        byId.set(id, at)
        lanes.push({
          id,
          label: id,
          columns: columns.map((c) => ({ ...c, tasks: [] as VaultTask[], badge: undefined })),
          count: 0
        })
      }
      lanes[at].columns[ci].tasks.push(task)
      lanes[at].count += 1
    }
  })
  return lanes
}

/** The cursor on a card that moved, in lane mode: its lane, its column, its
 *  place in the cell, wherever the rebuilt board put it (the #492 rule). */
export function cursorAfterLaneMove(
  lanes: readonly Lane[],
  columnId: string,
  movedKey: string
): { laneIdx: number; colIdx: number; cardIdx: number } {
  const colIdx = Math.max(0, lanes[0]?.columns.findIndex((column) => column.id === columnId) ?? 0)
  for (let laneIdx = 0; laneIdx < lanes.length; laneIdx += 1) {
    const cardIdx = lanes[laneIdx].columns[colIdx]?.tasks.findIndex(
      (task) => taskIdentityKey(task) === movedKey
    )
    if (cardIdx !== undefined && cardIdx >= 0) return { laneIdx, colIdx, cardIdx }
  }
  return { laneIdx: 0, colIdx, cardIdx: 0 }
}

function sameTaskIdentity(a: VaultTask, b: VaultTask): boolean {
  return a.sourcePath === b.sourcePath && a.taskIndex === b.taskIndex
}

/** Identity of a task on the board: the note it lives in plus its position in
 *  that note. Survives a column move, which only rewrites the task's tokens. */
export function taskIdentityKey(task: VaultTask): string {
  return `${task.sourcePath}\0${task.taskIndex}`
}

/**
 * Where the keyboard cursor belongs once a card has moved to another column:
 * on the moved card itself, wherever the rebuilt board put it.
 *
 * Index arithmetic is not enough. The card rarely lands at the top of its new
 * column (columns sort by priority and due date), and when the last card
 * leaves a discovered-value column that column disappears, shifting every
 * column to its right down one — so the old "target column index, card 0"
 * could land on a different task entirely, which the next Shift+H/L would then
 * move by mistake. (#492)
 */
export function cursorAfterCardMove(
  columns: Column[],
  targetColumnId: string,
  movedTaskKey: string
): { colIdx: number; cardIdx: number } {
  const colIdx = columns.findIndex((column) => column.id === targetColumnId)
  if (colIdx < 0) return { colIdx: Math.max(0, columns.length - 1), cardIdx: 0 }
  const cardIdx = columns[colIdx].tasks.findIndex(
    (task) => taskIdentityKey(task) === movedTaskKey
  )
  return { colIdx, cardIdx: Math.max(0, cardIdx) }
}

function sameFields(a: Record<string, string> = {}, b: Record<string, string> = {}): boolean {
  const ak = Object.keys(a)
  if (ak.length !== Object.keys(b).length) return false
  return ak.every((k) => a[k] === b[k])
}

function sameBoardPlacement(a: VaultTask, b: VaultTask): boolean {
  return (
    a.checked === b.checked &&
    a.waiting === b.waiting &&
    a.priority === b.priority &&
    a.due === b.due &&
    a.scheduled === b.scheduled &&
    sameFields(a.fields, b.fields)
  )
}

/** A card as it reads once `mutations` land: what the board draws, and
 *  where its cursor follows the card to, before the note is written. */
export function applyTaskMutationsForBoard(task: VaultTask, mutations: TaskMutation[]): VaultTask {
  let next = task
  for (const m of mutations) {
    switch (m.kind) {
      case 'set-checked':
        if (next.checked !== m.checked) next = { ...next, checked: m.checked }
        break
      case 'set-waiting':
        if (next.waiting !== m.waiting) next = { ...next, waiting: m.waiting }
        break
      // Without it a card sent to In progress stayed where it was until the
      // write came back, and the cursor, which follows the card, landed on
      // another card of In progress instead (#677, the #492 rule).
      case 'set-in-progress':
        if (next.inProgress !== m.inProgress) next = { ...next, inProgress: m.inProgress }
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
        // A task note's planned day is frontmatter, read into `scheduled`.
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
      // A tag lane (#1027): the first tag, in the text the card shows too.
      case 'set-tag':
        next = {
          ...next,
          tags: withFirstTag(next.tags ?? [], m.tag),
          content: setFirstTag(next.content, m.tag).trim()
        }
        break
    }
  }
  return next
}

function columnOrderKey(groupBy: KanbanGroupBy, columnId: string): string {
  return `${groupBy}:${columnId}`
}

/** Replay a manual card arrangement onto built columns. Listed cards sort
 *  first in their saved order; unlisted cards keep their built position after
 *  them, so new tasks appear and stale entries decay harmlessly. */
export function applyColumnOrder(
  groupBy: KanbanGroupBy,
  columns: Column[],
  orderMap: Map<string, string[]>
): Column[] {
  return columns.map((column) => {
    const order = orderMap.get(columnOrderKey(groupBy, column.id))
    if (!order?.length) return column

    const rank = new Map(order.map((key, index) => [key, index] as const))
    const originalIndex = new Map(
      column.tasks.map((task, index) => [taskIdentityKey(task), index] as const)
    )
    const tasks = [...column.tasks].sort((a, b) => {
      const aKey = taskIdentityKey(a)
      const bKey = taskIdentityKey(b)
      const aRank = rank.get(aKey)
      const bRank = rank.get(bKey)
      if (aRank != null && bRank != null) return aRank - bRank
      if (aRank != null) return -1
      if (bRank != null) return 1
      return (originalIndex.get(aKey) ?? 0) - (originalIndex.get(bKey) ?? 0)
    })

    return { ...column, tasks }
  })
}

/** The cards inside each column: in the order they were dragged into, or by
 *  due date (#889). Ordering by due date leaves the dragged arrangement saved,
 *  so choosing Manual again brings it back. */
export function orderCards(
  groupBy: KanbanGroupBy,
  columns: Column[],
  cardSort: KanbanCardSort,
  orderMap: Map<string, string[]>
): Column[] {
  if (cardSort === 'due') {
    return columns.map((column) => ({
      ...column,
      tasks: [...column.tasks].sort(compareCardsByDue)
    }))
  }
  return applyColumnOrder(groupBy, columns, orderMap)
}

/** Reorder built columns by the user's saved arrangement (`kanbanColumnOrder`).
 *  Columns not in the saved order keep their built position after the saved
 *  ones (stable), so newly-discovered values still appear. The No-value bucket
 *  is always pinned last and is never user-movable. */
export function arrangeColumns(columns: Column[], order: string[]): Column[] {
  if (order.length === 0) return columns
  const rank = new Map(order.map((id, index) => [id, index] as const))
  const noValue = columns.filter((c) => c.id === NO_VALUE_COLUMN_ID)
  const rest = columns.filter((c) => c.id !== NO_VALUE_COLUMN_ID)
  const sorted = rest
    .map((column, index) => ({ column, index }))
    .sort((a, b) => {
      const ar = rank.get(a.column.id)
      const br = rank.get(b.column.id)
      if (ar != null && br != null) return ar - br
      if (ar != null) return -1
      if (br != null) return 1
      return a.index - b.index
    })
    .map((entry) => entry.column)
  return [...sorted, ...noValue]
}

/** A column showing only `visible` of its cards, its overdue badge counting
 *  only those. The filter (#583) and the empty-task hiding (#1026) both
 *  narrow cards this way and never drop a column. */
function withVisibleCards(column: Column, visible: VaultTask[], today: Date): Column {
  if (visible.length === column.tasks.length) return column
  let badge = column.badge
  if (badge?.kind === 'overdue') {
    const value = visible.filter((t) => isTaskOverdue(t, today)).length
    badge = value > 0 ? { kind: 'overdue', value } : undefined
  }
  return { ...column, tasks: visible, badge }
}

/** Leave the empty cards (a template's bare `- [ ]`) off the board, and count
 *  them so the toolbar can say they are hidden rather than lost (#1026). An
 *  overdue placeholder in yesterday's daily note stops counting as overdue
 *  with it. The same columns come back when nothing was empty. */
export function hideEmptyCards(
  columns: Column[],
  today: Date
): { columns: Column[]; hidden: number } {
  let hidden = 0
  const next = columns.map((column) => {
    const shown = withVisibleCards(
      column,
      column.tasks.filter((task) => !isEmptyTask(task)),
      today
    )
    hidden += column.tasks.length - shown.tasks.length
    return shown
  })
  return { columns: hidden === 0 ? columns : next, hidden }
}

/** How many cards each column holds against its WIP limit (#1025). Counted
 *  on the board before the filter narrows it: a limit is about the work in
 *  the column, not about what a query shows of it. A placeholder the board
 *  hides is not work either, so it stops counting while hidden. */
export function columnWipLoads(fullColumns: Column[], hideEmpty: boolean): Map<string, number> {
  return new Map(
    fullColumns.map((column) => [
      column.id,
      hideEmpty ? column.tasks.filter((task) => !isEmptyTask(task)).length : column.tasks.length
    ])
  )
}

export interface WipState {
  load: number
  limit: number
  /** More cards than the limit. At the limit is full, not over. */
  over: boolean
}

export function wipState(load: number, limit: number | undefined): WipState | null {
  if (limit === undefined) return null
  return { load, limit, over: load > limit }
}

/** A typed WIP limit: a whole number from 1 to the cap, or nothing for no
 *  limit. `0` is refused rather than read as "clear": a column that should
 *  hold nothing is not something to guess at. */
export function parseWipLimitInput(
  raw: string
): { ok: true; limit: number | null } | { ok: false; error: string } {
  const text = raw.trim()
  if (!text) return { ok: true, limit: null }
  const value = /^\d+$/.test(text) ? Number(text) : Number.NaN
  if (!Number.isInteger(value) || value < 1 || value > MAX_KANBAN_WIP_LIMIT) {
    return { ok: false, error: `A whole number, 1 to ${MAX_KANBAN_WIP_LIMIT}.` }
  }
  return { ok: true, limit: value }
}

/** The card j/k or the arrows move the cursor to. Above the first card sits
 *  the column's header (-1), where Enter renames the column and Shift+F10
 *  opens its menu, the way the database grid's header row works (#1025). An
 *  empty column keeps the cursor on its header. */
export function kanbanCardStep(cardIdx: number, delta: -1 | 1, cardCount: number): number {
  if (cardCount === 0) return -1
  return Math.max(-1, Math.min(cardCount - 1, cardIdx + delta))
}

/** How long an armed `z` waits for the a / M / R of a lane fold (#1027). */
export const LANE_FOLD_PENDING_MS = 1000

/** How long an armed `g` waits for a tab-sequence completion before the
 *  group-by cycle fires. Matches VimNav's own gt/gT pending window. */
export const GROUP_BY_PENDING_MS = 500

/** What a `g` keydown on the board should do (#573). Bare `g` cycles the
 *  grouping, but Vim's gt/gT tab switches begin with the same token, and this
 *  handler runs in the capture phase ahead of VimNav, so consuming `g`
 *  outright made the tab keys unreachable from the Kanban. When the pressed
 *  key opens one of the (rebindable) tab sequences in Vim mode, the cycle is
 *  deferred for one pending window instead. */
export function kanbanGroupByKeyPlan(
  vimMode: boolean,
  overrides: KeymapOverrides | null | undefined,
  event: KeyboardEvent
): 'cycle-now' | 'defer' {
  if (!vimMode) return 'cycle-now'
  const token = sequenceTokenFromEvent(event)
  if (!token) return 'cycle-now'
  const next = getSequenceTokens(overrides, 'vim.tabNext')
  const previous = getSequenceTokens(overrides, 'vim.tabPrevious')
  const opensTabSequence =
    (next.length === 2 && token === next[0]) ||
    (previous.length === 2 && token === previous[0])
  return opensTabSequence ? 'defer' : 'cycle-now'
}

/** Resolve the key that follows an armed `g` (#573). Bare modifier presses
 *  keep the prefix alive (Shift precedes the T of gT), a tab-sequence
 *  completion stands the deferred cycle down (VimNav performs the switch),
 *  another prefix press cycles for the buffered one and re-arms, and any
 *  other key drops the prefix vim-style and acts normally. */
export function kanbanPendingGroupByPlan(
  overrides: KeymapOverrides | null | undefined,
  event: KeyboardEvent
): 'keep-pending' | 'yield-to-tabs' | 'repeat-prefix' | 'interrupt' {
  const token = sequenceTokenFromEvent(event)
  if (!token) return 'keep-pending'
  const next = getSequenceTokens(overrides, 'vim.tabNext')
  const previous = getSequenceTokens(overrides, 'vim.tabPrevious')
  if (
    (next.length === 2 && token === next[1]) ||
    (previous.length === 2 && token === previous[1])
  ) {
    return 'yield-to-tabs'
  }
  if (
    (next.length === 2 && token === next[0]) ||
    (previous.length === 2 && token === previous[0])
  ) {
    return 'repeat-prefix'
  }
  return 'interrupt'
}

interface ActiveColumnDrag {
  columnId: string
  pointerId: number
  startX: number
  startY: number
  /** Latest pointer position, to re-aim when the board scrolls under a still pointer. */
  pointerX: number
  pointerY: number
  dragging: boolean
  /** Column the pointer is currently over, and which side to insert on. */
  targetId: string | null
  insertAfter: boolean
}

interface ActivePointerDrag {
  task: VaultTask
  pointerId: number
  sourceColumnId: string | null
  /** The lane the card left, in lane mode (#1027); null without lanes. */
  sourceLaneId: string | null
  startX: number
  startY: number
  /** Latest pointer position, to re-aim when the board scrolls under a still pointer. */
  pointerX: number
  pointerY: number
  offsetX: number
  offsetY: number
  width: number
  height: number
  dragging: boolean
  /** The column, lane, or cell last hovered: the drop's fallback target. */
  lastTarget: BoardCell | null
  lastInsertionIndex: number | null
}

/** What a dragged card is over: a column (or a column header in lane mode),
 *  a lane header, or a lane's cell, which is both (#1027). */
interface DropTarget extends BoardCell {
  element: HTMLElement
}

function sameBoardCell(a: BoardCell | null, b: BoardCell | null): boolean {
  return !!a && !!b && a.columnId === b.columnId && a.laneId === b.laneId
}

interface DragPreview {
  task: VaultTask
  isOverdue: boolean
  width: number
  height: number
  x: number
  y: number
}

const POINTER_DRAG_THRESHOLD = 5

export function TasksKanban({
  tasks,
  filter,
  noteTags,
  today,
  onOpenTask,
  onToggleTask,
  controlRef,
  onCountChange
}: Props): JSX.Element {
  const todayIso = useMemo(() => toIsoDateLocal(today), [today])
  const groupBy = useStore((s) => s.kanbanGroupBy)
  const cardSort = useStore((s) => s.kanbanCardSort)
  const hideEmptyTasks = useStore((s) => s.hideEmptyTasks)
  const kanbanWipLimits = useStore((s) => s.kanbanWipLimits)
  const keyCursor = useKeyboardCursor()
  const setKanbanWipLimit = useStore((s) => s.setKanbanWipLimit)
  const kanbanColumnColors = useStore((s) => s.kanbanColumnColors)
  const setKanbanColumnColor = useStore((s) => s.setKanbanColumnColor)
  const setCardSort = useStore((s) => s.setKanbanCardSort)
  const setGroupBy = useStore((s) => s.setKanbanGroupBy)
  const kanbanColumnTitles = useStore((s) => s.kanbanColumnTitles)
  const setKanbanColumnTitle = useStore((s) => s.setKanbanColumnTitle)
  const kanbanColumnOrder = useStore((s) => s.kanbanColumnOrder)
  const setKanbanColumnOrder = useStore((s) => s.setKanbanColumnOrder)
  const setKanbanCardOrder = useStore((s) => s.setKanbanCardOrder)
  const kanbanStatuses = useStore((s) => s.kanbanStatuses)
  const showArchivedTasks = useStore((s) => s.showArchivedTasks)
  const kanbanFolderRoot = useStore((s) => s.kanbanFolderRoot)
  const setKanbanFolderRoot = useStore((s) => s.setKanbanFolderRoot)
  const systemFolderPaths = useStore((s) => s.vaultSettings.systemFolderPaths)
  const systemFolderLabels = useStore((s) => s.systemFolderLabels)
  const folderLayout = useMemo<FolderBoardLayout>(
    () => ({ systemFolderPaths, systemFolderLabels, folderRoot: kanbanFolderRoot }),
    [systemFolderPaths, systemFolderLabels, kanbanFolderRoot]
  )
  const applyTaskMutation = useStore((s) => s.applyTaskMutation)
  const startTaskFromList = useStore((s) => s.startTaskFromList)
  const cancelTaskFromList = useStore((s) => s.cancelTaskFromList)
  const vimMode = useStore((s) => s.vimMode)
  const kanbanLanes = useStore((s) => s.kanbanLanes)
  const setKanbanLanes = useStore((s) => s.setKanbanLanes)
  const kanbanCollapsedLanes = useStore((s) => s.kanbanCollapsedLanes)
  const setKanbanCollapsedLanes = useStore((s) => s.setKanbanCollapsedLanes)
  // Lanes by the columns' own field would put every card on the diagonal, so
  // that choice shows no lanes, and comes back with another group-by (#1027).
  const laneBy = activeLaneBy(groupBy, kanbanLanes)
  const lanesOn = laneBy !== 'none'
  const [colIdx, setColIdx] = useState(0)
  const [cardIdx, setCardIdx] = useState(0)
  // The lane under the cursor in lane mode; -1 is the column header row, and
  // there `cardIdx` -1 is a lane's header (lib/kanban-lanes.ts).
  const [laneIdx, setLaneIdx] = useState(0)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null)
  const [displayTasks, setDisplayTasks] = useState(tasks)
  const [columnOrderVersion, setColumnOrderVersion] = useState(0)
  const [editingColumnId, setEditingColumnId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const [draggingColumnId, setDraggingColumnId] = useState<string | null>(null)
  const [columnDropTarget, setColumnDropTarget] = useState<{ id: string; after: boolean } | null>(
    null
  )
  const [menu, setMenu] = useState<{
    x: number
    y: number
    items: ContextMenuItem[]
    /** A heading, for the menu that picks a column's colour. */
    title?: string
  } | null>(null)
  // The subtask Tab stepped onto inside the focused card (#1028), by id so a
  // rescan that rebuilds the records keeps it; null is the card itself.
  const [subFocusId, setSubFocusId] = useState<string | null>(null)
  // Cards whose subtask list was opened with a click. Folded by default so a
  // busy board keeps its cards short: the bar is the at-a-glance part, and a
  // card's list also shows while Tab has the cursor inside it. Session-only,
  // like the list's collapsed groups.
  const [openSubtaskCards, setOpenSubtaskCards] = useState<ReadonlySet<string>>(() => new Set())
  const toggleSubtaskList = useCallback((cardId: string) => {
    setOpenSubtaskCards((current) => {
      const next = new Set(current)
      if (next.has(cardId)) next.delete(cardId)
      else next.add(cardId)
      return next
    })
  }, [])
  const latestTasksRef = useRef(tasks)
  const displayTasksRef = useRef(tasks)
  const pendingTaskMovesRef = useRef(new Map<string, VaultTask>())
  // Seeded from the persisted pref exactly once, before the first columns
  // build, so a hand-arranged column comes back arranged instead of flashing
  // the default sort. After mount the ref is the live truth and the store
  // trails it (every drop writes both through setKanbanCardOrder), so later
  // store changes are deliberately not re-imported.
  const [initialCardOrder] = useState(() => {
    const map = new Map<string, string[]>()
    for (const [key, order] of Object.entries(useStore.getState().kanbanCardOrder)) {
      map.set(key, [...order])
    }
    return map
  })
  const columnOrderRef = useRef(initialCardOrder)
  const columnsRef = useRef<Column[]>([])
  const fullColumnsRef = useRef<Column[]>([])
  const columnTitleInputRef = useRef<HTMLInputElement | null>(null)
  const boardRef = useRef<HTMLDivElement | null>(null)
  const pointerDragRef = useRef<ActivePointerDrag | null>(null)
  const columnDragRef = useRef<ActiveColumnDrag | null>(null)
  const suppressColumnClickUntilRef = useRef(0)
  const dragPreviewRef = useRef<HTMLDivElement | null>(null)
  const dragPreviewFrameRef = useRef<number | null>(null)
  const dragPreviewPointRef = useRef<{ x: number; y: number } | null>(null)
  const dropIndicatorRef = useRef<HTMLDivElement | null>(null)
  const dropIndicatorFrameRef = useRef<number | null>(null)
  const dropIndicatorRectRef = useRef<{ x: number; y: number; width: number } | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const headerRef = useRef<HTMLDivElement | null>(null)
  const dragOverColumnRef = useRef<string | null>(null)
  const dragOverElementRef = useRef<HTMLElement | null>(null)
  const suppressCardClickUntilRef = useRef(0)
  // The card and the lane cursor as last drawn, for the keyboard moves.
  const focusedTaskRef = useRef<VaultTask | undefined>(undefined)
  const laneCursorNowRef = useRef<LaneCursor>({ laneIdx: -1, cardIdx: -1 })
  // #573: a pressed `g` waiting out the gt/gT window before cycling group-by.
  const groupByPendingRef = useRef(false)
  const groupByTimerRef = useRef<number | null>(null)
  // A pressed `z` waiting for the a / M / R of a lane fold (#1027).
  const foldPendingRef = useRef(false)
  const foldTimerRef = useRef<number | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  // The lane header or empty cell under the cursor, in lane mode.
  const laneCursorElRef = useRef<HTMLElement | null>(null)
  const setLaneCursorEl = useCallback((el: HTMLElement | null): void => {
    laneCursorElRef.current = el
  }, [])
  const lanesRef = useRef<Lane[]>([])
  const lanesOnRef = useRef(lanesOn)
  lanesOnRef.current = lanesOn
  // Edge auto-scroll for both drags (#838): near the board's left or right edge
  // the board scrolls sideways, and a card held near the top or bottom of a
  // long column scrolls that column.
  const [cardAutoScroll] = useState(() =>
    createDragAutoScroller({
      horizontal: () => boardRef.current,
      vertical: (clientX, clientY) => {
        // Lanes stack down the board, which scrolls as one; cells do not.
        if (lanesOnRef.current) return boardRef.current
        const body = (
          document.elementFromPoint(clientX, clientY) as HTMLElement | null
        )?.closest<HTMLElement>('[data-kanban-column-body]')
        return body && boardRef.current?.contains(body) ? body : null
      }
    })
  )
  const [columnAutoScroll] = useState(() =>
    createDragAutoScroller({ horizontal: () => boardRef.current })
  )

  const openTaskMenu = useCallback(
    (e: React.MouseEvent, task: VaultTask): void => {
      e.preventDefault()
      e.stopPropagation()
      setMenu({
        x: e.clientX,
        y: e.clientY,
        items: buildTaskMenuItems(task, { today, showKeyHints: vimMode })
      })
    },
    [today, vimMode]
  )

  const mergeTasksWithPendingMoves = useCallback((incomingTasks: VaultTask[]) => {
    const pending = pendingTaskMovesRef.current
    if (pending.size === 0) return incomingTasks
    // The overlay is NOT dropped here, even when a delivery already matches
    // its placement. The first matching delivery is usually the store's own
    // optimistic echo, and dropping the shield on it leaves the board naked
    // when the stale watcher refresh from the PREVIOUS write arrives moments
    // later: the card snaps back and the cursor is left pointing into an
    // empty column (#503). Each entry is retired by its own persist timer in
    // `persistTaskMutationAfterPaint`; until then overlaying a delivery that
    // already agrees is a no-op.
    return incomingTasks.map((task) => pending.get(taskIdentityKey(task)) ?? task)
  }, [])

  useEffect(() => {
    latestTasksRef.current = tasks
    const mergedTasks = mergeTasksWithPendingMoves(tasks)
    displayTasksRef.current = mergedTasks
    setDisplayTasks(mergedTasks)
  }, [mergeTasksWithPendingMoves, tasks])

  // Subtasks ride inside their top task's card (#1028); only cards are placed
  // in columns, so a subtask's own date, priority or field moves nothing.
  const folded = useMemo(() => foldSubtasks(displayTasks), [displayTasks])

  const fullColumns = useMemo(
    () => {
      const built = buildColumns(
        groupBy,
        folded.cards,
        today,
        kanbanStatuses,
        showArchivedTasks,
        folderLayout
      )
      const savedOrder = kanbanColumnOrder[groupBy] ?? []
      const orderedColumns = orderCards(
        groupBy,
        arrangeColumns(
          built,
          groupBy === 'status'
            ? completeStatusOrder(
                savedOrder,
                built.map((c) => c.id)
              )
            : savedOrder
        ),
        cardSort,
        columnOrderRef.current
      )
      return orderedColumns.map((column) => ({
        ...column,
        label: kanbanColumnTitles[columnOrderKey(groupBy, column.id)] ?? column.label
      }))
    },
    [
      cardSort,
      columnOrderVersion,
      groupBy,
      folded,
      kanbanColumnOrder,
      kanbanColumnTitles,
      kanbanStatuses,
      showArchivedTasks,
      folderLayout,
      today
    ]
  )

  // The filter narrows cards, never columns: the board keeps its full column
  // set while typing (a discovered-value column doesn't vanish because its
  // cards are filtered out), and the unfiltered columns stay the source of
  // truth for card-order persistence so a focused board can't prune hidden
  // cards out of a hand-made arrangement. (#583)
  // Empty cards leave the board the same way (#1026): off the visible
  // columns only, so a hand-made arrangement that places one keeps it for
  // when they are shown again, and counted for the toolbar.
  const filterQuery = (filter ?? '').trim()
  const { columns, hiddenEmpty } = useMemo(() => {
    const narrowed = filterQuery
      ? fullColumns.map((column) =>
          // A card stays when one of its subtasks matches: that subtask used
          // to be a card of its own, and the query should still find it.
          withVisibleCards(
            column,
            cardsMatchingFilter(column.tasks, folded.subtasksByCard, filterQuery, noteTags, today),
            today
          )
        )
      : fullColumns
    if (!hideEmptyTasks) return { columns: narrowed, hiddenEmpty: 0 }
    const hidden = hideEmptyCards(narrowed, today)
    return { columns: hidden.columns, hiddenEmpty: hidden.hidden }
  }, [fullColumns, filterQuery, folded.subtasksByCard, hideEmptyTasks, noteTags, today])
  // The count the Tasks header shows over the board: its cards, filtered and
  // not, both after empty cards leave (#1026), as the columns do.
  const boardCount = useMemo((): BoardCount => {
    const unfiltered = hideEmptyTasks ? hideEmptyCards(fullColumns, today).columns : fullColumns
    return { shown: cardsOn(columns), total: cardsOn(unfiltered) }
  }, [columns, fullColumns, hideEmptyTasks, today])
  useEffect(() => {
    onCountChange?.(boardCount)
  }, [boardCount, onCountChange])
  const wipLoads = useMemo(
    () => columnWipLoads(fullColumns, hideEmptyTasks),
    [fullColumns, hideEmptyTasks]
  )
  columnsRef.current = columns
  fullColumnsRef.current = fullColumns

  // Swimlanes (#1027): the lanes come from every card on the board, the cells
  // from the columns as shown, so a filtered or hidden card leaves its cell
  // and the lanes and their order stay.
  const laneModel = useMemo(
    () =>
      lanesOn
        ? laneDefsFor(
            laneBy,
            fullColumns.flatMap((column) => column.tasks),
            { statuses: kanbanStatuses, folderLayout }
          )
        : null,
    [folderLayout, fullColumns, kanbanStatuses, laneBy, lanesOn]
  )
  const lanes = useMemo(
    () => (laneModel ? splitIntoLanes(columns, laneModel.defs, laneModel.laneOf) : []),
    [columns, laneModel]
  )
  lanesRef.current = lanes
  const collapsedLaneIds =
    kanbanCollapsedLanes[kanbanCollapsedLanesKey(groupBy, laneBy)] ?? NO_LANE_IDS
  const collapsedLanes = useMemo(() => new Set(collapsedLaneIds), [collapsedLaneIds])
  const collapsedLanesRef = useRef(collapsedLanes)
  collapsedLanesRef.current = collapsedLanes
  const columnsMovable = groupBy !== 'folder'
  // Folder lanes are read-only like folder columns: moving a note is a move.
  const lanesMovable = lanesOn && laneBy !== 'folder'

  // Group-by options: the three static boards, the default custom-status field,
  // then one option per `@key:` field discovered across the current tasks. This
  // is what makes any inline field a board with zero configuration. (#354)
  const groupByOptions = useMemo(() => {
    const opts: { value: KanbanGroupBy; label: string }[] = [
      { value: 'status', label: 'Status' },
      { value: 'priority', label: 'Priority' },
      { value: 'folder', label: 'Folder' },
      { value: 'field:status', label: 'Custom status' }
    ]
    const keys = new Set<string>()
    for (const t of tasks) if (t.fields) for (const k of Object.keys(t.fields)) keys.add(k)
    keys.delete('status')
    for (const k of SCHEDULING_FIELDS) keys.delete(k)
    for (const k of [...keys].sort()) {
      opts.push({ value: `field:${k}` as KanbanGroupBy, label: `By @${k}` })
    }
    // Keep the current selection visible even if nothing currently uses it.
    const currentKey = fieldKeyOf(groupBy)
    if (currentKey && !opts.some((o) => o.value === groupBy)) {
      opts.push({
        value: groupBy,
        label: currentKey === 'status' ? 'Custom status' : `By @${currentKey}`
      })
    }
    return opts
  }, [tasks, groupBy])

  // The View menu's lane fields: Priority, Folder, Tag, Custom status once
  // there are statuses, every `@field` in use, never the column field.
  const laneFieldOptions = useMemo(() => {
    const keys = new Set<string>()
    let status = kanbanStatuses.length > 0
    for (const t of tasks) {
      if (!t.fields) continue
      for (const k of Object.keys(t.fields)) {
        if (k === 'status') status = true
        else if (!SCHEDULING_FIELDS.has(k)) keys.add(k)
      }
    }
    return laneOptions(groupBy, keys, { customStatus: status, current: laneBy })
  }, [groupBy, kanbanStatuses.length, laneBy, tasks])

  // A card drags when it can change a column or a lane.
  const dndEnabled = columnsMovable || lanesMovable

  // The folder board's root (#730): a prompt listing the folders that hold
  // tasks, so the choice is one Enter away; an empty answer goes back to
  // grouping by each note's own folder.
  const pickFolderRoot = useCallback(async (): Promise<void> => {
    const dirs = new Set<string>()
    for (const task of latestTasksRef.current) {
      const location = noteLocationOf(task, folderLayout.systemFolderPaths)
      if (location.folder !== 'inbox' || !location.dir) continue
      const parts = location.dir.split('/')
      for (let i = 1; i <= parts.length; i += 1) dirs.add(parts.slice(0, i).join('/'))
    }
    const answer = await promptApp({
      title: 'Group the folder board by',
      description:
        'The folders inside this one become the columns; deeper notes roll up to their folder, and notes outside it share an Other folders column. Leave empty to group by each note’s own folder.',
      initialValue: kanbanFolderRoot,
      placeholder: 'Projects',
      okLabel: 'Apply',
      allowEmptySubmit: true,
      suggestions: [...dirs].sort().map((dir) => ({ value: dir })),
      suggestionsHint: '↑↓ pick a folder · Enter apply · empty clears'
    })
    if (answer === null) return
    setKanbanFolderRoot(answer)
  }, [folderLayout.systemFolderPaths, kanbanFolderRoot, setKanbanFolderRoot])

  const beginColumnRename = useCallback((column: Column) => {
    setEditingColumnId(column.id)
    setEditingTitle(column.label)
  }, [])

  const commitColumnRename = useCallback(
    (columnId: string) => {
      setKanbanColumnTitle(groupBy, columnId, editingTitle)
      setEditingColumnId(null)
      setEditingTitle('')
    },
    [editingTitle, groupBy, setKanbanColumnTitle]
  )

  const cancelColumnRename = useCallback(() => {
    setEditingColumnId(null)
    setEditingTitle('')
  }, [])

  // ---- WIP limits (#1025): the column menu, `W`, and `:wip` --------------
  const promptWipLimit = useCallback(
    async (column: Column): Promise<void> => {
      const current = useStore.getState().kanbanWipLimits[columnOrderKey(groupBy, column.id)]
      const answer = await promptApp({
        title: `WIP limit: ${column.label}`,
        description: 'Most cards before it turns red. Empty for none.',
        initialValue: current ? String(current) : '',
        placeholder: '3',
        okLabel: 'Set',
        allowEmptySubmit: true,
        plainInput: true,
        validate: (value) => {
          const parsed = parseWipLimitInput(value)
          return parsed.ok ? null : parsed.error
        }
      })
      if (answer === null) return
      const parsed = parseWipLimitInput(answer)
      if (parsed.ok) setKanbanWipLimit(groupBy, column.id, parsed.limit)
    },
    [groupBy, setKanbanWipLimit]
  )

  // ---- Column colours (#1037): the column menu, `C`, and `:color` --------
  // One menu that picks from the palette, the current colour checked, so
  // the cursor starts on it and Enter on a name sets it.
  const openColumnColorMenu = useCallback(
    (column: Column, x: number, y: number): void => {
      const current = useStore.getState().kanbanColumnColors[columnOrderKey(groupBy, column.id)]
      const items = columnColorMenuItems(current, (color) => setKanbanColumnColor(groupBy, column.id, color))
      setMenu({ x, y, items, title: `Color: ${column.label}` })
    },
    [groupBy, setKanbanColumnColor]
  )

  const openColumnMenu = useCallback(
    (column: Column, x: number, y: number): void => {
      const key = columnOrderKey(groupBy, column.id)
      const limit = useStore.getState().kanbanWipLimits[key]
      const color = useStore.getState().kanbanColumnColors[key]
      const items: ContextMenuItem[] = [
        { label: 'Rename column…', hint: 'Enter', onSelect: () => beginColumnRename(column) },
        {
          label: color ? `Color: ${kanbanColumnColorLabel(color)}…` : 'Color…',
          hint: vimMode ? 'C' : undefined,
          keywords: ['color', 'colour', 'hue', 'accent'],
          onSelect: () => openColumnColorMenu(column, x, y)
        },
        {
          label: limit ? 'Change WIP limit…' : 'Set WIP limit…',
          hint: vimMode ? 'W' : undefined,
          keywords: ['wip', 'limit', 'cap', 'maximum', 'work in progress'],
          onSelect: () => void promptWipLimit(column)
        }
      ]
      if (limit) {
        items.push({
          label: 'Clear WIP limit',
          keywords: ['wip', 'limit', 'remove'],
          onSelect: () => setKanbanWipLimit(groupBy, column.id, null)
        })
      }
      setMenu({ x, y, items })
    },
    [beginColumnRename, groupBy, openColumnColorMenu, promptWipLimit, setKanbanWipLimit, vimMode]
  )

  // The ex line's `:wip` and `:color` act on the column under the cursor,
  // which only the board knows; the latest cursor is read when the command
  // runs.
  const colIdxRef = useRef(colIdx)
  colIdxRef.current = colIdx
  useEffect(() => {
    if (!controlRef) return
    const control: KanbanControl = {
      setFocusedColumnWipLimit: (limit) => {
        const cols = columnsRef.current
        const column = cols[Math.min(colIdxRef.current, cols.length - 1)]
        if (!column) return null
        setKanbanWipLimit(useStore.getState().kanbanGroupBy, column.id, limit)
        return column.label
      },
      setFocusedColumnColor: (color) => {
        const cols = columnsRef.current
        const column = cols[Math.min(colIdxRef.current, cols.length - 1)]
        if (!column) return null
        setKanbanColumnColor(useStore.getState().kanbanGroupBy, column.id, color)
        return column.label
      }
    }
    controlRef.current = control
    return () => {
      if (controlRef.current === control) controlRef.current = null
    }
  }, [controlRef, setKanbanColumnColor, setKanbanWipLimit])

  // ---- Column reordering: drag a header, or Shift+`<` / Shift+`>` ----------
  // A click that started a header drag must not also fire the rename button.
  const shouldSuppressColumnRename = useCallback(
    () => Date.now() < suppressColumnClickUntilRef.current,
    []
  )

  const moveFocusedColumn = useCallback(
    (dir: -1 | 1): void => {
      const cols = columnsRef.current
      const movable = cols.filter((c) => c.id !== NO_VALUE_COLUMN_ID).map((c) => c.id)
      if (movable.length < 2) return
      const from = Math.min(colIdx, cols.length - 1)
      if (from < 0 || from >= movable.length) return // pinned No-value column can't move
      const to = from + dir
      if (to < 0 || to >= movable.length) return
      const [moved] = movable.splice(from, 1)
      movable.splice(to, 0, moved)
      setKanbanColumnOrder(groupBy, movable)
      setColIdx(to)
      // Reordering columns doesn't touch the cards inside them, so the focused
      // card travels with its column rather than being dropped for card 0.
    },
    [colIdx, groupBy, setKanbanColumnOrder]
  )

  const beginColumnDrag = useCallback(
    (columnId: string, e: React.PointerEvent<HTMLElement>): void => {
      if (e.button !== 0 || columnId === NO_VALUE_COLUMN_ID || editingColumnId) return
      columnDragRef.current = {
        columnId,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        pointerX: e.clientX,
        pointerY: e.clientY,
        dragging: false,
        targetId: null,
        insertAfter: false
      }
    },
    [editingColumnId]
  )

  const finishColumnDrag = useCallback(
    (drag: ActiveColumnDrag): void => {
      if (!drag.targetId || drag.targetId === drag.columnId) return
      const ids = columnsRef.current.map((c) => c.id).filter((id) => id !== NO_VALUE_COLUMN_ID)
      const fromIdx = ids.indexOf(drag.columnId)
      if (fromIdx < 0) return
      ids.splice(fromIdx, 1)
      const targetIdx = ids.indexOf(drag.targetId)
      if (targetIdx < 0) return
      ids.splice(drag.insertAfter ? targetIdx + 1 : targetIdx, 0, drag.columnId)
      // The cursor moves with the dropped column, as it does for `<` / `>`, so
      // the focus-follow scroll stays on the column that was just placed
      // instead of chasing whichever column slid under the old cursor (#838).
      setColIdx(ids.indexOf(drag.columnId))
      setKanbanColumnOrder(groupBy, ids)
    },
    [groupBy, setKanbanColumnOrder]
  )

  useEffect(() => {
    const aimColumnDrag = (drag: ActiveColumnDrag): void => {
      const columnEl = (
        document.elementFromPoint(drag.pointerX, drag.pointerY) as HTMLElement | null
      )?.closest<HTMLElement>('[data-kanban-column-id]')
      const targetId = columnEl?.dataset.kanbanColumnId ?? null
      if (!columnEl || !targetId || targetId === NO_VALUE_COLUMN_ID || targetId === drag.columnId) {
        drag.targetId = null
        setColumnDropTarget(null)
        return
      }
      const rect = columnEl.getBoundingClientRect()
      const after = drag.pointerX > rect.left + rect.width / 2
      drag.targetId = targetId
      drag.insertAfter = after
      // Kept referentially stable while the aim holds: a scrolling board
      // re-aims every frame, and a fresh object would re-render every frame.
      setColumnDropTarget((current) =>
        current?.id === targetId && current.after === after ? current : { id: targetId, after }
      )
    }
    const handleMove = (e: PointerEvent): void => {
      const drag = columnDragRef.current
      if (!drag || drag.pointerId !== e.pointerId) return
      if (
        !drag.dragging &&
        Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < POINTER_DRAG_THRESHOLD
      ) {
        return
      }
      if (!drag.dragging) {
        drag.dragging = true
        suppressColumnClickUntilRef.current = Number.POSITIVE_INFINITY
        setDraggingColumnId(drag.columnId)
        document.body.style.userSelect = 'none'
      }
      e.preventDefault()
      drag.pointerX = e.clientX
      drag.pointerY = e.clientY
      aimColumnDrag(drag)
      columnAutoScroll.update(e.clientX, e.clientY)
    }
    // The board scrolling under a still pointer (the edge auto-scroll, a
    // wheel) moves a different column beneath it without any pointermove.
    const handleScroll = (): void => {
      const drag = columnDragRef.current
      if (drag?.dragging) aimColumnDrag(drag)
    }
    const handleUp = (e: PointerEvent): void => {
      const drag = columnDragRef.current
      if (!drag || drag.pointerId !== e.pointerId) return
      columnDragRef.current = null
      columnAutoScroll.stop()
      if (drag.dragging) {
        e.preventDefault()
        finishColumnDrag(drag)
        suppressColumnClickUntilRef.current = Date.now() + 140
      }
      setDraggingColumnId(null)
      setColumnDropTarget(null)
      document.body.style.userSelect = ''
    }
    const handleCancel = (e: PointerEvent): void => {
      const drag = columnDragRef.current
      if (!drag || drag.pointerId !== e.pointerId) return
      columnDragRef.current = null
      columnAutoScroll.stop()
      setDraggingColumnId(null)
      setColumnDropTarget(null)
      document.body.style.userSelect = ''
    }
    // Read here, not in the cleanup: lanes on or off swap the board element.
    const board = boardRef.current
    window.addEventListener('pointermove', handleMove, { passive: false })
    window.addEventListener('pointerup', handleUp, { passive: false })
    window.addEventListener('pointercancel', handleCancel)
    board?.addEventListener('scroll', handleScroll, { capture: true, passive: true })
    return () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
      window.removeEventListener('pointercancel', handleCancel)
      board?.removeEventListener('scroll', handleScroll, { capture: true })
      columnAutoScroll.stop()
    }
  }, [columnAutoScroll, finishColumnDrag, lanesOn])

  useEffect(() => {
    if (!editingColumnId) return
    const id = window.requestAnimationFrame(() => {
      columnTitleInputRef.current?.focus()
      columnTitleInputRef.current?.select()
    })
    return () => window.cancelAnimationFrame(id)
  }, [editingColumnId])

  useEffect(() => {
    cancelColumnRename()
  }, [cancelColumnRename, groupBy])

  const clearDropTarget = useCallback(() => {
    dragOverElementRef.current?.classList.remove('is-drop-target')
    dragOverElementRef.current = null
    dragOverColumnRef.current = null
  }, [])

  const hideDropIndicator = useCallback(() => {
    if (dropIndicatorFrameRef.current != null) {
      window.cancelAnimationFrame(dropIndicatorFrameRef.current)
      dropIndicatorFrameRef.current = null
    }
    dropIndicatorRectRef.current = null
    const el = dropIndicatorRef.current
    if (el) {
      el.style.opacity = '0'
      el.style.transform = 'translate3d(-9999px, -9999px, 0)'
      el.style.width = '0px'
    }
  }, [])

  const markDropTarget = useCallback(
    (columnId: string, element: HTMLElement) => {
      if (
        dragOverColumnRef.current === columnId &&
        dragOverElementRef.current === element
      ) {
        return
      }
      clearDropTarget()
      dragOverColumnRef.current = columnId
      dragOverElementRef.current = element
      element.classList.add('is-drop-target')
    },
    [clearDropTarget]
  )

  const shouldSuppressCardClick = useCallback(
    () => Date.now() < suppressCardClickUntilRef.current,
    []
  )

  const persistTaskMutationAfterPaint = useCallback(
    (task: VaultTask, mutations: TaskMutation[], overlayTask: VaultTask | null) => {
      const pendingKey = taskIdentityKey(task)
      const run = (): void => {
        void applyTaskMutation(task, mutations).finally(() => {
          window.setTimeout(() => {
            const pending = pendingTaskMovesRef.current
            // Identity-guarded: this timer retires only the overlay entry ITS
            // move created. In a rapid chain the same key holds a newer move's
            // entry by now, and wiping that would revert the newer move on
            // screen mid-flight (#503); the newer move's own timer owns it.
            if (overlayTask !== null && pending.get(pendingKey) === overlayTask) {
              pending.delete(pendingKey)
              const mergedTasks = mergeTasksWithPendingMoves(latestTasksRef.current)
              displayTasksRef.current = mergedTasks
              setDisplayTasks(mergedTasks)
            }
          }, 1200)
        })
      }

      if (
        typeof window.requestAnimationFrame === 'function' &&
        document.visibilityState === 'visible'
      ) {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            window.setTimeout(run, 0)
          })
        })
      } else {
        window.setTimeout(run, 0)
      }
    },
    [applyTaskMutation, mergeTasksWithPendingMoves]
  )

  const placeTaskInColumnOrder = useCallback(
    (
      task: VaultTask,
      targetColumnId: string,
      targetIndex: number | null,
      /** The cards the drop index counts: the target column as shown, or in
       *  lane mode the target cell (#1027). */
      visibleTargetTasks?: readonly VaultTask[]
    ) => {
      // Ordered by due date, a card lands in its date slot; writing the board's
      // current (date) order here would overwrite the arrangement Manual
      // brings back. (#889)
      if (targetIndex == null || useStore.getState().kanbanCardSort === 'due') return

      const movingKey = taskIdentityKey(task)
      // The drop index counts the VISIBLE cards (the DOM the user aimed at),
      // which the filter may have narrowed. Resolve it to the visible card the
      // drop landed in front of, then splice next to that card in the FULL
      // column, so filtered-out cards keep their hand-arranged positions
      // instead of being pruned by the persist below. Unfiltered, the two
      // boards are identical and this is the plain bounded insert.
      const visibleTarget =
        visibleTargetTasks ??
        columnsRef.current.find((column) => column.id === targetColumnId)?.tasks ??
        []
      const visibleKeys = visibleTarget
        .map((columnTask) => taskIdentityKey(columnTask))
        .filter((key) => key !== movingKey)
      const anchorKey = visibleKeys[targetIndex] ?? null

      const nextOrderMap = new Map(columnOrderRef.current)
      const persistedEntries: Record<string, string[]> = {}

      for (const column of fullColumnsRef.current) {
        const keys = column.tasks
          .map((columnTask) => taskIdentityKey(columnTask))
          .filter((key) => key !== movingKey)

        if (column.id === targetColumnId) {
          const anchorIndex = anchorKey ? keys.indexOf(anchorKey) : -1
          keys.splice(anchorIndex === -1 ? keys.length : anchorIndex, 0, movingKey)
        }

        nextOrderMap.set(columnOrderKey(groupBy, column.id), keys)
        persistedEntries[columnOrderKey(groupBy, column.id)] = keys
      }

      columnOrderRef.current = nextOrderMap
      setColumnOrderVersion((version) => version + 1)
      // Persist the whole board's arrangement, not just the touched column:
      // the lists carry only tasks currently on the board, so each write also
      // prunes entries for tasks that were completed, deleted, or moved away.
      setKanbanCardOrder(persistedEntries)
    },
    [groupBy, setKanbanCardOrder]
  )

  const applyTaskToBoard = useCallback(
    (task: VaultTask, mutations: TaskMutation[]): VaultTask | null => {
      if (mutations.length === 0) return null
      let overlayTask: VaultTask | null = null
      flushSync(() => {
        setDisplayTasks((current) => {
          let movedTask: VaultTask | null = null
          const next = current.map((candidate) => {
            if (!sameTaskIdentity(candidate, task)) return candidate
            movedTask = applyTaskMutationsForBoard(candidate, mutations)
            return movedTask
          })

          if (movedTask) {
            pendingTaskMovesRef.current.set(taskIdentityKey(task), movedTask)
            overlayTask = movedTask
          }
          displayTasksRef.current = next
          return next
        })
      })
      return overlayTask
    },
    []
  )

  const moveTaskOnBoard = useCallback(
    (
      task: VaultTask,
      mutations: TaskMutation[],
      targetColumnId: string | null,
      targetIndex: number | null,
      visibleTargetTasks?: readonly VaultTask[]
    ) => {
      if (targetColumnId) {
        placeTaskInColumnOrder(task, targetColumnId, targetIndex, visibleTargetTasks)
      }
      if (mutations.length === 0) return
      const overlayTask = applyTaskToBoard(task, mutations)
      persistTaskMutationAfterPaint(task, mutations, overlayTask)
    },
    [applyTaskToBoard, persistTaskMutationAfterPaint, placeTaskInColumnOrder]
  )

  // Keyboard equivalent of dragging: move the focused card to a target column,
  // applying that column's drop mutation. Works on every drag-enabled board
  // (status, priority, any field). Drives Shift+H/L (relative) and 1-9
  // (absolute). (#354)
  const moveFocusedCardTo = useCallback(
    (toIdx: number): void => {
      if (!columnsMovable) return
      const cols = columnsRef.current
      if (cols.length === 0) return
      const fromIdx = Math.min(colIdx, cols.length - 1)
      const clamped = Math.max(0, Math.min(cols.length - 1, toIdx))
      if (clamped === fromIdx) {
        return
      }
      const fromColumn = cols[fromIdx]
      // In lane mode the card is the one in the focused cell (#1027).
      const task = lanesOnRef.current
        ? focusedTaskRef.current
        : fromColumn?.tasks[Math.min(cardIdx, fromColumn.tasks.length - 1)]
      if (!task) {
        return
      }
      const targetColumn = cols[clamped]
      const mutations = dropMutationsFor(groupBy, targetColumn.id, task, today)
      if (!mutations || mutations.length === 0) {
        return
      }
      const movedKey = taskIdentityKey(task)
      moveTaskOnBoard(task, mutations, targetColumn.id, null)
      // The board rebuild is flushed synchronously, so columnsRef already holds
      // the post-move columns: read the card's new home out of them instead of
      // assuming it sits at the top of the column we aimed at. (#492)
      if (lanesOnRef.current) {
        const next = cursorAfterLaneMove(lanesRef.current, targetColumn.id, movedKey)
        setLaneIdx(next.laneIdx)
        setColIdx(next.colIdx)
        setCardIdx(next.cardIdx)
        return
      }
      const next = cursorAfterCardMove(columnsRef.current, targetColumn.id, movedKey)
      setColIdx(next.colIdx)
      setCardIdx(next.cardIdx)
    },
    [cardIdx, colIdx, columnsMovable, groupBy, moveTaskOnBoard, today]
  )
  // Shift+J/K: the focused card one lane down or up, writing that lane's
  // field the way a drop on it would (#1027). A collapsed lane opens to take
  // it, so the cursor can follow the card in.
  const moveFocusedCardToLane = useCallback(
    (dir: -1 | 1): void => {
      if (!lanesMovable) return
      const task = focusedTaskRef.current
      const from = laneCursorNowRef.current.laneIdx
      const target = lanesRef.current[from + dir]
      const column = columnsRef.current[Math.min(colIdx, columnsRef.current.length - 1)]
      if (!task || from < 0 || !target || !column) return
      const mutations = laneDropMutationsFor(laneBy, target.id, task)
      if (!mutations || mutations.length === 0) return
      if (collapsedLanesRef.current.has(target.id)) {
        setKanbanCollapsedLanes(
          groupBy,
          laneBy,
          [...collapsedLanesRef.current].filter((id) => id !== target.id)
        )
      }
      const movedKey = taskIdentityKey(task)
      moveTaskOnBoard(task, mutations, null, null)
      const next = cursorAfterLaneMove(lanesRef.current, column.id, movedKey)
      setLaneIdx(next.laneIdx)
      setColIdx(next.colIdx)
      setCardIdx(next.cardIdx)
    },
    [colIdx, groupBy, laneBy, lanesMovable, moveTaskOnBoard, setKanbanCollapsedLanes]
  )
  const moveFocusedCard = useCallback(
    (dir: -1 | 1): void => {
      const cols = columnsRef.current
      const fromIdx = Math.min(colIdx, Math.max(0, cols.length - 1))
      moveFocusedCardTo(fromIdx + dir)
    },
    [colIdx, moveFocusedCardTo]
  )
  // Cycle the group-by dimension from the keyboard (g), so switching boards
  // never needs the mouse. (#354)
  const cycleGroupBy = useCallback(() => {
    if (groupByOptions.length === 0) return
    // Read at call time: the deferred #573 cycle fires from a timer, and a
    // captured value would replay the previous board instead of advancing.
    const current = useStore.getState().kanbanGroupBy
    const i = groupByOptions.findIndex((o) => o.value === current)
    const next = groupByOptions[(i + 1) % groupByOptions.length]
    setGroupBy(next.value)
    setColIdx(0)
    setCardIdx(0)
    setLaneIdx(0)
  }, [groupByOptions, setGroupBy])

  // ---- Swimlanes (#1027): pick the field, fold lanes --------------------
  const chooseLanes = useCallback(
    (next: KanbanLaneBy): void => {
      setKanbanLanes(next)
      setLaneIdx(0)
      setCardIdx(0)
      setSubFocusId(null)
    },
    [setKanbanLanes]
  )
  // `S` steps through the lane fields and back to none, saying where it is,
  // since the choice itself sits in the View menu.
  const cycleLanes = useCallback((): void => {
    const next = nextLaneBy(laneFieldOptions, laneBy)
    chooseLanes(next)
    useToastStore
      .getState()
      .addToast(next === 'none' ? 'Lanes off' : `Lanes: ${laneFieldLabel(next)}`, 'info')
  }, [chooseLanes, laneBy, laneFieldOptions])

  const setLanesCollapsed = useCallback(
    (ids: Iterable<string>): void => setKanbanCollapsedLanes(groupBy, laneBy, [...ids]),
    [groupBy, laneBy, setKanbanCollapsedLanes]
  )
  // Folding the lane the cursor is in leaves the cursor on its header, so it
  // never points into cards that just went away.
  const toggleLane = useCallback(
    (laneId: string): void => {
      const next = new Set(collapsedLanesRef.current)
      if (next.has(laneId)) {
        next.delete(laneId)
      } else {
        next.add(laneId)
        const at = lanesRef.current.findIndex((lane) => lane.id === laneId)
        if (at >= 0 && at === laneCursorNowRef.current.laneIdx) {
          setLaneIdx(at)
          setCardIdx(-1)
          setSubFocusId(null)
        }
      }
      setLanesCollapsed(next)
    },
    [setLanesCollapsed]
  )
  const setAllLanesCollapsed = useCallback(
    (collapsed: boolean): void => {
      if (collapsed) {
        setLanesCollapsed(lanesRef.current.map((lane) => lane.id))
        if (laneCursorNowRef.current.laneIdx >= 0) setCardIdx(-1)
        setSubFocusId(null)
      } else {
        setLanesCollapsed([])
      }
    },
    [setLanesCollapsed]
  )
  const openLaneMenu = useCallback(
    (lane: Lane, x: number, y: number): void => {
      const collapsed = collapsedLanesRef.current.has(lane.id)
      setMenu({
        x,
        y,
        items: [
          {
            label: collapsed ? 'Expand lane' : 'Collapse lane',
            hint: vimMode ? 'za' : 'Enter',
            keywords: ['fold', 'unfold', 'hide', 'show'],
            onSelect: () => toggleLane(lane.id)
          },
          {
            label: 'Collapse all lanes',
            hint: vimMode ? 'zM' : undefined,
            keywords: ['fold', 'hide'],
            onSelect: () => setAllLanesCollapsed(true)
          },
          {
            label: 'Expand all lanes',
            hint: vimMode ? 'zR' : undefined,
            keywords: ['unfold', 'show'],
            onSelect: () => setAllLanesCollapsed(false)
          }
        ]
      })
    },
    [setAllLanesCollapsed, toggleLane, vimMode]
  )

  const scheduleDropIndicatorPosition = useCallback((x: number, y: number, width: number) => {
    dropIndicatorRectRef.current = { x, y, width }
    if (dropIndicatorFrameRef.current != null) return
    dropIndicatorFrameRef.current = window.requestAnimationFrame(() => {
      dropIndicatorFrameRef.current = null
      const rect = dropIndicatorRectRef.current
      const el = dropIndicatorRef.current
      if (!rect || !el) return
      el.style.width = `${Math.max(24, Math.round(rect.width))}px`
      el.style.opacity = '1'
      el.style.transform = `translate3d(${Math.round(rect.x)}px, ${Math.round(rect.y)}px, 0)`
    })
  }, [])

  const clearDragPreview = useCallback(() => {
    if (dragPreviewFrameRef.current != null) {
      window.cancelAnimationFrame(dragPreviewFrameRef.current)
      dragPreviewFrameRef.current = null
    }
    dragPreviewPointRef.current = null
    setDragPreview(null)
  }, [])

  const scheduleDragPreviewPosition = useCallback((drag: ActivePointerDrag, e: PointerEvent) => {
    dragPreviewPointRef.current = {
      x: e.clientX - drag.offsetX,
      y: e.clientY - drag.offsetY
    }
    if (dragPreviewFrameRef.current != null) return
    dragPreviewFrameRef.current = window.requestAnimationFrame(() => {
      dragPreviewFrameRef.current = null
      const point = dragPreviewPointRef.current
      const el = dragPreviewRef.current
      if (!point || !el) return
      el.style.transform = `translate3d(${Math.round(point.x)}px, ${Math.round(point.y)}px, 0) rotate(0.35deg)`
    })
  }, [])

  // A lane header is a lane alone; anything else with a column id is a
  // column, or in lane mode a cell, which carries its lane too (#1027).
  const dropTargetAtPoint = useCallback((clientX: number, clientY: number): DropTarget | null => {
    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null
    const board = boardRef.current
    if (!el || !board) return null
    const laneHeader = el.closest<HTMLElement>('[data-kanban-lane-header]')
    if (laneHeader && board.contains(laneHeader)) {
      return { columnId: null, laneId: laneHeader.dataset.kanbanLaneId ?? null, element: laneHeader }
    }
    const columnEl = el.closest<HTMLElement>('[data-kanban-column-id]')
    if (!columnEl || !board.contains(columnEl)) return null
    return {
      columnId: columnEl.dataset.kanbanColumnId ?? null,
      laneId: columnEl.dataset.kanbanLaneId ?? null,
      element: columnEl
    }
  }, [])

  /** The cards shown in the cell a drop aims at: the column, or in lane mode
   *  the column's cell in the lane (a header drop keeps the card's own lane
   *  or column). */
  const visibleCellTasks = useCallback(
    (drag: ActivePointerDrag, target: BoardCell): readonly VaultTask[] => {
      const columnId = target.columnId ?? drag.sourceColumnId
      if (!lanesOnRef.current) {
        return columnsRef.current.find((column) => column.id === columnId)?.tasks ?? []
      }
      const laneId = target.laneId ?? drag.sourceLaneId
      return (
        lanesRef.current
          .find((lane) => lane.id === laneId)
          ?.columns.find((column) => column.id === columnId)?.tasks ?? []
      )
    },
    []
  )

  const dropMutations = useCallback(
    (drag: ActivePointerDrag, target: BoardCell): TaskMutation[] | null =>
      boardDropMutations(
        groupBy,
        laneBy,
        { columnId: drag.sourceColumnId, laneId: drag.sourceLaneId },
        target,
        drag.task,
        today
      ),
    [groupBy, laneBy, today]
  )

  const updateDropIndicator = useCallback(
    (drag: ActivePointerDrag, target: DropTarget | null, clientY: number): number | null => {
      if (!target || (target.columnId === null && target.laneId === null)) {
        hideDropIndicator()
        return null
      }

      const mutations = dropMutations(drag, target)
      if (!mutations) {
        hideDropIndicator()
        return null
      }

      const bodyEl = target.element.querySelector<HTMLElement>('[data-kanban-column-body]')
      if (!bodyEl) {
        hideDropIndicator()
        return null
      }

      const bodyRect = bodyEl.getBoundingClientRect()
      const cards = Array.from(
        target.element.querySelectorAll<HTMLElement>('[data-kanban-task-id]')
      ).filter((card) => card.dataset.kanbanTaskId !== drag.task.id)
      let boundedIndex: number
      if (useStore.getState().kanbanCardSort === 'due') {
        // Ordered by due date there is no place to choose: within its own
        // cell the card stays put, and in another it lands in its date
        // slot, which the line shows (a Today or Upcoming drop can change the
        // date first). (#889)
        if (mutations.length === 0) {
          hideDropIndicator()
          return null
        }
        const dueMutation = mutations.find(
          (mutation): mutation is Extract<TaskMutation, { kind: 'set-due' }> =>
            mutation.kind === 'set-due'
        )
        const landing = {
          ...drag.task,
          due: dueMutation ? (dueMutation.due ?? undefined) : drag.task.due
        }
        const others = visibleCellTasks(drag, target).filter((task) => task.id !== drag.task.id)
        const slot = others.findIndex((task) => compareCardsByDue(landing, task) < 0)
        boundedIndex = slot === -1 ? others.length : slot
      } else {
        const insertionIndex = cards.findIndex((card) => {
          const rect = card.getBoundingClientRect()
          return clientY < rect.top + rect.height / 2
        })
        boundedIndex = insertionIndex === -1 ? cards.length : insertionIndex
      }

      let y: number
      if (boundedIndex < cards.length) {
        y = cards[boundedIndex].getBoundingClientRect().top - 4
      } else if (cards.length > 0) {
        y = cards[cards.length - 1].getBoundingClientRect().bottom + 5
      } else {
        y = bodyRect.top + 14
      }

      scheduleDropIndicatorPosition(bodyRect.left + 12, y, bodyRect.width - 24)
      return boundedIndex
    },
    [dropMutations, hideDropIndicator, scheduleDropIndicatorPosition, visibleCellTasks]
  )

  const finishPointerDrag = useCallback(
    (drag: ActivePointerDrag, releaseX: number, releaseY: number): void => {
      if (!dndEnabled) return
      // The drop belongs to the column under the RELEASE point. `lastTarget`
      // trails the last delivered pointermove, and a fast flick can release a
      // column past it: the hand says Today, the trailing state says Upcoming,
      // and the "moved to Today" card comes back due tomorrow. Falling back to
      // the last hovered column covers a release the board can't resolve (the
      // gap between columns, the padding above them), where the indicator the
      // user last saw is still the honest target.
      const release = dropTargetAtPoint(releaseX, releaseY)
      const target: BoardCell | null = release
        ? { columnId: release.columnId, laneId: release.laneId }
        : drag.lastTarget
      if (!target || (target.columnId === null && target.laneId === null)) return
      // The remembered insertion index was computed for the hovered cell; a
      // release that resolves elsewhere appends instead of importing it.
      const insertionIndex = sameBoardCell(target, drag.lastTarget) ? drag.lastInsertionIndex : null
      const mutations = dropMutations(drag, target)
      if (!mutations) return
      // A lane header drop keeps the card's column, a column header drop in
      // lane mode its lane.
      const columnId = target.columnId ?? drag.sourceColumnId
      const laneId = target.laneId ?? drag.sourceLaneId
      if (!columnId) return
      const cellTasks = visibleCellTasks(drag, target)
      // The cursor lands on the dropped card, the way a click, a right-click
      // and Shift+H/L already put it on theirs. It moves BEFORE the card does:
      // the move flushes the board rebuild synchronously, and a rebuild under
      // the old cursor scrolls the board back to it, a whole board away once
      // an edge auto-scroll carried the card there (#838). The insertion index
      // is exact for the visible cell; a drop without one resolves below.
      const movedKey = taskIdentityKey(drag.task)
      const targetColIdx = columnsRef.current.findIndex((column) => column.id === columnId)
      if (targetColIdx >= 0) {
        const currentIdx = cellTasks.findIndex((task) => taskIdentityKey(task) === movedKey)
        setColIdx(targetColIdx)
        setCardIdx(insertionIndex ?? Math.max(0, currentIdx))
        if (lanesOnRef.current) {
          setLaneIdx(Math.max(0, lanesRef.current.findIndex((lane) => lane.id === laneId)))
        }
      }
      moveTaskOnBoard(drag.task, mutations, columnId, insertionIndex, cellTasks)
      if (mutations.length > 0) {
        // That flushed rebuild already ran, so the board knows where the card landed.
        if (lanesOnRef.current) {
          const next = cursorAfterLaneMove(lanesRef.current, columnId, movedKey)
          setLaneIdx(next.laneIdx)
          setColIdx(next.colIdx)
          setCardIdx(next.cardIdx)
          return
        }
        const next = cursorAfterCardMove(columnsRef.current, columnId, movedKey)
        setColIdx(next.colIdx)
        setCardIdx(next.cardIdx)
      }
    },
    [dndEnabled, dropMutations, dropTargetAtPoint, moveTaskOnBoard, visibleCellTasks]
  )

  const beginPointerDrag = useCallback(
    (task: VaultTask, e: React.PointerEvent<HTMLDivElement>): void => {
      if (!dndEnabled || e.button !== 0) return
      const rect = e.currentTarget.getBoundingClientRect()
      const holds = (column: Column): boolean =>
        column.tasks.some((candidate) => sameTaskIdentity(candidate, task))
      const sourceColumnId = columnsRef.current.find(holds)?.id ?? null
      const sourceLaneId = lanesOnRef.current
        ? (lanesRef.current.find((lane) => lane.columns.some(holds))?.id ?? null)
        : null
      pointerDragRef.current = {
        task,
        pointerId: e.pointerId,
        sourceColumnId,
        sourceLaneId,
        startX: e.clientX,
        startY: e.clientY,
        pointerX: e.clientX,
        pointerY: e.clientY,
        offsetX: e.clientX - rect.left,
        offsetY: e.clientY - rect.top,
        width: rect.width,
        height: rect.height,
        dragging: false,
        lastTarget: null,
        lastInsertionIndex: null
      }
    },
    [dndEnabled]
  )

  useEffect(() => {
    const aimPointerDrag = (drag: ActivePointerDrag): void => {
      const target = dropTargetAtPoint(drag.pointerX, drag.pointerY)
      if (target && (target.columnId !== null || target.laneId !== null) && dndEnabled) {
        drag.lastTarget = { columnId: target.columnId, laneId: target.laneId }
        // A place the card cannot go (a read-only folder lane, a column the
        // board cannot write) is not lit up as one.
        if (dropMutations(drag, target)) {
          markDropTarget(`${target.columnId ?? ''}|${target.laneId ?? ''}`, target.element)
        } else {
          clearDropTarget()
        }
        drag.lastInsertionIndex = updateDropIndicator(drag, target, drag.pointerY)
      } else {
        drag.lastTarget = null
        drag.lastInsertionIndex = null
        clearDropTarget()
        hideDropIndicator()
      }
    }

    const handlePointerMove = (e: PointerEvent): void => {
      const drag = pointerDragRef.current
      if (!drag || drag.pointerId !== e.pointerId) return

      const dx = e.clientX - drag.startX
      const dy = e.clientY - drag.startY
      if (!drag.dragging && Math.hypot(dx, dy) < POINTER_DRAG_THRESHOLD) return

      if (!drag.dragging) {
        drag.dragging = true
        suppressCardClickUntilRef.current = Number.POSITIVE_INFINITY
        setDraggingId(drag.task.id)
        setDragPreview({
          task: drag.task,
          isOverdue: isTaskOverdue(drag.task, today),
          width: drag.width,
          height: drag.height,
          x: e.clientX - drag.offsetX,
          y: e.clientY - drag.offsetY
        })
        document.body.style.userSelect = 'none'
      }

      e.preventDefault()
      scheduleDragPreviewPosition(drag, e)
      drag.pointerX = e.clientX
      drag.pointerY = e.clientY
      aimPointerDrag(drag)
      cardAutoScroll.update(e.clientX, e.clientY)
    }

    // The board or a column scrolling under a still pointer (the edge
    // auto-scroll, a wheel) slides other cards and columns beneath it with no
    // pointermove, so the highlight and the insertion line would go stale.
    const handleScroll = (): void => {
      const drag = pointerDragRef.current
      if (drag?.dragging) aimPointerDrag(drag)
    }

    const handlePointerUp = (e: PointerEvent): void => {
      const drag = pointerDragRef.current
      if (!drag || drag.pointerId !== e.pointerId) return

      pointerDragRef.current = null
      cardAutoScroll.stop()
      if (drag.dragging) {
        e.preventDefault()
        setDraggingId(null)
        finishPointerDrag(drag, e.clientX, e.clientY)
        suppressCardClickUntilRef.current = Date.now() + 140
      } else {
        setDraggingId(null)
      }
      document.body.style.userSelect = ''
      clearDropTarget()
      hideDropIndicator()
      clearDragPreview()
    }

    const handlePointerCancel = (e: PointerEvent): void => {
      const drag = pointerDragRef.current
      if (!drag || drag.pointerId !== e.pointerId) return
      pointerDragRef.current = null
      cardAutoScroll.stop()
      setDraggingId(null)
      document.body.style.userSelect = ''
      clearDropTarget()
      hideDropIndicator()
      clearDragPreview()
    }

    const board = boardRef.current
    window.addEventListener('pointermove', handlePointerMove, { passive: false })
    window.addEventListener('pointerup', handlePointerUp, { passive: false })
    window.addEventListener('pointercancel', handlePointerCancel, { passive: false })
    board?.addEventListener('scroll', handleScroll, { capture: true, passive: true })
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerCancel)
      board?.removeEventListener('scroll', handleScroll, { capture: true })
      cardAutoScroll.stop()
      document.body.style.userSelect = ''
      hideDropIndicator()
      clearDragPreview()
    }
  }, [
    cardAutoScroll,
    clearDragPreview,
    clearDropTarget,
    dndEnabled,
    dropMutations,
    dropTargetAtPoint,
    finishPointerDrag,
    hideDropIndicator,
    lanesOn,
    markDropTarget,
    scheduleDragPreviewPosition,
    today,
    updateDropIndicator
  ])

  // Clamp focus on column/card if the data shifts under us.
  const safeColIdx = Math.min(colIdx, Math.max(0, columns.length - 1))
  const focusedColumn = columns[safeColIdx]
  // In lane mode the cursor walks the focused column's lane headers and cells
  // (#1027); a folded lane or a shrunk cell clamps it like a column does.
  const laneShapes: LaneShape[] = lanes.map((lane) => ({
    cards: lane.columns[safeColIdx]?.tasks.length ?? 0,
    collapsed: collapsedLanes.has(lane.id)
  }))
  const laneCursor: LaneCursor | null = lanesOn
    ? clampLaneCursor({ laneIdx, cardIdx }, laneShapes)
    : null
  if (laneCursor) laneCursorNowRef.current = laneCursor
  const focusedLane = laneCursor && laneCursor.laneIdx >= 0 ? lanes[laneCursor.laneIdx] : null
  const focusedCell = focusedLane?.columns[safeColIdx] ?? null
  const safeCardIdx = laneCursor
    ? laneCursor.cardIdx
    : focusedColumn
      ? Math.min(cardIdx, Math.max(0, focusedColumn.tasks.length - 1))
      : 0
  const focusedTask = laneCursor
    ? laneCursor.cardIdx >= 0
      ? focusedCell?.tasks[laneCursor.cardIdx]
      : undefined
    : focusedColumn?.tasks[safeCardIdx]
  focusedTaskRef.current = focusedTask
  // The lane's header under the cursor, or its empty cell: where Enter and
  // the menu keys act on the lane.
  const laneHeaderFocused = !!focusedLane && laneCursor!.cardIdx < 0
  const emptyCellFocused = !!focusedLane && laneCursor!.cardIdx >= 0 && !focusedTask
  const focusedSubtasks =
    (focusedTask && folded.subtasksByCard.get(focusedTask.id)) || NO_SUBTASKS
  const focusedSubIdx = subFocusId
    ? focusedSubtasks.findIndex((subtask) => subtask.task.id === subFocusId)
    : -1
  const focusedSubtask = focusedSubIdx >= 0 ? focusedSubtasks[focusedSubIdx].task : null
  // What Space / x / Enter / i / c / @ act on: the subtask Tab stepped onto,
  // else the card. Shift+H/L always move the card.
  const actionTask = focusedSubtask ?? focusedTask

  // No card under the cursor: k above the first card, or an empty column.
  // The header is what Enter and the menu keys act on then (#1025). In lane
  // mode the column header is the row above the first lane.
  const headerFocused = laneCursor
    ? !!focusedColumn && laneCursor.laneIdx < 0
    : !!focusedColumn && !focusedTask

  // Shift+F10, the Context Menu key, or `m` in Vim mode: the right-click menu
  // of what the cursor is on, a card's task menu or its column's header menu.
  // A header that holds DOM focus (Tab reached its title) speaks for itself.
  const openKeyboardMenu = useCallback((): void => {
    const active = document.activeElement as HTMLElement | null
    const focusedHeader = active?.closest<HTMLElement>('[data-kanban-column-header]')
    const domColumnId = focusedHeader
      ?.closest<HTMLElement>('[data-kanban-column-id]')
      ?.dataset.kanbanColumnId
    const domColIdx = domColumnId
      ? columnsRef.current.findIndex((column) => column.id === domColumnId)
      : -1
    // A header's menu opens below it, so its count stays in view.
    const belowHeader = (el: HTMLElement): { x: number; y: number } => {
      const rect = el.getBoundingClientRect()
      return { x: rect.left + 12, y: rect.bottom + 2 }
    }
    if (focusedHeader && domColIdx >= 0) {
      setColIdx(domColIdx)
      setCardIdx(-1)
      if (lanesOnRef.current) setLaneIdx(-1)
      const { x, y } = belowHeader(focusedHeader)
      openColumnMenu(columnsRef.current[domColIdx], x, y)
      return
    }
    if (actionTask && cardRef.current) {
      const { x, y } = keyboardMenuPosition(cardRef.current.getBoundingClientRect())
      setMenu({ x, y, items: buildTaskMenuItems(actionTask, { today, showKeyHints: vimMode }) })
      return
    }
    // A lane header or an empty cell: the lane's menu (#1027).
    if (focusedLane && laneCursorElRef.current) {
      const { x, y } = belowHeader(laneCursorElRef.current)
      openLaneMenu(focusedLane, x, y)
      return
    }
    if (focusedColumn && headerRef.current) {
      const { x, y } = belowHeader(headerRef.current)
      openColumnMenu(focusedColumn, x, y)
    }
  }, [actionTask, focusedColumn, focusedLane, openColumnMenu, openLaneMenu, today, vimMode])

  // Switching the order keeps the cursor on its card, wherever the new order
  // puts it: the rebuild is flushed first, the way a move is. (#889)
  const chooseCardSort = useCallback(
    (next: KanbanCardSort): void => {
      if (useStore.getState().kanbanCardSort === next) return
      flushSync(() => setCardSort(next))
      if (!focusedColumn || !focusedTask) return
      if (lanesOnRef.current) {
        const cursor = cursorAfterLaneMove(
          lanesRef.current,
          focusedColumn.id,
          taskIdentityKey(focusedTask)
        )
        setLaneIdx(cursor.laneIdx)
        setColIdx(cursor.colIdx)
        setCardIdx(cursor.cardIdx)
        return
      }
      const cursor = cursorAfterCardMove(
        columnsRef.current,
        focusedColumn.id,
        taskIdentityKey(focusedTask)
      )
      setColIdx(cursor.colIdx)
      setCardIdx(cursor.cardIdx)
    },
    [focusedColumn, focusedTask, setCardSort]
  )

  const focusedLaneIdx = laneCursor?.laneIdx ?? -1
  useEffect(() => {
    if (headerFocused) headerRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    else if (laneHeaderFocused) {
      // A lane header spans the whole board, so scrollIntoView would also
      // slide the board sideways to its left edge: only scroll up or down,
      // clear of the sticky column headers.
      const el = laneCursorElRef.current
      const board = boardRef.current
      if (el && board) {
        const view = board.getBoundingClientRect()
        const rect = el.getBoundingClientRect()
        const top =
          view.top +
          (board.querySelector('[data-kanban-lane-columns]')?.getBoundingClientRect().height ?? 0)
        if (rect.top < top) board.scrollTop -= top - rect.top
        else if (rect.bottom > view.bottom) board.scrollTop += rect.bottom - view.bottom
      }
    } else if (emptyCellFocused) {
      laneCursorElRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    } else cardRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [
    emptyCellFocused,
    focusedLaneIdx,
    headerFocused,
    laneHeaderFocused,
    safeColIdx,
    safeCardIdx,
    focusedTask?.id
  ])

  // A lane field change starts the cursor over in the first lane.
  useEffect(() => {
    setLaneIdx(0)
  }, [groupBy, laneBy])

  // A pressed `z` waits this long for the a / M / R of a lane fold.
  const clearFoldPending = useCallback((): void => {
    foldPendingRef.current = false
    rootRef.current?.removeAttribute('data-kanban-key-pending')
    if (foldTimerRef.current !== null) {
      window.clearTimeout(foldTimerRef.current)
      foldTimerRef.current = null
    }
  }, [])
  useEffect(() => clearFoldPending, [clearFoldPending])

  useEffect(() => clearDropTarget, [clearDropTarget])

  const clearGroupByPending = useCallback((): void => {
    groupByPendingRef.current = false
    if (groupByTimerRef.current !== null) {
      window.clearTimeout(groupByTimerRef.current)
      groupByTimerRef.current = null
    }
  }, [])

  // A tab switch can unmount the board before the deferred group-by cycle
  // fires (VimNav may consume the completing key before this handler sees
  // it); a pending must not outlive the board that armed it.
  useEffect(() => clearGroupByPending, [clearGroupByPending])

  // Local key handler — capture phase + stopImmediatePropagation so we
  // beat VimNav's global handler (which otherwise hijacks h/j/k/l).
  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      // A menu or dialog owns the keyboard while it is open. The card's own
      // right-click menu filters as you type, and without this a filter like
      // "prio" reached the board first: its `i` marked the card in progress.
      // Settings and the palettes are dialogs too.
      if (isOverlayOrDialogOpen()) return
      // While the Vim hint overlay is open it owns the keyboard; yield to it. (#151)
      if (document.querySelector('[data-vim-hint-overlay]')) return
      const active = document.activeElement as HTMLElement | null
      if (active) {
        const tag = active.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable) return
      }
      // A toolbar button reached with Tab takes its own keys.
      if (tasksToolbarOwnsKey(e)) return

      // A deferred group-by cycle is waiting on the gt/gT window (#573).
      // Resolved before the modifier guard so a chord also drops the prefix.
      if (groupByPendingRef.current) {
        const plan = kanbanPendingGroupByPlan(useStore.getState().keymapOverrides, e)
        if (plan === 'keep-pending') return
        clearGroupByPending()
        if (plan === 'yield-to-tabs') return
        if (plan === 'repeat-prefix') cycleGroupBy()
        // repeat-prefix re-arms through the `g` case below; an interrupting
        // key just drops the prefix and acts normally.
      }

      // A `z` waits for the a / M / R of a lane fold (#1027). A bare Shift
      // (the M of zM) keeps it; any other key drops it, Vim-style, and acts.
      if (foldPendingRef.current) {
        if (e.key === 'Shift' || e.key === 'CapsLock') return
        clearFoldPending()
        if (!e.metaKey && !e.ctrlKey && !e.altKey) {
          const fold =
            e.key === 'a' ? 'toggle' : e.key === 'M' ? 'collapse' : e.key === 'R' ? 'expand' : null
          if (fold) {
            e.preventDefault()
            e.stopImmediatePropagation()
            const lane = lanesRef.current[laneCursorNowRef.current.laneIdx]
            if (fold === 'toggle') {
              if (lane) toggleLane(lane.id)
            } else {
              setAllLanesCollapsed(fold === 'collapse')
            }
            return
          }
        }
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return
      // The menu keys work in either mode (Shift+F10 and the Context Menu
      // key are not letters); `m` is Vim's, as in the sidebar and the lists.
      if (
        isKeyboardContextMenuKey(e) ||
        listViewBindingMatches(e, useStore.getState().keymapOverrides, 'nav.contextMenu', vimMode)
      ) {
        e.preventDefault()
        e.stopImmediatePropagation()
        openKeyboardMenu()
        return
      }
      // With Vim off the single-character keys stay with the page, the rule
      // every list in the app follows: arrows, Enter, Space and Escape are
      // universal, the letters (and < > H L) are Vim's. The board kept them
      // live for a while after the lists were gated; its hint line named
      // h/l, j/k and x to people who never asked for them.
      if (!vimMode && e.key.length === 1 && e.key !== ' ') return

      const consume = (): void => {
        e.preventDefault()
        e.stopImmediatePropagation()
      }

      switch (e.key) {
        case 'g':
          if (kanbanGroupByKeyPlan(vimMode, useStore.getState().keymapOverrides, e) === 'cycle-now') {
            consume()
            cycleGroupBy()
            return
          }
          // Vim's gt/gT open with this token. Leave the keydown unconsumed so
          // VimNav arms its own tab pending, and only cycle when nothing
          // completes the sequence.
          groupByPendingRef.current = true
          groupByTimerRef.current = window.setTimeout(() => {
            groupByPendingRef.current = false
            groupByTimerRef.current = null
            cycleGroupBy()
          }, GROUP_BY_PENDING_MS)
          return
        // Across the headers the cursor stays on the headers, so a row of
        // columns can be walked for their menus (#1025).
        case 'h':
        case 'ArrowLeft':
          consume()
          setColIdx((i) => Math.max(0, i - 1))
          setCardIdx(safeCardIdx < 0 ? -1 : 0)
          setSubFocusId(null)
          return
        case 'l':
        case 'ArrowRight':
          consume()
          setColIdx((i) => Math.min(columns.length - 1, i + 1))
          setCardIdx(safeCardIdx < 0 ? -1 : 0)
          setSubFocusId(null)
          return
        case 'H':
          if (columnsMovable && focusedTask) {
            consume()
            setSubFocusId(null)
            moveFocusedCard(-1)
          }
          return
        case 'L':
          if (columnsMovable && focusedTask) {
            consume()
            setSubFocusId(null)
            moveFocusedCard(1)
          }
          return
        // Lanes (#1027). Shift+J/K move the card a lane down or up, as
        // Shift+H/L move it across; `{` / `}` hop lane header to lane header
        // the way they hop note to note in the Tags view.
        case 'J':
        case 'K':
          if (laneCursor && lanesMovable && focusedTask) {
            consume()
            setSubFocusId(null)
            moveFocusedCardToLane(e.key === 'J' ? 1 : -1)
          }
          return
        case '{':
        case '}':
          if (laneCursor) {
            consume()
            const next = laneJump(laneCursor, e.key === '}' ? 1 : -1, lanes.length)
            setLaneIdx(next.laneIdx)
            setCardIdx(next.cardIdx)
            setSubFocusId(null)
          }
          return
        case 'z':
          if (laneCursor) {
            consume()
            foldPendingRef.current = true
            // TasksView's own keys (`a` is New task) stand aside meanwhile.
            rootRef.current?.setAttribute('data-kanban-key-pending', '')
            foldTimerRef.current = window.setTimeout(clearFoldPending, LANE_FOLD_PENDING_MS)
          }
          return
        case 'S':
          consume()
          cycleLanes()
          return
        case 's':
          consume()
          chooseCardSort(useStore.getState().kanbanCardSort === 'due' ? 'manual' : 'due')
          return
        case '<':
          consume()
          moveFocusedColumn(-1)
          return
        case '>':
          consume()
          moveFocusedColumn(1)
          return
        case 'j':
        case 'ArrowDown':
        case 'k':
        case 'ArrowUp': {
          consume()
          const delta = e.key === 'j' || e.key === 'ArrowDown' ? 1 : -1
          if (laneCursor) {
            const next = laneCursorStep(laneCursor, delta, laneShapes)
            setLaneIdx(next.laneIdx)
            setCardIdx(next.cardIdx)
          } else {
            setCardIdx(kanbanCardStep(safeCardIdx, delta, focusedColumn?.tasks.length ?? 0))
          }
          setSubFocusId(null)
          return
        }
        // Into the focused card's subtasks and back out (#1028). A card
        // without subtasks leaves Tab to the page, as before.
        case 'Tab':
          if (focusedTask && focusedSubtasks.length > 0) {
            consume()
            const next = nextSubtaskFocus(
              focusedSubIdx >= 0 ? focusedSubIdx : null,
              focusedSubtasks.length,
              e.shiftKey ? -1 : 1
            )
            setSubFocusId(next == null ? null : focusedSubtasks[next].task.id)
          }
          return
        case 'Escape':
          if (focusedSubtask) {
            consume()
            setSubFocusId(null)
          }
          return
        case 'Enter':
          if (actionTask) {
            consume()
            onOpenTask(actionTask)
          } else if (focusedLane) {
            // A lane header folds; an empty cell has nothing to open.
            consume()
            if (laneHeaderFocused) toggleLane(focusedLane.id)
          } else if (focusedColumn) {
            // On a header, Enter renames the column, as a click on its title does.
            consume()
            beginColumnRename(focusedColumn)
          }
          return
        // The focused column's WIP limit (#1025), card or header alike.
        case 'W':
          if (vimMode && focusedColumn) {
            consume()
            void promptWipLimit(focusedColumn)
          }
          return
        // And its colour (#1037), picked from a menu below its header.
        case 'C':
          if (vimMode && focusedColumn) {
            consume()
            const header = Array.from(
              rootRef.current?.querySelectorAll<HTMLElement>('[data-kanban-column-header]') ?? []
            ).find((el) => el.parentElement?.dataset.kanbanColumnId === focusedColumn.id)
            const rect = header?.getBoundingClientRect()
            openColumnColorMenu(focusedColumn, (rect?.left ?? 0) + 12, (rect?.bottom ?? 0) + 2)
          }
          return
        case ' ':
        case 'x':
          if (actionTask) {
            consume()
            onToggleTask(actionTask)
          } else if (e.key === ' ' && focusedLane && laneHeaderFocused) {
            consume()
            toggleLane(focusedLane.id)
          }
          return
        // Same task states the list and the right-click menu offer, so a card
        // is not a second-class task. Vim-gated, per the rule that single-key
        // shortcuts only exist in Vim mode; the menu hides its key hints in
        // step, so it never advertises a key that would do nothing here.
        case 'i':
          if (vimMode && actionTask) {
            consume()
            void startTaskFromList(actionTask)
          }
          return
        case 'c':
          if (vimMode && actionTask) {
            consume()
            void cancelTaskFromList(actionTask)
          }
          return
        // Any due date from the calendar `@date` opens (#991).
        case '@':
          if (vimMode && actionTask) {
            consume()
            void chooseTaskDueDate(actionTask)
          }
          return
        // Repeat… and Remind… (#1036).
        case 'r':
        case 'R':
          if (vimMode && actionTask) {
            consume()
            void (e.key === 'r' ? chooseTaskRepeat(actionTask) : chooseTaskRemind(actionTask))
          }
          return
        // Plan for today (#1119).
        case 'p':
          if (vimMode && actionTask) {
            consume()
            void planTaskForToday(actionTask, today)
          }
          return
        default:
          return
      }
    }
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [
    beginColumnRename,
    chooseCardSort,
    clearFoldPending,
    clearGroupByPending,
    columns.length,
    columnsMovable,
    cycleGroupBy,
    cycleLanes,
    actionTask,
    focusedColumn,
    focusedLane,
    laneCursor,
    laneHeaderFocused,
    laneShapes,
    lanes.length,
    lanesMovable,
    moveFocusedCardToLane,
    setAllLanesCollapsed,
    toggleLane,
    focusedSubIdx,
    focusedSubtask,
    focusedSubtasks,
    focusedTask,
    moveFocusedCard,
    moveFocusedColumn,
    onOpenTask,
    onToggleTask,
    openColumnColorMenu,
    openKeyboardMenu,
    promptWipLimit,
    safeCardIdx,
    vimMode
  ])

  const fieldKey = fieldKeyOf(groupBy)
  // A limit counts the column's whole load, across every lane and before the
  // filter; with no limit the count stays what the column shows.
  const columnWip = (column: Column): WipState | null =>
    wipState(
      wipLoads.get(column.id) ?? column.tasks.length,
      kanbanWipLimits[columnOrderKey(groupBy, column.id)]
    )

  // A coloured column (#1037) carries its hue as a CSS variable; the column's
  // top edge (index.css) and the header's dot draw from it.
  const columnColorOf = (column: Column): KanbanColumnColor | undefined =>
    kanbanColumnColors[columnOrderKey(groupBy, column.id)]
  const columnColorAttrs = (
    column: Column
  ): { 'data-kanban-column-color'?: string; style?: React.CSSProperties } => {
    const color = columnColorOf(column)
    if (!color) return {}
    return {
      'data-kanban-column-color': color,
      style: { '--kanban-column-hue': kanbanColumnColorVar(color) } as React.CSSProperties
    }
  }

  /** A column's header: its title (renamed in place), its WIP or count, its
   *  overdue badge. Without lanes it tops its column; with lanes it stands
   *  alone in the row above them, `alone`. */
  const renderColumnHeader = (column: Column, ci: number, alone: boolean): JSX.Element => {
    const isColumnFocused = ci === safeColIdx
    // A colour the column was given wins over a field value's own accent.
    const color = columnColorOf(column)
    const accent = color ? kanbanColumnColorCss(color) : fieldKey ? columnAccent(column.id) : null
    const isMovableColumn = column.id !== NO_VALUE_COLUMN_ID
    // Reveal the underlying field value when a custom title would otherwise
    // hide it, so a renamed column can't masquerade as the stored value. (#389)
    const rawValueHint =
      fieldKey && isMovableColumn && kanbanColumnTitles[columnOrderKey(groupBy, column.id)]
        ? column.id
        : null
    const wip = columnWip(column)
    const isHeaderFocused = isColumnFocused && headerFocused
    return (
      <div
        ref={isHeaderFocused ? headerRef : undefined}
        data-kanban-column-header
        data-focused={isHeaderFocused ? '' : undefined}
        onPointerDown={(e) => beginColumnDrag(column.id, e)}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
          // The cursor moves onto the header first, so the menu and
          // the keyboard agree on which column is being acted on.
          setColIdx(ci)
          setCardIdx(-1)
          if (lanesOn) setLaneIdx(-1)
          openColumnMenu(column, e.clientX, e.clientY)
        }}
        className={[
          'flex shrink-0 select-none items-center justify-between gap-2 px-3 py-2',
          alone ? 'rounded-lg' : 'rounded-t-lg border-b',
          wip?.over ? 'border-danger/35' : 'border-paper-300/45',
          isHeaderFocused && keyCursor ? 'ring-1 ring-inset ring-accent/60' : '',
          isMovableColumn && editingColumnId !== column.id
            ? 'cursor-grab active:cursor-grabbing'
            : ''
        ].join(' ')}
      >
        <div className="min-w-0 flex-1">
          {editingColumnId === column.id ? (
            <input
              ref={columnTitleInputRef}
              value={editingTitle}
              aria-label={`Rename ${column.label} column`}
              onChange={(e) => setEditingTitle(e.target.value)}
              onBlur={() => commitColumnRename(column.id)}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                // While composing (IME), let the input own Enter/Arrows. (#183)
                if (isImeComposing(e)) return
                if (e.key === 'Enter') {
                  e.preventDefault()
                  commitColumnRename(column.id)
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  cancelColumnRename()
                }
              }}
              className="h-6 w-full min-w-0 rounded border border-accent/60 bg-paper-200/80 px-1.5 text-xs font-semibold text-current/90 outline-none ring-1 ring-accent/25"
            />
          ) : (
            <button
              type="button"
              aria-label={`Rename ${column.label} column`}
              title="Rename column"
              onClick={(e) => {
                e.stopPropagation()
                if (shouldSuppressColumnRename()) return
                beginColumnRename(column)
              }}
              className="group/title flex max-w-full items-center gap-1 rounded-sm text-left outline-none focus-visible:ring-1 focus-visible:ring-accent/60"
            >
              {accent && (
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: accent }}
                  aria-hidden="true"
                />
              )}
              <span className="truncate text-xs font-semibold uppercase tracking-wide text-current/70">
                {column.label}
              </span>
              <PencilIcon
                width={12}
                height={12}
                className="shrink-0 text-current/45 opacity-0 transition-opacity group-hover/title:opacity-100 group-focus-visible/title:opacity-100"
              />
            </button>
          )}
          {rawValueHint && editingColumnId !== column.id && (
            <span
              className="mt-0.5 block truncate font-mono text-2xs lowercase text-current/40"
              title={`Tasks in this column are tagged @${fieldKey}:${rawValueHint}`}
            >
              @{fieldKey}:{rawValueHint}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 text-xs text-current/50">
          {wip ? (
            <span
              data-kanban-wip
              title={
                `WIP limit ${wip.limit}` +
                (wip.over ? `, ${wip.load - wip.limit} over` : '') +
                (wip.load !== column.tasks.length ? ` (${column.tasks.length} shown)` : '')
              }
              className={
                wip.over
                  ? 'flex items-center gap-1 rounded bg-danger/15 px-1.5 py-0.5 text-2xs font-medium text-danger'
                  : ''
              }
            >
              {wip.over && <AlertTriangleIcon width={12} height={12} aria-hidden="true" />}
              {wip.load} / {wip.limit}
            </span>
          ) : (
            <span>{column.tasks.length}</span>
          )}
          {column.badge?.kind === 'overdue' && column.badge.value > 0 && (
            <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-2xs font-medium text-rose-300">
              {column.badge.value} overdue
            </span>
          )}
        </div>
      </div>
    )
  }

  /** One card. `laneIdx` is its lane in lane mode, null without lanes. */
  const renderCard = (
    task: VaultTask,
    ti: number,
    ci: number,
    laneIdxOfCard: number | null,
    isFocused: boolean
  ): JSX.Element => {
    const subtasks = folded.subtasksByCard.get(task.id) ?? NO_SUBTASKS
    const focusCard = (subtaskId: string | null): void => {
      if (laneIdxOfCard !== null) setLaneIdx(laneIdxOfCard)
      setColIdx(ci)
      setCardIdx(ti)
      setSubFocusId(subtaskId)
    }
    return (
      <TaskCard
        key={task.id}
        taskDomId={task.id}
        task={task}
        isOverdue={isTaskOverdue(task, today)}
        todayIso={todayIso}
        isFocused={keyCursor && isFocused}
        isDragging={draggingId === task.id}
        draggable={dndEnabled}
        belowStickyRow={laneIdxOfCard !== null}
        cardRef={isFocused ? cardRef : null}
        onClickRow={() => focusCard(null)}
        onOpen={() => onOpenTask(task)}
        shouldSuppressClick={shouldSuppressCardClick}
        onToggle={() => onToggleTask(task)}
        onPointerDown={(e) => beginPointerDrag(task, e)}
        onContextMenu={openTaskMenu}
        toggleKey={vimMode ? 'x' : null}
        subtasks={subtasks}
        progress={subtaskProgress(task, subtasks)}
        subtasksOpen={openSubtaskCards.has(task.id) || (isFocused && focusedSubtask != null)}
        onToggleSubtasks={() => {
          focusCard(null)
          toggleSubtaskList(task.id)
        }}
        focusedSubtaskId={isFocused ? (focusedSubtask?.id ?? null) : null}
        onFocusSubtask={(subtask) => focusCard(subtask.id)}
        onToggleSubtask={onToggleTask}
        onOpenSubtask={onOpenTask}
        columnColors={kanbanColumnColors}
      />
    )
  }

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col">
      {/* Group by, Order and the View menu; the keys sit behind Keys. On a
          narrow pane each group wraps whole, never a label inside it. */}
      <div
        data-tasks-toolbar
        className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-paper-300/45 px-3 py-2 text-xs text-current/60"
      >
        <div className="flex shrink-0 items-center gap-1 whitespace-nowrap">
          <span>Group by</span>
          <select
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value as KanbanGroupBy)}
            className="rounded-md border border-paper-300/60 bg-paper-200/60 px-2 py-0.5 text-xs text-current/85 outline-none focus:border-paper-400/70"
          >
            {groupByOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          {groupBy === 'folder' && (
            <button
              type="button"
              data-kanban-folder-root
              onClick={() => void pickFolderRoot()}
              title={
                kanbanFolderRoot
                  ? `Columns are the folders inside ${kanbanFolderRoot}. Click to change (:folderroot).`
                  : 'Columns are each note’s own folder. Click to group by the folders inside one folder instead (:folderroot <path>).'
              }
              className="ml-1 rounded-md border border-paper-300/60 bg-paper-200/60 px-2 py-0.5 text-xs text-current/70 transition-colors hover:bg-paper-200 hover:text-current/90"
            >
              {kanbanFolderRoot ? `inside ${kanbanFolderRoot}` : 'each note’s folder'}
            </button>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1 whitespace-nowrap">
          <span>Order</span>
          <select
            data-kanban-card-sort
            value={cardSort}
            onChange={(e) => chooseCardSort(e.target.value as KanbanCardSort)}
            title={
              cardSort === 'due'
                ? `Each column is sorted by due date, earliest first, undated cards last. Manual brings back the order you dragged cards into${vimMode ? ' (s)' : ''}.`
                : `Cards keep the order you drag them into. Due date sorts each column by due date${vimMode ? ' (s)' : ''}.`
            }
            className="rounded-md border border-paper-300/60 bg-paper-200/60 px-2 py-0.5 text-xs text-current/85 outline-none focus:border-paper-400/70"
          >
            <option value="manual">Manual</option>
            <option value="due">Due date</option>
          </select>
        </div>
        <TasksViewOptions
          hidden={hiddenEmpty}
          lanes={{ value: laneBy, options: laneFieldOptions, onChange: chooseLanes }}
        />
        <div className="ml-auto shrink-0">
          <TasksKeysButton
            view="kanban"
            dndEnabled={columnsMovable}
            subtasks
            lanes={lanesOn}
            laneMoves={lanesMovable}
          />
        </div>
      </div>

      {groupBy === 'field:status' && kanbanStatuses.length === 0 && (
        <div className="shrink-0 border-b border-paper-300/45 bg-paper-100/40 px-3 py-2 text-xs text-current/55">
          No custom statuses configured yet. Add an ordered list to your{' '}
          <code className="rounded bg-paper-300/50 px-1">config.toml</code> under{' '}
          <code className="rounded bg-paper-300/50 px-1">[view]</code>, e.g.{' '}
          <code className="rounded bg-paper-300/50 px-1">
            kanban_statuses = ["backlog", "in_progress", "review", "done"]
          </code>
          , then tag tasks like{' '}
          <code className="rounded bg-paper-300/50 px-1">- [ ] Ship it @status:review</code>. Drag a
          card or press Shift+H/L to change a task's status.
        </div>
      )}

      {!lanesOn && (
        <div ref={boardRef} className="flex min-h-0 flex-1 gap-2 overflow-x-auto px-3 py-3">
          {columns.map((column, ci) => {
            const isColumnFocused = ci === safeColIdx
            const wip = columnWip(column)
            return (
              <div
                key={column.id}
                data-kanban-column-id={column.id}
                data-wip-over={wip?.over ? '' : undefined}
                {...columnColorAttrs(column)}
                className={[
                  'task-kanban-column flex w-72 shrink-0 flex-col rounded-lg border transition-opacity',
                  wip?.over
                    ? `bg-danger/5 ${isColumnFocused ? 'border-danger' : 'border-danger/60'}`
                    : `bg-paper-100/60 ${isColumnFocused ? 'border-paper-400/70' : 'border-paper-300/60'}`,
                  draggingColumnId === column.id ? 'opacity-40' : '',
                  columnDropTarget?.id === column.id ? 'ring-2 ring-accent/70' : ''
                ].join(' ')}
              >
                {renderColumnHeader(column, ci, false)}
                <div
                  onClick={() => setColIdx(ci)}
                  data-kanban-column-body
                  className="min-h-0 flex-1 overflow-y-auto p-2"
                >
                  {column.tasks.length === 0 ? (
                    <div className="rounded-md border border-dashed border-paper-300/60 px-2 py-3 text-center text-xs text-current/40">
                      nothing here
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {column.tasks.map((task, ti) =>
                        renderCard(task, ti, ci, null, isColumnFocused && ti === safeCardIdx)
                      )}
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Swimlanes (#1027): the column headers stay on top as the board
          scrolls down, each lane a header row (sticky on the left while it
          scrolls across) above one cell per column. */}
      {lanesOn && (
        <div ref={boardRef} data-kanban-lanes className="min-h-0 flex-1 overflow-auto">
          <div className="flex min-w-max flex-col px-3 pb-3">
            <div
              data-kanban-lane-columns
              className="sticky top-0 z-10 flex gap-2 bg-paper-100 pb-2 pt-3"
            >
              {columns.map((column, ci) => {
                const isColumnFocused = ci === safeColIdx
                const wip = columnWip(column)
                return (
                  <div
                    key={column.id}
                    data-kanban-column-id={column.id}
                    data-wip-over={wip?.over ? '' : undefined}
                    {...columnColorAttrs(column)}
                    className={[
                      'task-kanban-column w-72 shrink-0 rounded-lg border transition-opacity',
                      wip?.over
                        ? `bg-danger/5 ${isColumnFocused ? 'border-danger' : 'border-danger/60'}`
                        : `bg-paper-100 ${isColumnFocused ? 'border-paper-400/70' : 'border-paper-300/60'}`,
                      draggingColumnId === column.id ? 'opacity-40' : '',
                      columnDropTarget?.id === column.id ? 'ring-2 ring-accent/70' : ''
                    ].join(' ')}
                  >
                    {renderColumnHeader(column, ci, true)}
                  </div>
                )
              })}
            </div>
            <div className="flex flex-col gap-2">
              {lanes.map((lane, li) => {
                const collapsed = collapsedLanes.has(lane.id)
                const isLaneHeaderFocused = laneHeaderFocused && focusedLaneIdx === li
                const dot = laneDotOf(laneBy, lane.id, kanbanColumnColors)
                return (
                  <section key={lane.id} data-kanban-lane={lane.id} aria-label={`${lane.label} lane`}>
                    <button
                      type="button"
                      tabIndex={-1}
                      ref={isLaneHeaderFocused ? setLaneCursorEl : undefined}
                      data-kanban-lane-header
                      data-kanban-lane-id={lane.id}
                      data-focused={isLaneHeaderFocused ? '' : undefined}
                      aria-expanded={!collapsed}
                      title={collapsed ? 'Expand lane' : 'Collapse lane'}
                      // The board's own cursor follows the click; DOM focus
                      // stays where the keys are read.
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setLaneIdx(li)
                        setCardIdx(-1)
                        setSubFocusId(null)
                        toggleLane(lane.id)
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        setLaneIdx(li)
                        setCardIdx(-1)
                        openLaneMenu(lane, e.clientX, e.clientY)
                      }}
                      className={[
                        'task-kanban-lane-header flex w-full scroll-mt-16 items-center rounded-md border py-1 text-left outline-none transition-colors',
                        isLaneHeaderFocused && keyCursor
                          ? 'border-accent/60 bg-paper-200/60'
                          : 'border-transparent hover:bg-paper-200/50'
                      ].join(' ')}
                    >
                      <span className="sticky left-3 flex items-center gap-1.5 whitespace-nowrap px-2">
                        <ChevronRightIcon
                          width={12}
                          height={12}
                          aria-hidden="true"
                          className={[
                            'shrink-0 text-current/50 transition-transform duration-150',
                            collapsed ? '' : 'rotate-90'
                          ].join(' ')}
                        />
                        {dot && (
                          <span
                            className={['h-2 w-2 shrink-0 rounded-full', dot.className ?? ''].join(' ')}
                            style={dot.color ? { backgroundColor: dot.color } : undefined}
                            aria-hidden="true"
                          />
                        )}
                        <span className="text-xs font-semibold text-current/80">{lane.label}</span>
                        <span className="text-2xs tabular-nums text-current/45">{lane.count}</span>
                      </span>
                    </button>
                    {!collapsed && (
                      <div className="mt-1 flex gap-2">
                        {lane.columns.map((cell, ci) => {
                          const isCellFocused = ci === safeColIdx && focusedLaneIdx === li
                          const isEmptyFocused = isCellFocused && emptyCellFocused
                          const over = columnWip(columns[ci])?.over
                          return (
                            <div
                              key={cell.id}
                              data-kanban-column-id={cell.id}
                              data-kanban-lane-id={lane.id}
                              data-kanban-lane-cell
                              className={[
                                'task-kanban-lane-cell w-72 shrink-0 rounded-lg border transition-opacity',
                                over
                                  ? 'border-danger/40 bg-danger/5'
                                  : `bg-paper-100/60 ${ci === safeColIdx ? 'border-paper-400/50' : 'border-paper-300/50'}`,
                                draggingColumnId === cell.id ? 'opacity-40' : ''
                              ].join(' ')}
                            >
                              <div
                                data-kanban-column-body
                                onClick={() => {
                                  setLaneIdx(li)
                                  setColIdx(ci)
                                  if (cell.tasks.length === 0) setCardIdx(0)
                                }}
                                className="p-2"
                              >
                                {cell.tasks.length === 0 ? (
                                  <div
                                    ref={isEmptyFocused ? setLaneCursorEl : undefined}
                                    data-kanban-empty-cell
                                    data-focused={isEmptyFocused ? '' : undefined}
                                    className={[
                                      'h-8 scroll-mt-16 rounded-md border',
                                      isEmptyFocused && keyCursor
                                        ? 'border-dashed border-accent/60 bg-paper-200/50'
                                        : 'border-transparent'
                                    ].join(' ')}
                                  />
                                ) : (
                                  <div className="space-y-1.5">
                                    {cell.tasks.map((task, ti) =>
                                      renderCard(
                                        task,
                                        ti,
                                        ci,
                                        li,
                                        isCellFocused && laneCursor?.cardIdx === ti
                                      )
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </section>
                )
              })}
            </div>
          </div>
        </div>
      )}
      {!dndEnabled && (
        <div className="shrink-0 border-t border-paper-300/45 px-3 py-1.5 text-xs text-current/40">
          Folder grouping is read-only: move a task across folders by moving its source note in
          the sidebar.
        </div>
      )}
      {dragPreview && (
        <div
          ref={dragPreviewRef}
          className="task-kanban-drag-preview pointer-events-none fixed left-0 top-0 z-[1000]"
          style={{
            width: dragPreview.width,
            minHeight: dragPreview.height,
            transform: `translate3d(${Math.round(dragPreview.x)}px, ${Math.round(dragPreview.y)}px, 0) rotate(0.35deg)`
          }}
        >
          <TaskCard
            taskDomId={dragPreview.task.id}
            task={dragPreview.task}
            isOverdue={dragPreview.isOverdue}
            todayIso={todayIso}
            isFocused={false}
            isDragging={false}
            draggable={false}
            cardRef={null}
            onClickRow={() => {}}
            onOpen={() => {}}
            shouldSuppressClick={() => true}
            onToggle={() => {}}
            onPointerDown={() => {}}
            subtasks={folded.subtasksByCard.get(dragPreview.task.id) ?? NO_SUBTASKS}
            subtasksOpen={openSubtaskCards.has(dragPreview.task.id)}
            progress={subtaskProgress(
              dragPreview.task,
              folded.subtasksByCard.get(dragPreview.task.id) ?? NO_SUBTASKS
            )}
            columnColors={kanbanColumnColors}
          />
        </div>
      )}
      <div
        ref={dropIndicatorRef}
        className="task-kanban-drop-indicator pointer-events-none fixed left-0 top-0 z-[999]"
        aria-hidden="true"
      />

      {menu && (
        <ContextMenu
          key={menu.title ?? 'menu'}
          x={menu.x}
          y={menu.y}
          title={menu.title}
          items={menu.items}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  )
}

interface CardProps {
  taskDomId: string
  task: VaultTask
  isOverdue: boolean
  /** The board's local day: whether the card's deadline is where it sits. */
  todayIso: string
  isFocused: boolean
  isDragging: boolean
  draggable: boolean
  cardRef?: React.RefObject<HTMLDivElement> | null
  onClickRow: () => void
  onOpen: () => void
  shouldSuppressClick: () => boolean
  onToggle: () => void
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void
  /** Right-click actions. Omitted on the drag preview, which is not a real card. */
  onContextMenu?: (e: React.MouseEvent, task: VaultTask) => void
  /** In lane mode the column headers stay on top of the scrolling board; a
   *  card scrolled into view stops below them. */
  belowStickyRow?: boolean
  /** The key the checkbox tooltip names; none with Vim mode off. */
  toggleKey?: string | null
  /** Subtasks folded into this card, in note order (#1028). */
  subtasks?: readonly CardSubtask[]
  /** Done over total for the direct subtasks; null hides the bar. */
  progress?: TaskRollup | null
  /** Whether the subtask lines show; folded, only the summary row does. */
  subtasksOpen?: boolean
  /** Opens or folds the subtask lines (the summary row's click). */
  onToggleSubtasks?: () => void
  /** The subtask Tab stepped onto, drawn as the cursor. */
  focusedSubtaskId?: string | null
  /** Puts the keyboard cursor on a subtask a click or right-click reached. */
  onFocusSubtask?: (task: VaultTask) => void
  onToggleSubtask?: (task: VaultTask) => void
  /** Opens the note at the subtask's line, where its text is edited. */
  onOpenSubtask?: (task: VaultTask) => void
  /** The column colours (#1037): an `@key:value` chip takes the colour its
   *  value's column on the `key` board was given. */
  columnColors?: Record<string, KanbanColumnColor>
}

/** The card's subtask summary, always shown: a thin bar and `3/5 · 60%` for
 *  the direct subtasks, worded like the note's own `3/5` chip for hover and
 *  screen readers (or just the count when none of them counts toward
 *  progress). It is also the button that opens and folds the lines. */
function SubtaskSummary({
  progress,
  count,
  open,
  onToggle
}: {
  progress: TaskRollup | null
  count: number
  open: boolean
  onToggle?: () => void
}): JSX.Element {
  const percent = progress ? progressPercent(progress) : 0
  const complete = !!progress && progress.done === progress.total
  const label = progress
    ? rollupLabel(progress)
    : `${count} subtask${count === 1 ? '' : 's'}`
  return (
    <button
      type="button"
      data-kanban-progress
      aria-expanded={open}
      aria-label={label}
      title={label}
      // The board's own cursor reaches the lines (Tab); a DOM focus ring left
      // here by a click would draw a second cursor.
      tabIndex={-1}
      draggable={false}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        onToggle?.()
      }}
      className="group/summary mt-1.5 flex w-full items-center gap-2 rounded text-left outline-none"
    >
      <span className="flex w-4 shrink-0 justify-center text-current/40 group-hover/summary:text-current/80">
        <ChevronRightIcon
          width={12}
          height={12}
          className={['transition-transform duration-150', open ? 'rotate-90' : ''].join(' ')}
        />
      </span>
      {progress && (
        <span
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={progress.total}
          aria-valuenow={progress.done}
          className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-paper-300/60"
        >
          <span
            className={[
              'block h-full rounded-full transition-all duration-200',
              complete ? 'bg-success' : 'bg-accent'
            ].join(' ')}
            style={{ width: `${percent}%` }}
          />
        </span>
      )}
      <span
        className={[
          'shrink-0 text-2xs tabular-nums',
          complete ? 'text-success' : 'text-current/55'
        ].join(' ')}
      >
        {progress ? `${progress.done}/${progress.total} · ${percent}%` : label}
      </span>
    </button>
  )
}

interface SubtaskListProps {
  subtasks: readonly CardSubtask[]
  focusedSubtaskId: string | null
  shouldSuppressClick: () => boolean
  toggleKey: string | null
  onFocusSubtask?: (task: VaultTask) => void
  onToggleSubtask?: (task: VaultTask) => void
  onOpenSubtask?: (task: VaultTask) => void
  onContextMenu?: (e: React.MouseEvent, task: VaultTask) => void
}

/** The card's subtasks, deeper ones indented under their own parent. A click
 *  on the box checks the line in its note; a click on the text opens the note
 *  at that line. A drag that starts on a line still moves the whole card. */
function SubtaskList({
  subtasks,
  focusedSubtaskId,
  shouldSuppressClick,
  toggleKey,
  onFocusSubtask,
  onToggleSubtask,
  onOpenSubtask,
  onContextMenu
}: SubtaskListProps): JSX.Element {
  return (
    <ul data-kanban-subtasks aria-label="Subtasks" className="mt-1 space-y-px pl-5">
      {subtasks.map(({ task: subtask, depth }) => {
        const focused = subtask.id === focusedSubtaskId
        const closed = subtask.checked || subtask.cancelled
        return (
          <li
            key={subtask.id}
            data-kanban-subtask-id={subtask.id}
            data-kanban-subtask-focused={focused ? 'true' : undefined}
            style={depth > 1 ? { marginLeft: `${depth - 1}rem` } : undefined}
            onClick={(e) => {
              e.stopPropagation()
              if (shouldSuppressClick()) return
              onFocusSubtask?.(subtask)
              onOpenSubtask?.(subtask)
            }}
            onContextMenu={
              onContextMenu
                ? (e) => {
                    e.stopPropagation()
                    onFocusSubtask?.(subtask)
                    onContextMenu(e, subtask)
                  }
                : undefined
            }
            className={[
              'flex items-start gap-1.5 rounded px-1 py-0.5 text-xs',
              focused ? 'bg-paper-200/80 ring-1 ring-accent/50' : 'hover:bg-paper-200/50'
            ].join(' ')}
          >
            <TaskStateBox
              task={subtask}
              onToggle={() => {
                onFocusSubtask?.(subtask)
                onToggleSubtask?.(subtask)
              }}
              idleClassName="border border-paper-400/70 hover:bg-paper-200/80"
              className="mt-0"
              stopPointerEvents
              toggleKey={toggleKey}
            />
            <span
              className={[
                'min-w-0 flex-1 break-words',
                closed
                  ? 'text-current/45 line-through'
                  : subtask.forwarded
                    ? 'text-current/45'
                    : 'text-current/80'
              ].join(' ')}
            >
              {subtask.content ? <InlineMarkdown text={subtask.content} /> : '(empty task)'}
            </span>
            {taskDeadline(subtask) && (
              <span className="shrink-0 text-2xs text-current/45">
                {shortTaskDay(taskDeadline(subtask)!)}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function TaskCard({
  taskDomId,
  task,
  isOverdue,
  todayIso,
  isFocused,
  isDragging,
  draggable,
  cardRef,
  onClickRow,
  onOpen,
  shouldSuppressClick,
  onToggle,
  onPointerDown,
  onContextMenu,
  belowStickyRow = false,
  toggleKey = null,
  subtasks = NO_SUBTASKS,
  progress = null,
  subtasksOpen = false,
  onToggleSubtasks,
  focusedSubtaskId = null,
  onFocusSubtask,
  onToggleSubtask,
  onOpenSubtask,
  columnColors
}: CardProps): JSX.Element {
  // The date a planned day gave way to does not count as this card's own.
  const deadline = taskDeadline(task)
  const deadlineApart = deadlineApartFromDay(task, todayIso) != null
  return (
    <div
      ref={cardRef ?? undefined}
      hidden={isDragging}
      data-kanban-task-id={taskDomId}
      data-focused={isFocused ? '' : undefined}
      onContextMenu={
        onContextMenu
          ? (e) => {
              // Focus the card first, so the menu and the keyboard agree on
              // which task is being acted on.
              onClickRow()
              onContextMenu(e, task)
            }
          : undefined
      }
      onClick={() => {
        if (shouldSuppressClick()) return
        onClickRow()
        onOpen()
      }}
      onPointerDown={(e) => {
        if (!draggable) return
        onPointerDown(e)
      }}
      className={[
        // Soft full border so each card reads as its own surface; the left edge
        // stays a touch heavier and turns rose for overdue tasks.
        'group rounded-md border border-l-2 border-paper-300/50 bg-paper-100/85 px-2.5 py-1.5 transition-colors select-none',
        isOverdue ? 'border-l-rose-500/70' : '',
        belowStickyRow ? 'scroll-mt-16' : '',
        isFocused ? 'ring-1 ring-accent/60' : 'hover:border-paper-300/75 hover:bg-paper-200/60',
        draggable ? 'cursor-grab active:cursor-grabbing' : ''
      ].join(' ')}
    >
      <div className="flex items-start gap-2">
        {/* Interactive controls stop pointerdown so they do not start a card drag. */}
        <TaskStateBox
          task={task}
          onToggle={onToggle}
          idleClassName="border border-paper-400/70 hover:bg-paper-200/80"
          stopPointerEvents
          toggleKey={toggleKey}
        />
        {/* The card body stays focusable so clicks open the note and drags move it. */}
        <div
          role="button"
          tabIndex={0}
          onClick={(e) => {
            e.stopPropagation()
            if (shouldSuppressClick()) return
            onOpen()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              e.stopPropagation()
              onOpen()
            }
          }}
          className={[
            'min-w-0 flex-1 text-left text-sm select-none',
            task.checked ? 'text-current/50 line-through' : 'text-current/90'
          ].join(' ')}
        >
          {task.content ? <InlineMarkdown text={task.content} /> : '(empty task)'}
        </div>
        <button
          type="button"
          aria-label={`Open ${task.noteTitle}`}
          title="Open note (Enter)"
          draggable={false}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            onOpen()
          }}
          className={[
            'flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors',
            'hover:bg-paper-200/80',
            isFocused ? 'text-current/90' : 'text-current/30 group-hover:text-current/80'
          ].join(' ')}
        >
          <ArrowUpRightIcon width={12} height={12} />
        </button>
      </div>
      {subtasks.length > 0 && (
        <SubtaskSummary
          progress={progress}
          count={subtasks.length}
          open={subtasksOpen}
          onToggle={onToggleSubtasks}
        />
      )}
      {subtasksOpen && subtasks.length > 0 && (
        <SubtaskList
          subtasks={subtasks}
          focusedSubtaskId={focusedSubtaskId}
          shouldSuppressClick={shouldSuppressClick}
          toggleKey={toggleKey}
          onFocusSubtask={onFocusSubtask}
          onToggleSubtask={onToggleSubtask}
          onOpenSubtask={onOpenSubtask}
          onContextMenu={onContextMenu}
        />
      )}
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 pl-6 text-xs text-current/50">
        <span className="max-w-full truncate">{task.noteTitle}</span>
        <CloudTaskConflictIndicator path={task.sourcePath} />
        {task.priority && (
          <span
            className={[
              'shrink-0 font-medium',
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
        <TaskPlanBadge task={task} />
        {deadline && (
          <span
            data-task-due={deadline}
            title={deadlineApart ? 'Due date' : undefined}
            className={[
              'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 font-medium',
              isOverdue
                ? 'bg-rose-500/15 text-rose-300'
                : 'bg-paper-300/60 text-current/70'
            ].join(' ')}
          >
            {/* Flagged when the card sits on its planned day (#1119). */}
            {deadlineApart && <FlagIcon width={11} height={11} aria-label="Due" />}
            {shortTaskDay(deadline)}
          </span>
        )}
        {task.waiting && (
          <span className="shrink-0 rounded bg-paper-300/60 px-1 py-0.5 text-purple-300">
            @waiting
          </span>
        )}
        <TaskRecurrenceBadges task={task} />
        {task.fields &&
          Object.entries(task.fields).filter(([k]) => !SCHEDULING_FIELDS.has(k)).map(([k, v]) => {
            const chosen = columnColors?.[`field:${k}:${v}`]
            const accent = columnAccent(v) ?? '#7f8c9a'
            return (
              <span
                key={k}
                className="shrink-0 rounded px-1.5 py-0.5 font-medium"
                style={
                  chosen
                    ? {
                        backgroundColor: `rgb(${kanbanColumnColorVar(chosen)} / 0.13)`,
                        color: kanbanColumnColorCss(chosen)
                      }
                    : { backgroundColor: `${accent}22`, color: accent }
                }
              >
                @{k}:{v}
              </span>
            )
          })}
      </div>
    </div>
  )
}
