import type { NoteMeta } from '@shared/ipc'
import type { VaultTask, VaultTaskGroups } from '@shared/tasks'
import { TASK_FILE_TAG, groupTasks, isOverdue } from '@shared/tasks'
import { parseTaskWhere, taskMatchesWhere } from '@shared/task-where'

/** Each note's tags by vault path: what `filterTasks` reads for a file task's
 *  body. Built from the note list the Tags view reads, so the two agree. */
export type NoteTagsByPath = ReadonlyMap<string, readonly string[]>

export function noteTagsByPath(notes: readonly Pick<NoteMeta, 'path' | 'tags'>[]): NoteTagsByPath {
  return new Map(notes.map((note) => [note.path, note.tags]))
}

/** What a task filter box says it takes, on hover. The Tasks view and the
 *  Timeline share the syntax, so they share the sentence. */
export const TASK_FILTER_HINT =
  'Text, #tag, !high or @key:value. To combine terms: where: #tag is:open due:today'

/** How wide the Tasks filter box is for what it holds. At rest it is the 14rem
 *  it always was. A query longer than that widens it, up to 30rem: a `where:`
 *  query is several terms long, and in a box that stayed 14rem its start
 *  scrolled out of view while the rest was typed. `ch` is the width of a digit,
 *  a little more than a letter of running text, and the 2rem is the box's
 *  padding and room for the caret. The box still shrinks first on a narrow
 *  pane: this is the width it asks for, not one it holds out for.
 *
 *  The view hands this to the box as a CSS variable that a class reads
 *  (`TASK_FILTER_WIDTH_VAR`), never as an inline width. The phone shells give
 *  the same box its full row with a rule of their own, and an inline width
 *  would beat that rule: the box would shrink to 14rem on a phone and the
 *  header would change height with every few characters typed. */
export const TASK_FILTER_WIDTH_VAR = '--tasks-filter-width'

export function taskFilterBoxWidth(query: string): string {
  return `clamp(14rem, calc(${query.length}ch + 2rem), 30rem)`
}

/** Simple substring filter across content, note title, tags, fields, and
 *  priority. Tags match with the leading `#` so `#proj` narrows the way it
 *  reads in a note. `@key:value` fields are stripped from the display content,
 *  so they match against the reassembled token: `@project`, `project:alpha`,
 *  and plain `alpha` all reach a task carrying `@project:alpha`.
 *
 *  A file task (a note with `tags: [task]`) is its whole note, so a `#tag`
 *  written in the note's body narrows to it too, read from `noteTags` (#1008).
 *  Its `tags` hold only the frontmatter list, which is what every parser copy
 *  (MCP, zn, the server) reports, so this widens the filter and nothing else.
 *  A checkbox task keeps to its own line: a tag elsewhere in its note says
 *  nothing about that one task.
 *
 *  A query that starts with `where:` is not a substring: it is the term
 *  grammar in `@shared/task-where` (`where: #proj is:open due:today`), which
 *  the zn TUI shares, so a saved filter picks the same tasks in both. A tag
 *  term reads a file task's body tags as the substring does, or adding
 *  `is:open` to `#client` would drop the task notes `#client` had found.
 *  `today` is the user's local day, for `due:today` and `due:overdue`. */
export function filterTasks(
  tasks: VaultTask[],
  query: string,
  noteTags?: NoteTagsByPath | null,
  today: Date = new Date()
): VaultTask[] {
  const q = query.trim().toLowerCase()
  if (!q) return tasks
  const terms = parseTaskWhere(q)
  if (terms) {
    if (terms.length === 0) return tasks
    return tasks.filter((task) =>
      taskMatchesWhere(task, terms, today, filterableTags(task, noteTags))
    )
  }
  const tagMatches = (tag: string): boolean => `#${tag.toLowerCase()}`.includes(q)
  return tasks.filter((task) => {
    if (task.content.toLowerCase().includes(q)) return true
    if (task.noteTitle.toLowerCase().includes(q)) return true
    if (task.priority && `!${task.priority}`.includes(q)) return true
    if (task.tags.some(tagMatches)) return true
    if (task.fields) {
      for (const [key, value] of Object.entries(task.fields)) {
        if (`@${key}:${value}`.toLowerCase().includes(q)) return true
      }
    }
    if (task.kind === 'file' && noteTags) {
      // The `task` marker itself is left out, as parseTaskFile leaves it out
      // of `tags`: "#task" should not narrow to every file task.
      const bodyTags = noteTags.get(task.sourcePath)
      if (bodyTags?.some((t) => t.toLowerCase() !== TASK_FILE_TAG && tagMatches(t))) return true
    }
    return false
  })
}

