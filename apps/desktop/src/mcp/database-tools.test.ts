// The database tools beyond the shared fixture: each field type's write and
// read rules, the refusals, and that nothing is written that no call asked for.
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newMcpScope, type McpScopeFlags } from '@shared/mcp-scope'
import { createBackend, type VaultBackend } from '../cli/backend'
import { callTool, runMcpServer } from './server'
import { treatRecordPagesAsNotes } from './vault-ops'

const SCHEMA = {
  version: 1,
  idFieldId: 'f-id',
  fields: [
    { id: 'f-id', name: 'id', type: 'text', hidden: true },
    { id: 'f-name', name: 'Name', type: 'text' },
    { id: 'f-status', name: 'Status', type: 'select', options: [{ id: 'o1', value: 'Todo' }] },
    { id: 'f-done', name: 'Done', type: 'checkbox' },
    { id: 'f-due', name: 'Due', type: 'date' },
    { id: 'f-points', name: 'Points', type: 'number' },
    { id: 'f-tags', name: 'Tags', type: 'multiSelect', options: [{ id: 'o2', value: 'web' }] },
    { id: 'f-owner', name: 'Owner', type: 'note' },
    { id: 'f-related', name: 'Related', type: 'noteMulti' }
  ],
  views: [{ id: 'v1', name: 'Table', type: 'table', filters: [], sorts: [] }],
  activeViewId: 'v1',
  pages: { r1: 'Ship it.md' }
}

const CSV = 'id,Name,Status,Done,Due,Points,Tags,Owner,Related\nr1,Ship it,Todo,false,,3,web,,\n'
const PAGE = '---\nStatus: Todo\n---\n# Ship it\n\nShip notes\n'

let root: string
const clients: Client[] = []

const at = (rel: string): string => path.join(root, ...rel.split('/'))
const read = (rel: string): Promise<string> => fsp.readFile(at(rel), 'utf8')
const exists = (rel: string): Promise<boolean> =>
  fsp.lstat(at(rel)).then(
    () => true,
    () => false
  )

async function write(files: Record<string, string>): Promise<void> {
  for (const [rel, body] of Object.entries(files)) {
    await fsp.mkdir(path.dirname(at(rel)), { recursive: true })
    await fsp.writeFile(at(rel), body)
  }
}

async function connect(flags?: McpScopeFlags): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await runMcpServer({
    resolveTarget: async () => ({ kind: 'local', root }),
    scope: flags ? newMcpScope(flags) : null,
    transport: serverTransport
  })
  const client = new Client({ name: 'database-tools', version: '0' })
  await client.connect(clientTransport)
  clients.push(client)
  return client
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>
): Promise<{ text: string; isError: boolean }> {
  const result = await client.callTool({ name, arguments: args })
  const parts = result.content as { text?: string }[]
  return { text: parts[0]?.text ?? '', isError: !!result.isError }
}

async function ok(client: Client, name: string, args: Record<string, unknown>): Promise<any> {
  const { text, isError } = await call(client, name, args)
  expect(isError, text).toBe(false)
  return JSON.parse(text)
}

async function refused(client: Client, name: string, args: Record<string, unknown>): Promise<string> {
  const { text, isError } = await call(client, name, args)
  expect(isError, text).toBe(true)
  return text.replace(/^Error: /, '')
}

/** Sets one field of r1 and answers the cell as stored and as read back. */
async function roundTrip(
  client: Client,
  field: string,
  value: unknown
): Promise<{ cell: string; value: unknown }> {
  const record = await ok(client, 'update_record', {
    database: 'Tracker',
    id: 'r1',
    values: { [field]: value }
  })
  const [header, row] = (await read('Projects/Tracker.base/data.csv')).split('\n')
  const columns = header.split(',')
  // The cells this test stores hold no commas or quotes, bar multiSelect's.
  const cells = row.match(/("[^"]*"|[^,]*)(,|$)/g)!.map((c) => c.replace(/,$/, '').replace(/^"|"$/g, ''))
  return { cell: cells[columns.indexOf(field)], value: record.values[field] }
}

beforeEach(async () => {
  root = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'zen-db-tools-')))
  vi.stubEnv('ZENNOTES_CONFIG_DIR', path.join(root, '.config-for-test'))
  vi.stubEnv('ZENNOTES_USER_DATA_PATH', path.join(root, '.config-for-test'))
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  await write({
    '.zennotes/vault.json': '{"primaryNotesLocation":"root"}',
    'Projects/Tracker.base/data.csv': CSV,
    'Projects/Tracker.base/schema.json': `${JSON.stringify(SCHEMA, null, 2)}\n`,
    'Projects/Tracker.base/Ship it.md': PAGE
  })
})

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await fsp.rm(root, { recursive: true, force: true })
})

