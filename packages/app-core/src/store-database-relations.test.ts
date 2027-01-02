// @vitest-environment jsdom

// Databases that link to each other, in the store: a linked one is read beside
// the one that is opened, a change in it reaches every total at once, and only
// the database someone changed is ever written.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseDoc } from '@shared/databases'

const M = 'Milestones.base/data.csv'
const P = 'Projects.base/data.csv'

const view = { id: 'v', name: 'Table', type: 'table' as const, filters: [], sorts: [] }

function milestones(): DatabaseDoc {
  return {
    version: 1, path: M, title: 'Milestones', idFieldId: 'mid', activeViewId: 'v', views: [view],
    fields: [
      { id: 'mid', name: 'id', type: 'text', hidden: true },
      { id: 'name', name: 'Name', type: 'text' },
      { id: 'cost', name: 'Cost', type: 'number' }
    ],
    rows: [
      { id: 'm1', cells: { mid: 'm1', name: 'Design', cost: '100' } },
      { id: 'm2', cells: { mid: 'm2', name: 'Build', cost: '250' } }
    ]
  }
}

function projects(): DatabaseDoc {
  return {
    version: 1, path: P, title: 'Projects', idFieldId: 'pid', activeViewId: 'v', views: [view],
    fields: [
      { id: 'pid', name: 'id', type: 'text', hidden: true },
      { id: 'name', name: 'Name', type: 'text' },
      { id: 'links', name: 'Milestones', type: 'relation', relation: { database: 'Milestones.base', key: 'mid' } },
      { id: 'total', name: 'Cost', type: 'rollup', rollup: { relation: 'links', field: 'cost', total: 'sum' } }
    ],
    rows: [{ id: 'p1', cells: { pid: 'p1', name: 'Website', links: 'm1 m2', total: '7' } }]
  }
}

let files: Record<string, DatabaseDoc | null>
const openDatabase = vi.fn(async (path: string, _options?: { pageFlags?: boolean }) => files[path] ?? null)
const writeDatabaseRows = vi.fn(async () => undefined)
const writeDatabaseSchema = vi.fn(async () => undefined)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  files = { [M]: milestones(), [P]: projects() }
  for (const mock of [openDatabase, writeDatabaseRows, writeDatabaseSchema]) mock.mockClear()
})
afterEach(() => vi.useRealTimers())

async function loadStore() {
  vi.resetModules()
  localStorage.clear()
  Object.defineProperty(window, 'zen', {
    configurable: true,
    value: {
      getCapabilities: () => ({}),
      listNotes: async () => [],
      listFolders: async () => [],
      listAssets: async () => [],
      hasAssetsDir: async () => false,
      getVaultSettings: async () => ({}),
      scanTasks: async () => [],
      openDatabase,
      writeDatabaseRows,
      writeDatabaseSchema
    }
  })
  return (await import('./store')).useStore
}

const total = (databases: Record<string, DatabaseDoc>): string => databases[P].rows[0].cells.total