/** The tags a `where:` tag term reads: the task's own, and for a file task its
 *  note's body tags too, less the `task` marker (see `filterTasks`). */
function filterableTags(
  task: VaultTask,
  noteTags: NoteTagsByPath | null | undefined
): readonly string[] {
  if (task.kind !== 'file' || !noteTags) return task.tags
  const bodyTags = noteTags.get(task.sourcePath)?.filter((t) => t.toLowerCase() !== TASK_FILE_TAG)
  return bodyTags?.length ? [...task.tags, ...bodyTags] : task.tags
}

export type TaskGroupKey =
  | 'today'
  | 'upcoming'
  | 'undated'
  | 'waiting'
  | 'forwarded'
  | 'done'
  | 'cancelled'

/** Which groups of the Tasks list are folded: a header and no rows. */
export type TaskGroupFolds = Record<TaskGroupKey, boolean>

export interface FlattenedTaskRow {
  kind: 'header' | 'task'
  /** The group the row belongs to: it decides whether a task row is folded away. */
  group: TaskGroupKey
  /** Only set when kind === 'task'. */
  task?: VaultTask
  /** Only set when kind === 'header'. */
  count?: number
  /** Only set when kind === 'header' (today group). */
  overdueCount?: number
}

/** Whether `query` narrows the list at all. A bare `where:` has no terms yet:
 *  it is someone about to type one, and the list should not move for it. */
export function isNarrowingFilter(query: string): boolean {
  if (!query.trim()) return false
  const terms = parseTaskWhere(query)
  return terms === null || terms.length > 0
}

/** The most matches a group may hold and still be opened by a filter (see
 *  `foldsUnderFilter`). The list draws every row it shows, and a vault can
 *  have thousands of finished tasks: the first letter of a filter must not
 *  draw them all. Past this the group stays folded, with its count on the
 *  header, one click from open. */
export const FILTER_OPENS_UP_TO = 200

/**
 * Which groups are folded while `query` is the filter.
 *
 * Done, Forwarded and Cancelled start folded because, unfiltered, they are
 * usually noise. Under a filter they are the answer as often as not: `#proj`
 * read "3 of 12" over two rows, with the third match folded away in Done. So
 * a group nobody chose to fold opens while a filter has matches in it. A
 * group the user folded or opened themselves (`chosen`) stays as they left
 * it, filter or no filter, and so does any group whose fold is not the
 * list's own starting one.
 */
export function foldsUnderFilter(
  folds: TaskGroupFolds,
  chosen: ReadonlySet<TaskGroupKey>,
  groups: VaultTaskGroups,
  query: string
): TaskGroupFolds {
  if (!isNarrowingFilter(query)) return folds
  const next = { ...folds }
  for (const key of Object.keys(folds) as TaskGroupKey[]) {
    if (!folds[key] || chosen.has(key)) continue
    const matches = groups[key].length
    if (matches > 0 && matches <= FILTER_OPENS_UP_TO) next[key] = false
  }
  return next
}

/** Flatten grouped tasks into a linear list for cursor navigation. Collapsed
 *  groups still show a header but no task rows. Today keeps its header when
 *  it is empty, as the place the day's tasks will appear; under a filter
 *  (`filtering`) an empty Today is only a header over nothing, and is left out
 *  like every other empty group. */
export function flattenRows(
  groups: VaultTaskGroups,
  collapsed: TaskGroupFolds,
  filtering = false
): FlattenedTaskRow[] {
  const rows: FlattenedTaskRow[] = []
  const push = (
    group: FlattenedTaskRow['group'],
    tasks: VaultTask[],
    extras?: Partial<FlattenedTaskRow>
  ): void => {
    if (tasks.length === 0 && (group !== 'today' || filtering)) return
    rows.push({
      kind: 'header',
      group,
      count: tasks.length,
      ...extras
    })
    if (collapsed[group]) return
    for (const t of tasks) rows.push({ kind: 'task', group, task: t })
  }
  push('today', groups.today, { overdueCount: groups.overdueCount })
  push('upcoming', groups.upcoming)
  push('undated', groups.undated)
  push('waiting', groups.waiting)
  push('forwarded', groups.forwarded)
  push('done', groups.done)
  push('cancelled', groups.cancelled)
  return rows
}

