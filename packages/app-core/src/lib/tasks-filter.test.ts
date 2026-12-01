import { describe, it, expect } from 'vitest'
import { parseTaskFile, type VaultTask, type VaultTaskGroups } from '@shared/tasks'
import {
  FILTER_OPENS_UP_TO,
  applyFileOrder,
  applyPriorityOrder,
  computeTasksRender,
  filterTasks,
  flattenRows,
  foldsUnderFilter,
  isNarrowingFilter,
  noteTagsByPath,
  type TaskGroupFolds,
  type TaskGroupKey
} from './tasks-filter'

function task(sourcePath: string, taskIndex: number, overrides?: Partial<VaultTask>): VaultTask {
  return {
    id: `${sourcePath}#${taskIndex}`,
    sourcePath,
    noteTitle: sourcePath.replace(/\.md$/, ''),
    noteFolder: 'inbox',
    lineNumber: taskIndex,
    taskIndex,
    rawText: '- [ ] x',
    content: `${sourcePath}:${taskIndex}`,
    checked: false,
    forwarded: false,
    cancelled: false,
    inProgress: false,
    waiting: false,
    tags: [],
    ...overrides
  }
}

function groups(today: VaultTask[]): VaultTaskGroups {
  return { today, upcoming: [], undated: [], waiting: [], done: [], forwarded: [], cancelled: [], overdueCount: 0 }
}

describe('filterTasks', () => {
  it('returns the same array untouched for a blank query', () => {
    const input = [task('a.md', 0)]
    expect(filterTasks(input, '')).toBe(input)
    expect(filterTasks(input, '   ')).toBe(input)
  })

  it('matches content and note title case-insensitively', () => {
    const a = task('plans.md', 0, { content: 'Draft the Launch email' })
    const b = task('journal.md', 0, { content: 'water the plants' })
    expect(filterTasks([a, b], 'launch')).toEqual([a])
    expect(filterTasks([a, b], 'JOURNAL')).toEqual([b])
  })

  it('matches tags with and without the leading #', () => {
    const a = task('a.md', 0, { tags: ['project-alpha'] })
    const b = task('a.md', 1, { tags: ['infra'] })
    expect(filterTasks([a, b], '#project-alpha')).toEqual([a])
    expect(filterTasks([a, b], 'infra')).toEqual([b])
  })

  it('matches @key:value fields by token, pair, key, or value', () => {
    const a = task('a.md', 0, { fields: { project: 'alpha' } })
    const b = task('a.md', 1, { fields: { project: 'beta', sprint: '24' } })
    const c = task('a.md', 2)
    const all = [a, b, c]
    expect(filterTasks(all, '@project:alpha')).toEqual([a])
    expect(filterTasks(all, 'project:beta')).toEqual([b])
    expect(filterTasks(all, '@project')).toEqual([a, b])
    expect(filterTasks(all, 'alpha')).toEqual([a])
    expect(filterTasks(all, '@sprint:24')).toEqual([b])
  })

  it('matches priority through the ! prefix', () => {
    const a = task('a.md', 0, { priority: 'high' })
    const b = task('a.md', 1)
    expect(filterTasks([a, b], '!high')).toEqual([a])
  })

  it('drops tasks nothing matches', () => {
    const a = task('a.md', 0, { fields: { project: 'alpha' } })
    expect(filterTasks([a], '@project:zeta')).toEqual([])
  })
})

