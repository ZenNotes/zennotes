import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBackend } from '../backend'
import type { ParsedArgs } from '../args'
import { cmdBaseAdd, cmdBaseCreate, cmdBaseGet, cmdBaseList, cmdBaseRows, cmdBaseSet } from './base'

function makeArgs(positionals: string[], flags: Array<[string, string]> = []): ParsedArgs {
  const map = new Map<string, string[]>()
  for (const [k, v] of flags) map.set(k, [...(map.get(k) ?? []), v])
  return { positionals, flags: map }
}

let tmpDir: string
let root: string
let dbDir: string
let out: string[]

const lastJson = (): Record<string, unknown> => JSON.parse(out.join('')) as Record<string, unknown>

beforeAll(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zen-base-cli-'))
  root = path.join(tmpDir, 'vault')
  dbDir = path.join(root, 'inbox', 'Meetings.base')
  for (const d of ['inbox', 'quick', 'archive', 'trash']) {
    await fsp.mkdir(path.join(root, d), { recursive: true })
  }
  await fsp.mkdir(dbDir, { recursive: true })
  await fsp.writeFile(
    path.join(dbDir, 'data.csv'),
    'id,Name,Project,Ref\nrow-1,Kickoff,,\n'
  )
  await fsp.writeFile(
    path.join(dbDir, 'schema.json'),
    JSON.stringify({
      version: 1,
      idFieldId: 'f_id',
      fields: [
        { id: 'f_id', name: 'id', type: 'text', hidden: true },
        { id: 'f_name', name: 'Name', type: 'text' },
        { id: 'f_project', name: 'Project', type: 'select', options: [] },
        { id: 'f_ref', name: 'Ref', type: 'note' }
      ],
      views: [{ id: 'v1', name: 'Table', type: 'table', filters: [], sorts: [] }],
      activeViewId: 'v1'
    })
  )
})

afterAll(async () => {
  await fsp.rm(tmpDir, { recursive: true, force: true })
})

beforeEach(() => {
  out = []
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    out.push(String(chunk))
    return true
  })
})

const backend = (): ReturnType<typeof createBackend> => createBackend({ kind: 'local', root })

