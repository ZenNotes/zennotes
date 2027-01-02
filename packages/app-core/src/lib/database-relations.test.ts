import { describe, expect, it } from 'vitest'
import type { DatabaseDoc, DbField, DbRow } from '@shared/databases'
import { linkedDatabasesFrom } from '@shared/database-relations'
import {
  fieldsToTotal,
  linkFieldTo,
  totalField,
  totalInWords,
  totalProblem,
  totalsDates,
  typedCells,
  unlinkField,
  withDatabase,
  withMovedLinks,
  withUnreadLinks
} from './database-relations'

const M = 'Work/Milestones.base/data.csv'
const P = 'Work/Projects.base/data.csv'

function database(path: string, fields: DbField[], rows: Record<string, string>[], more: Partial<DatabaseDoc> = {}): DatabaseDoc {
  return {
    version: 1,
    path,
    title: path.split('/')[1].replace('.base', ''),
    idFieldId: 'id',
    activeViewId: 'v',
    views: [{ id: 'v', name: 'Table', type: 'table', filters: [], sorts: [] }],
    fields: [{ id: 'id', name: 'id', type: 'text', hidden: true }, ...fields],
    rows: rows.map((cells): DbRow => ({ id: cells.id, cells })),
    ...more
  }
}

const milestones = (): DatabaseDoc =>
  database(
    M,
    [
      { id: 'name', name: 'Name', type: 'text' },
      { id: 'cost', name: 'Cost', type: 'number', format: { number: 'currency', currency: 'EUR', bold: true } },
      { id: 'due', name: 'Due', type: 'date' }
    ],
    [
      { id: 'm1', name: 'Design', cost: '100', due: '2027-01-05' },
      { id: 'm2', name: 'Build', cost: '250', due: '2027-02-01' },
      { id: 'm3', name: 'build', cost: '1', due: '' }
    ]
  )

const LINKS: DbField = { id: 'links', name: 'Milestones', type: 'relation', relation: { database: 'Work/Milestones.base', key: 'id' } }
const COST: DbField = { id: 'total', name: 'Milestone cost', type: 'rollup', rollup: { relation: 'links', field: 'cost', total: 'sum' } }

const projects = (fields: DbField[] = [LINKS, COST]): DatabaseDoc =>
  database(P, [{ id: 'name', name: 'Name', type: 'text' }, ...fields], [
    { id: 'p1', name: 'Website', links: 'm1 m2', total: '' },
    { id: 'p2', name: 'App', links: '', total: '' }
  ])

const cell = (doc: DatabaseDoc, row: string, field: string): string | undefined => doc.rows.find((r) => r.id === row)?.cells[field]

describe('the loaded databases', () => {
  it('work out again what totals a changed one, near or far', () => {
    const far = database(
      'Work/Areas.base/data.csv',
      [
        { id: 'p', name: 'Projects', type: 'relation', relation: { database: 'Work/Projects.base' } },
        { id: 't', name: 'Cost', type: 'rollup', rollup: { relation: 'p', field: 'total', total: 'sum' } }
      ],
      [{ id: 'a1', p: 'p1 p2' }]
    )
    let all = withDatabase({ [M]: milestones(), [far.path]: far }, P, projects())
    expect(cell(all[P], 'p1', 'total')).toBe('350')
    expect(cell(all[far.path], 'a1', 't')).toBe('350')

    const changed = milestones()
    changed.rows[0].cells.cost = '1000'
    all = withDatabase(all, M, changed)
    expect(cell(all[P], 'p1', 'total')).toBe('1250')
    expect(cell(all[far.path], 'a1', 't')).toBe('1250')
  })

  it('leave a database alone that does not depend on the change', () => {
    const other = database('Work/Other.base/data.csv', [], [{ id: 'o1' }])
    const all = withDatabase({ [other.path]: other, [M]: milestones() }, P, projects())
    expect(withDatabase(all, M, milestones())[other.path]).toBe(other)
  })

  it('name the ones whose links could not be read, those only linked to for their totals', () => {
    expect(withUnreadLinks({ [P]: projects() })).toEqual([P])
    expect(withUnreadLinks({ [P]: projects(), [M]: milestones() })).toEqual([])
    expect(withUnreadLinks({ [P]: { ...projects(), linkedOnly: true } })).toEqual([P])
    expect(withUnreadLinks({ [P]: { ...projects([LINKS]), linkedOnly: true } })).toEqual([])
  })

  it('follow a linked folder that was renamed, and keep a link to one that is gone', () => {
    const moved = withMovedLinks(projects(), (path) => path.replace('Work/', 'Plans/'))
    expect(moved.fields[2].relation).toEqual({ database: 'Plans/Milestones.base', key: 'id' })
    expect(moved.linksMoved).toBe(true)
    const doc = projects()
    expect(withMovedLinks(doc, () => null)).toBe(doc)
  })
})