describe('filterTasks: tags in a file task\'s body (#1008)', () => {
  // A task made with New task: the title is frontmatter, the body is the note.
  const body = [
    '---',
    'title: Renew the passport',
    'status: open',
    'tags: [task]',
    '---',
    '',
    'Book the appointment first. #errands #Admin/Paperwork',
    ''
  ].join('\n')
  const fileTask = parseTaskFile(body, {
    path: 'inbox/Renew the passport.md',
    title: 'Renew the passport',
    folder: 'inbox'
  })!
  // What the note list carries for that note (the Tags view's source): the
  // frontmatter tags and the body's inline tags.
  const notes = [
    { path: 'inbox/Renew the passport.md', tags: ['task', 'errands', 'Admin/Paperwork'] },
    { path: 'inbox/Week.md', tags: ['errands'] }
  ]
  // A checkbox in another note that mentions #errands on a different line.
  const checkbox = task('inbox/Week.md', 0, { content: 'water the plants' })

  it('leaves the parsed task\'s own tags to the frontmatter', () => {
    expect(fileTask.kind).toBe('file')
    expect(fileTask.tags).toEqual([])
  })

  it('finds a file task by a tag written in its body', () => {
    const tags = noteTagsByPath(notes)
    expect(filterTasks([fileTask, checkbox], '#errands', tags)).toEqual([fileTask])
    expect(filterTasks([fileTask, checkbox], 'errands', tags)).toEqual([fileTask])
    expect(filterTasks([fileTask, checkbox], '#admin', tags)).toEqual([fileTask])
    expect(filterTasks([fileTask, checkbox], '#admin/paperwork', tags)).toEqual([fileTask])
  })

  it('keeps a checkbox task to its own line', () => {
    const tags = noteTagsByPath(notes)
    expect(filterTasks([checkbox], '#errands', tags)).toEqual([])
  })

  it('does not treat the task marker as a body tag', () => {
    const tags = noteTagsByPath(notes)
    expect(filterTasks([fileTask], '#task', tags)).toEqual([])
  })

  it('reads only the task line without the note tags, as before', () => {
    expect(filterTasks([fileTask], '#errands')).toEqual([])
  })

  it('carries the body tags through the list render', () => {
    const tags = noteTagsByPath(notes)
    const collapsed = {
      today: false,
      upcoming: false,
      undated: false,
      waiting: false,
      forwarded: false,
      done: false,
      cancelled: false
    }
    const render = computeTasksRender([fileTask, checkbox], '#errands', new Date(), collapsed, 'note', tags)
    expect(render.filtered).toEqual([fileTask])
  })
})

describe('filterTasks: where: terms', () => {
  // The grammar itself is the shared table in @shared/task-where; these cover
  // what filterTasks adds around it.
  const today = new Date(2026, 11, 1, 9)
  const email = task('launch.md', 0, { content: 'Write the email', tags: ['proj/test'], due: '2026-12-01' })
  const venue = task('launch.md', 1, { content: 'Book the venue', tags: ['proj/test'], inProgress: true })
  const badges = task('launch.md', 2, { content: 'Order badges', tags: ['proj/test'], checked: true })
  const plumber = task('home.md', 0, { content: 'Call the plumber', tags: ['home'] })
  const all = [email, venue, badges, plumber]

  it('reads a filter saved in the zn TUI instead of searching for its text', () => {
    // The report: this chip came over from the terminal in config.toml and
    // showed "0 of 117", because no task contains the query as a substring.
    expect(filterTasks(all, 'where: #proj/test is:open', null, today)).toEqual([email, venue])
    expect(filterTasks(all, 'Where: #Proj/Test IS:open', null, today)).toEqual([email, venue])
  })

  it('narrows nothing for a bare prefix, as a blank query does', () => {
    expect(filterTasks(all, 'where:', null, today)).toBe(all)
    expect(filterTasks(all, ' where:  ', null, today)).toBe(all)
  })

  it('leaves a query that only mentions the word a substring', () => {
    const note = task('a.md', 0, { content: 'Somewhere: the old lease' })
    expect(filterTasks([note, plumber], 'somewhere: the')).toEqual([note])
    expect(filterTasks([note, plumber], 'is:open')).toEqual([])
  })

  it('counts due:today from the day it is given', () => {
    expect(filterTasks(all, 'where: due:today', null, today)).toEqual([email])
    expect(filterTasks(all, 'where: due:today', null, new Date(2026, 11, 2, 9))).toEqual([])
    expect(filterTasks(all, 'where: due:overdue', null, new Date(2026, 11, 2, 9))).toEqual([email])
  })

  it('hands the list render its own today', () => {
    const collapsed = {
      today: false,
      upcoming: false,
      undated: false,
      waiting: false,
      forwarded: false,
      done: false,
      cancelled: false
    }
    const render = computeTasksRender(all, 'where: due:today', today, collapsed)
    expect(render.filtered).toEqual([email])
    expect(render.groups.today).toEqual([email])
  })

  describe('a file task\'s body tags (#1008)', () => {
    const body = ['---', 'title: Renew the passport', 'status: open', 'tags: [task]', '---', '', 'First. #errands', ''].join('\n')
    const fileTask = parseTaskFile(body, {
      path: 'inbox/Renew the passport.md',
      title: 'Renew the passport',
      folder: 'inbox'
    })!
    const tags = noteTagsByPath([
      { path: 'inbox/Renew the passport.md', tags: ['task', 'errands'] },
      { path: 'inbox/Week.md', tags: ['errands'] }
    ])
    const checkbox = task('inbox/Week.md', 0, { content: 'water the plants' })

    it('are what a tag term reads, so adding is:open to #errands keeps the note', () => {
      expect(filterTasks([fileTask, checkbox], '#errands', tags)).toEqual([fileTask])
      expect(filterTasks([fileTask, checkbox], 'where: #errands is:open', tags)).toEqual([fileTask])
      expect(filterTasks([fileTask, checkbox], 'where: tag:errands', tags)).toEqual([fileTask])
      expect(filterTasks([fileTask, checkbox], 'where: -#errands', tags)).toEqual([checkbox])
    })

    it('leave out the task marker', () => {
      expect(filterTasks([fileTask], 'where: #task', tags)).toEqual([])
    })

    it('stay out of it without the note tags', () => {
      expect(filterTasks([fileTask], 'where: #errands')).toEqual([])
    })
  })
})