describe('values as the grid stores them', () => {
  it('writes text as given and other scalars as their JSON text', async () => {
    const client = await connect()
    expect(await roundTrip(client, 'Name', 42)).toEqual({ cell: '42', value: '42' })
    expect(await roundTrip(client, 'Name', true)).toEqual({ cell: 'true', value: 'true' })
    expect(await roundTrip(client, 'Name', null)).toEqual({ cell: '', value: '' })
  })

  it('takes a number or a numeric string, trimmed, and clears on null or ""', async () => {
    const client = await connect()
    expect(await roundTrip(client, 'Points', ' 7 ')).toEqual({ cell: '7', value: 7 })
    expect(await roundTrip(client, 'Points', '.5')).toEqual({ cell: '.5', value: 0.5 })
    expect(await roundTrip(client, 'Points', '-1e3')).toEqual({ cell: '-1e3', value: -1000 })
    expect(await roundTrip(client, 'Points', 0.1)).toEqual({ cell: '0.1', value: 0.1 })
    expect(await roundTrip(client, 'Points', '')).toEqual({ cell: '', value: null })
    expect(await roundTrip(client, 'Points', 2)).toEqual({ cell: '2', value: 2 })
    expect(await roundTrip(client, 'Points', null)).toEqual({ cell: '', value: null })
    expect(await refused(client, 'update_record', { database: 'Tracker', id: 'r1', values: { Points: '1,5' } })).toBe(
      'Points takes a number, not "1,5".'
    )
  })

  it('reads a number cell that is not one as the text it holds', async () => {
    await write({ 'Projects/Tracker.base/data.csv': CSV.replace(',3,', ',lots,') })
    const client = await connect()
    const record = await ok(client, 'read_record', { database: 'Tracker', id: 'r1' })
    expect(record.values.Points).toBe('lots')
  })

  it('takes checkbox words and booleans, null as false, and nothing else', async () => {
    const client = await connect()
    expect(await roundTrip(client, 'Done', ' Checked ')).toEqual({ cell: 'true', value: true })
    expect(await roundTrip(client, 'Done', 'no')).toEqual({ cell: 'false', value: false })
    expect(await roundTrip(client, 'Done', 'x')).toEqual({ cell: 'true', value: true })
    expect(await roundTrip(client, 'Done', '')).toEqual({ cell: 'false', value: false })
    expect(await roundTrip(client, 'Done', true)).toEqual({ cell: 'true', value: true })
    expect(await roundTrip(client, 'Done', null)).toEqual({ cell: 'false', value: false })
    expect(await refused(client, 'update_record', { database: 'Tracker', id: 'r1', values: { Done: 1 } })).toBe(
      'Done takes true or false, not "1".'
    )
  })

  it('takes a real calendar date only', async () => {
    const client = await connect()
    expect(await roundTrip(client, 'Due', '2028-02-29')).toEqual({ cell: '2028-02-29', value: '2028-02-29' })
    expect(await roundTrip(client, 'Due', '')).toEqual({ cell: '', value: '' })
    for (const bad of ['2027-02-29', '2026-1-05', ' 2026-01-05']) {
      expect(await refused(client, 'update_record', { database: 'Tracker', id: 'r1', values: { Due: bad } })).toBe(
        `Due takes a date as YYYY-MM-DD, not "${bad}".`
      )
    }
  })

  it('makes an option for a new select value, trimmed and without commas', async () => {
    const client = await connect()
    expect(await roundTrip(client, 'Status', ' Blocked,later ')).toEqual({
      cell: 'Blocked later',
      value: 'Blocked later'
    })
    expect(await roundTrip(client, 'Status', 'Todo')).toEqual({ cell: 'Todo', value: 'Todo' })
    const described = await ok(client, 'describe_database', { database: 'Tracker' })
    expect(described.fields.find((f: { name: string }) => f.name === 'Status').options).toEqual([
      'Todo',
      'Blocked later'
    ])
  })

  it('takes multiSelect values as a list or one comma string, without blanks or repeats', async () => {
    const client = await connect()
    expect(await roundTrip(client, 'Tags', ['qa', ' web ', 'qa', ''])).toEqual({
      cell: 'qa, web',
      value: ['qa', 'web']
    })
    expect(await roundTrip(client, 'Tags', 'a, ,b,a')).toEqual({ cell: 'a, b', value: ['a', 'b'] })
    expect(await roundTrip(client, 'Tags', null)).toEqual({ cell: '', value: [] })
    const described = await ok(client, 'describe_database', { database: 'Tracker' })
    expect(described.fields.find((f: { name: string }) => f.name === 'Tags').options).toEqual([
      'web',
      'qa',
      'a',
      'b'
    ])
    expect(
      await refused(client, 'update_record', { database: 'Tracker', id: 'r1', values: { Tags: [{ a: 1 }] } })
    ).toBe('Tags takes one value, not an object.')
  })

  it('stores one note link from a title, a path, a link or a list of one', async () => {
    const client = await connect()
    expect(await roundTrip(client, 'Owner', 'Plan')).toEqual({ cell: '[[Plan]]', value: 'Plan' })
    expect(await roundTrip(client, 'Owner', ['Projects/Plan.md'])).toEqual({
      cell: '[[Projects/Plan.md]]',
      value: 'Projects/Plan.md'
    })
    expect(await roundTrip(client, 'Owner', '[[ Notes ]]')).toEqual({ cell: '[[Notes]]', value: 'Notes' })
    expect(await roundTrip(client, 'Owner', [])).toEqual({ cell: '', value: null })
    expect(
      await refused(client, 'update_record', { database: 'Tracker', id: 'r1', values: { Owner: '[[A]] [[B]]' } })
    ).toBe('Owner takes note titles or paths, not "[[A]] [[B]]".')
  })

  it('stores note links from a list, a string of links, or one bare target', async () => {
    const client = await connect()
    expect(await roundTrip(client, 'Related', ['A', '[[B]]'])).toEqual({
      cell: '[[A]] [[B]]',
      value: ['A', 'B']
    })
    expect(await roundTrip(client, 'Related', '[[C]]  [[D, E]]')).toEqual({
      cell: '[[C]] [[D, E]]',
      value: ['C', 'D, E']
    })
    expect(await roundTrip(client, 'Related', 'Plain title')).toEqual({
      cell: '[[Plain title]]',
      value: ['Plain title']
    })
    for (const bad of ['see [[A]]', '[[|alias]]', 'a|b]', 'two\nlines']) {
      expect(
        await refused(client, 'update_record', { database: 'Tracker', id: 'r1', values: { Related: bad } })
      ).toBe(`Related takes note titles or paths, not "${bad}".`)
    }
  })

  it('stores the text a link shows, and reads the note it goes to (#1219)', async () => {
    const client = await connect()
    for (const given of ['Plan|the plan', '[[Plan|the plan]]', ' [[ Plan | the plan ]] ', 'Plan\\|the plan', ['Plan|the plan']]) {
      expect(await roundTrip(client, 'Owner', given)).toEqual({ cell: '[[Plan|the plan]]', value: 'Plan' })
    }
    expect(await roundTrip(client, 'Owner', 'Plan|')).toEqual({ cell: '[[Plan]]', value: 'Plan' })
    for (const given of [['Plan|the plan', 'Notes'], '[[Plan|the plan]] [[Notes]]']) {
      expect(await roundTrip(client, 'Related', given)).toEqual({
        cell: '[[Plan|the plan]] [[Notes]]',
        value: ['Plan', 'Notes']
      })
    }
  })

  it('keeps the text a link shows when the titles it read are written back (#1219)', async () => {
    const client = await connect()
    await roundTrip(client, 'Related', ['Plan|the plan', 'Plan|again', 'Notes'])
    expect(await roundTrip(client, 'Related', ['Plan', 'Plan', 'Notes', 'New'])).toEqual({
      cell: '[[Plan|the plan]] [[Plan|again]] [[Notes]] [[New]]',
      value: ['Plan', 'Plan', 'Notes', 'New']
    })
    expect((await roundTrip(client, 'Related', '[[Notes]] [[Plan]]')).cell).toBe('[[Notes]] [[Plan|the plan]]')
    expect((await roundTrip(client, 'Related', ['Plan|other'])).cell).toBe('[[Plan|other]]')
    expect((await roundTrip(client, 'Related', ['Plan|'])).cell).toBe('[[Plan]]')
    expect((await roundTrip(client, 'Related', ['Plan'])).cell).toBe('[[Plan]]')

    await roundTrip(client, 'Owner', 'Plan|the plan')
    expect((await roundTrip(client, 'Owner', 'Plan')).cell).toBe('[[Plan|the plan]]')
    expect((await roundTrip(client, 'Owner', 'Notes')).cell).toBe('[[Notes]]')
  })

  it('refuses several links written as one bare text (#1219)', async () => {
    const client = await connect()
    expect(
      await refused(client, 'update_record', {
        database: 'Tracker',
        id: 'r1',
        values: { Related: 'Plan|a, Notes|b' }
      })
    ).toBe('Related takes note titles or paths, not "Plan|a, Notes|b".')
  })

  it('takes a field by id, and never the id field', async () => {
    const client = await connect()
    expect(await roundTrip(client, 'Name', 'Renamed')).toMatchObject({ value: 'Renamed' })
    const record = await ok(client, 'update_record', {
      database: 'Tracker',
      id: 'r1',
      values: { 'f-name': 'By id' }
    })
    expect(record.values.Name).toBe('By id')
    expect(
      await refused(client, 'update_record', { database: 'Tracker', id: 'r1', values: { 'f-id': 'x' } })
    ).toBe('The id field cannot be set.')
  })

  it('writes nothing when one value of several does not fit', async () => {
    const client = await connect()
    const before = await read('Projects/Tracker.base/data.csv')
    const schema = await read('Projects/Tracker.base/schema.json')
    await refused(client, 'update_record', {
      database: 'Tracker',
      id: 'r1',
      values: { Status: 'Brand new', Points: 'many' }
    })
    expect(await read('Projects/Tracker.base/data.csv')).toBe(before)
    expect(await read('Projects/Tracker.base/schema.json')).toBe(schema)
  })
})

