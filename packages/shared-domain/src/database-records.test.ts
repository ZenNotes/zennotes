import { describe, expect, it } from 'vitest'
import {
  deleteSelectOption,
  planRecordPages,
  recordPageCandidates,
  renameSelectOption,
  setSelectOptionColor
} from './database-records'
import type { DatabaseDoc } from './databases'

const doc: DatabaseDoc = {
  version: 1,
  path: 'Books.base/data.csv',
  title: 'Books',
  idFieldId: 'id',
  activeViewId: 'table',
  views: [],
  fields: [
    { id: 'id', name: 'ID', type: 'text' },
    { id: 'title', name: 'Title', type: 'text' }
  ],
  rows: [
    { id: 'a', cells: { id: 'a', title: 'Dune' } },
    { id: 'b', cells: { id: 'b', title: 'Emma' } },
    { id: 'c', cells: { id: 'c', title: 'Kindred' } },
    { id: 'd', cells: { id: 'd', title: '   ' } }
  ],
  pages: { a: 'Books.base/Dune.md', b: 'Books.base/Emma.md' }
}

describe('setSelectOptionColor', () => {
  const doc = {
    path: 'K.base/data.csv',
    idFieldId: 'id',
    fields: [
      { id: 'id', name: 'id', type: 'text' },
      { id: 's', name: 'Status', type: 'select', options: [{ id: 'a', value: 'To do' }, { id: 'b', value: 'Done', color: 'green' }] },
      { id: 'o', name: 'Other', type: 'select', options: [{ id: 'c', value: 'To do' }] }
    ],
    views: [],
    activeViewId: 'v',
    rows: []
  } as unknown as DatabaseDoc
  const options = (next: DatabaseDoc, id: string) => next.fields.find((f) => f.id === id)?.options

  it('colors one option on one field', () => {
    const next = setSelectOptionColor(doc, 's', 'To do', 'blue')
    expect(options(next, 's')?.[0]).toEqual({ id: 'a', value: 'To do', color: 'blue' })
    expect(options(next, 'o')?.[0]).toEqual({ id: 'c', value: 'To do' })
  })

  it('changes a color, and takes it off without leaving an empty key', () => {
    expect(options(setSelectOptionColor(doc, 's', 'Done', 'red'), 's')?.[1].color).toBe('red')
    expect(options(setSelectOptionColor(doc, 's', 'Done', null), 's')?.[1]).toEqual({ id: 'b', value: 'Done' })
  })

  it('makes the option when a column shows a value none names yet', () => {
    const made = options(setSelectOptionColor(doc, 's', 'Hand edited', 'teal'), 's')?.find((o) => o.value === 'Hand edited')
    expect(made?.color).toBe('teal')
  })

  it('leaves the doc it was given alone', () => {
    setSelectOptionColor(doc, 's', 'To do', 'blue')
    expect(options(doc, 's')?.[0].color).toBeUndefined()
  })
})