describe('linked databases in the store', () => {
  it('are read with the one that is opened, whose totals are right at once', async () => {
    const store = await loadStore()
    await store.getState().loadDatabase(P)
    const { databases } = store.getState()
    expect(databases[M].linkedOnly).toBe(true)
    expect(total(databases)).toBe('350')
    await vi.advanceTimersByTimeAsync(5000)
    expect(writeDatabaseRows).not.toHaveBeenCalled()
    expect(writeDatabaseSchema).not.toHaveBeenCalled()
  })

  it('pass a change on, and only the changed database is written', async () => {
    const store = await loadStore()
    await store.getState().loadDatabase(P)
    await store.getState().loadDatabase(M)
    const doc = store.getState().databases[M]
    expect(doc.linkedOnly).toBeUndefined()
    store.getState().updateDatabaseRows(M, {
      ...doc,
      rows: doc.rows.map((row) => (row.id === 'm1' ? { ...row, cells: { ...row.cells, cost: '1000', name: 'Research' } } : row))
    })
    expect(total(store.getState().databases)).toBe('1250')
    expect(store.getState().databases[P].rows[0].cells.links).toBe('m1 m2')
    await vi.advanceTimersByTimeAsync(5000)
    expect(writeDatabaseRows.mock.calls.map(([path]: unknown[]) => path)).toEqual([M])
    expect(writeDatabaseSchema).not.toHaveBeenCalled()
  })

  it('open a database whose link cannot be read, with its totals as they were', async () => {
    openDatabase.mockImplementation(async (path) => {
      if (path === M) throw new Error('Server unreachable')
      return files[path] ?? null
    })
    const store = await loadStore()
    await store.getState().loadDatabase(P)
    expect(total(store.getState().databases)).toBe('7')
    expect(store.getState().databasesLoadError[P]).toBeUndefined()
    openDatabase.mockImplementation(async (path) => files[path] ?? null)
  })

  it('save the new place of a linked database with the next change of a row', async () => {
    files[P] = { ...projects(), linksMoved: true }
    const store = await loadStore()
    await store.getState().loadDatabase(P)
    const doc = store.getState().databases[P]
    store.getState().updateDatabaseRows(P, { ...doc, rows: [...doc.rows] })
    await vi.advanceTimersByTimeAsync(5000)
    expect(writeDatabaseSchema).toHaveBeenCalledTimes(1)
    expect(store.getState().databases[P].linksMoved).toBeUndefined()
  })

  it('give a database read to be linked to the same totals and no tab', async () => {
    const store = await loadStore()
    const tabs = JSON.stringify(store.getState().paneLayout)
    expect((await store.getState().loadLinkedDatabase(M))?.title).toBe('Milestones')
    expect(JSON.stringify(store.getState().paneLayout)).toBe(tabs)
    expect(await store.getState().loadLinkedDatabase('Gone.base/data.csv')).toBeNull()
  })
})