describe('zn base', () => {
  it('lists databases', async () => {
    await cmdBaseList(backend(), makeArgs([], [['json', 'true']]))
    const rows = JSON.parse(out.join('')) as Array<{ title: string; path: string }>
    expect(rows.map((d) => d.title)).toContain('Meetings')
  })

  it('adds a row with grid semantics: select options mint, a body makes a page', async () => {
    await cmdBaseAdd(
      backend(),
      makeArgs(
        ['Meetings'],
        [
          ['set', 'Name=Retro'],
          ['set', 'Project=Acme'],
          ['set', 'Ref=[[Some Note]]'],
          ['body', 'Summary of the retro.'],
          ['json', 'true']
        ]
      )
    )
    const added = lastJson()
    expect(added.ok).toBe(true)
    expect((added.cells as Record<string, string>).Project).toBe('Acme')

    const csv = await fsp.readFile(path.join(dbDir, 'data.csv'), 'utf8')
    expect(csv).toContain('Retro,Acme,[[Some Note]]')

    const schema = JSON.parse(await fsp.readFile(path.join(dbDir, 'schema.json'), 'utf8')) as {
      fields: Array<{ name: string; options?: Array<{ value: string }> }>
      pages?: Record<string, string>
    }
    expect(schema.fields.find((f) => f.name === 'Project')?.options?.map((o) => o.value)).toEqual([
      'Acme'
    ])
    expect(Object.values(schema.pages ?? {})).toContain('Retro.md')

    const page = await fsp.readFile(path.join(dbDir, 'Retro.md'), 'utf8')
    expect(page).toContain('Project: Acme')
    expect(page).toContain('Ref: "[[Some Note]]"')
    expect(page).toContain('# Retro')
    expect(page).toContain('Summary of the retro.')
  })

  it('resolves rows by title and reports them', async () => {
    await cmdBaseGet(backend(), makeArgs(['Meetings', 'Retro'], [['json', 'true']]))
    const row = lastJson()
    expect((row.cells as Record<string, string>).Project).toBe('Acme')
    expect(row.page).toBeTruthy()

    out = []
    await cmdBaseRows(backend(), makeArgs(['inbox/Meetings.base'], [['json', 'true']]))
    const rows = JSON.parse(out.join('')) as Array<{ title: string }>
    expect(rows.map((r) => r.title)).toEqual(['Kickoff', 'Retro'])
  })

  it('sets fields and re-mirrors the page frontmatter, preserving the body', async () => {
    await cmdBaseSet(
      backend(),
      makeArgs(['Meetings', 'Retro'], [
        ['set', 'Project=Beta'],
        ['json', 'true']
      ])
    )
    const updated = lastJson()
    expect((updated.cells as Record<string, string>).Project).toBe('Beta')

    const schema = JSON.parse(await fsp.readFile(path.join(dbDir, 'schema.json'), 'utf8')) as {
      fields: Array<{ name: string; options?: Array<{ value: string }> }>
    }
    expect(
      schema.fields.find((f) => f.name === 'Project')?.options?.map((o) => o.value)
    ).toEqual(['Acme', 'Beta'])

    const page = await fsp.readFile(path.join(dbDir, 'Retro.md'), 'utf8')
    expect(page).toContain('Project: Beta')
    expect(page).toContain('Summary of the retro.')
  })

  it('adds the row to the picks of the view the database opens on, and nowhere else', async () => {
    const dir = path.join(root, 'inbox', 'Reading.base')
    await fsp.mkdir(dir, { recursive: true })
    await fsp.writeFile(path.join(dir, 'data.csv'), 'id,Title\nr1,Dune\nr2,Emma\n')
    const views = (picks: Record<string, string[] | undefined>) =>
      Object.entries(picks).map(([id, pickedRowIds]) => ({
        id,
        name: id === 'shelf' ? 'Shelf' : id === 'all' ? 'All' : 'Later',
        type: 'table',
        filters: [],
        sorts: [],
        ...(pickedRowIds ? { pickedRowIds } : {})
      }))
    const writeSchema = (activeViewId: string) =>
      fsp.writeFile(
        path.join(dir, 'schema.json'),
        JSON.stringify({
          version: 1,
          idFieldId: 'f_id',
          fields: [
            { id: 'f_id', name: 'id', type: 'text', hidden: true },
            { id: 'f_title', name: 'Title', type: 'text' }
          ],
          views: views({ shelf: ['r1'], all: undefined, later: ['r2'] }),
          activeViewId
        })
      )
    const readViews = async () =>
      (JSON.parse(await fsp.readFile(path.join(dir, 'schema.json'), 'utf8')) as {
        views: Array<{ id: string; pickedRowIds?: string[] }>
      }).views

    // The database opens on Shelf, which shows only Dune: the new row joins it.
    await writeSchema('shelf')
    await cmdBaseAdd(backend(), makeArgs(['Reading'], [['set', 'Title=Ulysses'], ['json', 'true']]))
    const added = lastJson()
    expect(added.pickedInView).toBe('Shelf')
    const after = await readViews()
    expect(after.find((v) => v.id === 'shelf')?.pickedRowIds).toEqual(['r1', added.id])
    // A view with picks the user is not looking at keeps them.
    expect(after.find((v) => v.id === 'later')?.pickedRowIds).toEqual(['r2'])
    expect(after.find((v) => v.id === 'all')).not.toHaveProperty('pickedRowIds')

    // Opening on a view of every row, the add changes no view's picks.
    await writeSchema('all')
    out = []
    await cmdBaseAdd(backend(), makeArgs(['Reading'], [['set', 'Title=Middlemarch']]))
    expect(out.join('')).not.toContain('picked rows')
    const plain = await readViews()
    expect(plain.find((v) => v.id === 'shelf')?.pickedRowIds).toEqual(['r1'])
    expect(plain.find((v) => v.id === 'later')?.pickedRowIds).toEqual(['r2'])
    const csv = await fsp.readFile(path.join(dir, 'data.csv'), 'utf8')
    expect(csv).toContain('Middlemarch')

    // The text output says where the row went.
    await writeSchema('later')
    out = []
    await cmdBaseAdd(backend(), makeArgs(['Reading'], [['set', 'Title=Persuasion']]))
    expect(out.join('')).toContain('added to the picked rows of the Later view')
  })

  it('creates a database and rejects unknown fields helpfully', async () => {
    await cmdBaseCreate(backend(), makeArgs(['Logbook'], [['json', 'true']]))
    const created = lastJson()
    expect(created.path).toBe('inbox/Logbook.base/data.csv')

    await expect(
      cmdBaseSet(backend(), makeArgs(['Meetings', 'Retro'], [['set', 'Nope=1']]))
    ).rejects.toThrow(/No field named "Nope"/)
  })
})