describe('records', () => {
  it("re-mirrors a page's properties and keeps its text", async () => {
    const client = await connect()
    await ok(client, 'update_record', { database: 'Tracker', id: 'r1', values: { Status: 'Done' } })
    const page = await read('Projects/Tracker.base/Ship it.md')
    expect(page).toContain('Status: Done')
    expect(page).toContain('Ship notes')
    expect(page).not.toContain('Status: Todo')
  })

  it('joins the picks of the active view, as + Row does', async () => {
    const picked = {
      ...SCHEMA,
      views: [{ id: 'v1', name: 'Mine', type: 'table', filters: [], sorts: [], pickedRowIds: ['r1'] }]
    }
    await write({ 'Projects/Tracker.base/schema.json': JSON.stringify(picked) })
    const client = await connect()
    const created = await ok(client, 'create_record', { database: 'Tracker', values: { Name: 'New' } })
    const schema = JSON.parse(await read('Projects/Tracker.base/schema.json'))
    expect(schema.views[0].pickedRowIds).toEqual(['r1', created.id])
    expect(created).not.toHaveProperty('page')
  })

  it('makes a page with `page: true`, titled by the record', async () => {
    const client = await connect()
    const created = await ok(client, 'create_record', { database: 'Tracker', page: true })
    expect(created).toMatchObject({ title: 'Untitled', page: 'Projects/Tracker.base/Untitled.md' })
    expect(await read('Projects/Tracker.base/Untitled.md')).toContain('# Untitled\n\n')
  })

  it('leaves a page another row maps where and as it is', async () => {
    await write({
      'Projects/Tracker.base/data.csv': `${CSV}r2,Twin,,,,,,,\n`,
      'Projects/Tracker.base/schema.json': JSON.stringify({
        ...SCHEMA,
        pages: { r1: 'Ship it.md', r2: 'Ship it.md' }
      })
    })
    const client = await connect()
    expect(await ok(client, 'delete_record', { database: 'Tracker', id: 'r1', trashPage: true })).toEqual({
      deleted: 'r1',
      page: 'Projects/Tracker.base/Ship it.md',
      pageTrashed: false
    })
    expect(await read('Projects/Tracker.base/Ship it.md')).toBe(PAGE)
    expect(JSON.parse(await read('Projects/Tracker.base/schema.json')).pages).toEqual({ r2: 'Ship it.md' })
  })

  it('pages through records, and refuses a limit or offset out of range', async () => {
    const client = await connect()
    expect(await ok(client, 'list_records', { database: 'Tracker', offset: 5 })).toMatchObject({
      total: 1,
      offset: 5,
      records: []
    })
    for (const limit of [0, 1001, 1.5, -1]) {
      expect(await refused(client, 'list_records', { database: 'Tracker', limit })).toBe(
        'limit must be a whole number from 1 to 1000'
      )
    }
    expect(await refused(client, 'list_records', { database: 'Tracker', offset: -1 })).toBe(
      'offset must be a whole number, 0 or more'
    )
    expect(await refused(client, 'list_records', { database: 'Tracker', limit: '5' })).toBe(
      'limit must be a number'
    )
  })

  it('asks for values to change, and names the fields there are', async () => {
    const client = await connect()
    expect(await refused(client, 'update_record', { database: 'Tracker', id: 'r1' })).toBe(
      'Give values to change.'
    )
    expect(
      await refused(client, 'update_record', { database: 'Tracker', id: 'r1', values: { Nope: 1 } })
    ).toBe('No field named "Nope" in Tracker. Fields: Name, Status, Done, Due, Points, Tags, Owner, Related')
  })
})