describe('renaming and deleting a select option', () => {
  const board = (patch: object = {}): object => ({
    id: 'board', name: 'Board', type: 'board', groupByFieldId: 's', filters: [], sorts: [], ...patch
  })
  const doc = {
    path: 'K.base/data.csv',
    idFieldId: 'id',
    fields: [
      { id: 'id', name: 'id', type: 'text' },
      {
        id: 's', name: 'Status', type: 'select',
        options: [{ id: 'a', value: 'To do' }, { id: 'b', value: 'Doing', color: 'blue' }, { id: 'c', value: 'Done', label: 'Shipped' }]
      },
      { id: 'o', name: 'Other', type: 'select', options: [{ id: 'd', value: 'Doing' }] }
    ],
    views: [
      board({
        filters: [{ fieldId: 's', op: 'is', value: 'Doing' }, { fieldId: 'o', op: 'is', value: 'Doing' }],
        boardColumnOrder: ['Doing', 'To do', 'Done']
      }),
      board({ id: 'other', groupByFieldId: 'o', boardColumnOrder: ['Doing'] })
    ],
    activeViewId: 'board',
    rows: [
      { id: '1', cells: { id: '1', s: 'Doing', o: 'Doing' } },
      { id: '2', cells: { id: '2', s: 'To do', o: '' } }
    ]
  } as unknown as DatabaseDoc
  const status = (next: DatabaseDoc) => next.fields[1].options

  it('renames the option, its cells, its filters and its place in the board order', () => {
    const next = renameSelectOption(doc, 's', 'Doing', ' In progress ')
    expect(status(next)?.[1]).toEqual({ id: 'b', value: 'In progress', color: 'blue' })
    expect(next.rows.map((r) => r.cells.s)).toEqual(['In progress', 'To do'])
    expect(next.views[0].filters.map((f) => f.value)).toEqual(['In progress', 'Doing'])
    expect(next.views[0].boardColumnOrder).toEqual(['In progress', 'To do', 'Done'])
  })

  it('leaves a same-named option of another field alone', () => {
    for (const next of [renameSelectOption(doc, 's', 'Doing', 'Now'), deleteSelectOption(doc, 's', 'Doing')]) {
      expect(next.fields[2]).toEqual(doc.fields[2])
      expect(next.rows[0].cells.o).toBe('Doing')
      expect(next.views[1].boardColumnOrder).toEqual(['Doing'])
    }
  })

  it('changes nothing for an empty, unchanged or taken name', () => {
    for (const name of ['', '  ', 'Doing', 'To do', 'Done', 'Shipped']) {
      expect(renameSelectOption(doc, 's', 'Doing', name)).toBe(doc)
    }
  })

  it('puts a hand-written label into the value, so one name is left', () => {
    expect(status(renameSelectOption(doc, 's', 'Done', 'Released'))?.[2]).toEqual({ id: 'c', value: 'Released' })
    expect(status(renameSelectOption(doc, 's', 'Done', 'Done'))?.[2]).toEqual({ id: 'c', value: 'Done' })
  })

  it('takes the comma out of a name, as a new option does', () => {
    expect(status(renameSelectOption(doc, 's', 'Doing', 'Now,here'))?.[1].value).toBe('Now here')
  })

  it('deletes the option and keeps its records, with their cells emptied', () => {
    const next = deleteSelectOption(doc, 's', 'Doing')
    expect(status(next)?.map((o) => o.value)).toEqual(['To do', 'Done'])
    expect(next.rows.map((r) => r.cells.s)).toEqual(['', 'To do'])
    expect(next.views[0].filters).toEqual([{ fieldId: 'o', op: 'is', value: 'Doing' }])
    expect(next.views[0].boardColumnOrder).toEqual(['To do', 'Done'])
  })
})

describe('planRecordPages', () => {
  it('plans a page for records without one, or whose page is gone, in row order', () => {
    const plan = planRecordPages(doc, (path) => path === 'Books.base/Dune.md')
    expect(plan.missing.map((r) => r.id)).toEqual(['b', 'c'])
    expect(plan.adopt).toEqual([])
    expect(plan.existing).toBe(1)
    expect(plan.untitled).toBe(1)
  })

  it('plans nothing for a database whose titled records all have pages', () => {
    const plan = planRecordPages({ ...doc, rows: doc.rows.slice(0, 2) }, () => true)
    expect(plan).toEqual({ missing: [], adopt: [], existing: 2, untitled: 0 })
  })

  it('leaves out every record when the database has no title field', () => {
    const plan = planRecordPages({ ...doc, fields: [doc.fields[0]], pages: {} }, () => false)
    expect(plan.missing).toEqual([])
    expect(plan.untitled).toBe(4)
  })
})

describe('planRecordPages with page files already there', () => {
  it('links an unmapped file named after the record, in the folder or pages/', () => {
    const files = new Set(['Books.base/Dune.md', 'Books.base/pages/Kindred.md'])
    const plan = planRecordPages({ ...doc, pages: { a: 'Books.base/Dune.md' } }, (p) => files.has(p))
    expect(plan.adopt.map(({ row, page }) => [row.id, page])).toEqual([['c', 'Books.base/pages/Kindred.md']])
    expect(plan.missing.map((r) => r.id)).toEqual(['b'])
  })

  it('gives a file to the first of two records that share a title', () => {
    const twins = { ...doc, rows: [doc.rows[0], { id: 'e', cells: { id: 'e', title: 'Dune' } }], pages: {} }
    const plan = planRecordPages(twins, (p) => p === 'Books.base/Dune.md')
    expect(plan.adopt.map(({ row }) => row.id)).toEqual(['a'])
    expect(plan.missing.map((r) => r.id)).toEqual(['e'])
  })

  it("names candidates the way the app, the server and zn name a page, and as the title is", () => {
    expect(recordPageCandidates(doc, 'What: a "guide"?')).toEqual([
      'Books.base/What- a -guide--.md',
      'Books.base/What: a "guide"?.md',
      'Books.base/pages/What- a -guide--.md',
      'Books.base/pages/What: a "guide"?.md'
    ])
    // A slash in a title never makes a path of it.
    expect(recordPageCandidates(doc, 'A/B')).toEqual(['Books.base/A-B.md', 'Books.base/pages/A-B.md'])
  })
})

