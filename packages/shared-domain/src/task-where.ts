/**
 * The `where:` grammar of the Tasks filter.
 *
 * A Tasks filter is one substring by default: the whole query has to appear
 * in the task's text, note title, a tag, a priority or a field. A query that
 * starts with `where:` is read as terms instead, split on whitespace, and a
 * task has to satisfy every one of them:
 *
 *   where: #proj/test is:open due:today -meeting
 *
 *   word            the task's text or its note title contains it
 *   #tag  tag:x     a tag contains it
 *   note:x  in:x    the note title contains it
 *   due:today | overdue | none | any | 2026-12   (a date matches by prefix)
 *   priority:high | med | low | none             (also prio: and p:)
 *   status:x        the task's status, or its `@status:` field
 *   folder:inbox    the system folder the note lives in
 *   is:open | done | checked | waiting | progress | in-progress | cancelled
 *   key:value       any other key is an `@key:value` field, matched whole
 *   -term           any of the above, negated
 *
 * The zn TUI had this grammar first (`taskMatchesTerm` in its
 * internal/tui/views_tasks.go), and a saved filter is one line of config.toml
 * that both apps read. Until the desktop read the grammar too, a `where:`
 * filter saved in the terminal was a chip here that matched nothing. So this
 * is a mirror, not a design: a term means here exactly what it means there,
 * its odd corners included (`@project:alpha` is not a field term, the key is
 * `project`; `priority:medium` matches nothing, the value is `med`). Change
 * one, change both. `task-where.cases.json` is the table both sides can run.
 *
 * Dates read the deadline (`taskDeadline`), as lateness does everywhere else:
 * a planned day is where a task sits, not when it is due.
 */
import type { VaultTask } from '@zennotes/bridge-contract/tasks'
import { taskDeadline } from './task-planning'
import { isOverdue, isTaskOpen, toIsoDateLocal } from './tasks'

export const TASK_WHERE_PREFIX = 'where:'

/**
 * The terms of a `where:` query, lower-cased, or null when `query` is an
 * ordinary substring filter. A bare `where:` has no terms and narrows nothing.
 */
export function parseTaskWhere(query: string): string[] | null {
  const q = query.trim().toLowerCase()
  if (!q.startsWith(TASK_WHERE_PREFIX)) return null
  const rest = q.slice(TASK_WHERE_PREFIX.length).trim()
  return rest ? rest.split(/\s+/) : []
}

/** `fields[key]`, own keys only: `constructor:x` is a query someone can type. */
function fieldValue(task: VaultTask, key: string): string | undefined {
  const fields = task.fields
  if (!fields || !Object.prototype.hasOwnProperty.call(fields, key)) return undefined
  const value = fields[key]
  return typeof value === 'string' ? value : undefined
}

function equalsFold(value: string | undefined, wanted: string): boolean {
  return value !== undefined && value.toLowerCase() === wanted
}

/**
 * Whether `task` satisfies one lower-cased term. `tags` is what a tag term
 * reads, the task's own tags unless the caller knows more (a task note's body
 * tags, #1008).
 */
export function taskMatchesWhereTerm(
  task: VaultTask,
  rawTerm: string,
  today: Date,
  tags: readonly string[] = task.tags
): boolean {
  let term = rawTerm
  let negate = false
  if (term.length > 1 && term.startsWith('-')) {
    negate = true
    term = term.slice(1)
  }
  const hasTag = (needle: string): boolean =>
    tags.some((tag) => tag.toLowerCase().includes(needle))

  const colon = term.indexOf(':')
  const key = colon === -1 ? '' : term.slice(0, colon)
  const value = colon === -1 ? '' : term.slice(colon + 1)
  let match = false
  if (value) {
    switch (key) {
      case 'tag':
      case '#':
        match = hasTag(value)
        break
      case 'note':
      case 'in':
        match = task.noteTitle.toLowerCase().includes(value)
        break
      case 'due': {
        const due = taskDeadline(task) ?? ''
        if (value === 'today') match = due === toIsoDateLocal(today)
        else if (value === 'overdue') match = isOverdue(task, today)
        else if (value === 'none') match = due === ''
        else if (value === 'any') match = due !== ''
        else match = due.startsWith(value)
        break
      }
      case 'priority':
      case 'prio':
      case 'p':
        match = task.priority === value || (value === 'none' && !task.priority)
        break
      case 'status':
        match = equalsFold(task.status, value) || equalsFold(fieldValue(task, 'status'), value)
        break
      case 'folder':
        match = task.noteFolder.toLowerCase() === value
        break
      case 'is':
        if (value === 'done' || value === 'checked') match = task.checked
        else if (value === 'open') match = isTaskOpen(task)
        else if (value === 'waiting') match = task.waiting
        else if (value === 'progress' || value === 'in-progress') match = task.inProgress
        else if (value === 'cancelled') match = task.cancelled
        break
      default:
        match = equalsFold(fieldValue(task, key), value)
    }
  } else if (term.startsWith('#')) {
    match = hasTag(term.slice(1))
  } else {
    match =
      task.content.toLowerCase().includes(term) || task.noteTitle.toLowerCase().includes(term)
  }
  return negate ? !match : match
}

/** Whether `task` satisfies every term of a parsed `where:` query. */
export function taskMatchesWhere(
  task: VaultTask,
  terms: readonly string[],
  today: Date,
  tags: readonly string[] = task.tags
): boolean {
  return terms.every((term) => taskMatchesWhereTerm(task, term, today, tags))
}