describe('linked databases that arrive, leave or are edited meanwhile', () => {
  const missing = (): DatabaseDoc => ({ ...projects(), linksMissing: ['Milestones.base'] })
  const rename = (doc: DatabaseDoc, name: string): DatabaseDoc => ({
    ...doc, rows: doc.rows.map((row) => ({ ...row, cells: { ...row.cells, name } }))
  })

  it('reach the totals that waited for them, opened or only linked to', async () => {
    for (const open of ['loadDatabase', 'loadLinkedDatabase'] as const) {
      const store = await loadStore()
      openDatabase.mockImplementation(async (path) => {
        if (path === M) throw new Error('Server unreachable')
        return files[path] ?? null
      })
      await store.getState().loadDatabase(P)
      expect(total(store.getState().databases)).toBe('7')
      openDatabase.mockImplementation(async (path) => files[path] ?? null)
      await store.getState()[open](M)
      expect(total(store.getState().databases)).toBe('350')
    }
  })

  it('work out a total whose link column was removed outside the app', async () => {
    files[P] = { ...projects(), fields: projects().fields.filter((f) => f.id !== 'links') }
    const store = await loadStore()
    await store.getState().loadDatabase(P)
    expect(total(store.getState().databases)).toBe('#REF!')
  })

  it('are looked for again once an edit is saved', async () => {
    files[P] = missing()
    const store = await loadStore()
    await store.getState().loadDatabase(P)
    expect(total(store.getState().databases)).toBe('#REF!')
    store.getState().updateDatabaseRows(P, rename(store.getState().databases[P], 'Site'))
    files[P] = rename(projects(), 'Site')
    await store.getState().applyChange({ kind: 'add', path: M, folder: 'inbox', scope: 'database' } as never)
    await vi.advanceTimersByTimeAsync(5000)
    expect(total(store.getState().databases)).toBe('350')
  })

  it('are found behind another linked database too', async () => {
    const C = 'Costs.base/data.csv'
    const costs: DatabaseDoc = { ...milestones(), path: C, title: 'Costs', idFieldId: 'cid', rows: [{ id: 'c1', cells: { cid: 'c1', name: 'Hours', cost: '40' } }] }
    const through: DatabaseDoc = {
      ...milestones(),
      fields: [
        ...milestones().fields.slice(0, 2),
        { id: 'parts', name: 'Parts', type: 'relation', relation: { database: 'Costs.base', key: 'cid' } },
        { id: 'cost', name: 'Cost', type: 'rollup', rollup: { relation: 'parts', field: 'cost', total: 'sum' } }
      ],
      rows: [{ id: 'm1', cells: { mid: 'm1', name: 'Design', parts: 'c1', cost: '1' } }]
    }
    files = { [P]: projects(), [M]: { ...through, linksMissing: ['Costs.base'] } }
    const store = await loadStore()
    await store.getState().loadDatabase(P)
    expect(total(store.getState().databases)).toBe('#REF!')
    files = { ...files, [M]: through, [C]: costs }
    await store.getState().applyChange({ kind: 'add', path: C, folder: 'inbox', scope: 'database' } as never)
    await vi.advanceTimersByTimeAsync(5000)
    expect(total(store.getState().databases)).toBe('40')
    expect(store.getState().databases[M].linkedOnly).toBe(true)
  })

  it('never undo an edit made while they were read', async () => {
    files[P] = missing()
    const store = await loadStore()
    await store.getState().loadDatabase(P)
    files[P] = projects()
    openDatabase.mockImplementation(async (path) => {
      const found = files[path] ?? null
      if (path === M) await new Promise((resolve) => setTimeout(resolve, 3000))
      return found
    })
    const syncing = store.getState().syncDatabaseFromDisk(P)
    store.getState().updateDatabaseRows(P, rename(store.getState().databases[P], 'Edited'))
    await vi.advanceTimersByTimeAsync(4000)
    await syncing
    expect(store.getState().databases[P].rows[0].cells.name).toBe('Edited')
    openDatabase.mockImplementation(async (path) => files[path] ?? null)
  })

  it('save an edit before the database is read again', async () => {
    const store = await loadStore()
    await store.getState().loadDatabase(M)
    writeDatabaseRows.mockImplementationOnce(async (...args: unknown[]) => {
      files[M] = { ...milestones(), rows: args[1] as DatabaseDoc['rows'] }
      return undefined
    })
    store.getState().updateDatabaseRows(M, rename(store.getState().databases[M], 'Edited'))
    await store.getState().loadDatabase(M)
    expect(store.getState().databases[M].rows[0].cells.name).toBe('Edited')
  })

  it('stay in their own vault', async () => {
    const store = await loadStore()
    await store.getState().loadDatabase(P)
    Object.assign(window.zen, {
      openLocalVault: async () => ({ root: '/other', name: 'Other' }),
      listLocalVaults: async () => [],
      getRemoteWorkspaceInfo: async () => null,
      listRemoteWorkspaceProfiles: async () => []
    })
    files = { [P]: projects(), [M]: { ...milestones(), rows: [{ id: 'm1', cells: { mid: 'm1', name: 'Other', cost: '5' } }] } }
    await store.getState().openLocalVault('/other')
    expect(store.getState().vault?.root).toBe('/other')
    await store.getState().loadDatabase(P)
    expect(store.getState().databases[M].rows[0].cells.name).toBe('Other')
    expect(total(store.getState().databases)).toBe('5')
  })
})