describe('the list under a filter', () => {
  // How the Tasks list starts: the three groups that are usually noise are folded.
  const asItStarts: TaskGroupFolds = {
    today: false,
    upcoming: false,
    undated: false,
    waiting: false,
    forwarded: true,
    done: true,
    cancelled: true
  }
  const nobody = new Set<TaskGroupKey>()
  const today = new Date(2026, 11, 1)
  const open = task('Launch.md', 0, { content: 'Write the plan', tags: ['proj'] })
  const other = task('Launch.md', 1, { content: 'Book the room' })
  const finished = task('Launch.md', 2, { content: 'Set up staging', tags: ['proj'], checked: true })
  const all = [open, other, finished]
  const shown = (render: { rows: { kind: string; task?: VaultTask }[] }): string[] =>
    render.rows.filter((row) => row.kind === 'task').map((row) => row.task!.content)

  it('tells a filter that narrows from an empty box and from a bare where:', () => {
    expect(isNarrowingFilter('')).toBe(false)
    expect(isNarrowingFilter('   ')).toBe(false)
    // Someone about to type a term: nothing is narrowed yet, so nothing moves.
    expect(isNarrowingFilter('where:')).toBe(false)
    expect(isNarrowingFilter('where:   ')).toBe(false)
    expect(isNarrowingFilter('where: is:open')).toBe(true)
    expect(isNarrowingFilter('#proj')).toBe(true)
  })

  it('shows a match that sits in a folded group, where it read "2 of 3" over one row', () => {
    const unfiltered = computeTasksRender(all, '', today, asItStarts, 'note', null, nobody)
    // Unfiltered, Done is folded as always: a header and no rows.
    expect(shown(unfiltered)).toEqual(['Write the plan', 'Book the room'])
    expect(unfiltered.folds.done).toBe(true)

    const filtered = computeTasksRender(all, '#proj', today, asItStarts, 'note', null, nobody)
    expect(filtered.filtered).toHaveLength(2)
    // Both matches are on screen, the finished one included.
    expect(shown(filtered)).toEqual(['Write the plan', 'Set up staging'])
    expect(filtered.folds.done).toBe(false)
    // The stored folds are not touched: clear the filter and Done is folded again.
    expect(asItStarts.done).toBe(true)
  })

  it('leaves a group as the user set it, filter or no filter', () => {
    const groupsOf = computeTasksRender(all, '#proj', today, asItStarts, 'note', null, nobody).groups
    // Folded by their own click while filtering: it stays folded.
    const chose = new Set<TaskGroupKey>(['done'])
    expect(foldsUnderFilter(asItStarts, chose, groupsOf, '#proj').done).toBe(true)
    expect(shown(computeTasksRender(all, '#proj', today, asItStarts, 'note', null, chose))).toEqual([
      'Write the plan'
    ])
    // Opened by their own click: open with no filter too, which is the stored fold.
    const opened = { ...asItStarts, done: false }
    expect(foldsUnderFilter(opened, chose, groupsOf, '').done).toBe(false)
    // A caller that names no chosen groups (the Home view) gets the folds as they are.
    expect(computeTasksRender(all, '#proj', today, asItStarts).folds).toBe(asItStarts)
  })

  it('opens nothing for a bare where:, for a group with no match, or for one too large to draw', () => {
    const groupsOf = computeTasksRender(all, '', today, asItStarts).groups
    expect(foldsUnderFilter(asItStarts, nobody, groupsOf, 'where:')).toBe(asItStarts)
    // Cancelled holds nothing: it stays folded, and has no header anyway.
    expect(foldsUnderFilter(asItStarts, nobody, groupsOf, 'plan').cancelled).toBe(true)

    const many = Array.from({ length: FILTER_OPENS_UP_TO + 1 }, (_, index) =>
      task('Archive.md', index, { content: `old ${index}`, checked: true })
    )
    const crowded = computeTasksRender(many, 'old', today, asItStarts, 'note', null, nobody)
    // Every row the list shows is drawn: thousands of finished tasks stay behind their header.
    expect(crowded.folds.done).toBe(true)
    expect(shown(crowded)).toEqual([])
    expect(crowded.rows).toEqual([{ kind: 'header', group: 'done', count: FILTER_OPENS_UP_TO + 1 }])
    const justFits = computeTasksRender(many.slice(1), 'old', today, asItStarts, 'note', null, nobody)
    expect(justFits.folds.done).toBe(false)
    expect(shown(justFits)).toHaveLength(FILTER_OPENS_UP_TO)
  })

  it('keeps the empty Today header unfiltered, and drops it under a filter', () => {
    const empty = groups([])
    const open0 = { ...asItStarts, forwarded: false, done: false, cancelled: false }
    // Unfiltered, Today is the place the day's tasks will appear, even at 0.
    expect(flattenRows(empty, open0)).toEqual([{ kind: 'header', group: 'today', count: 0, overdueCount: 0 }])
    // Under a filter it is a header over nothing.
    expect(flattenRows(empty, open0, true)).toEqual([])

    const undatedOnly = computeTasksRender([other], 'room', today, asItStarts, 'note', null, nobody)
    expect(undatedOnly.rows.map((row) => row.group)).toEqual(['undated', 'undated'])
    const nothing = computeTasksRender(all, 'no such task', today, asItStarts, 'note', null, nobody)
    expect(nothing.rows).toEqual([])
    // A bare where: narrows nothing, so the list is as it is unfiltered.
    const bare = computeTasksRender([other], 'where:', today, asItStarts, 'note', null, nobody)
    expect(bare.rows.map((row) => row.group)).toEqual(['today', 'undated', 'undated'])
  })
})