describe('databases made at the same time', () => {
  it('each get a folder of their own', async () => {
    const client = await connect()
    const made = await Promise.all(
      ['A', 'B', 'C'].map((name) => ok(client, 'create_database', { title: 'Plan', fields: [{ name }] }))
    )
    expect(new Set(made.map((db) => db.path)).size).toBe(3)
    for (const [i, name] of ['A', 'B', 'C'].entries()) {
      const db = await ok(client, 'describe_database', { database: made[i].path })
      expect(db.fields.map((f: { name: string }) => f.name)).toEqual([name])
    }
  })
})

describe('finding a database', () => {
  it('refuses a title two databases share, and takes either path', async () => {
    await write({
      'Archive2/Tracker.base/data.csv': CSV,
      'Archive2/Tracker.base/schema.json': JSON.stringify(SCHEMA)
    })
    const client = await connect()
    expect(await refused(client, 'describe_database', { database: 'TRACKER' })).toBe(
      '"TRACKER" names more than one database. Use its path from list_databases.'
    )
    expect(await ok(client, 'describe_database', { database: 'Archive2\\Tracker.base' })).toMatchObject({
      path: 'Archive2/Tracker.base/data.csv'
    })
  })

  it('leaves a database in the trash out', async () => {
    await write({
      'trash/Old.base/data.csv': CSV,
      'trash/Old.base/schema.json': JSON.stringify(SCHEMA)
    })
    const client = await connect()
    expect(await ok(client, 'list_databases', {})).toEqual([
      { title: 'Tracker', path: 'Projects/Tracker.base/data.csv' }
    ])
    expect(await refused(client, 'read_record', { database: 'Old', id: 'r1' })).toBe(
      'No database matches "Old". Call list_databases to see the databases you can reach.'
    )
  })

  it('writes no schema for a database whose schema is damaged, or is empty', async () => {
    const damaged =
      'Broken was not opened, because its schema.json is damaged. Repair the file, or delete it to start with a new one.'
    const none = 'Broken has no schema yet. Open it in ZenNotes once, then try again.'
    for (const [schema, message] of [['{not json', damaged], ['{}', damaged], ['', none]]) {
      await write({ 'Projects/Broken.base/data.csv': 'Name\na\n', 'Projects/Broken.base/schema.json': schema })
      const client = await connect()
      for (const [tool, args] of [
        ['describe_database', {}],
        ['list_records', {}],
        ['read_record', { id: 'a' }],
        ['create_record', { values: { Name: 'b' } }],
        ['delete_record', { id: 'a' }]
      ] as const) {
        expect(await refused(client, tool, { database: 'Broken', ...args })).toBe(message)
      }
      expect(await read('Projects/Broken.base/schema.json')).toBe(schema)
      expect(await read('Projects/Broken.base/data.csv')).toBe('Name\na\n')
    }
  })
})

