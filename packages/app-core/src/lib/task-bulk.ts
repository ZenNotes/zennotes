import { TASK_LINE_RE, type TaskPriority as TaskLinePriority } from '@shared/tasklists'
import { toIsoDateLocal, type VaultTask } from '@shared/tasks'
import { plannedDay } from '@shared/task-planning'
import type { ContextMenuItem } from '../components/ContextMenu'
import type { TaskWritten } from '../store'
import { taskWriteBlock, useStore } from '../store'
import { DATE_PROMPT_CLEAR, promptDate } from './date-prompt-requests'
import { buildForwardTasksPrompt } from './forward-task'
import { promptApp } from './prompt-requests'
import { canPlanTask, planTask } from './task-context-menu'
import { useToastStore } from './toast'

/**
 * Bulk actions for the tasks selected in the Tasks list (#1123).
 *
 * Every action goes through the store actions one task already uses (the
 * keyboard's `x`, `c`, `i`, the menu's due dates and priorities, Forward),
 * so a bulk change writes exactly what the same change made one at a time
 * would. What this module adds is the part that only exists with several
 * tasks: which of them an action applies to, and the order the writes go in.
 *
 * The order is the one thing that can corrupt a note. A task is addressed by
 * its index among its note's tasks, and checking off a recurring task writes
 * its next occurrence above it, so every task after it in that note moves
 * down one. The writes for one note therefore go one at a time, last task
 * first: whatever an edit inserts lands at or after the task it edits, below
 * every task still waiting its turn. Different notes cannot disturb each
 * other and run side by side, except Forward, whose copies all land in one
 * note and so go strictly one after another.
 *
 * Forward is also the one action that runs first task first. It rewrites
 * its tasks' lines in place (the `[>]` and the link, the subtree's boxes)
 * and inserts nothing in the source, so no order is unsafe there; but each
 * copy is added after the last one in the destination, so first to last is
 * what keeps the copies in the order the tasks had.
 */

export type BulkTaskAction =
  | { kind: 'done' }
  | { kind: 'start' }
  | { kind: 'cancel' }
  | { kind: 'waiting' }
  | { kind: 'due'; due: string | null }
  | { kind: 'plan'; day: string | null }
  | { kind: 'priority'; priority: TaskLinePriority | null }
  | { kind: 'forward'; targetPath: string }

/** One write of a bulk action: the task, and what it becomes. */
export interface BulkTaskStep {
  task: VaultTask
  /** For the state actions (done, start, cancel, waiting): the state the
   *  task ends in. The other actions carry their value on the action. */
  on: boolean
}

export interface BulkTaskPlan {
  action: BulkTaskAction
  /** Grouped by note, and within a note last task first; Forward's first
   *  task first (see above). */
  steps: BulkTaskStep[]
  /** For the state actions: whether the batch turns the state on (some task
   *  lacks it) or off (every task that can have it already does). */
  on: boolean
}

/** A forwarded task is a record of where the work went; nothing in a bulk
 *  action changes one. */
const live = (task: VaultTask): boolean => !task.forwarded

/** Open work: not done, cancelled or forwarded. */
const open = (task: VaultTask): boolean => !task.checked && !task.cancelled && !task.forwarded

interface StateRule {
  /** The tasks the action can change at all. */
  eligible: (task: VaultTask) => boolean
  /** Whether the task has the state now. */
  has: (task: VaultTask) => boolean
  /** The tasks that can take the state when the batch turns it ON. Turning it
   *  off touches only the tasks that have it. */
  canTake: (task: VaultTask) => boolean
}

/**
 * The state actions toggle like their single-task keys, decided for the batch
 * as a whole: if any selected task lacks the state, the batch sets it on the
 * ones that lack it; only when every one already has it does the batch take it
 * off. A selection with one task undone and nine done is "finish the last
 * one", never "reopen nine".
 *
 * Done leaves cancelled tasks out: `x` over a range that crosses an abandoned
 * task must not record it as finished. Start and @waiting are for open work.
 * Cancel takes open tasks; un-cancelling takes the cancelled ones.
 */
