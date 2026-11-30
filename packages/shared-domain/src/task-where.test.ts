import { describe, expect, it } from 'vitest'
import table from './task-where.cases.json'
import { parseTaskWhere, taskMatchesWhere, taskMatchesWhereTerm } from './task-where'
import type { VaultTask } from './tasks'

interface Case {
  name: string
  query: string
  expected: string[]
}

/** A table task spelled out: what it leaves out is false, empty or absent. */
function fromTable(partial: Partial<VaultTask> & Pick<VaultTask, 'id'>): VaultTask {
  return {
    sourcePath: 'a.md',
    noteTitle: 'a',
    noteFolder: 'inbox',
    lineNumber: 0,
    taskIndex: 0,
    rawText: '',
    content: '',
    checked: false,
    forwarded: false,
    cancelled: false,
    inProgress: false,
    waiting: false,
    tags: [],
    ...partial
  }
}

const tasks = (table.tasks as (Partial<VaultTask> & Pick<VaultTask, 'id'>)[]).map(fromTable)
const [year, month, day] = table.today.split('-').map(Number)
const today = new Date(year, month - 1, day, 12)

describe('the where: grammar (the shared case table)', () => {
  for (const c of table.cases as Case[]) {
    it(c.name, () => {
      const terms = parseTaskWhere(c.query)
      expect(terms).not.toBeNull()
      const left = tasks.filter((task) => taskMatchesWhere(task, terms!, today))
      expect(left.map((task) => task.id)).toEqual(c.expected)
    })
  }
})

describe('parseTaskWhere', () => {
  it('leaves an ordinary filter alone', () => {
    expect(parseTaskWhere('')).toBeNull()
    expect(parseTaskWhere('#proj/test')).toBeNull()
    expect(parseTaskWhere('is:open')).toBeNull()
    // The prefix is the whole word: a task about "somewhere: else" is text.
    expect(parseTaskWhere('somewhere: else')).toBeNull()
    expect(parseTaskWhere('where is the report')).toBeNull()
  })

  it('splits a where: query into lower-cased terms', () => {
    expect(parseTaskWhere('where: #Proj/Test  IS:open\t-Meeting')).toEqual([
      '#proj/test',
      'is:open',
      '-meeting'
    ])
    expect(parseTaskWhere('  where:  ')).toEqual([])
  })
})

describe('taskMatchesWhereTerm', () => {
  it('reads the tags it is handed in place of the task’s own', () => {
    const note = fromTable({ id: 'n', kind: 'file', tags: ['release'] })
    expect(taskMatchesWhereTerm(note, '#client', today)).toBe(false)
    expect(taskMatchesWhereTerm(note, '#client', today, ['release', 'client/acme'])).toBe(true)
    expect(taskMatchesWhereTerm(note, '-tag:client', today, ['release', 'client/acme'])).toBe(
      false
    )
  })

  it('takes today from the caller, in local time', () => {
    const dueToday = fromTable({ id: 't', due: '2026-12-01' })
    expect(taskMatchesWhereTerm(dueToday, 'due:today', new Date(2026, 11, 1, 0, 0, 1))).toBe(true)
    expect(taskMatchesWhereTerm(dueToday, 'due:today', new Date(2026, 11, 1, 23, 59, 59))).toBe(true)
    expect(taskMatchesWhereTerm(dueToday, 'due:today', new Date(2026, 11, 2, 0, 0, 1))).toBe(false)
    expect(taskMatchesWhereTerm(dueToday, 'due:overdue', new Date(2026, 11, 2, 0, 0, 1))).toBe(true)
  })

  it('does not trip over a task with no fields', () => {
    const bare = fromTable({ id: 'b' })
    expect(taskMatchesWhereTerm(bare, 'project:alpha', today)).toBe(false)
    expect(taskMatchesWhereTerm(bare, 'status:review', today)).toBe(false)
    expect(taskMatchesWhereTerm(bare, 'tostring:x', today)).toBe(false)
  })
})