describe('a linked database changed on disk', () => {
  const costing = (cost: string): DatabaseDoc => ({
    ...milestones(),
    rows: milestones().rows.map((row) => (row.id === 'm1' ? { ...row, cells: { ...row.cells, cost } } : row))
  })
  const changed = (path: string) => ({ kind: 'change', path, folder: 'inbox', scope: 'database' }) as never
  /** As the disk has it after the app wrote it. */
  const written = (doc: DatabaseDoc): DatabaseDoc => {
    const { linkedOnly: _linked, ...rest } = JSON.parse(JSON.stringify(doc)) as DatabaseDoc
    return rest
  }

  it('reaches the totals, opened or only linked to, and writes nothing', async () => {
    for (const opened of [false, true]) {
      files = { [M]: milestones(), [P]: projects() }
      const store = await loadStore()
      await store.getState().loadDatabase(P)
      if (opened) await store.getState().loadDatabase(M)
      files[M] = costing('1000')
      await store.getState().applyChange(changed(M))
      expect(total(store.getState().databases)).toBe('1250')
      expect(store.getState().databases[M].linkedOnly).toBe(opened ? undefined : true)
    }
    await vi.advanceTimersByTimeAsync(5000)
    expect(writeDatabaseRows).not.toHaveBeenCalled()
  })

  it('reaches the totals right behind an edit of either one', async () => {
    for (const path of [M, P]) {
      files = { [M]: milestones(), [P]: projects() }
      const store = await loadStore()
      await store.getState().loadDatabase(P)
      await store.getState().loadDatabase(M)
      const doc = store.getState().databases[path]
      const named = { ...doc, rows: doc.rows.map((row, i) => (i ? row : { ...row, cells: { ...row.cells, name: 'Edited' } })) }
      store.getState().updateDatabaseRows(path, named)
      await vi.advanceTimersByTimeAsync(400)
      files[path] = written(named)
      const held = files[M]!
      files[M] = { ...held, rows: held.rows.map((row) => (row.id === 'm1' ? { ...row, cells: { ...row.cells, cost: '1000' } } : row)) }
      openDatabase.mockClear()
      await Promise.all([store.getState().applyChange(changed(M)), store.getState().applyChange(changed(P))])
      expect(openDatabase.mock.calls).toContainEqual([path, { pageFlags: false }])
      expect(total(store.getState().databases)).toBe('1250')
      expect(store.getState().databases[path].rows[0].cells.name).toBe('Edited')
    }
  })

  it('counts once for every change that came in during a read', async () => {
    const store = await loadStore()
    await store.getState().loadDatabase(P)
    openDatabase.mockClear()
    const answers: ((doc: DatabaseDoc) => void)[] = []
    openDatabase.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    const syncs = Array.from({ length: 20 }, () => store.getState().syncDatabaseFromDisk(M))
    await vi.advanceTimersByTimeAsync(0)
    answers[0](costing('500'))
    await vi.advanceTimersByTimeAsync(0)
    answers[1](costing('1000'))
    await Promise.all(syncs)
    openDatabase.mockImplementation(async (path) => files[path] ?? null)
    expect(openDatabase).toHaveBeenCalledTimes(2)
    expect(total(store.getState().databases)).toBe('1250')
  })

  it('leaves both as they are for an echo, whose file has the totals of its last save', async () => {
    const store = await loadStore()
    await store.getState().loadDatabase(P)
    const doc = store.getState().databases[P]
    store.getState().updateDatabaseRows(P, { ...doc, rows: [...doc.rows] })
    await vi.advanceTimersByTimeAsync(400)
    const before = store.getState().databases
    openDatabase.mockClear()
    await store.getState().applyChange(changed(P))
    await store.getState().applyChange(changed(M))
    expect(store.getState().databases).toBe(before)
    // The file of P still says 7. Its echo alone was read, without its pages.
    expect(openDatabase.mock.calls).toEqual([[P, { pageFlags: false }], [M]])
  })

  it('is found behind an echo that changed nothing', async () => {
    openDatabase.mockImplementation(async (path) => {
      if (path === M) throw new Error('Server unreachable')
      return files[path] ?? null
    })
    const store = await loadStore()
    await store.getState().loadDatabase(P)
    const doc = store.getState().databases[P]
    store.getState().updateDatabaseRows(P, { ...doc, rows: [...doc.rows] })
    await vi.advanceTimersByTimeAsync(400)
    openDatabase.mockImplementation(async (path) => files[path] ?? null)
    expect(total(store.getState().databases)).toBe('7')
    await store.getState().syncDatabaseFromDisk(P)
    expect(total(store.getState().databases)).toBe('350')
  })
})