const STATE_RULES: Record<'done' | 'start' | 'cancel' | 'waiting', StateRule> = {
  done: {
    eligible: (t) => live(t) && !t.cancelled,
    has: (t) => t.checked,
    canTake: open
  },
  start: {
    eligible: (t) => open(t),
    has: (t) => t.inProgress,
    canTake: open
  },
  cancel: {
    eligible: (t) => live(t) && !t.checked,
    has: (t) => t.cancelled,
    canTake: open
  },
  waiting: {
    eligible: (t) => open(t),
    has: (t) => t.waiting,
    canTake: open
  }
}

/** Notes in first-seen order; within each, the highest task index first, or
 *  with `ascending` (Forward) the lowest. */
function orderForWrites(steps: BulkTaskStep[], ascending = false): BulkTaskStep[] {
  const byPath = new Map<string, BulkTaskStep[]>()
  for (const step of steps) {
    const list = byPath.get(step.task.sourcePath)
    if (list) list.push(step)
    else byPath.set(step.task.sourcePath, [step])
  }
  const out: BulkTaskStep[] = []
  for (const list of byPath.values()) {
    out.push(
      ...list.sort((a, b) =>
        ascending ? a.task.taskIndex - b.task.taskIndex : b.task.taskIndex - a.task.taskIndex
      )
    )
  }
  return out
}

/** Distinct tasks, by id, in the order given. */
function distinct(tasks: readonly VaultTask[]): VaultTask[] {
  const seen = new Set<string>()
  return tasks.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)))
}

/**
 * Forwarding a task carries its subtree with it (#611), so a selected subtask
 * of a selected task is already on its way: forwarding it too would put a
 * second copy in the destination. `allTasks` resolves the parent chain, which
 * may pass through tasks that are not selected.
 */
function withoutCarriedSubtasks(
  tasks: VaultTask[],
  allTasks: readonly VaultTask[]
): VaultTask[] {
  const selected = new Set(tasks.map((t) => t.id))
  const byId = new Map(allTasks.map((t) => [t.id, t]))
  return tasks.filter((task) => {
    let parentId = task.parentId
    const visited = new Set<string>()
    while (parentId && !visited.has(parentId)) {
      if (selected.has(parentId)) return false
      visited.add(parentId)
      parentId = byId.get(parentId)?.parentId
    }
    return true
  })
}

/**
 * What a bulk action would write, without writing it: the tasks it applies
 * to, in write order. Tasks it would leave as they are (a priority they
 * already have, a forwarded record) are not in it, so `steps.length` is the
 * number of tasks that change.
 */
export function planBulkTaskAction(
  tasks: readonly VaultTask[],
  action: BulkTaskAction,
  allTasks: readonly VaultTask[] = tasks
): BulkTaskPlan {
  const unique = distinct(tasks)
  switch (action.kind) {
    case 'done':
    case 'start':
    case 'cancel':
    case 'waiting': {
      const rule = STATE_RULES[action.kind]
      const eligible = unique.filter(rule.eligible)
      const on = eligible.some((t) => !rule.has(t) && rule.canTake(t))
      const steps = eligible
        .filter((t) => (on ? !rule.has(t) && rule.canTake(t) : rule.has(t)))
        .map((task) => ({ task, on }))
      return { action, on, steps: orderForWrites(steps) }
    }
    case 'due': {
      const steps = unique
        .filter(live)
        // An inferred date is the daily note's, not one written on the line:
        // writing that same day still puts it there, and clearing finds
        // nothing on the line to clear (the single-task menu's rules).
        .filter((t) =>
          action.due === null ? Boolean(t.due) && !t.dueInferred : t.due !== action.due || t.dueInferred === true
        )
        .map((task) => ({ task, on: true }))
      return { action, on: true, steps: orderForWrites(steps) }
    }
    case 'plan': {
      const steps = unique
        .filter((t) => canPlanTask(t) && (plannedDay(t) ?? null) !== action.day)
        .map((task) => ({ task, on: true }))
      return { action, on: true, steps: orderForWrites(steps) }
    }
    case 'priority': {
      const steps = unique
        .filter(live)
        .filter((t) => (t.priority ?? null) !== action.priority)
        .map((task) => ({ task, on: true }))
      return { action, on: true, steps: orderForWrites(steps) }
    }
    case 'forward': {
      // Forwarding carries open work on; a whole-note task has no line to
      // flip, and a task already in the destination has nowhere to go.
      const movable = unique.filter(
        (t) => open(t) && t.kind !== 'file' && t.sourcePath !== action.targetPath
      )
      const steps = withoutCarriedSubtasks(movable, allTasks).map((task) => ({ task, on: true }))
      return { action, on: true, steps: orderForWrites(steps, true) }
    }
  }
}

