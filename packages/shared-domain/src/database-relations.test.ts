import { describe, expect, it, vi } from 'vitest'
import type { DatabaseDoc, DatabaseSidecar, DbField } from './databases'
import { recalcDatabase, recalcRows, sameFormulaInputs } from './database-formulas'
import { createDatabaseOps, type DatabaseFileOps } from './database-ops'
import { composePageBody, recordTitle } from './database-records'
import {
  findLinkedDatabases,
  linkedCellText,
  linkedCsvPaths,
  linkedDatabasesFrom,
  linkedRecords,
  loadLinkedDatabases,
  recordsByTitle,
  relationOf,
  rollupOf
} from './database-relations'
import { viewRows } from './database-transforms'

const field = (id: string, type: DbField['type'] = 'text', rest: Partial<DbField> = {}): DbField => ({ id, name: id, type, ...rest })
function database(path: string, key: string, fields: DbField[], rows: Array<Record<string, string>>): DatabaseDoc {
  return {
    version: 1, path: `${path}/data.csv`, title: path, idFieldId: key, views: [], activeViewId: '',
    fields: [field(key), ...fields],
    rows: rows.map((cells) => ({ id: cells.id, cells: { ...cells, [key]: cells.id } }))
  }
}
const milestones = database('Milestones.base', 'mk', [field('name'), field('cost', 'number')], [
  { id: 'm1', name: 'Design', cost: '10' },
  { id: 'm2', name: 'Build, test', cost: '5' },
  { id: 'm3', name: '', cost: '1' },
  { id: 'm4', name: 'design', cost: '2' }
])
const relation = field('ms', 'relation', { relation: { database: 'Milestones.base', key: 'mk' } })
const projects = database('Projects.base', 'pk', [field('name'), relation, field('sum', 'rollup', { rollup: { relation: 'ms', field: 'cost', total: 'sum' } })], [
  { id: 'p1', name: 'Website', ms: 'm2', sum: '5' },
  { id: 'p2', name: 'App', ms: 'm1 m3', sum: '11' },
  { id: 'p3', name: 'Later', ms: '', sum: '0' },
  { id: 'p4', name: 'Old', ms: 'gone', sum: '0' }
])
const links = linkedDatabasesFrom({ [milestones.path]: milestones, [projects.path]: projects })
const byId = new Map(projects.fields.map((f) => [f.id, f]))