describe('turning a field into Record links', () => {
  const links = linkedDatabasesFrom({ [M]: milestones() })
  const typed = (type: DbField['type'], ...cells: string[]): DatabaseDoc =>
    database(P, [{ id: 'name', name: 'Name', type: 'text' }, { id: 'f', name: 'Plan', type }], cells.map((f, i) => ({ id: `p${i}`, name: '', f })))

  it('links text that names one record, and says what it cannot', () => {
    const result = linkFieldTo(typed('text', 'design', ' Build ', 'BUILD', 'Nowhere', ''), 'f', milestones(), links)!
    expect(result.doc.rows.map((row) => row.cells.f)).toEqual(['m1', 'm2', '', '', ''])
    expect(result.unmatched).toEqual(['BUILD', 'Nowhere'])
    expect(result.doc.fields[2]).toMatchObject({ type: 'relation', relation: { database: 'Work/Milestones.base', key: 'id' } })
  })

  it('links each of several names', () => {
    expect(linkFieldTo(typed('multiSelect', 'Design, Build'), 'f', milestones(), links)!.doc.rows[0].cells.f).toBe('m1 m2')
    expect(linkFieldTo(typed('noteMulti', '[[Design]] [[Plans/Build|b]]'), 'f', milestones(), links)!.doc.rows[0].cells.f).toBe('m1 m2')
  })

  it('leaves the links alone when the same database is picked again', () => {
    const doc = projects()
    doc.rows[0].cells.links = 'm1 gone'
    expect(linkFieldTo(doc, 'links', milestones(), links)!.doc.rows[0].cells.links).toBe('m1 gone')
  })

  it('drops the formula the old type had', () => {
    const doc = typed('text', '')
    doc.fields[2].formula = '="x"'
    expect(linkFieldTo(doc, 'f', milestones(), links)!.doc.fields[2]).not.toHaveProperty('formula')
  })

  it('refuses a database without a folder of its own', () => {
    expect(linkFieldTo(typed('text', ''), 'f', { ...milestones(), path: 'loose.csv' }, links)).toBeNull()
  })
})

describe('turning one back', () => {
  const links = linkedDatabasesFrom({ [M]: milestones() })

  it('leaves the titles behind, and the id of a record that is gone', () => {
    const doc = projects()
    doc.rows[0].cells.links = 'm1 gone'
    const text = unlinkField(doc, 'links', 'text', links)
    expect(text.rows[0].cells.links).toBe('Design, gone')
    expect(text.fields[2]).not.toHaveProperty('relation')
    expect(unlinkField(doc, 'links', 'noteMulti', links).rows[0].cells.links).toBe('[[Design]] [[gone]]')
  })

  it('leaves the results of a total as values', () => {
    const doc = projects()
    doc.rows[0].cells.total = '350'
    const number = unlinkField(doc, 'total', 'number', links)
    expect(number.rows[0].cells.total).toBe('350')
    expect(number.fields[3]).toEqual({ id: 'total', name: 'Milestone cost', type: 'number' })
  })
})