function plural(n: number, word = 'task'): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/** The toast a finished bulk action leaves, or null when it changed nothing.
 *  `changed` is how many of the plan's tasks it did change, all of them by
 *  default. */
export function bulkTaskSummary(
  plan: BulkTaskPlan,
  targetTitle?: string,
  changed: number = plan.steps.length
): string | null {
  const n = changed
  if (n === 0) return null
  const tasks = plural(n)
  const { action } = plan
  switch (action.kind) {
    case 'done':
      return plan.on ? `Marked ${tasks} done` : `Marked ${tasks} not done`
    case 'start':
      return plan.on ? `Started ${tasks}` : `Set ${tasks} back to open`
    case 'cancel':
      return plan.on ? `Cancelled ${tasks}` : `Un-cancelled ${tasks}`
    case 'waiting':
      return plan.on ? `Marked ${tasks} @waiting` : `Cleared @waiting on ${tasks}`
    case 'due':
      return action.due ? `${tasks} due ${action.due}` : `Cleared the due date on ${tasks}`
    case 'plan':
      return action.day ? `Planned ${tasks} for ${action.day}` : `Took the plan off ${tasks}`
    case 'priority':
      return action.priority
        ? `${tasks}: priority ${action.priority === 'med' ? 'medium' : action.priority}`
        : `Cleared the priority on ${tasks}`
    case 'forward':
      return `Forwarded ${tasks} to ${targetTitle ?? action.targetPath}`
  }
}

/** The store call for one step: true when it changed the note. A step that
 *  throws (a read the store did not guard) changed nothing, and must not
 *  stop the steps of the other notes or reject the batch. */
async function runStep(step: BulkTaskStep, action: BulkTaskAction): Promise<boolean> {
  try {
    return (await callStep(step, action)) === true
  } catch (err) {
    console.error('bulk task step failed', err)
    return false
  }
}

function callStep(step: BulkTaskStep, action: BulkTaskAction): Promise<TaskWritten> {
  const store = useStore.getState()
  const { task } = step
  switch (action.kind) {
    // The state actions are the single-task toggles, called only on tasks
    // whose state differs from the batch's, so each toggle sets it. Done in
    // particular must be the toggle: it is what writes a recurring task's
    // next occurrence (#1036).
    case 'done':
      return store.toggleTaskFromList(task)
    case 'start':
      return store.startTaskFromList(task)
    case 'cancel':
      return store.cancelTaskFromList(task)
    case 'waiting':
      return store.applyTaskMutation(task, { kind: 'set-waiting', waiting: step.on })
    case 'due':
      return store.applyTaskMutation(task, { kind: 'set-due', due: action.due })
    case 'plan':
      return planTask(task, action.day)
    case 'priority':
      return store.applyTaskMutation(task, { kind: 'set-priority', priority: action.priority })
    case 'forward':
      return store.forwardTask(task, action.targetPath)
  }
}

/** What a bulk action did: how many tasks it changed, and how many of the
 *  ones it set out to change it could not (a write that failed or was
 *  refused). A dismissed picker or an action with nothing to do is 0 and 0. */
export interface BulkOutcome {
  changed: number
  failed: number
}

export const NO_BULK_CHANGE: BulkOutcome = { changed: 0, failed: 0 }

export interface BulkRunOptions {
  /** Called with the plan just before its writes start: the list uses it to
   *  hold tasks being checked off in place, as a single `x` does. */
  beforeRun?: (plan: BulkTaskPlan) => void
}

/**
 * Carry out a bulk action and say what it did. Notes run side by side, a
 * note's own writes in plan order; Forward runs every write in turn (see the
 * module comment). A write the store refuses outright (a folder operation is
 * running) is asked about once, before the first step, so the batch says so
 * once and changes nothing. The toast counts the writes that happened, never
 * the plan.
 */