describe('a field that links to records', () => {
  it('trusts nothing in a schema.json', () => {
    const made = (given: unknown): DbField => ({ ...relation, relation: given as never })
    expect(relationOf(made({ database: '/Work\\M.base/' }))).toEqual({ database: 'Work/M.base' })
    for (const bad of [null, {}, { database: 3 }, { database: 'M' }, { database: '../M.base' }, { database: 'a/../../M.base' }]) {
      expect(relationOf(made(bad))).toBeNull()
    }
    expect(relationOf({ ...relation, type: 'text' })).toBeNull()
    expect(rollupOf(field('r', 'rollup', { rollup: { relation: 'ms', total: 'nope' as never } }))).toBeNull()
  })

  it('reads the titles as they are now, and keeps what it cannot find', () => {
    expect(linkedRecords(relation, 'm1 gone m3', links)).toEqual([
      { id: 'm1', title: 'Design' }, { id: 'gone', title: null }, { id: 'm3', title: 'Untitled' }
    ])
    const renamed = { ...milestones, rows: milestones.rows.map((r) => (r.id === 'm1' ? { ...r, cells: { ...r.cells, name: 'Look' } } : r)) }
    expect(linkedRecords(relation, 'm1', linkedDatabasesFrom({ [renamed.path]: renamed }))[0].title).toBe('Look')
    expect(linkedRecords(relation, 'm1', () => undefined)).toEqual([{ id: 'm1', title: null }])
  })

  it('names a record after the one its title links to, without going round forever', () => {
    const a = database('A.base', 'a', [field('t', 'relation', { relation: { database: 'B.base' } })], [{ id: 'a1', t: 'b1' }])
    const b = database('B.base', 'b', [field('t', 'relation', { relation: { database: 'A.base' } })], [{ id: 'b1', t: 'a1' }])
    const named = { ...b, fields: [b.fields[0], field('t')], rows: [{ id: 'b1', cells: { b: 'b1', t: 'Bee' } }] }
    expect(recordTitle(a, a.rows[0], linkedDatabasesFrom({ [named.path]: named }))).toBe('Bee')
    expect(recordTitle(a, a.rows[0], linkedDatabasesFrom({ [a.path]: a, [b.path]: b }))).toBe('Untitled')
  })

  it('finds records by title, capitals only between two that differ in nothing else', () => {
    expect(recordsByTitle(milestones)(' design ').map((r) => r.id)).toEqual(['m4'])
    expect(recordsByTitle(milestones)('DESIGN').map((r) => r.id)).toEqual(['m1', 'm4'])
    expect(recordsByTitle(milestones)('')).toEqual([])
  })

  it('never answers with a row whose id finds another', () => {
    const twice = { ...milestones, rows: [...milestones.rows, { id: 'm1', cells: { mk: 'm1', name: 'Copied' } }] }
    expect(recordsByTitle(twice)('Copied')).toEqual([])
  })

  it('filters and sorts by title, and calls a broken link a link', () => {
    const shown = (filters: unknown[], sorts: unknown[] = []): string[] =>
      viewRows(projects.rows, { filters, sorts } as never, byId, linkedCellText(links)).map((r) => r.id)
    expect(shown([{ fieldId: 'ms', op: 'contains', value: 'build' }])).toEqual(['p1'])
    expect(shown([{ fieldId: 'ms', op: 'notContains', value: 'design' }])).toEqual(['p1', 'p3', 'p4'])
    expect(shown([{ fieldId: 'ms', op: 'isEmpty' }])).toEqual(['p3'])
    expect(shown([{ fieldId: 'ms', op: 'isNotEmpty' }])).toEqual(['p1', 'p2', 'p4'])
    expect(shown([], [{ fieldId: 'ms', direction: 'asc' }])).toEqual(['p1', 'p2', 'p3', 'p4'])
    expect(shown([{ fieldId: 'sum', op: 'gt', value: '4' }], [{ fieldId: 'sum', direction: 'desc' }])).toEqual(['p2', 'p1'])
  })

  it('writes titles, not ids, into a page, and the ids when it has no titles', () => {
    expect(composePageBody(projects, projects.rows[1], 'x', links)).toContain('ms: Design, Untitled')
    expect(composePageBody(projects, projects.rows[1], 'x')).toContain('ms: m1 m3')
    expect(composePageBody(projects, projects.rows[3], 'x', links)).toContain('ms: gone')
    // The database can be read and the record is not in it, so its old name goes.
    expect(composePageBody(projects, projects.rows[3], 'x', links, '---\nms: Design\n---\n')).toContain('ms: gone')
  })
})

describe('working totals out', () => {
  // A ledger: each row links to the one before it and adds its own amount.
  const ledger = (n: number, newestFirst: boolean, balance = '={@amt}+{@before}'): DatabaseDoc => {
    const rows = Array.from({ length: n }, (_, i) => ({ id: `r${i}`, amt: '1', prev: i ? `r${i - 1}` : '' }))
    return database('Ledger.base', 'lk', [
      field('amt', 'number'),
      field('prev', 'relation', { relation: { database: 'Ledger.base', key: 'lk' } }),
      field('before', 'rollup', { rollup: { relation: 'prev', field: 'bal', total: 'sum' } }),
      field('bal', 'number', { formula: balance })
    ], newestFirst ? rows.reverse() : rows)
  }
  const worked = (doc: DatabaseDoc): DatabaseDoc => recalcDatabase(doc, new Date(), linkedDatabasesFrom({ [doc.path]: doc }))

  it.each([false, true])('follows a chain of rows however long, newest first: %s', (newestFirst) => {
    for (const balance of ['={@amt}+{@before}', '=IFERROR(SUM({@before},1),0)']) {
      const doc = worked(ledger(3000, newestFirst, balance))
      expect(doc.rows.find((r) => r.id === 'r2999')!.cells.bal).toBe('3000')
      expect(doc.rows.find((r) => r.id === 'r400')!.cells.bal).toBe('401')
    }
  })

  it('ends a circle of rows too long to walk in one go', () => {
    const doc = ledger(1700, true)
    const round = { ...doc, rows: doc.rows.map((r) => (r.id === 'r0' ? { ...r, cells: { ...r.cells, prev: 'r1699' } } : r)) }
    expect(new Set(worked(round).rows.map((r) => r.cells.bal))).toEqual(new Set(['#CIRC!']))
  })

  it('leaves them alone where no other database is at hand, as the writers do', () => {
    const stale = { ...projects, rows: [{ id: 'p1', cells: { pk: 'p1', name: 'W', ms: 'm1', sum: '99' } }] }
    expect(recalcDatabase(stale)).toBe(stale)
    expect(recalcRows(stale, stale.rows)).toBe(stale.rows)
    expect(recalcDatabase(stale, undefined, links).rows[0].cells.sum).toBe('10')
  })

  it('works out again when a link or a total is set up differently', () => {
    const other = { ...projects, fields: projects.fields.map((f) => (f.id === 'sum' ? { ...f, rollup: { ...f.rollup!, total: 'max' as const } } : f)) }
    expect(sameFormulaInputs(projects, other)).toBe(false)
    expect(sameFormulaInputs(projects, { ...projects, fields: projects.fields.map((f) => ({ ...f, width: 90 })) })).toBe(true)
  })
})