describe('applyFileOrder', () => {
  it('orders a group by task index within a note', () => {
    const out = applyFileOrder(groups([task('a.md', 2), task('a.md', 0), task('a.md', 1)]))
    expect(out.today.map((t) => t.taskIndex)).toEqual([0, 1, 2])
  })

  it('groups tasks by note (path) then line order', () => {
    const out = applyFileOrder(
      groups([task('b.md', 0), task('a.md', 1), task('a.md', 0), task('b.md', 1)])
    )
    expect(out.today.map((t) => t.id)).toEqual(['a.md#0', 'a.md#1', 'b.md#0', 'b.md#1'])
  })

  it('does not mutate the input array', () => {
    const input = [task('a.md', 1), task('a.md', 0)]
    applyFileOrder(groups(input))
    expect(input.map((t) => t.taskIndex)).toEqual([1, 0])
  })
})

describe('the list by priority (#989)', () => {
  const today = new Date(2026, 9, 23)
  const open = { today: false, upcoming: false, undated: false, waiting: false, forwarded: false, done: false, cancelled: false }

  it('puts high before medium before low before none inside each group, ties by due date then note order', () => {
    const tasks = [
      task('a.md', 0, { content: 'bank', priority: 'med', due: '2026-10-23' }),
      task('a.md', 1, { content: 'passport', priority: 'high', due: '2026-10-20' }),
      task('b.md', 0, { content: 'plants', due: '2026-10-23' }),
      task('b.md', 1, { content: 'invoice', priority: 'low', due: '2026-10-23' }),
      task('c.md', 0, { content: 'contract', priority: 'high', due: '2026-10-23' }),
      task('c.md', 1, { content: 'rent', priority: 'high', due: '2026-11-01' }),
      task('c.md', 2, { content: 'tickets', priority: 'low', due: '2026-11-04' })
    ]
    const byPriority = computeTasksRender(tasks, '', today, open, 'priority').groups
    expect(byPriority.today.map((t) => t.content)).toEqual(['passport', 'contract', 'bank', 'invoice', 'plants'])
    expect(byPriority.upcoming.map((t) => t.content)).toEqual(['rent', 'tickets'])
    const byNote = computeTasksRender(tasks, '', today, open).groups
    expect(byNote.today.map((t) => t.content)).toEqual(['bank', 'passport', 'plants', 'invoice', 'contract'])
  })

  it('keeps note order for the closed groups', () => {
    const done = [task('b.md', 0, { checked: true, priority: 'low' }), task('a.md', 0, { checked: true, priority: 'high' })]
    const g = applyPriorityOrder({ ...groups([]), done })
    expect(g.done.map((t) => t.sourcePath)).toEqual(['a.md', 'b.md'])
  })
})