describe('a record page the scope hides', () => {
  const flags = { access: 'write', deny: ['Projects/Tracker.base/Ship it.md'] } as const

  it('is not reported, rewritten or trashed', async () => {
    const client = await connect(flags)
    const record = await ok(client, 'read_record', { database: 'Tracker', id: 'r1' })
    expect(record).not.toHaveProperty('page')
    await ok(client, 'update_record', { database: 'Tracker', id: 'r1', values: { Status: 'Done' } })
    expect(await read('Projects/Tracker.base/Ship it.md')).toBe(PAGE)
    expect(await ok(client, 'delete_record', { database: 'Tracker', id: 'r1', trashPage: true })).toEqual({
      deleted: 'r1',
      pageTrashed: false
    })
    expect(await read('Projects/Tracker.base/Ship it.md')).toBe(PAGE)
  })

  it('is stepped past by a new page of the same name', async () => {
    const client = await connect(flags)
    const created = await ok(client, 'create_record', {
      database: 'Tracker',
      values: { Name: 'Ship it' },
      page: true
    })
    expect(created.page).toBe('Projects/Tracker.base/Ship it 2.md')
    expect(await read('Projects/Tracker.base/Ship it.md')).toBe(PAGE)
    expect(await exists('Projects/Tracker.base/Ship it 2.md')).toBe(true)
  })
})

describe('on a ZenNotes server', () => {
  /** A local vault dressed as a server's, as the scoped-backend tests do. */
  function serverBacked(): VaultBackend {
    treatRecordPagesAsNotes(root)
    const local = createBackend({ kind: 'local', root })
    return { ...local, kind: 'remote', root: '', label: 'home (http://10.0.0.5:7878)' } as VaultBackend
  }

  it('reads, creates, updates and deletes through the vault the server serves', async () => {
    const backend = serverBacked()
    const scope = newMcpScope({ access: 'write', allow: ['Projects'] })
    expect(await callTool('list_databases', {}, backend, scope)).toEqual([
      { title: 'Tracker', path: 'Projects/Tracker.base/data.csv' }
    ])
    const created = (await callTool(
      'create_record',
      { database: 'Tracker', values: { Name: 'Remote', Tags: 'api' }, body: 'From afar' },
      backend,
      scope
    )) as { id: string; page: string; values: Record<string, unknown> }
    expect(created).toMatchObject({ page: 'Projects/Tracker.base/Remote.md', values: { Tags: ['api'] } })
    await callTool('update_record', { database: 'Tracker', id: created.id, values: { Done: 'yes' } }, backend, scope)
    expect(await read('Projects/Tracker.base/Remote.md')).toContain('Done: true')
    expect(await read('Projects/Tracker.base/Remote.md')).toContain('From afar')
    await expect(
      callTool('delete_record', { database: 'Tracker', id: created.id }, backend, scope)
    ).resolves.toEqual({ deleted: created.id, page: 'Projects/Tracker.base/Remote.md', pageTrashed: false })
    expect(JSON.parse(await read('Projects/Tracker.base/schema.json')).pages).toEqual({ r1: 'Ship it.md' })
  })

  it('offers no write to a client that may only read', async () => {
    const scope = newMcpScope({ access: 'read' })
    await expect(
      callTool('create_record', { database: 'Tracker', values: { Name: 'x' } }, serverBacked(), scope)
    ).rejects.toThrow('Unknown tool: create_record')
  })
})