export async function runBulkTaskAction(
  tasks: readonly VaultTask[],
  action: BulkTaskAction,
  options: BulkRunOptions = {}
): Promise<BulkOutcome> {
  const toast = useToastStore.getState().addToast
  const plan = planBulkTaskAction(tasks, action, useStore.getState().vaultTasks)
  if (plan.steps.length === 0) {
    toast(nothingToChange(action), 'info')
    return NO_BULK_CHANGE
  }
  const block = taskWriteBlock()
  if (block) {
    toast(block.message, block.kind)
    return NO_BULK_CHANGE
  }
  options.beforeRun?.(plan)
  let changed = 0
  if (action.kind === 'forward') {
    for (const step of plan.steps) if (await runStep(step, action)) changed++
  } else {
    const byPath = new Map<string, BulkTaskStep[]>()
    for (const step of plan.steps) {
      const list = byPath.get(step.task.sourcePath)
      if (list) list.push(step)
      else byPath.set(step.task.sourcePath, [step])
    }
    const counts = await Promise.all(
      [...byPath.values()].map(async (steps) => {
        let n = 0
        for (const step of steps) if (await runStep(step, action)) n++
        return n
      })
    )
    changed = counts.reduce((a, b) => a + b, 0)
  }
  const failed = plan.steps.length - changed
  const target =
    action.kind === 'forward'
      ? useStore.getState().notes.find((n) => n.path === action.targetPath)?.title
      : undefined
  const message = bulkTaskSummary(plan, target, changed)
  if (failed === 0) {
    if (message) toast(message, 'success')
  } else {
    const missed = `${plural(failed)} could not be changed`
    toast(message ? `${message}; ${missed}` : `The ${missed}`, 'error')
  }
  return { changed, failed }
}

function nothingToChange(action: BulkTaskAction): string {
  if (action.kind === 'forward') return 'None of the selected tasks can be forwarded there'
  if (action.kind === 'plan') return 'None of the selected tasks can be planned'
  return 'Nothing to change in the selected tasks'
}

function selectionLabel(tasks: readonly VaultTask[]): string {
  return plural(tasks.length, 'selected task')
}

/** Due date… for a selection: one calendar, opened on the cursor task's date. */
export async function chooseBulkDueDate(
  tasks: readonly VaultTask[],
  today: Date = new Date()
): Promise<BulkOutcome> {
  if (tasks.length === 0) return NO_BULK_CHANGE
  const iso = await promptDate({
    title: 'Due date',
    description: selectionLabel(tasks),
    initialDate: tasks[0].due ?? toIsoDateLocal(today),
    okLabel: 'Set due date'
  })
  if (!iso) return NO_BULK_CHANGE
  return runBulkTaskAction(tasks, { kind: 'due', due: iso })
}

/** Plan for… for a selection: one calendar, with Clear to take the plans off. */
export async function chooseBulkPlannedDay(
  tasks: readonly VaultTask[],
  today: Date = new Date()
): Promise<BulkOutcome> {
  const plannable = tasks.filter(canPlanTask)
  if (plannable.length === 0) {
    useToastStore.getState().addToast('None of the selected tasks can be planned', 'info')
    return NO_BULK_CHANGE
  }
  const iso = await promptDate({
    title: 'Plan for',
    description: selectionLabel(plannable),
    initialDate: plannedDay(plannable[0]) ?? toIsoDateLocal(today),
    okLabel: 'Plan',
    clearLabel: plannable.some((t) => plannedDay(t)) ? 'Clear' : undefined
  })
  if (!iso) return NO_BULK_CHANGE
  return runBulkTaskAction(plannable, { kind: 'plan', day: iso === DATE_PROMPT_CLEAR ? null : iso })
}