describe('a Linked total', () => {
  const links = linkedDatabasesFrom({ [M]: milestones() })

  it('takes the number format of what it adds up, unless it has one', () => {
    const plain = projects([LINKS, { id: 'total', name: 'Cost', type: 'text' }])
    const rollup = { relation: 'links', field: 'cost', total: 'sum' as const }
    expect(totalField(plain, 'total', rollup, links).fields[3]).toEqual({
      id: 'total', name: 'Cost', type: 'rollup', rollup, format: { number: 'currency', currency: 'EUR' }
    })
    plain.fields[3].format = { number: 'number' }
    expect(totalField(plain, 'total', rollup, links).fields[3].format).toEqual({ number: 'number' })
    expect(totalField(projects([LINKS, { id: 'total', name: 'N', type: 'text' }]), 'total', { relation: 'links', total: 'count' }, links).fields[3]).not.toHaveProperty('format')
  })

  it('counts the typed cells it would write over', () => {
    const doc = projects([LINKS, { id: 'total', name: 'Cost', type: 'number' }])
    doc.rows[0].cells.total = '5'
    expect(typedCells(doc, doc.fields[3])).toBe(1)
    expect(typedCells(doc, { ...doc.fields[3], formula: '=1' })).toBe(0)
    expect(typedCells(doc, COST)).toBe(0)
  })

  it('offers dates to Min and Max alone', () => {
    expect(fieldsToTotal(milestones(), 'sum').map((field) => field.id)).toEqual(['name', 'cost'])
    expect(fieldsToTotal(milestones(), 'max').map((field) => field.id)).toEqual(['name', 'cost', 'due'])
    const last: DbField = { ...COST, rollup: { relation: 'links', field: 'due', total: 'max' } }
    expect(totalsDates(projects([LINKS, last]), last, links)).toBe(true)
    expect(totalsDates(projects(), COST, links)).toBe(false)
  })

  it('says what it is, and what is wrong with it', () => {
    expect(totalInWords(projects(), COST, links)).toBe('Sum of Cost in Milestones')
    expect(totalProblem(projects(), { ...COST, rollup: { relation: 'gone', total: 'count' } }, links)).toBe('The link column this total reads is gone')
    expect(totalProblem(projects(), { ...COST, rollup: { relation: 'links', field: 'gone', total: 'sum' } }, links)).toBe('The field this total reads is gone')
    expect(totalProblem(projects(), COST, () => 'missing')).toBe('Milestones is not in this vault')
  })
})

describe('setting a field up again', () => {
  const links = (docs: DatabaseDoc[]) => linkedDatabasesFrom(Object.fromEntries(docs.map((d) => [d.path, d])))

  it('keeps the records of a link whose database was gone', () => {
    const lost = projects([{ ...LINKS, relation: { database: 'Gone.base', key: 'x' } }])
    const result = linkFieldTo(lost, 'links', milestones(), links([lost, milestones()]))!
    expect(result.unmatched).toEqual([])
    expect(cell(result.doc, 'p1', 'links')).toBe('m1 m2')
  })

  it('links a column of row ids, and prefers a title', () => {
    const text = projects([{ id: 'links', name: 'Milestones', type: 'text' }])
    const result = linkFieldTo(text, 'links', milestones(), links([milestones()]))!
    expect(cell(result.doc, 'p1', 'links')).toBe('m1 m2')
    const named = { ...milestones(), rows: [...milestones().rows, { id: 'm9', cells: { id: 'm9', name: 'm1 m2' } }] }
    expect(cell(linkFieldTo(text, 'links', named, links([named]))!.doc, 'p1', 'links')).toBe('m9')
  })

  it('looks titles up once for a long table', () => {
    const many = (path: string, key: string) =>
      database(path, [{ id: key, name: key, type: 'text' }], Array.from({ length: 10_000 }, (_, i) => ({ id: `r${i}`, [key]: `Name ${i}` })))
    const target = many(M, 'name')
    const start = performance.now()
    expect(linkFieldTo(many(P, 'links'), 'links', target, links([target]))!.unmatched).toEqual([])
    // It took over two seconds looking through every record for each name.
    expect(performance.now() - start).toBeLessThan(1000)
  })

  it('gives a count back no currency, and keeps a format someone chose', () => {
    const all = links([milestones()])
    const sum = totalField(projects([LINKS, { id: 'total', name: 'T', type: 'number' }]), 'total', COST.rollup!, all)
    expect(sum.fields[3].format).toEqual({ number: 'currency', currency: 'EUR' })
    expect(totalField(sum, 'total', { relation: 'links', total: 'count' }, all).fields[3].format).toBeUndefined()
    const chosen = { ...sum, fields: sum.fields.map((f) => (f.id === 'total' ? { ...f, format: { number: 'percent' as const } } : f)) }
    expect(totalField(chosen, 'total', { relation: 'links', total: 'count' }, all).fields[3].format).toEqual({ number: 'percent' })
  })
})