describe('columns with a formula', () => {
  const withFormula = {
    ...SCHEMA,
    fields: SCHEMA.fields.map((f) => (f.id === 'f-owner' ? { id: 'f-double', name: 'Double', type: 'number', formula: '={@f-points}*2' } : f))
  }
  const cells = async (): Promise<string[]> => (await read('Projects/Tracker.base/data.csv')).split('\n')[1].split(',')

  beforeEach(async () => {
    await write({
      'Projects/Tracker.base/data.csv': CSV.replace('Owner', 'Double'),
      'Projects/Tracker.base/schema.json': JSON.stringify(withFormula)
    })
  })

  it('are described by column name, and follow an input a tool changes', async () => {
    const client = await connect()
    const described = await ok(client, 'describe_database', { database: 'Tracker' })
    expect(JSON.stringify(described)).toContain('=[@Points]*2')
    await ok(client, 'update_record', { database: 'Tracker', id: 'r1', values: { Points: 21 } })
    expect((await cells())[7]).toBe('42')
  })

  it('give way in the one cell a tool sets', async () => {
    const client = await connect()
    await ok(client, 'update_record', { database: 'Tracker', id: 'r1', values: { Double: 5 } })
    expect((await cells())[7]).toBe('5')
    const schema = JSON.parse(await read('Projects/Tracker.base/schema.json'))
    const field = schema.fields.find((f: { id: string }) => f.id === 'f-double')
    expect(field).toMatchObject({ formula: '={@f-points}*2', cellFormulas: { r1: null } })
    await ok(client, 'update_record', { database: 'Tracker', id: 'r1', values: { Points: 9 } })
    expect((await cells())[7]).toBe('5')
  })

  it('are worked out on a page made with the record', async () => {
    const client = await connect()
    await ok(client, 'create_record', { database: 'Tracker', values: { Name: 'New one', Points: 4 }, body: 'Hello' })
    expect(await read('Projects/Tracker.base/New one.md')).toContain('Double: 8')
  })
})