describe('reading the databases it needs', () => {
  const people = database('People.base', 'ek', [field('name')], [])
  const tasks = database('Tasks.base', 'tk', [
    field('name'),
    field('who', 'relation', { relation: { database: 'People.base' } }),
    field('up', 'relation', { relation: { database: 'Projects.base' } }),
    field('n', 'rollup', { rollup: { relation: 'up', total: 'count' } })
  ], [])

  it('follows a linked database only where a total or a title needs it', () => {
    expect(linkedCsvPaths(tasks)).toEqual(['People.base/data.csv', 'Projects.base/data.csv'])
    expect(linkedCsvPaths(tasks, true)).toEqual(['Projects.base/data.csv'])
  })

  it('reads each once, and carries on without one that fails', async () => {
    const all: Record<string, DatabaseDoc> = Object.fromEntries([projects, tasks, milestones].map((d) => [d.path, d]))
    const open = vi.fn(async (path: string) => {
      if (!all[path]) throw new Error('no answer')
      return all[path]
    })
    const loaded = await loadLinkedDatabases(tasks, open)
    expect(Object.keys(loaded).sort()).toEqual(['Milestones.base/data.csv', 'Projects.base/data.csv', 'Tasks.base/data.csv'])
    expect(open.mock.calls.map(([path]) => path).sort()).toEqual(['Milestones.base/data.csv', 'People.base/data.csv', 'Projects.base/data.csv'])
    expect(linkedDatabasesFrom(loaded)(people.path)).toBeUndefined()
  })
})

describe('finding a database that moved', () => {
  const reader = (schemas: Record<string, string | Error | null>) => ({
    readSchema: vi.fn(async (path: string): Promise<DatabaseSidecar | null> => {
      const key = schemas[path]
      if (key instanceof Error) throw key
      return key ? ({ idFieldId: key } as DatabaseSidecar) : null
    }),
    list: vi.fn(async () => Object.keys(schemas).map((path) => ({ path, title: path })))
  })
  const target = (doc: DatabaseDoc): string => doc.fields.find((f) => f.id === 'ms')!.relation!.database

  it('reads nothing for a database without links, and one schema for one that has not moved', async () => {
    const io = reader({ 'Milestones.base/data.csv': 'mk' })
    expect(await findLinkedDatabases(milestones, io)).toBe(milestones)
    expect(io.readSchema).not.toHaveBeenCalled()
    const same = await findLinkedDatabases(projects, io)
    expect(same).toEqual(projects)
    expect(io.list).not.toHaveBeenCalled()
  })
  it('follows it by its key, and remembers that the path changed', async () => {
    const doc = await findLinkedDatabases(projects, reader({ 'Projects.base/data.csv': 'pk', 'Plan/Steps.base/data.csv': 'mk', 'Broken.base/data.csv': new Error('damaged') }))
    expect(target(doc)).toBe('Plan/Steps.base')
    expect(doc.linksMoved).toBe(true)
  })
  it('does not guess between two copies', async () => {
    const doc = await findLinkedDatabases(projects, reader({ 'A.base/data.csv': 'mk', 'B.base/data.csv': 'mk' }))
    expect(target(doc)).toBe('Milestones.base')
    expect(doc.linksMissing).toEqual(['Milestones.base'])
  })
  it('does not take a database that links to itself to its copy', async () => {
    const self = { ...projects, path: 'Journal.base/data.csv', idFieldId: 'mk' }
    const doc = await findLinkedDatabases(self, reader({ 'Journal.base/data.csv': 'mk', 'Notes copy.base/data.csv': 'mk' }))
    expect(target(doc)).toBe('Milestones.base')
    expect(target(await findLinkedDatabases(self, reader({ 'Journal.base/data.csv': 'mk' })))).toBe('Journal.base')
  })
  it('keeps to the path when the schema there was made again', async () => {
    const doc = await findLinkedDatabases(projects, reader({ 'Milestones.base/data.csv': 'new' }))
    expect(doc).toEqual(projects)
  })
  it('tells a database with no schema from one that is gone, and from one out of reach', async () => {
    expect(await findLinkedDatabases(projects, reader({ 'Milestones.base/data.csv': null }))).toMatchObject({ linksUnready: ['Milestones.base'] })
    expect(await findLinkedDatabases(projects, reader({}))).toMatchObject({ linksMissing: ['Milestones.base'] })
    expect(await findLinkedDatabases(projects, reader({ 'Milestones.base/data.csv': new Error('offline') }))).toEqual(projects)
  })
})