/** Forward to note… for a selection: one picker, every task to the same note. */
export async function forwardTasksWithPicker(tasks: readonly VaultTask[]): Promise<BulkOutcome> {
  const movable = tasks.filter((t) => open(t) && t.kind !== 'file')
  if (movable.length === 0) {
    useToastStore.getState().addToast('None of the selected tasks can be forwarded', 'info')
    return NO_BULK_CHANGE
  }
  const prompt = buildForwardTasksPrompt(movable, useStore.getState().notes)
  if (!prompt) {
    useToastStore.getState().addToast('There are no other notes to forward these tasks to', 'info')
    return NO_BULK_CHANGE
  }
  const chosen = await promptApp(prompt.options)
  if (!chosen) return NO_BULK_CHANGE
  const targetPath = prompt.resolveTargetPath(chosen)
  if (!targetPath) return NO_BULK_CHANGE
  return runBulkTaskAction(movable, { kind: 'forward', targetPath })
}

function addDaysIso(today: Date, n: number): string {
  return toIsoDateLocal(new Date(today.getFullYear(), today.getMonth(), today.getDate() + n))
}

export interface BulkTaskMenuOptions extends BulkRunOptions {
  today?: Date
  /** Show the Vim keys beside the actions that have one (see TaskMenuOptions). */
  showKeyHints?: boolean
  /** Called once an action finished, with what it did (nothing when a picker
   *  was dismissed), so the view can drop the selection. */
  onDone?: (outcome: BulkOutcome) => void
  /** Runs an action in place of the menu awaiting it itself, so the view can
   *  keep one batch at a time and decide about the selection. */
  runner?: (work: () => Promise<BulkOutcome>) => void
  onClearSelection: () => void
}

/**
 * The menu for a selection: the single-task menu's actions that make sense for
 * many tasks at once, each labelled for what the batch will do. Left out on
 * purpose: Open note and Edit (one task's), Repeat and Remind (a rule is
 * chosen per task), and Delete (several notes' lines gone at once deserves
 * more than a menu click).
 */
export function buildBulkTaskMenuItems(
  tasks: readonly VaultTask[],
  options: BulkTaskMenuOptions
): ContextMenuItem[] {
  const { today = new Date(), showKeyHints = true, onDone, onClearSelection, beforeRun, runner } = options
  const key = (k: string): string | undefined => (showKeyHints ? k : undefined)
  const run = (work: () => Promise<BulkOutcome>) => async (): Promise<void> => {
    if (runner) runner(work)
    else onDone?.(await work())
  }
  const act = (action: BulkTaskAction) => run(() => runBulkTaskAction(tasks, action, { beforeRun }))
  const state = (kind: 'done' | 'start' | 'cancel' | 'waiting'): BulkTaskPlan =>
    planBulkTaskAction(tasks, { kind })
  const done = state('done')
  const start = state('start')
  const cancel = state('cancel')
  const waiting = state('waiting')
  const count = (plan: BulkTaskPlan): string | undefined =>
    plan.steps.length > 0 ? String(plan.steps.length) : undefined
  const dueIn = (n: number): string => addDaysIso(today, n)
  const anyDue = tasks.some((t) => t.due && !t.dueInferred)
  const anyPlan = tasks.some((t) => plannedDay(t))
  const anyPriority = tasks.some((t) => t.priority)

  return [
    {
      label: done.on ? 'Mark done' : 'Mark not done',
      hint: key('x'),
      mark: count(done),
      disabled: done.steps.length === 0,
      onSelect: act({ kind: 'done' })
    },
    {
      label: start.on ? 'Mark in progress' : 'Set back to open',
      hint: key('i'),
      mark: count(start),
      disabled: start.steps.length === 0,
      onSelect: act({ kind: 'start' })
    },
    {
      label: cancel.on ? 'Cancel tasks' : 'Un-cancel tasks',
      hint: key('c'),
      mark: count(cancel),
      disabled: cancel.steps.length === 0,
      onSelect: act({ kind: 'cancel' })
    },
    {
      label: waiting.on ? 'Mark @waiting' : 'Clear @waiting',
      mark: count(waiting),
      disabled: waiting.steps.length === 0,
      onSelect: act({ kind: 'waiting' })
    },
    {
      label: 'Forward to note…',
      hint: key('>'),
      disabled: !tasks.some((t) => open(t) && t.kind !== 'file'),
      onSelect: run(() => forwardTasksWithPicker(tasks))
    },
    { kind: 'separator' },
    { label: 'Due today', mark: dueIn(0), onSelect: act({ kind: 'due', due: dueIn(0) }) },
    { label: 'Due tomorrow', mark: dueIn(1), onSelect: act({ kind: 'due', due: dueIn(1) }) },
    { label: 'Due next week', mark: dueIn(7), onSelect: act({ kind: 'due', due: dueIn(7) }) },
    { label: 'Choose a date…', hint: key('@'), onSelect: run(() => chooseBulkDueDate(tasks, today)) },
    ...(anyDue
      ? [{ label: 'Clear due date', onSelect: act({ kind: 'due', due: null }) } satisfies ContextMenuItem]
      : []),
    {
      label: 'Plan for today',
      hint: key('p'),
      disabled: !tasks.some(canPlanTask),
      onSelect: act({ kind: 'plan', day: toIsoDateLocal(today) })
    },
    {
      label: 'Plan for…',
      disabled: !tasks.some(canPlanTask),
      onSelect: run(() => chooseBulkPlannedDay(tasks, today))
    },
    ...(anyPlan
      ? [{ label: 'Clear plan', onSelect: act({ kind: 'plan', day: null }) } satisfies ContextMenuItem]
      : []),
    { kind: 'separator' },
    { label: 'Priority: high', onSelect: act({ kind: 'priority', priority: 'high' }) },
    { label: 'Priority: medium', onSelect: act({ kind: 'priority', priority: 'med' }) },
    { label: 'Priority: low', onSelect: act({ kind: 'priority', priority: 'low' }) },
    {
      label: 'Clear priority',
      disabled: !anyPriority,
      onSelect: act({ kind: 'priority', priority: null })
    },
    { kind: 'separator' },
    { label: 'Clear selection', onSelect: onClearSelection }
  ]
}