describe('zn base on a column with a formula', () => {
  it('works it out after a set, and lets a set cell take its place', async () => {
    const dir = path.join(root, 'inbox', 'Sums.base')
    await fsp.mkdir(dir, { recursive: true })
    await fsp.writeFile(path.join(dir, 'data.csv'), 'id,Name,Plan,Twice\nr1,Rent,5,10\nr2,Food,3,6\n')
    await fsp.writeFile(
      path.join(dir, 'schema.json'),
      JSON.stringify({
        version: 1,
        idFieldId: 'id',
        fields: [
          { id: 'id', name: 'id', type: 'text', hidden: true },
          { id: 'name', name: 'Name', type: 'text' },
          { id: 'plan', name: 'Plan', type: 'number' },
          { id: 'twice', name: 'Twice', type: 'number', formula: '={@plan}*2' }
        ],
        views: [{ id: 'v', name: 'Table', type: 'table', filters: [], sorts: [] }],
        activeViewId: 'v'
      })
    )
    await cmdBaseSet(backend(), makeArgs(['Sums', 'Rent'], [['set', 'Plan=8']]))
    expect(await fsp.readFile(path.join(dir, 'data.csv'), 'utf8')).toContain('r1,Rent,8,16')
    await cmdBaseSet(backend(), makeArgs(['Sums', 'Rent'], [['set', 'Twice=1']]))
    expect(await fsp.readFile(path.join(dir, 'data.csv'), 'utf8')).toBe('id,Name,Plan,Twice\nr1,Rent,8,1\nr2,Food,3,6\n')
  })
})

describe('zn base on links between databases', () => {
  const view = { id: 'v', name: 'Table', type: 'table', filters: [], sorts: [] }
  const file = (name: string): string => path.join(root, 'inbox', `${name}.base`)
  const csv = (): Promise<string> => fsp.readFile(path.join(file('Work'), 'data.csv'), 'utf8')
  const set = (value: string): Promise<void> => cmdBaseSet(backend(), makeArgs(['Work', 'Website'], [['set', value]]))

  beforeEach(async () => {
    for (const [name, data, fields] of [
      ['Steps', 'id,Name,Cost\ns1,Design,100\ns2,"Build, then test",250\ns3,Twin,1\ns4,Twin,2\n', [
        { id: 'sid', name: 'id', type: 'text', hidden: true },
        { id: 'name', name: 'Name', type: 'text' },
        { id: 'cost', name: 'Cost', type: 'number' }
      ]],
      ['Work', 'id,Name,Plan,Total\nw1,Website,s1,7\n', [
        { id: 'wid', name: 'id', type: 'text', hidden: true },
        { id: 'name', name: 'Name', type: 'text' },
        { id: 'plan', name: 'Plan', type: 'relation', relation: { database: 'inbox/Steps.base', key: 'sid' } },
        { id: 'total', name: 'Total', type: 'rollup', rollup: { relation: 'plan', field: 'cost', total: 'sum' } }
      ]]
    ] as const) {
      await fsp.mkdir(file(name), { recursive: true })
      await fsp.writeFile(path.join(file(name), 'data.csv'), data)
      await fsp.writeFile(
        path.join(file(name), 'schema.json'),
        JSON.stringify({ version: 1, idFieldId: fields[0].id, fields, views: [view], activeViewId: 'v' })
      )
    }
  })

  it('shows titles and a worked out total, and gives a script the ids', async () => {
    await cmdBaseGet(backend(), makeArgs(['Work', 'Website'], [['json', 'true']]))
    expect(lastJson()).toMatchObject({ cells: { Plan: 'Design', Total: '100' }, links: { Plan: ['s1'] } })
    out = []
    await cmdBaseRows(backend(), makeArgs(['Work']))
    expect(out.join('')).toContain('Design')
    expect(await csv()).toBe('id,Name,Plan,Total\nw1,Website,s1,7\n')
  })

  it('sets links by title or id, one or several', async () => {
    await set('Plan=Build, then test')
    expect(await csv()).toContain('w1,Website,s2,250')
    await set('Plan=design, s2')
    expect(await csv()).toContain('w1,Website,s1 s2,350')
    await set('Plan=s2 s1')
    expect(await csv()).toContain('w1,Website,s2 s1,350')
    await set('Plan=')
    expect(await csv()).toContain('w1,Website,,0')
  })

  it('keeps the titles on a page while the linked database is gone', async () => {
    const page = path.join(file('Work'), 'Website.md')
    const schema = JSON.parse(await fsp.readFile(path.join(file('Work'), 'schema.json'), 'utf8'))
    await fsp.writeFile(path.join(file('Work'), 'schema.json'), JSON.stringify({ ...schema, pages: { w1: 'Website.md' } }))
    await fsp.writeFile(page, '---\nPlan: Design\nTotal: 100\n---\n# Website\n')
    await fsp.rename(file('Steps'), path.join(root, 'Steps.away'))
    await set('Name=Site')
    expect(await csv()).toContain('w1,Site,s1,')
    expect(await fsp.readFile(page, 'utf8')).toContain('\nPlan: Design\n')
  })

  it('refuses a title that is not one record, and a value for a total', async () => {
    await expect(set('Plan=Nowhere')).rejects.toThrow('No record in Steps has the id or title "Nowhere"')
    await expect(set('Plan=Twin')).rejects.toThrow('names 2 records in Steps. Use an id: s3, s4')
    await expect(set('Total=5')).rejects.toThrow('Total is a linked total')
    expect(await csv()).toBe('id,Name,Plan,Total\nw1,Website,s1,7\n')
  })
})