describe('the shared file operations', () => {
  const vault = (files: Record<string, string>) => {
    const writes: string[] = []
    const io: DatabaseFileOps = {
      readFileTextOrNull: async (path) => files[path] ?? null,
      writeFile: async (path, text) => { writes.push(path); files[path] = text },
      createFolder: async () => {},
      renameFolder: async () => '',
      listFolders: async () => [...new Set(Object.keys(files).map((p) => p.slice(0, p.lastIndexOf('/'))))]
        .map((dir) => (dir.startsWith('trash/') ? { folder: 'trash' as const, subpath: dir.slice(6) } : { folder: 'inbox' as const, subpath: dir })),
      vaultLayout: async () => ({ primaryNotesAtRoot: true })
    }
    return { ops: createDatabaseOps(io), writes, files }
  }
  const schema = (doc: DatabaseDoc): string => JSON.stringify({ version: 1, idFieldId: doc.idFieldId, fields: doc.fields, views: [], activeViewId: '' })

  it('follows a moved database without writing, and saves the new path with the next schema', async () => {
    const { ops, writes, files } = vault({
      'Projects.base/schema.json': schema(projects), 'Projects.base/data.csv': 'pk,name,ms,sum\np1,Website,m1,7\n',
      'Steps.base/schema.json': schema(milestones), 'Steps.base/data.csv': 'mk,name,cost\nm1,Design,10\n'
    })
    const doc = await ops.openDatabase('Projects.base/data.csv')
    expect(doc.fields.find((f) => f.id === 'ms')?.relation?.database).toBe('Steps.base')
    expect(doc.rows[0].cells.sum).toBe('7')
    expect(writes).toEqual([])
    await ops.writeDatabaseSchema(doc.path, doc, doc.rows)
    const saved = JSON.parse(files['Projects.base/schema.json'])
    expect(saved.fields[2].relation).toEqual({ database: 'Steps.base', key: 'mk' })
    for (const key of ['linksMoved', 'linksMissing', 'rowIdsUnsaved', 'rows']) expect(saved).not.toHaveProperty(key)
  })
  it('does not link into Trash', async () => {
    const { ops } = vault({
      'Projects.base/schema.json': schema(projects), 'Projects.base/data.csv': 'pk,name\n',
      'trash/Milestones.base/schema.json': schema(milestones), 'trash/Milestones.base/data.csv': 'mk,name\n'
    })
    expect((await ops.openDatabase('Projects.base/data.csv')).linksMissing).toEqual(['Milestones.base'])
  })
  it('says when a row has an id of this read only', async () => {
    const { ops, writes } = vault({ 'M.base/schema.json': schema(milestones), 'M.base/data.csv': 'mk,name,cost\n,New,1\n' })
    expect((await ops.openDatabase('M.base/data.csv')).rowIdsUnsaved).toBe(true)
    expect(writes).toEqual([])
  })
})