describe('record links and linked totals', () => {
  const TARGET = 'Plans/Milestones.base'
  const DB = 'Projects/Work.base'
  const views = [{ id: 'v', name: 'Table', type: 'table', filters: [], sorts: [] }]
  const MILESTONES =
    'id,Name,Cost,Due\nm1,Design,100,2027-01-05\nm2,Build,250,2027-02-01\nm3,Test,1,\nm4,Test,2,\n'

  beforeEach(async () => {
    await write({
      [`${TARGET}/data.csv`]: MILESTONES,
      [`${TARGET}/schema.json`]: JSON.stringify({
        version: 1,
        idFieldId: 'mid',
        fields: [
          { id: 'mid', name: 'id', type: 'text', hidden: true },
          { id: 'name', name: 'Name', type: 'text' },
          { id: 'cost', name: 'Cost', type: 'number' },
          { id: 'due', name: 'Due', type: 'date' }
        ],
        views,
        activeViewId: 'v'
      }),
      [`${DB}/data.csv`]: 'id,Name,Steps,Cost,Last\np1,Website,m1,7,\np2,App,m1 gone,,\n',
      [`${DB}/schema.json`]: JSON.stringify({
        version: 1,
        idFieldId: 'pid',
        fields: [
          { id: 'pid', name: 'id', type: 'text', hidden: true },
          { id: 'name', name: 'Name', type: 'text' },
          { id: 'steps', name: 'Steps', type: 'relation', relation: { database: TARGET, key: 'mid' } },
          { id: 'cost', name: 'Cost', type: 'rollup', rollup: { relation: 'steps', field: 'cost', total: 'sum' } },
          { id: 'last', name: 'Last', type: 'rollup', rollup: { relation: 'steps', field: 'due', total: 'max' } }
        ],
        views,
        activeViewId: 'v'
      })
    })
  })

  const set = (values: Record<string, unknown>) => ({ database: 'Work', id: 'p1', values })
  const row = async (): Promise<string> => (await read(`${DB}/data.csv`)).split('\n')[1]

  it('are read as ids with titles, and totals worked out, without a write', async () => {
    const client = await connect()
    const before = await read(`${DB}/data.csv`)
    const { records } = await ok(client, 'list_records', { database: 'Work' })
    expect(records[0].values).toMatchObject({ Steps: [{ id: 'm1', title: 'Design' }], Cost: 100, Last: '2027-01-05' })
    expect(records[1].values.Steps).toEqual([{ id: 'm1', title: 'Design' }, { id: 'gone' }])
    expect(await read(`${DB}/data.csv`)).toBe(before)
  })

  it('are described with what they link to and total', async () => {
    const client = await connect()
    const { fields } = await ok(client, 'describe_database', { database: 'Work' })
    const named = (name: string) => fields.find((f: { name: string }) => f.name === name)
    expect(named('Steps')).toMatchObject({ type: 'relation', linksTo: { title: 'Milestones', path: `${TARGET}/data.csv` } })
    expect(named('Cost')).toMatchObject({ type: 'rollup', totals: { total: 'sum', through: 'Steps', field: 'Cost' } })
  })

  it('take ids, titles and records as they were read, and store ids', async () => {
    const client = await connect()
    const both = await ok(client, 'update_record', set({ Steps: ['m2', 'design'] }))
    expect(both.values).toMatchObject({ Cost: 350, Last: '2027-02-01' })
    expect(await row()).toBe('p1,Website,m2 m1,350,2027-02-01')
    await ok(client, 'update_record', set({ Steps: both.values.Steps }))
    expect(await row()).toBe('p1,Website,m2 m1,350,2027-02-01')
    await ok(client, 'update_record', set({ Steps: 'Build' }))
    expect(await row()).toBe('p1,Website,m2,250,2027-02-01')
    await ok(client, 'update_record', set({ Steps: null }))
    expect(await row()).toBe('p1,Website,,0,')
    expect(await read(`${TARGET}/data.csv`)).toBe(MILESTONES)
  })

  it('are written beside a note link, which keeps the text it shows', async () => {
    const schema = JSON.parse(await read(`${DB}/schema.json`))
    schema.fields.push({ id: 'plan', name: 'Plan', type: 'note' })
    await write({
      [`${DB}/schema.json`]: JSON.stringify(schema),
      [`${DB}/data.csv`]: 'id,Name,Steps,Cost,Last,Plan\np1,Website,m1,7,,[[Plan|the plan]]\n'
    })
    const client = await connect()
    await ok(client, 'update_record', set({ Plan: 'Plan', Steps: 'Build' }))
    expect(await row()).toBe('p1,Website,m2,250,2027-02-01,[[Plan|the plan]]')
  })

  it('refuse what names no record or several, and any value for a total', async () => {
    const client = await connect()
    const before = await read(`${DB}/data.csv`)
    expect(await refused(client, 'update_record', set({ Steps: ['Nowhere'] }))).toBe(
      'No record in Milestones has the id or title "Nowhere".'
    )
    expect(await refused(client, 'update_record', set({ Steps: 'Test' }))).toBe(
      '"Test" names 2 records in Milestones. Use an id: m3, m4'
    )
    expect(await refused(client, 'update_record', set({ Cost: 5 }))).toContain('Cost is a linked total')
    expect(await read(`${DB}/data.csv`)).toBe(before)
  })

  it('tell a client that cannot see the linked database its ids alone', async () => {
    const client = await connect({ access: 'write', allow: ['Projects'] })
    const record = await ok(client, 'read_record', { database: 'Work', id: 'p1' })
    expect(record.values).toMatchObject({ Steps: [{ id: 'm1' }], Cost: 7 })
    const described = JSON.stringify(await ok(client, 'describe_database', { database: 'Work' }))
    expect(described).not.toContain('Milestones')
    const said = await refused(client, 'update_record', set({ Steps: 'Design' }))
    expect(said).not.toContain('Milestones')
    // Another field can still change, and the total it cannot check stays.
    await ok(client, 'update_record', set({ Name: 'Site' }))
    expect(await row()).toBe('p1,Site,m1,7,')
  })

  it('name titles, not ids, on a page made with the record', async () => {
    const client = await connect()
    await ok(client, 'create_record', { database: 'Work', values: { Name: 'Shop', Steps: ['m1', 'm2'] }, page: true })
    const page = await read(`${DB}/Shop.md`)
    expect(page).toContain('Design')
    expect(page).toContain('Cost: 350')
    expect(page).not.toContain('m1')
  })

  it('stay named on a page edited by a client that cannot see them', async () => {
    const all = await connect()
    const made = await ok(all, 'create_record', { database: 'Work', values: { Name: 'Shop', Steps: ['m1', 'm2'] }, page: true })
    const client = await connect({ access: 'write', allow: ['Projects'] })
    await ok(client, 'update_record', { database: 'Work', id: made.id, values: { Name: 'Store' } })
    expect(await read(`${DB}/Shop.md`)).toContain('Steps: Design, Build')
  })

  it('will not link to a record whose id is not saved yet', async () => {
    await write({ [`${TARGET}/data.csv`]: 'id,Name,Cost,Due\n,Design,100,\n' })
    const client = await connect()
    expect(await refused(client, 'update_record', set({ Steps: 'Design' }))).toContain('no saved id yet')
  })

  describe('in the tools that shape a database', () => {
    const schema = async () => JSON.parse(await read(`${DB}/schema.json`))
    const files = async () => [await read(`${DB}/data.csv`), await read(`${DB}/schema.json`)]
    const shape = (fields: unknown[], views?: unknown[]) => ({ database: 'Work', fields, ...(views ? { views } : {}) })

    it('are not made by them, nor turned into another type', async () => {
      const client = await connect()
      const before = await files()
      for (const type of ['relation', 'rollup']) {
        for (const entry of [{ name: 'New', type }, { field: 'Name', type }]) {
          expect(await refused(client, 'update_database', shape([entry]))).toContain('are set up in ZenNotes')
        }
        expect(
          await refused(client, 'create_database', { title: 'Other', fields: [{ name: 'Name' }, { name: 'New', type }] })
        ).toContain('are set up in ZenNotes')
      }
      expect(await refused(client, 'update_database', shape([{ field: 'Steps', type: 'text' }]))).toBe(
        'Steps is a relation field. Its type is changed in ZenNotes, from the menu of its column.'
      )
      expect(await refused(client, 'update_database', shape([{ field: 'Cost', type: 'number' }]))).toContain('is a rollup field')
      expect(await refused(client, 'update_database', shape([{ field: 'Cost', formula: '=1' }]))).toContain('takes no formula')
      expect(await refused(client, 'update_database', shape([{ field: 'Steps', options: ['a'] }]))).toContain('has no options')
      expect(await files()).toEqual(before)
      expect(await exists('Other.base')).toBe(false)
    })

    it('keep their links and totals when they or another field is changed', async () => {
      const client = await connect()
      const before = (await schema()).fields
      const described = await ok(client, 'update_database', shape([
        { field: 'Steps', name: 'Milestones' }, { field: 'Cost', name: 'Budget', type: 'rollup' }, { name: 'Notes' }
      ]))
      expect(described.fields).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'Milestones', linksTo: { title: 'Milestones', path: `${TARGET}/data.csv` } }),
        expect.objectContaining({ name: 'Budget', totals: { total: 'sum', through: 'Milestones', field: 'Cost' } })
      ]))
      const after = await schema()
      expect(after.fields.slice(0, 5)).toEqual([
        before[0], before[1], { ...before[2], name: 'Milestones' }, { ...before[3], name: 'Budget' }, before[4]
      ])
      expect((await read(`${DB}/data.csv`)).split('\n').slice(0, 3)).toEqual([
        'id,Name,Milestones,Budget,Last,Notes', 'p1,Website,m1,100,2027-01-05,', 'p2,App,m1 gone,100,2027-01-05,'
      ])
      expect(await read(`${TARGET}/data.csv`)).toBe(MILESTONES)
    })

    it('stay as they are for a client that cannot see the linked database, or when it is gone', async () => {
      const before = await schema()
      const client = await connect({ access: 'write', allow: ['Projects'] })
      await ok(client, 'update_database', shape([{ name: 'Notes' }]))
      expect(await row()).toBe('p1,Website,m1,7,,')
      await fsp.rm(at(TARGET), { recursive: true })
      await ok(client, 'update_database', shape([{ name: 'More' }]))
      expect(await row()).toBe('p1,Website,m1,#REF!,#REF!,,')
      const after = await schema()
      expect(after.fields.slice(0, 5)).toEqual(before.fields)
      // That it is missing is found again at each read, never saved.
      expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort())
    })

    it('can be deleted, but not the link a total needs', async () => {
      const client = await connect()
      const before = await files()
      expect(await refused(client, 'delete_field', { database: 'Work', field: 'Steps' })).toBe(
        'Steps is used by the linked total of: Cost, Last. Delete that first.'
      )
      expect(await files()).toEqual(before)
      await ok(client, 'delete_field', { database: 'Work', field: 'Cost' })
      await ok(client, 'delete_field', { database: 'Work', field: 'Last' })
      expect(await ok(client, 'delete_field', { database: 'Work', field: 'Steps' })).toMatchObject({ deleted: 'Steps', valuesDeleted: 2 })
      expect(await read(`${DB}/data.csv`)).toBe('id,Name\np1,Website\np2,App\n')
    })

    it('filter as the app filters them', async () => {
      const client = await connect()
      const filters = [
        { field: 'Steps', op: 'contains', value: 'Design' }, { field: 'Cost', op: 'gt', value: 50 }, { field: 'Last', op: 'before', value: '2027-02-01' }
      ]
      await ok(client, 'update_database', shape([], [{ view: 'Table', filters, sorts: [{ field: 'Cost' }] }]))
      expect((await schema()).views[0].filters).toEqual([
        { fieldId: 'steps', op: 'contains', value: 'Design' }, { fieldId: 'cost', op: 'gt', value: '50' }, { fieldId: 'last', op: 'before', value: '2027-02-01' }
      ])
      const bad = (filter: unknown) => refused(client, 'update_database', shape([], [{ view: 'Table', filters: [filter] }]))
      expect(await bad({ field: 'Steps', op: 'is', value: 'Design' })).toContain('has no filter "is"')
      expect(await bad({ field: 'Last', op: 'gt', value: 3 })).toContain('has no filter "gt"')
    })

    it('stay named on the pages, for a client that sees them and one that does not', async () => {
      const all = await connect()
      await ok(all, 'create_record', { database: 'Work', values: { Name: 'Shop', Steps: ['m1', 'm2'] }, page: true })
      await ok(all, 'update_database', shape([{ field: 'Steps', name: 'Milestones' }]))
      expect(await read(`${DB}/Shop.md`)).toContain('\nMilestones: Design, Build\nCost: 350\n')
      const client = await connect({ access: 'write', allow: ['Projects'] })
      const answer = await ok(client, 'update_database', shape([{ field: 'Milestones', name: 'Parts' }, { name: 'Notes' }]))
      expect(JSON.stringify(answer)).not.toContain('Design')
      expect(await read(`${DB}/Shop.md`)).toContain('\nParts: Design, Build\nCost: 350\n')
      await ok(client, 'delete_field', { database: 'Work', field: 'Notes' })
      expect(await read(`${DB}/Shop.md`)).toContain('\nParts: Design, Build\nCost: 350\n')
    })
  })
})