/**
 * A key for each task that names the same task after its note is renumbered,
 * for the list's selection and its check-off hold (#1123).
 *
 * A task's id is its note and its index among the note's tasks, so any write
 * that adds or moves a line above it (a recurring task's next occurrence, a
 * Shift+J/K reorder, an edit from elsewhere) gives its id to another task. The
 * key is the note and the line's text with the checkbox read as open (the
 * parser's own task-line grammar, so a task in a quote or callout counts), so
 * checking a task off or starting it keeps its key, while a line whose words
 * or fields changed is no longer the task that was selected. That is the
 * point for a recurring task: neither its done record nor its next occurrence
 * is the line that was picked, so a second `x` cannot reach either.
 *
 * A subtask's key also carries its parents' lines. Subtasks repeat their
 * words more than anything ("Review" under every project), and a recurring
 * check-off copies its subtree, so identical lines told apart by order alone
 * would shift whenever one is added above. Lines identical down to their
 * parents are told apart by order. A task note (frontmatter only) keeps its
 * id, which no write moves.
 */
export function taskSelectionKeys(tasks: readonly VaultTask[]): Map<string, string> {
  const keys = new Map<string, string>()
  const lineOf = new Map<string, string>()
  const byId = new Map<string, VaultTask>()
  const byPath = new Map<string, VaultTask[]>()
  for (const task of tasks) {
    if (task.kind === 'file') {
      keys.set(task.id, task.id)
      continue
    }
    byId.set(task.id, task)
    lineOf.set(task.id, task.rawText.replace(TASK_LINE_RE, '$1 $3').trim())
    const list = byPath.get(task.sourcePath)
    if (list) list.push(task)
    else byPath.set(task.sourcePath, [task])
  }
  const chain = (task: VaultTask): string => {
    const lines = [lineOf.get(task.id)!]
    const visited = new Set([task.id])
    let parent = task.parentId ? byId.get(task.parentId) : undefined
    while (parent && !visited.has(parent.id)) {
      visited.add(parent.id)
      lines.unshift(lineOf.get(parent.id)!)
      parent = parent.parentId ? byId.get(parent.parentId) : undefined
    }
    return lines.join('\u0001')
  }
  for (const [path, list] of byPath) {
    const seen = new Map<string, number>()
    for (const task of [...list].sort((a, b) => a.taskIndex - b.taskIndex)) {
      const line = chain(task)
      const nth = seen.get(line) ?? 0
      seen.set(line, nth + 1)
      keys.set(task.id, `${path}\u0000${line}\u0000${nth}`)
    }
  }
  return keys
}
