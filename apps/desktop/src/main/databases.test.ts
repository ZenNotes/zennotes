import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createDatabase,
  createRecordPage,
  readDatabase,
  renameDatabase,
  writeDatabaseRows,
  writeDatabaseSchema
} from './databases'

import { getVaultSettings, setVaultSettings, invalidateVaultSettingsCache, writeNoteComments, readNoteComments } from './vault'

const tmpDirs: string[] = []
async function makeVault(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'zennotes-db-'))
  tmpDirs.push(dir)
  await mkdir(path.join(dir, 'inbox'), { recursive: true })
  return dir
}

afterEach(async () => {
  await Promise.all(tmpDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

describe('createDatabase + readDatabase', () => {
  it('creates a .base folder (data.csv + schema.json) and reads it back', async () => {
    const root = await makeVault()
    const doc = await createDatabase(root, 'inbox', '', 'Projects')
    expect(doc.path).toBe('inbox/Projects.base/data.csv')
    expect(doc.title).toBe('Projects')
    expect(doc.fields.map((f) => f.name)).toEqual(['id', 'Name'])
    expect(doc.rows).toEqual([])
    expect(doc.views).toHaveLength(1)

    // both files exist inside the .base folder on disk
    await expect(readFile(path.join(root, doc.path), 'utf8')).resolves.toContain('id,Name')
    const sidecar = JSON.parse(
      await readFile(path.join(root, 'inbox/Projects.base/schema.json'), 'utf8')
    )
    expect(sidecar.version).toBe(1)
    expect(sidecar.fields).toHaveLength(2)

    // re-open yields the same shape
    const reopened = await readDatabase(root, doc.path)
    expect(reopened.idFieldId).toBe(doc.idFieldId)
  })

  it('avoids filename collisions', async () => {
    const root = await makeVault()
    const a = await createDatabase(root, 'inbox', '', 'Notes')
    const b = await createDatabase(root, 'inbox', '', 'Notes')
    expect(a.path).not.toBe(b.path)
  })

  it('writes a seeded database with the seed rows and inferred types (#832)', async () => {
    const root = await makeVault()
    const doc = await createDatabase(root, 'inbox', 'Work', 'Roadmap', {
      headers: ['Item', 'Done', 'Estimate'],
      rows: [
        ['Write "spec", v1', 'yes', '3'],
        ['Ship', 'no', '1']
      ],
      columnWidths: [240, null, null]
    })
    expect(doc.path).toBe('inbox/Work/Roadmap.base/data.csv')
    expect(doc.fields.map((f) => [f.name, f.type])).toEqual([
      ['id', 'text'],
      ['Item', 'text'],
      ['Done', 'checkbox'],
      ['Estimate', 'number']
    ])
    expect(doc.fields[1].width).toBe(240)
    expect(doc.rows).toHaveLength(2)

    const csv = await readFile(path.join(root, doc.path), 'utf8')
    const lines = csv.trimEnd().split('\n')
    expect(lines[0]).toBe('id,Item,Done,Estimate')
    expect(lines[1]).toBe(`${doc.rows[0].id},"Write ""spec"", v1",yes,3`)
    expect(lines[2]).toBe(`${doc.rows[1].id},Ship,no,1`)

    // Reopening through the sidecar yields the same rows and ids.
    const reopened = await readDatabase(root, doc.path)
    expect(reopened.rows).toEqual(doc.rows)
    expect(reopened.fields).toEqual(doc.fields)
  })
})

describe('writeDatabaseRows round-trip', () => {
  it('persists rows (incl. embedded commas) and reads them back', async () => {
    const root = await makeVault()
    const doc = await createDatabase(root, 'inbox', '', 'Tasks')
    const idField = doc.fields.find((f) => f.id === doc.idFieldId)!
    const nameField = doc.fields.find((f) => f.name === 'Name')!

    const written = await writeDatabaseRows(root, doc.path, [
      { id: 'r1', cells: { [idField.id]: 'r1', [nameField.id]: 'Alpha, with comma' } },
      { id: 'r2', cells: { [idField.id]: 'r2', [nameField.id]: 'Beta' } }
    ])
    expect(written.rows).toHaveLength(2)

    const reread = await readDatabase(root, doc.path)
    expect(reread.rows.map((r) => r.cells[nameField.id])).toEqual(['Alpha, with comma', 'Beta'])
    expect(reread.rows.map((r) => r.id)).toEqual(['r1', 'r2'])
  })
})

describe('formats and formulas on disk', () => {
  const CSV = 'id,Category,Budget,Actual,Left\nr1,Rent,2400,2000,\nr2,Food,800,900,\n'
  const SCHEMA = {
    version: 1,
    idFieldId: 'id',
    fields: [
      { id: 'id', name: 'id', type: 'text', hidden: true },
      { id: 'cat', name: 'Category', type: 'text' },
      { id: 'plan', name: 'Budget', type: 'number' },
      { id: 'spent', name: 'Actual', type: 'number' },
      { id: 'left', name: 'Left', type: 'number' }
    ],
    views: [{ id: 'v', name: 'Table', type: 'table', filters: [], sorts: [] }],
    activeViewId: 'v'
  }
  async function budget(schema: unknown = SCHEMA): Promise<{ root: string; rel: string; at: (name: string) => string }> {
    const root = await makeVault()
    const dir = path.join(root, 'inbox', 'Budget.base')
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'data.csv'), CSV)
    await writeFile(path.join(dir, 'schema.json'), `${JSON.stringify(schema, null, 2)}\n`)
    return { root, rel: 'inbox/Budget.base/data.csv', at: (name) => path.join(dir, name) }
  }

  it('does not replace a damaged schema.json with a guessed one', async () => {
    const { root, rel, at } = await budget()
    const damaged = (await readFile(at('schema.json'), 'utf8')).replace(',', '')
    await writeFile(at('schema.json'), damaged)
    await expect(readDatabase(root, rel)).rejects.toThrow(/^Budget was not opened, because its schema\.json is damaged/)
    expect(await readFile(at('schema.json'), 'utf8')).toBe(damaged)
    expect(await readFile(at('data.csv'), 'utf8')).toBe(CSV)
  })

  it('saves a base that uses neither exactly as before', async () => {
    const { root, rel, at } = await budget()
    const schema = await readFile(at('schema.json'), 'utf8')
    const doc = await readDatabase(root, rel)
    await writeDatabaseSchema(root, rel, doc, doc.rows)
    await writeDatabaseRows(root, rel, doc.rows)
    expect(JSON.parse(await readFile(at('schema.json'), 'utf8'))).toEqual(JSON.parse(schema))
    expect(await readFile(at('data.csv'), 'utf8')).toBe(CSV)
  })

  it('keeps formats, totals and formulas, and plain numbers in the CSV', async () => {
    const { root, rel, at } = await budget()
    const doc = await readDatabase(root, rel)
    const fields = doc.fields.map((f) =>
      f.id === 'plan'
        ? { ...f, format: { number: 'currency' as const, currency: 'USD' }, cellFormats: { r1: { fill: 'yellow' } } }
        : f.id === 'left' ? { ...f, formula: '={@plan}-{@spent}' } : f
    )
    const views = [{ ...doc.views[0], totals: { plan: 'sum' as const }, hideRowNumbers: true }]
    await writeDatabaseSchema(root, rel, { ...doc, fields, views }, doc.rows)
    expect(await readFile(at('data.csv'), 'utf8')).toBe(
      'id,Category,Budget,Actual,Left\nr1,Rent,2400,2000,400\nr2,Food,800,900,-100\n'
    )
    const again = await readDatabase(root, rel)
    expect(again.fields).toEqual(fields)
    expect(again.views).toEqual(views)
  })

  it('works results out again when another program changed an input, without writing on read', async () => {
    const { root, rel, at } = await budget({
      ...SCHEMA,
      fields: SCHEMA.fields.map((f) => (f.id === 'left' ? { ...f, formula: '={@plan}-{@spent}' } : f))
    })
    const doc = await readDatabase(root, rel)
    expect(doc.rows.map((row) => row.cells.left)).toEqual(['400', '-100'])
    expect(await readFile(at('data.csv'), 'utf8')).toBe(CSV)
    await writeDatabaseRows(root, rel, doc.rows)
    expect(await readFile(at('data.csv'), 'utf8')).toContain('r1,Rent,2400,2000,400')
  })
})

describe('createRecordPage', () => {
  it('creates a record-page note inside the database .base folder', async () => {
    const root = await makeVault()
    const doc = await createDatabase(root, 'inbox', '', 'Projects')
    const noteRel = await createRecordPage(
      root,
      doc.path,
      'My Task',
      '---\nName: My Task\n---\n# My Task\n'
    )
    expect(noteRel).toBe('inbox/Projects.base/My Task.md') // record pages live in the .base folder
    await expect(readFile(path.join(root, noteRel), 'utf8')).resolves.toContain('# My Task')
  })
})

describe('renameDatabase', () => {
  it('renames the .base folder, preserving data, schema, and record pages', async () => {
    const root = await makeVault()
    const doc = await createDatabase(root, 'inbox', '', 'Old')
    await createRecordPage(root, doc.path, 'Rec', '# Rec')

    const newPath = await renameDatabase(root, doc.path, 'New Name')
    expect(newPath).toBe('inbox/New Name.base/data.csv')

    const reopened = await readDatabase(root, newPath)
    expect(reopened.title).toBe('New Name')
    // The record page moved with the folder.
    await expect(
      readFile(path.join(root, 'inbox/New Name.base/Rec.md'), 'utf8')
    ).resolves.toContain('# Rec')
    // The old folder is gone.
    await expect(readFile(path.join(root, 'inbox/Old.base/data.csv'), 'utf8')).rejects.toThrow()
  })
})


describe('database rename comments', () => {
  it.each(['inbox', 'root'] as const)('moves record comments with custom folder settings in %s mode', async (location) => {
    const root = await makeVault()
    await setVaultSettings(root, { ...await getVaultSettings(root), primaryNotesLocation: location, systemFolderPaths: { inbox: 'My Notes' }, folderIcons: { 'inbox:Work/People.base': 'book' }, folderColors: { 'inbox:Work/People.base': 'blue' } })
    const doc = await createDatabase(root, 'inbox', 'Work', 'People')
    const page = await createRecordPage(root, doc.path, 'Record', 'Record body.')
    await writeNoteComments(root, page, [{ notePath: page, anchorStart: 0, anchorEnd: 6, anchorText: 'Record', body: 'Keep comment' }])
    const renamed = await renameDatabase(root, doc.path, 'Customers')
    const nextPage = renamed.replace('data.csv', 'Record.md')
    expect(await readNoteComments(root, nextPage)).toMatchObject([{ notePath: nextPage, body: 'Keep comment' }])
    expect(await readNoteComments(root, page)).toEqual([])
    invalidateVaultSettingsCache(root)
    const settings = await getVaultSettings(root)
    expect(settings.folderIcons['inbox:Work/Customers.base']).toBe('book')
    expect(settings.folderColors['inbox:Work/Customers.base']).toBe('blue')
    expect(settings.folderIcons['inbox:Work/People.base']).toBeUndefined()
  })
})

describe('adopting a plain CSV (no sidecar)', () => {
  it('infers schema, materializes the sidecar + stable ids, and is stable on re-read', async () => {
    const root = await makeVault()
    await writeFile(
      path.join(root, 'inbox/people.csv'),
      'Name,Age,Active\nAda,36,true\nGrace,40,false\n',
      'utf8'
    )

    const doc = await readDatabase(root, 'inbox/people.csv')
    const byName = new Map(doc.fields.map((f) => [f.name, f]))
    expect(byName.get('Age')!.type).toBe('number')
    expect(byName.get('Active')!.type).toBe('checkbox')
    expect(doc.rows).toHaveLength(2)

    // sidecar was materialized
    await expect(
      readFile(path.join(root, 'inbox/people.csv.base.json'), 'utf8')
    ).resolves.toContain('"version": 1')

    // ids are stable across re-read (the CSV gained an id column)
    const firstIds = doc.rows.map((r) => r.id)
    const reread = await readDatabase(root, 'inbox/people.csv')
    expect(reread.rows.map((r) => r.id)).toEqual(firstIds)
    expect(firstIds.every((id) => id.length > 0)).toBe(true)
  })
})