export interface TasksRender {
  rows: FlattenedTaskRow[]
  groups: VaultTaskGroups
  filtered: VaultTask[]
  /** The folds the rows were built with: `collapsed`, or what a filter made of it. */
  folds: TaskGroupFolds
}

/** Order tasks by their note's line order: grouped by note (path), then by
 *  task index within the note. The note's markdown is the single source of
 *  truth for task order, so reordering lines in a note (or from the Tasks list)
 *  is reflected here directly. */
function sortByFileOrder(tasks: VaultTask[]): VaultTask[] {
  return tasks.slice().sort((a, b) => {
    if (a.sourcePath !== b.sourcePath) return a.sourcePath < b.sourcePath ? -1 : 1
    return a.taskIndex - b.taskIndex
  })
}

/** Re-sort every group by file order (see `sortByFileOrder`). */
export function applyFileOrder(groups: VaultTaskGroups): VaultTaskGroups {
  return {
    ...groups,
    today: sortByFileOrder(groups.today),
    upcoming: sortByFileOrder(groups.upcoming),
    undated: sortByFileOrder(groups.undated),
    waiting: sortByFileOrder(groups.waiting),
    forwarded: sortByFileOrder(groups.forwarded),
    done: sortByFileOrder(groups.done),
    cancelled: sortByFileOrder(groups.cancelled)
  }
}

const PRIORITY_RANK: Record<NonNullable<VaultTask['priority']>, number> = { high: 0, med: 1, low: 2 }

/** High, then medium, then low, then none; ties by due date (none last), then
 *  note order, so tasks of one priority keep a stable, readable order. */
function sortByPriority(tasks: VaultTask[]): VaultTask[] {
  const rank = (task: VaultTask) => (task.priority ? PRIORITY_RANK[task.priority] : 3)
  return sortByFileOrder(tasks).sort((a, b) => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b)
    const ad = a.due ?? '9999-99-99'
    const bd = b.due ?? '9999-99-99'
    return ad === bd ? 0 : ad < bd ? -1 : 1
  })
}

/** Order by priority, still grouped by date (#989). Only the live groups
 *  re-sort; forwarded, done and cancelled keep note order, since priority no
 *  longer says what to do next there. */
export function applyPriorityOrder(groups: VaultTaskGroups): VaultTaskGroups {
  const byNote = applyFileOrder(groups)
  return {
    ...byNote,
    today: sortByPriority(groups.today),
    upcoming: sortByPriority(groups.upcoming),
    undated: sortByPriority(groups.undated),
    waiting: sortByPriority(groups.waiting)
  }
}

/** One-stop computation used by TasksView: takes raw tasks + filter + today
 *  and returns everything the view needs. Within each group, tasks follow the
 *  note's line order so editor / list reordering is reflected, or priority
 *  when the list's Order says so (#989). */
export function computeTasksRender(
  tasks: VaultTask[],
  filter: string,
  today: Date,
  collapsed: TaskGroupFolds,
  order: 'note' | 'priority' = 'note',
  noteTags?: NoteTagsByPath | null,
  /** The groups whose fold the user set themselves. Given, a filter opens the
   *  other folded groups that hold matches (`foldsUnderFilter`); left out, the
   *  folds are used as they are. */
  chosenFolds?: ReadonlySet<TaskGroupKey>
): TasksRender {
  const filtered = filterTasks(tasks, filter, noteTags, today)
  const grouped = groupTasks(filtered, today)
  const groups = order === 'priority' ? applyPriorityOrder(grouped) : applyFileOrder(grouped)
  const folds = chosenFolds ? foldsUnderFilter(collapsed, chosenFolds, groups, filter) : collapsed
  const rows = flattenRows(groups, folds, isNarrowingFilter(filter))
  return { rows, groups, filtered, folds }
}

export { isOverdue }