describe('titles on a record page while the linked database cannot be read', () => {
  const PAGE = 'Projects.base/Website.md'
  const LINE = '\nMilestones: Design, Build\n'
  const body = `---${LINE}Cost: 350\n---\n# Website\n\nNotes\n`
  const paged = (more: Partial<DatabaseDoc> = {}): DatabaseDoc => ({ ...projects(), pages: { p1: PAGE }, ...more })
  const note = (text: string) => ({ path: PAGE, title: 'Website', folder: 'inbox', body: text, tags: [], wikilinks: [], assetEmbeds: [] })
  let page: string

  async function withPage(how: 'in Trash' | 'unread') {
    page = body
    files[P] = paged(how === 'in Trash' ? { linksMissing: ['Milestones.base'] } : {})
    files[M] = null
    const store = await loadStore()
    Object.assign(window.zen, {
      getRemoteWorkspaceInfo: async () => null,
      readNote: async () => note(page),
      writeNote: async (_path: string, text: string) => note((page = text))
    })
    store.setState({ vault: { root: '/test', name: 'Test' }, notes: [note(page)] as never })
    await store.getState().loadDatabase(P)
    return store
  }
  const edit = (doc: DatabaseDoc, cells: Record<string, string>): DatabaseDoc => ({
    ...doc, rows: doc.rows.map((row) => ({ ...row, cells: { ...row.cells, ...cells } }))
  })

  for (const how of ['in Trash', 'unread'] as const) {
    it(`stay on an open page after an edit, until a link is cleared (${how})`, async () => {
      const store = await withPage(how)
      store.setState({ noteContents: { [PAGE]: note(body) as never } })
      const shown = () => store.getState().noteContents[PAGE]!.body
      const write = (cells: Record<string, string>) =>
        store.getState().updateDatabaseRows(P, edit(store.getState().databases[P], cells))
      write({ name: 'Site' })
      expect(shown()).toContain(LINE)
      // Which name belongs to the link that went, nobody can tell now.
      write({ links: 'm1' })
      expect(shown()).toContain(LINE)
      expect(store.getState().databases[P].rows[0].cells.links).toBe('m1')
      write({ links: '' })
      expect(shown()).toContain('\nMilestones:\n')
    })

    it(`stay on a page that is opened from its record (${how})`, async () => {
      const store = await withPage(how)
      await store.getState().openRecordPage(P, 'p1')
      expect(page).toContain(LINE)
    })

    it(`stay on a page kept when its record is deleted (${how})`, async () => {
      const store = await withPage(how)
      const prompts = await import('./lib/confirm-requests')
      const deleting = store.getState().deleteDatabaseRows(P, ['p1'])
      prompts.settleConfirmRequest(prompts.getConfirmRequest()!, false)
      await vi.advanceTimersByTimeAsync(1000)
      await deleting
      expect(store.getState().databases[P].rows).toEqual([])
      expect(page).toContain(LINE)
    })
  }

  it('follow the links again once the database is back', async () => {
    const store = await withPage('unread')
    store.setState({ noteContents: { [PAGE]: note(body) as never } })
    store.getState().updateDatabaseRows(P, edit(store.getState().databases[P], { links: 'm1' }))
    files[M] = milestones()
    await store.getState().loadDatabase(M)
    store.getState().updateDatabaseRows(P, edit(store.getState().databases[P], { name: 'Site' }))
    expect(store.getState().noteContents[PAGE]!.body).toContain('\nMilestones: Design\n')
  })
})
